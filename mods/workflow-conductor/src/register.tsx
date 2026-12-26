import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import {
  KIT_BACKED_WORKFLOWS,
  KIT_ID_PATTERN,
  registerCommand,
  renderKitAction,
  stateRelativePath,
  truncate,
  type KitNextAction,
} from '@agentic-mods/core'
import {
  KIT_INSTALL_HINT,
  kitAvailable,
  kitModeOf,
  kitNext,
  kitRoute,
  kitOrchestrate,
  runKitOrchestration,
  runKitPhase,
  startKitRun,
  type KitState,
  type Launch,
  type ReadFile,
  type StoredKitRun,
} from './kit-run'
import type { ConductorState } from '../types'
import {
  band,
  card,
  chip,
  empty,
  header,
  statusLook,
  verdictLook,
} from '../../../packages/core/src/ui'

const PANE = 'workflow-conductor'
const KIT_KEY = 'kitRun'
const IDLE: ConductorState = {
  active: false,
  workflow: '',
  task: '',
  stage: '',
  status: 'none',
  blockers: [],
  source: 'kit',
}
const conductor = atom({ plugin: 'workflow-conductor', key: 'conductor' } as const, IDLE, {
  shape: 'conductor-1',
})

async function loadKitRun($: EngineInterface): Promise<StoredKitRun | null> {
  const value: unknown = await $.store.get(KIT_KEY)
  if (typeof value !== 'object' || value === null) return null
  const { workflow, featureId } = value as { workflow?: unknown; featureId?: unknown }
  if (typeof workflow !== 'string' || kitModeOf(workflow) === undefined) return null
  if (typeof featureId !== 'string' || !KIT_ID_PATTERN.test(featureId)) return null
  return { workflow, featureId }
}

function kitLaunch($: EngineInterface): Launch {
  return async (argv) => {
    const res = await $.process.run([...argv])
    return { exitCode: res.exitCode ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '' }
  }
}

function kitReadFile($: EngineInterface): ReadFile {
  return (path) => $.fs.read(path)
}

/** The kit's answer for a run. A failed answer is re-checked: a missing kit is reported as such. */
async function currentKit($: EngineInterface, featureId: string): Promise<KitState> {
  const state = await kitNext(kitLaunch($), featureId)
  if (state.ok) return state
  if (await kitAvailable(kitLaunch($))) return state
  return { ok: false, message: `workflow-conductor refused: ${KIT_INSTALL_HINT}` }
}

/** Shows the kit's state in the pane. The pane is a view: the kit is the source. */
async function publishKit(
  $: EngineInterface,
  workflow: string,
  featureId: string,
  state: KitState,
): Promise<void> {
  await update($, conductor, (): ConductorState => {
    if (!state.ok) {
      return {
        active: true,
        workflow,
        task: featureId,
        stage: '',
        status: 'active' as const,
        blockers: [state.message],
        source: 'kit' as const,
      }
    }
    const action: KitNextAction = state.action
    const completed = action.requiredAction === 'run.completed'
    return {
      active: !completed,
      workflow,
      task: featureId,
      stage:
        action.taskId !== undefined
          ? `${action.taskId} ${action.phase ?? ''}`.trim()
          : action.requiredAction,
      status: completed ? ('completed' as const) : ('active' as const),
      blockers: [...action.blockingQuestions],
      source: 'kit' as const,
    }
  })
}

async function startKitWorkflow(
  $: EngineInterface,
  rest: readonly string[],
  stored: StoredKitRun | null,
): Promise<string> {
  const [workflow = '', ...idParts] = rest
  const featureId = idParts.join('-')
  if (stored !== null) {
    const current = await currentKit($, stored.featureId)
    if (current.ok && current.action.requiredAction !== 'run.completed') {
      return `Kit run ${stored.featureId} is active. Advance it, or let it complete, before starting another.`
    }
  }
  if (!(await kitAvailable(kitLaunch($)))) return `workflow-conductor refused: ${KIT_INSTALL_HINT}`
  const started = await startKitRun(kitLaunch($), workflow, featureId)
  if (started.started === null) return started.text
  await $.store.set(KIT_KEY, started.started)
  const state = await currentKit($, featureId)
  await publishKit($, workflow, featureId, state)
  return state.ok
    ? `${started.text}\n${renderKitAction(state.action, kitModeOf(workflow) ?? 'feature')}`
    : `${started.text}\n${state.message}`
}

async function kitStatus($: EngineInterface, stored: StoredKitRun): Promise<string> {
  const mode = kitModeOf(stored.workflow) ?? 'feature'
  const state = await currentKit($, stored.featureId)
  await publishKit($, stored.workflow, stored.featureId, state)
  return state.ok ? renderKitAction(state.action, mode) : state.message
}

async function kitAdvance(
  $: EngineInterface,
  stored: StoredKitRun,
  rest: readonly string[],
): Promise<string> {
  if (rest.length > 0) return 'A kit run advances by itself. Run /workflow advance with no target.'
  const state = await currentKit($, stored.featureId)
  if (!state.ok) return state.message
  if (state.action.requiredAction === 'run.completed')
    return `Kit run ${stored.featureId} is complete.`
  const mode = kitModeOf(stored.workflow) ?? 'feature'
  const outcome = await runKitPhase(kitLaunch($), kitReadFile($), mode, state.action)
  const after = await currentKit($, stored.featureId)
  await publishKit($, stored.workflow, stored.featureId, after)
  const verdict = outcome.ok ? '' : '\nThe phase did not pass. Fix the work and advance again.'
  return `${outcome.text}${verdict}\n${after.ok ? renderKitAction(after.action, mode) : after.message}`
}

async function kitRunLoop($: EngineInterface, stored: StoredKitRun): Promise<string> {
  const state = await currentKit($, stored.featureId)
  if (!state.ok) return state.message
  if (state.action.requiredAction === 'run.completed')
    return `Kit run ${stored.featureId} is complete.`
  const mode = kitModeOf(stored.workflow) ?? 'feature'
  const outcome = await runKitOrchestration(kitLaunch($), kitReadFile($), mode, stored.featureId)
  const after = await currentKit($, stored.featureId)
  await publishKit($, stored.workflow, stored.featureId, after)
  return `${outcome.text}\n${after.ok ? renderKitAction(after.action, mode) : after.message}`
}

async function kitSubcommand(
  $: EngineInterface,
  stored: StoredKitRun,
  subcommand: string,
  rest: readonly string[],
): Promise<string> {
  if (subcommand === 'status') return kitStatus($, stored)
  if (subcommand === 'advance') return kitAdvance($, stored, rest)
  if (subcommand === 'run') return kitRunLoop($, stored)
  if (subcommand === 'defer') {
    return "A kit run has no deferrals: the kit's evidence gate decides when a phase passes."
  }
  if (subcommand === 'cancel') {
    return 'A kit run cannot be cancelled from here. This mod keeps only a pointer to the run; the kit owns its state.'
  }
  if (subcommand === 'start') {
    return `Kit run ${stored.featureId} is active. Advance it, or let it complete, before starting another.`
  }
  return 'Usage: /workflow status|advance|run for a kit run, or start <workflow> <id>, route <request>, orchestrate <request>.'
}

async function appendArtifact(
  $: EngineInterface,
  task: string,
  file: string,
  text: string,
): Promise<void> {
  const path = stateRelativePath(`tasks/${task}/${file}`)
  let existing: string
  try {
    existing = await $.fs.read(path)
  } catch {
    existing = `# ${file}\n\nTask: ${task}\n`
  }
  await $.fs.write(path, `${existing}\n${text}\n`)
}

function unknownWorkflowText(): string {
  return `Unknown workflow. Available: ${Object.keys(KIT_BACKED_WORKFLOWS).join(', ')}, or /workflow route <request> for any other work kind.`
}

async function routeText($: EngineInterface, rest: readonly string[]): Promise<string> {
  const request = rest.join(' ').trim()
  if (request === '') return 'Usage: /workflow route <request>'
  const state = await kitRoute(kitLaunch($), request)
  if (!state.ok) return state.message
  const route = state.route as {
    kinds?: { kind: string; confidence: number }[]
    maturity?: string
    verification?: string
    governedRun?: string | null
    recipe?: string[]
    capabilities?: { id: string; available: boolean }[]
    limitations?: string[]
  }
  const lines = ['Work route (from the Agentic SDLC Kit):']
  if (route.kinds) {
    lines.push('Kinds: ' + route.kinds.map((k) => `${k.kind} (${k.confidence})`).join(', '))
  }
  if (route.maturity) lines.push('Maturity: ' + route.maturity)
  if (route.verification) lines.push('Verification: ' + route.verification)
  if (route.governedRun) lines.push('Governed run: ' + route.governedRun)
  if (route.recipe && route.recipe.length > 0) {
    lines.push('', 'Recipe:')
    route.recipe.forEach((step, index) => lines.push(`  ${index + 1}. ${step}`))
  }
  if (route.capabilities && route.capabilities.length > 0) {
    lines.push('', 'Capabilities:')
    for (const capability of route.capabilities) {
      lines.push(`  ${capability.available ? '✓' : '✗'} ${capability.id}`)
    }
  }
  if (route.limitations && route.limitations.length > 0) {
    lines.push('', 'Limitations:')
    for (const limitation of route.limitations) lines.push(`  - ${limitation}`)
  }
  return lines.join('\n')
}

function formatLimitation(item: string | { description?: string; impact?: string }): string {
  if (typeof item === 'string') return item
  const text = item.description ?? 'unspecified limitation'
  return item.impact && item.impact !== 'none' ? `${text} (${item.impact})` : text
}

async function orchestrateText($: EngineInterface, rest: readonly string[]): Promise<string> {
  const request = rest.join(' ').trim()
  if (request === '') return 'Usage: /workflow orchestrate <request>'
  const state = await kitOrchestrate(kitLaunch($), request)
  if (!state.ok) return state.message
  const result = state.result as {
    intent?: {
      primary?: { kind?: string; confidence?: number }
      desiredMaturity?: string
      autonomyCeiling?: string
      riskCeiling?: string
    }
    context?: {
      existingArtifacts?: unknown[]
      selectedCapabilities?: unknown[]
      limitations?: (string | { description?: string; impact?: string })[]
    }
    plan?: { tasks?: { id: string; description?: string; title?: string }[] }
  }
  const lines = ['=== Universal Work Orchestration ===', '']
  const primary = result.intent?.primary
  if (primary) {
    lines.push(`Intent: ${primary.kind ?? ''} (${((primary.confidence ?? 0) * 100).toFixed(0)}%)`)
  }
  if (result.intent?.desiredMaturity) lines.push('Maturity: ' + result.intent.desiredMaturity)
  if (result.intent?.autonomyCeiling)
    lines.push('Autonomy ceiling: ' + result.intent.autonomyCeiling)
  if (result.intent?.riskCeiling) lines.push('Risk ceiling: ' + result.intent.riskCeiling)
  lines.push('', 'Context:')
  lines.push('  Artifacts: ' + (result.context?.existingArtifacts?.length ?? 0))
  lines.push('  Capabilities: ' + (result.context?.selectedCapabilities?.length ?? 0))
  const limitations = result.context?.limitations ?? []
  lines.push('  Limitations: ' + limitations.length)
  for (const limitation of limitations) lines.push('    - ' + formatLimitation(limitation))
  lines.push('', 'Plan:')
  const tasks = result.plan?.tasks ?? []
  lines.push('  Tasks: ' + tasks.length)
  for (const task of tasks) lines.push(`    - ${task.id}: ${task.description ?? task.title ?? ''}`)
  return lines.join('\n')
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'workflow',
      description: 'Delivery workflow: /workflow start|status|advance|run|route|orchestrate',
    })
    await registerCommand($, {
      name: 'record',
      description: 'Append to a task artifact: /record <file.md> <text>',
    })
    await registerCommand($, {
      name: 'decision',
      description: 'Record a decision: /decision <title> | <decision> | <consequences>',
    })
    return next(e)
  })

  on('command.run', { command: 'workflow' }, async ($, e) => {
    const [subcommand = 'status', ...rest] = e.args
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 0)
    const stored = await loadKitRun($)
    if (subcommand === 'start') {
      if (kitModeOf(rest[0] ?? '') === undefined) return { text: unknownWorkflowText() }
      return { text: await startKitWorkflow($, rest, stored) }
    }
    if (subcommand === 'route') {
      return { text: await routeText($, rest) }
    }
    if (subcommand === 'orchestrate') {
      return { text: await orchestrateText($, rest) }
    }
    if (stored === null) {
      return { text: 'No workflow is running. Use /workflow start <workflow> <id>.' }
    }
    return { text: await kitSubcommand($, stored, subcommand, rest) }
  })

  on('command.run', { command: 'record' }, async ($, e) => {
    const stored = await loadKitRun($)
    if (stored === null) return { text: 'No task is running.' }
    const [file = '', ...rest] = e.args.trim().split(/\s+/)
    const text = rest.join(' ').trim()
    if (!/^[a-z0-9-]+\.md$/.test(file) || text === '')
      return { text: 'Usage: /record <name.md> <text>' }
    await appendArtifact($, stored.featureId, file, truncate(text, 4000))
    return { text: `Recorded in ${file}.` }
  })

  on('command.run', { command: 'decision' }, async ($, e) => {
    const stored = await loadKitRun($)
    if (stored === null) return { text: 'No task is running.' }
    const [title = '', decision = '', consequences = ''] = e.args
      .split('|')
      .map((part) => part.trim())
    if (title === '' || decision === '')
      return { text: 'Usage: /decision <title> | <decision> | <consequences>' }
    const at = new Date(await $.clock.now()).toISOString()
    await appendArtifact(
      $,
      stored.featureId,
      'decision-log.md',
      `## ${truncate(title, 200)}\n\n- Recorded: ${at}\n- Decision: ${truncate(decision, 1000)}\n- Consequences: ${truncate(consequences, 1000)}`,
    )
    return { text: 'Decision recorded in decision-log.md.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, conductor)
    if (!current.active) return next(e)
    const isBlocked = current.blockers.length > 0
    return band($.ui.resolve(e), 'workflow', [
      { text: `${current.workflow} · ${current.task}`, tone: 'claude', bold: true },
      { text: current.stage === '' ? 'awaiting kit' : `stage ${current.stage}` },
      isBlocked
        ? { text: `✗ blocked: ${current.blockers[0]}`, tone: 'error' }
        : { text: '✓ ready to advance', tone: 'success' },
    ])
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const { Box, Text } = kit
    const current = await read($, conductor)
    if (current.workflow === '')
      return empty(kit, 'No workflow is running.', '/workflow start <workflow> <id>')
    const isDone = current.status === 'completed'
    return (
      <Box flexDirection="column">
        {header(kit, {
          title: `Workflow ${current.workflow}`,
          meta: current.task,
          badge: chip(
            kit,
            current.status,
            current.blockers.length > 0
              ? verdictLook('BLOCKED')
              : statusLook(isDone ? 'completed' : 'running'),
          ),
        })}
        <Text dimColor>
          {current.stage === '' ? 'Waiting on the kit.' : `Kit stage: ${current.stage}`}
        </Text>
        {current.blockers.length === 0 ? null : (
          <Box flexDirection="column" marginTop={1}>
            {current.blockers.map((item) =>
              card(kit, { key: item, title: 'Blocked', look: verdictLook('FAIL'), lines: [item] }),
            )}
          </Box>
        )}
      </Box>
    )
  })
}

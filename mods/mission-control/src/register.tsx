// Mission control: a live pane of the turn under way. The main agent, its subagents and every tool
// call are drawn the moment they start, running times count up each second, and the files Claude
// reads and edits are listed under the files that import them. Everything comes from events: no
// model call. The clock runs only while something does.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, ToolCallInput } from 'claude-code'

import {
  agentTree,
  type AgentNode,
  aside,
  closeNode,
  durationLabel,
  fileLines,
  type FileTouch,
  finishAgent,
  fitNodes,
  hasImports,
  isProtectedPath,
  linkFiles,
  liveClock,
  narrateAgent,
  openNode,
  type OpenNode,
  recordToolCall,
  spawnAgent,
  standingOf,
  registerCommand,
  touchFile,
  treeLines,
} from '@agentic-mods/core'
import {
  band,
  chip,
  empty,
  header,
  type Kit,
  type Segment,
  statusLook,
} from '../../../packages/core/src/ui'
import type { AgentRow, AutoOpen, LiveFile, LiveNode } from '../types'
import {
  carriedOver,
  clip,
  endAgent,
  fileOf,
  filesInUse,
  isDrawn,
  isInside,
  isRunning,
  labelOf,
  MAIN,
} from './live'

const PANE = 'mission-control'
const REVIEW_PATTERN = /review/i
const MAX_ROWS = 60
const MAX_NODES = 300
const TICK_MS = 1000
const MAX_SOURCE = 60_000
const DEFAULT_BODY_ROWS = 30
const USAGE = 'Usage: /subagents [auto|off]. auto: the pane opens by itself when work starts.'

const agents = atom({ plugin: 'mission-control', key: 'agents' } as const, [] as AgentRow[], {
  shape: 'agents-1',
})
// Held by the engine, so a reload keeps the picture, and a call from before it still closes its row.
const tree = atom({ plugin: 'mission-control', key: 'tree' } as const, [] as LiveNode[], {
  shape: 'tree-1',
})
const files = atom({ plugin: 'mission-control', key: 'files' } as const, [] as LiveFile[], {
  shape: 'files-1',
})
const now = atom({ plugin: 'mission-control', key: 'now' } as const, 0)
const autoOpen = atom(
  { plugin: 'mission-control', key: 'autoOpen' } as const,
  'not yet' as AutoOpen,
)

/** Agent records live in this module; only the drawn rows are published to state. */
let nodes: ReadonlyMap<string, AgentNode> = new Map()
/** Text of the touched source files, for the links between them. */
const sources = new Map<string, string>()
let cwd = ''
let isOpening = false
const clock = liveClock()

function rowsOf(at: number): AgentRow[] {
  return agentTree(nodes)
    .slice(-MAX_ROWS)
    .map(({ node, depth }) => ({
      id: node.id,
      parentId: node.parentId,
      subagentType: node.subagentType,
      description: node.description,
      status: node.status,
      toolCalls: node.toolCalls,
      files: node.files,
      line: narrateAgent(node, at),
      isReview: REVIEW_PATTERN.test(node.subagentType) || REVIEW_PATTERN.test(node.description),
      depth,
    }))
}

/** The pane's own work beside an event, which goes through untouched even when this fails. */
function beside<T>($: EngineInterface, work: () => Promise<T>): Promise<T | undefined> {
  return aside(work, (text) => $.ui.log(text, { to: 'debug' }))
}

/**
 * Writes the time, which draws the pane again; false once nothing is known to run. A subagent whose
 * end never arrived is closed as the engine lists it. One it does not list stays as it is, and only
 * its open calls keep the clock running: its next call starts the clock again.
 */
async function tick($: EngineInterface): Promise<boolean> {
  const running = (await read($, tree)).filter(isRunning)
  if (running.length === 0) return false
  const at = await $.clock.now()
  const subagents = running.filter((n) => n.kind === 'agent')
  const listed = subagents.length === 0 ? [] : await $.agent.list().catch(() => [])
  for (const { id } of subagents) {
    const standing = standingOf(listed, id)
    if (standing === 'live' || standing === 'unlisted') continue
    await update($, tree, (all) => endAgent(all, id, standing, at))
  }
  await update($, now, () => at)
  return (await read($, tree)).some(
    (n) => isRunning(n) && (n.kind !== 'agent' || standingOf(listed, n.id) === 'live'),
  )
}

/** Counts running times up, until a tick finds nothing running. */
function startClock($: EngineInterface): void {
  clock.start(
    (fn) => $.clock.every(TICK_MS, fn),
    () => tick($),
  )
}

/** Draws a row as running, under its agent or, for an agent the tree does not know, under main. */
async function begin($: EngineInterface, node: Omit<OpenNode, 'at'>): Promise<void> {
  const at = await $.clock.now()
  await update($, tree, (all) => {
    const main = { id: MAIN, kind: 'main', parentId: null, label: MAIN, at } as const
    const rooted = all.some((n) => n.id === MAIN) ? all : openNode(all, main)
    const parentId = rooted.some((n) => n.id === node.parentId) ? node.parentId : MAIN
    return openNode(rooted, { ...node, parentId, at }, MAX_NODES)
  })
  startClock($)
}

async function noteFile($: EngineInterface, touch: FileTouch, agentId: string): Promise<void> {
  const { path } = touch
  await update($, files, (all) => touchFile(all, { path, changed: touch.op === 'write', agentId }))
  if (!hasImports(path) || !isInside(path) || isProtectedPath(path)) return
  sources.set(path, (await $.fs.read(`${cwd}/${path}`)).slice(0, MAX_SOURCE))
  const listed = new Set((await read($, files)).map((file) => file.path))
  for (const known of sources.keys()) if (!listed.has(known)) sources.delete(known)
  await update($, files, (all) => linkFiles(all, sources))
}

/** Draws a call as it starts, and answers the file it works on. */
async function beginCall($: EngineInterface, e: ToolCallInput): Promise<FileTouch | null> {
  const file = fileOf(e.tool, e, cwd)
  if (e.agentId !== undefined) {
    const path = 'file_path' in e && typeof e.file_path === 'string' ? e.file_path : null
    nodes = recordToolCall(nodes, e.agentId, path)
    const at = await $.clock.now()
    await update($, agents, () => rowsOf(at))
  }
  if (!isDrawn(e.tool)) return null
  await begin($, {
    id: e.tool_use_id,
    kind: 'tool',
    parentId: e.agentId ?? MAIN,
    label: labelOf(e.tool, e, file),
    files: file === null ? [] : [file],
  })
  void openByItself($).catch(() => undefined)
  return file
}

/** Opens the pane once per session, never taking focus. One the person closed stays closed. */
async function openByItself($: EngineInterface): Promise<void> {
  if (isOpening || (await read($, autoOpen)) !== 'not yet') return
  if ((await $.store.get('open')) === 'off' || isOpening) return
  isOpening = true
  const opened = await $.ui.open({ id: PANE, title: 'Agents' })
  await update($, autoOpen, () => (opened.isPlaced ? 'placed' : 'no room'))
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    await registerCommand($, {
      name: 'subagents',
      description: 'Live map of the agents, their tool calls and the files they touch',
      argumentHint: '[auto|off]',
      immediate: true,
    })
    // This event fires again after a reload, which stopped the clock of work still under way.
    if ((await read($, tree)).some(isRunning)) startClock($)
    return next(e)
  })

  on('command.run', { command: 'subagents' }, async ($, e) => {
    const word = e.args.trim()
    if (word === 'auto' || word === 'off') {
      await $.store.set('open', word)
      return {
        text:
          word === 'auto'
            ? 'The agents pane opens by itself when work starts.'
            : 'The agents pane no longer opens by itself. /subagents opens it.',
      }
    }
    if (word !== '') return { text: USAGE }
    const opened = await $.ui.open({ id: PANE, title: 'Agents' })
    if (opened.isPlaced) await update($, autoOpen, () => 'placed')
    return { text: 'Agent activity pane opened.' }
  })

  on('turn.start', async ($, e, next) => {
    const { agentId } = e
    await beside($, async () => {
      const at = await $.clock.now()
      if (agentId === undefined) {
        const label = e.text.trim() === '' ? MAIN : `${MAIN}: ${clip(e.text)}`
        await update($, tree, (all) => {
          const main = openNode([], { id: MAIN, kind: 'main', parentId: null, label, at })
          return [...main, ...carriedOver(all)]
        })
      } else {
        // A resumed subagent runs again on the row it had. A new one is drawn by agent.spawn.
        await update($, tree, (all) => {
          const known = all.find((n) => n.id === agentId)
          return known === undefined || isRunning(known) ? all : openNode(all, { ...known, at })
        })
      }
      startClock($)
    })
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    const { agentId } = result
    if (agentId === undefined) return result
    await beside($, async () => {
      const at = await $.clock.now()
      const isReview = REVIEW_PATTERN.test(e.subagentType) || REVIEW_PATTERN.test(e.description)
      nodes = spawnAgent(nodes, {
        id: agentId,
        parentId: e.parentAgentId ?? null,
        subagentType: e.subagentType,
        description: e.description,
        at,
      })
      await update($, agents, () => rowsOf(at))
      await begin($, {
        id: agentId,
        kind: 'agent',
        parentId: e.parentAgentId ?? MAIN,
        label: `${isReview ? '[review] ' : ''}${e.subagentType}: ${clip(e.description)}`,
      })
      void openByItself($).catch(() => undefined)
    })
    return result
  })

  on('agent.report', async ($, e, next) => {
    const ran = await next(e)
    await beside($, async () => {
      const at = await $.clock.now()
      nodes = finishAgent(nodes, { id: e.agentId, status: e.status, report: e.text, at })
      await update($, agents, () => rowsOf(at))
      const status = e.status === 'stopped' ? 'cancelled' : e.status
      await update($, tree, (all) => endAgent(all, e.agentId, status, at))
    })
    return ran
  })

  on('turn.complete', async ($, e, next) => {
    const status =
      e.reason === 'answer' ? 'completed' : e.reason === 'aborted' ? 'cancelled' : 'failed'
    await beside($, async () => {
      const at = await $.clock.now()
      await update($, tree, (all) => endAgent(all, e.agentId ?? MAIN, status, at))
    })
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const file = await beside($, () => beginCall($, e))
    let isDone = false
    try {
      const result = await next(e)
      isDone = result.deny === undefined && result.isError !== true
      return result
    } finally {
      await beside($, async () => {
        if (!isDrawn(e.tool)) return
        const at = await $.clock.now()
        const status = isDone ? 'completed' : 'failed'
        await update($, tree, (all) => closeNode(all, e.tool_use_id, { status, at }))
        if (isDone && file) void noteFile($, file, e.agentId ?? MAIN).catch(() => undefined)
      })
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const { Box } = kit
    const all = await read($, tree)
    const touched = await read($, files)
    await read($, now) // the clock writes it each second, which draws the pane again
    if (all.length === 0) {
      return empty(kit, 'Nothing is running yet.', 'ask Claude for something and watch it here')
    }
    const at = await $.clock.now()
    const running = all.filter(isRunning).length
    const tools = all.filter((n) => n.kind === 'tool').length
    const agentCount = all.filter((n) => n.kind === 'agent').length
    // Two rows go to the title. The files take what they need, up to 40% of the rest.
    const rows = Math.max(8, (e.props.scroll?.bodyRows ?? DEFAULT_BODY_ROWS) - 2)
    const inUse = filesInUse(all)
    const fileRows = fileSection(kit, touched, inUse, Math.floor(rows * 0.4))
    return (
      <Box flexDirection="column">
        {header(kit, {
          title: 'Mission control',
          meta: `${agentCount} agent(s) · ${tools} tools`,
          badge: chip(kit, `${running} running`, statusLook(running > 0 ? 'running' : 'completed')),
        })}
        {treeSection(kit, all, at, rows - fileRows.length)}
        {fileRows}
      </Box>
    )
  })

  // A live line above the prompt while a subagent works, or for any work when the pane has no room.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const all = await read($, tree)
    const placed = await read($, autoOpen)
    const working = all.filter((n) => n.kind !== 'main' && isRunning(n))
    const subagents = all.filter((n) => n.kind === 'agent')
    const busy = subagents.filter(isRunning)
    const current = placed === 'no room' ? working.at(-1) : busy.at(-1)
    if (current === undefined) return next(e)
    await read($, now)
    const at = await $.clock.now()
    const segments: Segment[] = [
      { text: `${all.filter((n) => n.kind === 'tool').length} tools` },
      { text: `${current.label} ${durationLabel(current, at)}`, tone: 'subtle' },
    ]
    if (subagents.length > 0) {
      const text = `${busy.length}/${subagents.length} agents`
      segments.unshift({ text, tone: 'claude', bold: true })
    }
    if (placed === 'no room') segments.push({ text: '/subagents', tone: 'suggestion' })
    return band($.ui.resolve(e), 'mission', segments)
  })
}

/** The tree in at most `max` rows: what runs is always there, older finished calls give way. */
function treeSection(kit: Kit, all: readonly LiveNode[], at: number, max: number) {
  const { Box, Text } = kit
  const shown = all.length > max ? fitNodes(all, max - 1) : all
  const hidden = all.length - shown.length
  const rows = treeLines({ nodes: shown }).map(({ prefix, node }) => {
    const look = statusLook(node.status)
    return (
      <Box key={node.id} flexDirection="row" justifyContent="space-between">
        <Text wrap="truncate-end">
          <Text dimColor>{prefix}</Text>
          <Text color={look.tone}>{look.glyph} </Text>
          <Text weight={node.kind === 'tool' ? 'regular' : 'bold'}>{node.label}</Text>
        </Text>
        <Text color={isRunning(node) ? look.tone : 'inactive'}>{durationLabel(node, at)}</Text>
      </Box>
    )
  })
  if (hidden > 0) rows.unshift(<Text dimColor>{`… ${hidden} earlier call(s) not shown`}</Text>)
  return rows
}

/** The touched files in at most `max` rows, each under the file that imports it; [] with none. */
function fileSection(
  kit: Kit,
  touched: readonly LiveFile[],
  inUse: ReadonlyMap<string, FileTouch['op']>,
  max: number,
) {
  const { Box, Text } = kit
  // A file being read for the first time is not on the list until the read succeeds.
  const known = new Set(touched.map((file) => file.path))
  const opening = [...inUse.keys()].filter((path) => !known.has(path))
  const all: LiveFile[] = [
    ...touched,
    ...opening.map((path) => ({ path, changed: false, agents: [], imports: [] })),
  ]
  if (all.length === 0) return []
  const changed = touched.filter((file) => file.changed).length
  // The title takes two rows. The newest files stay when there are too many.
  const lines = fileLines(all)
  const room = Math.max(1, max - 2)
  const recent = new Set(all.slice(-room).map((file) => file.path))
  const shown = lines.length > room ? fileLines(all.filter((f) => recent.has(f.path))) : lines
  return [
    <Text> </Text>,
    <Text>
      <Text weight="bold">Code touched</Text>
      <Text dimColor>{`  ${touched.length} files · ${changed} changed`}</Text>
    </Text>,
    ...shown.slice(0, room).map(({ prefix, file, isRepeat }) => {
      const state = fileState(file, inUse.get(file.path), isRepeat)
      const shared = file.agents.length > 1 ? ` · ${file.agents.length} agents` : ''
      return (
        <Box key={`${prefix}${file.path}`} flexDirection="row" justifyContent="space-between">
          <Text wrap="truncate-end">
            <Text dimColor>{prefix}</Text>
            <Text color={state.tone}>{`${state.glyph} ${file.path}`}</Text>
          </Text>
          <Text dimColor>{`${state.word}${shared}`}</Text>
        </Box>
      )
    }),
  ]
}

function fileState(file: LiveFile, op: FileTouch['op'] | undefined, isRepeat: boolean) {
  if (op === 'read') return { tone: 'suggestion', glyph: '◉', word: 'reading now' } as const
  if (op !== undefined) return { tone: 'warning', glyph: '✎', word: 'editing now' } as const
  if (isRepeat) return { tone: 'inactive', glyph: '↑', word: 'shown above' } as const
  if (file.changed) return { tone: 'success', glyph: '✓', word: 'changed' } as const
  return { tone: 'inactive', glyph: '·', word: 'read' } as const
}

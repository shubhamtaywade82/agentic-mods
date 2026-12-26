import type { EngineInterface, On, ToolCallInput } from 'claude-code'
import {
  InMemoryTrace,
  aside,
  durationLabel,
  liveClock,
  redact,
  registerCommand,
  renderTree,
  standingOf,
  treeLines,
} from '@agentic-mods/core'
import { chip, empty, header, statusLook } from '../../../packages/core/src/ui'
import {
  openAgent,
  openTool,
  summarize,
  traceSpinnerSuffix,
  fileTouchFromTool,
} from './lib/summary'

const PANE = 'trace'
const TICK_MS = 1000
const trace = new InMemoryTrace()
// Open tool node -> the subagent running it; undefined for the main agent.
const openTools = new Map<string, string | undefined>()
// Subagent id (from agent.spawn's result) -> its trace node.
const agentNodes = new Map<string, string>()
let mainId = trace.open({ kind: 'main', label: 'main', parentId: null })

function strField(e: unknown, key: string): string | undefined {
  if (typeof e !== 'object' || e === null) return undefined
  const v = (e as Record<string, unknown>)[key]
  return typeof v === 'string' && v.length > 0 ? v : undefined
}

/** A field a row shows, its secrets gone while they are still whole: the row cuts it to length. */
function shownField(e: unknown, key: string): string | undefined {
  const v = strField(e, key)
  return v === undefined ? undefined : redact(v)
}

// Counts running times up while something runs. A reload starts over with none.
const clock = liveClock()

/** The tree's own work beside an event, which goes through untouched even when this fails. */
function beside<T>($: EngineInterface, work: () => T | Promise<T>): Promise<T | undefined> {
  return aside(work, (text) => $.ui.log(text, { to: 'debug' }))
}

/**
 * Draws again; false once nothing is known to run. The main node stays open all session. A subagent
 * whose end never arrived is closed as the engine lists it. One it does not list stays as it is,
 * and only its open calls keep the clock running.
 */
async function tick($: EngineInterface): Promise<boolean> {
  const running = trace.snapshot().nodes.filter((n) => n.kind !== 'main' && n.status === 'running')
  if (running.length === 0) return false
  const at = await $.clock.now()
  const listed = running.some((n) => n.kind === 'agent') ? await $.agent.list().catch(() => []) : []
  const unlisted = new Set<string>()
  for (const [agentId, node] of agentNodes) {
    const standing = standingOf(listed, agentId)
    if (standing === 'unlisted') unlisted.add(node)
    else if (standing !== 'live') trace.close(node, { status: standing, at })
  }
  $.ui.invalidate('ui.render')
  return trace
    .snapshot()
    .nodes.some((n) => n.kind !== 'main' && n.status === 'running' && !unlisted.has(n.id))
}

/** Draws what just started, and again each second until nothing runs. */
function drawLive($: EngineInterface): void {
  $.ui.invalidate('ui.render')
  clock.start(
    (fn) => $.clock.every(TICK_MS, fn),
    () => tick($),
  )
}

/** Opens the row of a call that starts, with the file it names. */
function openCall(e: ToolCallInput, at: number): string {
  const agentId = strField(e, 'agentId')
  const parentId = agentNodes.get(agentId ?? '') ?? mainId
  const tool = strField(e, 'tool')
  const id = openTool(trace, parentId, tool, shownField(e, 'command'), at)
  openTools.set(id, agentId)
  const touch = fileTouchFromTool(tool, strField(e, 'file_path'))
  if (touch) trace.touchFile(id, touch)
  return id
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'trace-tree',
      description: 'Show the hierarchical execution tree for this session',
      immediate: true,
    })
    await registerCommand($, {
      name: 'trace-summary',
      description: 'One-line summary of the execution tree (counts, running nodes)',
    })
    clock.stop()
    trace.reset()
    openTools.clear()
    agentNodes.clear()
    mainId = trace.open({ kind: 'main', label: 'main', parentId: null })
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    let id: string | undefined
    await beside($, async () => {
      const parentId = agentNodes.get(strField(e, 'parentAgentId') ?? '') ?? mainId
      const at = await $.clock.now()
      id = openAgent(trace, parentId, strField(e, 'subagentType'), shownField(e, 'description'), at)
      drawLive($)
    })
    const settle = (agentId: string | undefined, reason: string) =>
      beside($, async () => {
        if (id === undefined) return
        if (agentId !== undefined) return void agentNodes.set(agentId, id)
        const at = await $.clock.now()
        trace.close(id, { status: 'failed', note: redact(reason), at })
      })
    try {
      const res = await next(e)
      await settle(strField(res, 'agentId'), strField(res, 'deny') ?? 'not started')
      return res
    } catch (err) {
      await settle(undefined, String(err))
      throw err
    }
  })

  on('tool.call', async ($, e, next) => {
    let id: string | undefined
    await beside($, async () => {
      const at = await $.clock.now()
      id = openCall(e, at)
      drawLive($)
    })
    const close = (status: 'completed' | 'failed', note?: string) =>
      beside($, async () => {
        if (id === undefined) return
        const at = await $.clock.now()
        trace.close(id, { status, at, ...(note !== undefined && { note: redact(note) }) })
        openTools.delete(id)
        $.ui.invalidate('ui.render')
      })
    try {
      const res = await next(e)
      await close(res.deny !== undefined || res.isError === true ? 'failed' : 'completed')
      return res
    } catch (err) {
      await close('failed', String(err))
      throw err
    }
  })

  on('turn.complete', async ($, e, next) => {
    await beside($, async () => {
      const at = await $.clock.now()
      const agentId = strField(e, 'agentId')
      const agentNode = agentNodes.get(agentId ?? '')
      if (agentNode) {
        trace.close(agentNode, { status: 'completed', at })
        agentNodes.delete(agentId as string)
      } else {
        // Only the tools of the agent whose turn ended: another agent's may still be running.
        for (const [id, owner] of openTools) {
          if (owner !== agentId) continue
          trace.close(id, { status: 'cancelled', note: 'open at turn.complete', at })
          openTools.delete(id)
        }
      }
      $.ui.invalidate('ui.render')
    })
    return next(e)
  })

  on('ui.render', { component: 'Spinner' }, async (_$, e, next) => {
    const suffix = `${e.props.suffix ?? ''}${traceSpinnerSuffix(summarize(trace))}`
    return next({ ...e, props: { ...e.props, suffix } })
  })

  on('command.run', { command: 'trace-tree' }, async ($) => {
    if (!trace.get('main')) {
      mainId = trace.open({ kind: 'main', label: 'main', parentId: null })
    }
    await $.ui.open({ id: PANE, title: 'Trace' }).catch(() => undefined)
    return { text: renderTree(trace.snapshot()) }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const { Box, Text } = kit
    const lines = treeLines(trace.snapshot())
    if (lines.length === 0)
      return empty(kit, 'Nothing has run yet.', 'work in the session, then /trace-tree')
    const s = summarize(trace)
    const now = await $.clock.now()
    return (
      <Box flexDirection="column">
        {header(kit, {
          title: 'Trace',
          meta: `${s.agents} agent(s) · ${s.tools} tool(s)`,
          badge:
            s.failed > 0
              ? chip(kit, `${s.failed} failed`, statusLook('failed'))
              : chip(
                  kit,
                  `${s.running} running`,
                  statusLook(s.running > 0 ? 'running' : 'completed'),
                ),
        })}
        {lines.map(({ prefix, node }) => {
          const look = statusLook(node.status)
          return (
            <Box key={node.id} flexDirection="row" justifyContent="space-between">
              <Text wrap="truncate-end">
                <Text dimColor>{prefix}</Text>
                <Text color={look.tone}>{look.glyph} </Text>
                <Text weight={node.kind === 'tool' ? 'regular' : 'bold'}>{node.label}</Text>
                {node.files.length > 0 ? (
                  <Text dimColor>{`  ${node.files.length} file(s)`}</Text>
                ) : null}
              </Text>
              <Text dimColor>{durationLabel(node, node.kind === 'main' ? undefined : now)}</Text>
            </Box>
          )
        })}
      </Box>
    )
  })

  on('command.run', { command: 'trace-summary' }, async () => {
    const s = summarize(trace)
    return {
      text: `trace summary: ${s.total} nodes (${s.agents} agents, ${s.tools} tools; ${s.running} running, ${s.failed} failed, ${s.completed} completed)`,
    }
  })
}

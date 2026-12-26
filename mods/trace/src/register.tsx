import type { EngineInterface, On, Timer } from 'claude-code'
import {
  InMemoryTrace,
  durationLabel,
  registerCommand,
  renderTree,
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

// Counts running times up. It is there only while something runs; a reload drops it.
let ticker: Timer | undefined

/** True while a tool or a subagent runs. The main node stays open for the whole session. */
function isWorking(): boolean {
  return trace.snapshot().nodes.some((node) => node.kind !== 'main' && node.status === 'running')
}

function stopClock(): void {
  ticker?.cancel()
  ticker = undefined
}

/** Draws what just started, and again each second until nothing runs. */
function drawLive($: EngineInterface): void {
  $.ui.invalidate('ui.render')
  ticker ??= $.clock.every(TICK_MS, () => {
    if (!isWorking()) return stopClock()
    $.ui.invalidate('ui.render')
  })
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
    stopClock()
    trace.reset()
    openTools.clear()
    agentNodes.clear()
    mainId = trace.open({ kind: 'main', label: 'main', parentId: null })
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const parentId = agentNodes.get(strField(e, 'parentAgentId') ?? '') ?? mainId
    const id = openAgent(
      trace,
      parentId,
      strField(e, 'subagentType'),
      strField(e, 'description'),
      await $.clock.now(),
    )
    drawLive($)
    const res = await next(e)
    const agentId = strField(res, 'agentId')
    if (agentId) agentNodes.set(agentId, id)
    else {
      const note = strField(res, 'deny') ?? 'not started'
      trace.close(id, { status: 'failed', note, at: await $.clock.now() })
    }
    return res
  })

  on('tool.call', async ($, e, next) => {
    const parentId = agentNodes.get(strField(e, 'agentId') ?? '') ?? mainId
    const at = await $.clock.now()
    const id = openTool(trace, parentId, strField(e, 'tool'), strField(e, 'command'), at)
    openTools.set(id, strField(e, 'agentId'))
    const touch = fileTouchFromTool(strField(e, 'tool'), strField(e, 'file_path'))
    if (touch) trace.touchFile(id, touch)
    drawLive($)
    try {
      const res = await next(e)
      const failed = res.deny !== undefined || res.isError === true
      trace.close(id, { status: failed ? 'failed' : 'completed', at: await $.clock.now() })
      return res
    } catch (err) {
      trace.close(id, { status: 'failed', note: String(err), at: await $.clock.now() })
      throw err
    } finally {
      openTools.delete(id)
      $.ui.invalidate('ui.render')
    }
  })

  on('turn.complete', async ($, e, next) => {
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

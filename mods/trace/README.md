# trace

An execution observability mod for Claude Code. It listens to the session lifecycle (`session.start`, `agent.spawn`, `tool.call`, `turn.complete`) and builds a **bounded hierarchical runtime tree**: main agent → subagents → tool calls, with parent/child links, per-node status (running/completed/failed/cancelled), duration, and the files each node touched.

A flat counter shows how many calls ran; `trace` records the _shape_ of the run, so you can answer "which subagent did what, and where did it fail?".

## Commands

- `/trace-tree` — full indented execution tree for the session, in a live pane; it also opens while Claude is working
- `/trace-summary` — one-line counts (running/completed/failed, agents, tools, files touched)
- Spinner suffix shows `running / total nodes (agents, tools)` live

## Architecture

- `packages/core/src/trace.ts` — the tree itself (pure, runtime-agnostic, bounded to 500 nodes by default with leaf-first eviction). `mission-control` draws from the same one
- `src/lib/summary.ts` — event→store mapping helpers + summary stats (pure)
- `src/register.tsx` — thin adapter wiring host events to the store

The pane draws a call or subagent the moment it starts and counts its time up each second. The clock runs only while something does. `mission-control` shows the current turn; `trace` keeps the whole session.

## Bound memory

The store caps tracked nodes (default 500). When full, the oldest _leaf_ node is evicted first — never the main agent — so the tree structure stays intact while bounded.

## Develop

```bash
claude --plugin-dir ./mods/trace
claude plugin validate ./mods/trace
claude plugin test ./mods/trace
```

Requires Claude Code v2.1.330 or later. Tested with 2.1.332.

## Install

```
/plugin install trace --marketplace shubhamtaywade82/agentic-mods
```

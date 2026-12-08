import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import {
  ADAPTERS,
  buildRubyGraph,
  buildTypeScriptGraph,
  dependentsOf,
  type GitRunner,
  parseNameList,
  workingTreeChanges,
  registerCommand,
} from '@agentic-mods/core'
import type { ImpactStatus } from '../types'
import { chip, header, mark, verdictLook } from '../../../packages/core/src/ui'

const PANE = 'test-impact'
const MAX_FILES = 3000
const MAX_BYTES = 300_000
const JS_SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const RUBY_SOURCE = /\.rb$/
const SHARED_CONFIG =
  /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|tsconfig[^/]*\.json|jest\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|babel\.config\.[cm]?[jt]s|eslint\.config\.[cm]?[jt]s|turbo\.json|Gemfile|Gemfile\.lock|config\/routes\.rb|config\/application\.rb|db\/schema\.rb|db\/structure\.sql|spec\/rails_helper\.rb|spec\/spec_helper\.rb|test\/test_helper\.rb)$/

function isSupportedSource(path: string): boolean {
  return JS_SOURCE.test(path) || RUBY_SOURCE.test(path)
}

function isSupportedTest(path: string): boolean {
  return ADAPTERS.javascript.isTestFile(path) || ADAPTERS.ruby.isTestFile(path)
}

function buildDependencyGraph(sources: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const jsSources = new Map<string, string>()
  const rubySources = new Map<string, string>()
  for (const [path, text] of sources) {
    if (JS_SOURCE.test(path)) jsSources.set(path, text)
    else if (RUBY_SOURCE.test(path)) rubySources.set(path, text)
  }
  const graph = buildTypeScriptGraph(jsSources)
  for (const [path, edges] of buildRubyGraph(rubySources)) graph.set(path, edges)
  return graph
}

const IDLE: ImpactStatus = { selection: [], untested: [], full: false, reason: 'not computed yet' }
const impact = atom({ plugin: 'test-impact', key: 'impact' } as const, IDLE, { shape: 'impact-1' })

function runnerOf($: EngineInterface): GitRunner {
  return async (argv) => {
    const result = await $.process.run(argv)
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr }
  }
}

function fullSuite(reason: string): ImpactStatus {
  return { selection: [], untested: [], full: true, reason }
}

/** Reads the sources that fit the size cap; returns how many were left out. */
async function readSources($: EngineInterface, paths: readonly string[]) {
  const sources = new Map<string, string>()
  let skipped = Math.max(0, paths.length - MAX_FILES)
  for (const path of paths.slice(0, MAX_FILES)) {
    try {
      if ((await $.fs.stat(path)).size <= MAX_BYTES) sources.set(path, await $.fs.read(path))
      else skipped += 1
    } catch {
      skipped += 1
    }
  }
  return { sources, skipped }
}

async function computeImpact($: EngineInterface): Promise<ImpactStatus> {
  const run = runnerOf($)
  const tracked = await run(['git', 'ls-files', '-z'])
  if (tracked.exitCode !== 0) return fullSuite('not a git repository; run the full suite')
  const changed = await workingTreeChanges(run)
  if (changed === null) return fullSuite('git status failed, so the impact is unknown')
  const changedPaths = changed.map((entry) => entry.path)
  if (changedPaths.some((path) => SHARED_CONFIG.test(path))) {
    return fullSuite('shared configuration changed: run the full suite')
  }
  // Untracked files are not in ls-files but are part of the change.
  const candidates = new Set([...parseNameList(tracked.stdout), ...changedPaths])
  const { sources, skipped } = await readSources($, [...candidates].filter(isSupportedSource))
  const graph = buildDependencyGraph(sources)
  const changedSource = changedPaths.filter((path) => sources.has(path))
  const reached = new Set([...dependentsOf(graph, changedSource), ...changedSource])
  const selection = [...reached].filter(isSupportedTest).sort()
  const untested = changedSource
    .filter((path) => !isSupportedTest(path))
    .filter((path) => ![...dependentsOf(graph, [path])].some(isSupportedTest))
    .sort()
  const traced =
    changedSource.length === 0
      ? 'no JavaScript, TypeScript, or Ruby source changed'
      : `${changedSource.length} changed source file(s) traced through the import graph`
  const reason =
    skipped > 0 ? `${traced}; ${skipped} file(s) too large or unreadable were left out` : traced
  return { selection, untested, full: false, reason }
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'impact',
      description: 'Select the tests that the current changes reach',
    })
    return next(e)
  })

  on('command.run', { command: 'impact' }, async ($) => {
    const result = await computeImpact($)
    await update($, impact, () => result)
    await $.ui.open({ id: PANE, title: 'Test impact' })
    if (result.full) return { text: `Run the full suite: ${result.reason}` }
    const lines = [
      `${result.reason}`,
      `tests to run (${result.selection.length}): ${result.selection.join(', ') || 'none reach the change'}`,
      `changed code with no test reaching it: ${result.untested.join(', ') || 'none'}`,
    ]
    return { text: lines.join('\n') }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e)
    const { Box, Text } = kit
    const current = await read($, impact)
    return (
      <Box flexDirection="column">
        {header(kit, {
          title: 'Test impact',
          meta: current.full ? 'full suite' : `${current.selection.length} test(s)`,
          badge: current.full
            ? chip(kit, 'FULL SUITE', verdictLook('WARN'))
            : chip(
                kit,
                current.untested.length > 0 ? `${current.untested.length} untested` : 'covered',
                verdictLook(current.untested.length > 0 ? 'WARN' : 'PASS'),
              ),
        })}
        <Text dimColor>{current.reason}</Text>
        {current.selection.length === 0 ? null : (
          <Box flexDirection="column" marginTop={1}>
            <Text weight="bold">Tests to run</Text>
            {current.selection.map((path) => mark(kit, path, verdictLook('PASS')))}
          </Box>
        )}
        {current.untested.length === 0 ? null : (
          <Box flexDirection="column" marginTop={1}>
            <Text weight="bold">Changed code no test reaches</Text>
            {current.untested.map((path) => mark(kit, path, verdictLook('WARN')))}
          </Box>
        )}
      </Box>
    )
  })
}

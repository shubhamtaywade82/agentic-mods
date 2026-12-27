import { atom, update } from 'claude-code'
import type { EngineInterface, On, ToolCallResult } from 'claude-code'

import {
  classifyMigrationSql,
  type MigrationFinding,
  MIGRATION_PATH,
  normalizePath,
  truncate,
  registerCommand,
  noteUnchecked,
} from '@agentic-mods/core'
import type { MigrationStatus } from '../types'

const IDLE: MigrationStatus = { verdict: 'UNKNOWN', findings: [] }
const status = atom({ plugin: 'migration-sentinel', key: 'status' } as const, IDLE, {
  shape: 'status-1',
})

function verdictOf(findings: readonly MigrationFinding[]): MigrationStatus['verdict'] {
  if (findings.some((item) => item.severity === 'destructive')) return 'FAIL'
  if (findings.length > 0) return 'UNKNOWN'
  return 'PASS'
}

async function publish(
  $: EngineInterface,
  path: string,
  findings: readonly MigrationFinding[],
): Promise<void> {
  const lines = findings.map(
    (item) => `${path}:${item.line} ${item.severity} ${item.rule}: ${truncate(item.text, 160)}`,
  )
  await update($, status, () => ({ verdict: verdictOf(findings), findings: lines.slice(0, 50) }))
  for (const finding of findings) {
    if (finding.severity === 'destructive') {
      $.ui.toast(`migration-sentinel: ${finding.rule} in ${path}. Review before release.`)
    }
  }
}

const UNCHECKED =
  'migration-sentinel: the edit was made, but checking it for destructive SQL failed. ' +
  'Review this migration by hand.'

/** A check that did not run must not leave the last PASS standing. */
async function markUnchecked($: EngineInterface, path: string): Promise<void> {
  try {
    await update($, status, (state) => ({
      ...state,
      verdict: state.verdict === 'FAIL' ? ('FAIL' as const) : ('UNKNOWN' as const),
      findings: [`${path}: not checked; review it by hand`, ...state.findings].slice(0, 50),
    }))
  } catch {
    // the notice and the note on the result still say it
  }
}

/** The call goes on when this hook crashes. The person and Claude are both told it went unchecked. */
async function goOnUnchecked<R extends ToolCallResult>(
  $: EngineInterface,
  path: string,
  ran: Promise<R>,
): Promise<R> {
  const result = await ran // a failure beneath is not this mod's, so it is passed on as it is
  const noted = noteUnchecked(result, UNCHECKED)
  if (noted === result) return result
  await markUnchecked($, path)
  try {
    $.ui.toast(UNCHECKED)
  } catch {
    // the note on the result still says it
  }
  return noted
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await registerCommand($, {
      name: 'migration',
      description: 'Check a migration file: /migration check <path>',
    })
    return next(e)
  })

  on('command.run', { command: 'migration' }, async ($, e) => {
    const [subcommand = '', ...rest] = e.args.trim().split(/\s+/)
    if (subcommand !== 'check' || rest.length === 0) {
      return { text: 'Usage: /migration check <path to a migration file>' }
    }
    const path = normalizePath(rest.join(' '))
    let sql: string
    try {
      sql = await $.fs.read(path)
    } catch {
      return { text: `Cannot read ${path}. Check the path, relative to the repository root.` }
    }
    const findings = classifyMigrationSql(sql)
    await publish($, path, findings)
    if (findings.length === 0) return { text: `${path}: no destructive or locking patterns found.` }
    return {
      text: findings.map((item) => `line ${item.line}: ${item.severity} ${item.rule}`).join('\n'),
    }
  })

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    if (MIGRATION_PATH.test(e.file_path)) {
      await publish($, e.file_path, classifyMigrationSql(e.new_string))
    }
    return next(e)
  }).catch(($, e, next) => goOnUnchecked($, e.file_path, next(e)))

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    if (MIGRATION_PATH.test(e.file_path)) {
      await publish($, e.file_path, classifyMigrationSql(e.content))
    }
    return next(e)
  }).catch(($, e, next) => goOnUnchecked($, e.file_path, next(e)))
}

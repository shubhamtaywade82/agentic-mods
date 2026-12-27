// packages/core/src/tdd.ts
//
// Failure classification for a failing test run. The TDD *state machine*
// (idle/red/green/refactor/complete) is not here: the kit owns that
// (RP-02). This module keeps only the pure classifier the mods use to
// turn a test run's output into a verdict — the engine decides what to
// do with the verdict.
//
// SPEC §12.5 / POL-08: a classifier that cannot tell is 'unknown', never
// a pass; the host fails closed on that.

export type FailureKind = 'behavioral' | 'environment' | 'unknown'

const COMPILE_OR_LOAD_ERROR =
  /Cannot find module|MODULE_NOT_FOUND|ModuleNotFoundError|ImportError|SyntaxError|error TS\d+|Could not resolve|compilation failed|cannot find symbol|undefined reference/i
const RUNTIME_ENV_ERROR = /command not found|ENOENT|ECONNREFUSED/i
const ASSERTION_ERROR = /\bAssertionError\b|\bAssertionFailed\b/i
const BEHAVIORAL =
  /AssertionError|AssertionFailed|expect\(|toBe\(|toEqual\(|Expected|Received|assert(ion)?\s|\bFAIL\b|\d+ failed|failures?:\s*[1-9]/i

/** Classifies a failing test run from its output. Compile/load errors take precedence, while assertions quoting runtime ENOENT/ECONNREFUSED stay behavioral. */
export function classifyFailure(stdout: string, stderr: string): FailureKind {
  const text = `${stdout}\n${stderr}`
  if (COMPILE_OR_LOAD_ERROR.test(text)) return 'environment'
  if (ASSERTION_ERROR.test(text)) return 'behavioral'
  if (RUNTIME_ENV_ERROR.test(text)) return 'environment'
  if (BEHAVIORAL.test(text)) return 'behavioral'
  return 'unknown'
}

// plugins/secret-guard/policies/detect/detector.ts
//
// Finds every built-in rule match in a text. A finding carries the exact span
// of the secret value and a preview; it never carries the value itself.

import { BUILTIN_DETECTION_RULES } from './rules';
import type { DetectionRule, SecretFinding, SecretSource } from './types';

interface CompiledRule {
  rule: DetectionRule;
  pattern: RegExp;
}

/** One scan in progress: the text, its origin, and the findings collected so far. */
interface Scan {
  readonly text: string;
  readonly source: SecretSource;
  readonly filePath: string | undefined;
  readonly findings: SecretFinding[];
}

function redactedPreview(value: string): string {
  if (value.length < 12) {
    return `[REDACTED:${value.length}]`;
  }
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

const COMPILED_BUILTINS: ReadonlyArray<CompiledRule> = BUILTIN_DETECTION_RULES.filter(
  (r) => r.enabled,
).map((rule) => ({ rule, pattern: new RegExp(rule.pattern, 'gd') }));

/** The 1-based line and column of an offset in the text. */
function lineAndColumn(text: string, offset: number): { line: number; column: number } {
  const lines = text.slice(0, offset).split('\n');
  return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 };
}

/**
 * A rule with a capture group matches the group; else the whole match. The
 * `d` flag gives the exact span of whichever group was used, so a value that
 * also occurs earlier in the match cannot shift the offset.
 */
function captureSpan(m: RegExpExecArray, rule: DetectionRule): [number, number] {
  const groupIndex = m[1] !== undefined ? 1 : 0;
  const span = m.indices?.[groupIndex];
  if (span === undefined) throw new Error(`rule ${rule.id} produced no capture indices`);
  return span;
}

function findingAt(scan: Scan, rule: DetectionRule, span: readonly [number, number]): SecretFinding {
  const value = scan.text.slice(span[0], span[1]);
  const { line, column } = lineAndColumn(scan.text, span[0]);
  return {
    id: `F-${scan.findings.length + 1}`,
    kind: rule.kind,
    location: {
      ...(scan.filePath !== undefined ? { filePath: scan.filePath } : {}),
      line,
      column,
      offset: span[0],
      length: value.length,
      source: scan.source,
    },
    severity: rule.severity,
    redactedPreview: redactedPreview(value),
    redacted: false,
  };
}

/** Every match of one rule, in text order. */
function collectRule(scan: Scan, { rule, pattern }: CompiledRule): void {
  pattern.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(scan.text)) !== null) {
    const span = captureSpan(m, rule);
    if (scan.text.slice(span[0], span[1]) === '') continue;
    scan.findings.push(findingAt(scan, rule, span));
    // Avoid an infinite loop on zero-length matches.
    if (m.index === pattern.lastIndex) pattern.lastIndex++;
  }
}

/**
 * Detect secrets in text. Returns findings with redacted previews; never
 * the full secret value.
 */
export function detectSecrets(text: string, source: SecretSource, filePath?: string): SecretFinding[] {
  const scan: Scan = { text, source, filePath, findings: [] };
  for (const compiled of COMPILED_BUILTINS) collectRule(scan, compiled);
  return scan.findings;
}

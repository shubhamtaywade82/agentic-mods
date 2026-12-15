// plugins/secret-guard/policies/detect/scanner.ts
//
// Scans one text under a policy and reports one of five outcomes. A failure
// or a skip is NEVER reported as clean: that is the fail-closed invariant the
// hooks rely on.

import { detectSecrets } from './detector';
import type { RedactionPolicy, ScannerOutcome, ScannerResult, SecretSource } from './types';

/** Why a text is not scanned at all, or undefined when it is to be scanned. */
function skipOutcome(text: string, policy: RedactionPolicy, filePath: string | undefined): ScannerOutcome | undefined {
  if (text.length > policy.maxInputChars) return 'skipped-too-large';
  if (filePath !== undefined && policy.ignorePaths.includes(filePath)) return 'skipped-ignored';
  return undefined;
}

function skippedResult(outcome: ScannerOutcome, chars: number, start: number): ScannerResult {
  return { outcome, findings: [], charsProcessed: chars, durationMs: Date.now() - start };
}

function failedResult(e: unknown, chars: number, start: number): ScannerResult {
  return {
    outcome: 'failed',
    findings: [],
    error: { code: 'SCANNER_ERROR', message: e instanceof Error ? e.message : String(e) },
    charsProcessed: chars,
    durationMs: Date.now() - start,
  };
}

/**
 * Scan text under a policy. One of five outcomes — a failure or skip is
 * NEVER reported as clean.
 */
export function scanText(
  text: string,
  policy: RedactionPolicy,
  source: SecretSource,
  filePath?: string,
): ScannerResult {
  const start = Date.now();
  const chars = text.length;
  const skip = skipOutcome(text, policy, filePath);
  if (skip !== undefined) return skippedResult(skip, chars, start);
  try {
    const findings = detectSecrets(text, source, filePath);
    return {
      outcome: findings.length === 0 ? 'clean' : 'findings',
      findings: findings.map((f) => ({ id: f.id, kind: f.kind, redactedPreview: f.redactedPreview })),
      charsProcessed: chars,
      durationMs: Date.now() - start,
    };
  } catch (e) {
    return failedResult(e, chars, start);
  }
}

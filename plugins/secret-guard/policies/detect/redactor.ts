// plugins/secret-guard/policies/detect/redactor.ts
//
// Replaces every detected value with a placeholder, then VERIFIES the result:
// a finding's `redacted` flag is set only after its value is confirmed gone
// from the output. Overlapping findings merge into one replaced region, and a
// bare copy of a value that no rule's context matched is replaced too.

import { detectSecrets } from './detector';
import { withheldMarker } from './policy';
import type { RedactionPolicy, RedactionResult, SecretFinding, SecretSource } from './types';

interface Span {
  start: number;
  end: number;
  finding: SecretFinding;
}

interface Origin {
  readonly source: SecretSource;
  readonly filePath: string | undefined;
}

const SEVERITY_RANK: Record<string, number> = { low: 0, medium: 1, high: 2, critical: 3 };

function formatPlaceholder(policy: RedactionPolicy, f: SecretFinding): string {
  return policy.placeholderFormat
    .replace('<kind>', f.kind)
    .replace('<id>', f.id)
    .replace('<len>', String(f.location.length));
}

/**
 * Findings can overlap or share a range (a name-anchored rule and a
 * token-shape rule both match one value). Each region must be replaced
 * exactly once: replacing twice uses stale offsets and destroys the text
 * next to the secret. Overlaps merge into one span labelled by the most
 * severe finding.
 */
function mergeSpans(findings: ReadonlyArray<SecretFinding>): Span[] {
  const spans: Span[] = findings
    .map((f) => ({
      start: f.location.offset,
      end: f.location.offset + f.location.length,
      finding: f,
    }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: Span[] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.start < last.end) {
      last.end = Math.max(last.end, s.end);
      if ((SEVERITY_RANK[s.finding.severity] ?? 0) > (SEVERITY_RANK[last.finding.severity] ?? 0)) {
        last.finding = s.finding;
      }
    } else {
      merged.push({ ...s });
    }
  }
  return merged;
}

function valueOf(text: string, f: SecretFinding): string {
  return text.slice(f.location.offset, f.location.offset + f.location.length);
}

/**
 * Replaces each finding's span, then every other occurrence of each detected
 * value. A value can also appear bare where no rule's context matches; span
 * replacement alone would leave that copy in the output.
 */
function replaceEveryValue(
  text: string,
  findings: ReadonlyArray<SecretFinding>,
  policy: RedactionPolicy,
): string {
  let out = text;
  for (const sp of mergeSpans(findings).reverse()) {
    out = out.slice(0, sp.start) + formatPlaceholder(policy, sp.finding) + out.slice(sp.end);
  }
  const byValue = new Map<string, SecretFinding>();
  for (const f of findings) {
    const value = valueOf(text, f);
    if (value !== '' && !byValue.has(value)) byValue.set(value, f);
  }
  // Longest first, so a value that contains another is replaced whole.
  for (const [value, f] of [...byValue].sort(([a], [b]) => b.length - a.length)) {
    out = out.split(value).join(formatPlaceholder(policy, f));
  }
  return out;
}

/**
 * Re-runs the detector on the redacted output and checks that each original
 * value is really gone, anywhere in the output. Only then is a finding marked
 * redacted, and only then is the result 'redacted'; otherwise it is 'failed'.
 */
function verifyRedaction(
  text: string,
  redactedText: string,
  findings: SecretFinding[],
  origin: Origin,
): RedactionResult {
  const recheck = detectSecrets(redactedText, origin.source, origin.filePath);
  const updatedFindings: SecretFinding[] = findings.map((f) => ({
    ...f,
    redacted: !redactedText.includes(valueOf(text, f)),
  }));
  const fullyRedacted = updatedFindings.every((f) => f.redacted) && recheck.length === 0;
  return {
    redactedText,
    findings: updatedFindings,
    status: fullyRedacted ? 'redacted' : 'failed',
    fullyRedacted,
  };
}

export function redactSecrets(
  text: string,
  policy: RedactionPolicy,
  source: SecretSource,
  filePath?: string,
): RedactionResult {
  if (text.length > policy.maxInputChars) {
    // Unscanned is not clean: withhold the text rather than pass it through.
    return {
      redactedText: withheldMarker(text.length, policy.maxInputChars),
      findings: [],
      status: 'not-scanned',
      fullyRedacted: false,
    };
  }
  const findings = detectSecrets(text, source, filePath);
  if (findings.length === 0) {
    return { redactedText: text, findings: [], status: 'verified-clean', fullyRedacted: true };
  }
  const redactedText = replaceEveryValue(text, findings, policy);
  return verifyRedaction(text, redactedText, findings, { source, filePath });
}

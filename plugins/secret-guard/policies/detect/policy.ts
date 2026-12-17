// plugins/secret-guard/policies/detect/policy.ts
//
// The default redaction policy and the markers that stand in for text the
// redactor did not scan or could not verify. Neither marker ever carries the
// raw text: a withheld output is replaced, not passed through.

import type { RedactionPolicy } from './types';

export const DEFAULT_REDACTION_POLICY: RedactionPolicy = {
  schemaVersion: 1,
  placeholderFormat: '[REDACTED:<kind>:<id>]',
  redactPartial: true,
  redactRepeated: true,
  maxInputChars: 1_000_000,
  ignorePaths: [],
};

/** Stands in for text that was not scanned: the raw text must never pass through. */
export function withheldMarker(length: number, limit: number): string {
  return `[WITHHELD: ${length} chars exceed the secret-scan limit of ${limit}; output was not scanned]`;
}

/**
 * Stands in for text whose redaction could not be verified. Even a partly
 * redacted copy is withheld: a value that survived is still a leak.
 */
export function unverifiedMarker(): string {
  return '[WITHHELD: redaction could not be verified; output was not shown]';
}

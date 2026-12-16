// plugins/secret-guard/policies/detect/types.ts
//
// Shared shapes for the secret detector: rules, findings, scanner results and
// redaction results. Types only; no runtime code.

export type SecretKind =
  | 'aws-access-key'
  | 'aws-secret-key'
  | 'github-token'
  | 'gitlab-token'
  | 'google-api-key'
  | 'stripe-key'
  | 'slack-token'
  | 'private-key-pem'
  | 'generic-api-key'
  | 'openai-key'
  | 'anthropic-key'
  | 'jwt-token'
  | 'dhan-credential'
  | 'db-url-credentials'
  | 'password-assignment'
  | 'unknown';

export type SecretSource =
  | 'file-read'
  | 'file-write'
  | 'tool-output'
  | 'git-staged'
  | 'git-commit'
  | 'git-push'
  | 'mcp-response';

export interface DetectionRule {
  id: string;
  kind: SecretKind;
  pattern: string;
  severity: 'high' | 'critical' | 'medium';
  enabled: boolean;
}

export interface SecretFinding {
  id: string;
  kind: SecretKind;
  location: {
    filePath?: string;
    line?: number;
    column?: number;
    offset: number;
    length: number;
    source: SecretSource;
  };
  severity: 'high' | 'critical' | 'medium';
  /** First characters + length — NEVER the full secret value. */
  redactedPreview: string;
  redacted: boolean;
}

export type ScannerOutcome =
  | 'clean'
  | 'findings'
  | 'failed'
  | 'skipped-too-large'
  | 'skipped-ignored';

export interface ScannerResult {
  outcome: ScannerOutcome;
  /** Present only when outcome === 'findings'. */
  findings: Array<{ id: string; kind: string; redactedPreview: string }>;
  /** Present only when outcome === 'failed'. NEVER includes the input. */
  error?: { code: string; message: string };
  /** Code units scanned (or skipped). */
  charsProcessed: number;
  durationMs: number;
}

export interface RedactionPolicy {
  schemaVersion: 1;
  placeholderFormat: string;
  redactPartial: boolean;
  redactRepeated: boolean;
  maxInputChars: number;
  ignorePaths: string[];
}

/**
 * What the redactor can honestly claim about its output:
 *  - verified-clean: scanned, nothing found.
 *  - redacted:       scanned, every found value verified gone.
 *  - not-scanned:    NOT scanned (e.g. over the size limit). Never "clean".
 *  - failed:         scanned, but redaction could not be verified complete.
 */
export type RedactionStatus = 'verified-clean' | 'redacted' | 'not-scanned' | 'failed';

export interface RedactionResult {
  redactedText: string;
  findings: SecretFinding[];
  status: RedactionStatus;
  // True only after the redactor VERIFIED every value is gone (and scanned).
  fullyRedacted: boolean;
}

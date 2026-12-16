// plugins/secret-guard/policies/detect.ts
//
// VENDORED, self-contained secret detection for the secret-guard plugin
// (detector + scanner + redactor, from the kit's core/contracts M11
// surface). A Claude Code hooks module may only import its own files by
// relative path (plus 'claude-code'), so the plugin cannot reach into
// @agentic-sdlc-kit/core — the logic is duplicated here deliberately and
// must stay behaviorally compatible with the kit packages.
//
// Differences from the core packages, on purpose:
//   - The input-size bound counts UTF-16 code units (text.length), not
//     bytes: the plugin's module graph stays free of Node-specific globals
//     so it loads everywhere the host does.
//   - The rule set is inlined (no zod schema): the plugin ships a fixed,
//     versioned baseline.
//
// INVARIANT (M11): a finding does not prove redaction — the redactor
// verifies the value is gone from the output before setting `redacted`.
// A scanner failure MUST surface as `failed`, never as `clean`.
//
// This file is the public barrel. The implementation lives in ./detect/:
//   types, patterns, rules (the built-in set), policy (default policy and
//   withheld markers), detector, scanner, redactor.

export type {
  DetectionRule,
  RedactionPolicy,
  RedactionResult,
  RedactionStatus,
  ScannerOutcome,
  ScannerResult,
  SecretFinding,
  SecretKind,
  SecretSource,
} from './detect/types';
export { BUILTIN_DETECTION_RULES } from './detect/rules';
export { DEFAULT_REDACTION_POLICY, unverifiedMarker, withheldMarker } from './detect/policy';
export { detectSecrets } from './detect/detector';
export { scanText } from './detect/scanner';
export { redactSecrets } from './detect/redactor';

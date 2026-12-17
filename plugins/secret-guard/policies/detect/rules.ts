// plugins/secret-guard/policies/detect/rules.ts
//
// The built-in detection rule set: a fixed, versioned baseline. A rule with a
// capture group matches the captured group as the secret value.

import { DHAN_GENERIC_PATTERN, DHAN_NAMED_PATTERN, JWT_PATTERN } from './patterns';
import type { DetectionRule } from './types';

// Vendored from @agentic-sdlc-kit/contracts (detection-rule.ts); keep in sync.
/**
 * Built-in detection rules (the kit's M11 baseline set). ECMAScript regex
 * sources; applied with the global flag. A rule with a capture group
 * matches the captured group as the secret value.
 */
export const BUILTIN_DETECTION_RULES: ReadonlyArray<DetectionRule> = [
  {
    id: 'aws-access-key',
    kind: 'aws-access-key',
    pattern: 'AKIA[0-9A-Z]{16}',
    severity: 'high',
    enabled: true,
  },
  {
    id: 'aws-secret-key',
    kind: 'aws-secret-key',
    // 40-char base64-ish string after an assignment with an aws_secret hint.
    pattern:
      '(?:aws_secret|secretAccessKey|secret_access_key)["\']?\\s*[:=]\\s*["\']?([A-Za-z0-9/+]{40})',
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'github-token',
    kind: 'github-token',
    pattern: 'gh[pousr]_[A-Za-z0-9]{36,}',
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'gitlab-token',
    kind: 'gitlab-token',
    pattern: 'glpat-[A-Za-z0-9_-]{20}',
    severity: 'high',
    enabled: true,
  },
  {
    id: 'google-api-key',
    kind: 'google-api-key',
    pattern: 'AIza[0-9A-Za-z_-]{35}',
    severity: 'high',
    enabled: true,
  },
  {
    id: 'stripe-key',
    kind: 'stripe-key',
    pattern: 'sk_(?:live|test)_[0-9a-zA-Z]{24,}',
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'slack-token',
    kind: 'slack-token',
    pattern: 'xox[baprs]-[0-9A-Za-z-]{10,}',
    severity: 'high',
    enabled: true,
  },
  {
    id: 'private-key-pem',
    kind: 'private-key-pem',
    pattern: '-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----',
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'anthropic-key',
    kind: 'anthropic-key',
    pattern: '(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{32,}',
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'openai-key',
    kind: 'openai-key',
    // Covers sk-..., sk-proj-..., sk-svcacct-..., sk-admin-...; the lookahead
    // keeps Anthropic keys (sk-ant-) out of this rule. The digit lookahead
    // rejects English identifiers such as sk-learning-about-sorting.
    pattern: '(?<![A-Za-z0-9])sk-(?!ant-)(?:proj-|svcacct-|admin-)?(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{32,}',
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'jwt-token',
    kind: 'jwt-token',
    // DhanHQ access tokens are JWTs; any header.payload.signature triple
    // starting with the base64url '{"' prefix is a bearer credential.
    pattern: JWT_PATTERN,
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'dhan-credential',
    kind: 'dhan-credential',
    pattern: DHAN_NAMED_PATTERN,
    severity: 'critical',
    enabled: true,
  },
  {
    id: 'db-url-credentials',
    kind: 'db-url-credentials',
    // scheme://user:PASSWORD@host — the captured group is the password. A
    // placeholder such as ${DB_PASSWORD} or <password> is not a secret.
    pattern: '[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s:/@\'"]+:(?![$<{])([^\\s@\'"/]{4,})@[^\\s\'"]+',
    severity: 'high',
    enabled: true,
  },
  {
    id: 'password-assignment',
    kind: 'password-assignment',
    // Case-insensitive by explicit classes (no (?i) in ECMAScript). Medium
    // severity: a quoted literal of 8+ chars assigned to a password name.
    pattern:
      '(?:[Pp][Aa][Ss][Ss][Ww][Oo][Rr][Dd]|[Pp][Aa][Ss][Ss][Ww][Dd]|[Pp][Ww][Dd])\\s*[:=]\\s*["\'](?!\\[REDACTED)([^"\'\\s$<{]{8,})["\']',
    severity: 'medium',
    enabled: true,
  },
  {
    id: 'generic-api-key',
    kind: 'generic-api-key',
    // Heuristic: api key / auth token / secret (case-insensitive via
    // explicit classes — ECMAScript regex has no (?i) flag) assigned to a
    // 32+ char quoted value. Low confidence by design.
    pattern:
      '(?:[Aa][Pp][Ii][_\\-]?[Kk][Ee][Yy]|[Aa][Uu][Tt][Hh][_\\-]?[Tt][Oo][Kk][Ee][Nn]|[Ss][Ee][Cc][Rr][Ee][Tt])\\s*[:=]\\s*["\']([A-Za-z0-9_+/=-]{32,})["\']',
    severity: 'medium',
    enabled: true,
  },
  {
    id: 'dhan-credential-generic',
    kind: 'dhan-credential',
    pattern: DHAN_GENERIC_PATTERN,
    severity: 'critical',
    enabled: true,
  },
];

// plugins/secret-guard/policies/detect/patterns.ts
//
// Pattern sources shared by the built-in rule set. ECMAScript has no (?i)
// flag, so case-insensitive words are built as explicit character classes.
// These sources are behaviour: any change here changes what is detected.

/** ECMAScript has no (?i) flag: build case-insensitive classes explicitly. */
const ci = (word: string): string =>
  [...word].map((c) => `[${c.toLowerCase()}${c.toUpperCase()}]`).join('');

const PLACEHOLDER_WORDS = ['your', 'xxx', 'example', 'changeme', 'placeholder', 'replace', 'none', 'null', 'todo'];

/**
 * DhanHQ credentials, matched by NAME because no official token format is
 * pinned here.
 *  - NAMED: DHAN_ACCESS_TOKEN / DHAN_API_SECRET / DHAN_PIN / DHAN_TOTP_SECRET
 *    assigned a literal of 6+ chars; placeholders are skipped.
 *  - GENERIC: any other variable named dhan...token/secret/key assigned a 20+
 *    char value that contains a digit (so `self.config.dhan_access_token`
 *    does not match) and is not a placeholder.
 */
// The redactor's own output must never re-match as a credential (idempotence).
const PLACEHOLDER = `(?!(?:${PLACEHOLDER_WORDS.map(ci).join('|')}|\\[REDACTED))`;

export const DHAN_NAMED_PATTERN =
  `${ci('dhan')}[_-]?(?:${ci('access')}[_-]?${ci('token')}|${ci('api')}[_-]?${ci('secret')}|${ci('pin')}|${ci('totp')}[_-]?${ci('secret')})` +
  `["']?\\s*[:=]\\s*["']?(?![$<{])${PLACEHOLDER}([^\\s"']{6,})`;

export const DHAN_GENERIC_PATTERN =
  `${ci('dhan')}[A-Za-z0-9_-]{0,30}?(?:${ci('token')}|${ci('secret')}|${ci('key')})["']?\\s*[:=]\\s*["']?` +
  `${PLACEHOLDER}(?=[A-Za-z0-9_.+/=-]*[0-9])([A-Za-z0-9_.+/=-]{20,})`;

/** Bearer credential: header.payload.signature, base64url '{"' prefixes. */
export const JWT_PATTERN = 'eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}';

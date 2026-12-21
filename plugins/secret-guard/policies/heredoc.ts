// VENDORED verbatim from plugins/sdlc-guard/policies/heredoc.ts (everything
// below this header). A Mods hooks module may import only its own files, so the
// plugin cannot share it. tests/git-command.test.ts fails if the two copies drift.

// plugins/sdlc-guard/policies/heredoc.ts
//
// A heredoc body is text only when the command it feeds reads it as text. The allowlist is narrow on
// purpose: `cat` and `gh` do not run their input. Anything else keeps the body in the command stream, so
// a destructive line inside it is still classified. That covers `sh <<EOF` (the body is a script),
// `psql <<SQL` (the body is executed), and `cat > f <<EOF` (the body becomes a file a later command runs).

export interface HeredocSpec {
  readonly delimiter: string;
  readonly stripTabs: boolean;
  /** True when the operator's line feeds a data consumer, so the body is skipped. */
  readonly data: boolean;
}

type QuoteReader = (input: string, start: number, quote: string) => [string, number];

const DATA_CONSUMERS: ReadonlySet<string> = new Set(['cat', 'gh']);

/** The whole line that holds the operator at `at`. */
function operatorLine(input: string, at: number): string {
  const start = input.lastIndexOf('\n', at - 1) + 1;
  const end = input.indexOf('\n', at);
  return input.slice(start, end === -1 ? input.length : end);
}

/** A data consumer on a line with no pipe, redirect or substitution. Anything else fails closed. */
function feedsDataConsumer(line: string): boolean {
  if (/[|>`]|\$\(/.test(line)) return false;
  return DATA_CONSUMERS.has(line.trim().split(/\s+/)[0] ?? '');
}

/** Reads the `<<` operator at `at` and its delimiter (quoted, escaped or bare). Null when there is none. */
export function openHeredoc(
  input: string,
  at: number,
  readQuoted: QuoteReader,
): { spec: HeredocSpec; next: number } | null {
  let i = at + 2;
  const stripTabs = input[i] === '-';
  if (stripTabs) i += 1;
  while (input[i] === ' ' || input[i] === '\t') i += 1;
  if (input[i] === '\\') i += 1;
  let delimiter: string;
  let next: number;
  if (input[i] === '"' || input[i] === "'") {
    [delimiter, next] = readQuoted(input, i + 1, input[i] as string);
  } else {
    let j = i;
    while (j < input.length && !/[\s;&|()<>`]/.test(input[j] as string)) j += 1;
    delimiter = input.slice(i, j);
    next = j;
  }
  if (delimiter === '') return null;
  return { spec: { delimiter, stripTabs, data: feedsDataConsumer(operatorLine(input, at)) }, next };
}

/**
 * Called at the newline that ends the operator's line. When every pending body is data, skips the bodies
 * through their terminators and returns the index after them. Otherwise the bodies stay in the stream.
 */
export function endHeredocLine(input: string, start: number, pending: HeredocSpec[]): number {
  const specs = pending.splice(0);
  if (specs.length === 0 || !specs.every((spec) => spec.data)) return start;
  let i = start;
  for (const spec of specs) {
    while (i < input.length) {
      const end = input.indexOf('\n', i);
      const line = input.slice(i, end === -1 ? input.length : end);
      i = end === -1 ? input.length : end + 1;
      if ((spec.stripTabs ? line.replace(/^\t+/, '') : line) === spec.delimiter) break;
    }
  }
  return i;
}

// VENDORED verbatim from plugins/sdlc-guard/policies/heredoc.ts (everything
// below this header). A Mods hooks module may import only its own files, so the
// plugin cannot share it. tests/git-command.test.ts fails if the two copies drift.

// plugins/sdlc-guard/policies/heredoc.ts
//
// A heredoc body is text only when the command it feeds reads it as text. The allowlist is narrow on
// purpose: `cat` and `gh` do not run their input. Anything else keeps the body in the command stream, so
// a destructive line inside it is still classified. That covers `sh <<EOF` (the body is a script),
// `psql <<SQL` (the body is executed), and `cat > f <<EOF` (the body becomes a file a later command runs).
//
// A body a SQL client executes (psql, mysql, sqlite3) is also returned as SQL, so the SQL rules read its
// statements. It stays in the stream as well: a psql body can shell out through `\!`, and that line must
// still be classified as shell.

export interface HeredocSpec {
  readonly delimiter: string;
  readonly stripTabs: boolean;
  /** True when the operator's line feeds a data consumer, so the body is skipped. */
  readonly data: boolean;
  /** The SQL client the operator's line feeds (`psql`, `mysql`, `sqlite3`), or null. */
  readonly sqlClient: string | null;
}

/** A heredoc body that a SQL client executes. */
export interface SqlBody {
  readonly client: string;
  readonly text: string;
}

export interface HeredocEnd {
  /** The index after the bodies when all of them are data. Otherwise `start`, so the bodies stay in the stream. */
  readonly next: number;
  readonly sql: readonly SqlBody[];
}

type QuoteReader = (input: string, start: number, quote: string) => [string, number];

const DATA_CONSUMERS: ReadonlySet<string> = new Set(['cat', 'gh']);
const SQL_CLIENTS: ReadonlySet<string> = new Set(['psql', 'mysql', 'sqlite3']);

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

/**
 * The SQL client named anywhere on the operator's line, or null. Any word counts, not only the first, so
 * `cat <<EOF | psql` is SQL: the client executes what `cat` prints.
 */
function sqlClientOn(line: string): string | null {
  for (const word of line.split(/[\s;&|()<>]+/)) {
    const name = word.replace(/["']/g, '').split('/').pop() ?? '';
    if (SQL_CLIENTS.has(name)) return name;
  }
  return null;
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
  const line = operatorLine(input, at);
  const data = feedsDataConsumer(line);
  return { spec: { delimiter, stripTabs, data, sqlClient: data ? null : sqlClientOn(line) }, next };
}

/** Reads one body from `from`. Returns its text, without the terminator line, and the index after the terminator. */
function scanBody(input: string, from: number, spec: HeredocSpec): { text: string; next: number } {
  let i = from;
  while (i < input.length) {
    const lineStart = i;
    const end = input.indexOf('\n', i);
    const line = input.slice(i, end === -1 ? input.length : end);
    i = end === -1 ? input.length : end + 1;
    if ((spec.stripTabs ? line.replace(/^\t+/, '') : line) === spec.delimiter) {
      return { text: input.slice(from, lineStart), next: i };
    }
  }
  return { text: input.slice(from), next: input.length };
}

/**
 * Called at the newline that ends the operator's line. Reads every pending body in order. The bodies of SQL
 * clients are returned as SQL. When every body is data, they are skipped; otherwise they stay in the stream.
 */
export function endHeredocLine(input: string, start: number, pending: HeredocSpec[]): HeredocEnd {
  const specs = pending.splice(0);
  const sql: SqlBody[] = [];
  let i = start;
  for (const spec of specs) {
    const body = scanBody(input, i, spec);
    i = body.next;
    if (spec.sqlClient !== null) sql.push({ client: spec.sqlClient, text: body.text });
  }
  const skipped = specs.length > 0 && specs.every((spec) => spec.data);
  return { next: skipped ? i : start, sql };
}

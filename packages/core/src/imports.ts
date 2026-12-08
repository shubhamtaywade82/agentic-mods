/** Import extraction by language. Regular expressions over source text, not a full parser. */
export type ImportLanguage = 'typescript' | 'java' | 'python' | 'go' | 'rust' | 'csharp' | 'ruby'

const TS_IMPORT =
  /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g
const PY_FROM = /^\s*from\s+([.\w]+)\s+import\b/gm
const PY_IMPORT = /^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)/gm
const JAVA_IMPORT = /^\s*import\s+(?:static\s+)?([\w.]+?)(?:\.\*)?\s*;/gm
const GO_SINGLE = /^\s*import\s+"([^"]+)"/gm
const GO_BLOCK = /import\s*\(([\s\S]*?)\)/g
const GO_QUOTED = /"([^"]+)"/g
const RUST_USE = /^\s*(?:pub\s+)?use\s+([\w:]+)/gm
const CSHARP_USING = /^\s*using\s+(?:static\s+)?([\w.]+)\s*;/gm
const RUBY_REQUIRE = /^\s*require(?:_relative)?\s*(?:\(\s*)?['"]([^'"]+)['"]/gm
const RUBY_AUTOLOAD = /^\s*autoload\s+:\w+\s*,\s*['"]([^'"]+)['"]/gm
const RUBY_CONST = /\b[A-Z][A-Za-z0-9]*(?:::[A-Z][A-Za-z0-9]*)*\b/g

function collect(pattern: RegExp, source: string, group = 1): string[] {
  const found: string[] = []
  for (const match of source.matchAll(pattern)) {
    const value = match[group]
    if (value !== undefined && value.length > 0) found.push(value)
  }
  return found
}

/** Module specifiers the source imports, in order of appearance, without duplicates. */
export function extractImports(language: ImportLanguage, source: string): string[] {
  let found: string[]
  switch (language) {
    case 'typescript':
      found = collect(TS_IMPORT, source)
      break
    case 'python':
      found = [
        ...collect(PY_FROM, source),
        ...collect(PY_IMPORT, source).flatMap((list) =>
          list.split(',').map((item) => item.trim().replace(/\s+as\s+\w+$/, '')),
        ),
      ]
      break
    case 'java':
      found = collect(JAVA_IMPORT, source)
      break
    case 'go': {
      found = collect(GO_SINGLE, source)
      for (const block of source.matchAll(GO_BLOCK)) {
        found.push(...collect(GO_QUOTED, block[1] ?? ''))
      }
      break
    }
    case 'rust':
      found = collect(RUST_USE, source)
      break
    case 'csharp':
      found = collect(CSHARP_USING, source)
      break
    case 'ruby':
      found = [...collect(RUBY_REQUIRE, source), ...collect(RUBY_AUTOLOAD, source)]
      break
  }
  return [...new Set(found)]
}

function dirname(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '' : path.slice(0, index)
}

function normalizeSegments(path: string): string {
  const out: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

const TS_SUFFIXES = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']

/**
 * Resolves a relative TypeScript/JavaScript specifier against the files that exist.
 * Bare package specifiers resolve to null: they are not repository edges.
 */
export function resolveTypeScriptImport(
  fromFile: string,
  specifier: string,
  known: ReadonlySet<string>,
): string | null {
  if (!specifier.startsWith('.')) return null
  const base = normalizeSegments(`${dirname(fromFile)}/${specifier}`)
  const stripped = base.replace(/\.(m|c)?jsx?$/, '')
  const candidates: string[] = []
  for (const suffix of TS_SUFFIXES) candidates.push(`${base}${suffix}`)
  for (const suffix of ['.ts', '.tsx', '.mts', '.cts']) candidates.push(`${stripped}${suffix}`)
  for (const suffix of ['/index.ts', '/index.tsx', '/index.js']) candidates.push(`${base}${suffix}`)
  for (const candidate of candidates) {
    if (known.has(candidate)) return candidate
  }
  return null
}

/**
 * Resolves a Java import to a repository file when the package path exists in the tree, e.g.
 * `com.acme.billing.Invoice` to `src/main/java/com/acme/billing/Invoice.java`.
 */
export function resolveJavaImport(specifier: string, known: ReadonlySet<string>): string | null {
  const relative = `${specifier.replace(/\./g, '/')}.java`
  for (const path of known) {
    if (path === relative || path.endsWith(`/${relative}`)) return path
  }
  return null
}

/** Internal edges of a file tree: file to the set of files it imports. */
export function buildTypeScriptGraph(
  sources: ReadonlyMap<string, string>,
): Map<string, Set<string>> {
  const known = new Set(sources.keys())
  const graph = new Map<string, Set<string>>()
  for (const [file, source] of sources) {
    const edges = new Set<string>()
    for (const specifier of extractImports('typescript', source)) {
      const target = resolveTypeScriptImport(file, specifier, known)
      if (target !== null && target !== file) edges.add(target)
    }
    graph.set(file, edges)
  }
  return graph
}

/** Resolves a Ruby require/require_relative/autoload specifier against known repository files. */
export function resolveRubyImport(
  fromFile: string,
  specifier: string,
  known: ReadonlySet<string>,
): string | null {
  const rel = specifier.endsWith('.rb') ? specifier : `${specifier}.rb`
  const relative = normalizeSegments(`${dirname(fromFile)}/${rel}`)
  if (specifier.startsWith('.')) return known.has(relative) ? relative : null
  for (const candidate of [
    relative,
    rel,
    `lib/${rel}`,
    `spec/${rel}`,
    `test/${rel}`,
    `app/${rel}`,
  ]) {
    if (known.has(candidate)) return candidate
  }
  for (const path of known) {
    const match = /(?:^|\/)app\/[^/]+(?:\/concerns)?\/(.+)$/.exec(path)
    if (match?.[1] === rel) return path
  }
  return null
}

function rubyConstantKey(path: string): string | null {
  const appMatch = /(?:^|\/)app\/[^/]+\/(?:concerns\/)?(.+)\.rb$/.exec(path)
  const raw = appMatch?.[1] ?? /(?:^|\/)lib\/(.+)\.rb$/.exec(path)?.[1]
  if (raw === undefined) return null
  return raw.replace(/_/g, '').replace(/\//g, '::').toLowerCase()
}

/** Maps Zeitwerk autoload constant names (`User`, `Billing::Invoice`) to repository `.rb` paths. */
export function buildRubyConstantIndex(known: Iterable<string>): Map<string, string | null> {
  const index = new Map<string, string | null>()
  const leaves: Array<[string, string]> = []
  const exact = new Set<string>()
  for (const path of known) {
    const key = rubyConstantKey(path)
    if (key === null) continue
    index.set(key, path)
    exact.add(key)
    if (key.includes('::')) leaves.push([key.slice(key.lastIndexOf('::') + 2), path])
  }
  // Unqualified leaf lookup handles namespaced callers unless multiple namespaces define the leaf.
  for (const [leaf, path] of leaves) {
    if (exact.has(leaf)) continue
    index.set(leaf, index.has(leaf) ? null : path)
  }
  return index
}

function lookupRubyConstant(
  token: string,
  index: ReadonlyMap<string, string | null>,
): string | null {
  const lower = token.toLowerCase()
  const direct = index.get(lower)
  if (direct !== undefined) return direct
  if (!lower.includes('::')) return null
  return index.get(lower.slice(0, lower.lastIndexOf('::'))) ?? null
}

/** Repository `.rb` files referenced by explicit `require`s or Zeitwerk constant references. */
export function resolveRubyDependencies(
  fromFile: string,
  source: string,
  known: ReadonlySet<string>,
  constantIndex: ReadonlyMap<string, string | null> = buildRubyConstantIndex(known),
): string[] {
  const deps = new Set<string>()
  for (const specifier of extractImports('ruby', source)) {
    const target = resolveRubyImport(fromFile, specifier, known)
    if (target !== null && target !== fromFile) deps.add(target)
  }
  for (const raw of source.split('\n')) {
    const code = raw.replace(/^\s*#.*$|(\s)#(?!\{).*$/, '$1')
    for (const match of code.matchAll(RUBY_CONST)) {
      const target = lookupRubyConstant(match[0], constantIndex)
      if (target !== null && target !== fromFile) deps.add(target)
    }
  }
  return [...deps]
}

/** Maps a Rails RSpec/Minitest file to its conventional `app/` or `lib/` subject path. */
export function rubyTestSubject(path: string, known: ReadonlySet<string>): string | null {
  const specMatch = /^(.*\/)?spec\/(.+)_spec\.rb$/.exec(path)
  const testMatch = specMatch === null ? /^(.*\/)?test\/(.+)_test\.rb$/.exec(path) : null
  const prefixMatch =
    specMatch === null && testMatch === null
      ? /^(.*\/)?test\/(.*\/)?test_([^/]+)\.rb$/.exec(path)
      : null
  const prefix = specMatch?.[1] ?? testMatch?.[1] ?? prefixMatch?.[1] ?? ''
  const sub =
    specMatch?.[2] ??
    testMatch?.[2] ??
    (prefixMatch ? `${prefixMatch[2] ?? ''}${prefixMatch[3] ?? ''}` : null)
  if (sub === null) return null
  for (const root of ['app', 'lib']) {
    const candidate = `${prefix}${root}/${sub}.rb`
    if (known.has(candidate)) return candidate
  }
  return null
}

/** Internal edges of a Ruby/Rails tree combining requires, Zeitwerk constants, and test subjects. */
export function buildRubyGraph(sources: ReadonlyMap<string, string>): Map<string, Set<string>> {
  const known = new Set(sources.keys())
  const index = buildRubyConstantIndex(known)
  const graph = new Map<string, Set<string>>()
  for (const [file, source] of sources) {
    const edges = new Set(resolveRubyDependencies(file, source, known, index))
    const subject = rubyTestSubject(file, known)
    if (subject !== null && subject !== file) edges.add(subject)
    graph.set(file, edges)
  }
  return graph
}

/** Every file that transitively imports one of the changed files, including the changed files. */
export function dependentsOf(
  graph: ReadonlyMap<string, ReadonlySet<string>>,
  changed: Iterable<string>,
): Set<string> {
  const reverse = new Map<string, Set<string>>()
  for (const [file, targets] of graph) {
    for (const target of targets) {
      const importers = reverse.get(target) ?? new Set<string>()
      importers.add(file)
      reverse.set(target, importers)
    }
  }
  const seen = new Set<string>()
  const queue = [...changed]
  while (queue.length > 0) {
    const next = queue.shift()
    if (next === undefined || seen.has(next)) continue
    seen.add(next)
    for (const importer of reverse.get(next) ?? []) {
      if (!seen.has(importer)) queue.push(importer)
    }
  }
  return seen
}

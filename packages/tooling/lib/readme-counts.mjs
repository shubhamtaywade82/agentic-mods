/**
 * SKILL-018: compares the counts the README states with registry/native-mods.json, and checks
 * that the README defines the words it uses for kinds of mod. Used by readme-counts.test.mjs,
 * which the release gate (check.mjs) runs.
 */

/** Registry paths by kind: a native mod is built here, a vendored Kit plugin is copied in. */
const KIND_BY_PREFIX = [
  ['mods/', 'native'],
  ['plugins/', 'vendored'],
]

const NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
}

/** Counts registry entries by kind. Throws on an entry whose path is neither kind. */
export function registryCounts(registry) {
  const counts = { native: 0, vendored: 0, total: 0, vendoredNames: [] }
  for (const mod of registry.mods) {
    const kind = KIND_BY_PREFIX.find(([prefix]) => mod.path.startsWith(prefix))?.[1]
    if (kind === undefined) {
      throw new Error(
        `registry entry ${mod.name} has path ${mod.path}, not under mods/ or plugins/`,
      )
    }
    counts[kind] += 1
    counts.total += 1
    if (kind === 'vendored') counts.vendoredNames.push(mod.name)
  }
  counts.vendoredNames.sort()
  return counts
}

const toNumber = (text) => NUMBER_WORDS[text.toLowerCase()] ?? Number(text)

/** Every count the README states, with the line it is on. */
function claims(readme) {
  const patterns = [
    ['native', /\b(\d+) native\b/g],
    ['vendored', /\b(\d+) vendored\b/g],
    ['vendored', /\b(\w+) runtime plugins? comes? from\b/gi],
    ['total', /\b(\d+) registry entries\b/g],
  ]
  const found = []
  readme.split('\n').forEach((line, index) => {
    for (const [kind, pattern] of patterns) {
      for (const match of line.matchAll(pattern)) {
        found.push({ kind, value: toNumber(match[1]), line: index + 1, text: line.trim() })
      }
    }
  })
  return found
}

/** The backticked plugin names in the "N runtime plugins come from ...: `a`, `b`." sentence. */
function vendoredListed(readme) {
  const start = readme.search(/\b\w+ runtime plugins? comes? from\b/i)
  if (start === -1) return null
  const colon = readme.indexOf(':', start)
  const end = readme.slice(colon).search(/\.(\s|$)/)
  const list = readme.slice(colon, end === -1 ? undefined : colon + end)
  return [...list.matchAll(/`([a-z0-9-]+)`/g)].map((match) => match[1])
}

/** Problems with the README's counts, one line each; empty when every count matches. */
export function readmeCountProblems(readme, counts) {
  const stated = claims(readme)
  if (stated.length === 0) return ['README states no native, vendored or total count']
  const problems = []
  for (const kind of ['native', 'vendored', 'total']) {
    for (const claim of stated.filter((item) => item.kind === kind)) {
      if (claim.value !== counts[kind]) {
        problems.push(
          `${kind}: README says ${claim.value}, registry has ${counts[kind]} (line ${claim.line}: ${claim.text})`,
        )
      }
    }
  }
  const listed = vendoredListed(readme)
  if (listed !== null) {
    for (const name of listed.filter((item) => !counts.vendoredNames.includes(item))) {
      problems.push(`vendored list: README names ${name}, not in the registry`)
    }
    for (const name of counts.vendoredNames.filter((item) => !listed.includes(item))) {
      problems.push(`vendored list: registry has ${name}, not named in the README`)
    }
  }
  return problems
}

/** Terms the README must define, each as a bold "Term:" entry. */
export const DEFINED_TERMS = [
  'Active mod',
  'Integrated local mod',
  'Native mod',
  'Vendored Kit plugin',
]

/** The terms the README does not define. */
export function missingDefinitions(readme) {
  return DEFINED_TERMS.filter((term) => !readme.includes(`**${term}:**`))
}

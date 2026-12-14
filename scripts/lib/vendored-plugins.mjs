// scripts/lib/vendored-plugins.mjs — RED stub. Exports only, so the new drift tests in
// scripts/vendored-plugins.test.mjs fail on behaviour rather than on a missing module. The next
// commit replaces this with the pinned, byte-exact check.
export const sha256 = () => ''
export const isExcluded = () => false
export const pinProblems = () => []
export const fileSetProblems = () => []
export const versionProblems = () => []
export const verify = async () => []
export const dirSource = () => ({
  resolveRelease: async () => '',
  head: async () => undefined,
  filesFor: async () => new Map(),
})

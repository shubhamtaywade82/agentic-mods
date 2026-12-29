// mods/test-impact/src/register.tsx
import { atom, read, update } from "claude-code";

// packages/core/src/adapters.ts
var JS_TEST = /(^|\/)(__tests__\/|test\/|tests\/)|\.(test|spec)\.[cm]?[jt]sx?$/;
var JAVA_TEST = /(^|\/)src\/test\//;
var PY_TEST = /(^|\/)tests?\/|(^|\/)test_[^/]*\.py$|_test\.py$/;
var GO_TEST = /_test\.go$/;
var RUST_TEST = /(^|\/)tests\/[^/]+\.rs$/;
var DOTNET_TEST = /(^|\/)[^/]*\.(Tests?|UnitTests?|IntegrationTests?)(\/|$)|Tests?\.cs$/;
var RUBY_TEST = /(^|\/)(spec\/.*_spec|test\/(?:.*_test|test_[^/]*))\.rb$/;
var ADAPTERS = {
  javascript: {
    id: "javascript",
    label: "JavaScript / TypeScript",
    language: "typescript",
    manifests: ["package.json"],
    isTestFile: (path) => JS_TEST.test(path)
  },
  java: {
    id: "java",
    label: "Java / Spring",
    language: "java",
    manifests: ["pom.xml", "build.gradle", "build.gradle.kts"],
    isTestFile: (path) => JAVA_TEST.test(path)
  },
  python: {
    id: "python",
    label: "Python",
    language: "python",
    manifests: ["pyproject.toml", "requirements.txt", "setup.py"],
    isTestFile: (path) => PY_TEST.test(path)
  },
  go: {
    id: "go",
    label: "Go",
    language: "go",
    manifests: ["go.mod"],
    isTestFile: (path) => GO_TEST.test(path)
  },
  rust: {
    id: "rust",
    label: "Rust",
    language: "rust",
    manifests: ["Cargo.toml"],
    isTestFile: (path) => RUST_TEST.test(path)
  },
  dotnet: {
    id: "dotnet",
    label: ".NET",
    language: "csharp",
    manifests: ["*.csproj", "*.sln"],
    isTestFile: (path) => DOTNET_TEST.test(path)
  },
  ruby: {
    id: "ruby",
    label: "Ruby / Rails",
    language: "ruby",
    manifests: ["Gemfile", "*.gemspec"],
    isTestFile: (path) => RUBY_TEST.test(path)
  }
};

// packages/core/src/paths.ts
var STATE_DIR = ".agentic-mods";

// plugins/sdlc-guard/policies/key-guard.ts
var MAX_TEXT_LENGTH = 128 * 1024;
var KIT = "agentic-sdlc-kit";
var KEYS = "keys";
var ROOT = String.raw`(?:(?<![\w.-])\.config|XDG_CONFIG_HOME\b[^\s/]{0,40}|\.\w{0,8}[*?[{][^\s/]{0,40})\}?`;
var REACHES_KEYS = String.raw`(?:\/?(?![\w./-])` + String.raw`|\/(?!config\.yml(?![\w./*?[{$-]))(?:(?!${KIT})[^\s;|&()<>,])*[*?[{$${"`"}])`;
var RELATIVE_START = String.raw`(?:^|[^\w./@~-]|[)}*?\]${"`"}]\/|\$(?!HOME\/)\w+\/)(?:\.\/)*`;
var GLOB_PATH = String.raw`([^\s/;|&<>()=]*[*?[{$][^\s/;|&<>()=]*)((?:\/[^\s/;|&<>()=]*)*)`;
var ALWAYS_DENIED = [
  new RegExp(String.raw`${KIT}\/${KEYS}(?![\w.-])`, "i"),
  new RegExp(String.raw`completion-verdict\.key(?![\w-])`, "i"),
  new RegExp(String.raw`${ROOT}\/${KIT}${REACHES_KEYS}`, "i")
];
var NAMES_ROOT = new RegExp(String.raw`${ROOT}\/?(?![\w./-])`, "i");
var RELATIVE_KIT = new RegExp(RELATIVE_START + KIT + REACHES_KEYS, "i");
var ENTERS_ROOT_CHILD = new RegExp(String.raw`(?:\bcd|\bpushd|-C)\s+[^\s;|&]*${ROOT}\/\w`, "i");
var PARENT_KIT = new RegExp(String.raw`\.\.\/${KIT}${REACHES_KEYS}`, "i");
var ROOT_GLOB = new RegExp(String.raw`${ROOT}\/${GLOB_PATH}`, "gi");
var RELATIVE_GLOB = new RegExp(
  String.raw`(?:^|[\s;|&<>()=])(?:\$\w+\/|\$\{\w+\}\/)?(?:\.\/)*${GLOB_PATH}`,
  "gi"
);
var IS_ROOT = new RegExp(String.raw`(?:^|\/)\$?\{?${ROOT}\/*$`, "i");

// packages/core/src/util.ts
function errorMessage(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "unknown error";
}
async function registerCommand(host, spec) {
  try {
    await host.command.register(spec);
    return true;
  } catch (error) {
    host.ui.toast(`/${spec.name} is unavailable: ${errorMessage(error)}`);
    return false;
  }
}

// packages/core/src/config.ts
var CONFIG_PATH = `${STATE_DIR}/config.json`;

// packages/core/src/git.ts
function parseStatusZ(output) {
  const records = output.split("\0");
  const entries = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i] ?? "";
    if (record.length < 4) continue;
    const index = record.charAt(0);
    const worktree = record.charAt(1);
    const path = record.slice(3);
    if (index === "R" || index === "C") i++;
    entries.push({
      path,
      index,
      worktree,
      isUntracked: index === "?" && worktree === "?"
    });
  }
  return entries;
}
function parseNameList(output) {
  return output.split(/[\0\n]/).map((path) => path.trim()).filter((path) => path.length > 0);
}
async function workingTreeChanges(run) {
  const result = await run(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (result.exitCode !== 0) return null;
  return parseStatusZ(result.stdout);
}

// packages/core/src/hash.ts
var encoder = new TextEncoder();

// packages/core/src/imports.ts
var TS_IMPORT = /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g;
var PY_FROM = /^\s*from\s+([.\w]+)\s+import\b/gm;
var PY_IMPORT = /^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)/gm;
var JAVA_IMPORT = /^\s*import\s+(?:static\s+)?([\w.]+?)(?:\.\*)?\s*;/gm;
var GO_SINGLE = /^\s*import\s+"([^"]+)"/gm;
var GO_BLOCK = /import\s*\(([\s\S]*?)\)/g;
var GO_QUOTED = /"([^"]+)"/g;
var RUST_USE = /^\s*(?:pub\s+)?use\s+([\w:]+)/gm;
var CSHARP_USING = /^\s*using\s+(?:static\s+)?([\w.]+)\s*;/gm;
var RUBY_REQUIRE = /^\s*require(?:_relative)?\s*(?:\(\s*)?['"]([^'"]+)['"]/gm;
var RUBY_AUTOLOAD = /^\s*autoload\s+:\w+\s*,\s*['"]([^'"]+)['"]/gm;
var RUBY_CONST = /\b[A-Z][A-Za-z0-9]*(?:::[A-Z][A-Za-z0-9]*)*\b/g;
function collect(pattern, source, group = 1) {
  const found = [];
  for (const match of source.matchAll(pattern)) {
    const value = match[group];
    if (value !== void 0 && value.length > 0) found.push(value);
  }
  return found;
}
function extractImports(language, source) {
  let found;
  switch (language) {
    case "typescript":
      found = collect(TS_IMPORT, source);
      break;
    case "python":
      found = [
        ...collect(PY_FROM, source),
        ...collect(PY_IMPORT, source).flatMap(
          (list) => list.split(",").map((item) => item.trim().replace(/\s+as\s+\w+$/, ""))
        )
      ];
      break;
    case "java":
      found = collect(JAVA_IMPORT, source);
      break;
    case "go": {
      found = collect(GO_SINGLE, source);
      for (const block of source.matchAll(GO_BLOCK)) {
        found.push(...collect(GO_QUOTED, block[1] ?? ""));
      }
      break;
    }
    case "rust":
      found = collect(RUST_USE, source);
      break;
    case "csharp":
      found = collect(CSHARP_USING, source);
      break;
    case "ruby":
      found = [...collect(RUBY_REQUIRE, source), ...collect(RUBY_AUTOLOAD, source)];
      break;
  }
  return [...new Set(found)];
}
function dirname(path) {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}
function normalizeSegments(path) {
  const out = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}
var TS_SUFFIXES = ["", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
function resolveTypeScriptImport(fromFile, specifier, known) {
  if (!specifier.startsWith(".")) return null;
  const base = normalizeSegments(`${dirname(fromFile)}/${specifier}`);
  const stripped = base.replace(/\.(m|c)?jsx?$/, "");
  const candidates = [];
  for (const suffix of TS_SUFFIXES) candidates.push(`${base}${suffix}`);
  for (const suffix of [".ts", ".tsx", ".mts", ".cts"]) candidates.push(`${stripped}${suffix}`);
  for (const suffix of ["/index.ts", "/index.tsx", "/index.js"]) candidates.push(`${base}${suffix}`);
  for (const candidate of candidates) {
    if (known.has(candidate)) return candidate;
  }
  return null;
}
function buildTypeScriptGraph(sources) {
  const known = new Set(sources.keys());
  const graph = /* @__PURE__ */ new Map();
  for (const [file, source] of sources) {
    const edges = /* @__PURE__ */ new Set();
    for (const specifier of extractImports("typescript", source)) {
      const target = resolveTypeScriptImport(file, specifier, known);
      if (target !== null && target !== file) edges.add(target);
    }
    graph.set(file, edges);
  }
  return graph;
}
function resolveRubyImport(fromFile, specifier, known) {
  const rel = specifier.endsWith(".rb") ? specifier : `${specifier}.rb`;
  const relative = normalizeSegments(`${dirname(fromFile)}/${rel}`);
  if (specifier.startsWith(".")) return known.has(relative) ? relative : null;
  for (const candidate of [
    relative,
    rel,
    `lib/${rel}`,
    `spec/${rel}`,
    `test/${rel}`,
    `app/${rel}`
  ]) {
    if (known.has(candidate)) return candidate;
  }
  for (const path of known) {
    const match = /(?:^|\/)app\/[^/]+(?:\/concerns)?\/(.+)$/.exec(path);
    if (match?.[1] === rel) return path;
  }
  return null;
}
function rubyConstantKey(path) {
  const appMatch = /(?:^|\/)app\/[^/]+\/(?:concerns\/)?(.+)\.rb$/.exec(path);
  const raw = appMatch?.[1] ?? /(?:^|\/)lib\/(.+)\.rb$/.exec(path)?.[1];
  if (raw === void 0) return null;
  return raw.replace(/_/g, "").replace(/\//g, "::").toLowerCase();
}
function buildRubyConstantIndex(known) {
  const index = /* @__PURE__ */ new Map();
  const leaves = [];
  const exact = /* @__PURE__ */ new Set();
  for (const path of known) {
    const key = rubyConstantKey(path);
    if (key === null) continue;
    index.set(key, path);
    exact.add(key);
    if (key.includes("::")) leaves.push([key.slice(key.lastIndexOf("::") + 2), path]);
  }
  for (const [leaf, path] of leaves) {
    if (exact.has(leaf)) continue;
    index.set(leaf, index.has(leaf) ? null : path);
  }
  return index;
}
function lookupRubyConstant(token, index) {
  const lower = token.toLowerCase();
  const direct = index.get(lower);
  if (direct !== void 0) return direct;
  if (!lower.includes("::")) return null;
  return index.get(lower.slice(0, lower.lastIndexOf("::"))) ?? null;
}
function resolveRubyDependencies(fromFile, source, known, constantIndex = buildRubyConstantIndex(known)) {
  const deps = /* @__PURE__ */ new Set();
  for (const specifier of extractImports("ruby", source)) {
    const target = resolveRubyImport(fromFile, specifier, known);
    if (target !== null && target !== fromFile) deps.add(target);
  }
  for (const raw of source.split("\n")) {
    const code = raw.replace(/^\s*#.*$|(\s)#(?!\{).*$/, "$1");
    for (const match of code.matchAll(RUBY_CONST)) {
      const target = lookupRubyConstant(match[0], constantIndex);
      if (target !== null && target !== fromFile) deps.add(target);
    }
  }
  return [...deps];
}
function rubyTestSubject(path, known) {
  const specMatch = /^(.*\/)?spec\/(.+)_spec\.rb$/.exec(path);
  const testMatch = specMatch === null ? /^(.*\/)?test\/(.+)_test\.rb$/.exec(path) : null;
  const prefixMatch = specMatch === null && testMatch === null ? /^(.*\/)?test\/(.*\/)?test_([^/]+)\.rb$/.exec(path) : null;
  const prefix = specMatch?.[1] ?? testMatch?.[1] ?? prefixMatch?.[1] ?? "";
  const sub = specMatch?.[2] ?? testMatch?.[2] ?? (prefixMatch ? `${prefixMatch[2] ?? ""}${prefixMatch[3] ?? ""}` : null);
  if (sub === null) return null;
  for (const root of ["app", "lib"]) {
    const candidate = `${prefix}${root}/${sub}.rb`;
    if (known.has(candidate)) return candidate;
  }
  return null;
}
function buildRubyGraph(sources) {
  const known = new Set(sources.keys());
  const index = buildRubyConstantIndex(known);
  const graph = /* @__PURE__ */ new Map();
  for (const [file, source] of sources) {
    const edges = new Set(resolveRubyDependencies(file, source, known, index));
    const subject = rubyTestSubject(file, known);
    if (subject !== null && subject !== file) edges.add(subject);
    graph.set(file, edges);
  }
  return graph;
}
function dependentsOf(graph, changed) {
  const reverse = /* @__PURE__ */ new Map();
  for (const [file, targets] of graph) {
    for (const target of targets) {
      const importers = reverse.get(target) ?? /* @__PURE__ */ new Set();
      importers.add(file);
      reverse.set(target, importers);
    }
  }
  const seen = /* @__PURE__ */ new Set();
  const queue = [...changed];
  while (queue.length > 0) {
    const next = queue.shift();
    if (next === void 0 || seen.has(next)) continue;
    seen.add(next);
    for (const importer of reverse.get(next) ?? []) {
      if (!seen.has(importer)) queue.push(importer);
    }
  }
  return seen;
}

// packages/core/src/ui.tsx
var VERDICTS = {
  PASS: { tone: "success", glyph: "✓" },
  READY: { tone: "success", glyph: "✓" },
  FAIL: { tone: "error", glyph: "✗" },
  "NOT READY": { tone: "error", glyph: "✗" },
  BLOCKED: { tone: "error", glyph: "✗" },
  WARN: { tone: "warning", glyph: "!" },
  DEFERRED: { tone: "warning", glyph: "»" },
  STALE: { tone: "warning", glyph: "↻" },
  UNKNOWN: { tone: "inactive", glyph: "○" }
};
var NEUTRAL = { tone: "inactive", glyph: "○" };
function verdictLook(verdict) {
  return VERDICTS[verdict.toUpperCase()] ?? NEUTRAL;
}
function chip(kit, label, look) {
  const { Text } = kit;
  return /* @__PURE__ */ h(Text, { inverse: true, weight: "bold", color: look.tone }, ` ${look.glyph} ${label} `);
}
function mark(kit, label, look) {
  const { Text } = kit;
  return /* @__PURE__ */ h(Text, { color: look.tone }, look.glyph, " ", label);
}
function header(kit, input) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "row", justifyContent: "space-between", marginBottom: 1 }, /* @__PURE__ */ h(Text, { weight: "bold", color: "claude" }, "◆ ", input.title), /* @__PURE__ */ h(Box, { flexDirection: "row", gap: 1 }, input.meta === void 0 ? null : /* @__PURE__ */ h(Text, { dimColor: true }, input.meta), input.badge ?? null));
}

// mods/test-impact/src/register.tsx
var PANE = "test-impact";
var MAX_FILES = 3e3;
var MAX_BYTES = 3e5;
var JS_SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
var RUBY_SOURCE = /\.rb$/;
var SHARED_CONFIG = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|tsconfig[^/]*\.json|jest\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|babel\.config\.[cm]?[jt]s|eslint\.config\.[cm]?[jt]s|turbo\.json|Gemfile|Gemfile\.lock|config\/routes\.rb|config\/application\.rb|db\/schema\.rb|db\/structure\.sql|spec\/rails_helper\.rb|spec\/spec_helper\.rb|test\/test_helper\.rb)$/;
function isSupportedSource(path) {
  return JS_SOURCE.test(path) || RUBY_SOURCE.test(path);
}
function isSupportedTest(path) {
  return ADAPTERS.javascript.isTestFile(path) || ADAPTERS.ruby.isTestFile(path);
}
function buildDependencyGraph(sources) {
  const jsSources = /* @__PURE__ */ new Map();
  const rubySources = /* @__PURE__ */ new Map();
  for (const [path, text] of sources) {
    if (JS_SOURCE.test(path)) jsSources.set(path, text);
    else if (RUBY_SOURCE.test(path)) rubySources.set(path, text);
  }
  const graph = buildTypeScriptGraph(jsSources);
  for (const [path, edges] of buildRubyGraph(rubySources)) graph.set(path, edges);
  return graph;
}
var IDLE = { selection: [], untested: [], full: false, reason: "not computed yet" };
var impact = atom({ plugin: "test-impact", key: "impact" }, IDLE, { shape: "impact-1" });
function runnerOf($) {
  return async (argv) => {
    const result = await $.process.run(argv);
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  };
}
function fullSuite(reason) {
  return { selection: [], untested: [], full: true, reason };
}
async function readSources($, paths) {
  const sources = /* @__PURE__ */ new Map();
  let skipped = Math.max(0, paths.length - MAX_FILES);
  for (const path of paths.slice(0, MAX_FILES)) {
    try {
      if ((await $.fs.stat(path)).size <= MAX_BYTES) sources.set(path, await $.fs.read(path));
      else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  return { sources, skipped };
}
async function computeImpact($) {
  const run = runnerOf($);
  const tracked = await run(["git", "ls-files", "-z"]);
  if (tracked.exitCode !== 0) return fullSuite("not a git repository; run the full suite");
  const changed = await workingTreeChanges(run);
  if (changed === null) return fullSuite("git status failed, so the impact is unknown");
  const changedPaths = changed.map((entry) => entry.path);
  if (changedPaths.some((path) => SHARED_CONFIG.test(path))) {
    return fullSuite("shared configuration changed: run the full suite");
  }
  const candidates = /* @__PURE__ */ new Set([...parseNameList(tracked.stdout), ...changedPaths]);
  const { sources, skipped } = await readSources($, [...candidates].filter(isSupportedSource));
  const graph = buildDependencyGraph(sources);
  const changedSource = changedPaths.filter((path) => sources.has(path));
  const reached = /* @__PURE__ */ new Set([...dependentsOf(graph, changedSource), ...changedSource]);
  const selection = [...reached].filter(isSupportedTest).sort();
  const untested = changedSource.filter((path) => !isSupportedTest(path)).filter((path) => ![...dependentsOf(graph, [path])].some(isSupportedTest)).sort();
  const traced = changedSource.length === 0 ? "no JavaScript, TypeScript, or Ruby source changed" : `${changedSource.length} changed source file(s) traced through the import graph`;
  const reason = skipped > 0 ? `${traced}; ${skipped} file(s) too large or unreadable were left out` : traced;
  return { selection, untested, full: false, reason };
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "impact",
      description: "Select the tests that the current changes reach"
    });
    return next(e);
  });
  on("command.run", { command: "impact" }, async ($) => {
    const result = await computeImpact($);
    await update($, impact, () => result);
    await $.ui.open({ id: PANE, title: "Test impact" });
    if (result.full) return { text: `Run the full suite: ${result.reason}` };
    const lines = [
      `${result.reason}`,
      `tests to run (${result.selection.length}): ${result.selection.join(", ") || "none reach the change"}`,
      `changed code with no test reaching it: ${result.untested.join(", ") || "none"}`
    ];
    return { text: lines.join("\n") };
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const { Box, Text } = kit;
    const current = await read($, impact);
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
      title: "Test impact",
      meta: current.full ? "full suite" : `${current.selection.length} test(s)`,
      badge: current.full ? chip(kit, "FULL SUITE", verdictLook("WARN")) : chip(
        kit,
        current.untested.length > 0 ? `${current.untested.length} untested` : "covered",
        verdictLook(current.untested.length > 0 ? "WARN" : "PASS")
      )
    }), /* @__PURE__ */ h(Text, { dimColor: true }, current.reason), current.selection.length === 0 ? null : /* @__PURE__ */ h(Box, { flexDirection: "column", marginTop: 1 }, /* @__PURE__ */ h(Text, { weight: "bold" }, "Tests to run"), current.selection.map((path) => mark(kit, path, verdictLook("PASS")))), current.untested.length === 0 ? null : /* @__PURE__ */ h(Box, { flexDirection: "column", marginTop: 1 }, /* @__PURE__ */ h(Text, { weight: "bold" }, "Changed code no test reaches"), current.untested.map((path) => mark(kit, path, verdictLook("WARN")))));
  });
}
export {
  register
};

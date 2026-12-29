// mods/mission-control/src/register.tsx
import { atom, read, update } from "claude-code";

// packages/core/src/log.ts
var SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /Bearer\s+[A-Za-z0-9._~+/-]{16,}/gi,
  /\b(api[_-]?key|access[_-]?token|secret|password|passwd)\b(\s*[:=]\s*)\S+/gi
];
function redact(text) {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (_match, ...rest) => {
      const label = typeof rest[0] === "string" && rest[0].length < 40 ? rest[0] : "";
      const separator = typeof rest[1] === "string" ? rest[1] : "";
      return label.length > 0 ? `${label}${separator}[redacted]` : "[redacted]";
    });
  }
  return out;
}

// packages/core/src/aside.ts
async function aside(work, note) {
  try {
    return await work();
  } catch (error) {
    try {
      note(redact(`drawing failed: ${String(error)}`));
    } catch {
    }
    return void 0;
  }
}

// packages/core/src/paths.ts
var STATE_DIR = ".agentic-mods";
var DEFAULT_PROTECTED_GLOBS = [
  "**/.env",
  "**/.env.*",
  "**/*.pem",
  "**/*.key",
  "**/*.p12",
  "**/*.pfx",
  "**/*.keystore",
  "**/id_rsa",
  "**/id_rsa.*",
  "**/id_ed25519",
  "**/id_ed25519.*",
  "**/.npmrc",
  "**/.netrc",
  "**/credentials",
  "**/credentials.*"
];
var DEFAULT_PROTECTED_EXCEPTIONS = [
  "**/.env.example",
  "**/.env.sample",
  "**/.env.template"
];
function normalizePath(input) {
  let path = input.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  while (path.startsWith("./")) path = path.slice(2);
  return path;
}
function isAbsolutePath(path) {
  return path.startsWith("/") || /^[A-Za-z]:\//.test(path);
}
function hasParentSegment(path) {
  return normalizePath(path).split("/").includes("..");
}
function globToRegExp(glob) {
  const source = normalizePath(glob);
  let pattern = "";
  for (let i = 0; i < source.length; i++) {
    const ch = source.charAt(i);
    if (ch === "*") {
      if (source.charAt(i + 1) === "*") {
        if (source.charAt(i + 2) === "/") {
          pattern += "(?:.*/)?";
          i += 2;
        } else {
          pattern += ".*";
          i += 1;
        }
      } else {
        pattern += "[^/]*";
      }
    } else if (ch === "?") {
      pattern += "[^/]";
    } else {
      pattern += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${pattern}$`);
}
function matchesAnyGlob(path, globs) {
  const normalized = normalizePath(path);
  return globs.some((glob) => globToRegExp(glob).test(normalized));
}
function isProtectedPath(path, protectedGlobs = DEFAULT_PROTECTED_GLOBS, exceptions = DEFAULT_PROTECTED_EXCEPTIONS) {
  const byDefault = matchesAnyGlob(path, DEFAULT_PROTECTED_GLOBS) && !matchesAnyGlob(path, DEFAULT_PROTECTED_EXCEPTIONS);
  return byDefault || matchesAnyGlob(path, protectedGlobs) && !matchesAnyGlob(path, exceptions);
}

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

// packages/core/src/coordination.ts
function spawnAgent(nodes2, input) {
  const next = new Map(nodes2);
  next.set(input.id, {
    id: input.id,
    parentId: input.parentId,
    subagentType: input.subagentType,
    description: input.description,
    status: "running",
    startedAt: input.at,
    endedAt: null,
    toolCalls: 0,
    files: [],
    report: "",
    ...input.contract !== void 0 ? {
      role: input.contract.role,
      model: input.contract.model,
      ownedPaths: input.contract.ownedPaths
    } : {}
  });
  return next;
}
function recordToolCall(nodes2, id, file) {
  const node = nodes2.get(id);
  if (node === void 0) return new Map(nodes2);
  const files2 = file !== null && !node.files.includes(file) ? [...node.files, file].slice(-50) : node.files;
  const next = new Map(nodes2);
  next.set(id, { ...node, toolCalls: node.toolCalls + 1, files: files2 });
  return next;
}
function finishAgent(nodes2, input) {
  const node = nodes2.get(input.id);
  const next = new Map(nodes2);
  if (node === void 0) return next;
  next.set(input.id, {
    ...node,
    status: input.status,
    endedAt: input.at,
    report: input.report.slice(0, 500)
  });
  return next;
}
function narrateAgent(node, now2) {
  const seconds = Math.round(((node.endedAt ?? now2) - node.startedAt) / 1e3);
  const files2 = node.files.length === 0 ? "no files touched" : `touched ${node.files.length} file(s)`;
  const verb = node.status === "running" ? "is working on" : node.status === "completed" ? "finished" : node.status === "failed" ? "failed on" : "was stopped during";
  return `${node.subagentType} ${verb} "${node.description}" for ${seconds}s, ${node.toolCalls} tool call(s), ${files2}.`;
}
function agentTree(nodes2) {
  const children = /* @__PURE__ */ new Map();
  for (const node of nodes2.values()) {
    const key = nodes2.has(node.parentId ?? "") ? node.parentId : null;
    const list = children.get(key) ?? [];
    list.push(node);
    children.set(key, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.startedAt - b.startedAt);
  const out = [];
  const visit = (parent, depth) => {
    for (const node of children.get(parent) ?? []) {
      out.push({ node, depth });
      visit(node.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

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
function buildTypeScriptGraph(sources2) {
  const known = new Set(sources2.keys());
  const graph = /* @__PURE__ */ new Map();
  for (const [file, source] of sources2) {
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
function buildRubyGraph(sources2) {
  const known = new Set(sources2.keys());
  const index = buildRubyConstantIndex(known);
  const graph = /* @__PURE__ */ new Map();
  for (const [file, source] of sources2) {
    const edges = new Set(resolveRubyDependencies(file, source, known, index));
    const subject = rubyTestSubject(file, known);
    if (subject !== null && subject !== file) edges.add(subject);
    graph.set(file, edges);
  }
  return graph;
}

// packages/core/src/listed-agents.ts
var ENDED = /* @__PURE__ */ new Map([
  ["idle", "completed"],
  ["completed", "completed"],
  ["failed", "failed"],
  ["killed", "cancelled"]
]);
function standingOf(listed, id) {
  const agent = listed.find((a) => a.id === id);
  return agent === void 0 ? "unlisted" : ENDED.get(agent.status) ?? "live";
}

// packages/core/src/live-clock.ts
function liveClock() {
  let timer;
  let isRenewed = false;
  let isTicking = false;
  const stop = () => {
    timer?.cancel();
    timer = void 0;
  };
  const run = async (tick2) => {
    if (isTicking) return;
    isTicking = true;
    isRenewed = false;
    try {
      const isLive = await tick2();
      if (!isLive && !isRenewed) stop();
    } finally {
      isTicking = false;
    }
  };
  return {
    stop,
    start(every, tick2) {
      isRenewed = true;
      timer ??= every(() => void run(tick2).catch(() => void 0));
    }
  };
}

// packages/core/src/touched-files.ts
var MAX_FILES = 40;
var TYPESCRIPT = /\.[cm]?[jt]sx?$/;
var RUBY = /\.rb$/;
function hasImports(path) {
  return TYPESCRIPT.test(path) || RUBY.test(path);
}
function touchFile(files2, touch) {
  const known = files2.find((file) => file.path === touch.path);
  const agents2 = known?.agents ?? [];
  const next = {
    path: touch.path,
    changed: touch.changed || known?.changed === true,
    agents: agents2.includes(touch.agentId) ? agents2 : [...agents2, touch.agentId],
    imports: known?.imports ?? []
  };
  return [...files2.filter((file) => file !== known), next].slice(-MAX_FILES);
}
function linkFiles(files2, sources2) {
  const textOf = (pattern) => new Map(
    files2.filter((file) => pattern.test(file.path)).map((file) => [file.path, sources2.get(file.path) ?? ""])
  );
  const graph = new Map([
    ...buildTypeScriptGraph(textOf(TYPESCRIPT)),
    ...buildRubyGraph(textOf(RUBY))
  ]);
  return files2.map(
    (file) => sources2.has(file.path) ? { ...file, imports: [...graph.get(file.path) ?? []] } : file
  );
}
function fileLines(files2) {
  const byPath = new Map(files2.map((file) => [file.path, file]));
  const importsOf = (file) => file.imports.flatMap((path) => byPath.get(path) ?? []);
  const imported = new Set(files2.flatMap((file) => importsOf(file).map((target) => target.path)));
  const drawn = /* @__PURE__ */ new Set();
  const lines = [];
  const walk = (file, prefix, indent) => {
    const isRepeat = drawn.has(file.path);
    drawn.add(file.path);
    lines.push({ prefix, file, isRepeat });
    if (isRepeat) return;
    const targets = importsOf(file);
    targets.forEach((target, index) => {
      const isLast = index === targets.length - 1;
      walk(target, `${indent}${isLast ? "└" : "├"}─▶ `, `${indent}${isLast ? " " : "│"}   `);
    });
  };
  const linked = files2.filter((file) => importsOf(file).length > 0);
  for (const file of linked) if (!imported.has(file.path)) walk(file, "", "");
  for (const file of linked) if (!drawn.has(file.path)) walk(file, "", "");
  for (const file of files2) if (!drawn.has(file.path)) walk(file, "", "");
  return lines;
}

// packages/core/src/trace.ts
var DEFAULT_MAX_NODES = 500;
function openNode(nodes2, input, maxNodes = DEFAULT_MAX_NODES) {
  const node = {
    id: input.id,
    kind: input.kind,
    parentId: input.parentId,
    label: input.label,
    status: "running",
    durationMs: 0,
    files: input.files ?? [],
    note: "",
    startedAt: input.at
  };
  if (nodes2.some((n) => n.id === node.id)) return nodes2.map((n) => n.id === node.id ? node : n);
  return evict([...nodes2, node], maxNodes);
}
function closeNode(nodes2, id, end) {
  return nodes2.map(
    (n) => n.id !== id || n.status !== "running" ? n : {
      ...n,
      status: end.status,
      note: end.note ?? n.note,
      durationMs: Math.max(0, end.at - n.startedAt)
    }
  );
}
function evict(nodes2, maxNodes) {
  const kept = [...nodes2];
  while (kept.length > maxNodes) {
    const parents = new Set(kept.map((n) => n.parentId));
    const victim = kept.findIndex((n) => n.kind !== "main" && !parents.has(n.id));
    if (victim < 0) break;
    kept.splice(victim, 1);
  }
  return kept;
}
function fitNodes(nodes2, max) {
  if (nodes2.length <= max) return [...nodes2];
  const byId = new Map(nodes2.map((n) => [n.id, n]));
  const kept = /* @__PURE__ */ new Set();
  const keep = (node) => {
    const missing = [];
    let at = node;
    while (at !== void 0 && !kept.has(at.id) && !missing.includes(at.id)) {
      missing.push(at.id);
      at = byId.get(at.parentId ?? "");
    }
    if (kept.size + missing.length <= max) for (const id of missing) kept.add(id);
  };
  const newest = [...nodes2].reverse();
  for (const n of newest) if (n.kind === "main") keep(n);
  for (const n of newest) if (n.status === "running") keep(n);
  for (const n of newest) if (n.kind === "agent") keep(n);
  for (const n of newest) keep(n);
  return nodes2.filter((n) => kept.has(n.id));
}
function treeLines(snap) {
  const ids = new Set(snap.nodes.map((n) => n.id));
  const byParent = /* @__PURE__ */ new Map();
  for (const n of snap.nodes) {
    const parent = n.parentId !== null && ids.has(n.parentId) ? n.parentId : null;
    byParent.set(parent, [...byParent.get(parent) ?? [], n]);
  }
  const lines = [];
  const walk = (parentId, indent, isRoot) => {
    const children = byParent.get(parentId) ?? [];
    children.forEach((node, index) => {
      const isLast = index === children.length - 1;
      lines.push({ prefix: isRoot ? "" : `${indent}${isLast ? "└─ " : "├─ "}`, node });
      walk(node.id, isRoot ? "" : `${indent}${isLast ? "   " : "│  "}`, false);
    });
  };
  walk(null, "", true);
  return lines;
}
function durationLabel(node, now2) {
  const isRunning2 = node.status === "running";
  if (isRunning2 ? now2 === void 0 : node.durationMs === 0) return "";
  const seconds = (isRunning2 ? Math.max(0, (now2 ?? 0) - node.startedAt) : node.durationMs) / 1e3;
  if (seconds >= 60)
    return `${Math.floor(seconds / 60)}m ${String(Math.floor(seconds % 60)).padStart(2, "0")}s`;
  return isRunning2 ? `${Math.floor(seconds)}s` : `${seconds.toFixed(1)}s`;
}

// packages/core/src/ui.tsx
var STATUSES = {
  running: { tone: "claude", glyph: "●" },
  completed: { tone: "success", glyph: "✓" },
  failed: { tone: "error", glyph: "✗" },
  cancelled: { tone: "inactive", glyph: "⊘" },
  stopped: { tone: "inactive", glyph: "⊘" }
};
var NEUTRAL = { tone: "inactive", glyph: "○" };
function statusLook(status) {
  return STATUSES[status] ?? NEUTRAL;
}
function chip(kit, label, look) {
  const { Text } = kit;
  return /* @__PURE__ */ h(Text, { inverse: true, weight: "bold", color: look.tone }, ` ${look.glyph} ${label} `);
}
function header(kit, input) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "row", justifyContent: "space-between", marginBottom: 1 }, /* @__PURE__ */ h(Text, { weight: "bold", color: "claude" }, "◆ ", input.title), /* @__PURE__ */ h(Box, { flexDirection: "row", gap: 1 }, input.meta === void 0 ? null : /* @__PURE__ */ h(Text, { dimColor: true }, input.meta), input.badge ?? null));
}
function band(kit, name, segments) {
  const { Box, Text } = kit;
  const parts = [];
  segments.forEach((segment, index) => {
    if (index > 0) parts.push(/* @__PURE__ */ h(Text, { dimColor: true }, " · "));
    parts.push(
      /* @__PURE__ */ h(Text, { color: segment.tone, weight: segment.bold === true ? "bold" : "regular" }, segment.text)
    );
  });
  return /* @__PURE__ */ h(Box, { flexDirection: "row" }, /* @__PURE__ */ h(Text, { color: "claude" }, "◆ "), /* @__PURE__ */ h(Text, { dimColor: true }, name, " "), parts);
}
function empty(kit, text, hint) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, /* @__PURE__ */ h(Text, { dimColor: true, italic: true }, text), hint === void 0 ? null : /* @__PURE__ */ h(Text, { color: "suggestion" }, "→ ", hint));
}

// mods/mission-control/src/live.ts
var MAIN = "main";
var HIDDEN_TOOLS = /* @__PURE__ */ new Set(["Agent", "Task"]);
var WRITES = /* @__PURE__ */ new Set(["Edit", "Write", "NotebookEdit"]);
var MAX_LABEL = 60;
var isRunning = (node) => node.status === "running";
var isDrawn = (tool) => !HIDDEN_TOOLS.has(tool);
function clip(text, max = MAX_LABEL) {
  const line = redact(text).trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
function field(call, key) {
  const value = call[key];
  return typeof value === "string" ? value : "";
}
function shownPath(path, cwd2) {
  const clean = normalizePath(path);
  const root = `${normalizePath(cwd2).replace(/\/$/, "")}/`;
  return cwd2 !== "" && clean.startsWith(root) ? clean.slice(root.length) : clean;
}
function fileOf(tool, call, cwd2) {
  const path = field(call, "file_path") || field(call, "notebook_path");
  if (path === "") return null;
  return { path: shownPath(path, cwd2), op: WRITES.has(tool) ? "write" : "read" };
}
function labelOf(tool, call, file) {
  const about = file?.path ?? ["description", "command", "pattern", "query", "url"].map((key) => field(call, key)).find(Boolean);
  const name = tool.startsWith("mcp__") ? tool.split("__").slice(1).join(" ") : tool;
  return about === void 0 ? name : `${name}: ${clip(about)}`;
}
function carriedOver(nodes2) {
  const agents2 = new Set(nodes2.filter((n) => n.kind === "agent" && isRunning(n)).map((n) => n.id));
  return nodes2.filter((n) => agents2.has(n.id) || isRunning(n) && agents2.has(n.parentId ?? "")).map(
    (n) => n.kind === "agent" && !agents2.has(n.parentId ?? "") ? { ...n, parentId: MAIN } : n
  );
}
function endAgent(nodes2, id, status, at) {
  return nodes2.filter((n) => n.kind === "tool" && n.parentId === id).reduce(
    (all, n) => closeNode(all, n.id, { status: "cancelled", at }),
    [...closeNode(nodes2, id, { status, at })]
  );
}
function filesInUse(nodes2) {
  const inUse = /* @__PURE__ */ new Map();
  for (const node of nodes2) {
    if (!isRunning(node)) continue;
    for (const { path, op } of node.files) if (inUse.get(path) !== "write") inUse.set(path, op);
  }
  return inUse;
}
function isInside(path) {
  return !isAbsolutePath(path) && !hasParentSegment(path);
}

// mods/mission-control/src/register.tsx
var PANE = "mission-control";
var REVIEW_PATTERN = /review/i;
var MAX_ROWS = 60;
var MAX_NODES = 300;
var TICK_MS = 1e3;
var MAX_SOURCE = 6e4;
var DEFAULT_BODY_ROWS = 30;
var USAGE = "Usage: /subagents [auto|off]. auto: the pane opens by itself when work starts.";
var agents = atom({ plugin: "mission-control", key: "agents" }, [], {
  shape: "agents-1"
});
var tree = atom({ plugin: "mission-control", key: "tree" }, [], {
  shape: "tree-1"
});
var files = atom({ plugin: "mission-control", key: "files" }, [], {
  shape: "files-1"
});
var now = atom({ plugin: "mission-control", key: "now" }, 0);
var autoOpen = atom(
  { plugin: "mission-control", key: "autoOpen" },
  "not yet"
);
var nodes = /* @__PURE__ */ new Map();
var sources = /* @__PURE__ */ new Map();
var cwd = "";
var isOpening = false;
var clock = liveClock();
function rowsOf(at) {
  return agentTree(nodes).slice(-MAX_ROWS).map(({ node, depth }) => ({
    id: node.id,
    parentId: node.parentId,
    subagentType: node.subagentType,
    description: node.description,
    status: node.status,
    toolCalls: node.toolCalls,
    files: node.files,
    line: narrateAgent(node, at),
    isReview: REVIEW_PATTERN.test(node.subagentType) || REVIEW_PATTERN.test(node.description),
    depth
  }));
}
function beside($, work) {
  return aside(work, (text) => $.ui.log(text, { to: "debug" }));
}
async function tick($) {
  const running = (await read($, tree)).filter(isRunning);
  if (running.length === 0) return false;
  const at = await $.clock.now();
  const subagents = running.filter((n) => n.kind === "agent");
  const listed = subagents.length === 0 ? [] : await $.agent.list().catch(() => []);
  for (const { id } of subagents) {
    const standing = standingOf(listed, id);
    if (standing === "live" || standing === "unlisted") continue;
    await update($, tree, (all) => endAgent(all, id, standing, at));
  }
  await update($, now, () => at);
  return (await read($, tree)).some(
    (n) => isRunning(n) && (n.kind !== "agent" || standingOf(listed, n.id) === "live")
  );
}
function startClock($) {
  clock.start(
    (fn) => $.clock.every(TICK_MS, fn),
    () => tick($)
  );
}
async function begin($, node) {
  const at = await $.clock.now();
  await update($, tree, (all) => {
    const main = { id: MAIN, kind: "main", parentId: null, label: MAIN, at };
    const rooted = all.some((n) => n.id === MAIN) ? all : openNode(all, main);
    const parentId = rooted.some((n) => n.id === node.parentId) ? node.parentId : MAIN;
    return openNode(rooted, { ...node, parentId, at }, MAX_NODES);
  });
  startClock($);
}
async function noteFile($, touch, agentId) {
  const { path } = touch;
  await update($, files, (all) => touchFile(all, { path, changed: touch.op === "write", agentId }));
  if (!hasImports(path) || !isInside(path) || isProtectedPath(path)) return;
  sources.set(path, (await $.fs.read(`${cwd}/${path}`)).slice(0, MAX_SOURCE));
  const listed = new Set((await read($, files)).map((file) => file.path));
  for (const known of sources.keys()) if (!listed.has(known)) sources.delete(known);
  await update($, files, (all) => linkFiles(all, sources));
}
async function beginCall($, e) {
  const file = fileOf(e.tool, e, cwd);
  if (e.agentId !== void 0) {
    const path = "file_path" in e && typeof e.file_path === "string" ? e.file_path : null;
    nodes = recordToolCall(nodes, e.agentId, path);
    const at = await $.clock.now();
    await update($, agents, () => rowsOf(at));
  }
  if (!isDrawn(e.tool)) return null;
  await begin($, {
    id: e.tool_use_id,
    kind: "tool",
    parentId: e.agentId ?? MAIN,
    label: labelOf(e.tool, e, file),
    files: file === null ? [] : [file]
  });
  void openByItself($).catch(() => void 0);
  return file;
}
async function openByItself($) {
  if (isOpening || await read($, autoOpen) !== "not yet") return;
  if (await $.store.get("open") === "off" || isOpening) return;
  isOpening = true;
  const opened = await $.ui.open({ id: PANE, title: "Agents" });
  await update($, autoOpen, () => opened.isPlaced ? "placed" : "no room");
}
function register(on) {
  on("session.start", async ($, e, next) => {
    cwd = e.cwd;
    await registerCommand($, {
      name: "subagents",
      description: "Live map of the agents, their tool calls and the files they touch",
      argumentHint: "[auto|off]",
      immediate: true
    });
    if ((await read($, tree)).some(isRunning)) startClock($);
    return next(e);
  });
  on("command.run", { command: "subagents" }, async ($, e) => {
    const word = e.args.trim();
    if (word === "auto" || word === "off") {
      await $.store.set("open", word);
      return {
        text: word === "auto" ? "The agents pane opens by itself when work starts." : "The agents pane no longer opens by itself. /subagents opens it."
      };
    }
    if (word !== "") return { text: USAGE };
    const opened = await $.ui.open({ id: PANE, title: "Agents" });
    if (opened.isPlaced) await update($, autoOpen, () => "placed");
    return { text: "Agent activity pane opened." };
  });
  on("turn.start", async ($, e, next) => {
    const { agentId } = e;
    await beside($, async () => {
      const at = await $.clock.now();
      if (agentId === void 0) {
        const label = e.text.trim() === "" ? MAIN : `${MAIN}: ${clip(e.text)}`;
        await update($, tree, (all) => {
          const main = openNode([], { id: MAIN, kind: "main", parentId: null, label, at });
          return [...main, ...carriedOver(all)];
        });
      } else {
        await update($, tree, (all) => {
          const known = all.find((n) => n.id === agentId);
          return known === void 0 || isRunning(known) ? all : openNode(all, { ...known, at });
        });
      }
      startClock($);
    });
    return next(e);
  });
  on("agent.spawn", async ($, e, next) => {
    const result = await next(e);
    const { agentId } = result;
    if (agentId === void 0) return result;
    await beside($, async () => {
      const at = await $.clock.now();
      const isReview = REVIEW_PATTERN.test(e.subagentType) || REVIEW_PATTERN.test(e.description);
      nodes = spawnAgent(nodes, {
        id: agentId,
        parentId: e.parentAgentId ?? null,
        subagentType: e.subagentType,
        description: e.description,
        at
      });
      await update($, agents, () => rowsOf(at));
      await begin($, {
        id: agentId,
        kind: "agent",
        parentId: e.parentAgentId ?? MAIN,
        label: `${isReview ? "[review] " : ""}${e.subagentType}: ${clip(e.description)}`
      });
      void openByItself($).catch(() => void 0);
    });
    return result;
  });
  on("agent.report", async ($, e, next) => {
    const ran = await next(e);
    await beside($, async () => {
      const at = await $.clock.now();
      nodes = finishAgent(nodes, { id: e.agentId, status: e.status, report: e.text, at });
      await update($, agents, () => rowsOf(at));
      const status = e.status === "stopped" ? "cancelled" : e.status;
      await update($, tree, (all) => endAgent(all, e.agentId, status, at));
    });
    return ran;
  });
  on("turn.complete", async ($, e, next) => {
    const status = e.reason === "answer" ? "completed" : e.reason === "aborted" ? "cancelled" : "failed";
    await beside($, async () => {
      const at = await $.clock.now();
      await update($, tree, (all) => endAgent(all, e.agentId ?? MAIN, status, at));
    });
    return next(e);
  });
  on("tool.call", async ($, e, next) => {
    const file = await beside($, () => beginCall($, e));
    let isDone = false;
    try {
      const result = await next(e);
      isDone = result.deny === void 0 && result.isError !== true;
      return result;
    } finally {
      await beside($, async () => {
        if (!isDrawn(e.tool)) return;
        const at = await $.clock.now();
        const status = isDone ? "completed" : "failed";
        await update($, tree, (all) => closeNode(all, e.tool_use_id, { status, at }));
        if (isDone && file) void noteFile($, file, e.agentId ?? MAIN).catch(() => void 0);
      });
    }
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const { Box } = kit;
    const all = await read($, tree);
    const touched = await read($, files);
    await read($, now);
    if (all.length === 0) {
      return empty(kit, "Nothing is running yet.", "ask Claude for something and watch it here");
    }
    const at = await $.clock.now();
    const running = all.filter(isRunning).length;
    const tools = all.filter((n) => n.kind === "tool").length;
    const agentCount = all.filter((n) => n.kind === "agent").length;
    const rows = Math.max(8, (e.props.scroll?.bodyRows ?? DEFAULT_BODY_ROWS) - 2);
    const inUse = filesInUse(all);
    const fileRows = fileSection(kit, touched, inUse, Math.floor(rows * 0.4));
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
      title: "Mission control",
      meta: `${agentCount} agent(s) · ${tools} tools`,
      badge: chip(kit, `${running} running`, statusLook(running > 0 ? "running" : "completed"))
    }), treeSection(kit, all, at, rows - fileRows.length), fileRows);
  });
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const all = await read($, tree);
    const placed = await read($, autoOpen);
    const working = all.filter((n) => n.kind !== "main" && isRunning(n));
    const subagents = all.filter((n) => n.kind === "agent");
    const busy = subagents.filter(isRunning);
    const current = placed === "no room" ? working.at(-1) : busy.at(-1);
    if (current === void 0) return next(e);
    await read($, now);
    const at = await $.clock.now();
    const segments = [
      { text: `${all.filter((n) => n.kind === "tool").length} tools` },
      { text: `${current.label} ${durationLabel(current, at)}`, tone: "subtle" }
    ];
    if (subagents.length > 0) {
      const text = `${busy.length}/${subagents.length} agents`;
      segments.unshift({ text, tone: "claude", bold: true });
    }
    if (placed === "no room") segments.push({ text: "/subagents", tone: "suggestion" });
    return band($.ui.resolve(e), "mission", segments);
  });
}
function treeSection(kit, all, at, max) {
  const { Box, Text } = kit;
  const shown = all.length > max ? fitNodes(all, max - 1) : all;
  const hidden = all.length - shown.length;
  const rows = treeLines({ nodes: shown }).map(({ prefix, node }) => {
    const look = statusLook(node.status);
    return /* @__PURE__ */ h(Box, { key: node.id, flexDirection: "row", justifyContent: "space-between" }, /* @__PURE__ */ h(Text, { wrap: "truncate-end" }, /* @__PURE__ */ h(Text, { dimColor: true }, prefix), /* @__PURE__ */ h(Text, { color: look.tone }, look.glyph, " "), /* @__PURE__ */ h(Text, { weight: node.kind === "tool" ? "regular" : "bold" }, node.label)), /* @__PURE__ */ h(Text, { color: isRunning(node) ? look.tone : "inactive" }, durationLabel(node, at)));
  });
  if (hidden > 0) rows.unshift(/* @__PURE__ */ h(Text, { dimColor: true }, `… ${hidden} earlier call(s) not shown`));
  return rows;
}
function fileSection(kit, touched, inUse, max) {
  const { Box, Text } = kit;
  const known = new Set(touched.map((file) => file.path));
  const opening = [...inUse.keys()].filter((path) => !known.has(path));
  const all = [
    ...touched,
    ...opening.map((path) => ({ path, changed: false, agents: [], imports: [] }))
  ];
  if (all.length === 0) return [];
  const changed = touched.filter((file) => file.changed).length;
  const lines = fileLines(all);
  const room = Math.max(1, max - 2);
  const recent = new Set(all.slice(-room).map((file) => file.path));
  const shown = lines.length > room ? fileLines(all.filter((f) => recent.has(f.path))) : lines;
  return [
    /* @__PURE__ */ h(Text, null, " "),
    /* @__PURE__ */ h(Text, null, /* @__PURE__ */ h(Text, { weight: "bold" }, "Code touched"), /* @__PURE__ */ h(Text, { dimColor: true }, `  ${touched.length} files · ${changed} changed`)),
    ...shown.slice(0, room).map(({ prefix, file, isRepeat }) => {
      const state = fileState(file, inUse.get(file.path), isRepeat);
      const shared = file.agents.length > 1 ? ` · ${file.agents.length} agents` : "";
      return /* @__PURE__ */ h(Box, { key: `${prefix}${file.path}`, flexDirection: "row", justifyContent: "space-between" }, /* @__PURE__ */ h(Text, { wrap: "truncate-end" }, /* @__PURE__ */ h(Text, { dimColor: true }, prefix), /* @__PURE__ */ h(Text, { color: state.tone }, `${state.glyph} ${file.path}`)), /* @__PURE__ */ h(Text, { dimColor: true }, `${state.word}${shared}`));
    })
  ];
}
function fileState(file, op, isRepeat) {
  if (op === "read") return { tone: "suggestion", glyph: "◉", word: "reading now" };
  if (op !== void 0) return { tone: "warning", glyph: "✎", word: "editing now" };
  if (isRepeat) return { tone: "inactive", glyph: "↑", word: "shown above" };
  if (file.changed) return { tone: "success", glyph: "✓", word: "changed" };
  return { tone: "inactive", glyph: "·", word: "read" };
}
export {
  register
};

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

// packages/core/src/hash.ts
var encoder = new TextEncoder();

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

// packages/core/src/trace.ts
var DEFAULT_MAX_NODES = 500;
function openNode(nodes, input, maxNodes = DEFAULT_MAX_NODES) {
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
  if (nodes.some((n) => n.id === node.id)) return nodes.map((n) => n.id === node.id ? node : n);
  return evict([...nodes, node], maxNodes);
}
function closeNode(nodes, id, end) {
  return nodes.map(
    (n) => n.id !== id || n.status !== "running" ? n : {
      ...n,
      status: end.status,
      note: end.note ?? n.note,
      durationMs: Math.max(0, end.at - n.startedAt)
    }
  );
}
function touchNode(nodes, id, touch) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const touched = /* @__PURE__ */ new Set();
  let at = byId.get(id);
  while (at !== void 0 && !touched.has(at.id)) {
    touched.add(at.id);
    at = byId.get(at.parentId ?? "");
  }
  return nodes.map((n) => touched.has(n.id) ? { ...n, files: [...n.files, touch] } : n);
}
function evict(nodes, maxNodes) {
  const kept = [...nodes];
  while (kept.length > maxNodes) {
    const parents = new Set(kept.map((n) => n.parentId));
    const victim = kept.findIndex((n) => n.kind !== "main" && !parents.has(n.id));
    if (victim < 0) break;
    kept.splice(victim, 1);
  }
  return kept;
}
var InMemoryTrace = class {
  constructor(maxNodes = DEFAULT_MAX_NODES) {
    this.maxNodes = maxNodes;
  }
  maxNodes;
  nodes = [];
  seq = 0;
  /** Open a new node under `parentId` (or root when null). Returns its id. */
  open(input) {
    const id = input.kind === "main" ? "main" : `n${this.seq += 1}`;
    this.nodes = openNode(
      this.nodes,
      { ...input, id, parentId: input.parentId ?? null, at: input.at ?? Date.now() },
      this.maxNodes
    );
    return id;
  }
  /** Mark a node complete, failed, or cancelled and record duration + note. */
  close(id, end) {
    this.nodes = closeNode(this.nodes, id, { ...end, at: end.at ?? Date.now() });
  }
  /** Attach a file touch to a node (and bubble to its agent ancestors). */
  touchFile(id, touch) {
    this.nodes = touchNode(this.nodes, id, touch);
  }
  snapshot() {
    const edges = this.nodes.flatMap(
      (n) => n.parentId === null ? [] : [{ from: n.parentId, to: n.id }]
    );
    return { nodes: this.nodes, edges };
  }
  get(id) {
    return this.nodes.find((n) => n.id === id);
  }
  /** Reset the store (e.g. on session start). */
  reset() {
    this.nodes = [];
    this.seq = 0;
  }
};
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
function durationLabel(node, now) {
  const isRunning = node.status === "running";
  if (isRunning ? now === void 0 : node.durationMs === 0) return "";
  const seconds = (isRunning ? Math.max(0, (now ?? 0) - node.startedAt) : node.durationMs) / 1e3;
  if (seconds >= 60)
    return `${Math.floor(seconds / 60)}m ${String(Math.floor(seconds % 60)).padStart(2, "0")}s`;
  return isRunning ? `${Math.floor(seconds)}s` : `${seconds.toFixed(1)}s`;
}
function renderTree(snap) {
  if (snap.nodes.length === 0) return "(empty)";
  return treeLines(snap).map(({ prefix, node }) => {
    const files = node.files.length > 0 ? ` · ${node.files.length} file(s)` : "";
    const note = node.note ? ` — ${node.note}` : "";
    const duration = durationLabel(node);
    return `${prefix}${iconFor(node.status)} ${node.label}  ${node.status}${duration ? ` ${duration}` : ""}${files}${note}`;
  }).join("\n");
}
function iconFor(status) {
  switch (status) {
    case "running":
      return "●";
    case "completed":
      return "✓";
    case "failed":
      return "✗";
    case "cancelled":
      return "⊘";
  }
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
function empty(kit, text, hint) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, /* @__PURE__ */ h(Text, { dimColor: true, italic: true }, text), hint === void 0 ? null : /* @__PURE__ */ h(Text, { color: "suggestion" }, "→ ", hint));
}

// mods/trace/src/lib/summary.ts
function toolLabel(tool, command) {
  const t = typeof tool === "string" && tool.length > 0 ? tool : "unknown";
  if (typeof command === "string" && command.length > 0) {
    const head = command.split("\n")[0] ?? "";
    return `${t}: ${head.slice(0, 60)}`;
  }
  return t;
}
function fileTouchFromTool(tool, path) {
  if (typeof path !== "string" || path.length === 0) return null;
  const op = tool === "Edit" || tool === "Write" ? "write" : "read";
  return { path, op };
}
function summarize(trace2) {
  const snap = trace2.snapshot();
  let running = 0;
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  let agents = 0;
  let tools = 0;
  const files = /* @__PURE__ */ new Set();
  for (const n of snap.nodes) {
    if (n.status === "running") running += 1;
    else if (n.status === "completed") completed += 1;
    else if (n.status === "failed") failed += 1;
    else if (n.status === "cancelled") cancelled += 1;
    if (n.kind === "agent") agents += 1;
    if (n.kind === "tool") tools += 1;
    for (const f of n.files) files.add(f.path);
  }
  return {
    total: snap.nodes.length,
    running,
    completed,
    failed,
    cancelled,
    agents,
    tools,
    filesTouched: files.size
  };
}
function traceSpinnerSuffix(s) {
  return ` · trace: ${s.running} running / ${s.total} nodes (${s.agents} agents, ${s.tools} tools)`;
}
function openTool(trace2, parentId, tool, command, at) {
  const label = toolLabel(tool, command);
  return trace2.open({
    kind: "tool",
    label,
    parentId,
    ...at !== void 0 && { at }
  });
}
function openAgent(trace2, parentId, subagentType, description, at) {
  const role = typeof subagentType === "string" && subagentType.length > 0 ? subagentType : "agent";
  const label = typeof description === "string" && description.length > 0 ? `${role}: ${description.slice(0, 50)}` : role;
  return trace2.open({
    kind: "agent",
    label,
    parentId,
    ...at !== void 0 && { at }
  });
}

// mods/trace/src/register.tsx
var PANE = "trace";
var TICK_MS = 1e3;
var trace = new InMemoryTrace();
var openTools = /* @__PURE__ */ new Map();
var agentNodes = /* @__PURE__ */ new Map();
var mainId = trace.open({ kind: "main", label: "main", parentId: null });
function strField(e, key) {
  if (typeof e !== "object" || e === null) return void 0;
  const v = e[key];
  return typeof v === "string" && v.length > 0 ? v : void 0;
}
function shownField(e, key) {
  const v = strField(e, key);
  return v === void 0 ? void 0 : redact(v);
}
var clock = liveClock();
function beside($, work) {
  return aside(work, (text) => $.ui.log(text, { to: "debug" }));
}
async function tick($) {
  const running = trace.snapshot().nodes.filter((n) => n.kind !== "main" && n.status === "running");
  if (running.length === 0) return false;
  const at = await $.clock.now();
  const listed = running.some((n) => n.kind === "agent") ? await $.agent.list().catch(() => []) : [];
  const unlisted = /* @__PURE__ */ new Set();
  for (const [agentId, node] of agentNodes) {
    const standing = standingOf(listed, agentId);
    if (standing === "unlisted") unlisted.add(node);
    else if (standing !== "live") trace.close(node, { status: standing, at });
  }
  $.ui.invalidate("ui.render");
  return trace.snapshot().nodes.some((n) => n.kind !== "main" && n.status === "running" && !unlisted.has(n.id));
}
function drawLive($) {
  $.ui.invalidate("ui.render");
  clock.start(
    (fn) => $.clock.every(TICK_MS, fn),
    () => tick($)
  );
}
function openCall(e, at) {
  const agentId = strField(e, "agentId");
  const parentId = agentNodes.get(agentId ?? "") ?? mainId;
  const tool = strField(e, "tool");
  const id = openTool(trace, parentId, tool, shownField(e, "command"), at);
  openTools.set(id, agentId);
  const touch = fileTouchFromTool(tool, strField(e, "file_path"));
  if (touch) trace.touchFile(id, touch);
  return id;
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "trace-tree",
      description: "Show the hierarchical execution tree for this session",
      immediate: true
    });
    await registerCommand($, {
      name: "trace-summary",
      description: "One-line summary of the execution tree (counts, running nodes)"
    });
    clock.stop();
    trace.reset();
    openTools.clear();
    agentNodes.clear();
    mainId = trace.open({ kind: "main", label: "main", parentId: null });
    return next(e);
  });
  on("agent.spawn", async ($, e, next) => {
    let id;
    await beside($, async () => {
      const parentId = agentNodes.get(strField(e, "parentAgentId") ?? "") ?? mainId;
      const at = await $.clock.now();
      id = openAgent(trace, parentId, strField(e, "subagentType"), shownField(e, "description"), at);
      drawLive($);
    });
    const settle = (agentId, reason) => beside($, async () => {
      if (id === void 0) return;
      if (agentId !== void 0) return void agentNodes.set(agentId, id);
      const at = await $.clock.now();
      trace.close(id, { status: "failed", note: redact(reason), at });
    });
    try {
      const res = await next(e);
      await settle(strField(res, "agentId"), strField(res, "deny") ?? "not started");
      return res;
    } catch (err) {
      await settle(void 0, String(err));
      throw err;
    }
  });
  on("tool.call", async ($, e, next) => {
    let id;
    await beside($, async () => {
      const at = await $.clock.now();
      id = openCall(e, at);
      drawLive($);
    });
    const close = (status, note) => beside($, async () => {
      if (id === void 0) return;
      const at = await $.clock.now();
      trace.close(id, { status, at, ...note !== void 0 && { note: redact(note) } });
      openTools.delete(id);
      $.ui.invalidate("ui.render");
    });
    try {
      const res = await next(e);
      await close(res.deny !== void 0 || res.isError === true ? "failed" : "completed");
      return res;
    } catch (err) {
      await close("failed", String(err));
      throw err;
    }
  });
  on("turn.complete", async ($, e, next) => {
    await beside($, async () => {
      const at = await $.clock.now();
      const agentId = strField(e, "agentId");
      const agentNode = agentNodes.get(agentId ?? "");
      if (agentNode) {
        trace.close(agentNode, { status: "completed", at });
        agentNodes.delete(agentId);
      } else {
        for (const [id, owner] of openTools) {
          if (owner !== agentId) continue;
          trace.close(id, { status: "cancelled", note: "open at turn.complete", at });
          openTools.delete(id);
        }
      }
      $.ui.invalidate("ui.render");
    });
    return next(e);
  });
  on("ui.render", { component: "Spinner" }, async (_$, e, next) => {
    const suffix = `${e.props.suffix ?? ""}${traceSpinnerSuffix(summarize(trace))}`;
    return next({ ...e, props: { ...e.props, suffix } });
  });
  on("command.run", { command: "trace-tree" }, async ($) => {
    if (!trace.get("main")) {
      mainId = trace.open({ kind: "main", label: "main", parentId: null });
    }
    await $.ui.open({ id: PANE, title: "Trace" }).catch(() => void 0);
    return { text: renderTree(trace.snapshot()) };
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const { Box, Text } = kit;
    const lines = treeLines(trace.snapshot());
    if (lines.length === 0)
      return empty(kit, "Nothing has run yet.", "work in the session, then /trace-tree");
    const s = summarize(trace);
    const now = await $.clock.now();
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
      title: "Trace",
      meta: `${s.agents} agent(s) · ${s.tools} tool(s)`,
      badge: s.failed > 0 ? chip(kit, `${s.failed} failed`, statusLook("failed")) : chip(
        kit,
        `${s.running} running`,
        statusLook(s.running > 0 ? "running" : "completed")
      )
    }), lines.map(({ prefix, node }) => {
      const look = statusLook(node.status);
      return /* @__PURE__ */ h(Box, { key: node.id, flexDirection: "row", justifyContent: "space-between" }, /* @__PURE__ */ h(Text, { wrap: "truncate-end" }, /* @__PURE__ */ h(Text, { dimColor: true }, prefix), /* @__PURE__ */ h(Text, { color: look.tone }, look.glyph, " "), /* @__PURE__ */ h(Text, { weight: node.kind === "tool" ? "regular" : "bold" }, node.label), node.files.length > 0 ? /* @__PURE__ */ h(Text, { dimColor: true }, `  ${node.files.length} file(s)`) : null), /* @__PURE__ */ h(Text, { dimColor: true }, durationLabel(node, node.kind === "main" ? void 0 : now)));
    }));
  });
  on("command.run", { command: "trace-summary" }, async () => {
    const s = summarize(trace);
    return {
      text: `trace summary: ${s.total} nodes (${s.agents} agents, ${s.tools} tools; ${s.running} running, ${s.failed} failed, ${s.completed} completed)`
    };
  });
}
export {
  register
};

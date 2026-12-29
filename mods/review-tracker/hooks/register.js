// mods/review-tracker/src/register.tsx
import { atom, read, update } from "claude-code";

// packages/core/src/log.ts
function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

// packages/core/src/paths.ts
var STATE_DIR = ".agentic-mods";
var PathGuardError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "PathGuardError";
  }
};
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
function stateRelativePath(relative) {
  const path = normalizePath(relative);
  if (path === "" || isAbsolutePath(path) || hasParentSegment(path)) {
    throw new PathGuardError(`refusing a state path outside ${STATE_DIR}: ${relative}`);
  }
  return `${STATE_DIR}/${path}`;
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

// packages/core/src/origin.ts
function personOnly(origin, command) {
  if (origin?.kind === "composer" || origin?.kind === "bridge") return null;
  return `${command}: only you can run this, because it loosens a gate or settles a record. Type it yourself.`;
}

// packages/core/src/records.ts
var FINDING_TRANSITIONS = {
  open: { start: "in-progress", fix: "fixed", reject: "rejected", defer: "deferred" },
  "in-progress": { fix: "fixed", reject: "rejected", defer: "deferred" },
  fixed: { verify: "verified", reopen: "open" },
  verified: { reopen: "open" },
  rejected: { reopen: "open" },
  deferred: { reopen: "open", start: "in-progress" }
};
function transitionFinding(current, action, details) {
  const next = FINDING_TRANSITIONS[current][action];
  if (next === void 0) {
    return { ok: false, reason: `cannot ${action} a finding that is ${current}` };
  }
  if (action === "verify" && !(details.evidence && details.evidence.trim().length > 0)) {
    return { ok: false, reason: "verifying a finding needs evidence" };
  }
  if ((action === "reject" || action === "defer") && !(details.reason && details.reason.trim().length > 0)) {
    return {
      ok: false,
      reason: `${action === "reject" ? "rejecting" : "deferring"} needs a reason`
    };
  }
  return { ok: true, status: next };
}
function gateFindings(findings) {
  if (findings.length === 0) {
    return { verdict: "UNKNOWN", openHigh: 0, open: 0, reason: "no review findings recorded" };
  }
  const unresolved = findings.filter(
    (finding) => finding.status === "open" || finding.status === "in-progress"
  );
  const openHigh = unresolved.filter((finding) => finding.severity === "high").length;
  if (openHigh > 0) {
    return {
      verdict: "FAIL",
      openHigh,
      open: unresolved.length,
      reason: `${openHigh} high-severity finding${openHigh === 1 ? "" : "s"} unresolved`
    };
  }
  return {
    verdict: "PASS",
    openHigh: 0,
    open: unresolved.length,
    reason: unresolved.length === 0 ? "all findings resolved" : `${unresolved.length} lower-severity open`
  };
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
function header(kit, input) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "row", justifyContent: "space-between", marginBottom: 1 }, /* @__PURE__ */ h(Text, { weight: "bold", color: "claude" }, "◆ ", input.title), /* @__PURE__ */ h(Box, { flexDirection: "row", gap: 1 }, input.meta === void 0 ? null : /* @__PURE__ */ h(Text, { dimColor: true }, input.meta), input.badge ?? null));
}
function card(kit, input) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(
    Box,
    {
      key: input.key,
      flexDirection: "column",
      borderStyle: "round",
      borderColor: input.look.tone,
      paddingX: 1
    },
    /* @__PURE__ */ h(Text, { weight: "bold", color: input.look.tone }, input.look.glyph, " ", input.title),
    (input.lines ?? []).map((line) => /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, line))
  );
}
function empty(kit, text, hint) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, /* @__PURE__ */ h(Text, { dimColor: true, italic: true }, text), hint === void 0 ? null : /* @__PURE__ */ h(Text, { color: "suggestion" }, "→ ", hint));
}

// mods/review-tracker/src/register.tsx
var PANE = "review-tracker";
var SEVERITY_LOOK = {
  high: { tone: "error", glyph: "■" },
  medium: { tone: "warning", glyph: "▲" },
  low: { tone: "inactive", glyph: "●" }
};
var FILE = "findings.json";
var ACTIONS = ["start", "fix", "verify", "reject", "defer", "reopen"];
var SEVERITIES = ["high", "medium", "low"];
var IDLE = {
  verdict: "UNKNOWN",
  openHigh: 0,
  open: 0,
  reason: "no review findings recorded"
};
var gate = atom({ plugin: "review-tracker", key: "gate" }, IDLE, { shape: "gate-1" });
async function loadFindings($) {
  const path = stateRelativePath(FILE);
  try {
    await $.fs.stat(path);
  } catch {
    return { ok: true, findings: [] };
  }
  try {
    const parsed = JSON.parse(await $.fs.read(path));
    if (!Array.isArray(parsed)) throw new Error("expected a JSON array");
    return { ok: true, findings: parsed };
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: `${path} cannot be read (${cause}). Repair or remove it; no finding was changed.`
    };
  }
}
async function publishGate($, findings) {
  const result = gateFindings(findings);
  await update($, gate, () => ({
    verdict: result.verdict,
    openHigh: result.openHigh,
    open: result.open,
    reason: result.reason
  }));
}
async function saveFindings($, findings) {
  await $.fs.write(stateRelativePath(FILE), `${JSON.stringify(findings, null, 2)}
`);
  await publishGate($, findings);
}
function nextId(findings) {
  const highest = findings.reduce((max, finding) => {
    const number = Number(finding.id.replace(/^R-/, ""));
    return Number.isFinite(number) ? Math.max(max, number) : max;
  }, 0);
  return `R-${String(highest + 1).padStart(3, "0")}`;
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "finding",
      description: "Track review findings: /finding add|set|list"
    });
    const loaded = await loadFindings($);
    if (loaded.ok) await publishGate($, loaded.findings);
    return next(e);
  });
  on("command.run", { command: "finding" }, async ($, e) => {
    const [subcommand = "list", ...rest] = e.args.trim().split(/\s+/).filter((word) => word.length > 0);
    if (subcommand === "set" && ["verify", "reject", "defer"].includes(rest[1] ?? "")) {
      const refusal = personOnly(e.origin, `/finding set ${rest[1]}`);
      if (refusal !== null) return { text: refusal };
    }
    const loaded = await loadFindings($);
    if (!loaded.ok) return { text: loaded.reason };
    const findings = loaded.findings;
    if (subcommand === "list") {
      await $.ui.open({ id: PANE, title: "Review findings" });
      if (findings.length === 0) return { text: "No findings recorded." };
      return {
        text: findings.map((finding) => `${finding.id} ${finding.severity} ${finding.status} ${finding.title}`).join("\n")
      };
    }
    if (subcommand === "add") {
      const severity = rest[0];
      const title = rest.slice(1).join(" ").trim();
      if (!SEVERITIES.some((value) => value === severity) || title === "") {
        return { text: "Usage: /finding add high|medium|low <title>" };
      }
      const finding = {
        id: nextId(findings),
        title: truncate(title, 300),
        severity,
        status: "open",
        file: null,
        reason: null,
        evidence: null,
        updatedAt: await $.clock.now()
      };
      await saveFindings($, [...findings, finding]);
      return { text: `${finding.id} recorded as ${finding.severity}.` };
    }
    if (subcommand === "set") {
      const [id = "", action = "", ...detail] = rest;
      const target = findings.find((finding) => finding.id === id);
      const transition = ACTIONS.find((value) => value === action);
      if (target === void 0 || transition === void 0) {
        return { text: `Usage: /finding set <id> ${ACTIONS.join("|")} [text]` };
      }
      const text = truncate(detail.join(" ").trim(), 1e3);
      const result = transitionFinding(target.status, transition, {
        evidence: transition === "verify" ? text : null,
        reason: transition === "reject" || transition === "defer" ? text : null
      });
      if (!result.ok) return { text: result.reason };
      const updated = {
        ...target,
        status: result.status,
        evidence: transition === "verify" ? text : target.evidence,
        reason: transition === "reject" || transition === "defer" ? text : target.reason,
        updatedAt: await $.clock.now()
      };
      await saveFindings(
        $,
        findings.map((finding) => finding.id === id ? updated : finding)
      );
      return { text: `${id} is now ${result.status}.` };
    }
    return { text: "Usage: /finding add|set|list" };
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const { Box, Text } = kit;
    const current = await read($, gate);
    const loaded = await loadFindings($);
    const findings = loaded.ok ? loaded.findings : [];
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
      title: "Review findings",
      meta: `${current.open} open · ${current.openHigh} high`,
      badge: chip(kit, current.verdict, verdictLook(current.verdict))
    }), loaded.ok ? null : card(kit, {
      key: "unreadable",
      title: "Findings file unreadable",
      look: verdictLook("FAIL"),
      lines: [loaded.reason]
    }), findings.length === 0 && loaded.ok ? empty(kit, "No findings recorded.", "/finding add high|medium|low <title>") : findings.map(
      (finding) => card(kit, {
        key: finding.id,
        title: `${finding.id}  ${finding.title}`,
        look: SEVERITY_LOOK[finding.severity],
        lines: [
          `${finding.severity} · ${finding.status}${finding.reason ? ` · ${finding.reason}` : ""}`
        ]
      })
    ), /* @__PURE__ */ h(Text, { dimColor: true }, "/finding set ", "<id>", " start|fix|verify|reject|defer|reopen"));
  });
}
export {
  register
};

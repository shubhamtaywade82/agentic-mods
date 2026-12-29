// mods/kit-bridge/src/register.tsx
import { atom as atom2, read as read2, update as update2 } from "claude-code";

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

// packages/core/src/kit-bridge.ts
var KIT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
function parseKitVersion(output) {
  const match = /(\d+\.\d+\.\d+)/.exec(output);
  return match?.[1] ?? null;
}

// packages/core/src/review-status.ts
var REVIEW_STATUS_SCHEMA_VERSION = 1;
var VERDICTS = ["passed", "none"];
var FRESHNESS = ["fresh", "stale", "unknown", "none"];
var REVIEW_KEYS = [
  "freshness",
  "gateOpen",
  "reason",
  "runId",
  "schemaVersion",
  "verdict"
];
function kitReviewVerdictArgv(runId) {
  return KIT_ID_PATTERN.test(runId) ? ["kit", "review", runId, "verdict", "--json"] : null;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function hasExactKeys(value, keys) {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
}
function refuse(error) {
  return { ok: false, error };
}
function checkOneOf(value, allowed2, field) {
  if (typeof value === "string" && allowed2.includes(value)) {
    return { ok: true, value };
  }
  return refuse(`review-status ${field} ${String(value)} is not one of ${allowed2.join(", ")}`);
}
function checkGate(verdict, freshness, gateOpen, reason) {
  if (gateOpen !== (verdict === "passed" && freshness === "fresh")) {
    return refuse("review-status gateOpen contradicts verdict and freshness");
  }
  if (gateOpen) {
    return reason === null ? { ok: true, value: null } : refuse("review-status gate is open but carries a reason");
  }
  return typeof reason === "string" && reason.length > 0 ? { ok: true, value: null } : refuse("review-status gate is closed without a reason");
}
function parseReviewStatus(text, runId) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return refuse("kit review verdict did not print JSON");
  }
  if (!isRecord(raw) || !hasExactKeys(raw, REVIEW_KEYS)) {
    return refuse("kit review verdict is not the exact review-status/1 shape");
  }
  if (raw["schemaVersion"] !== REVIEW_STATUS_SCHEMA_VERSION) {
    return refuse(
      `kit review verdict has schemaVersion ${String(raw["schemaVersion"])}, not ${REVIEW_STATUS_SCHEMA_VERSION}`
    );
  }
  if (raw["runId"] !== runId) {
    return refuse(`kit review verdict is for ${String(raw["runId"])}, not ${runId}`);
  }
  const verdict = checkOneOf(raw["verdict"], VERDICTS, "verdict");
  if (!verdict.ok) return verdict;
  const freshness = checkOneOf(raw["freshness"], FRESHNESS, "freshness");
  if (!freshness.ok) return freshness;
  const gateOpen = raw["gateOpen"];
  const reason = raw["reason"];
  if (typeof gateOpen !== "boolean") return refuse("review-status gateOpen is not a boolean");
  if (!(reason === null || typeof reason === "string")) {
    return refuse("review-status reason is neither null nor a string");
  }
  const gate = checkGate(verdict.value, freshness.value, gateOpen, reason);
  if (!gate.ok) return gate;
  return {
    ok: true,
    value: {
      schemaVersion: REVIEW_STATUS_SCHEMA_VERSION,
      runId,
      verdict: verdict.value,
      freshness: freshness.value,
      gateOpen,
      reason
    }
  };
}

// packages/core/src/review-view.ts
var OPEN = { tone: "success", glyph: "✓" };
var CLOSED_BLOCKER = { tone: "error", glyph: "✗" };
var CLOSED_STALE = { tone: "warning", glyph: "↻" };
var CLOSED_UNKNOWN = { tone: "warning", glyph: "!" };
var NOT_NAMED = { tone: "inactive", glyph: "○" };
var UNAVAILABLE = { tone: "warning", glyph: "!" };
function closedLook(status) {
  if (status.verdict === "none") return CLOSED_BLOCKER;
  return status.freshness === "stale" ? CLOSED_STALE : CLOSED_UNKNOWN;
}
function readyView(runId, status) {
  const title = `review  ${runId}  ${status.verdict}, ${status.freshness}`;
  if (status.gateOpen) {
    return { title, look: OPEN, lines: ["the kit gate accepts this review"] };
  }
  return { title, look: closedLook(status), lines: [status.reason ?? "the kit gate is closed"] };
}
function reviewView(state) {
  if (state.kind === "unset") {
    return { title: "review  not named", look: NOT_NAMED, lines: [state.reason] };
  }
  if (state.kind === "unavailable") {
    return {
      title: `review  ${state.runId}  unavailable`,
      look: UNAVAILABLE,
      lines: [state.reason]
    };
  }
  return readyView(state.runId, state.status);
}

// packages/core/src/kit-context.ts
var KIT_CONTEXT_SCHEMA_VERSION = 1;
var KIT_CONTEXT_INSTALL_HINT = "the Agentic SDLC Kit is not installed or not on PATH. Install it with `npm install -g @agentic-sdlc-kit/cli`, then try again.";
var MAX_FILES = 500;
var SAFE_PATH = /^[A-Za-z0-9._@+/][^,]*$/;
function hasControlCharacter(path) {
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function strings(value) {
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? [...value] : null;
}
function isSafeRepoPath(path) {
  if (!SAFE_PATH.test(path) || hasControlCharacter(path)) return false;
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path) || path.includes("\\")) return false;
  return !path.split("/").some((segment) => segment === "..");
}
function parseChangedFiles(text) {
  const seen = /* @__PURE__ */ new Set();
  for (const raw of text.split("\n")) {
    const path = raw.trim();
    if (path.length > 0 && isSafeRepoPath(path)) seen.add(path);
    if (seen.size >= MAX_FILES) break;
  }
  return [...seen].sort();
}
function kitContextArgv(files) {
  const argv = ["kit", "context", "--json"];
  const safe = files.filter(isSafeRepoPath).slice(0, MAX_FILES);
  if (safe.length > 0) argv.push("--files", safe.join(","));
  return argv;
}
var CHANGED_FILES_ARGVS = [
  ["git", "diff", "--name-only", "HEAD"],
  ["git", "ls-files", "--others", "--exclude-standard"]
];
function parseRule(value) {
  if (!isRecord2(value)) return null;
  const matched = strings(value["matchedFiles"]);
  if (typeof value["id"] !== "string" || typeof value["title"] !== "string" || typeof value["statement"] !== "string" || typeof value["status"] !== "string" || typeof value["mode"] !== "string" || matched === null) {
    return null;
  }
  return {
    id: value["id"],
    title: value["title"],
    statement: value["statement"],
    status: value["status"],
    mode: value["mode"],
    matchedFiles: matched
  };
}
function recordsWith(value, keys) {
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const item of value) {
    if (!isRecord2(item) || !keys.every((k) => typeof item[k] === "string")) return null;
    out.push(Object.fromEntries(keys.map((k) => [k, item[k]])));
  }
  return out;
}
function parseVerification(value) {
  if (value === null) return null;
  if (!isRecord2(value) || typeof value["runId"] !== "string" || typeof value["status"] !== "string" || typeof value["recordedAt"] !== "string") {
    return void 0;
  }
  return { runId: value["runId"], status: value["status"], recordedAt: value["recordedAt"] };
}
function parseGate(value) {
  if (value === null) return null;
  return value === "passed" || value === "failed" || value === "blocked" ? value : void 0;
}
function parseKitContext(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "kit context did not print JSON" };
  }
  if (!isRecord2(raw) || raw["schemaVersion"] !== KIT_CONTEXT_SCHEMA_VERSION) {
    return { ok: false, error: `kit context payload is not schema v${KIT_CONTEXT_SCHEMA_VERSION}` };
  }
  const project = isRecord2(raw["project"]) ? raw["project"] : null;
  const constitution = isRecord2(raw["constitution"]) ? raw["constitution"] : null;
  const files = strings(raw["files"]);
  const notes = strings(raw["notes"]);
  const rules = Array.isArray(raw["rules"]) ? raw["rules"].map(parseRule) : null;
  const gate = constitution ? parseGate(constitution["gate"]) : void 0;
  const patterns = recordsWith(raw["patterns"], ["id", "name", "problem"]);
  const decisions = recordsWith(raw["decisions"], ["id", "title", "path"]);
  const verification = parseVerification(raw["verification"]);
  if (project === null || typeof project["name"] !== "string" || strings(project["stacks"]) === null || constitution === null || typeof constitution["present"] !== "boolean" || typeof constitution["required"] !== "boolean" || typeof constitution["ruleCount"] !== "number" || gate === void 0 || files === null || notes === null || rules === null || rules.some((r) => r === null) || patterns === null || decisions === null || verification === void 0) {
    return { ok: false, error: "kit context payload has a missing or mistyped field" };
  }
  return {
    ok: true,
    value: {
      schemaVersion: KIT_CONTEXT_SCHEMA_VERSION,
      project: { name: project["name"], stacks: strings(project["stacks"]) ?? [] },
      constitution: {
        present: constitution["present"],
        required: constitution["required"],
        ruleCount: constitution["ruleCount"],
        gate
      },
      files,
      rules: rules.filter((r) => r !== null),
      patterns,
      decisions,
      verification,
      notes
    }
  };
}
function policyVerdict(context, fetchError) {
  if (context === null) {
    return { verdict: "unavailable", reason: fetchError ?? "no kit context has been fetched yet" };
  }
  const { constitution } = context;
  if (!constitution.required) {
    return { verdict: "not-required", reason: constitution.present ? "constitution is advisory here" : "no constitution" };
  }
  if (!constitution.present) return { verdict: "unavailable", reason: "project requires a constitution but none exists" };
  if (constitution.gate === "passed") return { verdict: "pass", reason: `${constitution.ruleCount} rule(s) pass` };
  if (constitution.gate === "failed") return { verdict: "failing", reason: "a blocking rule has new violations" };
  if (constitution.gate === "blocked") return { verdict: "unavailable", reason: "a blocking rule could not be evaluated" };
  return { verdict: "unavailable", reason: "the constitution gate was not evaluated for these files" };
}
function profileRequiresConstitution(profileText) {
  let inSection = false;
  for (const raw of profileText.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").replace(/\s+$/, "");
    if (line.length === 0) continue;
    if (!/^\s/.test(line)) {
      inSection = line === "constitution:";
      continue;
    }
    if (inSection && /^\s+required:\s*true$/.test(line)) return true;
  }
  return false;
}
function kitVerdictFor(context, error, requiredHint2) {
  if (context === null && !requiredHint2) {
    return { verdict: "not-required", reason: error ?? "no constitution is required by this project" };
  }
  return policyVerdict(context, error);
}

// packages/core/src/kit-view.ts
var UNAVAILABLE2 = { tone: "warning", glyph: "!" };
var LOOKS = {
  pass: { tone: "success", glyph: "✓" },
  failing: { tone: "error", glyph: "✗" },
  unavailable: UNAVAILABLE2,
  "not-required": { tone: "inactive", glyph: "○" }
};
function kitLook(verdict) {
  return LOOKS[verdict] ?? UNAVAILABLE2;
}
function rulesBlockingFirst(rules) {
  return [...rules.filter((rule) => rule.mode === "blocking"), ...rules.filter((rule) => rule.mode !== "blocking")];
}
function kitBandSegments(verdict) {
  const look = kitLook(verdict.verdict);
  return [{ text: `${look.glyph} kit ${verdict.verdict}: ${verdict.reason}`, tone: look.tone }];
}
function fetchLines(facts) {
  if (facts.fetchStatus === "ready") return [`  ok    context fetched at ${facts.fetchedAt ?? "an unknown time"}`];
  if (facts.fetchStatus === "unavailable") {
    return [`  FAIL  context unavailable: ${facts.fetchReason ?? "no reason recorded"}`];
  }
  return ["  warn  no context fetched yet: run /kit-context"];
}
function kitDoctorLines(facts) {
  const kitLine = facts.kitVersion !== null ? `  ok    kit on PATH: ${facts.kitVersion}` : `  FAIL  kit not usable: ${facts.kitError ?? "no version reported"}`;
  const profileLine = facts.profilePresent ? "  ok    .ai-kit/project.yml present" : "  FAIL  .ai-kit/project.yml missing";
  return [
    "kit-bridge doctor",
    kitLine,
    profileLine,
    ...fetchLines(facts),
    `  note  changed files: ${facts.changedFiles}`,
    `  verdict: ${facts.verdict.verdict} — ${facts.verdict.reason}`
  ];
}

// packages/core/src/ui.tsx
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

// mods/kit-bridge/src/pane.tsx
var MAX_RULES = 12;
function renderPane(kit, state, review) {
  const { Box, Text } = kit;
  const look = kitLook(state.verdict.verdict);
  const rules = rulesBlockingFirst(state.context?.rules ?? []);
  const reviewed = reviewView(review);
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
    title: "Kit",
    meta: state.context ? state.context.project.name : "no context",
    badge: chip(kit, state.verdict.verdict, look)
  }), card(kit, {
    key: "verdict",
    title: `constitution  ${state.verdict.verdict}`,
    look,
    lines: [state.verdict.reason]
  }), card(kit, {
    key: "review",
    title: reviewed.title,
    look: reviewed.look,
    lines: [...reviewed.lines]
  }), rules.length === 0 ? empty(kit, "No rules in the kit context.", "/kit-context to fetch it") : null, rules.slice(0, MAX_RULES).map(
    (rule) => card(kit, {
      key: rule.id,
      title: `${rule.id}  ${rule.mode}`,
      look: rule.mode === "blocking" ? { tone: "warning", glyph: "■" } : { tone: "inactive", glyph: "○" },
      lines: [rule.statement]
    })
  ), rules.length > MAX_RULES ? /* @__PURE__ */ h(Text, { dimColor: true }, `+${rules.length - MAX_RULES} more rule(s) in /kit-context`) : null, /* @__PURE__ */ h(Text, { dimColor: true }, "Per-rule results are not in the context; the verdict above is the constitution gate."));
}

// mods/kit-bridge/src/review.ts
import { atom, read, update } from "claude-code";
var KIT_TIMEOUT_MS = 3e4;
var TAIL_CHARS = 600;
var NOT_NAMED2 = {
  kind: "unset",
  runId: null,
  reason: "no review run is named: use /nemesis review <id>"
};
var kitReview = atom({ plugin: "kit-bridge", key: "review" }, NOT_NAMED2, {
  shape: "kit-review-1"
});
var inFlight = null;
function tail(text) {
  const trimmed = text.trim();
  return trimmed.length > TAIL_CHARS ? `…${trimmed.slice(-TAIL_CHARS)}` : trimmed;
}
function unavailable(runId, reason) {
  return { kind: "unavailable", runId, reason };
}
function failureOf(exitCode, stderr, stdout) {
  if (exitCode === 127 || /not found|ENOENT/i.test(stderr)) return KIT_CONTEXT_INSTALL_HINT;
  return `kit review verdict failed (exit ${exitCode}): ${tail(stderr || stdout)}`;
}
async function fetchReview($, runId) {
  const argv = kitReviewVerdictArgv(runId);
  if (argv === null) return unavailable(runId, `${runId} is not a kit review id`);
  try {
    const res = await $.process.run(argv, { timeoutMs: KIT_TIMEOUT_MS });
    const exitCode = res.exitCode ?? 1;
    if (exitCode !== 0)
      return unavailable(runId, failureOf(exitCode, res.stderr ?? "", res.stdout ?? ""));
    const parsed = parseReviewStatus(res.stdout ?? "", runId);
    return parsed.ok ? { kind: "ready", runId, status: parsed.value } : unavailable(runId, parsed.error);
  } catch (cause) {
    return unavailable(runId, cause instanceof Error ? cause.message : String(cause));
  }
}
async function publish($, runId, next) {
  const current = await read($, kitReview);
  if (current.kind !== "unset" && current.runId === runId) await update($, kitReview, () => next);
  return next;
}
function startFetch($, runId) {
  const done = fetchReview($, runId).then((next) => publish($, runId, next));
  inFlight = { runId, done };
  return done.finally(() => {
    if (inFlight?.done === done) inFlight = null;
  });
}
async function refreshReview($) {
  const current = await read($, kitReview);
  if (current.kind === "unset") return current;
  if (inFlight !== null && inFlight.runId === current.runId) return inFlight.done;
  return startFetch($, current.runId);
}
async function currentReviewState($) {
  return read($, kitReview);
}
async function nameRun($, runId) {
  const awaiting = unavailable(runId, "the kit has not answered for this run yet");
  await update($, kitReview, () => awaiting);
  return refreshReview($);
}
var REVIEW_SUB = /^review(?:\s+(.*))?$/;
async function reviewSubcommand($, sub) {
  const match = REVIEW_SUB.exec(sub);
  if (match === null) return null;
  const runId = (match[1] ?? "").trim();
  if (kitReviewVerdictArgv(runId) === null) return "Usage: /nemesis review <id>";
  const view = reviewView(await nameRun($, runId));
  return [view.title, ...view.lines].join("\n");
}

// mods/kit-bridge/src/register.tsx
var GIT_TIMEOUT_MS = 15e3;
var KIT_TIMEOUT_MS2 = 3e4;
var TAIL_CHARS2 = 600;
var PANE = "kit-bridge";
var IDLE = {
  status: "idle",
  fetchedAt: null,
  reason: null,
  required: false,
  verdict: { verdict: "unavailable", reason: "no kit context has been fetched yet" },
  context: null,
  changedFiles: []
};
var kitContext = atom2({ plugin: "kit-bridge", key: "context" }, IDLE, {
  shape: "kit-context-1"
});
var inFlight2 = null;
var lastKey = "";
function tail2(text) {
  const trimmed = text.trim();
  return trimmed.length > TAIL_CHARS2 ? `…${trimmed.slice(-TAIL_CHARS2)}` : trimmed;
}
async function changedFiles($) {
  const listed = [];
  for (const argv of CHANGED_FILES_ARGVS) {
    const res = await $.process.run([...argv], { timeoutMs: GIT_TIMEOUT_MS });
    if (res.exitCode === 0) listed.push(res.stdout ?? "");
  }
  return parseChangedFiles(listed.join("\n"));
}
function failureOf2(exitCode, stderr, stdout) {
  if (exitCode === 127 || /not found|ENOENT/i.test(stderr)) return KIT_CONTEXT_INSTALL_HINT;
  return `kit context failed (exit ${exitCode}): ${tail2(stderr || stdout)}`;
}
function contextFrom(stdout) {
  const parsed = parseKitContext(stdout);
  return parsed.ok ? { context: parsed.value, error: null } : { context: null, error: parsed.error };
}
async function requiredHint($) {
  try {
    return profileRequiresConstitution(await $.fs.read(".ai-kit/project.yml"));
  } catch {
    return false;
  }
}
async function fetchState($) {
  const files = await changedFiles($);
  const res = await $.process.run(kitContextArgv(files), { timeoutMs: KIT_TIMEOUT_MS2 });
  const exitCode = res.exitCode ?? 1;
  const stdout = res.stdout ?? "";
  const { context, error } = exitCode === 0 ? contextFrom(stdout) : { context: null, error: failureOf2(exitCode, res.stderr ?? "", stdout) };
  const hint = await requiredHint($);
  return {
    status: context === null ? "unavailable" : "ready",
    fetchedAt: new Date(await $.clock.now()).toISOString(),
    reason: error,
    required: context === null ? hint : context.constitution.required,
    verdict: kitVerdictFor(context, error, hint),
    context,
    changedFiles: files
  };
}
function keyOf(files) {
  return files.join("\n");
}
async function refresh($) {
  if (inFlight2 !== null) return inFlight2;
  inFlight2 = (async () => {
    try {
      const next = await fetchState($);
      lastKey = keyOf(next.changedFiles);
      await update2($, kitContext, () => next);
      showStatus($, next);
      return next;
    } catch (cause) {
      const failed = {
        ...IDLE,
        status: "unavailable",
        reason: cause instanceof Error ? cause.message : String(cause),
        required: await requiredHint($).catch(() => false),
        verdict: { verdict: "unavailable", reason: "the kit bridge failed; see reason" }
      };
      await update2($, kitContext, () => failed);
      return failed;
    } finally {
      inFlight2 = null;
    }
  })();
  return inFlight2;
}
function showStatus($, state) {
  const required = state.required;
  $.ui.status(required ? `kit: ${state.verdict.verdict} — ${state.verdict.reason}` : void 0);
}
function renderState(state) {
  const lines = [`kit constitution: ${state.verdict.verdict} — ${state.verdict.reason}`];
  if (state.context) {
    const c = state.context;
    lines.push(`project: ${c.project.name} (${c.project.stacks.join(", ") || "no stack declared"})`);
    lines.push(`changed files: ${state.changedFiles.length}, applicable rules: ${c.rules.length}`);
    for (const rule of c.rules.slice(0, 10)) lines.push(`  - ${rule.id} [${rule.mode}] ${rule.statement}`);
  }
  if (state.reason) lines.push(`reason: ${state.reason}`);
  return lines.join("\n");
}
async function kitVersionOf($) {
  try {
    const res = await $.process.run(["kit", "--version"], { timeoutMs: GIT_TIMEOUT_MS });
    const exitCode = res.exitCode ?? 1;
    if (exitCode !== 0) {
      const missing = exitCode === 127 || /not found|ENOENT/i.test(res.stderr ?? "");
      return { version: null, error: missing ? KIT_CONTEXT_INSTALL_HINT : `kit --version failed (exit ${exitCode})` };
    }
    const version = parseKitVersion(res.stdout ?? "");
    return version !== null ? { version, error: null } : { version: null, error: "kit --version printed no recognisable version" };
  } catch (cause) {
    return { version: null, error: cause instanceof Error ? cause.message : String(cause) };
  }
}
async function doctorFacts($) {
  const state = await currentKitState($);
  const version = await kitVersionOf($);
  const profilePresent = await $.fs.read(".ai-kit/project.yml").then(
    () => true,
    () => false
  );
  return {
    kitVersion: version.version,
    kitError: version.error,
    profilePresent,
    verdict: state.verdict,
    fetchStatus: state.status,
    fetchedAt: state.fetchedAt,
    fetchReason: state.reason,
    changedFiles: state.changedFiles.length
  };
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "kit-context",
      description: "Refresh and show the Agentic SDLC Kit context and constitution verdict"
    });
    await registerCommand($, {
      name: "nemesis",
      description: "Open the kit pane, name a review run with /nemesis review <id>, or run /nemesis doctor"
    });
    await refresh($);
    return next(e);
  });
  on("turn.start", async ($, e, next) => {
    const files = await changedFiles($);
    if (keyOf(files) !== lastKey && inFlight2 === null) void refresh($).catch(() => void 0);
    void refreshReview($).catch(() => void 0);
    return next(e);
  }).catch(async () => void 0);
  on("command.run", { command: "kit-context" }, async ($) => {
    return { text: renderState(await refresh($)) };
  });
  on("command.run", { command: "nemesis" }, async ($, e) => {
    const sub = e.args.trim();
    if (sub === "doctor") return { text: kitDoctorLines(await doctorFacts($)).join("\n") };
    const reviewed = await reviewSubcommand($, sub);
    if (reviewed !== null) return { text: reviewed };
    if (sub.length > 0) return { text: "Usage: /nemesis [doctor | review <id>]" };
    const state = await refresh($);
    await refreshReview($);
    await $.ui.open({ id: PANE, title: "Kit" });
    return { text: renderState(state) };
  });
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const state = await currentKitState($);
    if (!state.required) return next(e);
    return band($.ui.resolve(e), "kit", kitBandSegments(state.verdict));
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    return renderPane($.ui.resolve(e), await currentKitState($), await currentReviewState($));
  });
}
async function currentKitState($) {
  return read2($, kitContext);
}
export {
  currentKitState,
  register
};

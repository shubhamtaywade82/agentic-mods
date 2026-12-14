// mods/rfe-explorer/src/register.tsx
import { atom as atom2, read, update as update2 } from "claude-code";

// packages/core/src/paths.ts
var STATE_DIR = ".agentic-mods";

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

// packages/core/src/kit-policy.ts
import {
  decideOperation
} from "@agentic-sdlc-kit/core";

// packages/core/src/hash.ts
var encoder = new TextEncoder();

// packages/core/src/kit-bridge.ts
function parseKitVersion(output) {
  const match = /(\d+\.\d+\.\d+)/.exec(output);
  return match?.[1] ?? null;
}

// packages/core/src/rfe-live.ts
var KIT_CODE_MIN_VERSION = "1.14.0";
function kitVersionArgv() {
  return ["kit", "--version"];
}
function compareVersions(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
function checkKitVersion(exitCode, stdout) {
  const version = exitCode === 0 ? parseKitVersion(stdout) : null;
  if (version === null) {
    return {
      status: "unavailable",
      message: "the Agentic SDLC Kit is not installed or not on PATH. Install it with: npm install -g @agentic-sdlc-kit/cli"
    };
  }
  if (compareVersions(version, KIT_CODE_MIN_VERSION) < 0) {
    return {
      status: "unsupported",
      message: `the installed Agentic SDLC Kit is ${version}; ${KIT_CODE_MIN_VERSION} or later is needed for kit code. Update with: npm install -g @agentic-sdlc-kit/cli`
    };
  }
  return { status: "ok", version };
}
var KIT_WITHOUT_CODE = /kit: unknown command 'code'/;
var UNSUPPORTED_MESSAGE = "the installed Agentic SDLC Kit has no `kit code` command. Update it with: npm install -g @agentic-sdlc-kit/cli";
function kitCodeSearchArgv(query, projectDir) {
  return ["kit", "code", "search", "--args", JSON.stringify({ query }), "--project", projectDir];
}
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStringArray = (v) => Array.isArray(v) && v.every((item) => typeof item === "string");
function parseMatch(v) {
  if (!isRecord(v) || typeof v.id !== "string" || typeof v.kind !== "string" || typeof v.label !== "string") {
    return { ok: false, error: "a match lacks id, kind or label" };
  }
  if (v.file !== void 0 && typeof v.file !== "string") return { ok: false, error: "a match has a non-text file" };
  if (v.matchedBy !== void 0 && typeof v.matchedBy !== "string") {
    return { ok: false, error: "a match has a non-text matchedBy" };
  }
  const match = { id: v.id, kind: v.kind, label: v.label };
  if (typeof v.file === "string") match.file = v.file;
  if (typeof v.matchedBy === "string") match.matchedBy = v.matchedBy;
  return { ok: true, value: match };
}
function parseMatches(v) {
  if (!Array.isArray(v)) return { ok: false, error: "matches is not a list" };
  const out = [];
  for (const item of v) {
    const parsed = parseMatch(item);
    if (!parsed.ok) return parsed;
    out.push(parsed.value);
  }
  return { ok: true, value: out };
}
function parseSearchBody(query, body) {
  if (!isRecord(body) || !isRecord(body.provenance)) return { ok: false, error: "the search result has no provenance" };
  const p = body.provenance;
  if (typeof p.revision !== "string" || typeof p.dirty !== "boolean" || typeof p.stale !== "boolean") {
    return { ok: false, error: "the provenance lacks revision, dirty or stale" };
  }
  if (!isStringArray(body.notes)) return { ok: false, error: "the search notes are not a list of text" };
  const matches = parseMatches(body.matches);
  if (!matches.ok) return matches;
  return {
    ok: true,
    value: { query, revision: p.revision, dirty: p.dirty, stale: p.stale, notes: body.notes, matches: matches.value }
  };
}
function failed(message) {
  return { status: "failed", message };
}
function envelopeOutcome(query, env) {
  if (typeof env.status !== "string") return failed("the kit answered without a status");
  if (env.status === "ok") {
    const parsed = parseSearchBody(query, env.result);
    return parsed.ok ? { status: "ok", search: parsed.value } : failed(parsed.error);
  }
  if (env.status === "disabled" || env.status === "unavailable" || env.status === "refused") {
    return { status: env.status, message: typeof env.reason === "string" ? env.reason : env.status };
  }
  return failed(`unknown status: ${env.status}`);
}
function parseKitCodeSearch(query, exitCode, stdout, stderr = "") {
  if (exitCode !== 0 && KIT_WITHOUT_CODE.test(stderr)) return { status: "unsupported", message: UNSUPPORTED_MESSAGE };
  let doc;
  try {
    doc = JSON.parse(stdout);
  } catch {
    return failed(exitCode === 0 ? "the kit did not print JSON" : `kit code exited ${exitCode}`);
  }
  if (!isRecord(doc)) return failed("the kit printed a value that is not an object");
  if (doc.ok === false) return failed(typeof doc.error === "string" ? doc.error : "the tool failed");
  if (doc.ok !== true || !isRecord(doc.result)) return failed("the kit printed an unexpected shape");
  return envelopeOutcome(query, doc.result);
}

// packages/core/src/rfe-snapshot.ts
var RFE_RUNS_DIR = ".ai-kit/runs";
var RFE_SNAPSHOT_FILE = "code-intelligence/impact-analysis.json";
var MAX_ROWS_PER_LIST = 50;
var CONFIDENCES = ["explicit", "inferred", "observed"];
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value) {
  return typeof value === "string" && value.length > 0;
}
function strings(value) {
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? [...value] : null;
}
function symbolOf(value) {
  if (!isRecord2(value) || !text(value.id) || !text(value.kind) || !text(value.label)) return null;
  return {
    id: value.id,
    kind: value.kind,
    label: value.label,
    ...typeof value.file === "string" ? { file: value.file } : {}
  };
}
function callerOf(value) {
  const base = symbolOf(value);
  const confidence = isRecord2(value) ? value.confidence : void 0;
  if (base === null || typeof confidence !== "string" || !CONFIDENCES.includes(confidence))
    return null;
  return { ...base, confidence };
}
function dependencyOf(value) {
  const base = callerOf(value);
  const relation = isRecord2(value) ? value.relation : void 0;
  return base !== null && text(relation) ? { ...base, relation } : null;
}
function listOf(value, one) {
  if (!Array.isArray(value)) return null;
  const items = value.map(one);
  return items.every((item) => item !== null) ? items : null;
}
function provenanceOf(value) {
  if (!isRecord2(value)) return null;
  const { repository, revision, generatedAt, dirty, stale } = value;
  if (!text(repository) || !text(revision) || !text(generatedAt)) return null;
  if (typeof dirty !== "boolean" || typeof stale !== "boolean") return null;
  return { repository, revision, generatedAt, dirty, stale };
}
function cut(rows) {
  return {
    rows: rows.slice(0, MAX_ROWS_PER_LIST),
    dropped: Math.max(0, rows.length - MAX_ROWS_PER_LIST)
  };
}
function parseImpactSnapshot(input) {
  let raw;
  try {
    raw = JSON.parse(input);
  } catch {
    return { ok: false, error: "the impact snapshot is not valid JSON" };
  }
  if (!isRecord2(raw) || !isRecord2(raw.invocationCallers)) {
    return { ok: false, error: "the impact snapshot is missing its required sections" };
  }
  const provenance = provenanceOf(raw.provenance);
  const changedFiles = strings(raw.changedFiles);
  const matched = listOf(raw.matchedSymbols, symbolOf);
  const direct = listOf(raw.invocationCallers.direct, callerOf);
  const transitive = listOf(raw.invocationCallers.transitive, callerOf);
  const data = listOf(raw.dataDependencies, dependencyOf);
  const tests = listOf(raw.relatedTests, symbolOf);
  const risks = strings(raw.unverifiedRisks);
  if (!provenance || !changedFiles || !matched || !direct || !transitive || !data || !tests || !risks) {
    return { ok: false, error: "the impact snapshot does not match the kit schema" };
  }
  const [m, d, t, dep, tst] = [cut(matched), cut(direct), cut(transitive), cut(data), cut(tests)];
  const dropped = m.dropped + d.dropped + t.dropped + dep.dropped + tst.dropped;
  return {
    ok: true,
    value: {
      provenance,
      changedFiles: changedFiles.slice(0, MAX_ROWS_PER_LIST),
      matchedSymbols: m.rows,
      invocationCallers: { direct: d.rows, transitive: t.rows },
      dataDependencies: dep.rows,
      relatedTests: tst.rows,
      unverifiedRisks: risks.slice(0, MAX_ROWS_PER_LIST),
      omitted: dropped + Math.max(0, changedFiles.length - MAX_ROWS_PER_LIST)
    }
  };
}
function newestSnapshot(runs) {
  let best = null;
  for (const run of runs) {
    if (best === null || run.snapshot.provenance.generatedAt > best.snapshot.provenance.generatedAt) {
      best = run;
    }
  }
  return best;
}
function editedAfterSnapshot(snapshot, mtimesMs) {
  const builtAt = Date.parse(snapshot.provenance.generatedAt);
  if (Number.isNaN(builtAt)) return [];
  return snapshot.changedFiles.filter((file) => (mtimesMs[file] ?? 0) > builtAt);
}
function baseCommit(revision) {
  return revision.replace(/\+dirty\..*$/, "");
}
function snapshotFreshness(snapshot, checkout) {
  const { revision, stale } = snapshot.provenance;
  if (stale)
    return {
      state: "stale",
      reason: "the provider reported this graph as stale for the expected revision"
    };
  if (checkout.commit === null)
    return { state: "unknown", reason: "the checkout revision could not be read" };
  const built = baseCommit(revision);
  if (!checkout.commit.startsWith(built) && !built.startsWith(checkout.commit)) {
    return {
      state: "changed",
      reason: `built from ${built}; HEAD is now ${checkout.commit.slice(0, built.length)}`
    };
  }
  if (checkout.editedSince.length > 0) {
    const shown = checkout.editedSince.slice(0, 3).join(", ");
    return { state: "changed", reason: `edited after the snapshot: ${shown}` };
  }
  return { state: "current", reason: `built from ${revision}` };
}
function profileEnablesRfe(profileText) {
  let inSection = false;
  for (const raw of profileText.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").replace(/\s+$/, "");
    if (line.length === 0) continue;
    if (!/^\s/.test(line)) {
      inSection = line === "codeIntelligence:";
      continue;
    }
    if (inSection && /^\s+provider:\s*rails-flow-explorer$/.test(line)) return true;
  }
  return false;
}
var RFE_TOOLS = [
  "rfe_list_repositories",
  "rfe_search_feature",
  "rfe_get_feature_graph",
  "rfe_get_symbol",
  "rfe_get_source",
  "rfe_find_path",
  "rfe_impact_analysis",
  "rfe_explain_edge",
  "rfe_get_changed_impact",
  "rfe_refresh_graph"
];
var KIT_CODE_TOOLS = [
  "kit_code_search",
  "kit_code_graph",
  "kit_code_symbol",
  "kit_code_source",
  "kit_code_path",
  "kit_code_impact",
  "kit_code_changed_impact",
  "kit_code_explain",
  "kit_code_context"
];
function isRfeToolCall(tool) {
  if (!tool.startsWith("mcp__")) return false;
  const name = tool.slice(tool.lastIndexOf("__") + 2);
  return RFE_TOOLS.includes(name) || KIT_CODE_TOOLS.includes(name);
}
function parseRfeMode(input) {
  const word = (input ?? "").trim().toLowerCase();
  if (word === "") return "auto";
  return word === "auto" || word === "manual" || word === "off" ? word : null;
}

// packages/core/src/kit-state-root.ts
function kitStateRootArgv() {
  return ["kit", "state-root", "--json"];
}
function isText(value) {
  return typeof value === "string" && value.length > 0;
}
function isAbsolutePath(value) {
  return /^(\/|[A-Za-z]:[\\/])/.test(value);
}
function isSource(value) {
  return value === "env" || value === "global-config" || value === "default";
}
function parseKitStateRoot(exitCode, stdout) {
  if (exitCode !== 0) return { ok: false, error: `kit state-root exited ${exitCode}` };
  let raw;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return { ok: false, error: "kit state-root did not print JSON" };
  }
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, error: "kit state-root answer is not an object" };
  }
  const { projectRoot, stateRoot, projectId, source } = raw;
  if (!isText(projectRoot) || !isText(stateRoot) || !isText(projectId)) {
    return { ok: false, error: "kit state-root answer lacks projectRoot, stateRoot or projectId" };
  }
  if (!isAbsolutePath(projectRoot) || !isAbsolutePath(stateRoot)) {
    return { ok: false, error: "kit state-root reported a relative path" };
  }
  if (!isSource(source)) return { ok: false, error: "kit state-root reported an unknown source" };
  return { ok: true, value: { projectRoot, stateRoot, projectId, source } };
}
function runsDirFor(answer) {
  const root = answer.projectRoot.replace(/\/+$/, "");
  const state = answer.stateRoot.replace(/\/+$/, "");
  if (state === root) return "runs";
  if (state.startsWith(`${root}/`)) return `${state.slice(root.length + 1)}/runs`;
  return `${state}/runs`;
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
function empty(kit, text2, hint) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, /* @__PURE__ */ h(Text, { dimColor: true, italic: true }, text2), hint === void 0 ? null : /* @__PURE__ */ h(Text, { color: "suggestion" }, "→ ", hint));
}

// mods/rfe-explorer/src/live.tsx
import { atom, update } from "claude-code";
var IDLE_LIVE = { query: null, outcome: null };
var liveView = atom({ plugin: "rfe-explorer", key: "live" }, IDLE_LIVE, {
  shape: "rfe-live-1"
});
var VERSION_TIMEOUT_MS = 1e4;
var LIVE_TIMEOUT_MS = 6e4;
var MAX_QUERY_CHARS = 200;
function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "es"}`;
}
function summarise(query, outcome) {
  if (outcome.status !== "ok") return `RFE search ${outcome.status}: ${outcome.message}`;
  const { search } = outcome;
  const state = search.stale ? ", marked stale by the kit" : search.dirty ? ", uncommitted changes" : "";
  return `RFE search "${query}": ${plural(search.matches.length, "match")} at ${search.revision}${state}.`;
}
async function askKit($, query) {
  try {
    const version = await $.process.run(kitVersionArgv(), { timeoutMs: VERSION_TIMEOUT_MS });
    const check = checkKitVersion(version.exitCode, version.stdout ?? "");
    if (check.status !== "ok") return { status: check.status, message: check.message };
    const res = await $.process.run(kitCodeSearchArgv(query, "."), { timeoutMs: LIVE_TIMEOUT_MS });
    return parseKitCodeSearch(query, res.exitCode, res.stdout ?? "", res.stderr ?? "");
  } catch (cause) {
    return { status: "failed", message: cause instanceof Error ? cause.message : String(cause) };
  }
}
async function runLiveSearch($, rawQuery) {
  const query = rawQuery.trim();
  if (query === "") return "Usage: /rfe search <query>";
  if (query.length > MAX_QUERY_CHARS)
    return `The query is longer than ${MAX_QUERY_CHARS} characters.`;
  const outcome = await askKit($, query);
  await update($, liveView, () => ({ query, outcome }));
  return summarise(query, outcome);
}
function noticeFor(search) {
  if (search.stale) return "The kit marked this answer stale.";
  return search.dirty ? "The checkout has uncommitted changes." : "The checkout is clean.";
}
function renderLive(kit, live) {
  const { Box, Text } = kit;
  const outcome = live.outcome;
  if (outcome === null) {
    return empty(kit, "No live search run yet.", "/rfe search <query>");
  }
  if (outcome.status !== "ok") {
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: "RFE live search", meta: live.query ?? "" }), empty(kit, `${outcome.status}: ${outcome.message}`, "/rfe returns to the impact snapshot"));
  }
  const { search } = outcome;
  const shown = search.matches.slice(0, MAX_ROWS_PER_LIST);
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: "RFE live search", meta: `${search.query} · ${search.revision}` }), /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, noticeFor(search)), search.matches.length === 0 ? /* @__PURE__ */ h(Text, { dimColor: true }, "No matches.") : null, shown.map((m) => /* @__PURE__ */ h(Text, { wrap: "truncate-end" }, `${m.label}  ${m.file ?? m.kind}${m.matchedBy ? `  [${m.matchedBy}]` : ""}`)), search.matches.length > shown.length ? /* @__PURE__ */ h(Text, { dimColor: true }, "+", search.matches.length - shown.length, " more match(es) not shown") : null, search.notes.map((note) => /* @__PURE__ */ h(Text, { dimColor: true, wrap: "wrap" }, note)));
}

// mods/rfe-explorer/src/register.tsx
var PANE = "rfe-explorer";
var GIT_TIMEOUT_MS = 1e4;
var MAX_RUNS_READ = 20;
var RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
var STATE_ROOT_TIMEOUT_MS = 1e4;
var IDLE = {
  status: "idle",
  runId: null,
  impact: null,
  freshness: null,
  reason: null,
  loadedAt: null
};
var view = atom2({ plugin: "rfe-explorer", key: "view" }, IDLE, { shape: "rfe-view-1" });
async function currentMode($) {
  return parseRfeMode(String(await $.store.get("mode") ?? "")) ?? "auto";
}
var ENABLE_SNIPPET = ["codeIntelligence:", "  provider: rails-flow-explorer"];
var inFlight = null;
var openedFor = "";
var openedByTool = false;
async function readText($, path) {
  try {
    return await $.fs.read(path);
  } catch {
    return null;
  }
}
async function runsRoot($) {
  try {
    const res = await $.process.run(kitStateRootArgv(), { timeoutMs: STATE_ROOT_TIMEOUT_MS });
    const answer = parseKitStateRoot(res.exitCode, res.stdout ?? "");
    if (answer.ok) return { dir: runsDirFor(answer.value), notice: null };
  } catch {
  }
  return {
    dir: RFE_RUNS_DIR,
    notice: "kit state-root unavailable; reading the repository-local .ai-kit/runs"
  };
}
async function runNames($, dir) {
  try {
    const entries = await $.fs.list(dir);
    return entries.filter((entry) => entry.kind === "dir" && RUN_ID.test(entry.name)).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_RUNS_READ).map((entry) => entry.name);
  } catch {
    return [];
  }
}
async function loadRuns($, dir) {
  const runs = [];
  const refused = [];
  for (const runId of await runNames($, dir)) {
    const body = await readText($, `${dir}/${runId}/${RFE_SNAPSHOT_FILE}`);
    if (body === null) continue;
    const parsed = parseImpactSnapshot(body);
    if (parsed.ok) runs.push({ runId, snapshot: parsed.value });
    else refused.push(`${runId}: ${parsed.error}`);
  }
  return { runs, refused };
}
async function headCommit($) {
  const res = await $.process.run(["git", "rev-parse", "HEAD"], { timeoutMs: GIT_TIMEOUT_MS });
  const out = (res.stdout ?? "").trim();
  return res.exitCode === 0 && /^[0-9a-f]{7,64}$/.test(out) ? out : null;
}
async function modifiedTimes($, files) {
  const times = {};
  for (const file of files) {
    try {
      times[file] = (await $.fs.stat(file)).mtimeMs;
    } catch {
    }
  }
  return times;
}
async function buildView($) {
  const loadedAt = new Date(await $.clock.now()).toISOString();
  const profile = await readText($, ".ai-kit/project.yml");
  if (profile === null || !profileEnablesRfe(profile))
    return { ...IDLE, status: "disabled", loadedAt };
  const root = await runsRoot($);
  const { runs, refused } = await loadRuns($, root.dir);
  const newest = newestSnapshot(runs);
  if (newest === null) {
    if (refused.length > 0)
      return { ...IDLE, status: "unavailable", reason: refused.join("; "), loadedAt };
    return { ...IDLE, status: "empty", reason: root.notice, loadedAt };
  }
  const times = await modifiedTimes($, newest.snapshot.changedFiles);
  const freshness = snapshotFreshness(newest.snapshot, {
    commit: await headCommit($),
    editedSince: editedAfterSnapshot(newest.snapshot, times)
  });
  const shown = root.notice === null ? freshness : { ...freshness, reason: `${freshness.reason}; ${root.notice}` };
  return {
    status: "ready",
    runId: newest.runId,
    impact: newest.snapshot,
    freshness: shown,
    reason: null,
    loadedAt
  };
}
async function refresh($) {
  if (inFlight !== null) return inFlight;
  inFlight = (async () => {
    try {
      const next = await buildView($);
      await update2($, view, () => next);
      return next;
    } catch (cause) {
      const failed2 = {
        ...IDLE,
        status: "unavailable",
        reason: cause instanceof Error ? cause.message : String(cause)
      };
      await update2($, view, () => failed2);
      return failed2;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
async function openPane($) {
  const opened = await $.ui.open({ id: PANE, title: "RFE impact" });
  if (!opened.isPlaced) $.ui.toast("RFE impact is ready: run /rfe to open it.");
}
function summaryLine(state) {
  if (state.status === "disabled") {
    return `RFE is not enabled for this project. Add to .ai-kit/project.yml:
${ENABLE_SNIPPET.join("\n")}`;
  }
  if (state.status === "empty") return "No impact snapshot yet: run `kit feature <ID> verify`.";
  if (state.impact === null || state.freshness === null) {
    return `RFE impact unavailable: ${state.reason ?? "unknown reason"}`;
  }
  const i = state.impact;
  const callers = i.invocationCallers.direct.length + i.invocationCallers.transitive.length;
  return `${state.runId}: ${i.matchedSymbols.length} symbol(s), ${callers} caller(s), ${i.relatedTests.length} test(s); ${state.freshness.state} (${state.freshness.reason})`;
}
function freshnessChip(kit, state) {
  const word = state.freshness?.state ?? "unknown";
  const verdict = word === "current" ? "PASS" : word === "unknown" ? "UNKNOWN" : "STALE";
  return chip(kit, word, verdictLook(verdict));
}
function section(kit, title, rows) {
  const { Box, Text } = kit;
  if (rows.length === 0) return null;
  return /* @__PURE__ */ h(Box, { flexDirection: "column", marginTop: 1 }, /* @__PURE__ */ h(Text, { weight: "bold" }, title, " (", rows.length, ")"), rows.map((row) => /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, row)));
}
function symbolRow(s) {
  return `${s.label}  ${s.file ?? s.kind}`;
}
function renderImpact(kit, state, impact) {
  const { Box, Text } = kit;
  const { direct, transitive } = impact.invocationCallers;
  const callerRow = (c) => `${c.label}  [${c.confidence}]`;
  const dataRow = (d) => `${d.label}  ${d.relation} [${d.confidence}]`;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
    title: "RFE impact",
    meta: `${state.runId ?? ""} · ${impact.provenance.revision}`,
    badge: freshnessChip(kit, state)
  }), /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, state.freshness?.reason ?? ""), section(kit, "Changed files", impact.changedFiles), section(kit, "Affected symbols", impact.matchedSymbols.map(symbolRow)), section(kit, "Direct callers", direct.map(callerRow)), section(kit, "Transitive callers", transitive.map(callerRow)), section(kit, "Data dependencies", impact.dataDependencies.map(dataRow)), section(kit, "Related tests", impact.relatedTests.map(symbolRow)), section(kit, "Unverified risks", impact.unverifiedRisks), impact.omitted > 0 ? /* @__PURE__ */ h(Text, { dimColor: true }, "+", impact.omitted, " more row(s) not shown") : null, /* @__PURE__ */ h(Box, { marginTop: 1 }, /* @__PURE__ */ h(Text, { dimColor: true, wrap: "wrap" }, "Static analysis: [inferred] links are not runtime facts. Read the source before relying on one.")));
}
var IDLE_TEXT = ["Looking for an impact snapshot.", "/rfe"];
var EMPTY_TEXT = {
  disabled: ["RFE is not enabled for this project.", "add to .ai-kit/project.yml:"],
  empty: ["No impact snapshot has been saved yet.", "kit feature <ID> verify"]
};
function snippet(kit) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "column", paddingLeft: 2 }, ENABLE_SNIPPET.map((line) => /* @__PURE__ */ h(Text, { color: "suggestion" }, line)));
}
function renderEmpty(kit, state) {
  const { Box } = kit;
  const [text2, hint] = state.status === "unavailable" ? [`No readable snapshot: ${state.reason ?? "unknown reason"}`, "/rfe to retry"] : EMPTY_TEXT[state.status] ?? IDLE_TEXT;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: "RFE impact", badge: chip(kit, state.status, verdictLook("UNKNOWN")) }), empty(kit, text2, hint), state.status === "disabled" ? snippet(kit) : null, state.status === "unavailable" ? mark(kit, "a snapshot is never shown unparsed", verdictLook("WARN")) : null);
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "rfe",
      description: "Refresh and open the Rails Flow Explorer impact pane"
    });
    await refresh($);
    return next(e);
  });
  on("turn.start", async ($, e, next) => {
    const mode = await currentMode($);
    if (mode === "off") return next(e);
    void refresh($).then(async (state) => {
      const key = `${state.runId}@${state.impact?.provenance.generatedAt}`;
      if (mode !== "auto" || state.status !== "ready" || key === openedFor) return;
      openedFor = key;
      await openPane($);
    }).catch(() => void 0);
    return next(e);
  });
  on("tool.call", async ($, e, next) => {
    const result = await next(e);
    if (isRfeToolCall(e.tool) && !openedByTool && await currentMode($) === "auto") {
      openedByTool = true;
      await refresh($);
      await openPane($);
    }
    return result;
  });
  on("command.run", { command: "rfe" }, async ($, e) => {
    const args = e.args.trim();
    if (/^search(\s|$)/.test(args)) {
      const text2 = await runLiveSearch($, args.slice("search".length));
      await $.ui.open({ id: PANE, title: "RFE impact" });
      return { text: text2 };
    }
    if (args !== "") {
      const mode = parseRfeMode(args);
      if (mode === null) return { text: "Usage: /rfe [auto|manual|off|search <query>]" };
      await $.store.set("mode", mode);
      return { text: `RFE pane mode: ${mode}` };
    }
    await update2($, liveView, () => IDLE_LIVE);
    const state = await refresh($);
    await $.ui.open({ id: PANE, title: "RFE impact" });
    return { text: summaryLine(state) };
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const live = await read($, liveView);
    if (live.outcome !== null) return renderLive(kit, live);
    const state = await read($, view);
    return state.status === "ready" && state.impact !== null ? renderImpact(kit, state, state.impact) : renderEmpty(kit, state);
  });
}
export {
  register
};

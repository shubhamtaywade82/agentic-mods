// mods/rfe-explorer/src/register.tsx
import { atom as atom3, read as read2, update as update3 } from "claude-code";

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
function redact(text2) {
  let out = text2;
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
    const record2 = records[i] ?? "";
    if (record2.length < 4) continue;
    const index = record2.charAt(0);
    const worktree = record2.charAt(1);
    const path = record2.slice(3);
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

// packages/core/src/hash.ts
var encoder = new TextEncoder();

// packages/core/src/kit-bridge.ts
function parseKitVersion(output) {
  const match = /(\d+\.\d+\.\d+)/.exec(output);
  return match?.[1] ?? null;
}

// packages/core/src/rfe-snapshot.ts
var RFE_RUNS_DIR = ".ai-kit/runs";
var RFE_SNAPSHOT_FILE = "code-intelligence/impact-analysis.json";
var MAX_ROWS_PER_LIST = 50;
var CONFIDENCES = ["explicit", "inferred", "observed"];
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value) {
  return typeof value === "string" && value.length > 0;
}
function strings(value) {
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? [...value] : null;
}
function symbolOf(value) {
  if (!isRecord(value) || !text(value.id) || !text(value.kind) || !text(value.label)) return null;
  return {
    id: value.id,
    kind: value.kind,
    label: value.label,
    ...typeof value.file === "string" ? { file: value.file } : {}
  };
}
function callerOf(value) {
  const base = symbolOf(value);
  const confidence = isRecord(value) ? value.confidence : void 0;
  if (base === null || typeof confidence !== "string" || !CONFIDENCES.includes(confidence))
    return null;
  return { ...base, confidence };
}
function dependencyOf(value) {
  const base = callerOf(value);
  const relation = isRecord(value) ? value.relation : void 0;
  return base !== null && text(relation) ? { ...base, relation } : null;
}
function listOf(value, one) {
  if (!Array.isArray(value)) return null;
  const items = value.map(one);
  return items.every((item) => item !== null) ? items : null;
}
function provenanceOf(value) {
  if (!isRecord(value)) return null;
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
  return impactOf(raw);
}
function impactOf(raw) {
  if (!isRecord(raw) || !isRecord(raw.invocationCallers)) {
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
    const shown2 = checkout.editedSince.slice(0, 3).join(", ");
    return { state: "changed", reason: `edited after the snapshot: ${shown2}` };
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
function checkKitVersion(exitCode, stdout, minVersion = KIT_CODE_MIN_VERSION, feature = "kit code") {
  const version = exitCode === 0 ? parseKitVersion(stdout) : null;
  if (version === null) {
    return {
      status: "unavailable",
      message: "the Agentic SDLC Kit is not installed or not on PATH. Install it with: npm install -g @agentic-sdlc-kit/cli"
    };
  }
  if (compareVersions(version, minVersion) < 0) {
    return {
      status: "unsupported",
      message: `the installed Agentic SDLC Kit is ${version}; ${minVersion} or later is needed for ${feature}. Update with: npm install -g @agentic-sdlc-kit/cli`
    };
  }
  return { status: "ok", version };
}
var KIT_WITHOUT_CODE = /kit: unknown command 'code'/;
var UNSUPPORTED_MESSAGE = "the installed Agentic SDLC Kit has no `kit code` command. Update it with: npm install -g @agentic-sdlc-kit/cli";
function kitCodeSearchArgv(query, projectDir) {
  return ["kit", "code", "search", "--args", JSON.stringify({ query }), "--project", projectDir];
}
var isRecord2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStringArray = (v) => Array.isArray(v) && v.every((item) => typeof item === "string");
function parseMatch(v) {
  if (!isRecord2(v) || typeof v.id !== "string" || typeof v.kind !== "string" || typeof v.label !== "string") {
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
  if (!isRecord2(body) || !isRecord2(body.provenance)) return { ok: false, error: "the search result has no provenance" };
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
function envelopeOutcome(env) {
  if (typeof env.status !== "string") return failed("the kit answered without a status");
  if (env.status === "ok") return { status: "ok", body: env.result };
  if (env.status === "disabled" || env.status === "unavailable" || env.status === "refused") {
    return { status: env.status, message: typeof env.reason === "string" ? env.reason : env.status };
  }
  return failed(`unknown status: ${env.status}`);
}
function jsonOf(text2) {
  try {
    return JSON.parse(text2);
  } catch {
    return void 0;
  }
}
function parseKitCodeAnswer(exitCode, stdout, stderr) {
  if (exitCode !== 0 && KIT_WITHOUT_CODE.test(stderr)) return { status: "unsupported", message: UNSUPPORTED_MESSAGE };
  const doc = jsonOf(stdout) ?? (exitCode === 0 ? void 0 : jsonOf(stdout.split("\n", 1)[0] ?? ""));
  if (doc === void 0) return failed(exitCode === 0 ? "the kit did not print JSON" : `kit code exited ${exitCode}`);
  if (!isRecord2(doc)) return failed("the kit printed a value that is not an object");
  if (doc.ok === false) return failed(typeof doc.error === "string" ? doc.error : "the tool failed");
  if (doc.ok !== true || !isRecord2(doc.result)) return failed("the kit printed an unexpected shape");
  return envelopeOutcome(doc.result);
}
function parseKitCodeSearch(query, exitCode, stdout, stderr = "") {
  const answer = parseKitCodeAnswer(exitCode, stdout, stderr);
  if (answer.status !== "ok") return answer;
  const parsed = parseSearchBody(query, answer.body);
  return parsed.ok ? { status: "ok", search: parsed.value } : failed(parsed.error);
}
var KIT_LIVE_MIN_VERSION = "1.32.0";
function kitCodeChangedImpactArgv(file, query, projectDir, isQuick = false) {
  const args = JSON.stringify({ query, files: [file], ...isQuick ? { sourceOnly: true } : {} });
  return ["kit", "code", "changed_impact", "--args", args, "--project", projectDir];
}
function parseKitCodeImpact(exitCode, stdout, stderr = "") {
  const answer = parseKitCodeAnswer(exitCode, stdout, stderr);
  if (answer.status !== "ok") return answer;
  const parsed = impactOf(answer.body);
  return parsed.ok ? { status: "ok", impact: parsed.value } : failed(parsed.error);
}
function kitCodeHealthArgv(projectDir) {
  return ["kit", "code", "health", "--project", projectDir];
}
function parseKitCodeHealth(exitCode, stdout, stderr = "") {
  const answer = parseKitCodeAnswer(exitCode, stdout, stderr);
  if (answer.status !== "ok") return answer;
  const { body } = answer;
  if (!isRecord2(body) || typeof body.ok !== "boolean") return failed("the kit printed an unexpected health shape");
  if (body.ok) return { status: "ok" };
  return { status: "unavailable", message: typeof body.details === "string" ? body.details : "the analyzer did not answer" };
}

// packages/core/src/rfe-follow.ts
var LIVE_ROWS = 12;
var MAX_FILES = 8;
var MAX_PATH = 200;
var NEW_FILE_WAIT_MS = 2e3;
var MAX_REST_MS = 15e3;
var EMPTY_FOLLOW = {
  files: [],
  asking: null,
  completing: null,
  quick: "unknown",
  lastChangeAt: 0,
  lastDoneAt: 0,
  lastTookMs: 0,
  isTurnOver: false
};
var APP_CLASS = /^(?:app\/[^/]+|lib)\/(?:concerns\/)?(.+)\.rb$/;
function camelCase(segment) {
  return segment.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
}
function followQuery(file) {
  const path = normalizePath(file);
  if (path.length > MAX_PATH || isAbsolutePath(path) || hasParentSegment(path)) return null;
  const name = APP_CLASS.exec(path)?.[1];
  return name === void 0 ? null : name.split("/").map(camelCase).join("::");
}
function followedPath(path, cwd2) {
  const clean = normalizePath(path);
  const root = `${normalizePath(cwd2).replace(/\/$/, "")}/`;
  return clean.startsWith(root) ? clean.slice(root.length) : clean;
}
function listOf2(items, row, key = row) {
  return {
    count: items.length,
    rows: items.slice(0, LIVE_ROWS).map(row),
    keys: items.map(key)
  };
}
var classKey = (key) => (followQuery(key) ?? key).replace(/_/g, "").toLowerCase();
function mergedList(list, extra) {
  const classes = list.keys.filter((key) => !key.includes("/")).map(classKey);
  const known = /* @__PURE__ */ new Set([...list.keys, ...classes]);
  const isNew = (index) => {
    const key = extra.keys[index] ?? "";
    return !known.has(key) && !known.has(classKey(key));
  };
  const keys = [...list.keys, ...extra.keys.filter((_, index) => isNew(index))];
  const rows = [...list.rows, ...extra.rows.filter((_, index) => isNew(index))];
  return { count: keys.length, rows: rows.slice(0, LIVE_ROWS), keys };
}
function countLabel(list) {
  return list.count >= MAX_ROWS_PER_LIST ? `${MAX_ROWS_PER_LIST}+` : String(list.count);
}
var place = (item) => item.file === void 0 || item.file === item.label ? item.label : `${item.label}  ${item.file}`;
var fileOf = (item) => item.file ?? item.label;
var caller = (item) => `${place(item)}  [${item.confidence}]`;
var UNREAD_NOTE = " Rails Flow Explorer can't tell what changed here";
var MAX_REASON = 300;
function unreadReason(risks) {
  const note = risks.find((risk) => risk.startsWith("Git ") && risk.includes(UNREAD_NOTE));
  if (note === void 0) return null;
  const reason = note.slice(0, note.indexOf(UNREAD_NOTE)).replace(/\p{Cf}/gu, "").replace(/[\s\p{Cc}]+/gu, " ");
  return reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason;
}
function answerFrom(impact) {
  const { revision, dirty, stale } = impact.provenance;
  const unread = unreadReason(impact.unverifiedRisks);
  return {
    revision,
    dirty,
    stale,
    ...unread === null ? {} : { unread },
    symbols: listOf2(impact.matchedSymbols, (item) => `${item.label}  ${item.kind}`),
    direct: listOf2(impact.invocationCallers.direct, caller, fileOf),
    transitive: listOf2(impact.invocationCallers.transitive, caller),
    data: listOf2(
      impact.dataDependencies,
      (item) => `${item.label}  ${item.relation}  [${item.confidence}]`
    ),
    tests: listOf2(impact.relatedTests, place, fileOf)
  };
}
function currentFile(state) {
  return state.files.at(-1) ?? null;
}
function touchFollowed(state, touch) {
  const known = state.files.find((file) => file.path === touch.path);
  const next = known ?? {
    path: touch.path,
    changed: false,
    answer: null,
    isOlder: false,
    isDue: true,
    isFullDue: false,
    problem: null
  };
  const others = state.files.filter((file) => file !== known);
  const kept = others.filter(
    (file, index) => file.path === state.asking?.path || others.length - index < MAX_FILES
  );
  return {
    ...state,
    files: [...kept, { ...next, changed: next.changed || touch.changed }],
    lastChangeAt: touch.at,
    isTurnOver: false
  };
}
function markOlder(state, at) {
  const files = state.files.map((file) => ({
    ...file,
    isOlder: file.answer !== null,
    isDue: true,
    isFullDue: false
  }));
  return { ...state, files, lastChangeAt: at };
}
function markAsking(state, path, at) {
  const isTurnOver = state.quick !== "no" && state.isTurnOver;
  return { ...state, asking: { path, since: at }, isTurnOver };
}
function settleAnswer(state, path, result) {
  const files = state.files.map((file) => {
    if (file.path !== path) return file;
    if ("problem" in result) return { ...file, problem: result.problem, isDue: false };
    const { answer, isOlder, isDue = isOlder } = result;
    return { ...file, answer, isOlder, isDue, isFullDue: answer.transitive === null, problem: null };
  });
  return { ...state, files, asking: null, lastDoneAt: result.at, lastTookMs: result.took };
}
function dueFile(state, at) {
  const file = currentFile(state);
  if (state.asking !== null || file === null || !file.isDue) return null;
  if (state.isTurnOver) return file.path;
  const rest = Math.min(MAX_REST_MS, Math.max(NEW_FILE_WAIT_MS, state.lastTookMs / 2));
  const wait = file.answer === null ? NEW_FILE_WAIT_MS : rest;
  const isRested = state.lastDoneAt === 0 || at - state.lastDoneAt >= rest;
  return isRested && at - state.lastChangeAt >= wait ? file.path : null;
}
function isFollowing(state) {
  if (state.asking !== null || state.completing !== null) return true;
  const file = currentFile(state);
  return file !== null && (file.isDue || state.isTurnOver && file.isFullDue);
}
function wrappedRows(text2, width) {
  let rows = 1;
  let used = 0;
  for (const word of text2.split(" ")) {
    const isFitting = used === 0 || used + 1 + word.length <= width;
    if (!isFitting) rows++;
    used = isFitting && used > 0 ? used + 1 + word.length : word.length;
    rows += Math.max(0, Math.ceil(used / width) - 1);
    used = used > width ? used % width || width : used;
  }
  return rows;
}
function shareRows(lengths, room) {
  const shares = lengths.map((length) => Math.min(1, length));
  let left = room - shares.reduce((sum, share) => sum + share, 0);
  while (left > 0) {
    const before = left;
    lengths.forEach((length, index) => {
      if (left === 0 || (shares[index] ?? 0) >= length) return;
      shares[index] = (shares[index] ?? 0) + 1;
      left--;
    });
    if (left === before) break;
  }
  return shares;
}

// packages/core/src/rfe-quick.ts
var QUICK_WAIT_MS = 1e3;
var LEFT_OUT = ["invocationCallers.transitive", "dataDependencies"];
var isRecord3 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var isUnknownArgument = (message) => /invalid input/.test(message) && /unrecognized/i.test(message) && message.includes("sourceOnly");
function widened(body) {
  const { notComputed, invocationCallers } = body;
  if (!Array.isArray(notComputed) || !LEFT_OUT.every((name) => notComputed.includes(name)))
    return null;
  return {
    ...body,
    invocationCallers: {
      ...isRecord3(invocationCallers) ? invocationCallers : {},
      transitive: []
    },
    dataDependencies: []
  };
}
function parseKitCodeQuickImpact(exitCode, stdout, stderr = "") {
  const answer = parseKitCodeAnswer(exitCode, stdout, stderr);
  if (answer.status === "failed" && isUnknownArgument(answer.message)) return { status: "no-quick" };
  if (answer.status !== "ok") return answer;
  const isQuick = isRecord3(answer.body) && answer.body.scope === "source";
  const parsed = impactOf(isQuick ? widened(answer.body) : answer.body);
  return parsed.ok ? { status: "ok", impact: parsed.value, isFull: !isQuick } : { status: "failed", message: parsed.error };
}
function quickAnswerFrom(impact) {
  return { ...answerFrom(impact), transitive: null, data: null };
}
function isQuickReady(state, at) {
  if (state.isTurnOver) return true;
  const hasRested = state.lastDoneAt === 0 || at - state.lastDoneAt >= state.lastTookMs / 2;
  return hasRested && at - state.lastChangeAt >= QUICK_WAIT_MS;
}
function dueQuestion(state, at) {
  if (state.quick === "no") {
    const path = dueFile(state, at);
    return path === null ? null : { path, isQuick: false };
  }
  const file = currentFile(state);
  if (file === null || state.asking !== null) return null;
  if (file.isDue) return isQuickReady(state, at) ? { path: file.path, isQuick: true } : null;
  const isFullReady = state.isTurnOver && file.isFullDue && state.completing === null;
  return isFullReady ? { path: file.path, isQuick: false } : null;
}
function markCompleting(state, path, at) {
  return { ...state, completing: { path, since: at } };
}
function completed(quick, full) {
  if (quick === null || quick.revision !== full.revision) return full;
  const isKnown = quick.symbols.count === 0 || full.symbols.keys.some((key) => quick.symbols.keys.includes(key));
  return {
    ...full,
    symbols: mergedList(full.symbols, quick.symbols),
    direct: mergedList(full.direct, quick.direct),
    tests: mergedList(full.tests, quick.tests),
    ...isKnown ? {} : { transitive: null, data: null }
  };
}
function settleFull(state, path, result) {
  const files = state.files.map((file) => {
    if (file.path !== path) return file;
    if ("problem" in result) return { ...file, problem: result.problem, isFullDue: false };
    if (result.isMoved || file.isOlder) return file;
    return {
      ...file,
      answer: completed(file.answer, result.answer),
      isFullDue: false,
      problem: null
    };
  });
  return { ...state, files, completing: null };
}

// packages/core/src/rfe-setup.ts
var INSTALL_KIT = "npm install -g @agentic-sdlc-kit/cli";
function nextSetupStep(facts) {
  if (facts.kit.status !== "ok") {
    const text2 = facts.kit.message.replace(/\.? (?:Install|Update)[^.]*with: .*$/, ".");
    return { text: text2, step: INSTALL_KIT };
  }
  if (facts.profile === null)
    return { text: "This project has no Agentic SDLC Kit profile yet.", step: "kit init ." };
  if (!profileEnablesRfe(facts.profile))
    return {
      text: "The Kit profile does not select Rails Flow Explorer yet.",
      step: "kit codeintel setup"
    };
  return null;
}
var FIXES = [
  [
    /unknown_server/,
    {
      text: "The Kit does not know the Rails Flow Explorer server yet.",
      step: "kit mcp install rails-flow-explorer"
    }
  ],
  [
    /start_failed/,
    {
      text: "The Rails Flow Explorer server did not start. It needs Node 24 or later.",
      step: "npm install -g rfe-mcp"
    }
  ],
  [
    /rails-ai-context/,
    {
      text: "Rails Flow Explorer reads the app with a Ruby gem that is not on PATH.",
      step: "gem install rails-ai-context"
    }
  ]
];
function setupFromReason(reason) {
  const known = FIXES.find(([pattern]) => pattern.test(reason));
  return known?.[1] ?? { text: reason, step: "kit codeintel doctor" };
}

// packages/core/src/rfe-tree.ts
var KIT_STATE = /^\.ai-kit\//;
var APP_SOURCE = /\.(?:rb|rake|ru|gemspec|erb|haml|slim|jbuilder|ya?ml)$|(?:^|\/)Gemfile(?:\.lock)?$/;
function changedSources(status) {
  return parseStatusZ(status).filter(
    (entry) => APP_SOURCE.test(entry.path) && !KIT_STATE.test(entry.path)
  );
}
function treeOf(head, status, times) {
  if (head === null) return null;
  const entries = changedSources(status);
  const lines = (isUntracked) => entries.filter((entry) => entry.isUntracked === isUntracked).map((entry) => `${entry.index}${entry.worktree} ${entry.path} ${times[entry.path] ?? ""}`).join("\n");
  return { head: head.trim(), tracked: lines(false), untracked: lines(true) };
}
function sameTree(a, b) {
  return a !== null && b !== null && a.head === b.head && a.tracked === b.tracked && a.untracked === b.untracked;
}
function unseenByProvider(before, after) {
  if (before === null || before.tree === null || after.tree === null) return false;
  return before.revision === after.revision && before.tree.untracked !== after.tree.untracked;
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

// packages/core/src/kit-state-root.ts
function kitStateRootArgv() {
  return ["kit", "state-root", "--json"];
}
function isText(value) {
  return typeof value === "string" && value.length > 0;
}
function isAbsolutePath2(value) {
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
  if (!isAbsolutePath2(projectRoot) || !isAbsolutePath2(stateRoot)) {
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
var STATUSES = {
  running: { tone: "claude", glyph: "●" },
  completed: { tone: "success", glyph: "✓" },
  failed: { tone: "error", glyph: "✗" },
  cancelled: { tone: "inactive", glyph: "⊘" },
  stopped: { tone: "inactive", glyph: "⊘" }
};
var NEUTRAL = { tone: "inactive", glyph: "○" };
function verdictLook(verdict) {
  return VERDICTS[verdict.toUpperCase()] ?? NEUTRAL;
}
function statusLook(status) {
  return STATUSES[status] ?? NEUTRAL;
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

// mods/rfe-explorer/src/follow.ts
import { atom, read, update } from "claude-code";
var PANE = "rfe-explorer";
var TICK_MS = 1e3;
var GIT_TIMEOUT_MS = 1e4;
var VERSION_TIMEOUT_MS = 1e4;
var HEALTH_TIMEOUT_MS = 3e4;
var IMPACT_TIMEOUT_MS = 12e4;
var MAX_STATS = 200;
var ROUTES = "config/routes.rb";
var PROFILE = ".ai-kit/project.yml";
var WRITES = /* @__PURE__ */ new Set(["Edit", "Write", "MultiEdit"]);
var READERS = /* @__PURE__ */ new Set(["Read", "Grep", "Glob", "LS", "WebFetch", "WebSearch", "TodoWrite"]);
var UNCHECKED = { state: "unchecked", problem: null };
var follow = atom({ plugin: "rfe-explorer", key: "follow" }, EMPTY_FOLLOW, {
  shape: "rfe-follow-2"
});
var setup = atom({ plugin: "rfe-explorer", key: "setup" }, UNCHECKED, {
  shape: "rfe-setup-1"
});
var now = atom({ plugin: "rfe-explorer", key: "now" }, 0);
async function putSetup($, problem) {
  const next = problem === null ? { state: "ok", problem: null } : { state: "blocked", problem };
  await update($, setup, () => next);
}
var clock = liveClock();
var cwd = "";
var isRails = null;
var isTreeSuspect = false;
var baseTree = null;
var lastSeen = null;
var isAsking = false;
var isCompleting = false;
async function exists($, path) {
  try {
    await $.fs.stat(path);
    return true;
  } catch {
    return false;
  }
}
async function isRailsApp($, isFresh = false) {
  if (isRails === null || isFresh) isRails = await exists($, ROUTES);
  return isRails;
}
async function readTree($) {
  try {
    const [head, status] = await Promise.all([
      $.process.run(["git", "rev-parse", "HEAD"], { timeoutMs: GIT_TIMEOUT_MS }),
      $.process.run(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"], {
        timeoutMs: GIT_TIMEOUT_MS
      })
    ]);
    if (head.exitCode !== 0 || status.exitCode !== 0) return null;
    const times = {};
    for (const { path } of changedSources(status.stdout).slice(0, MAX_STATS)) {
      try {
        times[path] = (await $.fs.stat(path)).mtimeMs;
      } catch {
      }
    }
    return treeOf(head.stdout, status.stdout, times);
  } catch {
    return null;
  }
}
async function compareTree($) {
  const tree = await readTree($);
  if (tree === null) return;
  const isChanged = !sameTree(baseTree, tree);
  baseTree = tree;
  if (!isChanged) return;
  const at = await $.clock.now();
  await update($, follow, (state) => markOlder(state, at));
}
async function localSetup($) {
  const version = await $.process.run(kitVersionArgv(), { timeoutMs: VERSION_TIMEOUT_MS }).catch(() => ({ exitCode: 127, stdout: "" }));
  const kit = checkKitVersion(
    version.exitCode,
    version.stdout,
    KIT_LIVE_MIN_VERSION,
    "the live pane"
  );
  const profile = await $.fs.read(PROFILE).then(String, () => null);
  return nextSetupStep({ kit, profile });
}
async function fullSetup($) {
  const local = await localSetup($);
  if (local !== null) return local;
  const res = await $.process.run(kitCodeHealthArgv("."), { timeoutMs: HEALTH_TIMEOUT_MS });
  const health = parseKitCodeHealth(res.exitCode, res.stdout, res.stderr);
  return health.status === "ok" ? null : setupFromReason(health.message);
}
async function askFull($, path, query) {
  const argv = kitCodeChangedImpactArgv(path, query, ".");
  const res = await $.process.run(argv, { timeoutMs: IMPACT_TIMEOUT_MS });
  const outcome = parseKitCodeImpact(res.exitCode, res.stdout, res.stderr);
  return outcome.status === "ok" ? { status: "ok", answer: answerFrom(outcome.impact) } : outcome;
}
async function askCurrent($, path, query) {
  if ((await read($, follow)).quick === "no") return askFull($, path, query);
  const argv = kitCodeChangedImpactArgv(path, query, ".", true);
  const res = await $.process.run(argv, { timeoutMs: IMPACT_TIMEOUT_MS });
  const outcome = parseKitCodeQuickImpact(res.exitCode, res.stdout, res.stderr);
  const isQuick = outcome.status === "ok" && !outcome.isFull;
  if (isQuick) await update($, follow, (state) => ({ ...state, quick: "yes" }));
  if (isQuick) return { status: "ok", answer: quickAnswerFrom(outcome.impact) };
  if (outcome.status !== "ok" && outcome.status !== "no-quick") return outcome;
  await update($, follow, (state) => ({ ...state, quick: "no" }));
  return outcome.status === "ok" ? { status: "ok", answer: answerFrom(outcome.impact) } : askFull($, path, query);
}
async function block($, problem) {
  await putSetup($, problem);
  await update($, follow, (state) => ({ ...state, asking: null }));
}
function ageOfAnswer(answer, trees) {
  const seen = { tree: trees.after, revision: answer.revision };
  const isUnseen = unseenByProvider(lastSeen, seen);
  lastSeen = seen;
  const isMoved = trees.before !== null && trees.after !== null && !sameTree(trees.before, trees.after);
  return { isMoved, isUnseen };
}
async function record($, path, outcome, asked) {
  if (outcome.status === "disabled" || outcome.status === "unavailable")
    return block($, setupFromReason(outcome.message));
  const at = await $.clock.now();
  const took = at - asked.since;
  if (outcome.status !== "ok") {
    const problem = { text: outcome.message, step: "kit codeintel doctor" };
    await update($, follow, (state) => settleAnswer(state, path, { problem, at, took }));
    return;
  }
  const { answer } = outcome;
  const { isMoved, isUnseen } = ageOfAnswer(answer, asked);
  if (asked.after !== null) baseTree = asked.after;
  await update(
    $,
    follow,
    (state) => settleAnswer(state, path, { answer, isOlder: isMoved || isUnseen, isDue: isMoved, at, took })
  );
}
async function ask($, path) {
  const query = followQuery(path);
  if (query === null || isAsking) return;
  isAsking = true;
  const start = await $.clock.now();
  try {
    await update($, follow, (state) => markAsking(state, path, start));
    if ((await read($, setup)).state !== "ok") {
      const problem = await fullSetup($);
      if (problem !== null) return await block($, problem);
      await putSetup($, null);
    }
    const since = await $.clock.now();
    const before = await readTree($);
    const outcome = await askCurrent($, path, query);
    await record($, path, outcome, { before, after: await readTree($), since });
  } catch (cause) {
    const at = await $.clock.now();
    const problem = { text: errorMessage(cause), step: "kit codeintel doctor" };
    await update($, follow, (state) => settleAnswer(state, path, { problem, at, took: at - start }));
  } finally {
    isAsking = false;
    startClock($);
  }
}
async function complete($, path) {
  const query = followQuery(path);
  if (query === null || isCompleting) return;
  isCompleting = true;
  try {
    const since = await $.clock.now();
    await update($, follow, (state) => markCompleting(state, path, since));
    const before = await readTree($);
    const outcome = await askFull($, path, query);
    if (outcome.status !== "ok") {
      const problem = setupFromReason(outcome.message);
      await update($, follow, (state) => settleFull(state, path, { problem }));
      return;
    }
    const { answer } = outcome;
    const { isMoved, isUnseen } = ageOfAnswer(answer, { before, after: await readTree($) });
    await update(
      $,
      follow,
      (state) => settleFull(state, path, { answer, isMoved: isMoved || isUnseen })
    );
  } catch (cause) {
    const problem = { text: errorMessage(cause), step: "kit codeintel doctor" };
    await update($, follow, (state) => settleFull(state, path, { problem }));
  } finally {
    isCompleting = false;
    startClock($);
  }
}
function put($, question, hasQuick) {
  if (!question.isQuick && hasQuick) void complete($, question.path).catch(() => void 0);
  else void ask($, question.path).catch(() => void 0);
}
async function isPaneShown($) {
  return (await $.ui.panes()).some((pane) => pane.id === PANE && pane.isPlaced && pane.isShown);
}
async function tick($) {
  if (!await isPaneShown($) || (await read($, setup)).state === "blocked") return false;
  if (isTreeSuspect) {
    isTreeSuspect = false;
    await compareTree($);
  }
  const state = await read($, follow);
  if (!isFollowing(state)) return false;
  const at = await $.clock.now();
  await update($, now, () => at);
  const question = dueQuestion(state, at);
  if (question !== null) put($, question, state.quick !== "no");
  return true;
}
function startClock($) {
  clock.start(
    (fn) => $.clock.every(TICK_MS, fn),
    () => tick($)
  );
}
async function startFollowing($, folder) {
  cwd = folder;
  const state = await read($, follow);
  if (state.files.length === 0) return;
  await update($, follow, (all) => ({
    ...all,
    quick: "unknown",
    asking: isAsking ? all.asking : null,
    completing: isCompleting ? all.completing : null
  }));
  isTreeSuspect = true;
  startClock($);
}
async function recheckSetup($) {
  if ((await read($, setup)).state === "blocked") await update($, setup, () => UNCHECKED);
  startClock($);
}
async function lookForQuick($) {
  await update($, follow, (state) => ({ ...state, quick: "unknown" }));
}
function suspectTree($) {
  isTreeSuspect = true;
  startClock($);
}
async function settleTurn($) {
  if ((await read($, follow)).files.length === 0) return;
  await update($, follow, (state) => ({ ...state, isTurnOver: true }));
  startClock($);
}
function touchedFile(tool, call) {
  const changed = WRITES.has(tool);
  const file = call.file_path;
  if (!changed && tool !== "Read" || typeof file !== "string") return null;
  const path = followedPath(file, cwd);
  return followQuery(path) === null ? null : { path, changed };
}
async function noteToolCall($, tool, call) {
  if (!await isRailsApp($)) return false;
  const touch = touchedFile(tool, call);
  if (touch !== null) {
    const at = await $.clock.now();
    await update($, follow, (state) => {
      const next = touchFollowed(state, { ...touch, at });
      return touch.changed ? markOlder(next, at) : next;
    });
  }
  if (READERS.has(tool)) {
    if (touch !== null) startClock($);
    return touch !== null;
  }
  isTreeSuspect = true;
  await recheckSetup($);
  return touch !== null;
}

// mods/rfe-explorer/src/follow-view.tsx
var DEFAULT_BODY_ROWS = 30;
var FIXED_ROWS = 9;
var LIST_FRAME_ROWS = 3;
var DEFAULT_BODY_COLUMNS = 80;
var TITLE = "RFE live";
var NOT_KNOWN = { count: 0, rows: [], keys: [] };
var SLOWER = "Faster answers need Kit 2.18.0+ and rfe-mcp 0.8.0+.";
var isUndated = (answer) => answer.revision.startsWith("working-tree");
function ageOf(file) {
  const { answer } = file;
  if (answer === null) return { word: "waiting", verdict: "UNKNOWN", text: "" };
  if (answer.stale)
    return { word: "stale", verdict: "STALE", text: `the provider calls ${answer.revision} stale` };
  if (file.isOlder)
    return { word: "older", verdict: "STALE", text: "from before the last change to the app" };
  if (answer.unread !== void 0)
    return { word: "unknown", verdict: "UNKNOWN", text: answer.unread };
  if (isUndated(answer))
    return { word: "unknown", verdict: "UNKNOWN", text: "no git here, so its age is not known" };
  return { word: "current", verdict: "PASS", text: `matches the app at ${answer.revision}` };
}
function badge(kit, input, file) {
  const { asking } = input.follow;
  if (asking !== null && asking.path === file.path) {
    const seconds = Math.max(0, Math.round((input.at - asking.since) / 1e3));
    return chip(kit, `checking ${seconds}s`, statusLook("running"));
  }
  if (file.answer === null && file.isDue) return chip(kit, "next", verdictLook("UNKNOWN"));
  if (file.answer === null) return chip(kit, "no answer", verdictLook("WARN"));
  const age = ageOf(file);
  return chip(kit, age.word, verdictLook(age.verdict));
}
var counted = (list, one) => `${countLabel(list)} ${one}${list.count === 1 ? "" : "s"}`;
function countsLine(answer) {
  return [
    counted(answer.direct, "caller"),
    ...answer.transitive === null ? [] : [counted(answer.transitive, "indirect caller")],
    ...answer.data === null ? [] : [counted(answer.data, "data link")],
    counted(answer.tests, "test")
  ].join(" · ");
}
function section(kit, title, list, max) {
  const { Box, Text } = kit;
  const shown2 = list.rows.slice(0, max);
  const hidden = list.count - shown2.length;
  const more = countLabel(list).endsWith("+") ? `at least ${hidden}` : `${hidden}`;
  return /* @__PURE__ */ h(Box, { key: title, flexDirection: "column", marginTop: 1 }, /* @__PURE__ */ h(Text, { weight: "bold" }, title, " (", countLabel(list), ")"), shown2.map((row) => /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, row)), hidden > 0 ? /* @__PURE__ */ h(Text, { dimColor: true }, `  … ${more} more`) : null);
}
function restOf(input, file) {
  if (file.answer === null || file.answer.transitive !== null) return null;
  const { completing } = input.follow;
  if (completing !== null && completing.path === file.path) {
    const seconds = Math.max(0, Math.round((input.at - completing.since) / 1e3));
    return `Indirect callers and data links: checking ${seconds}s`;
  }
  return file.isFullDue || file.isDue ? "Indirect callers and data links: checked when the turn ends" : "Indirect callers and data links: not known for this file";
}
function details(kit, answer, rows) {
  const { Box, Text } = kit;
  const lists = [
    ["Symbols", answer.symbols],
    ["Direct callers", answer.direct],
    ["Indirect callers", answer.transitive ?? NOT_KNOWN],
    ["Data dependencies", answer.data ?? NOT_KNOWN],
    ["Related tests", answer.tests]
  ];
  const filled = lists.filter(([, list]) => list.count > 0);
  if (filled.length === 0)
    return /* @__PURE__ */ h(Text, { dimColor: true }, "Rails Flow Explorer found nothing for this file.");
  const shares = shareRows(
    filled.map(([, list]) => list.rows.length),
    rows - filled.length * LIST_FRAME_ROWS
  );
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, filled.map(([title, list], index) => section(kit, title, list, shares[index] ?? 0)), answer.direct.count === 0 ? /* @__PURE__ */ h(Text, { dimColor: true }, "No direct callers found, which is not proof that there are none.") : null);
}
function problemLines(kit, text2, step) {
  const { Box, Text } = kit;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, mark(kit, text2, verdictLook("WARN")), step === null ? null : /* @__PURE__ */ h(Text, { color: "suggestion" }, "→ ", step));
}
function otherRow(kit, file) {
  const { Box, Text } = kit;
  const age = ageOf(file);
  const counts = file.answer === null ? "not asked yet" : countsLine(file.answer);
  return /* @__PURE__ */ h(Box, { key: file.path, flexDirection: "row", justifyContent: "space-between" }, /* @__PURE__ */ h(Text, { wrap: "truncate-end" }, `${file.changed ? "✎" : "·"} ${file.path}  ${counts}`), /* @__PURE__ */ h(Text, { dimColor: true }, file.answer === null || age.word === "current" ? "" : age.word));
}
function blocked(kit, setup2) {
  const { Box, Text } = kit;
  const problem = setup2.problem ?? { text: "The Kit cannot be asked yet.", step: null };
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: TITLE, badge: chip(kit, "one step left", verdictLook("WARN")) }), problemLines(kit, problem.text, problem.step), /* @__PURE__ */ h(Text, { dimColor: true }, "The pane goes on by itself once that is done."));
}
function renderFollow(kit, input) {
  const { Box, Text } = kit;
  if (input.setup.state === "blocked") return blocked(kit, input.setup);
  const file = currentFile(input.follow);
  if (file === null) {
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: TITLE }), empty(kit, "Follows the Ruby classes under app/ and lib/ that Claude reads and edits."));
  }
  const others = input.follow.files.slice(0, -1).reverse();
  const drawn = file.answer !== null ? file : others.find((other) => other.answer !== null) ?? null;
  const age = ageOf(file);
  const hasReason = file.answer !== null && age.text === file.answer.unread;
  const ageLine = `${verdictLook(age.verdict).glyph} ${age.word}: ${age.text}`;
  const extra = hasReason ? wrappedRows(ageLine, input.columns ?? DEFAULT_BODY_COLUMNS) - 1 : 0;
  const rest = drawn === null ? null : restOf(input, drawn);
  const isSlower = input.follow.quick === "no";
  const taken = FIXED_ROWS + others.length + extra + (rest === null ? 0 : 2) + (isSlower ? 1 : 0);
  const rows = (input.rows ?? DEFAULT_BODY_ROWS) - taken;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: TITLE, badge: badge(kit, input, file) }), /* @__PURE__ */ h(Text, { wrap: "truncate-end" }, /* @__PURE__ */ h(Text, { weight: "bold" }, file.path), /* @__PURE__ */ h(Text, { dimColor: true }, file.changed ? "  edited" : "  read")), file.answer === null ? null : /* @__PURE__ */ h(Text, { color: verdictLook(age.verdict).tone, wrap: hasReason ? "wrap" : "truncate-end" }, ageLine), file.problem === null ? null : problemLines(kit, file.problem.text, file.problem.step), drawn === null || drawn === file ? null : /* @__PURE__ */ h(Box, { marginTop: 1 }, /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, `Last answer, for ${drawn.path}:`)), drawn?.answer == null ? null : details(kit, drawn.answer, rows), rest === null ? null : /* @__PURE__ */ h(Box, { marginTop: 1 }, /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, rest)), others.length === 0 ? null : /* @__PURE__ */ h(Box, { flexDirection: "column", marginTop: 1 }, /* @__PURE__ */ h(Text, { weight: "bold" }, "Earlier in this session"), others.map((other) => otherRow(kit, other))), /* @__PURE__ */ h(Box, { flexDirection: "column", marginTop: 1 }, /* @__PURE__ */ h(Text, { dimColor: true, wrap: "wrap" }, "Static analysis: [inferred] links are not runtime facts."), isSlower ? /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, SLOWER) : null));
}
function followLine(state) {
  const file = currentFile(state);
  if (file === null)
    return "RFE live: waiting for Claude to read or edit a class under app/ or lib/.";
  if (file.answer === null)
    return file.problem === null ? `RFE live: ${file.path}, no answer yet.` : `RFE live: ${file.path}, ${file.problem.text}`;
  return `RFE live: ${file.path}, ${countsLine(file.answer)}; ${ageOf(file).word}.`;
}

// mods/rfe-explorer/src/live.tsx
import { atom as atom2, update as update2 } from "claude-code";
var IDLE_LIVE = { query: null, outcome: null };
var liveView = atom2({ plugin: "rfe-explorer", key: "live" }, IDLE_LIVE, {
  shape: "rfe-live-1"
});
var VERSION_TIMEOUT_MS2 = 1e4;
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
    const version = await $.process.run(kitVersionArgv(), { timeoutMs: VERSION_TIMEOUT_MS2 });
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
  await update2($, liveView, () => ({ query, outcome }));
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
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: "RFE live search", meta: live.query ?? "" }), empty(kit, `${outcome.status}: ${outcome.message}`, "/rfe returns to the live view"));
  }
  const { search } = outcome;
  const shown2 = search.matches.slice(0, MAX_ROWS_PER_LIST);
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: "RFE live search", meta: `${search.query} · ${search.revision}` }), /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, noticeFor(search)), search.matches.length === 0 ? /* @__PURE__ */ h(Text, { dimColor: true }, "No matches.") : null, shown2.map((m) => /* @__PURE__ */ h(Text, { wrap: "truncate-end" }, `${m.label}  ${m.file ?? m.kind}${m.matchedBy ? `  [${m.matchedBy}]` : ""}`)), search.matches.length > shown2.length ? /* @__PURE__ */ h(Text, { dimColor: true }, "+", search.matches.length - shown2.length, " more match(es) not shown") : null, search.notes.map((note) => /* @__PURE__ */ h(Text, { dimColor: true, wrap: "wrap" }, note)));
}

// mods/rfe-explorer/src/register.tsx
var GIT_TIMEOUT_MS2 = 1e4;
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
var view = atom3({ plugin: "rfe-explorer", key: "view" }, IDLE, { shape: "rfe-view-1" });
var shown = atom3({ plugin: "rfe-explorer", key: "shown" }, "live");
var hasOpened = atom3({ plugin: "rfe-explorer", key: "hasOpened" }, false);
async function currentMode($) {
  return parseRfeMode(String(await $.store.get("mode") ?? "")) ?? "auto";
}
var inFlight = null;
var openedFor = "";
var isOpening = false;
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
  const res = await $.process.run(["git", "rev-parse", "HEAD"], { timeoutMs: GIT_TIMEOUT_MS2 });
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
  const shown2 = root.notice === null ? freshness : { ...freshness, reason: `${freshness.reason}; ${root.notice}` };
  return {
    status: "ready",
    runId: newest.runId,
    impact: newest.snapshot,
    freshness: shown2,
    reason: null,
    loadedAt
  };
}
async function refresh($) {
  if (inFlight !== null) return inFlight;
  inFlight = (async () => {
    try {
      const next = await buildView($);
      await update3($, view, () => next);
      return next;
    } catch (cause) {
      const failed2 = {
        ...IDLE,
        status: "unavailable",
        reason: cause instanceof Error ? cause.message : String(cause)
      };
      await update3($, view, () => failed2);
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
    return "RFE is not enabled for this project. Next: kit codeintel setup";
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
function section2(kit, title, rows) {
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
    title: "RFE impact, saved at verify",
    meta: `${state.runId ?? ""} · ${impact.provenance.revision}`,
    badge: freshnessChip(kit, state)
  }), /* @__PURE__ */ h(Text, { dimColor: true, wrap: "truncate-end" }, state.freshness?.reason ?? ""), section2(kit, "Changed files", impact.changedFiles), section2(kit, "Affected symbols", impact.matchedSymbols.map(symbolRow)), section2(kit, "Direct callers", direct.map(callerRow)), section2(kit, "Transitive callers", transitive.map(callerRow)), section2(kit, "Data dependencies", impact.dataDependencies.map(dataRow)), section2(kit, "Related tests", impact.relatedTests.map(symbolRow)), section2(kit, "Unverified risks", impact.unverifiedRisks), impact.omitted > 0 ? /* @__PURE__ */ h(Text, { dimColor: true }, "+", impact.omitted, " more row(s) not shown") : null, /* @__PURE__ */ h(Box, { marginTop: 1 }, /* @__PURE__ */ h(Text, { dimColor: true, wrap: "wrap" }, "Static analysis: [inferred] links are not runtime facts. Read the source before relying on one.")));
}
var IDLE_TEXT = ["Looking for an impact snapshot.", "/rfe saved"];
var EMPTY_TEXT = {
  disabled: ["RFE is not enabled for this project.", "kit codeintel setup"],
  empty: ["No impact snapshot has been saved yet.", "kit feature <ID> verify"]
};
function renderEmpty(kit, state) {
  const { Box } = kit;
  const [text2, hint] = state.status === "unavailable" ? [`No readable snapshot: ${state.reason ?? "unknown reason"}`, "/rfe saved to retry"] : EMPTY_TEXT[state.status] ?? IDLE_TEXT;
  return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: "RFE impact", badge: chip(kit, state.status, verdictLook("UNKNOWN")) }), empty(kit, text2, hint), state.status === "unavailable" ? mark(kit, "a snapshot is never shown unparsed", verdictLook("WARN")) : null);
}
function beside($, work) {
  return aside(work, (text2) => $.ui.log(text2, { to: "debug" }));
}
async function openByItself($) {
  if (isOpening || await read2($, hasOpened) || await currentMode($) !== "auto") return;
  if (isOpening) return;
  isOpening = true;
  try {
    await update3($, hasOpened, () => true);
    await openPane($);
  } finally {
    isOpening = false;
  }
}
async function afterToolCall($, tool, call) {
  if (await currentMode($) === "off") return;
  const isTouched = await noteToolCall($, tool, call);
  if (isTouched) await update3($, shown, () => "live");
  if (isTouched || isRfeToolCall(tool)) await openByItself($);
  if (isTouched) startClock($);
}
async function afterTurnStart($) {
  const mode = await currentMode($);
  if (mode === "off") return;
  if ((await read2($, follow)).files.length > 0) {
    suspectTree($);
    await recheckSetup($);
  }
  const state = await refresh($);
  const key = `${state.runId}@${state.impact?.provenance.generatedAt}`;
  if (mode !== "auto" || state.status !== "ready" || key === openedFor) return;
  openedFor = key;
  if ((await read2($, follow)).files.length === 0) await update3($, shown, () => "saved");
  await update3($, hasOpened, () => true);
  await openPane($);
}
async function openLive($) {
  await update3($, liveView, () => IDLE_LIVE);
  await update3($, shown, () => "live");
  await update3($, hasOpened, () => true);
  if (!await isRailsApp($, true))
    return "RFE follows Rails apps, and this folder has no config/routes.rb.";
  const problem = await localSetup($);
  if (problem === null) await update3($, setup, () => UNCHECKED);
  else await putSetup($, problem);
  await lookForQuick($);
  await $.ui.open({ id: PANE, title: "RFE impact" });
  startClock($);
  const live = problem === null ? followLine(await read2($, follow)) : `${problem.text}${problem.step === null ? "" : ` Next: ${problem.step}`}`;
  const saved = await refresh($);
  const isWorthSaying = saved.status === "ready" || saved.status === "unavailable";
  return isWorthSaying ? `${live}
Saved at verify: ${summaryLine(saved)}` : live;
}
var USAGE = "Usage: /rfe [saved|search <query>|auto|manual|off]";
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "rfe",
      description: "Live Rails impact of the file Claude is on: callers, data and tests",
      argumentHint: "[saved|search <query>|auto|manual|off]",
      immediate: true
    });
    void beside($, () => refresh($));
    await beside($, () => startFollowing($, e.cwd));
    return next(e);
  });
  on("turn.start", async ($, e, next) => {
    if (e.agentId === void 0) void beside($, () => afterTurnStart($));
    return next(e);
  });
  on("turn.complete", async ($, e, next) => {
    if (e.agentId === void 0) void beside($, () => settleTurn($));
    return next(e);
  });
  on("tool.call", async ($, e, next) => {
    const result = await next(e);
    if (result.deny === void 0 && result.isError !== true)
      void beside($, () => afterToolCall($, e.tool, e));
    return result;
  });
  on("command.run", { command: "rfe" }, async ($, e) => {
    const args = e.args.trim();
    if (/^search(\s|$)/.test(args)) {
      const text2 = await runLiveSearch($, args.slice("search".length));
      await $.ui.open({ id: PANE, title: "RFE impact" });
      return { text: text2 };
    }
    if (args === "saved") {
      await update3($, liveView, () => IDLE_LIVE);
      await update3($, shown, () => "saved");
      const state = await refresh($);
      await $.ui.open({ id: PANE, title: "RFE impact" });
      return { text: summaryLine(state) };
    }
    if (args !== "") {
      const mode = parseRfeMode(args);
      if (mode === null) return { text: USAGE };
      await $.store.set("mode", mode);
      return { text: `RFE pane mode: ${mode}` };
    }
    return { text: await openLive($) };
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const live = await read2($, liveView);
    if (live.outcome !== null) return renderLive(kit, live);
    if (await read2($, shown) === "saved") {
      const state2 = await read2($, view);
      return state2.status === "ready" && state2.impact !== null ? renderImpact(kit, state2, state2.impact) : renderEmpty(kit, state2);
    }
    const state = await read2($, follow);
    await read2($, now);
    if (isFollowing(state)) startClock($);
    return renderFollow(kit, {
      follow: state,
      setup: await read2($, setup),
      at: await $.clock.now(),
      rows: e.props.scroll?.bodyRows,
      columns: e.props.bodyColumns
    });
  });
}
export {
  register
};

// mods/kit-bridge/src/register.tsx
import { atom, read, update } from "claude-code";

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
function isRecord(value) {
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
  if (!isRecord(value)) return null;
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
    if (!isRecord(item) || !keys.every((k) => typeof item[k] === "string")) return null;
    out.push(Object.fromEntries(keys.map((k) => [k, item[k]])));
  }
  return out;
}
function parseVerification(value) {
  if (value === null) return null;
  if (!isRecord(value) || typeof value["runId"] !== "string" || typeof value["status"] !== "string" || typeof value["recordedAt"] !== "string") {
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
  if (!isRecord(raw) || raw["schemaVersion"] !== KIT_CONTEXT_SCHEMA_VERSION) {
    return { ok: false, error: `kit context payload is not schema v${KIT_CONTEXT_SCHEMA_VERSION}` };
  }
  const project = isRecord(raw["project"]) ? raw["project"] : null;
  const constitution = isRecord(raw["constitution"]) ? raw["constitution"] : null;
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

// mods/kit-bridge/src/register.tsx
var GIT_TIMEOUT_MS = 15e3;
var KIT_TIMEOUT_MS = 3e4;
var TAIL_CHARS = 600;
var IDLE = {
  status: "idle",
  fetchedAt: null,
  reason: null,
  required: false,
  verdict: { verdict: "unavailable", reason: "no kit context has been fetched yet" },
  context: null,
  changedFiles: []
};
var kitContext = atom({ plugin: "kit-bridge", key: "context" }, IDLE, {
  shape: "kit-context-1"
});
var inFlight = null;
var lastKey = "";
function tail(text) {
  const trimmed = text.trim();
  return trimmed.length > TAIL_CHARS ? `…${trimmed.slice(-TAIL_CHARS)}` : trimmed;
}
async function changedFiles($) {
  const listed = [];
  for (const argv of CHANGED_FILES_ARGVS) {
    const res = await $.process.run([...argv], { timeoutMs: GIT_TIMEOUT_MS });
    if (res.exitCode === 0) listed.push(res.stdout ?? "");
  }
  return parseChangedFiles(listed.join("\n"));
}
function failureOf(exitCode, stderr, stdout) {
  if (exitCode === 127 || /not found|ENOENT/i.test(stderr)) return KIT_CONTEXT_INSTALL_HINT;
  return `kit context failed (exit ${exitCode}): ${tail(stderr || stdout)}`;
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
  const res = await $.process.run(kitContextArgv(files), { timeoutMs: KIT_TIMEOUT_MS });
  const exitCode = res.exitCode ?? 1;
  const stdout = res.stdout ?? "";
  const { context, error } = exitCode === 0 ? contextFrom(stdout) : { context: null, error: failureOf(exitCode, res.stderr ?? "", stdout) };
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
  if (inFlight !== null) return inFlight;
  inFlight = (async () => {
    try {
      const next = await fetchState($);
      lastKey = keyOf(next.changedFiles);
      await update($, kitContext, () => next);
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
      await update($, kitContext, () => failed);
      return failed;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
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
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "kit-context",
      description: "Refresh and show the Agentic SDLC Kit context and constitution verdict"
    });
    await refresh($);
    return next(e);
  });
  on("turn.start", async ($, e, next) => {
    const files = await changedFiles($);
    if (keyOf(files) !== lastKey && inFlight === null) void refresh($).catch(() => void 0);
    return next(e);
  }).catch(async () => void 0);
  on("command.run", { command: "kit-context" }, async ($) => {
    return { text: renderState(await refresh($)) };
  });
}
async function currentKitState($) {
  return read($, kitContext);
}
export {
  currentKitState,
  register
};

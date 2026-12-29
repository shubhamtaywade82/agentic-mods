// mods/tdd-conductor/src/register.tsx
import { atom, update } from "claude-code";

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

// packages/core/src/origin.ts
function personOnly(origin, command) {
  if (origin?.kind === "composer" || origin?.kind === "bridge") return null;
  return `${command}: only you can run this, because it loosens a gate or settles a record. Type it yourself.`;
}

// node_modules/.pnpm/@agentic-sdlc-kit+contracts@2.19.1/node_modules/@agentic-sdlc-kit/contracts/dist/control-plane/tdd-gate-vocabulary.js
var TDD_GATE_PHASES = ["idle", "red", "green", "refactor", "complete"];
var TDD_GATE_EVENTS = [
  "red-verified",
  "red-rejected",
  "green-verified",
  "green-rejected",
  "refactor",
  "complete",
  "exception"
];

// node_modules/.pnpm/@agentic-sdlc-kit+core@2.19.1/node_modules/@agentic-sdlc-kit/core/dist/tdd/host-gate.js
var PHASES = new Set(TDD_GATE_PHASES);
var EVENTS = new Set(TDD_GATE_EVENTS);
var allow = (phase) => ({ ok: true, phase });
var refuse = (reason) => ({ ok: false, reason });
function nextTddGatePhase(current, event) {
  if (!PHASES.has(current))
    return refuse(`unknown TDD gate phase: ${String(current)}`);
  if (!EVENTS.has(event))
    return refuse(`unknown TDD gate event: ${String(event)}`);
  switch (event) {
    case "red-verified":
      if (current === "idle" || current === "refactor" || current === "complete")
        return allow("red");
      return refuse(`RED is not valid from ${current}`);
    case "green-verified":
      if (current === "red")
        return allow("green");
      if (current === "refactor")
        return allow("refactor");
      return refuse(`GREEN is not valid from ${current}`);
    case "refactor":
      if (current === "green")
        return allow("refactor");
      return refuse(`REFACTOR needs GREEN first; now ${current}`);
    case "complete":
      if (current === "green" || current === "refactor")
        return allow("complete");
      return refuse(`a cycle completes from GREEN or REFACTOR; now ${current}`);
    default:
      return allow(current);
  }
}
function productionWriteAllowed(phase) {
  return phase === "red" || phase === "refactor";
}
var STRICTNESS = /* @__PURE__ */ new Set(["advisory", "enforced", "lockdown"]);
var NO_CYCLE = /* @__PURE__ */ new Set(["idle", "complete"]);
var ADVISE_REASON = "no TDD cycle is active, so this write proceeds. If it changes behaviour, a failing test first (/tdd-cycle red <test>) gives the change evidence.";
function tddWriteVerdict(phase, context) {
  if (!PHASES.has(phase))
    return { verdict: "deny", reason: `unknown TDD gate phase: ${String(phase)}` };
  if (!STRICTNESS.has(context.strictness))
    return { verdict: "deny", reason: `unknown strictness: ${String(context.strictness)}` };
  if (productionWriteAllowed(phase))
    return { verdict: "allow", reason: `the cycle is ${phase}` };
  if (!NO_CYCLE.has(phase))
    return {
      verdict: "deny",
      reason: `the cycle is ${phase}: refactor or complete it before more production code`
    };
  if (context.governedRunActive)
    return { verdict: "deny", reason: "a Kit-governed run is active: write a failing test first" };
  if (context.strictness === "lockdown")
    return { verdict: "deny", reason: "lockdown strictness: write a failing test first" };
  return { verdict: "advise", reason: ADVISE_REASON };
}
var TEST_PATH = /(\.test\.|\.spec\.|(^|\/)__tests__\/|(^|\/)tests?\/|(^|\/)spec\/|_test\.(go|py)$|_spec\.rb$|(^|\/)test_[^/]*\.py$)/;
function isTestPath(path) {
  return TEST_PATH.test(path.replace(/\\/g, "/"));
}

// packages/core/src/kit-tdd.ts
var candidate = tddWriteVerdict;
var kitTddWriteVerdict = typeof candidate === "function" ? candidate : null;
var STRICTNESS_MODES = ["advisory", "enforced", "lockdown"];
function isStrictness(value) {
  return STRICTNESS_MODES.includes(value);
}
function hostStrictnessOf(value) {
  return isStrictness(value) ? value : void 0;
}
function legacyStrictness(value) {
  return value === "lockdown" ? "lockdown" : "enforced";
}
var KIT_TDD_GATE_MIN_VERSION = "2.15.0";
function kitTddGateArgv(hostStrictness) {
  const host = hostStrictness === void 0 ? [] : ["--host-strictness", hostStrictness];
  return ["kit", "tdd-gate", "status", "--json", ...host];
}
var asObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
function parseGateStatus(exitCode, stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return { ok: false, reason: `exit ${exitCode} with no JSON on stdout` };
  }
  const body = asObject(parsed);
  if (body === null || body["schemaVersion"] !== 1) {
    return { ok: false, reason: "the answer is not schemaVersion-1 JSON" };
  }
  const error = asObject(body["error"]);
  if (error !== null) return { ok: false, reason: String(error["message"] ?? "unspecified Kit error") };
  const strictness = asObject(body["strictness"]);
  const mode = strictness?.["mode"];
  if (exitCode !== 0 || !isStrictness(mode) || typeof body["governedRunActive"] !== "boolean") {
    return { ok: false, reason: `exit ${exitCode} with an incomplete or unknown answer` };
  }
  const ignored = Array.isArray(strictness?.["ignored"]) ? strictness["ignored"] : [];
  return {
    ok: true,
    mode,
    source: String(strictness?.["source"] ?? "unknown"),
    ignored: ignored.map((item) => typeof item === "string" ? item : JSON.stringify(item)),
    governedRunActive: body["governedRunActive"]
  };
}
function featureRunsDirFor(answer) {
  if (answer === null) return ".ai-kit/state/feature-runs";
  const root = answer.projectRoot.replace(/\/+$/, "");
  const state = answer.stateRoot.replace(/\/+$/, "");
  if (state === root) return "state/feature-runs";
  if (state.startsWith(`${root}/`)) return `${state.slice(root.length + 1)}/state/feature-runs`;
  return `${state}/state/feature-runs`;
}
function featureRunIsActive(text) {
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed.tasks !== "object" || parsed.tasks === null) return true;
    return Object.values(parsed.tasks).some(
      (task) => task?.phase !== "completed"
    );
  } catch {
    return true;
  }
}

// packages/core/src/tdd.ts
var COMPILE_OR_LOAD_ERROR = /Cannot find module|MODULE_NOT_FOUND|ModuleNotFoundError|ImportError|SyntaxError|error TS\d+|Could not resolve|compilation failed|cannot find symbol|undefined reference/i;
var RUNTIME_ENV_ERROR = /command not found|ENOENT|ECONNREFUSED/i;
var ASSERTION_ERROR = /\bAssertionError\b|\bAssertionFailed\b/i;
var BEHAVIORAL = /AssertionError|AssertionFailed|expect\(|toBe\(|toEqual\(|Expected|Received|assert(ion)?\s|\bFAIL\b|\d+ failed|failures?:\s*[1-9]/i;
function classifyFailure(stdout, stderr) {
  const text = `${stdout}
${stderr}`;
  if (COMPILE_OR_LOAD_ERROR.test(text)) return "environment";
  if (ASSERTION_ERROR.test(text)) return "behavioral";
  if (RUNTIME_ENV_ERROR.test(text)) return "environment";
  if (BEHAVIORAL.test(text)) return "behavioral";
  return "unknown";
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

// mods/tdd-conductor/src/kit-gate.ts
var GATE_TTL_MS = 6e4;
var MAX_RUN_FILES = 20;
async function tddJsonStrictness($) {
  try {
    return JSON.parse(await $.fs.read(stateRelativePath("tdd.json"))).strictness;
  } catch {
    return void 0;
  }
}
async function legacyGovernedRunActive($) {
  let answer = null;
  try {
    const res = await $.process.run(kitStateRootArgv(), { timeoutMs: 5e3 });
    const parsed = parseKitStateRoot(res.exitCode, res.stdout ?? "");
    if (parsed.ok) answer = parsed.value;
  } catch {
  }
  const dir = featureRunsDirFor(answer);
  try {
    const files = (await $.fs.list(dir)).filter(
      (e) => e.kind === "file" && e.name.endsWith(".json")
    );
    for (const file of files.slice(0, MAX_RUN_FILES)) {
      if (featureRunIsActive(await $.fs.read(`${dir}/${file.name}`).catch(() => "?"))) return true;
    }
  } catch {
  }
  return false;
}
async function kitGateSupport($) {
  try {
    const res = await $.process.run(kitVersionArgv(), { timeoutMs: 5e3 });
    return checkKitVersion(res.exitCode, res.stdout ?? "", KIT_TDD_GATE_MIN_VERSION, "kit tdd-gate").status;
  } catch {
    return "unavailable";
  }
}
async function resolveGate($) {
  const configured = await tddJsonStrictness($);
  const support = await kitGateSupport($);
  if (support !== "ok") {
    const governedRunActive = await legacyGovernedRunActive($);
    const held = support !== "unavailable" ? null : await $.store.get("kitLockdown") === true ? "after the Kit set lockdown" : governedRunActive ? "while a Kit run is active" : null;
    if (held !== null) {
      return {
        kind: "failing",
        reason: `kit --version did not answer ${held}. Reinstall it with npm install -g @agentic-sdlc-kit/cli`
      };
    }
    return {
      kind: "legacy",
      strictness: legacyStrictness(configured),
      governedRunActive,
      source: configured === "lockdown" ? "tdd.json" : "default",
      ignored: []
    };
  }
  try {
    const argv = kitTddGateArgv(hostStrictnessOf(configured));
    const res = await $.process.run(argv, { timeoutMs: 1e4 });
    const status = parseGateStatus(res.exitCode, res.stdout ?? "");
    if (!status.ok) return { kind: "failing", reason: status.reason };
    await $.store.set("kitLockdown", status.mode === "lockdown");
    return {
      kind: "kit",
      strictness: status.mode,
      governedRunActive: status.governedRunActive,
      source: status.source,
      ignored: status.ignored
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    return { kind: "failing", reason: `could not run kit tdd-gate status: ${detail}` };
  }
}
async function gateOf($) {
  const now = await $.clock.now();
  const cached = await $.store.get("kitGate");
  if (cached !== void 0 && now - cached.at < GATE_TTL_MS) return cached.gate;
  const gate2 = await resolveGate($);
  await $.store.set("kitGate", { at: now, gate: gate2 });
  return gate2;
}
function blockedMessage(reason) {
  return `tdd-conductor: production writes are blocked because \`kit tdd-gate status\` failed: ${reason}. Run \`kit tdd-gate status\` to see why, and fix the Kit setup.`;
}
function gateLines(gate2) {
  const deprecated = ".agentic-mods/tdd.json strictness is deprecated: the Kit decides, and tdd.json may only tighten it. It is removed after one release.";
  if (gate2.kind === "failing") {
    return [`Gate: BLOCKED, kit tdd-gate status failed: ${gate2.reason}`, deprecated];
  }
  const path = gate2.kind === "kit" ? "Kit gate (kit tdd-gate status)" : `legacy (no Kit ${KIT_TDD_GATE_MIN_VERSION} or later found)`;
  const lines = [`Gate: ${path}`, `Strictness: ${gate2.strictness} (source: ${gate2.source})`];
  if (gate2.ignored.length > 0) lines.push(`Ignored requests: ${gate2.ignored.join("; ")}`);
  return [...lines, deprecated];
}

// mods/tdd-conductor/src/register.tsx
var IDLE = {
  verdict: "UNKNOWN",
  phase: "idle",
  reason: "no TDD cycle started",
  source: "kit"
};
var gate = atom({ plugin: "tdd-conductor", key: "gate" }, IDLE, { shape: "gate-1" });
async function commandOf($) {
  try {
    const parsed = JSON.parse(await $.fs.read(stateRelativePath("tdd.json")));
    if (Array.isArray(parsed.command) && parsed.command.length > 0 && parsed.command.every((item) => typeof item === "string")) {
      return [...parsed.command];
    }
  } catch {
  }
  return null;
}
async function phaseOf($) {
  const gateValue = await $.store.get("gate");
  if (typeof gateValue === "object" && gateValue !== null && "phase" in gateValue && (gateValue.phase === "red" || gateValue.phase === "green" || gateValue.phase === "refactor" || gateValue.phase === "complete" || gateValue.phase === "idle")) {
    return gateValue.phase;
  }
  const value = await $.store.get("phase");
  return value === "red" || value === "green" || value === "refactor" || value === "complete" ? value : "idle";
}
async function publish($, phase, verdict, reason) {
  await update($, gate, () => ({
    verdict,
    phase,
    reason: truncate(reason, 200),
    source: "kit"
  }));
}
async function runTests($, testPath) {
  const command = await commandOf($);
  if (command === null)
    return 'No test command configured. Add {"command": [...]} to .agentic-mods/tdd.json.';
  if (testPath.startsWith("-")) return `Not a test path: ${testPath}`;
  try {
    const result = await $.process.run([...command, normalizePath(testPath)], {
      timeoutMs: 6e5
    });
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    return `Could not run the test command: ${error instanceof Error ? error.message : "unknown error"}`;
  }
}
var WRITE_RULE = kitTddWriteVerdict !== null ? "Write rule: with no cycle in progress, production writes are advised, not refused (Kit ADR-0052), unless a Kit run is active or strictness is lockdown." : "Write rule: production writes need a verified RED or REFACTOR (this Kit has no write verdict yet).";
var DENIAL = (path, phase) => `tdd-conductor: ${path} is production code, and the cycle is ${phase}. Write a failing test first (/tdd-cycle red <test>), or record an exception with /tdd-cycle exception <reason>.`;
async function guardProduction($, path) {
  if (isTestPath(path)) return null;
  const phase = await phaseOf($);
  const gate2 = await gateOf($);
  if (gate2.kind === "failing") return blockedMessage(gate2.reason);
  if (kitTddWriteVerdict !== null) {
    const verdict = kitTddWriteVerdict(phase, {
      strictness: gate2.strictness,
      governedRunActive: gate2.governedRunActive
    });
    if (verdict.verdict === "allow") return null;
    if (verdict.verdict === "advise") {
      $.ui.toast(`tdd-conductor: ${verdict.reason}`);
      return null;
    }
  } else if (productionWriteAllowed(phase)) {
    return null;
  }
  if (await $.store.get("exception") === true) return null;
  return DENIAL(path, phase);
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "tdd-cycle",
      description: "TDD cycle: /tdd-cycle red|green|refactor|complete <test path>, /tdd-cycle exception <reason>, /tdd-cycle status"
    });
    return next(e);
  });
  on("command.run", { command: "tdd-cycle" }, async ($, e) => {
    const [subcommand = "status", ...rest] = e.args.trim().split(/\s+/).filter((word) => word.length > 0);
    const phase = await phaseOf($);
    if (subcommand === "status") {
      return {
        text: [
          `TDD phase: ${phase}${await $.store.get("exception") === true ? " (exception recorded)" : ""}`,
          WRITE_RULE,
          ...gateLines(await gateOf($))
        ].join("\n")
      };
    }
    if (subcommand === "exception") {
      const refusal = personOnly(e.origin, "/tdd-cycle exception");
      if (refusal !== null) return { text: refusal };
      const reason = rest.join(" ").trim();
      if (reason === "") return { text: "Usage: /tdd-cycle exception <reason>" };
      await $.store.set("exception", true);
      const logPath = stateRelativePath("tdd-exceptions.log");
      const earlier = await $.fs.read(logPath).catch(() => "");
      await $.fs.write(
        logPath,
        `${earlier}${new Date(await $.clock.now()).toISOString()} ${truncate(reason, 300)}
`
      );
      return { text: "Exception recorded: production edits are allowed until the next RED." };
    }
    const testPath = rest.join(" ");
    if (subcommand === "red") {
      if (testPath === "") return { text: "Usage: /tdd-cycle red <test path>" };
      const run = await runTests($, testPath);
      if (typeof run === "string") return { text: run };
      await $.store.set("exception", false);
      const kind = classifyFailure(run.stdout, run.stderr);
      if (run.exitCode === 0) {
        await publish($, phase, "UNKNOWN", "the test passed: RED needs a failing test");
        return {
          text: "RED rejected: the test passed. Write a test that fails for the missing behavior."
        };
      }
      if (kind !== "behavioral") {
        await publish($, phase, "UNKNOWN", `RED rejected: the failure is ${kind}, not behavioral`);
        return {
          text: `RED rejected: the failure is ${kind}. Fix the environment or compile error first.`
        };
      }
      const transition = nextTddGatePhase(phase, "red-verified");
      if (!transition.ok) return { text: transition.reason };
      await publish($, transition.phase, "PASS", `RED verified: ${testPath}`);
      return {
        text: `RED verified: ${testPath} fails for a behavioral reason. Implement the minimum to pass it.`
      };
    }
    if (subcommand === "green") {
      if (testPath === "") return { text: "Usage: /tdd-cycle green <test path>" };
      const transition = nextTddGatePhase(phase, "green-verified");
      if (!transition.ok) return { text: transition.reason };
      const run = await runTests($, testPath);
      if (typeof run === "string") return { text: run };
      if (run.exitCode !== 0) {
        await publish($, phase, "FAIL", `GREEN not reached: ${testPath} still fails`);
        return { text: `GREEN not reached: ${testPath} still fails.` };
      }
      const label = transition.phase === "refactor" ? "REFACTOR verified" : "GREEN verified";
      await publish($, transition.phase, "PASS", `${label}: ${testPath}`);
      return { text: `${label}: ${testPath} passes.` };
    }
    if (subcommand === "refactor") {
      const transition = nextTddGatePhase(phase, "refactor");
      if (!transition.ok) return { text: transition.reason };
      await publish(
        $,
        transition.phase,
        "UNKNOWN",
        "REFACTOR started: run /tdd-cycle green <test> to confirm it stays green"
      );
      return {
        text: "REFACTOR started. Keep behavior unchanged; confirm with /tdd-cycle green <test path>."
      };
    }
    if (subcommand === "complete") {
      const transition = nextTddGatePhase(phase, "complete");
      if (!transition.ok) return { text: transition.reason };
      await publish($, transition.phase, "PASS", "cycle complete");
      return { text: "Cycle complete." };
    }
    return {
      text: "Usage: /tdd-cycle red|green|refactor|complete <test path> | /tdd-cycle exception <reason> | /tdd-cycle status"
    };
  });
  on("tool.call", { tool: "Edit" }, async ($, e, next) => {
    const denial = await guardProduction($, e.file_path);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "tdd-conductor failed closed on Edit." }
  );
  on("tool.call", { tool: "Write" }, async ($, e, next) => {
    const denial = await guardProduction($, e.file_path);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "tdd-conductor failed closed on Write." }
  );
  on("tool.call", { tool: "NotebookEdit" }, async ($, e, next) => {
    const denial = await guardProduction($, e.notebook_path);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "tdd-conductor failed closed on NotebookEdit." }
  );
}
export {
  register
};

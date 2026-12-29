// mods/defect-protocol/src/register.tsx
import { atom, read, update } from "claude-code";

// packages/core/src/log.ts
function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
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

// mods/defect-protocol/src/register.tsx
var FIELDS = [
  "symptom",
  "repro",
  "expected",
  "actual",
  "hypothesis",
  "evidence",
  "root-cause",
  "fix",
  "regression-test",
  "risk",
  "impossible"
];
var IDLE = { verdict: "UNKNOWN", phase: "none", reason: "no defect open" };
var gate = atom({ plugin: "defect-protocol", key: "gate" }, IDLE, { shape: "gate-1" });
var defect = atom({ plugin: "defect-protocol", key: "defect" }, {}, {
  shape: "defect-1"
});
function gateOf(fields) {
  const reproduced = (fields["repro"] ?? "") !== "" || (fields["impossible"] ?? "") !== "";
  const fixed = (fields["fix"] ?? "") !== "" && (fields["regression-test"] ?? "") !== "";
  if (fixed) return { verdict: "PASS", phase: "fixed", reason: "fix and regression test recorded" };
  if (reproduced) return { verdict: "PASS", phase: "reproduced", reason: "reproduction recorded" };
  return { verdict: "UNKNOWN", phase: "open", reason: "no reproduction or impossibility reason" };
}
async function publish(fields) {
  return { gate: gateOf(fields), fields };
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "defect",
      description: "Defect protocol: /defect open <title>, /defect set <field> <text>, /defect status"
    });
    return next(e);
  });
  on("command.run", { command: "defect" }, async ($, e) => {
    const [subcommand = "status", ...rest] = e.args.trim().split(/\s+/).filter((word) => word.length > 0);
    const current = await read($, defect);
    if (subcommand === "open") {
      const title = rest.join(" ").trim();
      if (title === "") return { text: "Usage: /defect open <title>" };
      const fields = { title: truncate(title, 200) };
      await update($, defect, () => fields);
      await update($, gate, () => gateOf(fields));
      return { text: `Defect opened: ${title}. Record the symptom and the reproduction next.` };
    }
    if (subcommand === "set") {
      const field = rest[0] ?? "";
      const text = rest.slice(1).join(" ").trim();
      if (!FIELDS.includes(field) || text === "") {
        return { text: `Usage: /defect set <${FIELDS.join("|")}> <text>` };
      }
      const fields = { ...current, [field]: truncate(text, 2e3) };
      await update($, defect, () => fields);
      await update($, gate, () => gateOf(fields));
      return { text: `${field} recorded.` };
    }
    const result = await publish(current);
    return {
      text: [
        `defect: ${result.gate.phase} (${result.gate.verdict})`,
        ...Object.entries(current).map(([key, value]) => `${key}: ${value}`)
      ].join("\n")
    };
  });
}
export {
  register
};

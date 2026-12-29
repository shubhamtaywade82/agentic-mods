// mods/task-orientation/src/register.tsx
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

// packages/core/src/ui.tsx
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

// mods/task-orientation/src/register.tsx
var PANE = "task-orientation";
var IDLE = { goal: null, task: null, blocker: null, next: null };
var orientation = atom({ plugin: "task-orientation", key: "orientation" }, IDLE, {
  shape: "orientation-1"
});
var COMMANDS = {
  goal: "goal",
  task: "task",
  blocker: "blocker",
  next: "next"
};
function register(on) {
  on("session.start", async ($, e, next) => {
    for (const name of [
      "orient-goal",
      "orient-task",
      "orient-blocker",
      "orient-next",
      "orient-show"
    ]) {
      await registerCommand($, {
        name,
        description: `task-orientation: ${name === "orient-show" ? "show the pane" : `set the ${name.replace("orient-", "")}`}`
      });
    }
    return next(e);
  });
  on("prompt.submit", async ($, e, next) => {
    if (e.command === void 0) {
      const state = await read($, orientation);
      if (state.goal === null && e.text.trim().length > 0) {
        await update($, orientation, (current) => ({
          ...current,
          goal: truncate(e.text.trim(), 300)
        }));
      }
    }
    return next(e);
  });
  on("command.run", { command: "orient-goal" }, async ($, e) => {
    await update($, orientation, (current) => ({
      ...current,
      goal: truncate(e.args.trim(), 300) || null
    }));
    return { text: "Goal updated." };
  });
  on("command.run", { command: "orient-task" }, async ($, e) => {
    await update($, orientation, (current) => ({
      ...current,
      task: truncate(e.args.trim(), 300) || null
    }));
    return { text: "Current task updated." };
  });
  on("command.run", { command: "orient-blocker" }, async ($, e) => {
    const text = e.args.trim();
    await update($, orientation, (current) => ({
      ...current,
      blocker: text === "clear" || text === "" ? null : truncate(text, 300)
    }));
    return { text: "Blocker updated." };
  });
  on("command.run", { command: "orient-next" }, async ($, e) => {
    await update($, orientation, (current) => ({
      ...current,
      next: truncate(e.args.trim(), 300) || null
    }));
    return { text: "Next step updated." };
  });
  on("command.run", { command: "orient-show" }, async ($) => {
    await $.ui.open({ id: PANE, title: "Where am I" });
    return { text: "Task orientation pane opened." };
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const { Box } = kit;
    const state = await read($, orientation);
    const rows = [
      ["Goal", state.goal, "claude"],
      ["Task", state.task, "suggestion"],
      ["Blocker", state.blocker, "error"],
      ["Next", state.next, "success"]
    ];
    const set = rows.filter(([, value]) => value !== null).length;
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, { title: "Orientation", meta: `${set} of 4 set` }), rows.map(
      ([label, value, tone]) => card(kit, {
        key: label,
        title: label,
        look: value === null ? { tone: "inactive", glyph: "○" } : { tone, glyph: "●" },
        lines: [value ?? `not set · /orient-${label.toLowerCase()} <text>`]
      })
    ));
  });
  void COMMANDS;
}
export {
  register
};

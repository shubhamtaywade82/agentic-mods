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

// packages/core/src/git.ts
function parseStatusZ(output) {
  const records = output.split("\0");
  const entries = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i] ?? "";
    if (record.length < 4) continue;
    const index = record.charAt(0);
    const worktree = record.charAt(1);
    const path = record.slice(3);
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
function parseWorktreeList(output) {
  const worktrees = [];
  for (const block of output.split(/\n\s*\n/)) {
    const lines = block.split("\n").filter((line) => line.length > 0);
    if (lines.length === 0) continue;
    let path = null;
    let head = null;
    let branch = null;
    let isBare = false;
    let isDetached = false;
    let isLocked = false;
    for (const line of lines) {
      if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length);
      else if (line.startsWith("branch ")) {
        branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
      } else if (line === "bare") isBare = true;
      else if (line === "detached") isDetached = true;
      else if (line.startsWith("locked")) isLocked = true;
    }
    if (path === null) continue;
    worktrees.push({ path, head, branch, isBare, isDetached, isLocked });
  }
  return worktrees;
}

// packages/core/src/hash.ts
var encoder = new TextEncoder();

// mods/worktree-orchestrator/src/register.tsx
function runnerOf($) {
  return async (argv) => {
    const result = await $.process.run(argv);
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  };
}
async function report($) {
  const run = runnerOf($);
  const listed = await run(["git", "worktree", "list", "--porcelain"]);
  if (listed.exitCode !== 0) return "Not a git repository, or git could not list worktrees.";
  const worktrees = parseWorktreeList(listed.stdout);
  const owners = /* @__PURE__ */ new Map();
  const lines = [];
  for (const worktree of worktrees) {
    const status = await run(["git", "-C", worktree.path, "status", "--porcelain=v1", "-z"]);
    const label = `${worktree.branch ?? (worktree.isDetached ? "detached" : "no branch")}${worktree.isLocked ? " (locked)" : ""}`;
    if (status.exitCode !== 0) {
      lines.push(`${worktree.path} · ${label} · status unknown (git status failed)`);
      continue;
    }
    const changes = parseStatusZ(status.stdout);
    lines.push(`${worktree.path} · ${label} · ${changes.length} uncommitted`);
    for (const change of changes) {
      owners.set(change.path, (owners.get(change.path) ?? /* @__PURE__ */ new Set()).add(worktree.path));
    }
  }
  const collisions = [...owners].filter(([, paths]) => paths.size > 1);
  lines.push(
    collisions.length === 0 ? "No file is changed in more than one worktree." : `Collisions (${collisions.length}):`,
    ...collisions.map(([path, paths]) => `  ${path}: ${[...paths].join(", ")}`)
  );
  return lines.join("\n");
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "worktrees",
      description: "List git worktrees and file collisions between them"
    });
    return next(e);
  });
  on("command.run", { command: "worktrees" }, async ($) => ({ text: await report($) }));
}
export {
  register
};

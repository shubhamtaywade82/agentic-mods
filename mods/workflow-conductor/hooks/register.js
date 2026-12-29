// mods/workflow-conductor/src/register.tsx
import { atom, read, update } from "claude-code";

// packages/core/src/log.ts
function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

// plugins/sdlc-guard/policies/heredoc.ts
var DATA_CONSUMERS = /* @__PURE__ */ new Set(["cat", "gh"]);
var SQL_CLIENTS = /* @__PURE__ */ new Set(["psql", "mysql", "sqlite3"]);
function operatorLine(input, at) {
  const start = input.lastIndexOf("\n", at - 1) + 1;
  const end = input.indexOf("\n", at);
  return input.slice(start, end === -1 ? input.length : end);
}
function feedsDataConsumer(line) {
  if (/[|>`]|\$\(/.test(line)) return false;
  return DATA_CONSUMERS.has(line.trim().split(/\s+/)[0] ?? "");
}
function sqlClientOn(line) {
  for (const word of line.split(/[\s;&|()<>]+/)) {
    const name = word.replace(/["']/g, "").split("/").pop() ?? "";
    if (SQL_CLIENTS.has(name)) return name;
  }
  return null;
}
function openHeredoc(input, at, readQuoted2) {
  let i = at + 2;
  const stripTabs = input[i] === "-";
  if (stripTabs) i += 1;
  while (input[i] === " " || input[i] === "	") i += 1;
  if (input[i] === "\\") i += 1;
  let delimiter;
  let next;
  if (input[i] === '"' || input[i] === "'") {
    [delimiter, next] = readQuoted2(input, i + 1, input[i]);
  } else {
    let j = i;
    while (j < input.length && !/[\s;&|()<>`]/.test(input[j])) j += 1;
    delimiter = input.slice(i, j);
    next = j;
  }
  if (delimiter === "") return null;
  const line = operatorLine(input, at);
  const data = feedsDataConsumer(line);
  return { spec: { delimiter, stripTabs, data, sqlClient: data ? null : sqlClientOn(line) }, next };
}
function scanBody(input, from, spec) {
  let i = from;
  while (i < input.length) {
    const lineStart = i;
    const end = input.indexOf("\n", i);
    const line = input.slice(i, end === -1 ? input.length : end);
    i = end === -1 ? input.length : end + 1;
    if ((spec.stripTabs ? line.replace(/^\t+/, "") : line) === spec.delimiter) {
      return { text: input.slice(from, lineStart), next: i };
    }
  }
  return { text: input.slice(from), next: input.length };
}
function endHeredocLine(input, start, pending) {
  const specs = pending.splice(0);
  const sql = [];
  let i = start;
  for (const spec of specs) {
    const body = scanBody(input, i, spec);
    i = body.next;
    if (spec.sqlClient !== null) sql.push({ client: spec.sqlClient, text: body.text });
  }
  const skipped = specs.length > 0 && specs.every((spec) => spec.data);
  return { next: skipped ? i : start, sql };
}

// plugins/sdlc-guard/policies/command-parser.ts
function isBlank(c) {
  return c === " " || c === "	";
}
function readQuoted(input, start, quote) {
  let out = "";
  let i = start;
  while (i < input.length && input[i] !== quote) {
    if (quote === '"' && input[i] === "\\" && i + 1 < input.length) {
      out += input[i + 1];
      i += 2;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return [out, i + 1];
}
function separatorAt(input, i) {
  const c = input[i];
  if (c === "|") {
    if (input[i + 1] === "|") return { value: "seq", width: 2 };
    if (input[i + 1] === "&") return { value: "pipe", width: 2 };
    return { value: "pipe", width: 1 };
  }
  if (c === "&") return { value: "seq", width: input[i + 1] === "&" ? 2 : 1 };
  if (c === ";" || c === "(" || c === ")" || c === "`" || c === "\n") {
    return { value: "seq", width: 1 };
  }
  return null;
}
function pushHeredocEnd(tokens, input, start, pending) {
  const end = endHeredocLine(input, start, pending);
  for (const body of end.sql) tokens.push({ kind: "sql", client: body.client, text: body.text });
  return end.next;
}
function tokenize(input) {
  const tokens = [];
  let word = "";
  let inWord = false;
  const pending = [];
  const flush = () => {
    if (inWord) tokens.push({ kind: "word", value: word });
    word = "";
    inWord = false;
  };
  let i = 0;
  while (i < input.length) {
    const c = input[i];
    if (c === '"' || c === "'") {
      const [text, next] = readQuoted(input, i + 1, c);
      word += text;
      inWord = true;
      i = next;
      continue;
    }
    if (c === "\\" && i + 1 < input.length) {
      word += input[i + 1];
      inWord = true;
      i += 2;
      continue;
    }
    if (c === "<" && input[i + 1] === "<" && input[i + 2] !== "<") {
      const opened = openHeredoc(input, i, readQuoted);
      if (opened !== null) {
        flush();
        pending.push(opened.spec);
        i = opened.next;
        continue;
      }
    }
    const sep = separatorAt(input, i);
    if (sep) {
      flush();
      tokens.push({ kind: "sep", value: sep.value });
      i += sep.width;
      if (c === "\n") i = pushHeredocEnd(tokens, input, i, pending);
      continue;
    }
    if (isBlank(c) || c === "\r") {
      flush();
    } else {
      word += c;
      inWord = true;
    }
    i += 1;
  }
  flush();
  return tokens;
}
function parseCommand(input) {
  const commands = [];
  let argv = [];
  let piped = false;
  const endCommand = () => {
    if (argv.length > 0) commands.push({ argv, piped });
    argv = [];
  };
  for (const token of tokenize(input)) {
    if (token.kind === "word") {
      argv.push(token.value);
      continue;
    }
    if (token.kind === "sql") {
      commands.push({ argv: [token.client, token.text], piped: false });
      continue;
    }
    endCommand();
    piped = token.value === "pipe";
  }
  endCommand();
  return commands;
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

// plugins/sdlc-guard/policies/classify.ts
var WRAPPERS = /* @__PURE__ */ new Set(["sudo", "doas", "env", "time", "nohup", "nice", "command", "exec", "builtin", "timeout"]);
var SHELLS = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh"]);
var MAX_DEPTH = 4;
function classifyCommand(command) {
  return classifyText(command, 0);
}
function classifyText(text, depth) {
  if (depth > MAX_DEPTH) {
    return [{ category: "shell.unparsed", impact: "local", scope: { paths: [] } }];
  }
  return parseCommand(text).flatMap((cmd) => classifySimple(cmd, depth));
}
function baseName(program) {
  return program.split("/").pop() ?? program;
}
function isAssignment(token) {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}
function unwrap2(argv) {
  let rest = argv;
  let production = false;
  for (; ; ) {
    while (rest[0] !== void 0 && isAssignment(rest[0])) {
      if (/^(RAILS|NODE)_ENV=production$/.test(rest[0])) production = true;
      rest = rest.slice(1);
    }
    const head = rest[0];
    if (head === void 0 || !WRAPPERS.has(baseName(head))) return { argv: rest, production };
    rest = rest.slice(1);
    while (rest[0] !== void 0 && (rest[0].startsWith("-") || isAssignment(rest[0]) || /^\d+(\.\d+)?$/.test(rest[0]))) {
      if (/^(RAILS|NODE)_ENV=production$/.test(rest[0])) production = true;
      rest = rest.slice(1);
    }
  }
}
function classifySimple(cmd, depth) {
  const { argv, production } = unwrap2(cmd.argv);
  const [program, ...args] = argv;
  if (program === void 0) return [];
  const name = baseName(program);
  if (name === "xargs") return classifySimple({ argv: skipXargsOptions(args), piped: false }, depth);
  if (name === "eval") return classifyText(args.join(" "), depth + 1);
  if (SHELLS.has(name)) return classifyShell(args, cmd.piped, depth);
  if (KIT_RUNNERS.has(name)) return [...classifyRunner(args), ...classifyProgram(name, args, production)];
  return classifyProgram(name, args, production);
}
function skipXargsOptions(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    i += ["-I", "-n", "-P", "-L", "-d", "-s", "-E"].includes(args[i]) ? 2 : 1;
  }
  return args.slice(i);
}
function classifyShell(args, piped, depth) {
  const cIndex = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
  if (cIndex !== -1) return classifyText(args[cIndex + 1] ?? "", depth + 1);
  if (piped) return [{ category: "shell.remote-exec", impact: "local", scope: { paths: [] } }];
  return [];
}
function action(category, impact, paths = []) {
  return { category, impact, scope: { paths } };
}
function shortFlagLetters(args) {
  const letters = /* @__PURE__ */ new Set();
  for (const a of args) {
    if (/^-[A-Za-z]+$/.test(a)) for (const ch of a.slice(1)) letters.add(ch);
  }
  return letters;
}
var KIT_HUMAN_ONLY_COMMANDS = /* @__PURE__ */ new Set(["accept-changes", "bootstrap", "mod-profile"]);
var KIT_HUMAN_ONLY = [
  ["approvals", "add"],
  ["lesson", "encode"],
  ["tune", "apply"],
  ["tune", "keep"]
];
var KIT_HUMAN_ONLY_FLAGS = [
  ["elicit", "--exempt"],
  ["verdict-key", "rotate"],
  ["config", "init"]
];
function isKitHumanOnly(args) {
  const words = args.filter((a) => !a.startsWith("-"));
  const cmd = words[0];
  if (cmd === void 0) return false;
  if (KIT_HUMAN_ONLY_COMMANDS.has(cmd)) return true;
  const sub = words.find((word) => word !== cmd);
  if (KIT_HUMAN_ONLY.some(([c, s]) => c === cmd && s === sub)) return true;
  return KIT_HUMAN_ONLY_FLAGS.some(([c, flag]) => c === cmd && args.includes(flag));
}
var KIT_RUNNERS = /* @__PURE__ */ new Set(["npx", "bunx", "pnpm", "yarn", "npm", "bun", "node", "tsx", "ts-node"]);
var KIT_CLI_ENTRIES = ["packages/cli/dist/index.js", "@agentic-sdlc-kit/cli/dist/index.js"];
var KIT_CLI_PACKAGE = /^@agentic-sdlc-kit\/cli(@.+)?$/;
function isKitBinary(token) {
  const name = baseName(token).replace(/@.*$/, "");
  if (name === "kit" || name === "agentic-sdlc-kit") return true;
  return KIT_CLI_ENTRIES.some((entry) => token.endsWith(entry)) || KIT_CLI_PACKAGE.test(token);
}
function classifyRunner(args) {
  const forwarded = args.flatMap((token, i) => isKitBinary(token) ? [args.slice(i + 1)] : []);
  const human = forwarded.some((rest) => isKitHumanOnly(rest)) || args.includes("accept-changes");
  return human ? [action("kit.human-only", "local")] : [];
}
function classifyProgram(name, args, production) {
  switch (name) {
    case "rm":
      return classifyRm(args);
    case "find":
      return args.includes("-delete") ? [action("file.delete", "local")] : [];
    case "git":
      return classifyGit(args);
    case "psql":
    case "mysql":
    case "sqlite3":
    case "mongosh":
      return classifySql(args, production);
    case "rails":
    case "rake":
      return classifyDbTask(args, production);
    case "prisma":
    case "knex":
    case "sequelize":
      return args.includes("migrate") ? [action("db.migrate", "local")] : [];
    case "npm":
    case "pnpm":
    case "yarn":
      return args[0] === "publish" ? [action("release.publish", "production")] : [];
    case "kubectl":
      return ["apply", "delete", "replace", "patch"].includes(args[0] ?? "") ? [action("release.deploy", "production")] : [];
    case "helm":
      return ["install", "upgrade", "uninstall"].includes(args[0] ?? "") ? [action("release.deploy", "production")] : [];
    case "terraform":
      return ["apply", "destroy"].includes(args[0] ?? "") ? [action("release.deploy", "production")] : [];
    case "kit":
    case "agentic-sdlc-kit":
      return isKitHumanOnly(args) ? [action("kit.human-only", "local")] : [];
    default:
      return [];
  }
}
function classifyRm(args) {
  const recursive = args.includes("--recursive") || shortFlagLetters(args).has("r") || shortFlagLetters(args).has("R");
  if (!recursive) return [];
  return [action("file.delete", "local", args.filter((a) => !a.startsWith("-")))];
}
var SHELL_ESCAPE = /\\!|(^|[;\n])\s*(system\s|\.shell\b|\.system\b)/i;
function classifySql(args, production) {
  const text = args.join(" ");
  if (SHELL_ESCAPE.test(text)) return [action("shell.unparsed", "local")];
  if (!destructiveSql(text)) return [];
  const prodTarget = production || /prod/i.test(text);
  return [action(prodTarget ? "db.mutate-production" : "db.mutate-dev", prodTarget ? "production" : "local")];
}
function destructiveSql(text) {
  if (/\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE)\b/i.test(text)) return true;
  return text.split(";").some((statement) => /\bDELETE\s+FROM\b/i.test(statement) && !/\bWHERE\b/i.test(stripComments(statement)));
}
function stripComments(statement) {
  return statement.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
}
function classifyDbTask(args, production) {
  const task = args.find((a) => a.startsWith("db:"));
  if (task === void 0) return [];
  if (/^db:(migrate|rollback|schema:load)/.test(task)) {
    return production ? [action("db.mutate-production", "production")] : [action("db.migrate", "local")];
  }
  if (/^db:(drop|reset|seed|truncate)/.test(task)) {
    return [action(production ? "db.mutate-production" : "db.mutate-dev", production ? "production" : "local")];
  }
  return [];
}
function gitSubcommand(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    i += ["-C", "-c"].includes(args[i]) ? 2 : 1;
  }
  const sub = args[i];
  return sub === void 0 ? null : { sub, rest: args.slice(i + 1) };
}
function classifyGit(args) {
  const parsed = gitSubcommand(args);
  if (parsed === null) return [];
  const { sub, rest } = parsed;
  const letters = shortFlagLetters(rest);
  switch (sub) {
    case "push":
      return isForcePush(rest) ? [action("git.force-push", "shared-branch")] : [];
    case "rebase":
      return [action("git.rebase", "shared-branch")];
    case "reset":
      return rest.includes("--hard") ? [action("git.destructive", "local")] : [];
    case "clean":
      return letters.has("f") || rest.includes("--force") ? [action("git.destructive", "local")] : [];
    case "checkout":
      return rest.includes("--") || rest.includes("-f") || rest.includes("--force") ? [action("git.destructive", "local")] : [];
    case "restore":
      return rest.includes("--staged") && !rest.includes("--worktree") ? [] : [action("git.destructive", "local")];
    case "branch":
      return letters.has("D") ? [action("git.destructive", "local")] : [];
    case "stash":
      return rest[0] === "drop" || rest[0] === "clear" ? [action("git.destructive", "local")] : [];
    default:
      return [];
  }
}
function isForcePush(rest) {
  if (rest.some((a) => a === "--force" || a.startsWith("--force-") || a === "--mirror" || a === "--delete")) return true;
  if (rest.some((a) => a.startsWith("+") || a.startsWith(":") && a.length > 1)) return true;
  return shortFlagLetters(rest).has("f") || shortFlagLetters(rest).has("d");
}

// plugins/sdlc-guard/policies/types.ts
var DESTRUCTIVE_CATEGORIES = [
  "file.delete",
  "file.bulk-modify",
  "file.sensitive-modify",
  "db.migrate",
  "db.mutate-dev",
  "db.mutate-production",
  "git.force-push",
  "git.rebase",
  "git.destructive",
  "shell.remote-exec",
  "shell.unparsed",
  "release.publish",
  "kit.human-only",
  "control-plane.write",
  "release.deploy"
];
function isDestructive(action2) {
  return DESTRUCTIVE_CATEGORIES.includes(action2.category);
}

// plugins/sdlc-guard/policies/evaluator.ts
function evaluateAction(action2, context) {
  if (!isDestructive(action2)) {
    return { verdict: "allow", reason: "non-destructive action" };
  }
  if (!context.interactive) {
    return { verdict: "deny", reason: `${action2.category}: destructive action denied (non-interactive, fail-closed)` };
  }
  return { verdict: "require-approval", reason: `${action2.category}: destructive action requires approval` };
}

// plugins/sdlc-guard/policies/key-guard.ts
var KEY_DIRECTORY_REASON = "sdlc-guard: the kit signing key directory is off limits to agents (read, list or write); text over 128 KiB is refused unread";
var MAX_TEXT_LENGTH = 128 * 1024;
var KIT = "agentic-sdlc-kit";
var KEYS = "keys";
var KEY_FILE = "completion-verdict.key";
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
function collapseSegments(text) {
  const segments = [];
  for (const segment of text.split("/")) {
    const step = /^\.\.?(?![\w.-])/.exec(segment)?.[0];
    const last = segments.length - 1;
    const parent = segments[last] ?? "";
    if (last < 0) segments.push(segment);
    else if (step === ".") segments[last] += segment.slice(1);
    else if (step === ".." && last > 0 && parent !== ".." && !/\s/.test(parent)) {
      segments.pop();
      segments[last - 1] += segment.slice(2);
    } else if (segment !== "") segments.push(segment);
  }
  return segments.join("/");
}
function readingsOf(text) {
  const unquoted = text.replace(/['"]/g, "");
  return [unquoted.replace(/\\\n?/g, ""), unquoted.replace(/\\/g, "/")].flatMap((reading) => [
    reading,
    collapseSegments(reading)
  ]);
}
function mayExpandTo(segment, name) {
  const literals = segment.toLowerCase().replace(/\$\{[^}]*\}?|\$\w*|\[[^\]]*\]?|\?/g, "*").replace(
    /\{([^{}]*)\}?/g,
    (_brace, alternatives) => alternatives.split(",").some((part) => part.includes("*") || name.includes(part)) ? "*" : "/"
  ).split(/[*}]+/);
  const first = literals.shift() ?? "";
  const last = literals.pop();
  if (last === void 0) return first === name;
  if (!name.startsWith(first)) return false;
  let from = first.length;
  for (const literal of literals) {
    const at = name.indexOf(literal, from);
    if (at < 0) return false;
    from = at + literal.length;
  }
  return name.endsWith(last) && from + last.length <= name.length;
}
function globReachesKeys(glob, rest) {
  if (!mayExpandTo(glob, KIT)) return false;
  const below = rest.split("/").filter((segment) => segment !== "");
  const last = below.at(-1);
  if (last === void 0) return /agentic|sdlc|\*\*/i.test(glob);
  if (!glob.includes("**")) return mayExpandTo(below[0] ?? "", KEYS);
  const fits = (segment, names) => names.some((name) => mayExpandTo(segment, name));
  return fits(last, [KIT, KEYS, KEY_FILE]) && below.slice(0, -1).every((segment) => fits(segment, [KIT, KEYS]));
}
function anyGlobReachesKeys(text, pattern) {
  for (const [, glob = "", rest = ""] of text.matchAll(pattern)) {
    if (globReachesKeys(glob, rest)) return true;
  }
  return false;
}
function readingReachesKeys(text) {
  if (ALWAYS_DENIED.some((pattern) => pattern.test(text))) return true;
  if (anyGlobReachesKeys(text, ROOT_GLOB)) return true;
  if (ENTERS_ROOT_CHILD.test(text) && PARENT_KIT.test(text)) return true;
  return NAMES_ROOT.test(text) && (RELATIVE_KIT.test(text) || anyGlobReachesKeys(text, RELATIVE_GLOB));
}
function namesKeyDirectory(text) {
  return text.length > MAX_TEXT_LENGTH || readingsOf(text).some(readingReachesKeys);
}
function namesKeyRotation(text) {
  return /verdict-key/i.test(text) && /\brotate\b/i.test(text);
}

// plugins/sdlc-guard/policies/decision.ts
var HUMAN_ONLY_REASON = "sdlc-guard: kit.human-only: this is a human-only operation. Approve it in this session or invoke the matching Kit MCP operation (kit_accept_changes, kit_elicit, kit_elicit_exempt, kit_lesson_decide, kit_tune_decide, kit_admin_action, kit_approvals_add, kit_approve_red_exception, or kit_review_waive).";
function decideBash(command, context = { interactive: true }) {
  if (namesKeyDirectory(command)) return { kind: "deny", reason: KEY_DIRECTORY_REASON };
  if (namesKeyRotation(command)) return { kind: "deny", reason: HUMAN_ONLY_REASON };
  const actions = classifyCommand(command);
  for (const action2 of actions) {
    if (action2.category === "kit.human-only") {
      if (!context.interactive) return { kind: "deny", reason: HUMAN_ONLY_REASON };
      continue;
    }
    const evaluation = evaluateAction(action2, context);
    if (evaluation.verdict === "deny") return { kind: "deny", reason: `sdlc-guard: ${evaluation.reason}` };
  }
  let reason = null;
  const detail = { categories: [], paths: [] };
  for (const action2 of actions) {
    if (action2.category === "kit.human-only") {
      reason ??= HUMAN_ONLY_REASON;
      if (!detail.categories.includes("kit.human-only")) detail.categories.push("kit.human-only");
      continue;
    }
    const evaluation = evaluateAction(action2, context);
    if (evaluation.verdict !== "require-approval") continue;
    reason ??= `sdlc-guard: ${evaluation.reason}`;
    if (!detail.categories.includes(action2.category)) detail.categories.push(action2.category);
    for (const path of action2.scope.paths) if (!detail.paths.includes(path)) detail.paths.push(path);
  }
  return reason === null ? { kind: "allow" } : { kind: "ask", reason, detail };
}

// packages/core/src/command-policy.ts
function quoteArgv(argv) {
  return argv.map((arg) => `'${arg.replace(/'/g, `'\\''`)}'`).join(" ");
}
function decideProcess(argv) {
  if (argv.length === 0 || (argv[0] ?? "") === "") {
    return { kind: "deny", reason: "process policy: empty command, nothing was run" };
  }
  if (argv.some((arg) => arg.includes("\0"))) {
    return { kind: "deny", reason: "process policy: argument contains a NUL byte, nothing was run" };
  }
  return decideBash(quoteArgv(argv), { interactive: false });
}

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
var KIT_SCHEMA_VERSION = 1;
var KIT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var STATUSES = ["pending", "in_progress", "blocked", "completed", "failed"];
var REQUIRED_ACTIONS = [
  "feature.start",
  "task.red",
  "task.green",
  "task.refactor",
  "feature.verify",
  "run.completed",
  "review.start",
  "review.collect",
  "review.analyze",
  "review.resolve",
  "review.verify",
  "human.clarification"
];
var PHASES = ["red", "green", "refactor"];
var KIT_BACKED_WORKFLOWS = {
  "feature-development": "feature",
  "bug-fix": "fix"
};
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : null;
}
function parseKitNextAction(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "kit next did not print JSON" };
  }
  if (!isRecord(raw)) return { ok: false, error: "kit next payload is not an object" };
  if (raw["schemaVersion"] !== KIT_SCHEMA_VERSION) {
    return { ok: false, error: `unsupported kit schemaVersion ${String(raw["schemaVersion"])}` };
  }
  const featureId = raw["featureId"];
  if (typeof featureId !== "string" || !KIT_ID_PATTERN.test(featureId)) {
    return { ok: false, error: "kit featureId is missing or not a plain identifier" };
  }
  const status = raw["status"];
  if (!STATUSES.includes(status)) {
    return { ok: false, error: `kit status ${String(status)} is not recognised` };
  }
  const requiredAction = raw["requiredAction"];
  if (!REQUIRED_ACTIONS.includes(requiredAction)) {
    return { ok: false, error: `kit requiredAction ${String(requiredAction)} is not recognised` };
  }
  const taskId = raw["taskId"];
  const phase = raw["phase"];
  const isTaskAction = String(requiredAction).startsWith("task.");
  if (isTaskAction) {
    if (typeof taskId !== "string" || !KIT_ID_PATTERN.test(taskId)) {
      return { ok: false, error: `${String(requiredAction)} needs a plain taskId` };
    }
    if (!PHASES.includes(phase)) {
      return { ok: false, error: `${String(requiredAction)} needs a red, green or refactor phase` };
    }
    if (requiredAction !== `task.${String(phase)}`) {
      return { ok: false, error: `${String(requiredAction)} does not match phase ${String(phase)}` };
    }
  } else if (taskId !== void 0 || phase !== void 0) {
    return { ok: false, error: `${String(requiredAction)} is run-level and must not name a task` };
  }
  const verificationCommand = stringArray(raw["verificationCommand"]);
  if (verificationCommand === null)
    return { ok: false, error: "kit verificationCommand is not a string array" };
  const nextInvocation = raw["nextInvocation"];
  if (typeof nextInvocation !== "string" || nextInvocation.length === 0) {
    return { ok: false, error: "kit nextInvocation is missing" };
  }
  const blockingQuestions = stringArray(raw["blockingQuestions"]);
  if (blockingQuestions === null)
    return { ok: false, error: "kit blockingQuestions is not a string array" };
  const lessons = raw["advisoryLessons"];
  if (!Array.isArray(lessons)) return { ok: false, error: "kit advisoryLessons is not an array" };
  const advisoryLessons = [];
  for (const item of lessons) {
    if (!isRecord(item) || item["advisory"] !== true || typeof item["summary"] !== "string") {
      return { ok: false, error: "kit advisoryLessons entry is not an advisory lesson" };
    }
    advisoryLessons.push({ summary: item["summary"] });
  }
  const constraints = raw["constraints"];
  if (!isRecord(constraints) || !Number.isInteger(constraints["timeoutMs"]) || constraints["timeoutMs"] <= 0 || !Number.isInteger(constraints["maxOutputBytes"]) || constraints["maxOutputBytes"] <= 0) {
    return { ok: false, error: "kit constraints are missing or not positive integers" };
  }
  const value = {
    schemaVersion: KIT_SCHEMA_VERSION,
    featureId,
    status,
    ...isTaskAction ? { taskId, phase } : {},
    requiredAction,
    verificationCommand,
    nextInvocation,
    blockingQuestions,
    advisoryLessons,
    constraints: {
      timeoutMs: constraints["timeoutMs"],
      maxOutputBytes: constraints["maxOutputBytes"]
    }
  };
  return { ok: true, value };
}
function kitPhaseArgv(mode, featureId, action2) {
  if (!KIT_ID_PATTERN.test(featureId)) return null;
  if (action2.featureId !== featureId) return null;
  switch (action2.requiredAction) {
    case "run.completed":
    case "review.start":
    case "review.collect":
    case "review.analyze":
    case "review.resolve":
    case "review.verify":
    case "human.clarification":
      return null;
    case "feature.start":
      return ["kit", mode, featureId, "start"];
    case "feature.verify":
      return ["kit", mode, featureId, "verify"];
    case "task.red":
    case "task.green":
    case "task.refactor": {
      const { taskId, phase } = action2;
      if (taskId === void 0 || phase === void 0 || !KIT_ID_PATTERN.test(taskId)) return null;
      return ["kit", mode, featureId, phase, taskId];
    }
  }
}
function kitDisposition(mode, featureId, action2) {
  if (!KIT_ID_PATTERN.test(featureId) || action2.featureId !== featureId) {
    return { kind: "refused", reason: `kit answer is for ${action2.featureId}, not ${featureId}` };
  }
  if (action2.requiredAction === "run.completed") return { kind: "done" };
  if (action2.requiredAction === "human.clarification") {
    if (action2.blockingQuestions.length === 0) {
      return {
        kind: "refused",
        reason: "kit holds the feature for a human but names no open question"
      };
    }
    return { kind: "held", questions: action2.blockingQuestions };
  }
  if (action2.requiredAction.startsWith("review.")) {
    return { kind: "review", invocation: action2.nextInvocation };
  }
  const argv = kitPhaseArgv(mode, featureId, action2);
  if (argv === null) {
    return {
      kind: "refused",
      reason: `${action2.requiredAction} has no command the bridge can build`
    };
  }
  return { kind: "drive", argv };
}
function kitOrchestrationArgv(mode, featureId) {
  if (!KIT_ID_PATTERN.test(featureId)) return null;
  return ["kit", mode, featureId, "run"];
}
function executesVerification(action2) {
  return action2.requiredAction.startsWith("task.") || action2.requiredAction === "feature.verify";
}
function deniedPlanCommands(planText) {
  let plan;
  try {
    plan = JSON.parse(planText);
  } catch {
    return {
      ok: false,
      error: "plan.json is not valid JSON, so its verification commands cannot be checked"
    };
  }
  if (!isRecord(plan) || !Array.isArray(plan["tasks"])) {
    return {
      ok: false,
      error: "plan.json has no tasks list, so its verification commands cannot be checked"
    };
  }
  const problems = [];
  for (const task of plan["tasks"]) {
    if (!isRecord(task) || typeof task["id"] !== "string") {
      return { ok: false, error: "plan.json has a task without an id" };
    }
    const verification = task["verification"];
    const command = isRecord(verification) ? stringArray(verification["command"]) : null;
    if (command === null) {
      problems.push(`${task["id"]}: no verification command`);
      continue;
    }
    const decision = decideProcess(command);
    if (decision.kind !== "allow") problems.push(`${task["id"]}: ${decision.reason}`);
  }
  return { ok: true, value: problems };
}
function parseKitVersion(output) {
  const match = /(\d+\.\d+\.\d+)/.exec(output);
  return match?.[1] ?? null;
}
function renderKitAction(action2, mode) {
  const where = action2.taskId !== void 0 && action2.phase !== void 0 ? `${action2.taskId} ${action2.phase}` : action2.requiredAction;
  const lines = [`${mode} run ${action2.featureId} (${action2.status}): ${where}`];
  if (action2.requiredAction !== "run.completed") lines.push(`Next: ${action2.nextInvocation}`);
  if (action2.verificationCommand.length > 0) {
    lines.push(`Checks with: ${action2.verificationCommand.join(" ")}`);
  }
  for (const question of action2.blockingQuestions) lines.push(`Waiting on a human: ${question}`);
  return lines.join("\n");
}

// packages/core/src/rfe-live.ts
var KIT_CODE_MIN_VERSION = "1.14.0";
var KIT_ORCHESTRATE_MIN_VERSION = "2.14.0";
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

// mods/workflow-conductor/src/kit-run.ts
function kitModeOf(workflow) {
  return Object.hasOwn(KIT_BACKED_WORKFLOWS, workflow) ? KIT_BACKED_WORKFLOWS[workflow] : void 0;
}
var KIT_INSTALL_HINT = "the Agentic SDLC Kit is not installed or not on PATH. Install it with `npm install -g @agentic-sdlc-kit/cli`, then try again.";
var TAIL_CHARS = 600;
function tail(text) {
  const trimmed = text.trim();
  return trimmed.length > TAIL_CHARS ? `…${trimmed.slice(-TAIL_CHARS)}` : trimmed;
}
async function safeLaunch(launch, argv) {
  try {
    return await launch(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { exitCode: 1, stdout: "", stderr: `launch failed: ${message}` };
  }
}
async function kitAvailable(launch) {
  const result = await safeLaunch(launch, ["kit", "--version"]);
  return result.exitCode === 0 && parseKitVersion(result.stdout) !== null;
}
async function kitNext(launch, featureId) {
  if (!KIT_ID_PATTERN.test(featureId))
    return { ok: false, message: `not a valid run id: ${featureId}` };
  const result = await safeLaunch(launch, ["kit", "next", featureId, "--json"]);
  if (result.exitCode === 3) return { ok: false, message: tail(result.stderr) || "kit is blocked" };
  if (result.exitCode !== 0) {
    return {
      ok: false,
      message: `kit next failed (exit ${result.exitCode}): ${tail(result.stderr || result.stdout)}`
    };
  }
  const parsed = parseKitNextAction(result.stdout);
  if (!parsed.ok) return { ok: false, message: `kit output refused: ${parsed.error}` };
  if (parsed.value.featureId !== featureId) {
    return {
      ok: false,
      message: `kit output refused: it answered for ${parsed.value.featureId}, not ${featureId}`
    };
  }
  return { ok: true, action: parsed.value };
}
async function planRefusal(readFile, featureId) {
  let text;
  try {
    text = await readFile(`docs/plans/${featureId}/plan.json`);
  } catch {
    return `workflow-conductor refused: docs/plans/${featureId}/plan.json cannot be read, so its verification commands cannot be checked. Plans written as PLAN.md alone are not checked yet.`;
  }
  const checked = deniedPlanCommands(text);
  if (!checked.ok) return `workflow-conductor refused: ${checked.error}.`;
  if (checked.value.length > 0) {
    return `workflow-conductor refused: the plan's verification commands are not allowed:
${checked.value.map((line) => `  ${line}`).join("\n")}`;
  }
  return null;
}
async function startKitRun(launch, workflow, featureId) {
  const mode = kitModeOf(workflow);
  if (mode === void 0)
    return { text: `${workflow} is not a kit-backed workflow.`, started: null };
  if (!KIT_ID_PATTERN.test(featureId)) {
    return {
      text: `Usage: /workflow start <workflow> <id>. ${featureId} is not a valid id.`,
      started: null
    };
  }
  const result = await safeLaunch(launch, ["kit", mode, featureId, "start"]);
  if (result.exitCode !== 0) {
    return {
      text: `kit ${mode} start failed (exit ${result.exitCode}): ${tail(result.stderr || result.stdout)}`,
      started: null
    };
  }
  return {
    text: tail(result.stdout) || `Started ${mode} run ${featureId}.`,
    started: { workflow, featureId }
  };
}
function notDriven(action2, decision) {
  switch (decision.kind) {
    case "refused":
      return `workflow-conductor refused: ${decision.reason}.`;
    case "done":
      return `${action2.requiredAction} has no command to run.`;
    case "held":
      return [
        `${action2.featureId} is held until a human answers these questions:`,
        ...decision.questions.map((question) => `  ${question}`),
        `Answer them with: ${action2.nextInvocation}`
      ].join("\n");
    case "review":
      return [
        `${action2.requiredAction} is a review step. The bridge does not run review commands.`,
        `Run it with the kit: ${decision.invocation}`,
        "Nothing is approved until the kit records a passed review."
      ].join("\n");
  }
}
async function runKitPhase(launch, readFile, mode, action2) {
  const decision = kitDisposition(mode, action2.featureId, action2);
  if (decision.kind !== "drive") return { ok: false, text: notDriven(action2, decision) };
  const argv = decision.argv;
  if (executesVerification(action2)) {
    const refusal = await planRefusal(readFile, action2.featureId);
    if (refusal !== null) return { ok: false, text: refusal };
  }
  const result = await safeLaunch(launch, argv);
  const header2 = `${argv.join(" ")} -> exit ${result.exitCode}`;
  const body = tail(result.stdout || result.stderr);
  return { ok: result.exitCode === 0, text: body === "" ? header2 : `${header2}
${body}` };
}
async function runKitOrchestration(launch, readFile, mode, featureId) {
  const argv = kitOrchestrationArgv(mode, featureId);
  if (argv === null) return { ok: false, text: `${featureId} is not a valid run id.` };
  const refusal = await planRefusal(readFile, featureId);
  if (refusal !== null) return { ok: false, text: refusal };
  const result = await safeLaunch(launch, argv);
  const header2 = result.exitCode === 3 ? `${argv.join(" ")} -> blocked (exit 3)` : `${argv.join(" ")} -> exit ${result.exitCode}`;
  const body = tail(result.stdout || result.stderr);
  return { ok: result.exitCode === 0, text: body === "" ? header2 : `${header2}
${body}` };
}
async function kitRoute(launch, request) {
  if (request.trim().length === 0) {
    return { ok: false, message: "a request is required" };
  }
  const result = await safeLaunch(launch, ["kit", "work", "route", request, "--json"]);
  if (result.exitCode !== 0) {
    return {
      ok: false,
      message: `kit work route failed (exit ${result.exitCode}): ${tail(result.stderr || result.stdout)}`
    };
  }
  try {
    const parsed = JSON.parse(result.stdout);
    return { ok: true, route: parsed };
  } catch {
    return { ok: false, message: "kit work route did not print JSON" };
  }
}
async function kitOrchestrate(launch, request) {
  if (request.trim().length === 0) {
    return { ok: false, message: "a request is required" };
  }
  const version = await safeLaunch(launch, kitVersionArgv());
  const check = checkKitVersion(
    version.exitCode,
    version.stdout,
    KIT_ORCHESTRATE_MIN_VERSION,
    "kit work orchestrate"
  );
  if (check.status !== "ok") return { ok: false, message: check.message };
  const result = await safeLaunch(launch, ["kit", "work", "orchestrate", request, "--json"]);
  if (result.exitCode !== 0) {
    return {
      ok: false,
      message: `kit work orchestrate failed (exit ${result.exitCode}): ${tail(result.stderr || result.stdout)}`
    };
  }
  try {
    const parsed = JSON.parse(result.stdout);
    return { ok: true, result: parsed };
  } catch {
    return { ok: false, message: "kit work orchestrate did not print JSON" };
  }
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
var STATUSES2 = {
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
  return STATUSES2[status] ?? NEUTRAL;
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

// mods/workflow-conductor/src/register.tsx
var PANE = "workflow-conductor";
var KIT_KEY = "kitRun";
var IDLE = {
  active: false,
  workflow: "",
  task: "",
  stage: "",
  status: "none",
  blockers: [],
  source: "kit"
};
var conductor = atom({ plugin: "workflow-conductor", key: "conductor" }, IDLE, {
  shape: "conductor-1"
});
async function loadKitRun($) {
  const value = await $.store.get(KIT_KEY);
  if (typeof value !== "object" || value === null) return null;
  const { workflow, featureId } = value;
  if (typeof workflow !== "string" || kitModeOf(workflow) === void 0) return null;
  if (typeof featureId !== "string" || !KIT_ID_PATTERN.test(featureId)) return null;
  return { workflow, featureId };
}
function kitLaunch($) {
  return async (argv) => {
    const res = await $.process.run([...argv]);
    return { exitCode: res.exitCode ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
  };
}
function kitReadFile($) {
  return (path) => $.fs.read(path);
}
async function currentKit($, featureId) {
  const state = await kitNext(kitLaunch($), featureId);
  if (state.ok) return state;
  if (await kitAvailable(kitLaunch($))) return state;
  return { ok: false, message: `workflow-conductor refused: ${KIT_INSTALL_HINT}` };
}
async function publishKit($, workflow, featureId, state) {
  await update($, conductor, () => {
    if (!state.ok) {
      return {
        active: true,
        workflow,
        task: featureId,
        stage: "",
        status: "active",
        blockers: [state.message],
        source: "kit"
      };
    }
    const action2 = state.action;
    const completed = action2.requiredAction === "run.completed";
    return {
      active: !completed,
      workflow,
      task: featureId,
      stage: action2.taskId !== void 0 ? `${action2.taskId} ${action2.phase ?? ""}`.trim() : action2.requiredAction,
      status: completed ? "completed" : "active",
      blockers: [...action2.blockingQuestions],
      source: "kit"
    };
  });
}
async function startKitWorkflow($, rest, stored) {
  const [workflow = "", ...idParts] = rest;
  const featureId = idParts.join("-");
  if (stored !== null) {
    const current = await currentKit($, stored.featureId);
    if (current.ok && current.action.requiredAction !== "run.completed") {
      return `Kit run ${stored.featureId} is active. Advance it, or let it complete, before starting another.`;
    }
  }
  if (!await kitAvailable(kitLaunch($))) return `workflow-conductor refused: ${KIT_INSTALL_HINT}`;
  const started = await startKitRun(kitLaunch($), workflow, featureId);
  if (started.started === null) return started.text;
  await $.store.set(KIT_KEY, started.started);
  const state = await currentKit($, featureId);
  await publishKit($, workflow, featureId, state);
  return state.ok ? `${started.text}
${renderKitAction(state.action, kitModeOf(workflow) ?? "feature")}` : `${started.text}
${state.message}`;
}
async function kitStatus($, stored) {
  const mode = kitModeOf(stored.workflow) ?? "feature";
  const state = await currentKit($, stored.featureId);
  await publishKit($, stored.workflow, stored.featureId, state);
  return state.ok ? renderKitAction(state.action, mode) : state.message;
}
async function kitAdvance($, stored, rest) {
  if (rest.length > 0) return "A kit run advances by itself. Run /workflow advance with no target.";
  const state = await currentKit($, stored.featureId);
  if (!state.ok) return state.message;
  if (state.action.requiredAction === "run.completed")
    return `Kit run ${stored.featureId} is complete.`;
  const mode = kitModeOf(stored.workflow) ?? "feature";
  const outcome = await runKitPhase(kitLaunch($), kitReadFile($), mode, state.action);
  const after = await currentKit($, stored.featureId);
  await publishKit($, stored.workflow, stored.featureId, after);
  const verdict = outcome.ok ? "" : "\nThe phase did not pass. Fix the work and advance again.";
  return `${outcome.text}${verdict}
${after.ok ? renderKitAction(after.action, mode) : after.message}`;
}
async function kitRunLoop($, stored) {
  const state = await currentKit($, stored.featureId);
  if (!state.ok) return state.message;
  if (state.action.requiredAction === "run.completed")
    return `Kit run ${stored.featureId} is complete.`;
  const mode = kitModeOf(stored.workflow) ?? "feature";
  const outcome = await runKitOrchestration(kitLaunch($), kitReadFile($), mode, stored.featureId);
  const after = await currentKit($, stored.featureId);
  await publishKit($, stored.workflow, stored.featureId, after);
  return `${outcome.text}
${after.ok ? renderKitAction(after.action, mode) : after.message}`;
}
async function kitSubcommand($, stored, subcommand, rest) {
  if (subcommand === "status") return kitStatus($, stored);
  if (subcommand === "advance") return kitAdvance($, stored, rest);
  if (subcommand === "run") return kitRunLoop($, stored);
  if (subcommand === "defer") {
    return "A kit run has no deferrals: the kit's evidence gate decides when a phase passes.";
  }
  if (subcommand === "cancel") {
    return "A kit run cannot be cancelled from here. This mod keeps only a pointer to the run; the kit owns its state.";
  }
  if (subcommand === "start") {
    return `Kit run ${stored.featureId} is active. Advance it, or let it complete, before starting another.`;
  }
  return "Usage: /workflow status|advance|run for a kit run, or start <workflow> <id>, route <request>, orchestrate <request>.";
}
async function appendArtifact($, task, file, text) {
  const path = stateRelativePath(`tasks/${task}/${file}`);
  let existing;
  try {
    existing = await $.fs.read(path);
  } catch {
    existing = `# ${file}

Task: ${task}
`;
  }
  await $.fs.write(path, `${existing}
${text}
`);
}
function unknownWorkflowText() {
  return `Unknown workflow. Available: ${Object.keys(KIT_BACKED_WORKFLOWS).join(", ")}, or /workflow route <request> for any other work kind.`;
}
async function routeText($, rest) {
  const request = rest.join(" ").trim();
  if (request === "") return "Usage: /workflow route <request>";
  const state = await kitRoute(kitLaunch($), request);
  if (!state.ok) return state.message;
  const route = state.route;
  const lines = ["Work route (from the Agentic SDLC Kit):"];
  if (route.kinds) {
    lines.push("Kinds: " + route.kinds.map((k) => `${k.kind} (${k.confidence})`).join(", "));
  }
  if (route.maturity) lines.push("Maturity: " + route.maturity);
  if (route.verification) lines.push("Verification: " + route.verification);
  if (route.governedRun) lines.push("Governed run: " + route.governedRun);
  if (route.recipe && route.recipe.length > 0) {
    lines.push("", "Recipe:");
    route.recipe.forEach((step, index) => lines.push(`  ${index + 1}. ${step}`));
  }
  if (route.capabilities && route.capabilities.length > 0) {
    lines.push("", "Capabilities:");
    for (const capability of route.capabilities) {
      lines.push(`  ${capability.available ? "✓" : "✗"} ${capability.id}`);
    }
  }
  if (route.limitations && route.limitations.length > 0) {
    lines.push("", "Limitations:");
    for (const limitation of route.limitations) lines.push(`  - ${limitation}`);
  }
  return lines.join("\n");
}
function formatLimitation(item) {
  if (typeof item === "string") return item;
  const text = item.description ?? "unspecified limitation";
  return item.impact && item.impact !== "none" ? `${text} (${item.impact})` : text;
}
async function orchestrateText($, rest) {
  const request = rest.join(" ").trim();
  if (request === "") return "Usage: /workflow orchestrate <request>";
  const state = await kitOrchestrate(kitLaunch($), request);
  if (!state.ok) return state.message;
  const result = state.result;
  const lines = ["=== Universal Work Orchestration ===", ""];
  const primary = result.intent?.primary;
  if (primary) {
    lines.push(`Intent: ${primary.kind ?? ""} (${((primary.confidence ?? 0) * 100).toFixed(0)}%)`);
  }
  if (result.intent?.desiredMaturity) lines.push("Maturity: " + result.intent.desiredMaturity);
  if (result.intent?.autonomyCeiling)
    lines.push("Autonomy ceiling: " + result.intent.autonomyCeiling);
  if (result.intent?.riskCeiling) lines.push("Risk ceiling: " + result.intent.riskCeiling);
  lines.push("", "Context:");
  lines.push("  Artifacts: " + (result.context?.existingArtifacts?.length ?? 0));
  lines.push("  Capabilities: " + (result.context?.selectedCapabilities?.length ?? 0));
  const limitations = result.context?.limitations ?? [];
  lines.push("  Limitations: " + limitations.length);
  for (const limitation of limitations) lines.push("    - " + formatLimitation(limitation));
  lines.push("", "Plan:");
  const tasks = result.plan?.tasks ?? [];
  lines.push("  Tasks: " + tasks.length);
  for (const task of tasks) lines.push(`    - ${task.id}: ${task.description ?? task.title ?? ""}`);
  return lines.join("\n");
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "workflow",
      description: "Delivery workflow: /workflow start|status|advance|run|route|orchestrate"
    });
    await registerCommand($, {
      name: "record",
      description: "Append to a task artifact: /record <file.md> <text>"
    });
    await registerCommand($, {
      name: "decision",
      description: "Record a decision: /decision <title> | <decision> | <consequences>"
    });
    return next(e);
  });
  on("command.run", { command: "workflow" }, async ($, e) => {
    const [subcommand = "status", ...rest] = e.args.trim().split(/\s+/).filter((word) => word.length > 0);
    const stored = await loadKitRun($);
    if (subcommand === "start") {
      if (kitModeOf(rest[0] ?? "") === void 0) return { text: unknownWorkflowText() };
      return { text: await startKitWorkflow($, rest, stored) };
    }
    if (subcommand === "route") {
      return { text: await routeText($, rest) };
    }
    if (subcommand === "orchestrate") {
      return { text: await orchestrateText($, rest) };
    }
    if (stored === null) {
      return { text: "No workflow is running. Use /workflow start <workflow> <id>." };
    }
    return { text: await kitSubcommand($, stored, subcommand, rest) };
  });
  on("command.run", { command: "record" }, async ($, e) => {
    const stored = await loadKitRun($);
    if (stored === null) return { text: "No task is running." };
    const [file = "", ...rest] = e.args.trim().split(/\s+/);
    const text = rest.join(" ").trim();
    if (!/^[a-z0-9-]+\.md$/.test(file) || text === "")
      return { text: "Usage: /record <name.md> <text>" };
    await appendArtifact($, stored.featureId, file, truncate(text, 4e3));
    return { text: `Recorded in ${file}.` };
  });
  on("command.run", { command: "decision" }, async ($, e) => {
    const stored = await loadKitRun($);
    if (stored === null) return { text: "No task is running." };
    const [title = "", decision = "", consequences = ""] = e.args.split("|").map((part) => part.trim());
    if (title === "" || decision === "")
      return { text: "Usage: /decision <title> | <decision> | <consequences>" };
    const at = new Date(await $.clock.now()).toISOString();
    await appendArtifact(
      $,
      stored.featureId,
      "decision-log.md",
      `## ${truncate(title, 200)}

- Recorded: ${at}
- Decision: ${truncate(decision, 1e3)}
- Consequences: ${truncate(consequences, 1e3)}`
    );
    return { text: "Decision recorded in decision-log.md." };
  });
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const current = await read($, conductor);
    if (!current.active) return next(e);
    const isBlocked = current.blockers.length > 0;
    return band($.ui.resolve(e), "workflow", [
      { text: `${current.workflow} · ${current.task}`, tone: "claude", bold: true },
      { text: current.stage === "" ? "awaiting kit" : `stage ${current.stage}` },
      isBlocked ? { text: `✗ blocked: ${current.blockers[0]}`, tone: "error" } : { text: "✓ ready to advance", tone: "success" }
    ]);
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const { Box, Text } = kit;
    const current = await read($, conductor);
    if (current.workflow === "")
      return empty(kit, "No workflow is running.", "/workflow start <workflow> <id>");
    const isDone = current.status === "completed";
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
      title: `Workflow ${current.workflow}`,
      meta: current.task,
      badge: chip(
        kit,
        current.status,
        current.blockers.length > 0 ? verdictLook("BLOCKED") : statusLook(isDone ? "completed" : "running")
      )
    }), /* @__PURE__ */ h(Text, { dimColor: true }, current.stage === "" ? "Waiting on the kit." : `Kit stage: ${current.stage}`), current.blockers.length === 0 ? null : /* @__PURE__ */ h(Box, { flexDirection: "column", marginTop: 1 }, current.blockers.map(
      (item) => card(kit, { key: item, title: "Blocked", look: verdictLook("FAIL"), lines: [item] })
    )));
  });
}
export {
  register
};

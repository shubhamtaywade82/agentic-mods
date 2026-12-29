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
var DEFAULT_PROTECTED_GLOBS = [
  "**/.env",
  "**/.env.*",
  "**/*.pem",
  "**/*.key",
  "**/*.p12",
  "**/*.pfx",
  "**/*.keystore",
  "**/id_rsa",
  "**/id_rsa.*",
  "**/id_ed25519",
  "**/id_ed25519.*",
  "**/.npmrc",
  "**/.netrc",
  "**/credentials",
  "**/credentials.*"
];
var DEFAULT_PROTECTED_EXCEPTIONS = [
  "**/.env.example",
  "**/.env.sample",
  "**/.env.template"
];

// packages/core/src/classify.ts
var CHECKS = ["build", "test", "lint", "typecheck", "security"];
function isCheckName(value) {
  return typeof value === "string" && CHECKS.includes(value);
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

// packages/core/src/firewall-allowances.ts
var ALLOWANCE_KEYS = ["allowHosts", "allowProcesses", "allowEnv", "allowSockets"];
var ALLOWANCE_SETTING = 'pluginConfigs["mod-firewall@agentic-mods"].options';

// packages/core/src/util.ts
function errorMessage(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "unknown error";
}
function isJsonObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
var GUARD_TIERS = [
  "preview-only",
  "button",
  "typed-code",
  "always-block"
];
function defaultConfig() {
  return {
    guard: {
      confirmTier: "button",
      protectedPaths: [...DEFAULT_PROTECTED_GLOBS],
      protectedExceptions: [...DEFAULT_PROTECTED_EXCEPTIONS]
    },
    evidence: {
      required: ["build", "test", "lint", "typecheck"],
      commands: {},
      maxAgeMinutes: 30,
      gateMode: "enforce",
      runTimeoutMs: 3e5,
      strength: { required: false }
    },
    contract: {
      objective: "",
      allowed: [],
      forbidden: [],
      mode: "warn"
    },
    architecture: {
      mode: "warn",
      layers: [],
      baselineFile: "architecture-baseline.json"
    },
    meter: {
      contextWarnPercent: 70,
      contextCriticalPercent: 90,
      costWarnUsd: 5,
      rateWarnPercent: 80
    },
    cache: {
      ttlSeconds: 300
    },
    firewall: {
      mode: "warn",
      allowHosts: [],
      allowProcesses: [],
      allowEnv: [],
      allowSockets: []
    }
  };
}
function parseConfig(input) {
  const errors = [];
  const value = defaultConfig();
  if (input === void 0) return { value, errors };
  if (!isJsonObject(input)) {
    errors.push("config must be a JSON object; defaults are in use");
    return { value, errors };
  }
  const section = (root, key) => {
    const found = root[key];
    if (found === void 0) return {};
    if (isJsonObject(found)) return found;
    errors.push(`${key} must be an object; defaults are in use`);
    return {};
  };
  const read = (source, scope, key, check, fallback) => {
    const candidate = source[key];
    if (candidate === void 0) return fallback;
    const checked = check(candidate);
    if (checked === void 0) {
      errors.push(`${scope}.${key} is invalid; default used`);
      return fallback;
    }
    return checked;
  };
  const asString = (candidate) => typeof candidate === "string" ? candidate : void 0;
  const asPositive = (candidate) => typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0 ? candidate : void 0;
  const asStrings = (candidate) => Array.isArray(candidate) && candidate.every((item) => typeof item === "string") ? [...candidate] : void 0;
  const asMode = (candidate) => candidate === "observe" || candidate === "warn" || candidate === "enforce" ? candidate : void 0;
  const tighten = (from, name, fallback) => {
    const mode = read(from, name, "mode", asMode, fallback);
    if (mode !== "observe" || fallback === "observe") return mode;
    errors.push(`${name}.mode "observe" is ignored: a repository may only tighten it`);
    return fallback;
  };
  const asTier = (candidate) => GUARD_TIERS.find((tier) => tier === candidate);
  const guard = section(input, "guard");
  value.guard.confirmTier = read(guard, "guard", "confirmTier", asTier, value.guard.confirmTier);
  value.guard.protectedPaths = read(
    guard,
    "guard",
    "protectedPaths",
    asStrings,
    value.guard.protectedPaths
  );
  value.guard.protectedExceptions = read(
    guard,
    "guard",
    "protectedExceptions",
    asStrings,
    value.guard.protectedExceptions
  );
  const evidence = section(input, "evidence");
  value.evidence.required = read(
    evidence,
    "evidence",
    "required",
    (candidate) => {
      if (!Array.isArray(candidate) || !candidate.every(isCheckName)) return void 0;
      return candidate.filter(isCheckName);
    },
    value.evidence.required
  );
  value.evidence.maxAgeMinutes = read(
    evidence,
    "evidence",
    "maxAgeMinutes",
    asPositive,
    value.evidence.maxAgeMinutes
  );
  const oldestAllowed = defaultConfig().evidence.maxAgeMinutes;
  if (value.evidence.maxAgeMinutes > oldestAllowed) {
    errors.push(`evidence.maxAgeMinutes may only lower the default; ${oldestAllowed} is in use`);
    value.evidence.maxAgeMinutes = oldestAllowed;
  }
  value.evidence.gateMode = read(evidence, "evidence", "gateMode", asMode, value.evidence.gateMode);
  value.evidence.runTimeoutMs = read(
    evidence,
    "evidence",
    "runTimeoutMs",
    asPositive,
    value.evidence.runTimeoutMs
  );
  const strength = section(evidence, "strength");
  value.evidence.strength.required = read(
    strength,
    "evidence.strength",
    "required",
    (candidate) => typeof candidate === "boolean" ? candidate : void 0,
    value.evidence.strength.required
  );
  const commands = section(evidence, "commands");
  value.evidence.commands = parseCommands(commands, errors);
  const contract = section(input, "contract");
  value.contract.objective = read(contract, "contract", "objective", asString, "");
  value.contract.allowed = read(contract, "contract", "allowed", asStrings, []);
  value.contract.forbidden = read(contract, "contract", "forbidden", asStrings, []);
  value.contract.mode = tighten(contract, "contract", value.contract.mode);
  const architecture = section(input, "architecture");
  value.architecture.mode = tighten(architecture, "architecture", value.architecture.mode);
  value.architecture.layers = parseLayers(architecture, errors);
  value.architecture.baselineFile = read(
    architecture,
    "architecture",
    "baselineFile",
    asString,
    value.architecture.baselineFile
  );
  const meter = section(input, "meter");
  value.meter.contextWarnPercent = read(
    meter,
    "meter",
    "contextWarnPercent",
    asPositive,
    value.meter.contextWarnPercent
  );
  value.meter.contextCriticalPercent = read(
    meter,
    "meter",
    "contextCriticalPercent",
    asPositive,
    value.meter.contextCriticalPercent
  );
  value.meter.costWarnUsd = read(meter, "meter", "costWarnUsd", asPositive, value.meter.costWarnUsd);
  value.meter.rateWarnPercent = read(
    meter,
    "meter",
    "rateWarnPercent",
    asPositive,
    value.meter.rateWarnPercent
  );
  const cache = section(input, "cache");
  value.cache.ttlSeconds = read(cache, "cache", "ttlSeconds", asPositive, value.cache.ttlSeconds);
  const firewall = section(input, "firewall");
  value.firewall.mode = tighten(firewall, "firewall", value.firewall.mode);
  for (const key of ALLOWANCE_KEYS) {
    const listed = firewall[key];
    if (listed === void 0 || Array.isArray(listed) && listed.length === 0) continue;
    errors.push(
      `firewall.${key} in repository config is ignored: add it to your own Claude settings, under ${ALLOWANCE_SETTING}`
    );
  }
  return { value, errors };
}
function parseCommands(commands, errors) {
  const out = {};
  for (const key of Object.keys(commands)) {
    if (!isCheckName(key)) {
      errors.push(`evidence.commands.${key} is not a check (${CHECKS.join(", ")})`);
      continue;
    }
    const list = commands[key];
    const valid = Array.isArray(list) && list.every(
      (argv) => Array.isArray(argv) && argv.length > 0 && argv.every((item) => typeof item === "string" && item.length > 0)
    );
    if (!valid) {
      errors.push(`evidence.commands.${key} must be a list of argv arrays; check skipped`);
      continue;
    }
    out[key] = list.map((argv) => [...argv]);
  }
  return out;
}
function parseLayers(architecture, errors) {
  const raw = architecture["layers"];
  if (raw === void 0) return [];
  if (!Array.isArray(raw)) {
    errors.push("architecture.layers must be a list; no layers in use");
    return [];
  }
  const layers = [];
  for (const item of raw) {
    if (!isJsonObject(item) || typeof item["name"] !== "string" || !Array.isArray(item["paths"]) || !item["paths"].every((path) => typeof path === "string") || !Array.isArray(item["mayDependOn"]) || !item["mayDependOn"].every((name) => typeof name === "string")) {
      errors.push("architecture.layers entry is invalid; entry skipped");
      continue;
    }
    layers.push({
      name: item["name"],
      paths: [...item["paths"]],
      mayDependOn: [...item["mayDependOn"]]
    });
  }
  return layers;
}
var CONFIG_PATH = `${STATE_DIR}/config.json`;
async function loadConfig(read) {
  let text;
  try {
    text = await read(CONFIG_PATH);
  } catch {
    return parseConfig(void 0);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      value: defaultConfig(),
      errors: [`${CONFIG_PATH} is not valid JSON; defaults are in use`]
    };
  }
  return parseConfig(parsed);
}

// packages/core/src/hash.ts
var encoder = new TextEncoder();

// packages/core/src/verify.ts
function configuredChecks(config) {
  return CHECKS.filter((name) => selectCheck(config, name).ok);
}
function selectCheck(config, requested) {
  const name = requested.trim();
  if (!isCheckName(name)) {
    return { ok: false, reason: `unknown check "${name}". Checks: ${CHECKS.join(", ")}` };
  }
  const commands = config.evidence.commands[name] ?? [];
  if (commands.length === 0) {
    return {
      ok: false,
      reason: `no command is declared for ${name}. Add one under evidence.commands in .agentic-mods/config.json.`
    };
  }
  for (const argv of commands) {
    const decision = decideProcess(argv);
    if (decision.kind !== "allow") {
      return { ok: false, reason: `${name}: declared command refused. ${decision.reason}` };
    }
  }
  return { ok: true, name, commands };
}
async function runSelectedCheck(selection, exec) {
  const steps = [];
  for (const argv of selection.commands) {
    let result;
    try {
      result = await exec(argv);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result = { exitCode: 1, output: `launch failed: ${message}` };
    }
    steps.push({ argv, exitCode: result.exitCode, tail: result.output.trim().slice(-200) });
    if (result.exitCode !== 0) break;
  }
  const passed = steps.length === selection.commands.length && steps.every((step) => step.exitCode === 0);
  return { name: selection.name, passed, steps, declared: selection.commands.length };
}
function renderCheckRun(run) {
  const lines = [`verify ${run.name}: ${run.passed ? "PASS" : "FAIL"}`];
  for (const step of run.steps) {
    const mark = step.exitCode === 0 ? "✓" : "✗";
    lines.push(`  ${mark} ${step.argv.join(" ")}  (exit ${step.exitCode})`);
  }
  const notRun = run.declared - run.steps.length;
  if (notRun > 0) lines.push(`  ${notRun} declared command(s) not run after the failure`);
  const failed = run.steps.find((step) => step.exitCode !== 0);
  if (failed !== void 0 && failed.tail !== "") lines.push(`  output: ${failed.tail}`);
  return lines.join("\n");
}
function renderCheckRuns(runs2) {
  if (runs2.length === 0) return "verify: no runs this session.";
  const passed = runs2.filter((run) => run.passed).length;
  return [
    "verify session status:",
    `  runs: ${runs2.length} (passed ${passed}, failed ${runs2.length - passed})`,
    ...runs2.map((run) => `  ${run.passed ? "✓" : "✗"} ${run.name}`)
  ].join("\n");
}

// mods/verify/src/register.tsx
var MAX_TIMEOUT_MS = 6e5;
var runs = [];
function strField(e, key) {
  if (typeof e !== "object" || e === null) return void 0;
  const v = e[key];
  return typeof v === "string" ? v : void 0;
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "verify-run",
      description: "Run a check declared under evidence.commands and pass only when every command exits 0: /verify-run <check>"
    });
    await registerCommand($, {
      name: "verify-status",
      description: "Show the outcomes of every verify-run this session"
    });
    runs.length = 0;
    return next(e);
  });
  on("command.run", { command: "verify-run" }, async ($, e) => {
    const config = (await loadConfig((path) => $.fs.read(path))).value;
    const requested = strField(e, "args") ?? "";
    if (requested.trim() === "") {
      const names = configuredChecks(config);
      return {
        text: names.length === 0 ? "usage: /verify-run <check>. No check can run: declare commands under evidence.commands in .agentic-mods/config.json." : `usage: /verify-run <check>. Declared checks: ${names.join(", ")}`
      };
    }
    const selection = selectCheck(config, requested);
    if (!selection.ok) return { text: `verify: ${selection.reason}` };
    const timeoutMs = Math.min(config.evidence.runTimeoutMs, MAX_TIMEOUT_MS);
    const run = await runSelectedCheck(selection, async (argv) => {
      const res = await $.process.run([...argv], { timeoutMs });
      return { exitCode: res.exitCode ?? 1, output: `${res.stdout ?? ""}${res.stderr ?? ""}` };
    });
    runs.push(run);
    return { text: renderCheckRun(run) };
  });
  on("command.run", { command: "verify-status" }, async () => {
    return { text: renderCheckRuns(runs) };
  });
}
export {
  register
};

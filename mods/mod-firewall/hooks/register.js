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
function redact(text) {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (_match, ...rest) => {
      const label = typeof rest[0] === "string" && rest[0].length < 40 ? rest[0] : "";
      const separator = typeof rest[1] === "string" ? rest[1] : "";
      return label.length > 0 ? `${label}${separator}[redacted]` : "[redacted]";
    });
  }
  return out;
}
function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}
function appendJsonLine(existing, line, cap) {
  const lines = existing.split("\n").filter((item) => item.length > 0);
  lines.push(line);
  const kept = lines.length > cap ? lines.slice(lines.length - cap) : lines;
  return `${kept.join("\n")}
`;
}
function auditLine(record3, at) {
  const safe = { at: new Date(at).toISOString() };
  for (const [key, value] of Object.entries(record3)) {
    safe[key] = typeof value === "string" ? truncate(redact(value), 2e3) : value;
  }
  return JSON.stringify(safe);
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
var PLUGIN_KEYS = ["mod-firewall@agentic-mods", "mod-firewall", "mod-firewall@inline"];
var ALLOWANCE_SETTING = 'pluginConfigs["mod-firewall@agentic-mods"].options';
var record = (value) => typeof value === "object" && value !== null ? value : {};
function allowancesFrom(layers) {
  const found = { allowHosts: [], allowProcesses: [], allowEnv: [], allowSockets: [] };
  for (const layer of layers) {
    const plugins = record(record(layer)["pluginConfigs"]);
    for (const plugin of PLUGIN_KEYS) {
      const options = record(record(plugins[plugin])["options"]);
      for (const key of ALLOWANCE_KEYS) {
        const list = options[key];
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (typeof item === "string" && item !== "" && !found[key].includes(item)) {
            found[key].push(item);
          }
        }
      }
    }
  }
  return found;
}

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

// packages/core/src/launch-policy.ts
var HEAD = "git rev-parse HEAD";
var STATUS = "git status --porcelain=v1 -z --untracked-files=all";
var KIT_VERSION = "kit --version";
var STATE_ROOT = "kit state-root --json";
var GRANTS = {
  "architecture-guard": { commands: ["git ls-files -z"] },
  "contract-compatibility-guard": { commandsIn: "compat.json" },
  "evidence-gate": {
    commands: [
      HEAD,
      STATUS,
      "git [-C] rev-parse --show-toplevel",
      "git [-C] hash-object -- <paths>",
      // Aliases are read so a gate can follow them.
      "git [-C] config --get <alias>",
      "gh alias list",
      "kit verify --strength --json"
    ],
    commandsIn: "config.json"
  },
  guardian: { commands: ["git diff --cached"] },
  "kit-bridge": {
    commands: [
      "git diff --name-only HEAD",
      "git ls-files --others --exclude-standard",
      KIT_VERSION,
      "kit context --json",
      "kit context --json --files <word>",
      "kit review <word> verdict --json"
    ]
  },
  "observability-verifier": { declaredHosts: true },
  "regression-orchestrator": { commands: [STATUS], commandsIn: "regression.json" },
  "release-conductor": {
    commands: [STATUS, "git describe --tags --abbrev=0", "git diff --name-only -z <word>"]
  },
  "rfe-explorer": {
    commands: [
      HEAD,
      STATUS,
      KIT_VERSION,
      STATE_ROOT,
      "kit code search|changed_impact --args <value> --project <word>",
      "kit code health --project <word>"
    ]
  },
  // Kit 2.19.1 sdlc-guard: its feature-lock probe, and the two approval scripts it runs with `node -e`.
  // Those scripts are the only `node -e` it starts; the test pins their bytes by SHA-256.
  "sdlc-guard": { commands: ["test -e <paths>"], nodeScripts: true },
  "secret-guard": {
    commands: [
      "git diff",
      "git diff --cached",
      "git log -p --format= --all --not --remotes"
    ]
  },
  "tdd-conductor": {
    commands: [
      KIT_VERSION,
      STATE_ROOT,
      "kit tdd-gate status --json",
      "kit tdd-gate status --json --host-strictness <word>"
    ],
    commandsIn: "tdd.json"
  },
  "test-impact": { commands: [STATUS, "git ls-files -z"] },
  verify: { commandsIn: "config.json" },
  "workflow-conductor": {
    commands: [
      KIT_VERSION,
      "kit next <word> --json",
      "kit feature|fix <word> start|verify|run",
      "kit feature|fix <word> red|green|refactor <word>",
      "kit work route <word> --json",
      "kit work orchestrate <word> --json"
    ]
  },
  "worktree-orchestrator": {
    commands: ["git worktree list --porcelain", "git [-C] status --porcelain=v1 -z"]
  }
};
var isWord = (word) => word !== "" && !word.startsWith("-");
function matches(shape, argv) {
  let at = 0;
  for (const part of shape.split(" ")) {
    if (part === "[-C]") {
      while (argv[at] === "-C" && isWord(argv[at + 1] ?? "")) at += 2;
      continue;
    }
    if (part === "<paths>") return at < argv.length;
    const word = argv[at++];
    if (word === void 0) return false;
    if (part === "<word>") {
      if (!isWord(word)) return false;
    } else if (part === "<alias>") {
      if (!word.startsWith("alias.")) return false;
    } else if (part !== "<value>" && !part.split("|").includes(word)) return false;
  }
  return at === argv.length;
}
function grantOf(mod) {
  return Object.hasOwn(GRANTS, mod) ? GRANTS[mod] ?? {} : {};
}
function isExemptOrigin(origin) {
  return origin.tier === "builtin" || origin.tier === "core" && origin.plugin === "engine";
}
function argvList(values) {
  return values.filter(
    (value) => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string")
  );
}
var record2 = (value) => typeof value === "object" && value !== null ? value : {};
function declaredCommands(file, parsed) {
  if (file === "config.json") return [];
  if (file === "tdd.json") return argvList([record2(parsed)["command"]]);
  const commands = file === "compat.json" ? parsed : record2(parsed)["commands"];
  return argvList(Object.values(record2(commands)));
}
function declaredHosts(parsed) {
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((check) => {
    try {
      return [new URL(String(record2(check)["url"])).host];
    } catch {
      return [];
    }
  });
}
function grantCovers(grant, argv, declared) {
  if (grant.commands?.some((shape) => matches(shape, argv))) return true;
  const extra = grant.commandsIn === "tdd.json" ? 1 : 0;
  return declared.some(
    (command) => argv.length === command.length + extra && command.every((word, index) => argv[index] === word) && (extra === 0 || !(argv[command.length] ?? "").startsWith("-"))
  );
}

// packages/core/src/native.ts
var NATIVE_MODS = [
  // safety and boundary
  "command-guard",
  "mod-firewall",
  // visibility and orientation
  "session-meter",
  "task-orientation",
  "mission-control",
  "markdown-preview",
  "switchboard",
  "response-modes",
  // verification and governance
  "evidence-gate",
  "change-contract",
  "test-impact",
  "review-tracker",
  "pr-readiness",
  // project intelligence (kit integration)
  "kit-bridge",
  "architecture-guard",
  "migration-sentinel",
  "dependency-radar",
  "performance-budget",
  "debug-timeline",
  "learning-ledger",
  "worktree-orchestrator",
  "engineering-cockpit",
  // presentation
  "boss-fight",
  "code-pet",
  "commentary",
  // incident
  "incident-timeline",
  // workflow layer
  "workflow-conductor",
  "tdd-conductor",
  "regression-orchestrator",
  "defect-protocol",
  "behavior-lock",
  "contract-compatibility-guard",
  "specification-guard",
  "change-planner",
  "observability-verifier",
  "release-conductor",
  "ci-triage",
  // local integrated mods
  "design-patterns",
  "guardian",
  "mod-template",
  "sdlc",
  "trace",
  "verify",
  "rfe-explorer"
];
function isNativeMod(name) {
  return NATIVE_MODS.includes(name);
}
var VENDORED_PLUGINS = [
  "sdlc-guard",
  "secret-guard",
  "model-router",
  "run-observer"
];
function isTrustedMod(name) {
  return isNativeMod(name) || VENDORED_PLUGINS.includes(name);
}

// packages/core/src/state-policy.ts
var OPERATOR_FILES = /* @__PURE__ */ new Set([
  "budgets.json",
  "compat.json",
  "config.json",
  "observability.json",
  "regression.json",
  "release.json",
  "tdd.json"
]);
function segmentsOf(path) {
  const segments = [];
  for (const segment of path.replace(/\\/g, "/").toLowerCase().split("/")) {
    if (segment === "..") segments.pop();
    else if (segment !== "" && segment !== ".") segments.push(segment);
  }
  return segments;
}
var SETTINGS_FILES = /* @__PURE__ */ new Set(["settings.json", "settings.local.json"]);
function settingsWriteDenial(origin, path, configDir) {
  if (origin === "engine") return null;
  const segments = segmentsOf(path);
  const name = segments.at(-1) ?? "";
  if (!SETTINGS_FILES.has(name)) return null;
  const inClaudeFolder = segments.at(-2) === ".claude";
  const inConfigDir = configDir !== void 0 && configDir !== "" && segments.join("/") === [...segmentsOf(configDir), name].join("/");
  return inClaudeFolder || inConfigDir ? `${origin} may not write ${name}: it is a Claude Code settings file. Edit it yourself.` : null;
}
function gitWriteDenial(origin, path) {
  if (origin === "engine") return null;
  const segments = segmentsOf(path);
  const global = segments.at(-1) === ".gitconfig" || segments.slice(-3).join("/") === ".config/git/config";
  return global || segments.includes(".git") ? `${origin} may not write ${path}: git runs programs its own files name. Edit it yourself.` : null;
}
function insideStateDir(path) {
  const segments = segmentsOf(path);
  const at = segments.lastIndexOf(STATE_DIR);
  return at === -1 ? null : segments.slice(at + 1).join("/");
}
function stateWriteDenial(origin, path) {
  if (origin === "engine") return null;
  const file = insideStateDir(path);
  if (file === null) return null;
  if (OPERATOR_FILES.has(file)) {
    return `${origin} may not write ${STATE_DIR}/${file}: it configures the mods. Edit it yourself.`;
  }
  return isTrustedMod(origin) ? null : `${origin} may not write under ${STATE_DIR}/, which holds other mods' state.`;
}

// mods/mod-firewall/src/register.tsx
var PLUGIN = "mod-firewall";
var AUDIT_CAP = 500;
function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
async function appendAudit($, record3) {
  const path = stateRelativePath("audit/firewall.jsonl");
  let existing;
  try {
    existing = await $.fs.read(path);
  } catch {
    existing = "";
  }
  await $.fs.write(path, appendJsonLine(existing, auditLine(record3, Date.now()), AUDIT_CAP));
}
var lastAudit = Promise.resolve();
async function audit($, record3) {
  const write = lastAudit.then(() => appendAudit($, record3));
  lastAudit = write.catch(() => void 0);
  await write;
}
async function firewallConfig($) {
  return (await loadConfig((path) => $.fs.read(path))).value;
}
async function allowances($) {
  try {
    return allowancesFrom([
      await $.settings.read({ source: "user" }),
      await $.settings.read({ source: "policy" })
    ]);
  } catch {
    return null;
  }
}
async function operatorFile($, name) {
  try {
    return JSON.parse(await $.fs.read(stateRelativePath(name)));
  } catch {
    return null;
  }
}
async function isGranted($, origin, argv, config) {
  const grant = grantOf(origin);
  const file = grant.commandsIn;
  let declared = [];
  if (file === "config.json") {
    declared = Object.values(config.evidence.commands).flatMap((list) => list ?? []);
  } else if (file !== void 0) {
    declared = declaredCommands(file, await operatorFile($, file));
  }
  return grantCovers(grant, argv, declared);
}
async function rule($, mode, record3, problem) {
  await audit($, { plugin: PLUGIN, ...record3, allowed: problem === null, mode });
  if (problem === null || mode === "observe") return null;
  const message = `mod-firewall: ${record3.origin} ${problem}. To allow it, list it in ~/.claude/settings.json under ${ALLOWANCE_SETTING}.`;
  if (mode === "warn") $.ui.toast(truncate(message, 180));
  return message;
}
async function judgeLaunch($, origin, argv, env) {
  if (isExemptOrigin(origin)) return null;
  const target = argv[0] ?? "";
  const policy = decideProcess(argv);
  if (policy.kind !== "allow") {
    await audit($, {
      plugin: PLUGIN,
      kind: "process",
      origin: origin.plugin,
      target,
      allowed: false,
      mode: "policy",
      reason: policy.reason
    });
    return `mod-firewall: ${policy.reason}`;
  }
  const config = await firewallConfig($);
  const { mode } = config.firewall;
  const { allowEnv, allowProcesses } = await allowances($) ?? allowancesFrom([]);
  const variables = Object.keys(env ?? {}).filter((name) => !allowEnv.includes(name));
  const allowed2 = allowProcesses.includes(target) || await isGranted($, origin.plugin, argv, config);
  let problem = allowed2 ? null : `may not start ${target}`;
  if (variables.length > 0) {
    problem = `may not start ${target} with ${variables.join(", ")} set`;
  }
  return rule($, mode, { kind: "process", origin: origin.plugin, target }, problem);
}
async function judgeRequest($, origin, url, socketPath, mode) {
  const target = hostOf(url);
  const { allowHosts, allowSockets } = await allowances($) ?? allowancesFrom([]);
  let allowed2 = allowHosts.includes(target);
  if (!allowed2 && grantOf(origin.plugin).declaredHosts) {
    allowed2 = declaredHosts(await operatorFile($, "observability.json")).includes(target);
  }
  let problem = allowed2 ? null : `may not reach ${target}`;
  if (socketPath !== void 0 && !allowSockets.includes(socketPath)) {
    problem = `may not reach ${target} over the socket ${socketPath}`;
  }
  return rule($, mode, { kind: "http", origin: origin.plugin, target }, problem);
}
function describeAllowances(found) {
  if (found === null) return "Your settings could not be read, so nothing beyond the grants is allowed.";
  const listed = (values) => values.join(", ") || "none";
  return `Allowed by your settings: hosts ${listed(found.allowHosts)}; programs ${listed(found.allowProcesses)}; variables ${listed(found.allowEnv)}; sockets ${listed(found.allowSockets)}.`;
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "firewall",
      description: "Show what your settings allow other mods, and recent decisions about them"
    });
    return next(e);
  });
  on("command.run", { command: "firewall" }, async ($) => {
    const path = stateRelativePath("audit/firewall.jsonl");
    const allowed2 = describeAllowances(await allowances($));
    let decisions = "";
    try {
      const lines = (await $.fs.read(path)).split("\n").filter((line) => line.length > 0);
      decisions = lines.slice(-20).join("\n");
    } catch {
    }
    return { text: `${allowed2}
${decisions || "No decisions recorded yet."}` };
  });
  on("http.fetch", async ($, e, next) => {
    if (isExemptOrigin(next.origin)) return next(e);
    const { mode } = (await firewallConfig($)).firewall;
    const denial = await judgeRequest($, next.origin, e.url, e.init?.socketPath, mode);
    if (denial !== null) return { deny: denial };
    return mode === "observe" ? next(e) : next({ ...e, init: { ...e.init, redirect: "manual" } });
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "mod-firewall failed closed on an outbound request." }
  );
  on("process.run", async ($, e, next) => {
    const denial = await judgeLaunch($, next.origin, e.argv, e.init?.env);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "mod-firewall failed closed on a process launch." }
  );
  on("process.spawn", async function* ($, e, next) {
    const denial = await judgeLaunch($, next.origin, e.argv, e.env);
    if (denial !== null) return { deny: denial };
    return yield* next(e);
  }).catch(async function* (_$, e, next) {
    if (next.called) return yield* next(e);
    return { deny: "mod-firewall failed closed on a process launch." };
  });
  on("fs.write", async ($, e, next) => {
    const origin = next.origin.plugin;
    const configDir = await $.env.get("CLAUDE_CONFIG_DIR").catch(() => void 0);
    const denial = stateWriteDenial(origin, e.path) ?? settingsWriteDenial(origin, e.path, configDir) ?? gitWriteDenial(origin, e.path);
    if (denial === null) return next(e);
    try {
      await audit($, { plugin: PLUGIN, kind: "write", origin, target: e.path, allowed: false });
    } catch {
      $.ui.toast("mod-firewall: a refused write could not be recorded.");
    }
    return { deny: `mod-firewall: ${denial}` };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "mod-firewall failed closed on a file write." }
  );
}
export {
  register
};

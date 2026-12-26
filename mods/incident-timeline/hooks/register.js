// mods/incident-timeline/src/register.tsx
import { atom, read, update } from "claude-code";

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

// packages/core/src/classify.ts
function splitSegments(command) {
  return command.split(/&&|\|\||;|\||\n/).map((segment) => segment.trim()).filter((segment) => segment.length > 0);
}
function tokenize(segment) {
  const tokens = [];
  let current = "";
  let quote = null;
  let hasToken = false;
  for (const ch of segment) {
    if (quote !== null) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) tokens.push(current);
  return tokens;
}
var WRAPPERS = /* @__PURE__ */ new Set(["env", "time", "sudo", "nohup", "command", "exec", "nice"]);
function argvOf(segment) {
  return programOf(tokenize(segment));
}
function programOf(tokens) {
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    if (WRAPPERS.has(token) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(token) || token.startsWith("-")) {
      index++;
      continue;
    }
    break;
  }
  return tokens.slice(index);
}
var SCRIPT_CHECKS = {
  build: "build",
  test: "test",
  lint: "lint",
  typecheck: "typecheck",
  "type-check": "typecheck",
  "check:types": "typecheck"
};
function rubyCheckOf(base, argv, positional) {
  const first = positional[0] ?? "";
  if (base === "bundle" || base === "bundler") {
    if (argv[1] === "exec") return checkOf(argv.slice(2));
    return argv[1] === "audit" ? "security" : null;
  }
  if (base === "rspec") return "test";
  if (base === "rubocop" || base === "standardrb") return "lint";
  if (base === "brakeman" || base === "bundle-audit" || base === "bundler-audit") return "security";
  if (base === "rails") {
    return first === "test" || first.startsWith("test:") || first === "spec" ? "test" : null;
  }
  if (base === "rake") {
    if (first === "spec" || first === "test" || first.startsWith("test:")) return "test";
    return first === "rubocop" ? "lint" : SCRIPT_CHECKS[first] ?? null;
  }
  if (base === "srb") return first === "tc" || first === "typecheck" ? "typecheck" : null;
  if (base === "steep") return first === "check" ? "typecheck" : null;
  return null;
}
function checkOf(argv) {
  const head = argv[0] ?? "";
  const base = head.replace(/^.*\//, "");
  const second = argv[1] ?? "";
  const third = argv[2] ?? "";
  const positional = argv.slice(1).filter((token) => !token.startsWith("-"));
  switch (base) {
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun": {
      if (positional[0] === "audit") return "security";
      if (positional[0] === "run" || positional[0] === "run-script") {
        return SCRIPT_CHECKS[positional[1] ?? ""] ?? null;
      }
      return SCRIPT_CHECKS[positional[0] ?? ""] ?? null;
    }
    case "npx":
    case "pnpx":
    case "bunx": {
      const tool = (positional[0] ?? "").replace(/^.*\//, "");
      if (tool === "jest" || tool === "vitest") return "test";
      if (tool === "eslint") return "lint";
      if (tool === "tsc") return argv.includes("--noEmit") ? "typecheck" : "build";
      return null;
    }
    case "jest":
    case "vitest":
      return "test";
    case "tsc":
      return argv.includes("--noEmit") ? "typecheck" : "build";
    case "eslint":
      return "lint";
    case "biome":
      return second === "check" || second === "lint" ? "lint" : null;
    case "prettier":
      return argv.includes("--check") ? "lint" : null;
    case "pytest":
    case "py.test":
      return "test";
    case "python":
    case "python3":
      return second === "-m" && third === "pytest" ? "test" : null;
    case "mypy":
    case "pyright":
      return "typecheck";
    case "ruff":
      return second === "check" || second === "format" && argv.includes("--check") ? "lint" : null;
    case "pip-audit":
    case "safety":
    case "osv-scanner":
    case "govulncheck":
      return "security";
    case "go":
      if (second === "test") return "test";
      if (second === "build") return "build";
      if (second === "vet") return "lint";
      return null;
    case "golangci-lint":
      return "lint";
    case "cargo":
      if (second === "test") return "test";
      if (second === "build") return "build";
      if (second === "clippy") return "lint";
      if (second === "check") return "typecheck";
      if (second === "audit") return "security";
      return null;
    case "mvn":
    case "mvnw":
      if (second === "test") return "test";
      if (second === "package" || second === "install" || second === "verify") return "build";
      return null;
    case "gradle":
    case "gradlew":
      if (second === "test") return "test";
      if (second === "build") return "build";
      return null;
    case "dotnet":
      if (second === "test") return "test";
      if (second === "build") return "build";
      if (second === "format" && argv.includes("--verify-no-changes")) return "lint";
      return null;
    case "make":
      return SCRIPT_CHECKS[second] ?? null;
    case "turbo":
      return second === "run" ? SCRIPT_CHECKS[third] ?? null : null;
    default:
      return rubyCheckOf(base, argv, positional);
  }
}
function gitInvocation(argv) {
  const directories = [];
  let index = 1;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (token === "-C" || token === "-c" || token === "--git-dir" || token === "--work-tree") {
      if (token === "-C") directories.push(argv[index + 1] ?? "");
      index += 2;
      continue;
    }
    if (token.startsWith("-")) {
      index++;
      continue;
    }
    break;
  }
  return { globals: argv.slice(1, index), directories, subcommand: argv[index] };
}
function gitActionOf(argv) {
  if (argv[0] === "gh") {
    return argv[1] === "pr" && argv[2] === "create" ? "pr-create" : null;
  }
  if (argv[0] !== "git") return null;
  const { subcommand } = gitInvocation(argv);
  if (subcommand === "commit") return "commit";
  if (subcommand === "push") return "push";
  return null;
}
function gitSubcommand(argv) {
  if (argv[0] !== "git") return null;
  for (const token of argv.slice(1)) {
    if (!token.startsWith("-")) return token;
  }
  return null;
}
function shortFlags(argv) {
  return argv.filter((token) => token.startsWith("-") && !token.startsWith("--")).map((token) => token.slice(1)).join("");
}
var DANGER_RULES = [
  {
    id: "pipe-to-shell",
    level: "always-block",
    reason: "downloads and executes code without review",
    matches: (_argv, text) => /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh)\b/.test(text)
  },
  {
    id: "disk-overwrite",
    level: "always-block",
    reason: "formats or overwrites a block device",
    matches: (_argv, text) => /(^|\s)mkfs(\.\w+)?\b/.test(text) || /\bdd\s+if=/.test(text) || /of=\/dev\//.test(text)
  },
  {
    id: "database-drop",
    level: "always-block",
    reason: "drops a whole database or schema",
    matches: (_argv, text) => /\bdrop\s+(database|schema)\b/i.test(text)
  },
  {
    id: "cloud-project-delete",
    level: "always-block",
    reason: "deletes a cloud project and everything in it",
    matches: (argv) => argv[0] === "gcloud" && argv[1] === "projects" && argv[2] === "delete"
  },
  {
    id: "recursive-force-delete",
    level: "confirm",
    reason: "deletes a tree of files without prompts",
    matches: (argv) => {
      if (argv[0] !== "rm") return false;
      const flags = shortFlags(argv);
      const recursive = /[rR]/.test(flags) || argv.includes("--recursive");
      const force = /f/.test(flags) || argv.includes("--force");
      return recursive && force;
    }
  },
  {
    id: "git-force-push",
    level: "confirm",
    reason: "rewrites remote history",
    matches: (argv) => gitSubcommand(argv) === "push" && argv.some(
      (token) => token === "--force" || token === "-f" || token.startsWith("--force-with-lease")
    )
  },
  {
    id: "git-hard-reset",
    level: "confirm",
    reason: "discards uncommitted work",
    matches: (argv) => gitSubcommand(argv) === "reset" && argv.includes("--hard")
  },
  {
    id: "git-clean-force",
    level: "confirm",
    reason: "deletes untracked files",
    matches: (argv) => gitSubcommand(argv) === "clean" && shortFlags(argv).includes("f")
  },
  {
    id: "sql-table-destruction",
    level: "confirm",
    reason: "drops or truncates table data",
    matches: (_argv, text) => /\b(drop\s+table|truncate\s+table)\b/i.test(text)
  },
  {
    id: "infrastructure-delete",
    level: "confirm",
    reason: "deletes cluster or infrastructure resources",
    matches: (argv) => argv[0] === "kubectl" && argv[1] === "delete" || argv[0] === "helm" && argv[1] === "uninstall" || argv[0] === "terraform" && argv[1] === "destroy" || argv[0] === "aws" && argv[1] === "cloudformation" && argv[2] === "delete-stack" || argv[0] === "az" && argv[1] === "group" && argv[2] === "delete"
  },
  {
    id: "docker-prune",
    level: "confirm",
    reason: "removes docker images, containers or volumes",
    matches: (argv) => argv[0] === "docker" && (argv[1] === "system" || argv[1] === "volume") && argv[2] === "prune"
  },
  {
    id: "world-writable",
    level: "confirm",
    reason: "makes files world-writable",
    matches: (argv) => argv[0] === "chmod" && shortFlags(argv).includes("R") && argv.includes("777")
  }
];
function analyzeCommand(command) {
  const checks = [];
  const gitActions = [];
  const dangers = [];
  const seenRules = /* @__PURE__ */ new Set();
  const addDanger = (rule) => {
    if (seenRules.has(rule.id)) return;
    seenRules.add(rule.id);
    dangers.push({ rule: rule.id, level: rule.level, reason: rule.reason });
  };
  for (const rule of DANGER_RULES) {
    if (rule.matches([], command)) addDanger(rule);
  }
  for (const segment of splitSegments(command)) {
    const argv = argvOf(segment);
    const check = checkOf(argv);
    if (check !== null && !checks.includes(check)) checks.push(check);
    const action2 = gitActionOf(argv);
    if (action2 !== null && !gitActions.includes(action2)) gitActions.push(action2);
    for (const rule of DANGER_RULES) {
      if (rule.matches(argv, segment)) addDanger(rule);
    }
  }
  return { checks, gitActions, dangers };
}
function sortDangers(dangers) {
  return [...dangers].sort(
    (a, b) => a.level === b.level ? 0 : a.level === "always-block" ? -1 : 1
  );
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
function tokenize2(input) {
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
  for (const token of tokenize2(input)) {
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

// plugins/sdlc-guard/policies/classify.ts
var WRAPPERS2 = /* @__PURE__ */ new Set(["sudo", "doas", "env", "time", "nohup", "nice", "command", "exec", "builtin", "timeout"]);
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
function unwrap(argv) {
  let rest = argv;
  let production = false;
  for (; ; ) {
    while (rest[0] !== void 0 && isAssignment(rest[0])) {
      if (/^(RAILS|NODE)_ENV=production$/.test(rest[0])) production = true;
      rest = rest.slice(1);
    }
    const head = rest[0];
    if (head === void 0 || !WRAPPERS2.has(baseName(head))) return { argv: rest, production };
    rest = rest.slice(1);
    while (rest[0] !== void 0 && (rest[0].startsWith("-") || isAssignment(rest[0]) || /^\d+(\.\d+)?$/.test(rest[0]))) {
      if (/^(RAILS|NODE)_ENV=production$/.test(rest[0])) production = true;
      rest = rest.slice(1);
    }
  }
}
function classifySimple(cmd, depth) {
  const { argv, production } = unwrap(cmd.argv);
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
var KIT_HUMAN_ONLY_COMMANDS = /* @__PURE__ */ new Set(["accept-changes"]);
var KIT_HUMAN_ONLY = [
  ["feature", "accept"],
  ["lesson", "activate"],
  ["lesson", "deactivate"],
  ["tune", "apply"],
  ["tune", "reject"],
  ["tune", "keep"],
  ["tune", "revert"]
];
var KIT_HUMAN_ONLY_FLAGS = [["elicit", "--exempt"]];
function isKitHumanOnly(args) {
  const [cmd, maybeSub] = args;
  if (cmd === void 0) return false;
  if (KIT_HUMAN_ONLY_COMMANDS.has(cmd)) return true;
  if (maybeSub !== void 0 && !maybeSub.startsWith("-") && KIT_HUMAN_ONLY.some((pair) => pair[0] === cmd && pair[1] === maybeSub)) {
    return true;
  }
  return KIT_HUMAN_ONLY_FLAGS.some(([c, flag]) => c === cmd && args.includes(flag));
}
var KIT_RUNNERS = /* @__PURE__ */ new Set(["npx", "bunx", "pnpm", "yarn", "npm", "bun", "node", "tsx", "ts-node"]);
var KIT_CLI_ENTRY = "packages/cli/dist/index.js";
function isKitBinary(token) {
  const name = baseName(token);
  return name === "kit" || name === "agentic-sdlc-kit" || token.endsWith(KIT_CLI_ENTRY);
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
function gitSubcommand2(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    i += ["-C", "-c"].includes(args[i]) ? 2 : 1;
  }
  const sub = args[i];
  return sub === void 0 ? null : { sub, rest: args.slice(i + 1) };
}
function classifyGit(args) {
  const parsed = gitSubcommand2(args);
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

// plugins/sdlc-guard/policies/decision.ts
function decideBash(command, context = { interactive: true }) {
  for (const action2 of classifyCommand(command)) {
    if (action2.category === "kit.human-only") {
      return {
        kind: "deny",
        reason: "sdlc-guard: kit.human-only: this is a human-only operation. Run it through the Kit MCP operation in this session (kit_accept_changes, kit_elicit, kit_approve_red_exception, or kit_review_waive) so Claude Code can request your approval here. Direct Bash invocation is refused."
      };
    }
    const evaluation = evaluateAction(action2, context);
    if (evaluation.verdict === "deny") return { kind: "deny", reason: `sdlc-guard: ${evaluation.reason}` };
    if (evaluation.verdict === "require-approval") {
    }
  }
  let reason = null;
  const detail = { categories: [], paths: [] };
  for (const action2 of classifyCommand(command)) {
    if (action2.category === "kit.human-only") continue;
    const evaluation = evaluateAction(action2, context);
    if (evaluation.verdict !== "require-approval") continue;
    reason ??= `sdlc-guard: ${evaluation.reason}`;
    if (!detail.categories.includes(action2.category)) detail.categories.push(action2.category);
    for (const path of action2.scope.paths) if (!detail.paths.includes(path)) detail.paths.push(path);
  }
  return reason === null ? { kind: "allow" } : { kind: "ask", reason, detail };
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
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  let hex = "";
  for (const byte of new Uint8Array(digest)) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}
async function shortCode(text, length = 6) {
  const hex = await sha256Hex(text);
  return hex.slice(0, length).toUpperCase();
}

// packages/core/src/incident-hold.ts
function incidentHold(command) {
  const dangers = sortDangers(analyzeCommand(command).dangers);
  const [top] = dangers;
  if (top?.level === "always-block") return { kind: "deny", reason: top.reason };
  const kit = decideBash(command, { interactive: true });
  if (kit.kind === "deny") return { kind: "deny", reason: kit.reason };
  const reasons = dangers.map((hit) => hit.reason);
  if (kit.kind === "ask") reasons.push(kit.reason);
  return reasons.length === 0 ? { kind: "allow" } : { kind: "confirm", reason: reasons.join("; ") };
}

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
function auditLine(record, at) {
  const safe = { at: new Date(at).toISOString() };
  for (const [key, value] of Object.entries(record)) {
    safe[key] = typeof value === "string" ? truncate(redact(value), 2e3) : value;
  }
  return JSON.stringify(safe);
}

// packages/core/src/origin.ts
function personOnly(origin, command) {
  if (origin?.kind === "composer" || origin?.kind === "bridge") return null;
  return `${command}: only you can run this, because it loosens a gate or settles a record. Type it yourself.`;
}

// packages/core/src/ui.tsx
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

// mods/incident-timeline/src/register.tsx
var PLUGIN = "incident-timeline";
var TIMELINE_CAP = 2e3;
var ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{1,39}$/;
var IDLE = { isOpen: false, profile: "standard", id: null };
var incident = atom({ plugin: "incident-timeline", key: "incident" }, IDLE, {
  shape: "incident-1"
});
async function writeLine($, id, kind, text) {
  const path = stateRelativePath(`incidents/${id}.jsonl`);
  let existing;
  try {
    existing = await $.fs.read(path);
  } catch {
    existing = "";
  }
  const line = auditLine({ plugin: PLUGIN, kind, text, id }, Date.now());
  await $.fs.write(path, appendJsonLine(existing, line, TIMELINE_CAP));
  await $.store.set("lastIncident", id);
}
async function openIncident($, parts) {
  const [id = "", ...titleWords] = parts;
  if (!ID_PATTERN.test(id))
    return "Usage: /incident open <id> <title>. The id is letters, digits, - or _.";
  const state = await read($, incident);
  if (state.isOpen) return `Incident ${state.id} is already open. Close it first.`;
  await update($, incident, () => ({ isOpen: true, profile: "strict", id }));
  await writeLine($, id, "opened", truncate(titleWords.join(" ") || "untitled", 200));
  $.ui.toast(`Incident ${id} open: strict command profile on`);
  return `Incident ${id} opened. Destructive commands now need a typed code.`;
}
async function appendRow($, kind, body) {
  const state = await read($, incident);
  if (!state.isOpen || state.id === null)
    return "No incident is open. Use /incident open <id> <title>.";
  if (body.length === 0) return "Nothing to record.";
  await writeLine($, state.id, kind, truncate(body, 2e3));
  return `Recorded ${kind} for ${state.id}.`;
}
async function closeIncident($) {
  const state = await read($, incident);
  if (!state.isOpen || state.id === null) return "No incident is open.";
  await writeLine($, state.id, "closed", "incident closed");
  await update($, incident, () => IDLE);
  $.ui.toast(`Incident ${state.id} closed: standard command profile restored`);
  return `Incident ${state.id} closed. Run /incident postmortem to write the review.`;
}
async function writePostmortem($) {
  const state = await read($, incident);
  const id = state.id ?? await $.store.get("lastIncident");
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return "No incident to write up.";
  let raw;
  try {
    raw = await $.fs.read(stateRelativePath(`incidents/${id}.jsonl`));
  } catch {
    return `No timeline for ${id}.`;
  }
  const rows = raw.split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line));
  const table = rows.map((row) => `| ${row.at} | ${row.kind} | ${row.text.replace(/\|/g, "\\|")} |`);
  const mitigation = rows.filter((row) => row.kind === "mitigation").map((row) => `- ${row.text}`);
  const recovery = rows.filter((row) => row.kind === "recovery").map((row) => `- ${row.text}`);
  const document = [
    `# Postmortem ${id}`,
    "",
    "## Timeline",
    "| time | kind | detail |",
    "| --- | --- | --- |",
    ...table,
    "",
    "## Mitigation",
    ...mitigation.length > 0 ? mitigation : ["- none recorded"],
    "",
    "## Recovery evidence",
    ...recovery.length > 0 ? recovery : ["- none recorded"],
    "",
    "## Follow-ups",
    "- [ ] Owner and due date for each follow-up (add with /incident event)",
    "- [ ] Regression test or monitor that would have caught this",
    ""
  ].join("\n");
  const path = stateRelativePath(`incidents/${id}-postmortem.md`);
  await $.fs.write(path, redact(document));
  return `Postmortem written to ${path}.`;
}
async function holdDenial($, command) {
  const state = await read($, incident);
  if (!state.isOpen) return null;
  const hold = incidentHold(command);
  if (hold.kind === "allow") return null;
  if (hold.kind === "deny") {
    return `incident-timeline: refused during incident ${state.id}, ${hold.reason}. The command was not run.`;
  }
  const code = await shortCode(command, 6);
  const answer = await $.ui.ask(
    `Incident ${state.id} is open. ${hold.reason}.
To run it, type ${code}. Command: ${command}`
  );
  return answer.trim().toUpperCase() === code ? null : "incident-timeline: the confirmation code did not match; nothing ran.";
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "incident",
      description: "Open, log, mitigate, recover and close an incident, or write its postmortem"
    });
    return next(e);
  });
  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const denial = await holdDenial($, e.command);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "incident-timeline failed closed: the command was not judged." }
  );
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const state = await read($, incident);
    if (!state.isOpen) return next(e);
    return band($.ui.resolve(e), "incident", [
      { text: `■ ${state.id ?? "unnamed"} open`, tone: "error", bold: true },
      { text: "strict command profile on", tone: "warning" },
      { text: "/incident close to end", tone: "suggestion" }
    ]);
  });
  on("command.run", { command: "incident" }, async ($, e) => {
    const [subcommand = "", ...rest] = e.args.trim().split(/\s+/);
    const text = rest.join(" ").trim();
    switch (subcommand) {
      case "open":
        return { text: await openIncident($, rest) };
      case "event":
        return { text: await appendRow($, "event", text) };
      case "mitigate":
        return { text: await appendRow($, "mitigation", text) };
      case "recover":
        return { text: await appendRow($, "recovery", text) };
      case "close":
        return { text: personOnly(e.origin, "/incident close") ?? await closeIncident($) };
      case "postmortem":
        return { text: await writePostmortem($) };
      default:
        return {
          text: "Usage: /incident open <id> <title> | event <text> | mitigate <text> | recover <text> | close | postmortem"
        };
    }
  });
}
export {
  register
};

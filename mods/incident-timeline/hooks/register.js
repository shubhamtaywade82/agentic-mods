// mods/incident-timeline/src/register.tsx
import { atom, read, update } from "claude-code";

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

// packages/core/src/shell-text.ts
var QUOTED_HEREDOC = /^<<-?[ \t]*(['"])([A-Za-z_]\w*)\1/;
var SUBSTITUTION = "$SUB";
var HERE_STRING = "__here_string__";
function joinContinuedLines(line) {
  return line.replace(/(?<!\\)((?:\\\\)*)\\\r?\n/g, "$1");
}
function heredocEnd(line, at) {
  const delimiter = QUOTED_HEREDOC.exec(line.slice(at))?.[2];
  const newline = line.indexOf("\n", at);
  if (delimiter === void 0 || newline === -1) return at;
  const rest = line.slice(newline + 1);
  const end = new RegExp(`^\\t*${delimiter}$`, "m").exec(rest);
  return end === null ? line.length - 1 : newline + end.index + end[0].length;
}
function closingParen(line, open) {
  let depth = 0;
  let quote = null;
  for (let index = open; index < line.length; index++) {
    const char = line[index];
    if (char === "\\" && quote !== "'") index++;
    else if (quote !== null) quote = char === quote ? null : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "<" && line[index + 1] === "<") index = heredocEnd(line, index);
    else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return index;
  }
  return -1;
}
function substitutionAt(line, at) {
  if (line[at] === "`") {
    const end2 = line.indexOf("`", at + 1);
    return end2 === -1 ? null : { end: end2, inner: line.slice(at + 1, end2) };
  }
  if (line[at] !== "$" || line[at + 1] !== "(") return null;
  const end = closingParen(line, at + 1);
  if (end === -1) return null;
  return { end, inner: line[at + 2] === "(" ? null : line.slice(at + 2, end) };
}
function shellView(line, substitutions) {
  let code = "";
  let bare = "";
  let expandable = "";
  let quote = null;
  let delimiter = null;
  for (let index = 0; index < line.length; index++) {
    const char = line[index] ?? "";
    if (char === "\\" && quote !== "'") {
      code += char + (line[index + 1] ?? "");
      index++;
      continue;
    }
    if (substitutions !== void 0 && quote === null && line.startsWith("<<<", index)) {
      code += ` ${HERE_STRING} `;
      index += 2;
      continue;
    }
    if (substitutions !== void 0 && quote !== "'") {
      const found = substitutionAt(line, index);
      if (found !== null) {
        if (found.inner !== null) substitutions.push(found.inner);
        code += SUBSTITUTION;
        index = found.end;
        continue;
      }
    }
    if (quote !== null) {
      code += char;
      if (char === quote) quote = null;
      else if (quote === '"') expandable += char;
      continue;
    }
    if (char === "#" && (index === 0 || /[\s;&|()]/.test(line[index - 1] ?? ""))) {
      const end = line.indexOf("\n", index);
      index = (end === -1 ? line.length : end) - 1;
      continue;
    }
    code += char;
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "<" && line[index - 1] !== "<") {
      delimiter ??= QUOTED_HEREDOC.exec(line.slice(index))?.[2] ?? null;
    }
    bare += char;
    expandable += char;
    if (char === "\n" && delimiter !== null) {
      const rest = line.slice(index + 1);
      const end = new RegExp(`^\\t*${delimiter}$`, "m").exec(rest);
      const length = end === null ? rest.length : end.index + end[0].length;
      code += rest.slice(0, length);
      index += length;
      delimiter = null;
    }
  }
  return { code, bare, expandable, unterminated: quote !== null };
}

// packages/core/src/shell-commands.ts
var MAX_DEPTH = 4;
var TIMEOUT = { values: ["-s", "--signal", "-k", "--kill-after"], positionals: 1 };
var WRAPPERS = {
  sudo: {
    // One string: the installed-bundle check reads a quoted `from` as a module import.
    values: /* @__PURE__ */ "-u -g -h -p -C -D -r -t -U -R -T --user --group --host --prompt --close-from --chdir --role --type --other-user --chroot --command-timeout".split(" ")
  },
  doas: { values: ["-u", "-C", "-a"] },
  env: { values: ["-u", "--unset", "-C", "--chdir"], script: ["-S", "--split-string"] },
  time: { values: ["-o", "--output", "-f", "--format"] },
  nice: { values: ["-n", "--adjustment"] },
  ionice: { values: ["-c", "-n", "-p", "--class", "--classdata", "--pid"] },
  nohup: {},
  setsid: {},
  builtin: {},
  command: { inert: ["-v", "-V"] },
  exec: { values: ["-a"] },
  timeout: TIMEOUT,
  gtimeout: TIMEOUT,
  stdbuf: { values: ["-i", "-o", "-e", "--input", "--output", "--error"] },
  flock: {
    values: ["-w", "--timeout", "-E", "--conflict-exit-code"],
    script: ["-c", "--command"],
    positionals: 1
  },
  xargs: {
    values: [
      "-I",
      "-n",
      "-P",
      "-L",
      "-d",
      "-s",
      "-E",
      "-a",
      "--max-args",
      "--max-procs",
      "--delimiter",
      "--arg-file",
      "--max-lines",
      "--max-chars"
    ]
  }
};
var SHELLS = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh"]);
var INLINE_CODE = [
  [/^(python|pypy)[\d.]*$/, /^(-[A-Za-z]*c)(.*)$/s],
  [/^(node|nodejs|bun)$/, /^(-pe|-e|-p|--eval|--print)(?:=(.*))?$/s],
  [/^(ruby|perl)[\d.]*$/, /^(-[A-Za-z]*[eE])(.*)$/s],
  [/^php[\d.]*$/, /^(-r)(.*)$/s]
];
function inlineCode(name, args) {
  if (name === "deno") return args[0] === "eval" ? args.slice(1).join(" ") : null;
  const option = INLINE_CODE.find(([program]) => program.test(name))?.[1];
  if (option === void 0) return null;
  for (let index = 0; index < args.length; index++) {
    const found = option.exec(args[index] ?? "");
    if (found !== null) return found[2] || (args[index + 1] ?? "");
    if (!args[index]?.startsWith("-")) return null;
  }
  return null;
}
var KEYWORDS = /* @__PURE__ */ new Set([
  "{",
  "}",
  "!",
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "coproc"
]);
var ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
var REDIRECT = /^(\d*|&)(>>?\|?|<>|<)(&(\d+|-))?$/;
var ATTACHED_REDIRECT = /^(\d*|&)(>>?\|?|<>|<)(?!<)\S+$/;
var EXPANSION = /[$`*?]|\{[^}]*,/;
var ONLY_EXPANSION = /^\$(\{?\w+\}?|[@*#])$/;
var FIND_EXEC = /* @__PURE__ */ new Set(["-exec", "-execdir", "-ok", "-okdir"]);
function baseName(program) {
  const base = program.split("/").pop() ?? program;
  return /\.exe$/i.test(base) ? base.slice(0, -4).toLowerCase() : base;
}
function optionValue(options, word, following) {
  if (options.includes(word)) return { value: following ?? "", width: 2 };
  for (const option of options) {
    if (option.startsWith("--") && word.startsWith(`${option}=`)) {
      return { value: word.slice(option.length + 1), width: 1 };
    }
  }
  if (!/^-[A-Za-z]{2,}/.test(word)) return null;
  for (let at = 1; at < word.length; at++) {
    if (!options.includes(`-${word[at]}`)) continue;
    const attached = word.slice(at + 1);
    return attached === "" ? { value: following ?? "", width: 2 } : { value: attached, width: 1 };
  }
  return null;
}
function unwrap(words) {
  const scripts = [];
  let openEnded = false;
  let index = 0;
  const done = () => ({ program: words.slice(index), scripts, openEnded });
  while (index < words.length) {
    const word = words[index] ?? "";
    if (KEYWORDS.has(word) || ASSIGNMENT.test(word) || ATTACHED_REDIRECT.test(word)) {
      index++;
      continue;
    }
    if (REDIRECT.test(word)) {
      index += 2;
      continue;
    }
    if (word === "function") {
      index += 2;
      continue;
    }
    const name = baseName(word);
    const wrapper = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : void 0;
    if (wrapper === void 0) return done();
    if (name === "xargs") openEnded = true;
    index++;
    while (index < words.length) {
      const option = words[index] ?? "";
      if (ASSIGNMENT.test(option)) {
        index++;
        continue;
      }
      if (!option.startsWith("-")) break;
      index++;
      if (option === "--") break;
      if (wrapper.inert?.includes(option)) return { program: [], scripts, openEnded };
      const script = optionValue(wrapper.script ?? [], option, words[index]);
      const value = script ?? optionValue(wrapper.values ?? [], option, words[index]);
      if (script !== null) scripts.push(script.value);
      if (value !== null) index += value.width - 1;
    }
    index += wrapper.positionals ?? 0;
    const trailing = optionValue(wrapper.script ?? [], words[index] ?? "", words[index + 1]);
    if (trailing !== null) {
      scripts.push(trailing.value);
      index += trailing.width;
    }
  }
  return done();
}
function gitInvocation(argv) {
  const takesValue = /* @__PURE__ */ new Set([
    "-C",
    "-c",
    "--git-dir",
    "--work-tree",
    "--namespace",
    "--config-env",
    "--super-prefix",
    "--attr-source"
  ]);
  const directories = [];
  let index = 1;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (takesValue.has(token)) {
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
function shellInput(args) {
  let index = 0;
  let commandString = false;
  while (index < args.length && /^[-+]./.test(args[index] ?? "")) {
    const option = args[index] ?? "";
    index++;
    if (option === "--") break;
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(option)) commandString = true;
    if (/^[-+][A-Za-z]*[oO]$/.test(option) || /^--(rcfile|init-file)$/.test(option)) index++;
  }
  const operand = args[index];
  if (commandString) return { script: operand ?? "", fromInput: false };
  if (operand === HERE_STRING) return { script: args[index + 1] ?? "", fromInput: false };
  return { fromInput: operand === void 0 };
}
function readScript(script, depth, into) {
  if (ONLY_EXPANSION.test(script.trim())) {
    into.opaque.push("the line runs a command line held in a variable");
    return;
  }
  readLine(script, depth + 1, into);
}
function follow(argv, piped, depth, into) {
  const name = argv[0] ?? "";
  const args = argv.slice(1);
  if (SHELLS.has(name)) {
    const input = shellInput(args);
    if (input.script !== void 0) readScript(input.script, depth, into);
    else if (input.fromInput && piped) into.opaque.push("a shell reads its script from a pipe");
  } else if (name === "eval") {
    readScript(args.join(" "), depth, into);
  } else if (name === "su") {
    const at = args.findIndex((arg) => arg === "-c" || arg === "--command");
    if (at !== -1) readScript(args[at + 1] ?? "", depth, into);
  } else if (name === "find") {
    for (let index = 0; index < args.length; index++) {
      if (!FIND_EXEC.has(args[index] ?? "")) continue;
      const end = args.findIndex((arg, at) => at > index && (arg === ";" || arg === "+"));
      readWords(args.slice(index + 1, end === -1 ? args.length : end), false, true, depth + 1, into);
    }
  } else if (name === "git") {
    followGit(argv, depth, into);
  } else {
    const code = inlineCode(name, args);
    if (code !== null) into.code.push(code);
  }
}
function followGit(argv, depth, into) {
  const { globals, subcommand } = gitInvocation(argv);
  const rest = argv.slice(globals.length + 2);
  if (subcommand === "submodule" && rest.includes("foreach")) {
    const script = rest.slice(rest.indexOf("foreach") + 1).filter((word) => word !== "--recursive");
    readScript(script.join(" "), depth, into);
  } else if (subcommand === "bisect" && rest[0] === "run") {
    readWords(rest.slice(1), false, true, depth + 1, into);
  } else if (subcommand === "rebase") {
    for (let index = 0; index < rest.length; index++) {
      const found = optionValue(["-x", "--exec"], rest[index] ?? "", rest[index + 1]);
      if (found !== null) readScript(found.value, depth, into);
    }
  }
}
function readWords(words, piped, nested, depth, into) {
  const { program, scripts, openEnded } = unwrap(words);
  for (const script of scripts) readScript(script, depth, into);
  const [head, ...args] = program;
  if (head === void 0) return;
  const name = baseName(head);
  if (name !== "[" && name !== "[[" && EXPANSION.test(name)) {
    into.opaque.push("the program the line runs is held in a variable or substitution");
    return;
  }
  const dashed = /^git-(commit|push|send-pack)$/.exec(name)?.[1];
  const argv = dashed === void 0 ? [name, ...args] : ["git", dashed, ...args];
  into.invocations.push({ argv, nested, openEnded });
  follow(argv, piped, depth, into);
}
function readLine(line, depth, into) {
  if (depth > MAX_DEPTH) {
    into.opaque.push("the line nests commands too deeply to read");
    return;
  }
  const substitutions = [];
  const view = shellView(joinContinuedLines(line), substitutions);
  if (view.unterminated && !/<<(?!<)/.test(view.bare)) {
    into.opaque.push("the line has an unclosed quote");
  }
  for (const { argv, piped } of parseCommand(view.code.replace(/\d*>&(\d+|-)/g, " "))) {
    readWords(argv, piped, depth > 0, depth, into);
  }
  for (const inner of substitutions) readLine(inner, depth + 1, into);
}
function readShell(line) {
  const into = { invocations: [], opaque: [], code: [] };
  readLine(line, 0, into);
  return into;
}

// packages/core/src/git-actions.ts
var GIT_BUILTINS = /* @__PURE__ */ new Set(
  /* @__PURE__ */ "add am annotate apply archive backfill bisect blame branch bugreport bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph commit-tree config count-objects credential daemon describe diagnose diff diff-files diff-index diff-tree difftool fast-export fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help hook http-push index-pack init instaweb interpret-trailers log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mergetool mktag mktree multi-pack-index mv name-rev notes pack-objects pack-redundant pack-refs patch-id prune prune-packed pull push range-diff read-tree rebase reflog refs remote repack replace replay request-pull rerere reset restore rev-list rev-parse revert rm send-email send-pack shortlog show show-branch show-index show-ref sparse-checkout stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit verify-pack verify-tag version whatchanged worktree write-tree".split(" ")
);
var GH_BUILTINS = /* @__PURE__ */ new Set(
  /* @__PURE__ */ "alias api at attestation auth browse cache codespace completion config cs extension gist gpg-key help issue label org pr project release repo rs ruleset run search secret ssh-key status variable version workflow".split(" ")
);
var GATED_WORD = /(^|[^\w-])(push|commit|send-pack|pr\s+(create|new))(?![\w-])/;
var RUNS_PROGRAMS = /subprocess|child_process|system|exec|spawn|popen|`/;
function codeMayAct(code, line) {
  if (/^\s*\$(\{?\w+\}?|\()/.test(code)) return GATED_WORD.test(line);
  if (/\bgh\b/.test(code) && /\bpr\b/.test(code) && /\b(create|new)\b/.test(code)) return true;
  return GATED_WORD.test(line) && (RUNS_PROGRAMS.test(code) || /\b(git|gh)\b/.test(code));
}
var SETTING_VARIABLES = /(^|[\s;&|()'"])(HOME|XDG_CONFIG_HOME|GIT_CONFIG[A-Z0-9_]*|GIT_DIR|GIT_COMMON_DIR|GIT_EXEC_PATH|GH_CONFIG_DIR)\+?=/;
var SETTING_FILES = /gitconfig|git\/config|include(If)?\.[^\s]*path|gh\/config\.yml/i;
var SETTING_OPTIONS = /^--(config-env|git-dir|exec-path)(=|$)/;
function carriesSettings(globals) {
  return globals.some(
    (word, index) => SETTING_OPTIONS.test(word) || word === "-c" && !(globals[index + 1] ?? "").startsWith("alias.")
  );
}
var EXPANDS = /[$`{]/;
function ghWords(args) {
  const words = [];
  for (let index = 0; index < args.length; index++) {
    const word = args[index] ?? "";
    if (word === "-R" || word === "--repo") index++;
    else if (!word.startsWith("-")) words.push(word);
  }
  return words;
}
var API_VALUE_OPTIONS = /* @__PURE__ */ new Set([
  "-X",
  "--method",
  "-H",
  "--header",
  "-f",
  "--raw-field",
  "-F",
  "--field",
  "--input",
  "-q",
  "--jq",
  "-t",
  "--template",
  "--hostname",
  "--cache",
  "-p",
  "--preview",
  "-R",
  "--repo"
]);
var NOTHING = { action: null, unreadable: null };
var does = (action2) => ({ action: action2, unreadable: null });
function apiCall(args) {
  let endpoint = "";
  let method = "";
  let input = false;
  const fields = [];
  for (let index = 0; index < args.length; index++) {
    const word = args[index] ?? "";
    if (!word.startsWith("-")) {
      endpoint ||= word;
      continue;
    }
    const attached = /^(--[\w-]+)=([\s\S]*)$/.exec(word) ?? /^(-[XfFHqtp])=?([\s\S]+)$/.exec(word);
    const option = attached?.[1] ?? word;
    if (!API_VALUE_OPTIONS.has(option)) continue;
    const value = attached?.[2] ?? args[++index] ?? "";
    if (option === "-X" || option === "--method") method = value.toUpperCase();
    else if (option === "--input") input = true;
    else if (["-f", "--raw-field", "-F", "--field"].includes(option)) fields.push(value);
  }
  if (endpoint === "graphql") return graphqlCall(fields, input);
  method ||= input || fields.length > 0 ? "POST" : "GET";
  if (method === "GET" || method === "HEAD") return NOTHING;
  if (endpoint.startsWith("$")) {
    return { action: null, unreadable: "the gh api endpoint is held in a variable" };
  }
  const path = endpoint.replace(/^https?:\/\/[^/]+/, "").replace(/^\//, "").replace(/\?.*$/, "");
  if (/^repos\/.+\/pulls$/.test(path)) return method === "POST" ? does("pr-create") : NOTHING;
  if (/\/git\/commits$/.test(path)) return does("commit");
  return /\/git\/refs(\/|$)|\/contents\/|\/merges$/.test(path) ? does("push") : NOTHING;
}
function graphqlCall(fields, input) {
  const query = fields.find((field) => field.startsWith("query="))?.slice("query=".length);
  if (input || query?.startsWith("@") || query?.startsWith("$")) {
    return { action: null, unreadable: "the GraphQL query is not written in the line" };
  }
  if (query === void 0) return NOTHING;
  if (/\bcreatePullRequest\b/.test(query)) return does("pr-create");
  return /\b(createCommitOnBranch|createRef|updateRefs?|mergeBranch)\b/.test(query) ? does("push") : NOTHING;
}
function judgeGh(argv) {
  const [command, subcommand] = ghWords(argv.slice(1));
  if (command === "api") return apiCall(argv.slice(argv.indexOf("api") + 1));
  if (command === "pr" && (subcommand === "create" || subcommand === "new")) {
    return does("pr-create");
  }
  const pushes = command === "repo" && subcommand === "create" && argv.includes("--push");
  return pushes ? does("push") : NOTHING;
}
function judge(argv) {
  if (argv[0] === "gh") return judgeGh(argv);
  if (argv[0] !== "git") return NOTHING;
  const { globals, subcommand } = gitInvocation(argv);
  if (subcommand === "commit") return does("commit");
  if (subcommand === "push" || subcommand === "send-pack" || subcommand === "http-push") {
    return does("push");
  }
  const rest = argv.slice(globals.length + 2);
  const subtreePush = subcommand === "subtree" && rest.find((w) => !w.startsWith("-")) === "push";
  return subtreePush ? does("push") : NOTHING;
}
function aliasUse(argv) {
  if (argv[0] === "git") {
    const { globals, directories, subcommand } = gitInvocation(argv);
    if (subcommand === void 0 || GIT_BUILTINS.has(subcommand) || EXPANDS.test(subcommand)) {
      return null;
    }
    const prefix = `alias.${subcommand}=`;
    const inline = globals.find((word) => word.startsWith(prefix))?.slice(prefix.length) ?? null;
    const args2 = argv.slice(globals.length + 2);
    const settings = carriesSettings(globals);
    return { tool: "git", name: subcommand, args: args2, directories, inline, settings };
  }
  if (argv[0] !== "gh") return null;
  const [name] = ghWords(argv.slice(1));
  if (name === void 0 || GH_BUILTINS.has(name) || EXPANDS.test(name)) return null;
  const args = argv.slice(argv.indexOf(name) + 1);
  return { tool: "gh", name, args, directories: [], inline: null, settings: false };
}
function definesAlias(argv) {
  if (argv[0] === "git") {
    const writes = gitInvocation(argv).subcommand === "config";
    return writes && argv.some((word) => word.startsWith("alias.")) ? "git" : null;
  }
  const [command, subcommand] = argv[0] === "gh" ? ghWords(argv.slice(1)) : [];
  return command === "alias" && /^(set|import)$/.test(subcommand ?? "") ? "gh" : null;
}
function find(line) {
  const { invocations, opaque, code } = readShell(line);
  const actions = /* @__PURE__ */ new Set();
  const unreadable = /* @__PURE__ */ new Set();
  const unread = new Set(opaque);
  const aliases = [];
  const defines = /* @__PURE__ */ new Set();
  let indirect = false;
  for (const { argv, nested, openEnded } of invocations) {
    const judged = judge(argv);
    if (judged.action !== null) {
      actions.add(judged.action);
      indirect ||= nested || openEnded;
    }
    if (judged.unreadable !== null) unreadable.add(judged.unreadable);
    if (argv[0] === "git") {
      const { subcommand } = gitInvocation(argv);
      if (subcommand !== void 0 && EXPANDS.test(subcommand)) {
        unread.add("the git subcommand is held in a variable or substitution");
      } else if (subcommand === void 0 && openEnded) {
        unread.add("the git subcommand arrives at run time");
      }
    }
    const use = aliasUse(argv);
    if (use !== null) aliases.push(use);
    const defined = definesAlias(argv);
    if (defined !== null) defines.add(defined);
  }
  if (GATED_WORD.test(line)) for (const reason of unread) unreadable.add(reason);
  if (code.some((source) => codeMayAct(source, line))) {
    unreadable.add("code written in the line for an interpreter may run a git action");
  }
  const supplied = SETTING_VARIABLES.test(line) || SETTING_FILES.test(line);
  for (const use of aliases) use.settings ||= supplied;
  return { actions: [...actions], unreadable: [...unreadable], indirect, aliases, defines };
}
function readGitActions(line) {
  const { actions, unreadable, indirect } = find(line);
  return { actions, unreadable, indirect };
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

// packages/core/src/classify.ts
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
function gitSubcommand(argv) {
  return argv[0] === "git" ? gitInvocation(argv).subcommand ?? null : null;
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
  for (const { argv } of readShell(command).invocations) {
    const check = checkOf(argv);
    if (check !== null && !checks.includes(check)) checks.push(check);
    for (const rule of DANGER_RULES) {
      if (rule.matches(argv, argv.join(" "))) addDanger(rule);
    }
  }
  return { checks, gitActions: readGitActions(command).actions, dangers };
}
function sortDangers(dangers) {
  return [...dangers].sort(
    (a, b) => a.level === b.level ? 0 : a.level === "always-block" ? -1 : 1
  );
}

// plugins/sdlc-guard/policies/classify.ts
var WRAPPERS2 = /* @__PURE__ */ new Set(["sudo", "doas", "env", "time", "nohup", "nice", "command", "exec", "builtin", "timeout"]);
var SHELLS2 = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh"]);
var MAX_DEPTH2 = 4;
function classifyCommand(command) {
  return classifyText(command, 0);
}
function classifyText(text, depth) {
  if (depth > MAX_DEPTH2) {
    return [{ category: "shell.unparsed", impact: "local", scope: { paths: [] } }];
  }
  return parseCommand(text).flatMap((cmd) => classifySimple(cmd, depth));
}
function baseName2(program) {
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
    if (head === void 0 || !WRAPPERS2.has(baseName2(head))) return { argv: rest, production };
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
  const name = baseName2(program);
  if (name === "xargs") return classifySimple({ argv: skipXargsOptions(args), piped: false }, depth);
  if (name === "eval") return classifyText(args.join(" "), depth + 1);
  if (SHELLS2.has(name)) return classifyShell(args, cmd.piped, depth);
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
  const name = baseName2(token).replace(/@.*$/, "");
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
  if (kit.kind === "ask" && kit.detail?.categories.includes("kit.human-only")) {
    return { kind: "deny", reason: "a Kit human-only operation is refused during an incident" };
  }
  const reasons = dangers.map((hit) => hit.reason);
  if (kit.kind === "ask") reasons.push(kit.reason);
  return reasons.length === 0 ? { kind: "allow" } : { kind: "confirm", reason: reasons.join("; ") };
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

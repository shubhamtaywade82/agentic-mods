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
var does = (action) => ({ action, unreadable: null });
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
function globToRegExp(glob) {
  const source = normalizePath(glob);
  let pattern = "";
  for (let i = 0; i < source.length; i++) {
    const ch = source.charAt(i);
    if (ch === "*") {
      if (source.charAt(i + 1) === "*") {
        if (source.charAt(i + 2) === "/") {
          pattern += "(?:.*/)?";
          i += 2;
        } else {
          pattern += ".*";
          i += 1;
        }
      } else {
        pattern += "[^/]*";
      }
    } else if (ch === "?") {
      pattern += "[^/]";
    } else {
      pattern += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${pattern}$`);
}
function matchesAnyGlob(path, globs) {
  const normalized = normalizePath(path);
  return globs.some((glob) => globToRegExp(glob).test(normalized));
}
function isProtectedPath(path, protectedGlobs = DEFAULT_PROTECTED_GLOBS, exceptions = DEFAULT_PROTECTED_EXCEPTIONS) {
  const byDefault = matchesAnyGlob(path, DEFAULT_PROTECTED_GLOBS) && !matchesAnyGlob(path, DEFAULT_PROTECTED_EXCEPTIONS);
  return byDefault || matchesAnyGlob(path, protectedGlobs) && !matchesAnyGlob(path, exceptions);
}

// packages/core/src/classify.ts
var CHECKS = ["build", "test", "lint", "typecheck", "security"];
function isCheckName(value) {
  return typeof value === "string" && CHECKS.includes(value);
}
function splitSegments(command) {
  return command.split(/&&|\|\||;|\||\n/).map((segment) => segment.trim()).filter((segment) => segment.length > 0);
}
function tokenize2(segment) {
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
function argvOf(segment) {
  return programOf(tokenize2(segment));
}
function programOf(tokens) {
  return [...unwrap(tokens).program];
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
var READ_VERBS = /* @__PURE__ */ new Set([
  "cat",
  "less",
  "more",
  "head",
  "tail",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "sed",
  "awk",
  "source",
  "xxd",
  "od",
  "strings",
  "base64",
  "bat",
  "nl",
  "tac",
  "cut",
  "sort",
  "diff",
  "cp",
  "mv",
  "tar",
  "zip",
  "scp",
  "rsync",
  "curl",
  "wget"
]);
function secretFileReads(command, protectedGlobs, exceptions) {
  const hits = [];
  for (const segment of splitSegments(command)) {
    const argv = argvOf(segment);
    const verb = (argv[0] ?? "").replace(/^.*\//, "");
    if (!READ_VERBS.has(verb)) continue;
    for (const token of argv.slice(1)) {
      if (token.startsWith("-")) continue;
      const candidate = token.replace(/^[<>]+/, "");
      if (candidate !== "" && isProtectedPath(candidate, protectedGlobs, exceptions))
        hits.push(candidate);
    }
  }
  return [...new Set(hits)];
}
function sortDangers(dangers) {
  return [...dangers].sort(
    (a, b) => a.level === b.level ? 0 : a.level === "always-block" ? -1 : 1
  );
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

// mods/command-guard/src/register.tsx
var PLUGIN = "command-guard";
var ALLOW = { kind: "allow" };
async function configOf($) {
  const loaded = await loadConfig((path) => $.fs.read(path));
  return loaded.value;
}
async function blockedCount($) {
  return Number(await $.store.get("blocked") ?? 0);
}
async function recordBlock($, tool, reason) {
  await $.store.set("blocked", await blockedCount($) + 1);
  const path = stateRelativePath("audit/command-guard.jsonl");
  let existing;
  try {
    existing = await $.fs.read(path);
  } catch {
    existing = "";
  }
  await $.fs.write(
    path,
    appendJsonLine(
      existing,
      auditLine({ plugin: PLUGIN, tool, decision: "deny", reason }, Date.now()),
      500
    )
  );
}
async function judgeCommand($, command, phase) {
  const analysis = analyzeCommand(command);
  const [top] = sortDangers(analysis.dangers);
  if (top === void 0) return ALLOW;
  if (top.level === "always-block") {
    return { kind: "deny", text: `command-guard: refused, ${top.reason}. The command was not run.` };
  }
  const tier = (await configOf($)).guard.confirmTier;
  const reasons = analysis.dangers.map((hit) => hit.reason).join("; ");
  switch (tier) {
    case "always-block":
      return {
        kind: "deny",
        text: `command-guard: this tier never runs confirm-level commands. ${reasons}.`
      };
    case "preview-only":
      return {
        kind: "deny",
        text: `command-guard: held for the person, not run. Command: ${command}. Reason: ${reasons}.`
      };
    case "button":
      return { kind: "ask", text: `command-guard: ${reasons}. Run ${command}?` };
    case "typed-code": {
      if (phase === "check") return ALLOW;
      const code = await shortCode(command, 6);
      const answer = await $.ui.ask(`${reasons}
To run it, type ${code}. Command: ${command}`);
      return answer.trim().toUpperCase() === code ? ALLOW : { kind: "deny", text: "command-guard: the confirmation code did not match; nothing ran." };
    }
  }
}
async function protectedDenial($, tool, path) {
  const config = await configOf($);
  if (!isProtectedPath(path, config.guard.protectedPaths, config.guard.protectedExceptions))
    return null;
  const text = `command-guard: ${path} is a protected secret file. Change it yourself.`;
  await recordBlock($, tool, text);
  return text;
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "guard",
      description: "Show command-guard's settings, config problems and blocks this session"
    });
    return next(e);
  });
  on("command.run", { command: "guard" }, async ($) => {
    const loaded = await loadConfig((path) => $.fs.read(path));
    const lines = [
      `command-guard: confirm tier ${loaded.value.guard.confirmTier}`,
      `blocked this session: ${await blockedCount($)}`,
      ...loaded.errors.map((message) => `config: ${message}`)
    ];
    return { text: lines.join("\n") };
  });
  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const config = await configOf($);
    const reads = secretFileReads(
      e.command,
      config.guard.protectedPaths,
      config.guard.protectedExceptions
    );
    if (reads.length > 0) {
      const text = `command-guard: ${reads.join(", ")} is a protected secret file and this command would read it. Read it yourself.`;
      await recordBlock($, "Bash", text);
      return { deny: text };
    }
    const judgement = await judgeCommand($, e.command, "call");
    if (judgement.kind === "deny") {
      await recordBlock($, "Bash", judgement.text);
      return { deny: judgement.text };
    }
    return next(e);
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "command-guard failed closed: the command was not judged." }
  );
  on("tool.check", { tool: "Bash" }, async ($, e, next) => {
    const input = e.input;
    if (typeof input.command !== "string") return next(e);
    const judgement = await judgeCommand($, input.command, "check");
    if (judgement.kind !== "ask") return next(e);
    return { decision: "ask", reason: judgement.text };
  }).catch(async () => ({
    decision: "deny",
    reason: "command-guard failed closed: the command was not judged."
  }));
  on("tool.call", { tool: "Edit" }, async ($, e, next) => {
    const denial = await protectedDenial($, "Edit", e.file_path);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "command-guard failed closed on Edit." }
  );
  on("tool.call", { tool: "Write" }, async ($, e, next) => {
    const denial = await protectedDenial($, "Write", e.file_path);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "command-guard failed closed on Write." }
  );
  on("tool.call", { tool: "Read" }, async ($, e, next) => {
    const denial = await protectedDenial($, "Read", e.file_path);
    return denial === null ? next(e) : { deny: denial };
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "command-guard failed closed on Read." }
  );
}
export {
  register
};

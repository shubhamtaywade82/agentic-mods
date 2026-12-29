// mods/commentary/src/register.tsx
import { atom, read, update } from "claude-code";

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

// mods/commentary/src/register.tsx
var LINES = {
  sport: {
    edit: ["And a change to the file, right on target!", "The editor goes to work on the file!"],
    command: ["The command is sent down the field!", "A shell command in the play!"],
    git: [
      "Into the repository, the team is pushing forward!",
      "A git step, and the crowd is on its feet!"
    ],
    tool: ["Another tool call, quick and clean!", "A tool call from the bench!"]
  },
  monologue: {
    edit: [
      "It changed the file. Was that the right file?",
      "An edit. Each one is a small commitment."
    ],
    command: [
      "It ran a command. What did it expect to learn?",
      "A command, run without a hypothesis."
    ],
    git: [
      "It touches the history now. Is the evidence current?",
      "A git step. Check the gate first."
    ],
    tool: [
      "A tool call. One more step in the same direction.",
      "Another call. Is the loop converging?"
    ]
  }
};
var voice = atom({ plugin: "commentary", key: "voice" }, "off", {
  shape: "voice-1"
});
var latest = atom({ plugin: "commentary", key: "latest" }, "", { shape: "latest-1" });
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "commentary",
      description: "Commentary voice: /commentary sport|monologue|off"
    });
    return next(e);
  });
  on("command.run", { command: "commentary" }, async ($, e) => {
    const chosen = e.args.trim();
    if (chosen !== "sport" && chosen !== "monologue" && chosen !== "off") {
      return { text: "Usage: /commentary sport|monologue|off" };
    }
    await update($, voice, () => chosen);
    await update($, latest, () => "");
    return { text: `Commentary: ${chosen}.` };
  });
  on("tool.call", async ($, e, next) => {
    const current = await read($, voice);
    if (current === "off") return next(e);
    const kind = e.tool === "Edit" || e.tool === "Write" ? "edit" : e.tool === "Bash" && analyzeCommand(e.command).gitActions.length > 0 ? "git" : e.tool === "Bash" ? "command" : "tool";
    const lines = LINES[current][kind];
    const count = Number(await $.store.get("lines") ?? 0);
    await $.store.set("lines", count + 1);
    await update($, latest, () => lines[count % lines.length] ?? "");
    return next(e);
  });
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const text = await read($, latest);
    if (text === "") return next(e);
    return band($.ui.resolve(e), "commentary", [{ text, tone: "subtle" }]);
  });
}
export {
  register
};

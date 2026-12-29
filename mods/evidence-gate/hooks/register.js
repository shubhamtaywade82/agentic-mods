// mods/evidence-gate/src/register.tsx
import { atom, read, update } from "claude-code";

// node_modules/.pnpm/@agentic-sdlc-kit+core@2.19.1/node_modules/@agentic-sdlc-kit/core/dist/evidence/checks.js
var RANKED = ["PASS", "STALE", "UNKNOWN", "FAIL"];
var RANK = {
  PASS: 0,
  STALE: 1,
  UNKNOWN: 2,
  FAIL: 3
};
function statusOf(check, record, freshness) {
  if (record === null) {
    return { check, verdict: "UNKNOWN", reason: "not run", record };
  }
  if (record.source !== "run") {
    return { check, verdict: "UNKNOWN", reason: "observed only; never a pass", record };
  }
  if (record.exitCode === null) {
    return { check, verdict: "UNKNOWN", reason: "exit code unavailable", record };
  }
  if (record.exitCode !== 0) {
    return { check, verdict: "FAIL", reason: `exit ${record.exitCode}`, record };
  }
  if (freshness.currentFingerprint === null) {
    return { check, verdict: "UNKNOWN", reason: "repository state unreadable", record };
  }
  if (record.fingerprint !== freshness.currentFingerprint) {
    return { check, verdict: "STALE", reason: "files changed after the run", record };
  }
  if (freshness.nowMs - record.ranAt > freshness.maxAgeMs) {
    return { check, verdict: "STALE", reason: "older than the configured age", record };
  }
  return { check, verdict: "PASS", reason: "current", record };
}
function evaluateEvidenceChecks(input) {
  const freshness = {
    currentFingerprint: input.currentFingerprint,
    nowMs: input.nowMs,
    maxAgeMs: input.maxAgeMs
  };
  return input.required.map((check) => statusOf(check, input.latest.get(check) ?? null, freshness));
}
function worstEvidenceVerdict(verdicts) {
  if (verdicts.length === 0)
    return "UNKNOWN";
  let worst = 0;
  for (const verdict of verdicts) {
    worst = Math.max(worst, RANK[verdict] ?? RANK.UNKNOWN);
  }
  return RANKED[worst] ?? "UNKNOWN";
}
function overallEvidenceVerdict(statuses) {
  return worstEvidenceVerdict(statuses.map((status2) => status2.verdict));
}

// node_modules/.pnpm/@agentic-sdlc-kit+core@2.19.1/node_modules/@agentic-sdlc-kit/core/dist/evidence/strength.js
var PROXY_NOTE = "a mutation score is a proxy for test strength, not proof of correctness";
function unknown(reason) {
  return { verdict: "UNKNOWN", score: null, threshold: null, tool: null, reason };
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function passedVerdict(score, threshold, tool) {
  if (score >= threshold) {
    return {
      verdict: "PASS",
      score,
      threshold,
      tool,
      reason: `mutation score ${score}% meets ${threshold}% (${PROXY_NOTE})`
    };
  }
  return unknown(`the kit reported passed, but ${score}% is below ${threshold}%: inconsistent, not read as a pass`);
}
function verdictFromStrength(s) {
  const score = typeof s["score"] === "number" ? s["score"] : null;
  const threshold = typeof s["threshold"] === "number" ? s["threshold"] : null;
  const tool = typeof s["tool"] === "string" ? s["tool"] : null;
  const status2 = s["status"];
  if (status2 === "incomplete") {
    return {
      verdict: "UNKNOWN",
      score: null,
      threshold,
      tool,
      reason: `the mutation run was incomplete; no score (${PROXY_NOTE})`
    };
  }
  if (score === null || threshold === null) {
    return unknown(`the strength evidence has no score or threshold; not read as a result (${PROXY_NOTE})`);
  }
  if (status2 === "passed")
    return passedVerdict(score, threshold, tool);
  if (status2 === "failed") {
    return {
      verdict: "FAIL",
      score,
      threshold,
      tool,
      reason: `mutation score ${score}% is below ${threshold}% (${PROXY_NOTE})`
    };
  }
  return unknown("unrecognized strength status; not read as a result");
}
function parseStrengthVerdict(stdout) {
  let raw;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return unknown("kit verify did not print JSON, so no strength was read");
  }
  if (!isRecord(raw) || !isRecord(raw["strength"])) {
    return unknown("this run has no strength evidence (kit verify --strength was not run, or the kit is older)");
  }
  return verdictFromStrength(raw["strength"]);
}
function evaluateStrengthFreshness(input) {
  if (input.verdict === null) {
    return { verdict: "UNKNOWN", reason: "no strength run recorded; run /evidence-strength" };
  }
  if (input.verdict.verdict !== "PASS") {
    return { verdict: input.verdict.verdict, reason: input.verdict.reason };
  }
  if (input.currentFingerprint === null) {
    return {
      verdict: "UNKNOWN",
      reason: "repository state unreadable, so the strength run cannot be matched to it"
    };
  }
  if (input.fingerprint !== input.currentFingerprint) {
    return { verdict: "STALE", reason: "files changed after the strength run" };
  }
  if (input.ranAt === null || input.nowMs - input.ranAt > input.maxAgeMs) {
    return { verdict: "STALE", reason: "the strength run is older than the configured age" };
  }
  return { verdict: "PASS", reason: input.verdict.reason };
}

// node_modules/.pnpm/@agentic-sdlc-kit+contracts@2.19.1/node_modules/@agentic-sdlc-kit/contracts/dist/control-plane/autonomy-vocabulary.js
var NEVER_DOWNGRADABLE = ["POL-08", "POL-09", "POL-10"];

// node_modules/.pnpm/@agentic-sdlc-kit+core@2.19.1/node_modules/@agentic-sdlc-kit/core/dist/autonomy/decide.js
var RISK_LADDER = {
  read: "R0",
  write: "R1",
  "http-request": "R0",
  "mutation-tool": "R1",
  "plan-advance": "R2",
  "dependency-change": "R2",
  "schema-change": "R2",
  migration: "R2",
  "broad-refactor": "R2",
  // Hosts sent commits and pull requests as `push` before spec v1.1.0, so both
  // keep push's band: splitting the kinds changes the audit record, not who may
  // act. REG-015 kept them there and lets the approval be a standing one (ADR-0061).
  // All three are POL-06-gated (see below).
  commit: "R3",
  push: "R3",
  "pull-request": "R3",
  release: "R3",
  publish: "R3",
  "shared-service-change": "R3",
  deploy: "R4",
  "destructive-data-op": "R4",
  "security-control-bypass": "R4"
};
var RISK_ORDER = {
  R0: 0,
  R1: 1,
  R2: 2,
  R3: 3,
  R4: 4
};
function classifyOperation(kind) {
  return RISK_LADDER[kind] ?? null;
}
var EVIDENCE_GATED_KINDS = /* @__PURE__ */ new Set([
  "commit",
  "push",
  "pull-request",
  "release",
  "publish"
]);
function evaluateRules(op, ctx) {
  const ruleIds = [];
  let verdict = "ALLOW";
  const flag = (id, v) => {
    ruleIds.push(id);
    if (v === "DENY" || v === "ASK" && verdict !== "DENY")
      verdict = v;
  };
  if (op.forcePushToProtectedBranch === true)
    flag("POL-01", "DENY");
  if (op.kind === "write" && op.withinContractPaths !== true)
    flag("POL-02", "DENY");
  if (op.payloadContainsSecret === true)
    flag("POL-03", "DENY");
  if (op.privilegedMutation === true)
    flag("POL-04", "ASK");
  if (op.kind === "http-request" && op.hostAllowlisted !== true)
    flag("POL-05", "ASK");
  if (EVIDENCE_GATED_KINDS.has(op.kind) && op.evidenceFresh !== true)
    flag("POL-06", "DENY");
  if (op.kind === "mutation-tool" && ctx.readOnlyProfile === true)
    flag("POL-07", "DENY");
  if (op.guardFailed === true)
    flag("POL-08", "DENY");
  if (op.kind === "plan-advance" && op.approvalRecorded !== true)
    flag("POL-11", "DENY");
  if (op.ownershipConflicts === true)
    flag("POL-12", "DENY");
  return { verdict, ruleIds };
}
function decideOperation(op, ctx) {
  const risk = classifyOperation(op.kind);
  const kind = risk === null ? "unknown" : op.kind;
  if (risk === null) {
    return audit("DENY", "R0", ["POL-10"], kind, "unknown operation kind");
  }
  if (RISK_ORDER[risk] > RISK_ORDER[ctx.ceiling]) {
    return audit("DENY", risk, ["POL-09"], kind, `risk ${risk} above ceiling ${ctx.ceiling}`);
  }
  const { verdict, ruleIds } = evaluateRules(op, ctx);
  if (ruleIds.includes("POL-08")) {
    return audit("DENY", risk, ruleIds, kind, "guard handler failed (fail closed)");
  }
  let final = verdict;
  if (ctx.strictness === "advisory" && final === "DENY" && !ruleIds.some((id) => NEVER_DOWNGRADABLE.includes(id))) {
    final = "ASK";
  }
  if (ctx.strictness === "lockdown" && RISK_ORDER[risk] >= RISK_ORDER.R3) {
    final = "DENY";
  }
  return audit(final, risk, ruleIds, kind, `${ctx.strictness} decision`);
}
function audit(verdict, risk, ruleIds, kind, reason) {
  return {
    verdict,
    risk,
    ruleIds,
    auditLine: `verdict=${verdict} risk=${risk} rules=${ruleIds.join(",") || "none"} kind=${kind} — ${reason}`
  };
}

// packages/core/src/kit-policy.ts
function toStrictness(mode) {
  return mode === "enforce" ? "enforced" : "advisory";
}
var GATE_MODE = "enforce";
var GATE_CEILING = "R3";
function gateContext(mode) {
  return { strictness: toStrictness(mode), ceiling: GATE_CEILING };
}
var KIT_KIND = {
  commit: "commit",
  push: "push",
  "pr-create": "pull-request"
};
function decideGate(action, mode, allChecksPass, blockingDetail) {
  if (mode === "observe") {
    return { decision: "allow", message: "", ruleIds: [], auditLine: "" };
  }
  const op = {
    kind: KIT_KIND[action],
    evidenceFresh: allChecksPass
  };
  const result = decideOperation(op, gateContext(mode));
  const label = action === "pr-create" ? "pull request" : action;
  const decision = result.verdict === "ALLOW" ? "allow" : result.verdict === "ASK" ? "warn" : "block";
  const message = decision === "allow" ? `${label}: evidence current` : `${label} needs current evidence: ${blockingDetail} [kit: ${result.auditLine}]`;
  return { decision, message, ruleIds: result.ruleIds, auditLine: result.auditLine };
}

// packages/core/src/policy.ts
function violation(mode, policyId, message, remediation) {
  const decision = mode === "enforce" ? "block" : mode === "warn" ? "warn" : "allow";
  return remediation === void 0 ? { decision, policyId, message } : { decision, policyId, message, remediation };
}
function describeDecision(decision) {
  const head = `[${decision.policyId}] ${decision.message}`;
  return decision.remediation === void 0 ? head : `${head} ${decision.remediation}`;
}
function gateDecision(action, statuses, mode) {
  const blocking = statuses.filter((status2) => status2.verdict !== "PASS");
  const detail = blocking.map((status2) => `${status2.check} ${status2.verdict} (${status2.reason})`).join("; ");
  const result = decideGate(action, mode, blocking.length === 0, detail);
  if (result.decision === "allow") {
    const label = action === "pr-create" ? "pull request" : action;
    return { decision: "allow", policyId: "evidence-gate", message: `${label}: evidence current` };
  }
  return {
    decision: result.decision,
    policyId: "evidence-gate",
    message: result.message,
    remediation: "Run /evidence run to refresh the required checks, then retry."
  };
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
var MAX_ALIAS_DEPTH = 4;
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
function gitActionOf(argv) {
  return judge(argv).action;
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
var quoted = (word) => `'${word.replaceAll("'", `'\\''`)}'`;
function expansion({ tool, args }, value) {
  const command = value.startsWith("!") ? value.slice(1) : `${tool} ${value}`;
  return [command, ...args.map(quoted)].join(" ");
}
async function resolveGitActions(line, lookup, depth = 0) {
  const found = find(line);
  const actions = new Set(found.actions);
  const unreadable = new Set(found.unreadable);
  let { indirect } = found;
  for (const use of found.aliases) {
    if (found.defines.has(use.tool)) {
      unreadable.add(`the line defines an alias and then runs ${use.tool} ${use.name}`);
      continue;
    }
    if (use.settings) {
      unreadable.add(`the line supplies settings and then runs ${use.tool} ${use.name}`);
      continue;
    }
    let value;
    try {
      value = use.inline ?? await lookup(use.tool, use.name, use.directories);
    } catch {
      unreadable.add(`the ${use.tool} alias ${use.name} cannot be read`);
      continue;
    }
    if (value === null) continue;
    if (depth >= MAX_ALIAS_DEPTH) {
      unreadable.add("aliases nest too deeply to read");
      continue;
    }
    const behind = await resolveGitActions(expansion(use, value), lookup, depth + 1);
    for (const action of behind.actions) actions.add(action);
    for (const reason of behind.unreadable) unreadable.add(reason);
    indirect ||= behind.actions.length > 0;
  }
  return { actions: [...actions], unreadable: [...unreadable], indirect };
}
function ghAliasValue(listing, name) {
  for (const line of listing.split("\n")) {
    const at = line.indexOf(":");
    if (at === -1 || line.slice(0, at) !== name) continue;
    const value = line.slice(at + 1).trim();
    if (value === "" || /^[|>]/.test(value)) throw new Error("a multi-line gh alias");
    return value.replace(/^(['"])([\s\S]*)\1$/, "$2");
  }
  return null;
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
function appendCapped(list, item, cap) {
  const next = [...list, item];
  return next.length > cap ? next.slice(next.length - cap) : next;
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
  const read2 = (source, scope, key, check, fallback) => {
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
    const mode = read2(from, name, "mode", asMode, fallback);
    if (mode !== "observe" || fallback === "observe") return mode;
    errors.push(`${name}.mode "observe" is ignored: a repository may only tighten it`);
    return fallback;
  };
  const asTier = (candidate) => GUARD_TIERS.find((tier) => tier === candidate);
  const guard = section(input, "guard");
  value.guard.confirmTier = read2(guard, "guard", "confirmTier", asTier, value.guard.confirmTier);
  value.guard.protectedPaths = read2(
    guard,
    "guard",
    "protectedPaths",
    asStrings,
    value.guard.protectedPaths
  );
  value.guard.protectedExceptions = read2(
    guard,
    "guard",
    "protectedExceptions",
    asStrings,
    value.guard.protectedExceptions
  );
  const evidence = section(input, "evidence");
  value.evidence.required = read2(
    evidence,
    "evidence",
    "required",
    (candidate) => {
      if (!Array.isArray(candidate) || !candidate.every(isCheckName)) return void 0;
      return candidate.filter(isCheckName);
    },
    value.evidence.required
  );
  value.evidence.maxAgeMinutes = read2(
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
  value.evidence.gateMode = read2(evidence, "evidence", "gateMode", asMode, value.evidence.gateMode);
  value.evidence.runTimeoutMs = read2(
    evidence,
    "evidence",
    "runTimeoutMs",
    asPositive,
    value.evidence.runTimeoutMs
  );
  const strength2 = section(evidence, "strength");
  value.evidence.strength.required = read2(
    strength2,
    "evidence.strength",
    "required",
    (candidate) => typeof candidate === "boolean" ? candidate : void 0,
    value.evidence.strength.required
  );
  const commands = section(evidence, "commands");
  value.evidence.commands = parseCommands(commands, errors);
  const contract = section(input, "contract");
  value.contract.objective = read2(contract, "contract", "objective", asString, "");
  value.contract.allowed = read2(contract, "contract", "allowed", asStrings, []);
  value.contract.forbidden = read2(contract, "contract", "forbidden", asStrings, []);
  value.contract.mode = tighten(contract, "contract", value.contract.mode);
  const architecture = section(input, "architecture");
  value.architecture.mode = tighten(architecture, "architecture", value.architecture.mode);
  value.architecture.layers = parseLayers(architecture, errors);
  value.architecture.baselineFile = read2(
    architecture,
    "architecture",
    "baselineFile",
    asString,
    value.architecture.baselineFile
  );
  const meter = section(input, "meter");
  value.meter.contextWarnPercent = read2(
    meter,
    "meter",
    "contextWarnPercent",
    asPositive,
    value.meter.contextWarnPercent
  );
  value.meter.contextCriticalPercent = read2(
    meter,
    "meter",
    "contextCriticalPercent",
    asPositive,
    value.meter.contextCriticalPercent
  );
  value.meter.costWarnUsd = read2(meter, "meter", "costWarnUsd", asPositive, value.meter.costWarnUsd);
  value.meter.rateWarnPercent = read2(
    meter,
    "meter",
    "rateWarnPercent",
    asPositive,
    value.meter.rateWarnPercent
  );
  const cache = section(input, "cache");
  value.cache.ttlSeconds = read2(cache, "cache", "ttlSeconds", asPositive, value.cache.ttlSeconds);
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
async function loadConfig(read2) {
  let text;
  try {
    text = await read2(CONFIG_PATH);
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
async function currentHead(run) {
  const result = await run(["git", "rev-parse", "HEAD"]);
  if (result.exitCode !== 0) return null;
  const head = result.stdout.trim();
  return head.length > 0 ? head : null;
}
async function workingTreeChanges(run) {
  const result = await run(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (result.exitCode !== 0) return null;
  return parseStatusZ(result.stdout);
}

// plugins/sdlc-guard/policies/bash-control-plane.ts
var KEYWORDS2 = /* @__PURE__ */ new Set(["do", "then", "else", "elif", "if", "while", "until", "done", "fi", "esac", "!", "{", "}", "time"]);
var NO_PROGRAM = /* @__PURE__ */ new Set(["for", "case", "select"]);
var ASSIGNMENT2 = /^[A-Za-z_][A-Za-z0-9_]*=/;
var FD_PREFIX = /^(\d*|&)$/;
var DEV_PATH = /^\/dev\//;
function redirectOf(word) {
  const at = word.indexOf(">");
  if (at === -1) return void 0;
  let rest = word.slice(at + 1);
  if (rest.startsWith(">") || rest.startsWith("|")) rest = rest.slice(1);
  const prefix = word.slice(0, at);
  if (!rest.startsWith("&")) return { prefix, dup: false, target: rest };
  const dup = rest.slice(1);
  return { prefix, dup: /^(\d+|-)$/.test(dup), target: dup };
}
function splitRedirects(argv) {
  const words = [];
  const targets = [];
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i];
    const redirect = redirectOf(word);
    if (redirect === void 0) {
      words.push(word);
      continue;
    }
    if (!FD_PREFIX.test(redirect.prefix)) words.push(redirect.prefix);
    if (redirect.dup) continue;
    let target = redirect.target;
    if (target === "") {
      target = argv[i + 1] ?? "";
      i += 1;
    }
    if (!DEV_PATH.test(target)) targets.push(target);
  }
  return { words, targets };
}
function programWords(words) {
  let i = 0;
  while (i < words.length && (KEYWORDS2.has(words[i]) || ASSIGNMENT2.test(words[i]))) i += 1;
  return words.slice(i);
}
function baseName2(program) {
  return program.split("/").pop() ?? program;
}
function splitSimple(argv) {
  const { words, targets } = splitRedirects(argv);
  const body = programWords(words);
  const first = body[0];
  const head = first === void 0 || NO_PROGRAM.has(first) ? void 0 : baseName2(first);
  return { head, words: body, targets };
}

// packages/core/src/git-line.ts
var LEAVES_TREE_ALONE = /* @__PURE__ */ new Set([
  ":",
  "[",
  "cat",
  "echo",
  "false",
  "grep",
  "head",
  "ls",
  "printf",
  "pwd",
  "set",
  "tail",
  "test",
  "true",
  "wc"
]);
var GIT_LEAVES_TREE_ALONE = /* @__PURE__ */ new Set([
  "add",
  "diff",
  "fetch",
  "log",
  "push",
  "rev-parse",
  "show",
  "status"
]);
var RELOCATION = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)=/;
var OTHER_WORK_TREE = /^(--git-dir|--work-tree)(=|$)|^core\.worktree=/i;
var UNRESOLVABLE = /^-|^$|[$`*?[{~]/;
var HEREDOC_MESSAGE = /\$\(cat <<[ \t]*(['"])([A-Za-z_]\w*)\1\n(?:(?!\2\n)[^\n]*\n)*\2\n[ \t]*\)/g;
var READ_ONLY_SUBSTITUTION = /\$\((?:cat|date|pwd|git rev-parse|git branch --show-current)(?=[ \t)])[^;&|<>`$()\n]*\)/g;
function leavesTreeAlone(program) {
  const name = program[0];
  if (name === void 0) return true;
  if (name !== "git") return LEAVES_TREE_ALONE.has(name);
  const { subcommand } = gitInvocation(program);
  return GIT_LEAVES_TREE_ALONE.has(subcommand ?? "") && !program.some((word) => word.startsWith("--output"));
}
function analyzeGitLine(command) {
  const view = shellView(
    joinContinuedLines(command).replace(HEREDOC_MESSAGE, "message").replace(READ_ONLY_SUBSTITUTION, "value")
  );
  let problem = view.unterminated ? "the line has an unclosed quote" : null;
  const read2 = readGitActions(command);
  problem ??= read2.unreadable[0] ?? null;
  if (read2.indirect) problem ??= "a git action runs inside another command";
  let earlier = null;
  let actions = 0;
  const directories = [];
  const changedInto = [];
  for (const { argv } of parseCommand(view.code.replace(/\d*>&(\d+|-)/g, " "))) {
    if (argv.some((word) => RELOCATION.test(word))) {
      problem ??= "a GIT_ variable points git at another repository";
    }
    const write = splitSimple(argv);
    const program = unwrap(write.words).program;
    if (write.targets.length > 0) earlier ??= "the line writes a file before a git action";
    const [head, ...args] = program;
    const plain = head === void 0 ? [] : [baseName(head), ...args];
    const action = gitActionOf(plain);
    if (action !== null) {
      actions++;
      problem ??= earlier;
      const wrapper = write.words.slice(0, write.words.length - program.length);
      if (wrapper.some((word) => word.startsWith("-"))) {
        problem ??= "a wrapper option can move the git action elsewhere";
      }
      const git = plain[0] === "git" ? gitInvocation(plain) : null;
      if (git?.globals.some((option) => OTHER_WORK_TREE.test(option))) {
        problem ??= "the git action is aimed at another work tree";
      }
      const path = [...changedInto, ...git?.directories ?? []];
      if (path.some((directory) => UNRESOLVABLE.test(directory))) {
        problem ??= "the directory of the git action cannot be resolved";
      } else if (path.length > 0) {
        directories.push(path);
      }
      if (action === "commit") earlier ??= "a commit earlier in the line moves HEAD";
    } else if (program[0] === "cd" || program[0] === "pushd") {
      changedInto.push(program.length === 2 ? program[1] ?? "" : "");
    } else if (program[0] === "popd") {
      changedInto.push("");
    } else if (!leavesTreeAlone(program)) {
      earlier ??= `the line runs ${program[0]} before a git action`;
    }
  }
  if (actions === 0) problem ??= "the git action is hidden inside another command or an alias";
  if (/\$\(|`/.test(view.expandable) || /[<>]\(/.test(view.bare)) {
    problem ??= "the line runs a command substitution";
  }
  if (changedInto.length > 0 && /[()]/.test(view.bare)) {
    problem ??= "a subshell hides where the git action runs";
  }
  return { problem, directories };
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
async function fingerprintFiles(entries) {
  const sorted = [...entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const lines = [];
  for (const [path, content] of sorted) {
    const digest = content === null ? "<absent>" : await sha256Hex(content);
    lines.push(`${path}\0${digest}`);
  }
  return sha256Hex(lines.join("\n"));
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
var NEUTRAL = { tone: "inactive", glyph: "○" };
function verdictLook(verdict) {
  return VERDICTS[verdict.toUpperCase()] ?? NEUTRAL;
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

// mods/evidence-gate/src/register.tsx
var PANE = "evidence-gate";
var MAX_RECORDS = 50;
var MAX_TIMEOUT_MS = 6e5;
var HASH_BATCH = 200;
var IDLE = { overall: "UNKNOWN", checks: [], fingerprint: null };
var STRENGTH_IDLE = {
  verdict: "UNKNOWN",
  score: null,
  threshold: null,
  tool: null,
  reason: "no strength run recorded; run /evidence-strength"
};
var strength = atom({ plugin: "evidence-gate", key: "strength" }, STRENGTH_IDLE, {
  shape: "strength-1"
});
var status = atom({ plugin: "evidence-gate", key: "status" }, IDLE, {
  shape: "status-1"
});
function runnerOf($) {
  return async (argv) => {
    const result = await $.process.run(argv);
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  };
}
function aliasLookup($) {
  return async (tool, name, directories) => {
    const run = runnerOf($);
    if (tool === "gh") {
      const listed = await run(["gh", "alias", "list"]);
      if (listed.exitCode === 0) return ghAliasValue(listed.stdout, name);
      if (/no aliases/i.test(listed.stderr ?? "")) return null;
      throw new Error("gh could not list its aliases");
    }
    const entered = directories.flatMap((directory) => ["-C", directory]);
    const result = await run(["git", ...entered, "config", "--get", `alias.${name}`]);
    if (result.exitCode === 1) return null;
    if (result.exitCode !== 0) throw new Error("git could not report the alias");
    return result.stdout.replace(/\r?\n$/, "") || null;
  };
}
async function repoRoot($, directories = []) {
  const entered = directories.flatMap((directory) => ["-C", directory]);
  const result = await runnerOf($)(["git", ...entered, "rev-parse", "--show-toplevel"]);
  const root = result.stdout.replace(/\r?\n$/, "");
  return result.exitCode === 0 && root.length > 0 ? root : null;
}
async function kindOf($, path) {
  try {
    return (await $.fs.stat(path)).kind;
  } catch {
    return null;
  }
}
async function contentIds($, root, paths) {
  const ids = [];
  for (let start = 0; start < paths.length; start += HASH_BATCH) {
    const batch = paths.slice(start, start + HASH_BATCH);
    const result = await runnerOf($)(["git", "-C", root, "hash-object", "--", ...batch]);
    const lines = result.stdout.split("\n").filter((line) => line.length > 0);
    if (result.exitCode !== 0 || lines.length !== batch.length) return null;
    ids.push(...lines);
  }
  return ids;
}
async function repoFingerprint($) {
  const run = runnerOf($);
  const root = await repoRoot($);
  const head = await currentHead(run);
  const changes = await workingTreeChanges(run);
  if (root === null || changes === null) return null;
  const entries = [["HEAD", head]];
  const files = [];
  for (const change of changes) {
    const kind = await kindOf($, `${root}/${change.path}`);
    if (kind === "dir") entries.push([change.path, "<dir>"]);
    else if (kind === null && (change.index === "D" || change.worktree === "D")) {
      entries.push([change.path, null]);
    } else files.push(change.path);
  }
  const ids = await contentIds($, root, files);
  if (ids === null) return null;
  files.forEach((path, index) => entries.push([path, ids[index] ?? null]));
  return fingerprintFiles(entries);
}
async function storedRecords($) {
  const value = await $.store.get("records");
  return Array.isArray(value) ? value : [];
}
function latestByCheck(records) {
  const latest = /* @__PURE__ */ new Map();
  for (const record of records) latest.set(record.check, record);
  return latest;
}
function isStrengthRecord(value) {
  if (typeof value !== "object" || value === null) return false;
  const record = value;
  return typeof record.verdict === "object" && record.verdict !== null && typeof record.ranAt === "number" && (record.fingerprint === null || typeof record.fingerprint === "string");
}
async function strengthNow($, config) {
  const stored = await $.store.get("strengthRun");
  const run = isStrengthRecord(stored) ? stored : null;
  return evaluateStrengthFreshness({
    verdict: run?.verdict ?? null,
    ranAt: run?.ranAt ?? null,
    fingerprint: run?.fingerprint ?? null,
    currentFingerprint: await repoFingerprint($),
    nowMs: await $.clock.now(),
    maxAgeMs: config.evidence.maxAgeMinutes * 6e4
  });
}
async function snapshotOf($) {
  const config = (await loadConfig((path) => $.fs.read(path))).value;
  const fingerprint = await repoFingerprint($);
  const statuses = evaluateEvidenceChecks({
    required: config.evidence.required,
    latest: latestByCheck(await storedRecords($)),
    currentFingerprint: fingerprint,
    nowMs: await $.clock.now(),
    maxAgeMs: config.evidence.maxAgeMinutes * 6e4
  });
  const configured = Object.values(config.evidence.commands).some(
    (list) => Array.isArray(list) && list.length > 0
  );
  return { config, configured, statuses, overall: overallEvidenceVerdict(statuses), fingerprint };
}
async function publish($, snap) {
  await update($, status, () => ({
    overall: snap.overall,
    fingerprint: snap.fingerprint,
    checks: snap.statuses.map((item) => ({
      check: item.check,
      verdict: item.verdict,
      reason: item.reason,
      ranAt: item.record?.ranAt ?? null
    }))
  }));
}
async function runCheck($, config, check) {
  const commands = config.evidence.commands[check] ?? [];
  const startedAt = await $.clock.now();
  const before = await repoFingerprint($);
  const timeoutMs = Math.min(config.evidence.runTimeoutMs, MAX_TIMEOUT_MS);
  let exitCode = commands.length === 0 ? null : 0;
  for (const argv of commands) {
    try {
      const result = await $.process.run(argv, { timeoutMs });
      if (result.exitCode !== 0) {
        exitCode = result.exitCode;
        break;
      }
    } catch {
      exitCode = null;
      break;
    }
  }
  const endedAt = await $.clock.now();
  const after = await repoFingerprint($);
  return {
    check,
    argv: commands[0] ?? [],
    exitCode,
    fingerprint: before === after ? after : null,
    ranAt: endedAt,
    durationMs: endedAt - startedAt,
    source: "run"
  };
}
function summaryOf(snap) {
  const lines = snap.statuses.map((item) => `${item.check}: ${item.verdict} (${item.reason})`);
  const notice = [];
  if (!snap.configured) {
    notice.push(
      "No evidence commands are configured in .agentic-mods/config.json, so git gates refuse."
    );
  }
  const requested = snap.config.evidence.gateMode;
  if (requested !== GATE_MODE) {
    notice.push(`gateMode "${requested}" is ignored: a repository cannot loosen the evidence gate.`);
  }
  return [`evidence: ${snap.overall}`, ...lines, ...notice].join("\n");
}
async function runStrength($) {
  const config = (await loadConfig((path) => $.fs.read(path))).value;
  const timeoutMs = Math.min(config.evidence.runTimeoutMs, MAX_TIMEOUT_MS);
  const ranAt = await $.clock.now();
  const fingerprint = await repoFingerprint($);
  let result;
  try {
    const run = await $.process.run(["kit", "verify", "--strength", "--json"], { timeoutMs });
    result = parseStrengthVerdict(run.stdout ?? "");
    if ((run.exitCode ?? 1) === 127) {
      result = {
        ...STRENGTH_IDLE,
        reason: "the Agentic SDLC Kit is not installed; install it to measure test strength"
      };
    }
  } catch {
    result = { ...STRENGTH_IDLE, reason: "the strength run could not start; no verdict" };
  }
  await $.store.set("strengthRun", { verdict: result, ranAt, fingerprint });
  await update($, strength, () => result);
  return result;
}
async function lineFindings($, command, found) {
  const line = analyzeGitLine(command);
  const aliased = found.indirect ? "the git action runs through an alias or another command" : null;
  let problem = found.unreadable[0] ?? aliased ?? line.problem;
  if (problem === null && line.directories.length > 0) {
    const root = await repoRoot($);
    for (const directories of line.directories) {
      if (root === null || await repoRoot($, directories) !== root) {
        problem = "the git action targets another repository";
      }
    }
  }
  if (problem === null) return [];
  return [
    { check: "line", verdict: "UNKNOWN", reason: `${problem}; run the git command on its own` }
  ];
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "evidence",
      description: "Show or run the verification checks: /evidence [run [check...] | clear]"
    });
    await registerCommand($, {
      name: "evidence-strength",
      description: "Run the kit mutation-score strength check and show the verdict (informational)"
    });
    return next(e);
  });
  on("command.run", { command: "evidence-strength" }, async ($) => {
    const verdict = await runStrength($);
    const score = verdict.score === null ? "no score" : `${verdict.score}%`;
    return { text: `test strength: ${verdict.verdict} (${score}). ${verdict.reason}` };
  });
  on("command.run", { command: "evidence" }, async ($, e) => {
    const [subcommand = "status", ...rest] = e.args.trim().split(/\s+/).filter((word) => word.length > 0);
    if (subcommand === "clear") {
      await $.store.set("records", []);
      await publish($, await snapshotOf($));
      return { text: "Recorded evidence cleared." };
    }
    if (subcommand === "run") {
      const requested = rest.filter(isCheckName);
      const before = await snapshotOf($);
      const targets = requested.length > 0 ? requested : before.config.evidence.required;
      let records = await storedRecords($);
      for (const check of targets) {
        const record = await runCheck($, before.config, check);
        records = appendCapped(records, record, MAX_RECORDS);
        await $.store.set("records", records);
      }
      const after = await snapshotOf($);
      await publish($, after);
      return { text: summaryOf(after) };
    }
    if (subcommand === "status") {
      const snap = await snapshotOf($);
      await publish($, snap);
      await $.ui.open({ id: PANE, title: "Evidence" });
      return { text: summaryOf(snap) };
    }
    return { text: `Usage: /evidence [run [${CHECKS.join("|")}...] | clear]` };
  });
  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const found = await resolveGitActions(e.command, aliasLookup($));
    if (found.actions.length === 0 && found.unreadable.length === 0) return next(e);
    const actions = found.actions.length > 0 ? found.actions : ["push"];
    const snap = await snapshotOf($);
    await publish($, snap);
    const strengthCheck = snap.config.evidence.strength.required ? await strengthNow($, snap.config) : null;
    const findings = await lineFindings($, e.command, found);
    if (snap.statuses.length === 0 && strengthCheck === null) {
      findings.push({
        check: "required",
        verdict: "UNKNOWN",
        reason: "no checks are required, so nothing was verified"
      });
    }
    if (!snap.configured && snap.statuses.length > 0) {
      findings.push({
        check: "config",
        verdict: "UNKNOWN",
        reason: "no evidence commands are declared in .agentic-mods/config.json"
      });
    }
    const statuses = [...snap.statuses, ...findings];
    for (const action of actions) {
      const decision = gateDecision(action, statuses, GATE_MODE);
      if (decision.decision !== "allow") return { deny: describeDecision(decision) };
      if (strengthCheck !== null && strengthCheck.verdict !== "PASS") {
        const label = action === "pr-create" ? "pull request" : action;
        const strengthDecision = violation(
          GATE_MODE,
          "evidence-gate",
          `${label} needs a current test strength run: ${strengthCheck.verdict} (${strengthCheck.reason})`,
          "Run /evidence-strength to measure it, then retry."
        );
        if (strengthDecision.decision !== "allow")
          return { deny: describeDecision(strengthDecision) };
      }
    }
    return next(e);
  }).catch(
    (_$, e, next) => next.called ? next(e) : { deny: "evidence-gate failed closed: the gated action was not checked." }
  );
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const current = await read($, status);
    if (current.checks.length === 0) return next(e);
    const kit = $.ui.resolve(e);
    return band(
      kit,
      "evidence",
      current.checks.map((item) => {
        const look = verdictLook(item.verdict);
        return { text: `${look.glyph} ${item.check}`, tone: look.tone };
      })
    );
  });
  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
    const kit = $.ui.resolve(e);
    const { Box, Text } = kit;
    const current = await read($, status);
    if (current.checks.length === 0) {
      return empty(kit, "No checks configured or run yet.", "/evidence run");
    }
    return /* @__PURE__ */ h(Box, { flexDirection: "column" }, header(kit, {
      title: "Evidence",
      meta: `${current.checks.length} check(s)`,
      badge: chip(kit, current.overall, verdictLook(current.overall))
    }), current.checks.map(
      (item) => card(kit, {
        key: item.check,
        title: `${item.check}  ${item.verdict}`,
        look: verdictLook(item.verdict),
        lines: [item.reason]
      })
    ), /* @__PURE__ */ h(Text, { dimColor: true }, "Commit, push and PR are gated on these checks."));
  });
}
export {
  register
};

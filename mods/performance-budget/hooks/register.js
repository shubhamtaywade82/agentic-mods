// mods/performance-budget/src/register.tsx
import { atom, update } from "claude-code";

// node_modules/.pnpm/@agentic-sdlc-kit+core@2.19.1/node_modules/@agentic-sdlc-kit/core/dist/evidence/checks.js
var RANKED = ["PASS", "STALE", "UNKNOWN", "FAIL"];
var RANK = {
  PASS: 0,
  STALE: 1,
  UNKNOWN: 2,
  FAIL: 3
};
function worstEvidenceVerdict(verdicts) {
  if (verdicts.length === 0)
    return "UNKNOWN";
  let worst = 0;
  for (const verdict of verdicts) {
    worst = Math.max(worst, RANK[verdict] ?? RANK.UNKNOWN);
  }
  return RANKED[worst] ?? "UNKNOWN";
}

// packages/core/src/policy.ts
function worstVerdict(verdicts) {
  return worstEvidenceVerdict(verdicts);
}

// packages/core/src/budgets.ts
function parseMetrics(format, text) {
  if (format === "go-bench") return parseGoBench(text);
  const parsed = JSON.parse(text);
  switch (format) {
    case "generic":
      return parseGeneric(parsed);
    case "vite-stats":
      return parseStats(parsed);
    case "jmh":
      return parseJmh(parsed);
    case "pytest-benchmark":
      return parsePytest(parsed);
  }
}
function asRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}
function parseGeneric(parsed) {
  const list = Array.isArray(parsed) ? parsed : asRecord(parsed)?.["metrics"];
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const record = asRecord(item);
    if (record === null || typeof record["name"] !== "string" || typeof record["value"] !== "number" || !Number.isFinite(record["value"])) {
      continue;
    }
    out.push({
      name: record["name"],
      value: record["value"],
      unit: typeof record["unit"] === "string" ? record["unit"] : ""
    });
  }
  return out;
}
function parseStats(parsed) {
  const assets = asRecord(parsed)?.["assets"];
  if (!Array.isArray(assets)) return [];
  let total = 0;
  for (const asset of assets) {
    const record = asRecord(asset);
    if (record === null || typeof record["size"] !== "number") continue;
    const name = typeof record["name"] === "string" ? record["name"] : "";
    if (/\.(js|mjs|css)$/.test(name)) total += record["size"];
  }
  return [{ name: "bundle-total", value: total, unit: "bytes" }];
}
function parseJmh(parsed) {
  if (!Array.isArray(parsed)) return [];
  const out = [];
  for (const item of parsed) {
    const record = asRecord(item);
    const primary = asRecord(record?.["primaryMetric"]);
    if (record === null || primary === null || typeof record["benchmark"] !== "string" || typeof primary["score"] !== "number") {
      continue;
    }
    out.push({
      name: record["benchmark"],
      value: primary["score"],
      unit: typeof primary["scoreUnit"] === "string" ? primary["scoreUnit"] : ""
    });
  }
  return out;
}
function parsePytest(parsed) {
  const benchmarks = asRecord(parsed)?.["benchmarks"];
  if (!Array.isArray(benchmarks)) return [];
  const out = [];
  for (const item of benchmarks) {
    const record = asRecord(item);
    const stats = asRecord(record?.["stats"]);
    if (record === null || stats === null || typeof record["name"] !== "string") continue;
    if (typeof stats["mean"] !== "number") continue;
    out.push({ name: record["name"], value: stats["mean"], unit: "s" });
  }
  return out;
}
function parseGoBench(text) {
  const out = [];
  for (const line of text.split("\n")) {
    const match = /^(Benchmark\S+?)(?:-\d+)?\s+\d+\s+([\d.]+)\s+ns\/op/.exec(line.trim());
    if (match === null) continue;
    out.push({ name: match[1] ?? "", value: Number(match[2]), unit: "ns/op" });
  }
  return out;
}
function evaluateBudgets(metrics, budgets) {
  return budgets.map((budget) => {
    const metric = metrics.find((candidate) => candidate.name === budget.name);
    if (metric === void 0) {
      return {
        name: budget.name,
        value: null,
        max: budget.max,
        unit: budget.unit,
        verdict: "UNKNOWN",
        reason: "no measurement"
      };
    }
    if (metric.unit !== budget.unit) {
      return {
        name: budget.name,
        value: metric.value,
        max: budget.max,
        unit: budget.unit,
        verdict: "UNKNOWN",
        reason: `unit ${metric.unit || "none"} does not match ${budget.unit}`
      };
    }
    const within = metric.value <= budget.max;
    return {
      name: budget.name,
      value: metric.value,
      max: budget.max,
      unit: budget.unit,
      verdict: within ? "PASS" : "FAIL",
      reason: within ? "within budget" : "over budget"
    };
  });
}

// packages/core/src/paths.ts
var STATE_DIR = ".agentic-mods";
function normalizePath(input) {
  let path = input.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  while (path.startsWith("./")) path = path.slice(2);
  return path;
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
async function readJsonFile(read, path) {
  let text;
  try {
    text = await read(path);
  } catch {
    return { kind: "missing" };
  }
  try {
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid", reason: `${path} is not valid JSON; fix or remove it` };
  }
}

// packages/core/src/hash.ts
var encoder = new TextEncoder();

// mods/performance-budget/src/register.tsx
var FORMATS = [
  "generic",
  "vite-stats",
  "jmh",
  "pytest-benchmark",
  "go-bench"
];
var IDLE = { verdict: "UNKNOWN", rows: ["no measurement checked yet"] };
var status = atom({ plugin: "performance-budget", key: "status" }, IDLE, {
  shape: "status-1"
});
async function budgetsOf($) {
  const file = await readJsonFile((path) => $.fs.read(path), ".agentic-mods/budgets.json");
  if (file.kind === "invalid") return { error: file.reason };
  if (file.kind === "missing" || !Array.isArray(file.value)) return [];
  return file.value.filter(
    (item) => typeof item === "object" && item !== null && typeof item.name === "string" && typeof item.max === "number" && typeof item.unit === "string"
  );
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "perf",
      description: "Check a measurement against budgets: /perf check <generic|vite-stats|jmh|pytest-benchmark|go-bench> <path>"
    });
    return next(e);
  });
  on("command.run", { command: "perf" }, async ($, e) => {
    const [subcommand = "", format = "", ...rest] = e.args.trim().split(/\s+/);
    const chosen = FORMATS.find((value) => value === format);
    if (subcommand !== "check" || chosen === void 0 || rest.length === 0) {
      return { text: `Usage: /perf check <${FORMATS.join("|")}> <path>` };
    }
    const path = normalizePath(rest.join(" "));
    const budgets = await budgetsOf($);
    if (!Array.isArray(budgets)) return { text: budgets.error };
    if (budgets.length === 0) {
      return { text: "No budgets: add .agentic-mods/budgets.json as a list of {name, max, unit}." };
    }
    let metrics;
    try {
      metrics = parseMetrics(chosen, await $.fs.read(path));
    } catch (error) {
      return {
        text: `Cannot read or parse ${path} as ${chosen}: ${error instanceof Error ? error.message : "unknown error"}`
      };
    }
    const rows = evaluateBudgets(metrics, budgets);
    const verdict = worstVerdict(rows.map((row) => row.verdict));
    const lines = rows.map((row) => {
      const value = row.value === null ? "missing" : `${row.value} ${row.unit}`;
      return `${row.name}: ${row.verdict} (${value}, budget ${row.max} ${row.unit}, ${row.reason})`;
    });
    await update($, status, () => ({ verdict, rows: lines }));
    return { text: lines.join("\n") };
  });
}
export {
  register
};

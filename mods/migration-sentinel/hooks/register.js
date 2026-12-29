// mods/migration-sentinel/src/register.tsx
import { atom, update } from "claude-code";

// packages/core/src/log.ts
function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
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

// packages/core/src/hash.ts
var encoder = new TextEncoder();

// packages/core/src/migrations.ts
var RULES = [
  {
    id: "drop-object",
    severity: "destructive",
    pattern: /\bDROP\s+(TABLE|COLUMN|SCHEMA|DATABASE)\b/i
  },
  { id: "truncate", severity: "destructive", pattern: /\bTRUNCATE\b/i },
  { id: "rename", severity: "destructive", pattern: /\bRENAME\s+(COLUMN|TO)\b/i },
  {
    id: "update-without-where",
    severity: "destructive",
    pattern: /\bUPDATE\s+\w+\s+SET\b(?![^;]*\bWHERE\b)/i
  },
  {
    id: "not-null-without-default",
    severity: "review",
    pattern: /\bADD\s+COLUMN\s+(?![^;]*\bDEFAULT\b)[^;]*\bNOT\s+NULL\b/i
  },
  {
    id: "set-not-null",
    severity: "review",
    pattern: /\bALTER\s+COLUMN\s+\S+\s+SET\s+NOT\s+NULL\b/i
  },
  {
    id: "index-not-concurrent",
    severity: "review",
    pattern: /\bCREATE\s+(UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY\b)/i
  },
  { id: "drop-table-rb", severity: "destructive", pattern: /^\s*drop_table\b/ },
  {
    id: "remove-column",
    severity: "destructive",
    pattern: /^\s*remove_(?:column|columns|reference|belongs_to)\b/
  },
  {
    id: "rename-rails",
    severity: "destructive",
    pattern: /^\s*rename_(?:column|table|index)\b/
  },
  { id: "change-column", severity: "destructive", pattern: /^\s*change_column\b/ },
  {
    id: "change-column-null",
    severity: "review",
    pattern: /^\s*change_column_null\b[^#\n]*\bfalse\b/
  },
  {
    id: "add-column-not-null",
    severity: "review",
    pattern: /^\s*add_(?:column|reference|belongs_to)\b(?![^#\n]*\bdefault\s*:)[^#\n]*\bnull:\s*false\b/
  },
  {
    id: "add-index-not-concurrent",
    severity: "review",
    pattern: /^\s*add_index\b(?![^#\n]*\balgorithm:\s*:concurrently\b)/
  }
];
function classifyMigrationSql(text) {
  const findings = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (/reviewed:/i.test(line)) return;
    for (const rule of RULES) {
      if (rule.pattern.test(line)) {
        findings.push({
          severity: rule.severity,
          rule: rule.id,
          line: index + 1,
          text: line.trim().slice(0, 200)
        });
      }
    }
  });
  return findings;
}
var MIGRATION_PATH = /(^|\/)(migrations?|db\/migrate|flyway|liquibase|alembic\/versions|prisma\/migrations)(\/|$)|\.sql$/i;

// packages/core/src/unchecked.ts
function noteUnchecked(ran, note) {
  if (ran.deny !== void 0 || ran.isError === true) return ran;
  return { ...ran, context: [...ran.context ?? [], note] };
}

// mods/migration-sentinel/src/register.tsx
var IDLE = { verdict: "UNKNOWN", findings: [] };
var status = atom({ plugin: "migration-sentinel", key: "status" }, IDLE, {
  shape: "status-1"
});
function verdictOf(findings) {
  if (findings.some((item) => item.severity === "destructive")) return "FAIL";
  if (findings.length > 0) return "UNKNOWN";
  return "PASS";
}
async function publish($, path, findings) {
  const lines = findings.map(
    (item) => `${path}:${item.line} ${item.severity} ${item.rule}: ${truncate(item.text, 160)}`
  );
  await update($, status, () => ({ verdict: verdictOf(findings), findings: lines.slice(0, 50) }));
  for (const finding of findings) {
    if (finding.severity === "destructive") {
      $.ui.toast(`migration-sentinel: ${finding.rule} in ${path}. Review before release.`);
    }
  }
}
var UNCHECKED = "migration-sentinel: the edit was made, but checking it for destructive SQL failed. Review this migration by hand.";
async function markUnchecked($, path) {
  try {
    await update($, status, (state) => ({
      ...state,
      verdict: state.verdict === "FAIL" ? "FAIL" : "UNKNOWN",
      findings: [`${path}: not checked; review it by hand`, ...state.findings].slice(0, 50)
    }));
  } catch {
  }
}
async function goOnUnchecked($, path, ran) {
  const result = await ran;
  const noted = noteUnchecked(result, UNCHECKED);
  if (noted === result) return result;
  await markUnchecked($, path);
  try {
    $.ui.toast(UNCHECKED);
  } catch {
  }
  return noted;
}
function register(on) {
  on("session.start", async ($, e, next) => {
    await registerCommand($, {
      name: "migration",
      description: "Check a migration file: /migration check <path>"
    });
    return next(e);
  });
  on("command.run", { command: "migration" }, async ($, e) => {
    const [subcommand = "", ...rest] = e.args.trim().split(/\s+/);
    if (subcommand !== "check" || rest.length === 0) {
      return { text: "Usage: /migration check <path to a migration file>" };
    }
    const path = normalizePath(rest.join(" "));
    let sql;
    try {
      sql = await $.fs.read(path);
    } catch {
      return { text: `Cannot read ${path}. Check the path, relative to the repository root.` };
    }
    const findings = classifyMigrationSql(sql);
    await publish($, path, findings);
    if (findings.length === 0) return { text: `${path}: no destructive or locking patterns found.` };
    return {
      text: findings.map((item) => `line ${item.line}: ${item.severity} ${item.rule}`).join("\n")
    };
  });
  on("tool.call", { tool: "Edit" }, async ($, e, next) => {
    if (MIGRATION_PATH.test(e.file_path)) {
      await publish($, e.file_path, classifyMigrationSql(e.new_string));
    }
    return next(e);
  }).catch(($, e, next) => goOnUnchecked($, e.file_path, next(e)));
  on("tool.call", { tool: "Write" }, async ($, e, next) => {
    if (MIGRATION_PATH.test(e.file_path)) {
      await publish($, e.file_path, classifyMigrationSql(e.content));
    }
    return next(e);
  }).catch(($, e, next) => goOnUnchecked($, e.file_path, next(e)));
}
export {
  register
};

// plugins/sdlc-guard/policies/approval-prompt.ts
//
// The text of the approval dialog. Pure: no host calls, so the wording is unit-tested. The host
// renders the question as plain text, so the layout is labelled lines with blank lines between
// sections and the command indented, never markdown.

import type { ActionCategory } from './types';

/** Same wording as the host's own permission dialog, so the two read alike. */
export const APPROVE = 'Allow once';
export const APPROVE_SESSION = 'Allow for this session';
export const APPROVE_ALWAYS = 'Allow always';
export const DENY = 'Deny';

// A command past head + tail is cut in the middle, never at the end: a long command's last words
// (`; rm -rf ~`) are the ones a reader most needs to see before approving it.
export const MAX_COMMAND_HEAD = 300;
export const MAX_COMMAND_TAIL = 150;
const MAX_TARGETS_SHOWN = 3;
const INDENT = '    ';
const SOURCE_TAG = '(sdlc-guard)';

/** What the classifier found: every flagged category and path in the command, not just the first. */
export interface ApprovalDetail {
  categories: ActionCategory[];
  paths: string[];
}

// A Record, not a switch: a new ActionCategory fails the type check until it has a sentence.
const CATEGORY_WORDING: Record<ActionCategory, string> = {
  'file.delete': 'Deletes files',
  'file.bulk-modify': 'Changes many files at once',
  'file.sensitive-modify': 'Changes a sensitive file',
  'db.migrate': 'Runs a database migration',
  'db.mutate-dev': 'Changes data in a development database',
  'db.mutate-production': 'Changes data in a production database',
  'git.force-push': 'Force-pushes, overwriting remote history',
  'git.rebase': 'Rewrites commit history (rebase)',
  'git.destructive': 'Discards git changes or history',
  'shell.remote-exec': 'Runs a script fetched from the network',
  'shell.unparsed': 'Runs a command the guard could not parse',
  'release.publish': 'Publishes a release',
  'release.deploy': 'Deploys to an environment',
  'kit.human-only': 'Runs a kit operation reserved for a human',
  'control-plane.write': 'Writes to kit-owned state',
};

/** Strips a leading `sdlc-guard: ` prefix so UI output does not repeat the plugin name. */
export function withoutPrefix(reason: string): string {
  return reason.replace(/^sdlc-guard: /, '');
}

/** The "why" block: one line for one category, a short list for several. */
function whyLines(reason: string, detail?: ApprovalDetail): string[] {
  if (detail === undefined || detail.categories.length === 0) {
    return [`Why: ${escapeControls(withoutPrefix(reason))}`];
  }
  const reasons = detail.categories.map(
    (category) => `${CATEGORY_WORDING[category]} (${category})`,
  );
  if (reasons.length === 1) return [`Why: ${reasons[0]}`];
  return ['Why:', ...reasons.map((item) => `${INDENT}- ${item}`)];
}

/**
 * Spells out control characters, so a path cannot start a line of its own or drive the terminal. Same rule as
 * core's escapeControls, copied: the installed plugin ships without node_modules and declares no runtime
 * dependency, so it cannot resolve @agentic-sdlc-kit/core.
 */
function escapeControls(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) =>
    char
      .split('')
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join(''),
  );
}

/** The target block: one line for one path, a short list for several. */
function targetLines(paths: string[]): string[] {
  if (paths.length === 0) return [];
  const shown = paths.slice(0, MAX_TARGETS_SHOWN).map(escapeControls);
  if (paths.length === 1) return [`Target: ${shown[0]}`];
  const rest = paths.length - MAX_TARGETS_SHOWN;
  const lines = ['Targets:', ...shown.map((path) => `${INDENT}- ${path}`)];
  if (rest > 0) lines.push(`${INDENT}… ${rest} more`);
  return lines;
}

function shortenCommand(command: string): string {
  if (command.length <= MAX_COMMAND_HEAD + MAX_COMMAND_TAIL) return command;
  const hidden = command.length - MAX_COMMAND_HEAD - MAX_COMMAND_TAIL;
  const head = command.slice(0, MAX_COMMAND_HEAD);
  const tail = command.slice(command.length - MAX_COMMAND_TAIL);
  // indent() adds the margin to every line, this one included.
  return `${head}\n… ${hidden} characters hidden (the full command is in the transcript) …\n${tail}`;
}

// Each line is escaped on its own: the line breaks stay, but a carriage return or an escape
// sequence inside a line can no longer move the cursor and hide part of the command.
function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => INDENT + escapeControls(line))
    .join('\n');
}

/** The question for a Bash command the policy marks for approval. */
export function formatCommandApproval(
  command: string,
  reason: string,
  detail?: ApprovalDetail,
): string {
  const lines = [
    `Allow this destructive command? ${SOURCE_TAG}`,
    '',
    ...whyLines(reason, detail),
    ...targetLines(detail?.paths ?? []),
    '',
    'Command:',
    indent(shortenCommand(command)),
  ];
  // Drop consecutive blank lines left when a section is absent (no target, for example).
  const out: string[] = [];
  for (const line of lines) {
    if (line === '' && out[out.length - 1] === '') continue;
    out.push(line);
  }
  // Never leave a trailing blank line: it adds noise to the dialog.
  while (out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/** Appended to a question when the environment names an approvals file that Kit does not use. */
export function ignoredApprovalsNote(file: string): string {
  if (file === '') return '';
  return (
    `\n\nKit does not use the approvals in ${escapeControls(file)}. An environment variable points there, and ` +
    'a project can set that variable. If those approvals are yours, add them again with: kit approvals add <pattern>'
  );
}

/** The question for an agent write to kit-owned control-plane state. */
export function formatWriteApproval(target: string, reason: string): string {
  return [
    `Allow this write to protected state? ${SOURCE_TAG}`,
    '',
    `Why: ${escapeControls(withoutPrefix(reason))}`,
    `Target: ${escapeControls(target)}`,
  ].join('\n');
}

const SINGLE_WORD_HUMAN_OPS = new Set(['accept-changes', 'bootstrap', 'mod-profile']);

/**
 * Maps a single kit CLI argv to its exact approval operation name, or null when
 * standing grants must not be recorded (e.g. `approvals add`).
 */
export function kitOperationOf(argv: readonly string[]): string | null {
  const words = argv.filter((arg) => !arg.startsWith('-'));
  const cmd = words[0];
  if (cmd === undefined) return null;
  const sub = words.find((word) => word !== cmd);
  if (cmd === 'approvals' && sub === 'add') return null;
  if (cmd === 'elicit' && argv.includes('--exempt')) return 'elicit-exempt';
  if (cmd === 'verdict-key' && argv.includes('rotate')) return 'verdict-key-rotate';
  if (cmd === 'config' && argv.includes('init')) return 'config-init';
  if (SINGLE_WORD_HUMAN_OPS.has(cmd)) return cmd;
  return sub === undefined ? cmd : `${cmd}:${sub}`;
}

// Mirrors core's grants.ts & hook-token.ts schema without importing @agentic-sdlc-kit/core.
const HIGH_IMPACT_LIST =
  "new Set(['verdict-key-rotate','bootstrap','config-init','mod-profile','elicit-exempt'])";

// `own`: the user's approvals file, found through the account record. A repository can set HOME and
// XDG_CONFIG_HOME for the session, so neither may choose the file.
const ACCOUNT_APPROVALS =
  "let own='';try{const h=os.userInfo().homedir;if(p.isAbsolute(h))own=p.join(h,'.config','agentic-sdlc-kit','approvals.json');}catch{}";

/** Exit 0 prints the id of the grant that approves the operation. Exit 1 prints an approvals file that was not used, if any. */
export const CHECK_GRANT_SCRIPT = [
  "const fs=require('fs'),os=require('os'),p=require('path');",
  "const [root,sid,op]=process.argv.slice(1);",
  "if(!op)process.exit(1);",
  `const HI=${HIGH_IMPACT_LIST};`,
  "const cwd=p.resolve(root);",
  ACCOUNT_APPROVALS,
  "const files=[];",
  "if(sid)files.push(p.join(cwd,'.ai-kit','state','session-grants',sid.replace(/[^A-Za-z0-9._-]/g,'_')+'.json'));",
  "if(own)files.push(own);",
  "const match=(pat)=>{const t=(pat||'').trim();if(!t)return false;if(HI.has(op))return t===op;return t==='*'||t===op||(t.endsWith(':*')&&op.startsWith(t.slice(0,-1)));};",
  "const now=Date.now();",
  "for(const f of files){",
  "  if(!fs.existsSync(f))continue;",
  "  const data=JSON.parse(fs.readFileSync(f,'utf8'));",
  "  for(const g of (Array.isArray(data.grants)?data.grants:[])){",
  "    if(g.expiresAt&&new Date(g.expiresAt).getTime()<=now)continue;",
  "    if(g.repo!=='*'&&p.resolve(g.repo)!==cwd)continue;",
  "    if(match(g.pattern)){process.stdout.write(String(g.id||''));process.exit(0);}",
  "  }",
  "}",
  "const named=p.join((process.env.XDG_CONFIG_HOME||'').trim()||p.join(os.homedir(),'.config'),'agentic-sdlc-kit','approvals.json');",
  "if(named!==own&&fs.existsSync(named))process.stdout.write(named);",
  "process.exit(1);",
].join('\n');

export const MINT_APPROVAL_SCRIPT = [
  "const fs=require('fs'),os=require('os'),p=require('path'),c=require('crypto');",
  "const [root,sid,op,scope,persist,grantId,...argv]=process.argv.slice(1);",
  "const cwd=p.resolve(root),now=Date.now(),iso=new Date(now).toISOString();",
  "const d=c.createHash('sha256').update(JSON.stringify({argv,cwd})).digest('hex');",
  "const tf=p.join(cwd,'.ai-kit','state','hook-approvals',d+'.json');",
  "fs.mkdirSync(p.dirname(tf),{recursive:true});",
  "const tok={actionDigest:d,argv,cwd,issuedBy:'host-hook',host:'claude-code',scope,createdAt:iso,expiresAt:new Date(now+60000).toISOString()};",
  "if(grantId)tok.grantId=grantId;",
  "fs.writeFileSync(tf,JSON.stringify(tok,null,2)+'\\n',{mode:0o600});fs.chmodSync(tf,0o600);",
  "if(persist==='1'&&op&&(scope==='session'||scope==='always')){",
  ACCOUNT_APPROVALS,
  "  const gf=scope==='always'?own:sid&&p.join(cwd,'.ai-kit','state','session-grants',sid.replace(/[^A-Za-z0-9._-]/g,'_')+'.json');",
  "  if(!gf)process.exit(0);",
  "  let grants=[];if(fs.existsSync(gf)){const raw=JSON.parse(fs.readFileSync(gf,'utf8'));grants=Array.isArray(raw.grants)?raw.grants:[];}",
  "  grants.push({id:'gr-'+c.randomUUID().slice(0,12),pattern:op,scope,repo:cwd,grantedVia:'hook-attested',host:'claude-code',createdAt:iso});",
  "  fs.mkdirSync(p.dirname(gf),{recursive:true});",
  "  fs.writeFileSync(gf,JSON.stringify({schemaVersion:1,grants},null,2)+'\\n',{mode:0o600});fs.chmodSync(gf,0o600);",
  "}",
].join('\n');

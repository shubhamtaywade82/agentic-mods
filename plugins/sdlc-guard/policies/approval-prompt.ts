// plugins/sdlc-guard/policies/approval-prompt.ts
//
// The text of the approval dialog. Pure: no host calls, so the wording is unit-tested. The host
// renders the question as plain text, so the layout is labelled lines, not markdown.

import type { ActionCategory } from './types';

/** Same wording as the host's own permission dialog, so the two read alike. */
export const APPROVE = 'Allow once';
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

function withoutPrefix(reason: string): string {
  return reason.replace(/^sdlc-guard: /, '');
}

function whyLine(reason: string, detail?: ApprovalDetail): string {
  if (detail === undefined || detail.categories.length === 0) return `Why: ${withoutPrefix(reason)}`;
  const reasons = detail.categories.map((category) => `${CATEGORY_WORDING[category]} (${category})`);
  return `Why: ${reasons.join('; ')}`;
}

function targetLine(paths: string[]): string | undefined {
  if (paths.length === 0) return undefined;
  const shown = paths.slice(0, MAX_TARGETS_SHOWN).join(', ');
  const rest = paths.length - MAX_TARGETS_SHOWN;
  return rest > 0 ? `Target: ${shown} (+${rest} more)` : `Target: ${shown}`;
}

function shortenCommand(command: string): string {
  if (command.length <= MAX_COMMAND_HEAD + MAX_COMMAND_TAIL) return command;
  const hidden = command.length - MAX_COMMAND_HEAD - MAX_COMMAND_TAIL;
  const head = command.slice(0, MAX_COMMAND_HEAD);
  const tail = command.slice(command.length - MAX_COMMAND_TAIL);
  return `${head}\n… ${hidden} characters hidden (the full command is in the transcript) …\n${tail}`;
}

function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => INDENT + line)
    .join('\n');
}

/** The question for a Bash command the policy marks for approval. */
export function formatCommandApproval(command: string, reason: string, detail?: ApprovalDetail): string {
  const lines = [`Approve destructive command? ${SOURCE_TAG}`, whyLine(reason, detail)];
  const target = targetLine(detail?.paths ?? []);
  if (target !== undefined) lines.push(target);
  lines.push('Command:', indent(shortenCommand(command)));
  return lines.join('\n');
}

/** The question for an agent write to kit-owned control-plane state. */
export function formatWriteApproval(target: string, reason: string): string {
  return [`Approve write to protected state? ${SOURCE_TAG}`, `Why: ${withoutPrefix(reason)}`, `Target: ${target}`].join('\n');
}

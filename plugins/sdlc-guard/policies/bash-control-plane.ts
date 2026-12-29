// plugins/sdlc-guard/policies/bash-control-plane.ts
//
// Control-plane writes made through Bash. The Edit/Write rule (write-guard.ts) cannot see a shell
// write, so this applies the same rule to Bash argv, fail closed:
//   - a write whose target names kit-owned state (.ai-kit, criteria-lock.json, a Claude settings file, whose
//     `env` can relocate kit state) is governed;
//   - a program that is not provably read-only, and that names kit-owned state, is governed, because
//     we cannot tell what it writes;
//   - a variable or command substitution that lands on a write (a redirect target, or an argument of a
//     known file-writing program) is governed, since it could resolve to kit-owned state;
//   - a glob that could reach kit-owned state (a dot-directory, or docs/) is governed in any program
//     that is not provably read-only;
//   - a plan or spec write is governed once its feature is locked, and always when the feature
//     cannot be named (a bare docs/plans or docs/specifications root);
//   - an assignment that relocates kit state (KIT_STATE_DIR, XDG_CONFIG_HOME) is governed, because every
//     gate then reads the state it points at.
// Reads are never governed here; reads of the signing key directory are denied in key-guard.ts.
// Not covered: a program that builds its own path at run time (python -c, node -e, git apply), symlinks,
// and a glob that reaches docs/ without naming docs/ literally.
// The pin checks (kit packs list, review fingerprints) are the backstop for what this cannot see.
//
// Pure: the caller supplies the lock state of the features the scan names. No I/O.

import { parseCommand } from './command-parser';
import { governDecision } from './write-guard';
import type { HookDecision } from './decision';
import type { PolicyContext } from './types';

const READ_ONLY = new Set([
  'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'ls', 'wc', 'stat', 'file', 'test', '[',
  'sha256sum', 'shasum', 'md5sum', 'jq', 'diff', 'cmp', 'realpath', 'basename', 'dirname', 'echo',
  'printf', 'pwd', 'true', 'false', ':', 'which', 'type', 'readlink', 'du', 'nl', 'cut', 'date',
  'read', 'xxd', 'od', 'hexdump', 'strings',
]);
const KNOWN_WRITERS = new Set([
  'tee', 'cp', 'mv', 'rm', 'touch', 'truncate', 'ln', 'install', 'chmod', 'chown', 'dd', 'rsync',
  'unlink', 'shred', 'sponge',
]);
const KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', 'done', 'fi', 'esac', '!', '{', '}', 'time']);
// Clauses whose first word is not a program: `for x in ...` and `case ... in` run nothing themselves.
const NO_PROGRAM = new Set(['for', 'case', 'select']);
const CHANGE_DIR = new Set(['cd', 'pushd']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const FD_PREFIX = /^(\d*|&)$/;
const DEV_PATH = /^\/dev\//;
const KIT_NAME = /\.ai-kit|criteria-lock|agentic-sdlc-kit\/config\.yml|(^|\/)\.claude\/settings(\.local)?\.json/;
// An assignment that relocates kit state for the command it prefixes (`KIT_STATE_DIR=… kit next`,
// `env KIT_STATE_DIR=… kit next`, `export KIT_STATE_DIR=…`). The journal, run state and pins all move with
// it, so every gate reads the forged copy. Assignments are stripped before the write scan, so this reads
// the raw argv.
const STATE_RELOCATION = /^(KIT_STATE_DIR|XDG_CONFIG_HOME)=/;
const PLAN_ROOT = /docs\/(plans|specifications)\b/;
const PLAN_IDS = [/docs\/plans\/([^/\s]+)/g, /docs\/specifications\/features\/([^/\s]+)/g];
const EXPANSION = /[$`]/;
const GLOB = /[*?[{]/;
const GLOB_REACHES_KIT = /\.ai|(^|\/)docs(\/|$)|(^|\/)\.[^/]*[*?[{]/;

export interface SimpleWrite {
  /** The program's base name, after leading keywords and assignments. Undefined for a clause with no program. */
  readonly head: string | undefined;
  /** Argument words, program first, with output redirections removed. */
  readonly words: string[];
  /** File targets of output redirections. /dev paths and fd duplications are not file writes. */
  readonly targets: string[];
}

export interface BashWriteScan {
  /** Governed whatever the lock state, each with its reason. */
  readonly reasons: string[];
  /** Feature ids whose plan or spec this command writes: governed only when that feature is locked. */
  readonly features: string[];
}

interface Redirect {
  readonly prefix: string;
  readonly dup: boolean;
  readonly target: string;
}

function redirectOf(word: string): Redirect | undefined {
  const at = word.indexOf('>');
  if (at === -1) return undefined;
  let rest = word.slice(at + 1);
  if (rest.startsWith('>') || rest.startsWith('|')) rest = rest.slice(1);
  const prefix = word.slice(0, at);
  if (!rest.startsWith('&')) return { prefix, dup: false, target: rest };
  const dup = rest.slice(1);
  return { prefix, dup: /^(\d+|-)$/.test(dup), target: dup };
}

function splitRedirects(argv: string[]): { words: string[]; targets: string[] } {
  const words: string[] = [];
  const targets: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i] as string;
    const redirect = redirectOf(word);
    if (redirect === undefined) {
      words.push(word);
      continue;
    }
    if (!FD_PREFIX.test(redirect.prefix)) words.push(redirect.prefix);
    if (redirect.dup) continue;
    let target = redirect.target;
    if (target === '') {
      target = argv[i + 1] ?? '';
      i += 1;
    }
    if (!DEV_PATH.test(target)) targets.push(target);
  }
  return { words, targets };
}

function programWords(words: string[]): string[] {
  let i = 0;
  while (i < words.length && (KEYWORDS.has(words[i] as string) || ASSIGNMENT.test(words[i] as string))) i += 1;
  return words.slice(i);
}

function baseName(program: string): string {
  return program.split('/').pop() ?? program;
}

export function splitSimple(argv: string[]): SimpleWrite {
  const { words, targets } = splitRedirects(argv);
  const body = programWords(words);
  const first = body[0];
  const head = first === undefined || NO_PROGRAM.has(first) ? undefined : baseName(first);
  return { head, words: body, targets };
}

function nonReadOnly(write: SimpleWrite): boolean {
  return write.head !== undefined && !READ_ONLY.has(write.head);
}

/** Every string the command could write through: its targets, and its words when the program may write. */
function reachable(write: SimpleWrite): string[] {
  return [...write.targets, ...(nonReadOnly(write) ? write.words : [])];
}

/** The strings a write lands on: redirect targets, and the arguments of a known file-writing program. */
function writePositions(write: SimpleWrite): string[] {
  const knownWriter = write.head !== undefined && KNOWN_WRITERS.has(write.head);
  return [...write.targets, ...(knownWriter ? write.words.slice(1) : [])];
}

function isGlobReachingKit(word: string): boolean {
  return GLOB.test(word) && GLOB_REACHES_KIT.test(word);
}

function planIds(text: string): string[] {
  return PLAN_IDS.flatMap((re) => [...text.matchAll(re)].map((m) => m[1] as string));
}

function isWriting(write: SimpleWrite): boolean {
  return write.targets.length > 0 || nonReadOnly(write);
}

/** A cd or pushd whose destination could be kit-owned state: later relative writes land wherever it goes. */
function changesDirToUnresolved(write: SimpleWrite): boolean {
  if (write.head === undefined || !CHANGE_DIR.has(write.head)) return false;
  return write.words.slice(1).some((word) => EXPANSION.test(word) || isGlobReachingKit(word));
}

function inspect(write: SimpleWrite, reasons: Set<string>, features: Set<string>): void {
  if (!isWriting(write)) return;
  if (reachable(write).some((text) => KIT_NAME.test(text))) {
    reasons.add('write to kit-owned state through Bash');
  }
  // A variable or command substitution is unresolved only where a write lands: a redirect target or a
  // known writer's argument. A glob is unresolved wherever it could reach kit state, because an
  // unknown program may write through it.
  const unresolved =
    writePositions(write).some((word) => EXPANSION.test(word)) ||
    reachable(write).some(isGlobReachingKit);
  if (unresolved) reasons.add('write through an unresolved path through Bash');
  for (const text of reachable(write)) {
    if (!PLAN_ROOT.test(text)) continue;
    const ids = planIds(text);
    if (ids.length === 0) reasons.add('write to a plan or spec whose feature cannot be named (Bash)');
    for (const id of ids) features.add(id);
  }
}

/** Scans every simple command of a Bash command line for writes that reach the control plane. */
export function scanBashWrites(command: string): BashWriteScan {
  const reasons = new Set<string>();
  const features = new Set<string>();
  let writes = false;
  let dirUnresolved = false;
  for (const cmd of parseCommand(command)) {
    if (cmd.argv.some((token) => STATE_RELOCATION.test(token))) {
      reasons.add('relocates kit-owned state through KIT_STATE_DIR or XDG_CONFIG_HOME (Bash)');
    }
    const write = splitSimple(cmd.argv);
    inspect(write, reasons, features);
    writes = writes || isWriting(write);
    dirUnresolved = dirUnresolved || changesDirToUnresolved(write);
  }
  if (dirUnresolved && writes) {
    reasons.add('write after a directory change to an unresolved path through Bash');
  }
  return { reasons: [...reasons], features: [...features] };
}

/**
 * The verdict for a scanned Bash command. A reason governs regardless of locks. Otherwise a plan or
 * spec write is governed when its feature is locked, and that includes an unknown lock state.
 */
export function decideBashWrites(
  scan: BashWriteScan,
  lockedFor: (featureId: string) => boolean,
  context: PolicyContext,
): HookDecision {
  if (scan.reasons.length > 0) return governDecision(scan.reasons.join('; '), [], context);
  const locked = scan.features.find((id) => lockedFor(id));
  if (locked !== undefined) {
    return governDecision(`write to the plan or spec of ${locked} after its criteria lock (Bash)`, [], context);
  }
  return { kind: 'allow' };
}

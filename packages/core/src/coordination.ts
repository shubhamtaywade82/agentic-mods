/* Claims on files across sessions, and the tree of subagents built from agent events. */

export type Claim = {
  path: string
  sessionId: string
  owner: string
  at: number
}

export type ClaimResult = {
  claims: Claim[]
  conflict: Claim | null
}

/**
 * Records that a session is touching a path. Another session holding a fresh claim on the
 * same path is reported as a conflict and the claim is not taken over.
 */
export function claimPath(
  claims: readonly Claim[],
  claim: Claim,
  ttlMs: number,
  now: number,
): ClaimResult {
  const fresh = pruneClaims(claims, ttlMs, now)
  const holder = fresh.find(
    (existing) => existing.path === claim.path && existing.sessionId !== claim.sessionId,
  )
  if (holder !== undefined) return { claims: fresh, conflict: holder }
  const others = fresh.filter(
    (existing) => !(existing.path === claim.path && existing.sessionId === claim.sessionId),
  )
  return { claims: [...others, { ...claim, at: now }], conflict: null }
}

export function pruneClaims(claims: readonly Claim[], ttlMs: number, now: number): Claim[] {
  return claims.filter((claim) => now - claim.at <= ttlMs)
}

export type AgentStatus = 'running' | 'completed' | 'failed' | 'stopped'

export type AgentNode = {
  id: string
  parentId: string | null
  subagentType: string
  description: string
  status: AgentStatus
  startedAt: number
  endedAt: number | null
  toolCalls: number
  files: string[]
  report: string
  /** T3.2: contract-bound role/model/ownership assigned at spawn, when bound. */
  role?: SpawnRole
  model?: string
  ownedPaths?: readonly string[]
}

/** Roles from SPEC §15.1, mirrored from the kit contracts (T3.1). */
export type SpawnRole =
  | 'orchestrator'
  | 'repository_analyst'
  | 'architect'
  | 'implementer'
  | 'test_engineer'
  | 'security_reviewer'
  | 'code_reviewer'
  | 'release_engineer'

export type SpawnContractInput = {
  role?: string
  model?: string
  ownedPaths?: readonly string[]
  subagentType?: string
}

export type SpawnContract = {
  role: SpawnRole
  model: string
  ownedPaths: readonly string[]
}

export type SpawnBindResult =
  | { ok: true; contract: SpawnContract }
  | { ok: false; reason: string }

const SPAWN_ROLES: readonly SpawnRole[] = [
  'orchestrator',
  'repository_analyst',
  'architect',
  'implementer',
  'test_engineer',
  'security_reviewer',
  'code_reviewer',
  'release_engineer',
]

/** Roles that may write product code; mirrors the kit's roleMayWrite (T3.1). */
const WRITING_ROLES: ReadonlySet<SpawnRole> = new Set([
  'implementer',
  'test_engineer',
  'release_engineer',
])

/** Default model strategy per role (SPEC §15.1); an explicit model outranks it. */
const DEFAULT_MODEL: Record<SpawnRole, string> = {
  orchestrator: 'strong-reasoning',
  repository_analyst: 'efficient',
  architect: 'strong-reasoning',
  implementer: 'coding-agent',
  test_engineer: 'specialist-test',
  security_reviewer: 'security-focused',
  code_reviewer: 'separate-strong',
  release_engineer: 'balanced',
}

function asSpawnRole(value: string | undefined): SpawnRole | undefined {
  return value !== undefined && (SPAWN_ROLES as readonly string[]).includes(value)
    ? (value as SpawnRole)
    : undefined
}

/**
 * Assigns role/model/ownership at subagent birth (T3.2). Fails closed:
 * an undeterminable role, or owned paths claimed by a role that never
 * writes product code (§15.1), refuses the spawn rather than guessing.
 */
export function bindSpawnContract(input: SpawnContractInput): SpawnBindResult {
  const role = asSpawnRole(input.role) ?? asSpawnRole(input.subagentType)
  if (role === undefined) {
    return { ok: false, reason: `no role can be determined for spawn (${input.subagentType ?? 'unnamed'})` }
  }
  const ownedPaths = input.ownedPaths ?? []
  if (!WRITING_ROLES.has(role) && ownedPaths.length > 0) {
    return { ok: false, reason: `role ${role} never writes product code and cannot own paths` }
  }
  const model = input.model !== undefined && input.model !== '' ? input.model : DEFAULT_MODEL[role]
  return { ok: true, contract: { role, model, ownedPaths } }
}

export function spawnAgent(
  nodes: ReadonlyMap<string, AgentNode>,
  input: {
    id: string
    parentId: string | null
    subagentType: string
    description: string
    at: number
    contract?: SpawnContract
  },
): Map<string, AgentNode> {
  const next = new Map(nodes)
  next.set(input.id, {
    id: input.id,
    parentId: input.parentId,
    subagentType: input.subagentType,
    description: input.description,
    status: 'running',
    startedAt: input.at,
    endedAt: null,
    toolCalls: 0,
    files: [],
    report: '',
    ...(input.contract !== undefined
      ? {
          role: input.contract.role,
          model: input.contract.model,
          ownedPaths: input.contract.ownedPaths,
        }
      : {}),
  })
  return next
}

export function recordToolCall(
  nodes: ReadonlyMap<string, AgentNode>,
  id: string,
  file: string | null,
): Map<string, AgentNode> {
  const node = nodes.get(id)
  if (node === undefined) return new Map(nodes)
  const files =
    file !== null && !node.files.includes(file) ? [...node.files, file].slice(-50) : node.files
  const next = new Map(nodes)
  next.set(id, { ...node, toolCalls: node.toolCalls + 1, files })
  return next
}

export function finishAgent(
  nodes: ReadonlyMap<string, AgentNode>,
  input: { id: string; status: Exclude<AgentStatus, 'running'>; report: string; at: number },
): Map<string, AgentNode> {
  const node = nodes.get(input.id)
  const next = new Map(nodes)
  if (node === undefined) return next
  next.set(input.id, {
    ...node,
    status: input.status,
    endedAt: input.at,
    report: input.report.slice(0, 500),
  })
  return next
}

/** A plain-language line about one agent. Templated from events: no model call. */
export function narrateAgent(node: AgentNode, now: number): string {
  const seconds = Math.round(((node.endedAt ?? now) - node.startedAt) / 1000)
  const files =
    node.files.length === 0 ? 'no files touched' : `touched ${node.files.length} file(s)`
  const verb =
    node.status === 'running'
      ? 'is working on'
      : node.status === 'completed'
        ? 'finished'
        : node.status === 'failed'
          ? 'failed on'
          : 'was stopped during'
  return `${node.subagentType} ${verb} "${node.description}" for ${seconds}s, ${node.toolCalls} tool call(s), ${files}.`
}

/** Children of each agent, roots first, in start order. */
export function agentTree(
  nodes: ReadonlyMap<string, AgentNode>,
): Array<{ node: AgentNode; depth: number }> {
  const children = new Map<string | null, AgentNode[]>()
  for (const node of nodes.values()) {
    const key = nodes.has(node.parentId ?? '') ? node.parentId : null
    const list = children.get(key) ?? []
    list.push(node)
    children.set(key, list)
  }
  for (const list of children.values()) list.sort((a, b) => a.startedAt - b.startedAt)
  const out: Array<{ node: AgentNode; depth: number }> = []
  const visit = (parent: string | null, depth: number): void => {
    for (const node of children.get(parent) ?? []) {
      out.push({ node, depth })
      visit(node.id, depth + 1)
    }
  }
  visit(null, 0)
  return out
}

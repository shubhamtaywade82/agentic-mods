// The kit pane: the constitution verdict first, then the rules with the blocking ones at the top.
// The kit context carries the gate verdict, not per-rule results, so a rule line shows its mode and
// its statement and nothing that could read as that rule's pass or fail.

import type { RenderElement } from 'claude-code'
import { kitLook, reviewView, rulesBlockingFirst, type ReviewState } from '@agentic-mods/core'
import type { KitBridgeState } from '../types'
import { card, chip, empty, header, type Kit } from '../../../packages/core/src/ui'

const MAX_RULES = 12

export function renderPane(kit: Kit, state: KitBridgeState, review: ReviewState): RenderElement {
  const { Box, Text } = kit
  const look = kitLook(state.verdict.verdict)
  const rules = rulesBlockingFirst(state.context?.rules ?? [])
  const reviewed = reviewView(review)
  return (
    <Box flexDirection="column">
      {header(kit, {
        title: 'Kit',
        meta: state.context ? state.context.project.name : 'no context',
        badge: chip(kit, state.verdict.verdict, look),
      })}
      {card(kit, {
        key: 'verdict',
        title: `constitution  ${state.verdict.verdict}`,
        look,
        lines: [state.verdict.reason],
      })}
      {card(kit, {
        key: 'review',
        title: reviewed.title,
        look: reviewed.look,
        lines: [...reviewed.lines],
      })}
      {rules.length === 0 ? empty(kit, 'No rules in the kit context.', '/kit-context to fetch it') : null}
      {rules.slice(0, MAX_RULES).map((rule) =>
        card(kit, {
          key: rule.id,
          title: `${rule.id}  ${rule.mode}`,
          look: rule.mode === 'blocking' ? { tone: 'warning', glyph: '■' } : { tone: 'inactive', glyph: '○' },
          lines: [rule.statement],
        }),
      )}
      {rules.length > MAX_RULES ? (
        <Text dimColor>{`+${rules.length - MAX_RULES} more rule(s) in /kit-context`}</Text>
      ) : null}
      <Text dimColor>Per-rule results are not in the context; the verdict above is the constitution gate.</Text>
    </Box>
  )
}

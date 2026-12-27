// The one thing to do next before the live RFE pane can answer. The pane never writes the project's
// configuration: it names the kit's own command and the person runs it.

import type { FollowProblem } from './rfe-follow'
import type { KitVersionCheck } from './rfe-live'
import { profileEnablesRfe } from './rfe-snapshot'

const INSTALL_KIT = 'npm install -g @agentic-sdlc-kit/cli'

/** The first missing step in the order they have to be done; null once the kit can be asked. */
export function nextSetupStep(facts: {
  kit: KitVersionCheck
  /** The text of .ai-kit/project.yml, or null when there is none. */
  profile: string | null
}): FollowProblem | null {
  if (facts.kit.status !== 'ok') {
    // The version check's own message ends with the command, which the pane shows on its own line.
    const text = facts.kit.message.replace(/\.? (?:Install|Update)[^.]*with: .*$/, '.')
    return { text, step: INSTALL_KIT }
  }
  if (facts.profile === null)
    return { text: 'This project has no Agentic SDLC Kit profile yet.', step: 'kit init .' }
  if (!profileEnablesRfe(facts.profile))
    return {
      text: 'The Kit profile does not select Rails Flow Explorer yet.',
      step: 'kit codeintel setup',
    }
  return null
}

const FIXES: readonly (readonly [RegExp, FollowProblem])[] = [
  [
    /unknown_server/,
    {
      text: 'The Kit does not know the Rails Flow Explorer server yet.',
      step: 'kit mcp install rails-flow-explorer',
    },
  ],
  [
    /start_failed/,
    {
      text: 'The Rails Flow Explorer server did not start. It needs Node 24 or later.',
      step: 'npm install -g rfe-mcp',
    },
  ],
  [
    /rails-ai-context/,
    {
      text: 'Rails Flow Explorer reads the app with a Ruby gem that is not on PATH.',
      step: 'gem install rails-ai-context',
    },
  ],
]

/** The step for a reason the kit gave. An unknown reason goes to the kit's own check of every link. */
export function setupFromReason(reason: string): FollowProblem {
  const known = FIXES.find(([pattern]) => pattern.test(reason))
  return known?.[1] ?? { text: reason, step: 'kit codeintel doctor' }
}

// Stub declarations for '@agentic-sdlc-kit/core', used ONLY for the offline
// type-check (scripts/tsconfig.check.json), mirroring the claude-code stub.
// The kit's autonomy engine types live in @agentic-sdlc-kit/contracts
// (control-plane/autonomy, published); decideOperation is exported by the
// kit core from main but is not in a published core release yet, so the
// offline check must not depend on the published package's surface.
// Runtime bundling still resolves the real installed package.

import type {
  AutonomyContext,
  AutonomyDecision,
  AutonomyOperation,
} from '@agentic-sdlc-kit/contracts';

declare module '@agentic-sdlc-kit/core' {
  export type { AutonomyContext, AutonomyDecision, AutonomyOperation };

  export function decideOperation(op: AutonomyOperation, ctx: AutonomyContext): AutonomyDecision;
}

# workflow-conductor

Runs delivery workflows. Feature development and bug fixes are run by the Agentic SDLC Kit, which owns their state and evidence. This mod asks the kit what is next and runs the phase it names. Artifacts and the decision log are written under `.agentic-mods/tasks`.

## Kit-backed workflows

These need the kit CLI on PATH: `npm install -g @agentic-sdlc-kit/cli`. Without it, `/workflow start` is refused with that command.

- `/workflow start feature-development <id>` runs `kit feature <id> start`. The kit needs `docs/specifications/features/<id>/specification.md` and `docs/plans/<id>/plan.json`.
- `/workflow start bug-fix <id>` runs `kit fix <id> start`.
- `/workflow route <request>` runs `kit work route <request> --json` and shows the route the kit picks for any work kind: kinds, maturity, how to verify. Read-only advice.
- `/workflow orchestrate <request>` runs `kit work orchestrate <request> --json`, which needs Kit 2.14.0 or later; with an older kit it says so and runs nothing.

## Commands

- `/workflow status` shows the kit's current phase and required action.
- `/workflow advance` runs the phase the kit names.
- `/workflow run` runs the kit's whole loop.
- `/record <name.md> <text>` appends to a task artifact under the active run.
- `/decision <title> | <decision> | <consequences>` records a decision.

Mods run with your permissions and are not sandboxed. Read what this one calls with `claude plugin validate mods/workflow-conductor` before loading it.

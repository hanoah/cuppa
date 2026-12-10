# Cuppa engineering principles

Based on poteto's pstack guide (Parts 1 and 2), "Loops You Can Trust", and the organic architecture talk. The full sources are kept outside this public repo, at `~/.claude/references/sources-pstack-and-launch.md` on the founder's machine.

## Core: verification first
- An agent must verify its own work. Treat verification as critical infrastructure.
- Build a verification skill with `/create-verification-skill` (this usually produces `/control-app`). Keep it current with `/maintain-verification-skill`, ideally daily.
- Build the lever: give agents tools, not only markdown. Write a small CLI that drives the app, with commands like doctor, new-session, send, click, press, snapshot, screenshot, wait-settle, feature-flag, trace, console, network-log and cleanup.
- Make the CLI agent-friendly:
  - composable commands
  - `--dry-run` on anything destructive
  - subcommands
  - errors that say what to do instead
  - rich `--help`
  - JSON output
- Keep a feature map at `references/features/README.md`. For each feature, record what it does, how a user reaches it, how to drive it with the CLI, and its gotchas.
- Choose a stack that agents can drive easily, such as web or Electron with the Chrome DevTools Protocol, or the iOS simulator. Set up a seeded dev database, test users, a staging API and one-command setup.
- Trust but verify. Every change comes with proof: a failing then passing test, before and after video or screenshots, or traces.

## Codebase as a garden
- Agents copy whatever patterns they find, so keep the code pristine.
- Turn every correction into a deterministic check: a lint rule, a type, a dependency rule or an API design. Fix things in code and checks first, then verification, then written rules.
- Ban footguns that need nuance to use well, such as useEffect in product code. Use the directory structure to enforce import boundaries.
- Ban about 99% of code comments. Lint errors should point the agent to the root cause.
- Consider property-based UI tests and formal methods (TLA+, Lean) for key flows.

## Planning
- Have the agent restate the problem in its own words first.
- Use `/teach`, `/how`, `/why` and `/recall` to build understanding.
- Plan through code. Start with the README or a tutorial, written with `/technical-writing` (Diátaxis) and `/unslop`.
- Prototype several options with screenshots or video, and don't accept the first design.
- Use `/architect` for big changes. Scrap the design if it needs `any`, casts or repeated workarounds.
- Write a multi-phase plan only after a design is chosen. Keep PRs small and verified, and delete the plans when done.
- The default entry point is `/poteto-mode <task>`.

## Loops
- Do it by hand first, and give agents the tools you use.
- Every stage proves its work and can stop the line.
- Turn repeated failures into tools, skills or evals.
- Automate only after the loop has earned trust.
- Use a script for deterministic steps and an agent for fuzzy ones.
- Use `/show-me-your-work` for decision logs and `/swarm` to run verification in parallel.
- Catch defects early, in small PRs. Prefer cloud agents to local worktrees.

## From the poteto and Matt livestream (Grokbot 1.0 Q&A)
Source: https://www.youtube.com/watch?v=doLKqG8TefU
- **Treat the bot as a teammate and orchestrator.** A persistent agent handles the outer loop: it gathers context from meetings, Slack, docs and feedback. It then hands coding to ephemeral cloud agents, which keeps the main agent's context clean and lets it multitask.
- **Keep few agents.** One primary "chief of staff" plus a few long-lived ones for recurring jobs. Everything else is ephemeral, as tasks or projects.
- **Fight context drift.** Put recurring behaviour into a skill kept under version control in git, so it stays consistent across long sessions.
- **Prefer event triggers to polling.** Use webhooks and events instead of frequent scheduled routines, and consolidate or remove heavy routines. Watch token use per agent, and avoid pushing huge documents into context.
- **Any API or MCP can become a custom tool.**
- **Be ambitious.** Use agents to act, not just to chat, and automate the glue work across tools.
- **Don't outsource communication.** AI output is a starting point for your own writing.
- **Learn by building.** Build the same project several times, and ask for Socratic teaching.

## From the Latent Space podcast with poteto and Matt (Grokbot 1.0, AIE)
- **Volume isn't features.** 11,000 PRs a month came from disciplined product development and time spent reading the code and thinking about architecture.
- **"In your own words" skill.** Keep a very short skill that makes the agent restate what you asked, so you can verify it understood before it works.
- **Keep the skill set small and current.**
  - Skills compete for context down to their name and description, and a vague or janky one misleads the agent.
  - About 100 skills is the practical maximum.
  - Set `disable-model-invocation` on skills that shouldn't load in every conversation, and use them as explicit macros.
  - Prune skills every model generation, and expect principle skills to shrink as models improve.
- **Read the skills you write.** Make sure they aren't slop, and that a skill readable by humans still performs for agents.
  - Eval skills that are always on: a rubric, an LLM judge, ablations.
  - A simple saved-prompt skill doesn't need heavy evals.
- **Distil lessons into core principles, not one-off bug notes.** "Never repeat this exact bug" makes a bad skill.
- **Skills can ship code.** That covers scripts that actually run and logs of each invocation, not only prose.
- **Orchestrate.** One agent gathers feedback (for example from X) and hands it to cloud agents that do the coding.
- **Reuse before you write.** Use pstack's skills rather than reinventing them, and fork only where your standards differ.

# Cuppa

Open source, white-label body doubling app. Read these before starting work:

- [docs/product.md](docs/product.md): what Cuppa is, who it's for, and the MVP scope.
- [docs/engineering-principles.md](docs/engineering-principles.md): how to build it. Follow these.
- [docs/launch-playbook.md](docs/launch-playbook.md): how the product gets launched.

## How we work
- Start tasks with `/poteto-mode <task>` (pstack loads from `.claude/settings.json`).
- Restate the task in your own words before writing code.
- Every change needs proof: a failing then passing test, screenshots or video.
- One issue = one small PR. Write `Closes #N` in the PR body.
- Work comes from the GitHub project board: https://github.com/users/hanoah/projects/2. Take the top item in Ready unless told otherwise.
- Prefer a lint rule, type or test over adding prose to this file.

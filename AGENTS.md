# Agent instructions

Read this before changing anything in this repository.

## Project

ChoreDojo is an open-source, self-hosted chore and allowance web app for a single family, deployed on Google Cloud Run with Cloud Firestore. It is built with SvelteKit 2, Svelte 5, TypeScript (`@sveltejs/adapter-node`), Tailwind CSS v4, and Bits UI, tested with Vitest and Playwright. Application routes live in `src/routes/`, shared UI components in `src/lib/components/`, server-only domain logic, auth, and Firestore access in `src/lib/server/`, product and architecture docs in `docs/` and `GLOSSARY.md`, Firestore security rules in `firestore.rules`, and idempotent GCP deployment via `.env` + `scripts/deploy.sh` (`make deploy`).

## Commands

- `make lint`: lint, format, typecheck, and `shellcheck scripts/deploy.sh`
- `make test`: the test suite
- `make build`: build the project
- `make check`: all three
- `make deploy-dry-run`: validate `.env` and print GCP deployment commands
- `make deploy`: idempotently deploy to Google Cloud using `.env`

Run `make lint` and `make test` before you say a change works.

## Template setup

This repository starts as a template. It is unconfigured while a `make` target prints
"not configured yet" or the Project section above is empty.

- **The template itself keeps its placeholders.** If `gh repo view --json isTemplate`
  reports `true`, this is the template source: report placeholder output under
  Verification and leave setup alone unless the user confirms they are converting the
  template into a project.
- **Report placeholders as unconfigured.** When a `make` target prints "not configured
  yet", say that under Verification and suggest setting up the repository.
- **Setup is its own task.** When asked to set up the repository, do step 4 of
  `docs/TEMPLATE_SETUP.md` in one pull request. Take the real commands from the project's
  own files, such as `package.json`, `pyproject.toml`, or `Package.swift`. In a monorepo,
  the targets cover every package. If there is no code yet to choose tools from, ask
  which language and tools to use.
- **Setup is done** when the Project section describes the project, the README
  placeholders are filled in, each `make` target runs the project's real tools or prints
  why it has nothing to do, and `make check` passes. `LICENSE`, `CODEOWNERS`, and
  `.gitignore` may stay unchanged if the pull request says why.
- **Leave steps 1 to 3 to a human.** They need GitHub admin access, a browser, and
  secrets. List them in the pull request.

## How to work

- **One task, one pull request.** Implement only what the issue asks. Leave anything listed
  under "Out of scope" alone, and do not refactor or reformat unrelated code.
- **Follow existing patterns.** Match the naming, structure, and style of nearby code
  before introducing anything new.
- **Test behavior changes.** Add or update tests for what you change.
- **Ask instead of guessing.** If a task is ambiguous, stop and explain what is missing
  rather than inventing requirements.
- **Never commit secrets,** credentials, or `.env` files.

## Pull requests

- The title is a conventional commit: `type(scope): summary`, where type is one of
  `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, or `revert`.
- Fill in every section of `.github/pull_request_template.md`. Under Verification, list
  the commands you ran and what they showed. "Tests pass" alone is not enough.
- Link the issue with `Closes #<number>`.

## Issue tracking

This project uses **bd** (beads) for issue tracking. Run `bd prime` for full workflow context.

> **Architecture in one line:** Issues live in a local Dolt database
> (`.beads/dolt/`); cross-machine sync uses `bd dolt push/pull` (a
> git-compatible protocol), stored under `refs/dolt/data` on your git
> remote — separate from `refs/heads/*` where your code lives.
> `.beads/issues.jsonl` is a passive export, not the wire protocol.
>
> See [sync-concepts](https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md)
> for the one-screen overview and anti-patterns (don't treat JSONL as the
> source of truth; don't `bd import` during normal operation; don't
> reach for third-party Dolt hosting before trying the default).

## Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work atomically
bd close <id>         # Complete work
bd dolt push          # Push beads data to remote
```

## Agent skills

### Issue tracker

Issues live in Beads (`bd` CLI, local database in `.beads/`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Non-Interactive Shell Commands

**ALWAYS use non-interactive flags** with file operations to avoid hanging on confirmation prompts.

Shell commands like `cp`, `mv`, and `rm` may be aliased to include `-i` (interactive) mode on some systems, causing the agent to hang indefinitely waiting for y/n input.

**Use these forms instead:**
```bash
# Force overwrite without prompting
cp -f source dest           # NOT: cp source dest
mv -f source dest           # NOT: mv source dest
rm -f file                  # NOT: rm file

# For recursive operations
rm -rf directory            # NOT: rm -r directory
cp -rf source dest          # NOT: cp -r source dest
```

**Other commands that may prompt:**
- `scp` - use `-o BatchMode=yes` for non-interactive
- `ssh` - use `-o BatchMode=yes` to fail instead of prompting
- `apt-get` - use `-y` flag
- `brew` - use `HOMEBREW_NO_AUTO_UPDATE=1` env var

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:1105d646 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

<!-- BEGIN BEADS CODEX SETUP: generated by bd setup codex -->
## Beads Issue Tracker

Use Beads (`bd`) for durable task tracking in repositories that include it. Use the `beads` skill at `.agents/skills/beads/SKILL.md` (project install) or `~/.agents/skills/beads/SKILL.md` (global install) for Beads workflow guidance, then use the `bd` CLI for issue operations.

### Quick Reference

```bash
bd ready                # Find available work
bd show <id>            # View issue details
bd update <id> --claim  # Claim work
bd close <id>           # Complete work
bd prime                # Refresh Beads context
```

### Rules

- Use `bd` for all task tracking; do not create markdown TODO lists.
- Run `bd prime` when Beads context is missing or stale. Codex 0.129.0+ can load Beads context automatically through native hooks; use `/hooks` to inspect or toggle them.
- Keep persistent project memory in Beads via `bd remember`; do not create ad hoc memory files.

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.
<!-- END BEADS CODEX SETUP -->

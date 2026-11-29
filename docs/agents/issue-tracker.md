# Issue tracker: Beads

Issues and specs for this repo live in Beads, a local issue database in `.beads/` that is managed with the `bd` CLI. IDs look like `choredojo-a3f2dd`. Pass `--json` to any read command when you need to parse the output.

## Conventions

- **Create an issue**: `bd create "<title>" -t <task|feature|bug|epic|chore|spike|decision> -p <0-4> --body-file - <<'EOF' ... EOF`. Add labels with `-l a,b` and a parent with `--parent <id>`. Use `--silent` to print only the new ID.
- **Read an issue**: `bd show <id> --json --include-comments`.
- **List issues**: `bd list --json` with `--label`, `--status`, `--type`, or `--parent` filters. Add `--all` to include closed issues.
- **List unblocked work**: `bd ready --json`, filtered with `--label`, `--parent`, or `--unassigned`.
- **Make an issue a child of a parent**: create it with `--parent <parent-id>`. List a parent's children with `bd children <parent-id> --json`.
- **Comment on an issue**: `bd comment <id> "..."`, or `bd comment <id> --file <path>` for long text.
- **Apply / remove labels**: `bd update <id> --add-label <label>` / `bd label remove <id> <label>`.
- **Claim**: `bd update <id> --claim`, which assigns the issue to you and sets it to `in_progress`.
- **Close**: `bd close <id> --reason "..."`.
- **Blocking**: `bd dep add <blocked-id> <blocker-id>`, or `--deps blocked-by:<blocker-id>` on create. An issue is unblocked when all its blockers are closed; `bd ready` applies this rule.

Beads has no pull requests. Treat PRs as code review only, not as a request surface.

## When a skill says "publish to the issue tracker"

Create a Beads issue with `bd create`. Put the full spec or ticket text in the description using `--body-file -`.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above. The user will normally pass the Beads ID.

## Wayfinding operations

Used by `/wayfinder`. The **map** is an epic, with one **child** issue per ticket.

- **Map**: `bd create "<effort>" -t epic -l wayfinder:map --body-file -`, holding the Notes / Decisions-so-far / Fog body. Update the body with `bd update <map> --body-file -`.
- **Child ticket**: `bd create "<question>" --parent <map> -l wayfinder:<research|prototype|grilling|task>`.
- **Blocking**: `bd dep add <child> <blocker>`.
- **Frontier query**: `bd ready --parent <map> --unassigned --json`. The first result in map order wins.
- **Claim**: `bd update <n> --claim`. This must be the session's first write.
- **Resolve**: `bd comment <n> "<answer>"`, then `bd close <n> --reason "resolved"`, then append a context pointer (gist + ID) to the map's Decisions-so-far.

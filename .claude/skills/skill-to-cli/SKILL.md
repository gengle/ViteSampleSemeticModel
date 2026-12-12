---
name: skill-to-cli
description: Turn a project skill (e.g. add-model) into a deterministic CLI script that does the same work with no AI involved. Use when the user asks for a CLI, script, or non-AI version of a skill, or wants to run a skill's workflow from the terminal or CI.
argument-hint: <skill-name>
allowed-tools: Read Glob Grep Write Edit Bash(bun *) Bash(bunx vue-tsc *)
---

Handle: $ARGUMENTS

Port `.claude/skills/<skill-name>/SKILL.md` to a standalone CLI. If the skill is missing, say so and list `.claude/skills/*`.

## Steps

1. Read the skill. Split its instructions into:
   - **Mechanical** (file globbing, id derivation, frontmatter edits, semver math, dedupe, templates, reporting) → implement in code.
   - **Judgment** (picking a type/owner, writing the purpose sentence, resolving ambiguity) → become explicit flags/args. If a value is missing, use the skill's TODO placeholder or exit non-zero with a usage message. Never guess, never call an LLM or network API.
2. Write `scripts/<skill-name>.ts`, run with `bun scripts/<skill-name>.ts <command> [args]`.
   - Subcommands mirror the skill's modes (e.g. `create`, `update`).
   - Flags via `node:util` `parseArgs`; only Bun/Node built-ins, **no new dependencies**.
   - `--help` prints usage; `--dry-run` prints the diff/result without writing.
   - Exit codes: `0` ok, `1` bad input/ambiguous/not found, `2` nothing changed.
   - Output the same before → after report the skill gives.
3. Reuse project code over re-implementing it. Import `src/lib/frontmatter.ts` for parsing when possible; for edits, change only the frontmatter lines (never rewrite the body) and preserve key order and list form (inline vs `- item` block).
4. Add `"<skill-name>": "bun scripts/<skill-name>.ts"` to `package.json` `scripts`.
5. Keep `scripts/` out of the app build: it must not be imported from `src/`. Check `tsconfig.*` includes so `bunx vue-tsc -b` neither breaks nor ignores errors; add the file to `tsconfig.node.json` `include` if it should be typechecked.
6. Verify by running it, not just typechecking: use `--dry-run` on a real model, then a create/update on a throwaway id and delete it afterwards. Confirm `git diff` shows only the intended lines.
7. In the skill's own SKILL.md, note that a CLI equivalent exists, keep the two in sync, and add a short bash usage block (run from repo root: `bun run <skill-name> --help`, one example per subcommand, a `--dry-run` example, and the exit codes).

## Rules

- Follow CLAUDE.md conventions: strict TS (`erasableSyntaxOnly`, no unused locals/params), terse style, small diffs.
- Same validation as the skill (kebab-case ids, no id collisions, semver `x.y.z` only, skip duplicate tags, report absent removals).
- Tell the user which judgment steps became flags so they know what the CLI can't decide for them.

---
name: add-model
description: Create a new bundled schematic model markdown file in src/content/models, or update an existing one's frontmatter (bump version, add/remove tags, set owner/status/type). Use when the user asks to add, scaffold, or document a new model, service, table, pipeline, or component entry, or to change properties of an existing model.
argument-hint: <title> [type] | update <id> <property changes>
allowed-tools: Read Glob Grep Write Edit Bash(bunx vue-tsc *)
---

Handle: $ARGUMENTS

A non-AI CLI equivalent exists (`scripts/add-model.ts`); keep the two in sync. Run from the repo root in bash:

```bash
bun run add-model --help
bun run add-model create "Billing Service" --type service --owner platform-team --tags backend,billing
bun run add-model update secret --bump minor --add-tag audit --dry-run   # drop --dry-run to write
bun run add-model update --where type=service --add-tag backend          # bulk
```

Exit codes: 0 ok, 1 bad input, 2 nothing changed.

If the request is about an existing model (bump, retag, reassign owner, change status/type), follow **Update** below. Otherwise follow **Create**.

## Create

1. Glob `src/content/models/*.md` and read one or two existing files to match tone and sections.
2. Derive the id: lowercase kebab-case of the title (`[a-z0-9-]`). It becomes the file name and must not collide with an existing file.
3. Write `src/content/models/<id>.md` using this shape:

```markdown
---
title: <Title>
type: <service | table | pipeline | component | ...reuse existing types>
status: draft
version: 0.1.0
owner: <team, if known>
tags: [tag1, tag2]
---

# <Title>

<One-sentence purpose.>

## Interfaces

| Name | Kind | Description |
| --- | --- | --- |

## Dependencies

- ...
```

## Update

Edit only the frontmatter of `src/content/models/<id>.md` with `Edit` (never rewrite the whole file, never touch the body unless asked). Resolve `<id>` by Glob/Grep on file name or `title:`; if ambiguous or missing, say so rather than guessing. Read the file first.

- **Version bump**: `major` / `minor` / `patch` bumps the semver in `version:` (resetting lower parts to 0). An explicit version ("set to 2.0.0") is used verbatim. If the current version isn't `x.y.z`, ask rather than guess. Keep it unquoted so it stays a string.
- **Tags**: add/remove against the existing list; skip duplicates, ignore removals of absent tags (and say so). Preserve the existing form: inline `[a, b]` stays inline; a `- item` block stays a block. If the last tag is removed, write `tags: []`. Reuse existing tag spellings from other models.
- **Owner** ("map owner"): set `owner: <value>`; add the line after `version:` if absent. Reuse existing owner spellings (e.g. `platform-team`). To clear, remove the line.
- **status / type**: set the value; prefer values already used by other models.
- Preserve key order and any keys you weren't asked to change.
- Bulk requests ("add tag X to all services") → apply per matching file and list what changed.
- Finish by reporting a before → after line per changed property.

## Rules

- Frontmatter supports only `key: value`, `key: [a, b]`, and `- item` lists. No nesting, no commas inside inline list items.
- Reuse existing `type` and `tag` values where they fit so the UI filters stay tidy.
- Don't use raw HTML in the body (it is escaped on render).
- Leave unknown facts as clearly marked TODOs rather than inventing them.
- Only bundled files are edited here; runtime edits in the UI live in `localStorage` overrides and are not touched.
- No registration step is needed: `import.meta.glob` picks the file up automatically.
- Run `bunx vue-tsc -b` afterwards if anything under `src/` changed.

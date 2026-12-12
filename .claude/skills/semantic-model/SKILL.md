---
name: semantic-model
description: Manage all metadata of the enterprise semantic model (entities, groups, RBAC roles and bindings, configuration sets, tags and the tag policy) in data/semantic-model.json. Use when the user asks to add, change, remove, list, tag, group, bind, grant, publish config for, check access to, or validate semantic-model entities, groups, roles, permissions, config sets, or tags.
argument-hint: <what to change or inspect>
allowed-tools: Read Glob Grep Bash(bun run semantic-model *) Bash(bunx vue-tsc *)
---

Handle: $ARGUMENTS

All metadata lives in `data/semantic-model.json` and is changed **only through the CLI** (`scripts/semantic-model.ts`), never by hand-editing the JSON. The CLI enforces the invariants from `src/content/models/enterprise-semantic-model.md` (unique kebab-case keys, group tree acyclic and max depth 8, acyclic `dependsOn`, forward-only lifecycle, tag policy, built-in roles immutable, no dangling references) and refuses any change that would introduce a new violation. Run from the repo root in bash.

## Workflow

1. If `data/semantic-model.json` is missing: `bun run semantic-model init` (ask for the tenant name only if the user cares; default is `default`).
2. Inspect before changing: `list <type>`, `show <type> <key>`, `policy`. Reuse existing keys, kinds, tag keys and values.
3. Translate the request into commands below. Add `--dry-run` first for bulk (`--where`) changes or removals, then rerun without it.
4. Finish with `validate` and report the before → after lines the CLI prints. Report exit code 2 as "nothing changed", 3 from `check` as "denied".
5. Don't invent values. Required unknowns (entity `kind`, `ownerGroup`, required tags) must come from the user; if missing, ask.

## Commands

```bash
bun run semantic-model --help
bun run semantic-model init --tenant acme

# groups, config sets, entities (add = create, set = update, remove = delete)
bun run semantic-model add group platform --set type=team --set owner=user:alice --add members=user:alice
bun run semantic-model add config base-cfg --set schemaRef=app-v1 --set entries.LOG_LEVEL=info
bun run semantic-model publish base-cfg                    # revision +1, state published
bun run semantic-model add entity user-service --set kind=service --set ownerGroup=platform \
  --add tags=env=prod --add tags=owner-team=platform --add tags=data-class=internal
bun run semantic-model set entity user-service --set lifecycle=active --add dependsOn=postgres
bun run semantic-model set entity --where kind=service --add tags=audited --dry-run     # bulk
bun run semantic-model remove entity user-service

# RBAC
bun run semantic-model bind group:platform owner                         # tenant scope
bun run semantic-model bind user:bob viewer --scope tag:data-class=restricted --deny
bun run semantic-model bind sa:ci editor --scope group:platform --expires 2027-01-01T00:00:00Z
bun run semantic-model unbind b-2
bun run semantic-model add role auditor-lite --add permissions=audit:read   # custom roles only
bun run semantic-model check user:alice entity:delete user-service        # exit 0 allow, 3 deny

# tags, config, validation
bun run semantic-model policy --require cost-center --allow env=dev,staging,prod
bun run semantic-model resolve user-service                              # effective config + provenance
bun run semantic-model list entity | list binding | list group --json
bun run semantic-model validate
```

Types: `entity`, `group`, `role`, `config`. Fields: `--set field=value` (empty clears), `--add/--remove list=value`; `--help` lists the fields per type. Tag form is `key` or `key=value`, lowercase.

## Rules

- Principals: `user:x`, `sa:x`, `group:<group-key>` for bindings; `user:x`, `sa:x`, `idp:x` for group members. Scopes: `tenant`, `group:k`, `entity:k`, `tag:k` or `tag:k=v`.
- Vocabulary: ResourceGroup = `group`, ResourceEntity = `entity` (contained via `ownerGroup` or `groups`), ResourceOwner = a group's required `owner`, which must be `user:x` (UserIdentity) or `sa:x` (ServiceAccount). Groups cannot be owned by `group:` or `idp:` principals. `add group` without `--set owner=...` defaults the owner to `sa:system` (the CLI says so); don't ask the user for an owner just to avoid the default, but do use one if they named it. Existing groups are never changed retroactively.
- A deny binding always wins; membership is direct, while group-scoped bindings apply to the group's subtree.
- Editing entries of a published config set returns it to `draft`; publish again to cut a new revision. `--set state=published` is rejected, use `publish`.
- Secret entry values should be references (for example `secret://name`), never plaintext.
- The CLI is the source of truth for behaviour; if you change the invariants in the CLI, update `src/content/models/enterprise-semantic-model.md` and this skill together.
- Exit codes: 0 ok, 1 bad input or invariant violation, 2 nothing changed, 3 denied (`check`).
- `data/` is not part of the Vite build; nothing under `src/` needs retyping unless you edit the CLI, then run `bunx vue-tsc -b`.

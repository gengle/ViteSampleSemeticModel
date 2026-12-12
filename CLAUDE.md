# ViteSample — Schematic Models

Vue 3 + Vite + TypeScript app for browsing and editing "schematic models": markdown files with YAML-ish frontmatter.

## Commands (package manager: **bun**)

- `bun run dev` — dev server
- `bun run build` — `vue-tsc -b && vite build` (this is the typecheck; there is no test runner or linter)
- `bunx vue-tsc -b` — typecheck only (fast feedback)

## Architecture

- `src/content/models/*.md` — bundled models, loaded at build time via `import.meta.glob(..., { query: '?raw', eager: true })`. File name (sans `.md`) is the model id.
- `src/lib/frontmatter.ts` — hand-rolled parser for a **small YAML subset** (`key: value`, `key: [a, b]`, `- item` lists). No nesting, no multiline strings. Don't add a YAML dependency without asking.
- `src/lib/models.ts` — `useModels()` composable. Module-level `overrides` ref persisted to `localStorage` (`schematic-models`): `string` = edited/new source, `null` = deleted bundled model. Bundled files are never written at runtime.
- `src/components/models/ModelsSection.vue` — list/filter/edit/preview UI. Markdown is rendered with `marked`; raw HTML is escaped (keep that renderer override — the output goes through `v-html`).
- `src/components/HelloWorld.vue`, `src/assets/` — Vite template leftovers.

## Conventions

- Vue SFCs use `<script setup lang="ts">` with scoped styles; theme via CSS variables from `src/style.css` (`--border`, `--accent`, `--code-bg`, `--text`, `--text-h`).
- Strict TS: `noUnusedLocals`, `noUnusedParameters`, and `erasableSyntaxOnly` (no `enum`, no parameter properties, no `namespace`). Use `import type`/inline `type` for type-only imports.
- Shared state/logic goes in `src/lib/` composables, not components.
- Prefer small diffs; match the existing terse style. No new dependencies unless needed.

## Workflow

- After any change to `src/`, run `bunx vue-tsc -b` (a hook does this automatically on edits).
- For UI changes, verify in the browser with `bun run dev` — typechecking does not prove the UI works.
- Adding a model → use the `/add-model` skill. Finishing a change → `/verify`.

## Gotchas

- Frontmatter values like `version: 1.2.0` stay strings, but `version: 1` or `1.0` become numbers; `models.ts` coerces with `String()`.
- A `tags:` key with no value starts a `- item` list; an inline `[a, b]` list is split on commas (no commas inside items).
- `dist/` and `node_modules/` are gitignored; never edit them.

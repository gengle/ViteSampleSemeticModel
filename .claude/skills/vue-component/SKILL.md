---
name: vue-component
description: Conventions for creating or editing Vue components and composables in this project. Use when adding or modifying any .vue file or anything under src/lib.
user-invocable: false
paths:
  - "src/**/*.vue"
  - "src/lib/**/*.ts"
---

Project conventions for Vue code:

- `<script setup lang="ts">` first, then `<template>`, then `<style scoped>`.
- Props/emits via `defineProps<{...}>()` / `defineEmits<{...}>()` type-only generics.
- Put reusable state or logic in `src/lib/` as a `useX()` composable; keep components presentational where possible. Follow `useModels()` in `src/lib/models.ts` as the reference pattern.
- Style with the CSS variables in `src/style.css` (`--border`, `--accent`, `--accent-bg`, `--accent-border`, `--code-bg`, `--text`, `--text-h`, `--mono`). No hard-coded theme colors except status colors already in use. Support both light and dark.
- Anything rendered with `v-html` must come from the escaping `Marked` instance (see `ModelsSection.vue`). Never pass unescaped user content to `v-html`.
- TS is strict with `noUnusedLocals`, `noUnusedParameters`, `erasableSyntaxOnly`: no `enum`, `namespace`, or constructor parameter properties. Use `import { type X }` for types.
- Add keyboard- and screen-reader-friendly markup: real `<button>`s, labels or `aria-label` on inputs.
- Components live in `src/components/<feature>/`.

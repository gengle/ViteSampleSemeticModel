---
name: verify
description: Typecheck and build the project, then report results. Use after finishing a change, before committing, or when asked to verify, check, or validate the work.
disable-model-invocation: true
allowed-tools: Bash(bun run build) Bash(bunx vue-tsc *) Bash(git status*) Bash(git diff*)
---

Verify the current changes.

1. `git status --short` and `git diff --stat` to see what changed.
2. Run `bun run build` (runs `vue-tsc -b` then `vite build`). There is no test runner or linter.
3. If it fails, fix the root cause (don't loosen tsconfig or add `@ts-ignore`) and re-run.
4. If UI code under `src/components/` changed, say so explicitly and note that the build does not prove the UI works; offer to run `/run` to check it in a browser.
5. Report: what changed, build pass/fail with the key error lines if any, and anything unverified.

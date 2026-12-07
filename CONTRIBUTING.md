# Contributing to Open Planner Studio

Thanks for joining in. This page describes what you need to get a change through
the gate. In short: **`npm run verify` must be green**, and the rest of this
document explains why things are the way they are.

Note: this project's development language is English — commit messages, pull
requests, decision records and new code identifiers (since 2026-12-07). Older
docs and rule files are partly Dutch and are translated when they are rewritten.
In the app, `nl` and `en` are both required source locales, and Dutch stays the
primary source for the UI translations.
Code carries no comments (`docs/adr/0001-geen-commentaar-in-code.md`). Issues
and pull requests in Dutch are welcome too.

## Setting up

```bash
git clone https://github.com/OpenAEC-Foundation/open-planner-studio.git
cd open-planner-studio
npm ci            # ci, not install — the lockfile is binding
npm run dev       # browser build — the dev-server prints which port it picked
npm run tauri:dev # desktop build (Tauri 2, Rust toolchain required)
```

Node 22 is what CI runs. For `tauri:dev`/`tauri:build` you additionally need a
Rust toolchain and, on Linux, the system libraries listed in `ci.yml`.

There is no single fixed port: `npm run dev` assigns this worktree a **fixed**
port in the 3007-3106 range (anchored to the worktree root, so it survives
restarts) and stamps it in `.claude/launch.json`. Read the port from the
dev-server's own output rather than assuming any particular number. Running
multiple worktrees at the same time is fine for exactly that reason:
`tauri:dev` follows the same per-worktree port and its own auto-save files.

## The gate

```bash
npm run verify
```

That is one definition, in `package.json`. CI runs its steps, split over parallel jobs by `scripts/verify-parts.mjs`;
the site deploy waits for a green CI run on `main`, and the release gate checks that CI and the browser run are green.
CI leaves out the browser suite on an ordinary pull request or push: that suite runs every Friday evening,
with the label `browsertests` or on a manual start (see `AGENTS.md`). Agents run targeted checks locally and let CI run the
gate on a draft PR. The steps, in this order:

| component | what |
|---|---|
| `npm run typecheck` | `tsc --noEmit` over `src/` and over `scripts/`+`tests/` |
| `npm run lint` | a minimal ESLint gate — promise-handling, control-regex and the React-hooks rules, **no style rules** |
| `npm test` | the five behavior suites (`planning`, `library`, `mcp`, `dev-server`, `browser`) |
| `npm run verify:examples` | the example projects in `examples/` |
| `npm run verify:docs` | the in-app documentation (nl + en required, other locales checked when present) and the mechanical claims in AGENTS.md |
| `npm run verify:i18n` | `en` complete, plural forms per CLDR category, key typing, fixed locale-file format |
| `npm run verify:release-highlights-json` | `public/release-highlights.json` matches the release-highlight catalog |
| `npm run verify:store-boundaries` | core runtime factories and store-bound MCP tools never import `useAppStore`/`appStoreContext`; the headless core (`src/core/`) imports no value from `appStore` at all |
| `npm run verify:conventions` | AST gate: the scheduling engine (`src/engine/`) never reads the source format (`p6Source`, reader imports, XER source signals); provenance data-gate reads are pinned and may only go down |
| `npm run verify:gantt-boundaries` | AST gate on the renderer/viewport/pointer/table boundaries |
| `npm run verify:cycles` | circular imports within `src/` |
| `npm run verify:text-roles` | interface text sizes only via the six text roles (`text-caption` … `text-title`, `var(--text-…)`) — no bare px/rem, `text-[Npx]` or Tailwind default sizes |
| `npm run verify:icons` | app icons match the approved logo in `docs/branding/`: source hash, size of every generated file, web icons named in `index.html` and the manifest |
| `npm run verify:comments` | no new code comments: every comment line in a changed file must already exist on the base commit (`docs/adr/0001-geen-commentaar-in-code.md`) |
| `npm run verify:core-package` | builds the headless core package `@openaec/open-planner-core`, packs it with `npm pack`, installs it in a temporary copy of `headless/consumer-example/` and runs and type-checks that consumer (see `docs/headless-kern.md`) |

`npm run verify:audit` (`npm audit --audit-level=high`) exists as a separate command but is
deliberately **not** part of `verify`: a newly published advisory would otherwise turn every push
and deploy red regardless of the change. Dependabot security alerts are enabled on the repository
and are the notification channel for new advisories; fix them in their own commit.

Running individual components is also possible — see the command list at the top
of [`AGENTS.md`](AGENTS.md). During work, `npm run test:planning` is usually
enough; run `npm run verify` before you push.

There is **no formatter, and no style rules** — the linter only catches what
`tsc` cannot (floating/misused promises, control regex, the React-hooks rules).
`tsc` runs in `strict` mode with `noUnusedLocals`/`noUnusedParameters`, so dead
code stands out on its own. Follow the style of the surrounding code.

## Things that easily go wrong

Four pitfalls that go wrong more often than the rest. The background is in
[`AGENTS.md`](AGENTS.md); this is the short version.

1. **IFC is the file format, not an export.** New project data must round-trip
   through `src/services/ifc/` — otherwise it is gone after saving and reopening.
   There is no separate JSON project format.
2. **Scheduling is manual, not reactive.** Store actions do not call `runCPM`
   themselves after a change (only the opt-in setting *Automatisch berekenen*,
   off by default, runs it automatically). Call it after mutating tasks,
   relations or the calendar.
3. **The Gantt is a `<canvas>`.** Visual behavior lives in
   `src/engine/renderer/`, not in React components.
4. **The web build is production.** Anything that touches `@tauri-apps/*` must be
   behind an `isTauri()` check or a dynamic import — a top-level import breaks
   the browser version, which is live.

Visible text always goes through `t(...)`. Add new keys to `nl` and `en` with
`npm run i18n:add` (recipe: `docs/recepten/i18n-sleutel.md`); the other 26 locales fall back to
English until the translation pipeline fills them. `npm run verify:i18n` requires `en` to be
complete and checks the CLDR plural families.

## Commits and pull requests

- Conventional commits with a scope: `fix(ifc): …`, `feat(ui): …`,
  `test(planning): …`, `docs(…)`, `chore(…)`, `ci(…)`.
- Commit messages in English, in the imperative mood.
- Describe in the body **why**, not what the diff already shows. A line on how
  you verified it is worth more than a list of changed files.
- One topic per pull request. Small PRs get read faster.
- Mention in the PR how you tested it, and which suite you ran.
- A user-visible feature comes with an in-app guide in `public/docs/{nl,en}/` (plus a
  manifest entry; the other languages come from the translation pipeline), and a UI interaction with a
  browser test in `tests/browser/`.

Does your change touch scheduling code? Add a case to `tests/planning/` — see
[`tests/planning/README.md`](tests/planning/README.md). For a bugfix, a case that
is red first is the best description of the bug.

## Documentation

- [`AGENTS.md`](AGENTS.md) — the architecture and agent guide, also useful for humans
  (`CLAUDE.md` only imports it; area depth in `.claude/rules/`).
- [`PLAN.md`](PLAN.md) — the roadmap.
- [`docs/CHANGELOG.md`](docs/CHANGELOG.md) — noteworthy changes.
- [`docs/TODO.md`](docs/TODO.md) — what is still open; a good place to look for
  something to start on.
- [`docs/extensions.md`](docs/extensions.md) — writing extensions.

If your change affects the architecture or a command, update `AGENTS.md` (or the
matching `.claude/rules/` file) in the same PR. `npm run verify:docs` mechanically enforces part
of this for `AGENTS.md`/`README.md`/`CONTRIBUTING.md` — dangling `npm run`
references, verify-chain step names and suite names must stay in sync with
`package.json` — but it cannot check prose, so re-read what you touch rather
than relying on the gate alone.

## Security

Do **not** report security issues via an issue. See
[`SECURITY.md`](SECURITY.md).

## License

This code is licensed under LGPL-3.0-or-later. By contributing, you agree that
your contribution will be released under that same license.

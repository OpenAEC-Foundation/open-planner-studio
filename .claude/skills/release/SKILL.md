---
name: release
description: Bring out a new version of Open Planner Studio, translate the finished UI texts at night, or repair the Friday browser run. Only on /release, a request to release, or one of the three scheduled jobs on aia09-mp50. Never on its own after a commit, merge or bump.
---

# Release

The script does the release: `scripts/release/start.sh --uitbrengen`. You start it, do the two
tasks it hands back, and report. You never tag, bump or merge a release PR yourself.

## Monday: the release

1. From the main checkout, run `scripts/release/start.sh --uitbrengen` in the foreground. It waits
   for CI and review itself and can take hours.
2. Read the `RELEASE-` line just above `EXIT:<n>`. No such line means the launcher itself failed:
   report its output.
   - `RELEASE-KLAAR`: done, report.
   - `RELEASE-TAAK vertalen`: translate (below) in the worktree it names, commit, start again.
   - `RELEASE-TAAK browserreparatie`: repair (below), start again.
   - `RELEASE-STOP review-nee`: fix in the release texts what a real user would run into, push,
     answer the reviewer with `/decided`, start again.
   - Another `RELEASE-STOP <code>`: report it word for word. When the cause is a fault you can fix
     (in the script, a test, CI), fix it at the root in a PR, follow that to the merge, start again.
     The same stop again means the fix does not reach this run: report it. Leave the rest to Ethan.
3. Starting again resumes where it stopped. Never start a second run next to a running one.

## Translate

On Monday, first an `en` gap, which is no station's (the night leaves English alone): write the English yourself with
`npm run i18n:add -- <ns>:<key> <file> --update`, the file holding `nl` and `en`. This clears that
key in the other languages, so do it before preparing them. Then, for every language in
`src/i18n/locales.ts` other than `nl` and `en`:

```bash
npm run translate -- prepare ui <lang> --open         # at night: --open --only <file>
npm run translate -- packages ui <languages> --bundle 60000
```

Per bundle, with `delegate_task` on `claudeAgent` / `claude-haiku-5-5` and shared isolation: a
translator (`scripts/translate/prompts/ui.md`), then a separate reviewer (`ui-review.md`), then a
fix (`ui-fix.md`) only for the packages the reviewer named. Fill `{{PACKAGES}}` with the bundle's
package paths, `{{NODE}}` with `node -p process.execPath`, `{{CHECK}}` with
`build/translate/check.mjs` and `{{REVIEW_FILE}}` with `build/translate/<lang>/review-<first id>.json`. A finding must name a package in the
bundle, a key in that package's `items`, and a `category` only on a plural item, taken from the package's
`plural` map; otherwise the review is invalid and runs again. A repeated station gets
`:<attempt>` after its `clientRequestId`, or T3 hands back the finished one. Run
`build/translate/check.mjs` on every package yourself. Run `apply ui <lang>` only when no station
is still open. Never translate yourself or edit a locale by hand.

## Night: finished texts (Monday to Saturday, 01:00)

Skip the night while main carries an `ops-release/…` status check, or while
`~/.local/state/ops-nachtvertalingen/actief` is younger than 24 hours: another night is running,
leave its marker alone. Otherwise touch it and remove it when the night ends, however it ends:
Monday waits on it. `git fetch origin main`, then in a fresh worktree on `origin/main` (note its SHA
as `<base>`), on the branch
`vertalingen/<Amsterdam date>`, run `npm ci`, then `npm run translate -- settled --out build/translate/settled.json`
and translate only what that marks finished (`prepare ui <lang> --open --only …`). Before applying,
`git fetch origin main`, then `npm run translate -- night-guard <base>`: exit 1 means the night lapses, without a PR. Apply,
`npm run verify:i18n`, commit only locale files and `i18n/ui-sources/`, open a PR
`UI-vertalingen <date>` and mark it ready. Follow it to the merge, answering the reviewer; if CI or
review keeps it from merging, close it, because Monday waits on every open PR from that branch. Nothing finished
and open: no PR.

## Friday: repair the browser run (23:30)

`node scripts/release-ci-check.mjs --browser <sha>` judges the run the release will judge; take
`<sha>` from `origin/main` right after a `git fetch`, every time. Still running: wait and check
again. No run, or a cancelled run without a failed test: `gh workflow run ci.yml --ref
main`, follow it and judge that. Green: close every open `browsertests-reparatie` issue with the run
as proof, one line, done. Red: reuse the open issue with the label `browsertests-reparatie`, or open
`Browsertests repareren` with it; the release waits on it. Fix what is red in a PR from main with the label
`browsertests`. A test that turns green on a rerun is still broken. Never skip a test or add
retries. After the merge, run `gh workflow run ci.yml --ref main` and judge that run from the top.

## Report

For Ethan, in Dutch, at the top: what happened, the version and tag or the stop code, and what it
waits on. Quote every `RELEASE-STOP` and `RELEASE-MELDING`. After a release, how long each phase took
(from `~/.local/state/ops-release/run-*.log`), longest first with its cause, and what could go
faster next week.

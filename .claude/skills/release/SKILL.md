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
2. Read its last line:
   - `RELEASE-KLAAR`: done, report.
   - `RELEASE-TAAK vertalen`: translate (below) in the worktree it names, commit, start again.
   - `RELEASE-TAAK browserreparatie`: repair (below), start again.
   - `RELEASE-STOP <code>`: stop and report it word for word.
3. Starting again resumes where it stopped. Never start a second run next to a running one.

## Translate

In the worktree, for the 26 languages other than `nl` and `en`:

```bash
npm run translate -- prepare ui <lang> --missing      # and --stale; --open --only <file> at night
npm run translate -- packages ui <languages> --bundle 60000
```

Per bundle, with `delegate_task` on `claudeAgent` / `claude-haiku-5-5` and shared isolation: a
translator (`scripts/translate/prompts/ui.md`), then a separate reviewer (`ui-review.md`), then a
fix (`ui-fix.md`) only for the packages the reviewer named. Fill `{{PACKAGES}}` with the bundle's
package paths, `{{NODE}}` with `node -p process.execPath`, `{{CHECK}}` with
`build/translate/check.mjs` and `{{REVIEW_FILE}}` with `build/translate/<lang>/review-<first id>.json`. A finding must name a package in the
bundle, a key in that package's `items`, and for a plural item a category from the package's
`plural` map; otherwise the review is invalid and runs again. A repeated station gets
`:<attempt>` after its `clientRequestId`, or T3 hands back the finished one. Run
`build/translate/check.mjs` on every package yourself. Run `apply ui <lang>` only when no station
is still open. Never translate yourself or edit a locale by hand.

## Night: finished texts (Monday to Saturday, 01:00)

Skip the night while main carries an `ops-release/…` status check. In a fresh worktree on
`origin/main`, run `npm ci`, then `npm run translate -- settled --out build/translate/settled.json`
and translate only what that marks finished (`prepare ui <lang> --open --only …`). Before applying,
`npm run translate -- night-guard <base>`: exit 1 means the night lapses, without a PR. Apply,
`npm run verify:i18n`, commit only locale files and `i18n/ui-sources/`, open a PR
`UI-vertalingen <date>` and mark it ready. The reviewer and GitHub do the rest. Nothing finished
and open: no PR.

## Friday: repair the browser run (23:30)

`node scripts/release-ci-check.mjs --browser <sha of origin/main>` judges the run the release will
judge. Green: one line, done. Red: open the issue `Browsertests repareren` with the label
`browsertests-reparatie`; the release waits on it. Fix what is red in a PR from main with the label
`browsertests`. A test that turns green on a rerun is still broken. Never skip a test or add
retries. After the merge, run `gh workflow run ci.yml --ref main`, and close the issue only when
that run is green.

## Report

For Ethan, in Dutch, at the top: what happened, the version and tag or the stop code, and what it
waits on. Quote every `RELEASE-STOP` and `RELEASE-MELDING`. After a release, how long each phase took
(from `~/.local/state/ops-release/run-*.log`), longest first with its cause, and what could go
faster next week.

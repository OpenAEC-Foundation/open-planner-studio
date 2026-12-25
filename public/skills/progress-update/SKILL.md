---
name: "progress-update"
description: "Record Open Planner Studio progress via planner_command_run (status date, actual dates, % complete); for building use goed-plannen."
---

# Progress update with `planner_command_run`

User facts only; never guess actual dates. `planner_command_search` wins.

- Every change recalculates; report only numbers read after your last change. `scheduleError` ⇒ fix first.
- `datesAsRecorded`: change nothing without the user's explicit consent (compare in a document.duplicate copy).
- Guards `PAUSED`, `READ_ONLY`, `DIALOG_OPEN`, `DOC_DRIFT`: no retry loop, tell the user.

## 1. Orient

- Before editing, record project.get (`statusDate`, `projectEnd`, `unstartedIgnoresStatusDate`) and schedule.criticalPath.
- Links to other project files (`statistics.externalRelations`): then externalLink.refresh (a change); report its `changes` and `sourceMissing`.
- baseline.list: none active ⇒ ask: activate older (baseline.activate) or save new? Never save unasked.
- One active: a new one only after a real scope change. Asked without a scope change ⇒ say the delay so far vanishes from the comparison; wait for confirmation.

## 2. Ask the user

- Reporting/status date; actual start/finish of started/finished tasks; % and remaining estimate of running tasks; reached milestones + date.
- Before `statusDate` pushes unstarted work, task.list `status: "NOT_STARTED"`, `tot` = reporting date; ask about unreported due tasks and wait.

## 3. One run

Commands: project.update `statusDate`, then task.update with `progress` per leaf task.

- Finished: `completion: 100`, `actualStart`, `actualFinish`; running: `completion`, `actualStart`. A missing date gets a guess from the app: ask; leave that item unchanged until known.
- Resolve every refusal with the user.

## 4. Remaining work

User's remaining ≠ duration × (1 − completion/100): `completion` = done ÷ current duration; then `fields.duration` = done + remaining and `durationUnit` from task.get in a later item or command (`fields` runs first). Done stays; the percentage adjusts.

## 5. Check and report

- Report end/critical-path changes (project.get, schedule.criticalPath); baseline variance (baseline.compare); delay (schedule.analyzeDelay).
- Negative `totalFloat` (schedule.criticalPath shows it too): task.get on each such task and its successors; report the `deadline`, `constraint` or external successor that no longer fits, and its date.
- For reached milestones, pass `completion: 100` and the reported `actualFinish`. Without an actual finish, 100% uses the scheduled finish up to the status date.
- Report out-of-sequence work (started, FS predecessor unfinished); change `progressMode` only on request.
- Status date; started/finished/running tasks; unreported work; assumptions/omissions.

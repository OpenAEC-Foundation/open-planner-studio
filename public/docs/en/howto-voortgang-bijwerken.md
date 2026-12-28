# Updating progress

Goal: put the actual state of the work into the schedule and recalculate the schedule: which tasks are finished, which are running and how much is still to do.

## When you need this

You update progress at fixed moments, for example every Friday when the site manager reports the state. That way the schedule sees what has actually happened and calculates the remaining work from the status date.

## Steps

### 1. Set the status date

The status date is the day on which you take stock. Set it before you enter progress.

1. Go to *Planning › Baselines & progress › Status date*.
2. Type the date in the three boxes for day, month and year (in the order of your date notation), for example 28, 06 and 2027, and press Enter. The app jumps to the next box by itself.
3. Does the project calendar have working-time blocks (the *Working times* block in the *Calendars* window)? Then the app calculates in hours and a time field shows on the right, for example 17:00. Type another time, for example 12:00, and press Enter. If you empty the time field, only the date remains. If you change only the date, the time stays. The time follows your time notation (24 or 12 hours). Without working-time blocks the app calculates in whole days: then there is no time field and the status date line sits at the start of the day.
4. With the small cross next to the field you empty the status date again.

If you take stock on Friday after working hours, set the status date to the next working day, Monday. The app plans the remaining work from the start of the status date.

If you enter progress while there is no status date yet, the app sets it to today and reports: *Status date set to today (…).* So rather do this yourself first.

### 2. Enter the progress

Choose the way that suits your situation. They give the same result.

**One task in the Properties panel.** Useful when you update a single task.

1. Click the task. If you do not see the *Properties* panel, turn it on with *View › Panels › Properties*.
2. Drag the slider *Progress (%)* to the percentage that is done.
3. If needed, fill in *Actual start* and *Actual finish*, in the same way as the status date. The app calculates the field *Remaining* itself; you cannot change it here.
4. Do you know when a running task will be done? Enter that date in *Expected finish*. The bar then runs up to and including that day and the successors calculate from it, whatever the percentage is. If you leave the field empty, the app calculates with the remaining work.

A milestone has one field, *Actual date*. If you type only a date for a milestone, here or in the table, it keeps the time it had in the schedule. Example: *Handover* is planned on Monday 16:00 and you type Wednesday; it becomes Wednesday 16:00. If the milestone was at the start or end of the working day, it goes to the start or end of the day you type. If Friday ends at 12:00, *Handover* on Friday becomes 12:00. If the milestone is in the middle of the day and the day you type ends before that time, it gets the end of that day: *Inspection* on Monday 14:00, recorded on that Friday, becomes Friday 12:00. If the day you type starts only after that time, it gets the start. If the milestone was outside working hours, for example at a manually fixed moment, it gets the nearest edge of the day you type: the end if it was too late, the start if it was too early. Example: working hours Mon–Thu 07:00–16:00 and Fri 07:00–12:00. *Handover* was on Monday 18:00; recorded on Friday 5 June, it becomes Friday 12:00. If it was on Monday 05:00, it becomes Friday 07:00. If you type a time yourself, that time applies.

**Choosing a percentage in the menu.** Useful for a quick state.

1. Right-click the task bar in the Gantt.
2. Choose *Progress* and then 0%, 25%, 50%, 75% or 100%.

**Several tasks in the table.** Useful when you update a whole list.

1. Click the **+** at the right of the task list header (*Add column*) and open the category *Progress*. Add the columns *Actual start*, *Actual finish*, *Remaining* and *Status*. The column *Progress* is already on the *Table* tab.
2. Click a cell, type the value and press Enter. You type a percentage as `50` or `50%`, a date as `25-06-2027`, a remaining duration as `1`.
3. For *Status*, double-click the cell (or press Enter) and choose *Not started*, *In progress* or *Completed*.

If you type a remaining duration, the app works back to the percentage: for a task of 2 work days a remainder of 1 gives a percentage of 50. A remainder of 0 completes the task. The *Actual duration* column (also in the category *Progress*) works the other way round: type how much work is already done and the app calculates the percentage. For a task of 4 work days, an actual duration of 1 gives 25%. If you choose *Not started* at *Status*, the percentage goes to 0 and the actual dates disappear.

**Everything of one task in the Edit task window.** Right-click the task and choose *Edit...*. The progress fields are there too. They only apply once you click *Save*.

**Many tasks at once from a spreadsheet.** See [Importing progress from a spreadsheet](docs://howto-voortgang-importeren).

### 3. Recalculate the schedule

Every change to progress or the status date makes the schedule out of date: the status bar reports *Out of date — recalculate (F5)*. Press **Calculate** (F5), for example through *Planning › Schedule › Calculate*. If [Calculate automatically](settings://autoCalc) is on (under *Settings › Project › App settings*, group *Scheduling*), the app does this itself.

## Checking the result

- On the status date the Gantt shows a dashed line with the date in the header. At running tasks the line bulges out to the percentage in the bar. You turn these on or off with *View › Baselines & progress › Progress line* and *Status date line*.
- The completed part of a bar turns grey; the rest keeps its colour. A task that is fully done is fully grey, with a tick before the name and without a float band. The bar of a phase also turns grey up to its derived percentage, so you see per phase how far the work is. If you show the predecessors or successors of a task, those bars keep their highlight colour, also when they are done.
- Completed tasks are never red: with a status date a completed task is not critical.
- Phases show a derived percentage and the finish of the schedule may have moved.
- If you saved a baseline, the original schedule is under each bar and the report type *Variance* shows the variance.

## Pitfalls and what the app does

**A date after the status date.** You may enter an actual start or an actual finish after the status date. That way you first fill in all tasks and set the status date last. Until then a warning sign is shown with the date: *Lies after the status date*. The *Warnings* panel lists the task as well. As soon as the status date is on or after the date, the sign disappears. If the project has no status date yet, the app sets it to today and refuses a date after today: *Actuals cannot be after the status date*. In that case, set a status date yourself first.

**An expected finish that is not possible.** If the remaining work falls after the *Expected finish*, the task cannot be done on that day. This happens when the status date is past that day, when the task started later or when it has to wait for a predecessor. After calculating, the app then says *This finish is not possible: the remaining work falls after this date. Enter a new date.* The task calculates with the remaining work until you enter a new date. Once the task is done, the actual finish counts.

**A task that would only start after the status date.** If you enter progress for a task that according to the schedule would not have started yet, the window *Enter the actual start* opens. It asks when the task actually started; the suggestion is the status date. With *Apply progress* you record it, with *Cancel* nothing changes. The **?** in the header opens this Help article without applying progress. Go back from Help to return to the same question with the date you entered. If the question came from *Edit task*, that draft is also kept and reappears behind the question when you return. Invalid date input and its error message are kept as well. While the question is waiting, you cannot open another project or close the current one from Help; answer or cancel the question first. Undo and Redo (in the title bar and through keyboard shortcuts) and the other background controls also wait until you answer or cancel the question.

**100% without an actual finish.** When you set a task to 100%, the app uses its scheduled finish. A task scheduled for October 28–30 keeps October 30 as its finish, even when the status date is later. If the scheduled finish is after the status date, the app uses the status date. If the actual start is after the status date too, the task keeps its scheduled finish. If you know when the task actually finished, enter that date.

**A percentage below 100%.** If you set a completed task back below 100%, the actual finish is dropped. If you clear only the actual finish, the percentage goes to 0 and the task stays *In progress*. If you want the task to count as not started again, also clear the actual start, or choose *Not started* at *Status* in the table.

**0% with an actual start.** If a task has an actual start, it counts as started, even at 0%. The remaining work is then the full duration, unless you enter another value at *Remaining* in the table. Clear the actual start to make it count as not started again.

**Changing the duration of a running task.** The work done stays done and the percentage adjusts. A task of 5 work days at 60% that you set to 10 work days ends up at 30%. The app refuses a duration shorter than the work already done: *‘Build inner cavity leaf’ is already 60% done: a duration shorter than the work already done isn't possible. The duration was not changed.* In the table the cell reports *This duration is shorter than the work already done.*

**The remaining duration is exact.** The app does not round the remaining duration to whole work days. For a task of 2 work days, 75% gives a remainder of 0.5 work day.

**Progress without a status date.** If the project has progress but no status date, for example after you cleared it with the cross, the app calculates a running task forward with its remaining duration but backward with its full duration. The float then comes out negative and the task looks critical. A completed task can then be critical too. Set the status date again.

**Dragging a started bar.** The start of a started task is the actual start and does not move. For a completed task the start and finish do not move. The app then reports, for example, *'…' has started: its start is the actual start and does not move. Change it through the progress.* Change the *Actual start* or the *Actual finish* instead.

**A phase.** A phase has no progress of its own. In the panel it says *Derived from the subtasks: change progress there. The summary task follows after calculating (F5).* In the table the cell reports *The progress of a summary task is derived from its subtasks and cannot be changed here.*

**Moving the status date later.** The remaining work of running tasks starts on the new status date. Move it together with a progress update. Unstarted work normally moves to the new status date, except in the Microsoft Project profile. The status date does not override a valid mandatory start or finish, even if that date is earlier.

**A mistake.** Every progress change is one step for Ctrl+Z.

## See also

- [Importing progress from a spreadsheet](docs://howto-voortgang-importeren): reading in progress for many tasks at once.
- [Choosing the progress mode](docs://howto-voortgangsmodus-kiezen): what the app does with a task that has started while its predecessor is still running.
- [Saving and managing a baseline](docs://howto-baseline-opslaan-en-beheren): recording the original schedule to compare progress with.

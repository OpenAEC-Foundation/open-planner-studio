# Plan a task in hours

Goal: plan tasks in working hours alongside tasks in days.

## When you need this

A crane is hired by the hour, a pour takes six hours and a night crew works outside the day shift. Duration in hours is always available. The calendar determines when those hours fit.

## Steps

### Enter the duration

1. Select the task and open *Properties › Time › Duration*.
2. Type, for example, `12h` or `1h 30m` and press Enter. `u` is also accepted for hours.
3. Press **Calculate** (F5).
4. Choose *View › Time Scale › Hour* to see hours in the timeline header.

At the *Day* scale, a bar moves in whole days. At hour zoom it moves by the hour; with [Show quarter-hours when zoomed in far](settings://quarterHourZoom) on and sufficient zoom, by quarter-hours.

### Show the unit selector

1. Open *App settings* and choose the group *Scheduling* on the left.
2. Turn on [Allow mixed day/hour planning](settings://mixedDayHour).

This shows the *Duration unit* selector. Without the selector, you can still type a duration with a unit.

### Convert several tasks at once

1. Select the tasks in the Gantt chart or the table. A selected phase brings all its subtasks along, even when it is collapsed. Ctrl+A selects all visible tasks and phases. To convert the whole schedule, clear any filter first: Ctrl+A does not select tasks the filter hides.
2. Right-click one of the selected tasks and choose *Duration unit › Days* or *Duration unit › Hours*. Or, on the ribbon, choose *Planning › Scheduling mode › Duration* and then **In days** or **In hours**.
3. Press **Calculate** (F5).

The app converts each task as the *Duration unit* selector does, with the working time per day of the task's own calendar: 3 days on an 8-hour calendar become `24h`, 2.5 days on a 6-hour calendar `15h`. A task in progress keeps its progress, and a break stays where it is. In the OPS profile the conversion depends on the days the task falls on. The app uses the place **Calculate** would give the task, even if you have not calculated again yet. *Undo* reverts the whole conversion in one step. A task you select both directly and through its phase is converted once. The app skips hammocks and zero-duration milestones, because they have no duration of their own. A notification says how many tasks were converted and what was skipped. Without a selection the ribbon button *Duration* is disabled.

### Default new tasks to hours

1. Open *Project settings*.
2. Choose *Hour measure* under *Default measure for new tasks* and click *Apply*.

New tasks get the chosen measure. The same choice is available when creating a project, alongside the shift preset. In the P6 and MSP profiles the choice is fixed on *Hour measure*. The text below the list then says so.

A phase whose duration the calculation derives from its tasks shows that duration in the same measure. If the project uses the day measure and the phase has tasks in hours, the phase shows days: 22 working hours on a calendar of 8 hours per day shows as `2.75d`. The conversion uses the working time per day of the project calendar, also when the phase has its own calendar, because that is where the app calculates a phase's duration. If the project calendar has no working time in that period, as in a phase with only weekend work, the calendar of the tasks counts, with the working time per day of that calendar. For tasks in elapsed time that is 24 hours per day: two days of curing over the weekend shows as `2d`. Only the display changes: the dates, the float and the saved file stay the same. This also applies to a phase that shows its duration from the file in *Dates as recorded*; the app converts that duration with the working time per day the file saved it in, so with the phase's own calendar. A phase in elapsed time converts with 24 hours per day. A manually scheduled phase keeps its own measure. The WBS summary always shows a phase in work days.

## Pitfalls and what the app does

**Derived duration.** You cannot type the duration of a summary, hammock or zero-duration milestone.

**Fixed work.** A task with the task type *Fixed work* always uses the hour measure. If you set a task of 3 d to *Fixed work*, it becomes 24 h: 3 × the working time per day. The finish can therefore move, as with a duration change. In the table you cannot set such a task back to days. When you convert several tasks at once, such a task stays in hours.

**A day task after an hour task.** A successor with a Finish-Start relation begins the moment the predecessor is finished, even in the middle of a day. On the standard calendar (07:00 to 16:00): if an hour task finishes on Tuesday at 11:00, a day task of 2 days also begins on Tuesday at 11:00 and finishes on Thursday at 11:00. A day task that ends on a whole day is finished at the end of the working time, for example Tuesday 16:00. An hour task after it begins at the next working moment: Wednesday 07:00.

**Duration display in OPS.** The setting [Duration display](settings://durationDisplay) (group *Formats*) is disabled: each task shows its own unit. In the P6 and MSP profiles the choice remains available.

## See also

- [Task dialog and properties panel](docs://ref-taak-eigenschappen): the fields *Duration* and *Duration unit*.
- [Set working times](docs://howto-werktijden-instellen): the calendar.
- [App settings](docs://ref-instellingen): display and quarter-hour zoom.

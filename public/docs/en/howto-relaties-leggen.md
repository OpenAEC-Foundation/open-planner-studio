# Adding relations

Goal: link tasks together, so that a task starts only when the work before it is finished, and add a waiting time (lag) between them where needed.

## When you need this

Without relations the app does not know that the bricklayer can only start once the foundation has been poured. Every task then starts on the project start and the finish date means nothing. A **relation** records that order. The first task is the **predecessor**, the second the **successor**.

You add relations when you build a schedule, when a task is added, or when two jobs turn out to depend on each other after all. A **lag** is waiting time between two tasks, such as concrete that has to cure or a floor screed that has to dry.

The default relation is **FS** (Finish-Start): the successor can only start once the predecessor is finished. The app also knows SS, FF and SF, which tie a start or finish to a start or finish; with SS (Start-Start), for example, the plastering can only start once the building services have started.

A relation is a lower limit: the successor may start later, never earlier. Without a lag the app calculates like this. With FS the successor starts on the first work day after the predecessor's finish, with SS on the predecessor's start day. With FF the successor finishes on the predecessor's finish day, with SF on its start day; the app then counts back over the successor's duration. If a task has several predecessors, the latest date counts.

Not sure which type you need? Below the type choice, a sentence with the real task names explains it, for example *Metselwerk can only start once Fundering has finished.* Choose another type and the sentence changes with it. You see it in the *Relation type* window, in the *Dependencies* block and in the *Predecessors* or *Successors* column.

## Steps

There are four ways to add a relation. They create the same relation; pick whatever suits your situation best.

### Linking selected tasks

Useful when you work in the task list, or want to put a series of tasks in a row in one go.

1. Click the first task of the chain.
2. Hold Ctrl (⌘ on a Mac) and click the other tasks in the order of the chain. Tasks that are already listed one below the other in the right order can also be selected with Shift.
3. Press Ctrl+F2 (⌘+F2 on a Mac), or choose *Home › Tasks › Link ▾ › Link selected tasks*. The same button is also on *Planning › Relations*.

The app creates a Finish-Start relation without lag between each task and the next, in the order you select them: the first becomes the predecessor of the second, that one of the third, and so on. Where the tasks are in the list does not count. You see them as arrows in the Gantt and in the *Predecessors* column; a notification only appears if the app refuses a relation. If one of the relations already exists, the app says so and adds the others anyway. One *Undo* removes them all. The button works from two selected tasks.

### Drawing a relation in the Gantt

Useful when you add many relations in a row.

1. Choose *Home › Tasks › Link ▾ › Draw relation*. Above the schedule the notice *Link mode: drag from one bar to another in the Gantt to create a relation. Press Esc to stop.* appears.
2. Press on the predecessor's bar and drag to the successor's bar. A dashed line with an arrow follows you.
3. Release. A small window *Relation type* appears with the type (FS by default) and a box for the lag.
4. Change the type or lag if needed and press Enter, or click outside it. The relation is created.
5. Add the next one straight away: the mode stays on. You stop with Esc, with the *Stop* button in the notice, or by choosing *Draw relation* again.

If you press Esc in the *Relation type* window, nothing is recorded. For a single relation you do not need to turn the mode on: hold Shift while you drag from bar to bar. *Start relation from here* in a bar's right-click menu turns link mode on; you still do the dragging yourself. On the *Table* tab, without a Gantt, *Draw relation* is disabled.

### Adding a relation in the Properties panel

Useful when you are looking at one task and want to add its predecessors or successors.

1. Right-click the task, in the task list or on its bar, and choose *Assign predecessors…* or *Assign successors…*. The same two are in *Home › Tasks › Link ▾* when one task is selected. The *Properties* panel opens, the *Dependencies* block scrolls into view and the direction is already set. Continue at step 4.
2. Or: select the task and click *Add relation* in the *Dependencies* block of the *Properties* panel. If you do not see the panel, turn it on with *View › Panels › Properties*.
3. Leave the direction on *Predecessor* if the other task comes first, or choose *Successor*.
4. Type part of the other task's name. Pick the right one with the arrow keys and Enter, or click it.
5. Choose the type (FS by default) and fill in a lag if needed.
6. Press Enter or click the tick (*Create relation*).

The task's relations are then listed in *Dependencies*, in two separate lists: predecessors and successors. Each line shows the other task's WBS number, the type and the lag.

**Several at once.** In step 4 you can tick more tasks. Click a task in the list and it gets a tick while the list stays open; click again to remove the tick. With the keyboard, Enter ticks the task; then type a new search for the next one. The chosen tasks are shown as labels below the list, with a cross to remove one. Type, lag and direction apply to all chosen tasks, and the tick is then called, for example, *Add 2 predecessors*. One *Undo* removes them all. If one of the relations is refused, for example because it already exists, the app says so; the others are still added and the refused one stays ticked.

### Typing relations in the Predecessors column

Useful when you work fast with the keyboard and know the WBS numbers.

1. Click the **+** on the right of the task list header (*Add column*) and, under *Relations*, choose the *Predecessors* column. The *Successors* column works the same way.
2. In the *Predecessors* column, click the cell of the successor.
3. Type the predecessor's WBS number and the type, for example `2.6 FS`; you may leave out the space (`2.6FS`). Put a lag straight after it: `2.6 FS+1d`. Separate several predecessors with a semicolon or comma: `3.1 FS; 3.2 SS+2d`.
4. Press Enter.

What you type replaces the whole cell. If there are predecessors in it already, type them too (see the pitfalls). If you press Enter or F2 in the cell instead of typing, an input opens that keeps the existing relations: you search for a task by WBS number or name, and choose the type and lag for each relation.

### Setting or changing a lag

You type a lag in the box next to the type, with each of the ways above. You change an existing lag in *Dependencies*: click in the lag box, type the new value and press Enter.

- `3` or `3d`: 3 work days. A weekend does not count. The app shows `+3d`.
- `3ed`: 3 calendar days. The weekend does count. This is the unit for something that carries on without work being done, such as concrete that also cures on Saturday and Sunday.
- `-1`: a negative lag (lead). The successor may start a day earlier, so the tasks overlap.
- `4h`: 4 working hours; the app shows it as `+4h`. The app counts them exactly in working hours, also after a day task. If the predecessor finishes on Friday at 16:00, the successor starts on Monday at 11:00.
- `1.5`: one and a half work days. A lag in days may be a fraction.
- `50%`: half the predecessor's duration. The app works this out again at every calculation, exact to the minute. For a phase as the predecessor, see *A relation on a phase* under *Pitfalls and what the app does*.

With FS the lag counts from the predecessor's finish, with SS from its start and with FF from its finish. A successor with duration type *Elapsed time* carries on day and night and with FS starts right after its predecessor, also in the evening or at the weekend. A lag in working time counts in the calendar that *Lag calendar* chooses, by default the predecessor's (see [Calculation options and conventions](docs://ref-rekenopties-en-conventies)).

Example: the foundation concrete has to cure before the bricklayer can work on it, so *Pour foundation → Foundation brickwork* gets an FS relation with lag `3`. If the pour is on Friday 18 June 2027, the brickwork starts after **Calculate** on Thursday 24 June: Monday to Wednesday is waiting time. With `3ed` the weekend counts and the brickwork starts on Tuesday 22 June.

### Finally: recalculate

A new relation does not move any bars yet; the status bar says *Out of date — recalculate (F5)*. Press **Calculate** (F5), for example through *Home › Schedule › Calculate*. Only then do the successors get their new dates. If you want the app to do this for you, turn on [Calculate automatically](settings://autoCalc) under *Settings › Project › App settings*, group *Scheduling*.

## Pitfalls and what the app does

**The chain follows your click order.** *Link selected tasks* links in the order you select the tasks, also when the list is sorted or grouped. A range you select with Shift, a frame in the Gantt or Ctrl+A is added in the order of the list, from top to bottom. If you click task B first and then task A with Ctrl, B becomes the predecessor of A, even when A is higher in the list.

**Typing in the column wipes what was there.** If the cell holds `3.4 FS; 3.2 FS` and you type only `3.2 FS`, the relation with 3.4 is gone, without a message. Type all predecessors, use Enter or F2 to add to them, or undo with Ctrl+Z.

**A cycle.** If you add a relation that leads back to a task earlier in the chain, the schedule could never start. The app refuses such a relation: *This relation would create a cycle in the schedule (…) and was not created*, with the tasks of the cycle in brackets. First delete the relation that closes the cycle.

**A task to its own phase.** A relation between a task and the summary task it sits under is not possible. The app says *A relation between a task and its own (grand)parent summary task is not allowed.*

**A relation on a phase.** For the calculation the app puts such a relation on every task in the phase. If the phase is the predecessor with FS or FF, the successor waits for the task in the phase that finishes last. With SS or SF it waits for the task that starts last, not for the start of the phase. If you want the successor to follow the start of the phase, put the relation on the task in the phase that starts first. A lag as a percentage counts over the duration of the whole phase: with FS and FF from the finish of the phase, with SS and SF from the start of the phase. With a phase of 10 days, the successor starts five work days after the finish of the phase with FS and `50%`, and halfway through the phase with SS and `50%`. With SS and SF a lag in days or hours, and also `0%`, counts from the task that starts last. If the phase is the successor, every task in the phase has to meet the relation itself. With FF or SF that also goes for a task that could have been done much earlier. Rather put such a relation on the task in the phase that finishes last. If you move a task into or out of the phase, the relations that apply to that task change too.

**Duplicate.** If the relation already exists, the app says *That relation already exists* and nothing changes.

**Shorter messages in the column.** The *Predecessors* column gives the same refusals with a shorter text under the cell: *This change would create a cycle in the schedule.*, *This relationship already exists.* or *A task cannot have a relationship with its own summary task.* If you type only a WBS number, such as `3.1`, the type is missing and the cell says *Use a value such as 1.2 FS+2d.* The cell stays open; correct the input or press Esc to cancel.

**Unreadable lag.** Unreadable input, such as a word, is not saved: the box jumps back to the previous value. A fraction is readable: `1.5` is one and a half work days, and the app does not round it.

## See also

- [Tracing a path](docs://howto-pad-traceren): bringing the chain of predecessors and successors into view.
- [Task dialog and properties panel](docs://ref-taak-eigenschappen): the fields for relations and lag in the panel and the dialog.
- [Refurbishment & Extension of a Family Home](examples://showcase-verbouwing-eengezinswoning.ifc): a chain of finish-to-start relations with one start-to-start (walls and roof, lag of 2 days) and one finish-to-finish (tiling and painting, lag of 1 day).

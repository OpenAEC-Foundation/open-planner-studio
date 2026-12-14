# Manually scheduling a task

Goal: fix a task at a place in time, so relationships, constraints and the calendar no longer move it, and later let it be scheduled automatically again.

## When you need this

The window frame supplier has promised a fixed delivery week, or the client wants a meeting on an agreed day. Such a task has to stay put, even when the work before it runs late. A **manually scheduled** task keeps its start and finish. Tasks that wait for it still calculate from its dates.

## Steps

1. Select the task, or several tasks at once.
2. Set them to manual through one of the routes below.
3. The task keeps the start and finish it had at that moment. Press **Calculate** (F5): the task stays where it is, even when a predecessor now finishes later.

The routes to *Manual*:

- On the ribbon: *Planning › Scheduling mode › Manual*.
- Right-click a task in the task list, the Gantt or the table and choose *Scheduling mode › Manually schedule*. This applies to the same scope as the other items in that menu.
- Tick *Manually scheduled* in the *Properties* panel (one task).
- Turn on the *Manually scheduled* column under *Planning* in the table. An empty cell means automatic, also when you paste.

The start, duration and finish of a manual task stay together. Type or paste another finish and the duration adjusts. Change the duration or the start and the finish moves along, keeping the duration.

Automatic again: choose *Planning › Scheduling mode › Auto*, or *Scheduling mode › Auto schedule* in the context menu, or clear the tick. After **Calculate** the task follows its relationships, constraints and calendar again. Its start remains the starting point, its duration sets the finish.

Switching a selection is one step: *Undo* (Ctrl+Z) reverts all tasks at once.

In the Gantt a manually scheduled task sits between two square brackets in the text colour, on screen and in print. For a milestone the brackets surround the diamond. When milestones on the same day share one diamond, that diamond gets brackets as soon as at least one of them is manually scheduled.

Example: *Deliver window frames* follows *Shell construction* on Monday 8 June. You set it to manual. If *Shell construction* runs three working days late, *Deliver window frames* stays on 8 June after **Calculate**. *Install window frames*, which waits for the delivery, still starts after 8 June.

## Pitfalls and what the app does

**A summary task or hammock.** These follow other tasks and cannot be manually scheduled. In *Properties* the tick box is then disabled with the reason below it, in the table the cell is read-only. If one is in your selection, the app still switches the other tasks and reports, for example, *'Finishing' is a summary task and cannot be manually scheduled.* Set the tasks below the phase to manual instead. A summary task that was already manually scheduled (from an import) can be set to automatic.

**A manual task becomes a phase or hammock.** When a manually scheduled task gets its first subtask, by adding or indenting, the app sets it to automatic in the same step: a phase follows its subtasks. The app reports this. Turning it into a hammock also switches manual scheduling off. *Undo* restores both.

**A manual task falls behind its predecessor.** The app does not move the task, not even when its predecessor now finishes after it starts. Check the dates after **Calculate**, or set the task back to automatic.

**Constraints do not count.** A constraint on a manually scheduled task is kept, but only counts again when you set the task to automatic.

**Exporting.** The IFC project file keeps the flag. A format that does not know it writes a manual task as an ordinary task with the calculated dates, and after the export the app reports that data is lost. See [Exporting](docs://howto-exporteren).

## See also

- [Adding relations](docs://howto-relaties-leggen): which tasks wait for this task.
- [Setting a constraint or deadline](docs://howto-constraint-deadline-zetten): another way to fix a date, which does take part in the calculation.
- [Right-click menus](docs://ref-contextmenus): what the scope of a right-click is.

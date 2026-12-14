# Dragging, panning and zooming in the Gantt

Goal: operate the timeline with the mouse: move a bar or adjust its duration, shift the timeline, select tasks with a box and zoom in and out.

## When you need this

You see in the Gantt that the brickwork has to start two days later, or that the pour takes a day longer, and you want to do that straight on the bar. Or you have a project of months and want to scroll quickly to the builders' holiday. The mouse has a few gestures for that. Which gesture does what depends on where you start dragging and on your scroll setting.

## Steps

### Moving a bar

1. Press on the middle of a task bar and drag horizontally. Start and finish move together, in whole days; the duration stays the same.
2. Let go. The bar stays at its new place. The schedule is then stale: press *Calculate* (F5), or let the app do it itself if *Calculate automatically* is on.

If the task has a predecessor, the app records the new start as the constraint *Start no earlier than (SNET)*, and says so after you let go. Why that is, and what happens with another constraint, is in [Setting a constraint or deadline](docs://howto-constraint-deadline-zetten). If you drag back to the original start, the original constraint comes back too.

If you drag mostly up or down instead of sideways, you move the task to another row and the dates stay. The direction you choose in the first few pixels applies to the whole drag, so one gesture never changes dates and structure at the same time. See [Adjusting the structure](docs://howto-structuur-aanpassen).

You move a milestone (the diamond) the same way: press on the diamond and drag sideways. It stays a milestone without duration. A milestone has no edges, so you cannot change its duration. Where the diamond lands depends on the zoom and on the side of the milestone:

- If you see days, the diamond moves per working day. If it was at the end of a working day, it lands at the end again, also on a shorter day. If it was at the start, it lands at the start. If you let go on a day off, it moves on to the first working day in the direction you dragged.
- If you see hours, the diamond moves per hour or per quarter of an hour, to the time under the mouse. If that time is outside working time, a milestone on the finish side goes back to the end of the working time before it. A milestone on the start side goes on to the start of the next working time.

A finish milestone is on the finish side. In the scheduling profile *Open Planner Studio*, a milestone without predecessor and without successor is also on the finish side. Any other milestone with a predecessor is on the start side: the app records the new date as *SNET*, and that holds it there. So the diamond stays where you let go after *Calculate* (F5). You cannot drag a summary task: its dates follow from the tasks below it.

### Adjusting the duration

1. Move the mouse to the right edge of the bar. The cursor becomes an arrow pointing left and right.
2. Drag the edge. While you drag, a small pill in the accent color of the theme (orange by default) shows the duration the task would get now, for example *4d*. It follows live, so you see the new duration before you let go. At the right edge the pill is inside the bar, at the left edge just to the left of it. The pill shows the duration the way the duration column shows it.
3. Let go. The duration is the one the pill showed.

The left edge moves the start and leaves the finish, so the task gets shorter or longer at the front. The same SNET rule applies as when moving. When you drag the middle of the bar, the pill does not appear: the duration does not change.

The duration counts working days of the task's calendar. Weekends and days off do not count. For a task in days the step depends on the zoom. If you see days, the duration changes per working day, and the task does not get shorter than one working day. If you see hours, the duration changes per hour, or per quarter of an hour if *Show quarter-hours when zoomed in far* is on. A day task can then also last part of a day: a task of 2 days becomes for example 0.5 days, from Monday 07:00 to 11:00. The shortest duration is one step: 0.125 days (07:00–08:00) per hour, or 0.03125 days (07:00–07:15) per quarter of an hour. For a task in hours the app rounds to the step of the timeline under your mouse: at least an hour, or a quarter of an hour if you zoom in far enough and *Show quarter-hours when zoomed in far* is on.

One drag is one step in *Undo*, however long you drag. On a split bar the edges work differently; see [Splitting a task](docs://howto-taak-splitsen).

### Shifting the timeline

What a drag on the empty background does depends on your scroll mode. You choose it in *App settings*, group *Timeline*, at [Scroll and zoom](settings://scrollMode):

- **Zoom + drag** (default): if you drag on the empty background with the left mouse button, the timeline moves with the mouse, like a map. The cursor is a hand. On a bar, a drag simply starts a bar gesture.
- **Position** and **Keys**: the same drag makes a selection box. You shift the timeline with the wheel (see [App settings](docs://ref-instellingen)) or with the middle mouse button.

**The middle mouse button** (the wheel pressed) shifts the timeline in every mode, and also if you start on a bar. It does not work while another gesture is in progress, such as dragging a bar.

### Selecting tasks with a box

A box selects all tasks in the rows it touches. Only the height of the box counts, not the time axis.

1. Start on empty background. With *Zoom + drag* you hold Ctrl (⌘ on a Mac) while you do so; with *Position* and *Keys* that is not needed.
2. Drag over the rows you want to select. The selection gets a frame.
3. Let go. With Esc while dragging you cancel the box and the selection stays as it was.

More about selecting is in [Selecting, deleting and undoing tasks](docs://howto-taken-selecteren-verwijderen). On empty space in the task list itself, dragging does nothing.

### Zooming in and out

1. Use *Zoom +* and *Zoom -* (*Start › Zoom*), or the + and - keys. The wheel zooms too; when depends on your scroll mode (see [App settings](docs://ref-instellingen)).
2. If you want the whole project in view, choose *View › Time Scale › Fit to project* or press Ctrl+0. *Reset* (on the *View* tab) or the 0 key sets the zoom back to the default.
3. At the bottom right of the status bar is the zoom in pixels per day, for example *Zoom: 15px/day*. Next to it are three buttons: *Zoom out* (−), *Zoom in* (+) and *Fit to project*. They do the same as the buttons on the ribbon and are there on every ribbon tab. In the views without a Gantt (*Table*, *IFC* and *Report*, and with the resource panel full screen) they are off.

The further you zoom out, the fewer grid lines there are. At 8 pixels per day or more there is a line for every day, with a thicker line at the week boundary. Between 2 and 8 pixels per day only the week boundary remains. Below 2 pixels per day, at year level, only the month boundaries are left. Otherwise the canvas would become an even stripe pattern in which the bars disappear. The grey weekends and days off, and the week bands that are tinted alternately, stay at every level; they carry the week structure when the lines drop out. In the timeline header the week numbers and day numbers only appear when there is room for them, and from 40 pixels per day the weekday is shown before the day number as well.

The task name is shown in the bar if it fits completely. If it does not fit, for example when you zoom out, the full name is shown to the right of the bar. For a summary task the name is always shown to the right of the bar, even if it would fit.

### Looking at the details of a task

Hold the mouse still on a bar. A small card appears with the name of the task, *WBS*, *Duration*, *Start*, *Finish*, *Status*, *Critical* and *Total float*. During dragging, panning, a selection box or a right-click menu the card is gone.

## Pitfalls and what the app does then

**The start does not move.** If the task has a predecessor and a constraint other than SNET, for example *As late as possible (ALAP)*, the app does not apply the dragged start. After you let go, the app says which constraint holds the start back. Change that constraint to move the start. The right edge does work, because it only changes the duration.

**The gesture does something else.** In relation mode and in split mode, bar gestures do something different; Esc stops those modes. If you hold Shift while dragging from a bar, you create a relation instead of moving a bar. See [Adding relations](docs://howto-relaties-leggen).

**In Position or Keys mode the left mouse button does not pan.** You then see a normal cursor instead of a hand. Use the wheel or the middle mouse button, or set the mode to *Zoom + drag*.

**A click in a pause of a split bar** selects the task and starts no drag or box.

## See also

- [Right-click menus](docs://ref-contextmenus): the menus on a bar, a row and a group header.
- [Keyboard shortcuts](docs://ref-sneltoetsen): the keys for zooming and for cancelling a gesture.
- [App settings](docs://ref-instellingen): the scroll mode and the time axis.
- [Setting a constraint or deadline](docs://howto-constraint-deadline-zetten): why a moved start becomes a constraint.

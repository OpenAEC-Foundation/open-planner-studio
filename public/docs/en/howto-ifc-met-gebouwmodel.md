# Working with an IFC file that has a building model

Goal: open an IFC file with a building model or with data from another program, add your schedule to it, and save the file without losing the model.

## When you need this

The BIM coordinator delivers an IFC file with the building model. You add the schedule to it and send the same file back, model intact. For this, turn on the experimental setting *Open IFC with a building model* (see [App settings](docs://ref-instellingen)).

## Steps

1. In *App settings*, turn on *Open IFC with a building model*.
2. Open the IFC file: *File › Open*, by dragging the file into the window, or via *Recent*. If the app opens the file preserving a building model or data from another program and it is larger than 150 MiB (157,286,400 bytes), it opens with a warning without a timer: saving can fail because memory runs out, and recent changes can then be lost. Above 300 MiB (314,572,800 bytes) such a file does not open, with a message. An IFC file with only a schedule gets neither the warning nor the limit. An IFC2X3 file without a building model opens as a schedule, without preserving the other program's data, with the IFC2X3 notice and without the 150 MiB warning. The 300 MiB limit can still stop it: the app checks the size before it looks at the schema, so an IFC2X3 file larger than 300 MiB with data from another program, such as a property set, does not open either.
3. Edit your schedule.
4. Save with *Save* (Ctrl+S) or *Save As*. In the desktop app, *Save* writes over the opened file itself when it is in your home folder. *Save As* writes to a new name, or replaces another existing file in your home folder in the same way when you choose and confirm it in your computer's dialog, even when that file itself contains a building model or data from another program. A schedule without a building model may do this too. The app never replaces a file it cannot read, a file with a second name (a link), or a file that is open in another tab. Just before replacing, the app compares the file with the version it read after your choice: if the file changed in the meantime, saving stops and the file stays as it is. If the version the app moved aside turns out to be different after all, the app keeps it as a separate copy next to the file, with a message.
5. Export only the schedule: choose *File › Export*, first tick the option for the route you want, then click the *IFC* card. With *Without building model*, the app first asks *Export without building model?* and explains that the new file contains only the schedule; choose *Export*. When your project is linked to a resource library, you can also tick *Save library file alongside*; the app then asks the same question (with the note that the resource library goes into a second file). In the desktop app you then choose twice where to save: first the project file with only the schedule, then the resource library in a second dialog. That second dialog suggests *projectname-library.ifc*, with the project's name, even if you named the project file differently. In the browser the app decides per file, first the project file, then the library: it shows a save dialog when the browser offers one, and starts a download when the browser has no save dialog or refuses it. You can therefore get one dialog and one download. Either way, choose two different names that do not exist yet. If you tick only *Save library file alongside*, that alone selects the two-file route.

The exported file does contain your schedule: tasks, relations, calendars, resources, assignments, your baselines and the calculation profile, and the `IfcProject` keeps its GlobalId. It does not contain: the building model (building, storeys, walls, geometry, terrain), the links between tasks and building elements, a second work schedule and baselines from the other program with their tasks, the property-set values of the other program, and the provenance (owner history) of that program. The open file itself remains unchanged, as long as you choose a different destination. So, in the desktop app and in the browser alike, choose a file name that does not exist yet before you export the schedule alone or with the library. If your browser asks where to save a download and you pick the original IFC file there, the app cannot stop the browser from replacing it.

*AutoSave* also works for such a file, on its own rhythm: after 30 seconds of rest, and normally at most 5 minutes after your first change. Five minutes is the normal schedule, not a limit: if a save takes long, the next round may come later (see [Turning on AutoSave](docs://howto-automatisch-opslaan)).

## Pitfalls and what the app does then

**Another program changes the file in the meantime.** Saving then stops, or the app keeps that version as a separate copy next to the file; only a change at exactly the same moment as the save can still be lost.

**Opening the same file while it is already open.** The app goes to that tab; that tab keeps its content. If the file changed outside that tab in the meantime, a strip above the tab says so. If the app does not know which version the tab has, the file opens in a new tab.

**Exporting to IFC over an existing file.** In the desktop app, the full IFC export of a file with a building model or data from another program (the *IFC* card, no options ticked) replaces an existing file you choose and confirm in the dialog in the same way as *Save As*, with the same safeguards: a file the app cannot read, a file with a second name (a link) and a file open in another tab are never replaced, and if the file changed since the app read it, the export stops. Except the schedule's own file: use *Save* for that. A schedule without a building model does not export over a file with a building model. In all other cases choose a file name that does not exist yet: for the schedule-only export (*Without building model*), for the route with *Save library file alongside*, and for the IFC export of an ordinary schedule without a building model. Those routes lack the protection against a file with a second name: if two names point to the same file, exporting to one name also changes the other. After the export, the message *Only the schedule was exported; the building model is not in this format.* appears with the other formats.

**Saving a repaired schedule.** If the file had two tasks with the same GlobalId or a task under two parents when it was opened, the app repairs that only in the schedule you see. If the original file does not prove where your change lands in the model, the app does not write the IFC file and offers *Save planning separately*: after the question *Export without building model?* the complete schedule goes to a file of its own and the IFC file with the building model stays unchanged.

**Working while the app still checks the file.** The app shows the schedule as soon as it has read it and finishes checking the file in the background. You can start working right away: edits, *Undo* and F5 from that time stay, also in a copy of the tab, and *Save* to the file remains possible. If the check reads part of the file differently than at first and your change touches exactly that part, your change stays, but saving to this file is not possible; a message says so. Use *Save As* to keep only the schedule in a new file.

**An MCP client is connected.** If you switch the setting while an MCP client is connected, have it refresh its tool list or reconnect; otherwise it may still use the old description of the export.

**Links from another program.** If another program linked a task to building elements, the *Properties* panel shows how many (see [Task dialog and properties panel](docs://ref-taak-eigenschappen)).

## See also

- [App settings](docs://ref-instellingen): the explanation of *Open IFC with a building model*.
- [Opening and saving a file](docs://howto-bestand-openen-en-opslaan): save, save as and the version check.
- [Exporting](docs://howto-exporteren): all formats and what they do and do not include.
- [Import and export formats](docs://ref-import-exportformaten): per format what is included.
- [Choosing the IFC schema](docs://howto-ifc-schema-kiezen): which schema a file with a building model gets.

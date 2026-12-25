# Turning on AutoSave

Goal: have the app update your project file while you work, so you do not have to keep pressing Ctrl+S.

## When you need this

You work a long session on one schedule, or you keep forgetting to save, and you want the file on disk or in a shared folder to keep up. AutoSave does not replace crash recovery: that is always on and works separately from this. What the difference is, you read in [Files and formats](docs://uitleg-bestanden).

## Steps

1. Save a new project once with *Home › File › Save As*. If the switch is already on, AutoSave starts once you have a writable file.
2. If *AutoSave* is off, click the switch at the top left of the title bar.
3. Keep working. As soon as your project has changes, the app writes it to your file, without a window and at most once every ten seconds. The *Unsaved* marker then disappears by itself.
4. If you want to stop, click the switch once more. The tooltip then says: *AutoSave is off. Crash recovery remains active.*

Chrome and Edge need permission to write. If necessary, save once with Ctrl+S and grant permission. Browsers that can only download files, such as Firefox, cannot update your file automatically.

## Turn on AutoSave by default

Go to [Workspace](settings://autoSaveByDefault) and select *Turn on AutoSave by default*. This applies to projects you create or open from then on. Save files on the site yourself with Ctrl+S.

If the app repairs an IFC file while opening it, AutoSave waits for your first edit. You can also save the repairs immediately with Ctrl+S. Opening the same local file again takes you back to its existing tab. If someone changed the file elsewhere, a message appears. Use *Save As* to keep your work under a new name before opening the other version.

The third time you turn on AutoSave yourself, the app offers this option once. Choose *Turn on by default* or *No thanks*. Either way, AutoSave stays on for the current project.

## Pitfalls and what the app does then

**The switch applies to one project.** Each tab keeps its own setting. AutoSave is off after crash recovery.

**AutoSave only writes to the file the project already has.** If you choose *Save As*, it writes to the new file from then on. The app only writes if there are changes.

**The writing can fail.** If the file has disappeared or is locked, for example, the message *Auto-save failed* appears with the reason. If the browser does not (or no longer) have permission to write, the app skips that round silently: it does not ask for it.

**If someone else changed the file in the meantime, AutoSave stops.** This check applies to local IFC files. For an IFCX file AutoSave puts your changes into the new version, like *Save*; it stops only if the other program changed the same data or a different file now stands in its place. The app needs to know which version it last read or saved. It may lose that information after crash recovery or a failed write on the desktop. Before every round the app then checks whether the file is still that version. If it changed, the message *Auto-save has stopped: the file was changed, moved or deleted in the meantime. Your changes are still in the app. Choose Save As to keep them in a new file.* appears once. It starts again as soon as you save yourself (with *Save* or *Save As*), write an export over the same file or choose another file.

**The file also gets changes you would rather not keep.** AutoSave writes the state of your project as it is at that moment. If you undo something with Ctrl+Z, the file gets that undone state too: within ten seconds, or for a file with a building model after the rest described below. If you want to keep an older version, first make a copy with *Save As*.

**A crash still costs the last seconds.** The app writes at most once every ten seconds (a file with a building model less often, see below), so what you did in between is not in your file yet. Crash recovery writes at most once every ten seconds, also with a building model.

**A file with a building model has its own rhythm.** Such a file is large, so the app only writes it after you made no change for 30 seconds, and if you keep working without a pause, at most 5 minutes after your first change. Typing in a table cell also counts as working, even before you press Enter. If saving takes long, the app waits longer afterwards, so that saving takes at most a tenth of the time. If you press Ctrl+S, choose *Save As*, export, or close a tab or the app in the meantime, that goes first: auto-save then stops without writing anything and tries again after the next 30 seconds of rest. If the app was already replacing the file, it finishes that first and your action follows right after. Auto-save of your other open files waits in the meantime and follows right after that save; with a large model that can take up to about 20 seconds. If saving would make an anchor of a dependent project too tight, auto-save skips the file; Ctrl+S then asks you. If another program changed the file in the meantime, or the app cannot replace it safely in that location, one message says that auto-save has stopped; it starts again when you save yourself or choose another file. In the desktop app, auto-save does not work in some places for a file with a building model, for example on a network drive or elsewhere outside your home folder. The app then tells you so. Save there yourself each time with Ctrl+S; auto-save only starts again when you choose another file.

**AutoSave is off after recovery in the browser.** Check the recovered project and save it yourself to the file you want to use. See [Recovering after a crash](docs://howto-herstellen-na-een-crash).

**A project from another format has no file.** A CSV, XML, `.mpp` or `.xer` file only gets an IFC file when you save.

## See also

- [Files and formats](docs://uitleg-bestanden): the difference between saving, AutoSave and crash recovery.
- [Opening and saving a file](docs://howto-bestand-openen-en-opslaan): save, save as and the *Unsaved* marker.
- [Recovering after a crash](docs://howto-herstellen-na-een-crash): what the app offers if it did not close cleanly.

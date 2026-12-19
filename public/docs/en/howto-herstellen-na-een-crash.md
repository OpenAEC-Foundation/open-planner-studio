# Recovering after a crash

Goal: get your work back after the app or your browser stopped unexpectedly and you had not saved.

## When you need this

The laptop died, the app froze or the browser tab crashed, and you had not yet saved the last changes. When crash recovery is available, the app keeps recovery copies of all your open projects in the background after an edit, at most once every ten seconds. That copy is separate from your project file. What the difference is with saving and AutoSave, you read in [Files and formats](docs://uitleg-bestanden).

## Steps

1. Start the app again. In the browser you reload the same tab: the recovery copy belongs to that one tab.
2. If the app found copies, the window *Restore unsaved work* appears: *Open Planner Studio did not close normally. The following documents had unsaved changes that can be restored:* For each project it shows the name, the path of the file if the project has a file (in the browser only the file name), the number of tasks and the time of the copy, for example *21 tasks* and *Saved: Sep 29, 2026 9:41 AM*. The time follows your *Time format* setting. The window can also show projects that you had not changed.
3. Choose *Restore*. The app opens all projects in the list, each in a tab, with the state of the last copy. Enter does the same.
4. Check your projects and save them straight away with Ctrl+S.

If you do not want to restore, you have two options. *Don't restore* deletes the copies, and you cannot undo that. If you close the window with Escape, with the cross or by clicking next to it, the copies stay and the app asks again at the next start.

The question mark at the top right of the window opens this article without making a choice. While you read in Help, the window waits. When you go back, it is there again and you can still restore.

## Pitfalls and what the app does then

**You get the state of the last copy.** What you did in the last seconds before the crash may be missing. A project that had changes is marked *Unsaved* again. The *Undo* history is empty: you cannot undo steps from before the crash. Zoom, scroll position and selection are rebuilt.

**Where does the recovered schedule go?** On the desktop, *Save* updates the original file. In the browser, a recovered IFCX schedule can also update its file if you opened it with file access. This works even if the file has disappeared from *Recent*. Your browser may ask for permission again. With no linked file, saving an IFCX schedule downloads a copy. For a regular IFC schedule, the browser asks where to save it after recovery.

If the app crashed just after a save, it checks that the saved version is still on disk. On the desktop and for a linked IFCX file in the browser, a message then tells you to open the saved file. If the app cannot verify the save, the recovery copy stays available.

**A recovered copy of a project with a building model asks where it should go.** If you duplicated a project with a building model and then saved the original while the copy was open, the app keeps the copy's building model separately. When the copy comes back after a crash with that kept model, on the desktop it is not linked to a file: *Save* asks where the file should go. That way the copy does not overwrite the updated original.

**A project in the view *Dates as recorded* stays in that view.** See [Dates as recorded](docs://uitleg-datums-zoals-opgeslagen).

**On the desktop the window does not appear after every start.** The recovery copies are in the app's data folder, as IFC files with a name that starts with *recovery*. If you close the app in the normal way, it clears its own copies. So the window appears after an unexpected end, after a restart for an app update, or if you postponed the recovery at a previous start.

**In the browser the copy is kept per tab.** The copy is in the browser's storage. A new tab or window does not offer the copies of another tab. Copies of tabs that no longer exist are cleared after seven days, as soon as the app writes copies again.

**In the browser the window also appears after an ordinary reload.** That happens even if you had saved everything. If you saved just before reloading and changed nothing after that, you can safely choose *Don't restore*: your file is up to date.

**The window does not appear.** Then the app found no copy. That happens if you had not changed anything yet, if you use a new tab in the browser, if you threw the recovery away earlier with *Don't restore*, or if the crash came before the app kept the first copy: that can take up to about ten seconds after your first change.

**The recovery data has an unknown version or an invalid structure.** This app version cannot safely read or update that recovery set and shows a warning. The copies are kept, including when you edit or close the app. Open the same app version that created the copies or a newer version and try again. Save new work yourself: no new copies are committed for the blocked recovery set. In the browser, unknown copies from other tabs are also kept after seven days; shared archive blobs are then kept as well. Other supported tabs can still update their own copies.

**Recovery storage is temporarily blocked.** Another tab or open connection prevents the browser storage upgrade. The app shows a persistent warning for this; it does not mean the existing copies are damaged. They are kept, but this page cannot read or update them and will not create new recovery copies. Save your work yourself first, close other tabs running this app and reload this page to try recovery again. Closing the other tab alone does not resume crash recovery on this page.

**Crash recovery is paused.** The browser could not establish a recovery session for this tab. The app keeps existing copies and makes no new ones here. Save your work manually. Use *Save As* to create a new file for an IFC with a building model. Then reload the same tab if the browser can establish the session again. Open the app over HTTPS if recovery is paused on a regular HTTP address outside localhost.

**Recovery could not be deferred.** The app keeps the existing copies and pauses new recovery rounds. Save new work manually and reload the same tab to see the copies again. You can then restore them or defer the choice.

**A copy is damaged or temporarily unreadable.** The app reports *Recovered file could not be read*, with the reason, and offers the other projects. If you choose *Restore*, unreadable copies are kept. On desktop, an old copy that was successfully restored is only removed after a new recovery copy has been safely committed. If no copy is readable, the window only offers *Keep copies* and *Delete copies*. Keeping, pressing Enter or Escape, or closing the window preserves the copies for a later recovery attempt. Deleting removes them permanently; the window warns that this cannot be undone.

**Restoring fails.** The app reports *Restore failed* with the reason. The copies stay and the question comes back at the next start.

**Some of the projects cannot be loaded.** The app reports: *2 recovery files could not be loaded and were skipped.* For one file it says *1 recovery file could not be loaded and was skipped.* The other projects are restored. Skipped copies are kept. On desktop, old copies of successfully restored projects may be removed once new recovery copies have been safely committed; skipped copies remain. The browser keeps the old recovery set. If the window appears again, choose *Don't restore* only when you are sure you no longer need the remaining copies.

## See also

- [Files and formats](docs://uitleg-bestanden): saving, AutoSave and crash recovery side by side.
- [Turning on AutoSave](docs://howto-automatisch-opslaan): letting the app update your file itself.
- [Opening and saving a file](docs://howto-bestand-openen-en-opslaan): saving after recovering.
- [Dates as recorded](docs://uitleg-datums-zoals-opgeslagen): what happens to a project in that view.

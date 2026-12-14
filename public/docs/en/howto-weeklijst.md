# Updating the schedule from a weekly list

Compare your client's list with the open schedule and apply the changes you want.

## When you need this

Each week you receive a list of project numbers, dates, phases and action owners. The bridge is on a different row this week and starts two weeks later. The app finds the bridge by project number. You can also start with an empty project.

## Steps

1. Choose *File › Import › Update schedule from a weekly list* and then *Choose file…*. Use a CSV with commas or semicolons or the first worksheet of an Excel file (.xlsx). Put unique column headings in the first row.
2. Under *Key in the list*, choose a column such as *Project number*. Under *Match to*, choose the custom text field with the same numbers or the WBS code. In an empty project, choose a new text field. Store numbers such as `0012` as text in Excel.
3. Map the task name, start and finish columns. For *Phase* or *Action owner*, choose an existing or new text field. Leave other columns set to *Skip*. After you apply the list, the app remembers the mapping on this device for each project if local storage is available.
4. Choose *Compare*. A move from 2 to 16 March appears as *+2 wk*. Clear the checkbox for each group or row you want to leave unchanged. You can take the new phase and keep the dates of the same task. Tasks missing from the list stay in the schedule.
5. Choose *Save full backup*. In the browser, check that you received the file and tick the box to confirm. You need a backup to apply any changes.
6. Choose *Apply*. New tasks and tasks whose dates you accept are scheduled manually. The app recalculates the schedule. Links remain in place but do not drive manual dates. Press Ctrl+Z to undo the whole update in one step.

## Pitfalls and what the app does

- A blank or duplicate key in the list or schedule cannot be matched. Choose a field with unique values. Adding tasks with WBS as the key turns off automatic numbering to preserve their codes.
- The app treats `Memo` and `memo` as separate fields. If the heading is `MEMO` and you have both fields, choose the correct field yourself.
- Use dates such as `2026-04-03`. For `03/04/2026`, the app skips the row until you choose day or month first under *Map columns › Date order*.
- Blank cells never clear values. New tasks need a name and both dates. Dates stay unchanged on started or completed tasks, summary tasks, milestones, hammocks and split tasks.
- If the schedule has changed since the comparison, compare again. Choose *Cancel* to close the window without applying the list.

## See also

- [Codes and custom fields](docs://howto-codes-en-velden) to show your new columns in the task list.
- [Importing progress from a spreadsheet](docs://howto-voortgang-importeren) for completion and actual dates.

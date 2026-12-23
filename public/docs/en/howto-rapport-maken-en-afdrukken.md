# Making and printing a report

Goal: choose a report of your schedule, check it in the preview and save it as a PDF, so you can hand it out or print it yourself.

## When you need this

Friday is the site meeting. The client wants the schedule on paper, the site manager wants to know what starts in the coming weeks, and the foreman wants a sheet with only his own tasks. You make overviews like these on the *Report* tab. The app calculates them from your schedule and shows them as a preview first. Then you export them to a PDF.

The app does not send a report to a printer itself. The end point is always a PDF. You print that with your PDF reader, or email it.

## Steps

### 1. Open the Report tab

Choose *Report* in the ribbon, or press Ctrl+P. Ctrl+P takes you to this tab. If you are typing in a field, a dialog is open or presentation mode is on, Ctrl+P does not work. In the browser the print dialog of the browser then opens, and that prints the screen, not the report.

From the file menu, choose *File › Print › Open print preview*. The file menu closes and the Report tab opens. Then choose your report and settings.

For the Gantt chart, on the left is a sidebar with the *Report type* list and five steps. On the right is the paper. For that, read [The Gantt chart](docs://howto-rapport-maken-en-afdrukken#the-gantt-chart) below. For the other reports, on the left is the *Report* column with the *Report type* list, a summary and the settings. On the right is the report.

### 2. Choose the report type

The *Report type* list has eleven reports. Choose the one that fits your question.

- *Gantt chart*: the schedule as a bar chart, for the ordinary handout schedule. If you want a band per resource, for "what is crew X doing?", choose the layout *Resource diagram* in the *Tasks and grouping* step.
- *Milestone overview*: all milestones with date and status.
- *Variance*: the current schedule next to the active baseline. For "how far have we slipped?".
- *Look-ahead*: what runs or starts in the coming period. The list for the weekly meeting.
- *Critical & near-critical*: the activities with no or almost no float.
- *Progress report*: where the project stands on the status date, the day on which you measure progress.
- *Progress curve*: key figures and an S-curve of the planned and the actual progress.
- *Schedule health*: a check of the schedule itself for errors and unusual values.
- *Resource loading*: per resource per week or month, what is required against what is available.
- *Resource assignments*: per resource, the activities it is assigned to.
- *WBS summary*: the schedule rolled up per WBS level, for management.

### 3. Make sure the schedule is up to date

The app does not calculate by itself. If you changed tasks, relations or calendars since the last calculation, press **Calculate** (F5). The table reports warn you themselves, at the top of the report: *The schedule changed since the last calculation — press Calculate (F5) for current values.* Or, if it has never been calculated: *Not calculated yet — press Calculate (F5) for dates and float.*

The Report tab has no ribbon and so no Calculate button, but F5 works here just fine. *Export PDF* also calculates first by itself if the schedule is out of date, so the PDF never lags behind your schedule.

### 4. Adjust the report

You adjust the Gantt chart in the five steps of the sidebar; see [The Gantt chart](docs://howto-rapport-maken-en-afdrukken#the-gantt-chart). Look-ahead, Critical & near-critical, Progress report, Progress curve, Schedule health, Resource loading, Resource assignments and WBS summary have *Paper:*, *Orientation:* and *Font:*, plus a *Report options* block with the choices of that report. Look-ahead, Critical & near-critical, Progress report, Resource assignments and WBS summary also have *Tasks:*: *All tasks*, *As the view* (the filter of your screen) or a layout with a filter. The top of the report then says how many activities the filter shows. The Milestone overview and the Variance have no choices of their own. For the period of a report see [Choosing the reporting period](docs://howto-rapportageperiode-kiezen).

- *Paper:* and *Orientation:* determine the sheet. By default this is A3 landscape, which is handy for a construction schedule, but not every printer prints A3. If you have an A4 printer, choose A4 now: the app then lays out the pages for A4, instead of you having to shrink them later. If you print on US paper, choose Letter or Tabloid, for example.
- *Font:* chooses the font of all reports: *Inter* (default), *Liberation Sans* (like Arial), *Carlito* (like Calibri), *Liberation Serif* (like Times New Roman) or *Liberation Mono* (monospace, like Courier New). In a monospace font every character has the same width, so codes and numbers line up. The choice applies to every report, like the paper.
- *Other font…* at the bottom of that list opens a window for your own font; see [Use your own font](docs://howto-rapport-maken-en-afdrukken#use-your-own-font).

### 5. Check the report

For the Gantt chart you see the paper with page header, table, timeline and legend. The paper on the screen is the same as the PDF: the same pages, and names and dates are truncated in the same place.

### 6. Export to PDF

Click **Export PDF** at the bottom of the left column. The button exports the selected report with your current settings to PDF. The suggested file name is the project name followed by the kind of report, for the Gantt chart for example *Extension house-schedule.pdf*. The report part follows the interface language: a progress report gets `-progress.pdf` in English and `-voortgang.pdf` in Dutch. The project name stays the same; previously saved files are not renamed.

- In the desktop app, and in a browser that has a save dialog for files, you choose where the PDF goes. If you close that dialog without saving, nothing happens.
- In a browser without such a dialog, the browser puts the PDF in your downloads folder.

### 7. Print the PDF

Open the PDF in your PDF reader and print it there. If you print an A3 PDF on an A4 printer, your print dialog has to shrink the pages. So set the paper size first in step 4.

## The Gantt chart

You choose the other reports by their name in the *Report type* list at the top; they open the tab as described above. The Resource diagram is not a report of its own: it is a layout in the *Tasks and grouping* step. A Resource diagram you chose before opens as the Gantt chart with that layout.

On the left is a sidebar with five steps, in the order of the paper: *Tasks and grouping*, *Columns*, *Bars and timeline*, *Page* and *Header and footer*. At the bottom are the name of the file and the *Export PDF* button. The button to the right of the list collapses the sidebar; collapsed, it shows another icon and expands it again. One step is open. A closed step briefly shows what you chose. An orange dot at the number means that the step differs from the default. A message appears directly below the choice that causes it; an open step with a message has a warning sign next to its title. On your first visit step 1 is open; after that the step you used last opens. The number of pages is shown above the paper; if the sheets also run side by side, it says how many across and down, for example *12 pages: 6 across, 2 down*.

- **Tasks and grouping.** In the *Tasks and grouping* step you choose which rows go on paper. *All tasks* gives the whole task tree. *As in the view* takes the filter, grouping, sorting and collapsed groups of your current Gantt chart, and also the columns of the table next to the Gantt. Those columns follow the table live; the *Columns* step shows them, but you change them in the table itself. The bar colours then follow your screen as well. Your own report columns and bar colours are kept and apply again as soon as you choose *All tasks*, *Selected tasks* or a layout. Under *Layouts* are the same layouts as on the ribbon, with the same name and icon: the built-in *Resource diagram*, your own layouts and your saved filters. A layout applies to the report only; your Gantt chart does not change. The report follows the layout: if you change it later, the paper changes with it. If you delete it, the report shows all tasks again, with a message.
- **Selected tasks.** Select the tasks in the schedule, then choose *Report › Gantt chart › Tasks and grouping › Selected tasks*. Five selected tasks give you five task rows in schedule order. Tasks in the same phase share a single light grey heading, for example *Bridge › Substructure › Foundations*. Selecting a phase does not automatically include its tasks. The timeline follows the selection. Use *Custom period* to narrow it down. The app remembers the report option and always uses the current selection in the active project. Export is disabled when the selection is empty or none of the selected tasks falls in the period.
- **What a layout brings.** The filter, grouping and sorting set the rows. They follow the layout live. A part the layout does not have stays as with *All tasks*. The report takes over columns and bar options only when you click a button. The i icon next to the *Layouts* heading sums this up. If the layout has different columns or bar options from the report, a notice below the choice offers *Apply columns* and *Apply bar options*. Bar options are *Dependencies*, the baseline, the float, the status line and the bar colours. After such a click, *Undo* appears above the paper. It restores only that part; the layout stays chosen. If you then apply the other part as well, one click on *Undo* restores both. Another choice in *Tasks and grouping*, with the mouse or with the arrow keys, never changes your columns and bar options. A click on the choice that is already chosen does nothing. The time scale of a layout does not count: you choose the scale in *Page*. If the layout's filter uses a field that is not in this project, for example a deleted custom field, a notice appears below the choice. The filter stays as it is. To change it, right-click the layout on the *View* tab and choose *Edit…*
- **Custom period: choosing the time span yourself.** By default the paper shows the whole duration of the project. Below the choice of rows is the checkbox *Custom period*. If you tick it, you get *From* and *To*, filled in with the first start and the last finish of the schedule; fill in your own dates. Then only the tasks that touch the period are on the paper, and the timeline runs exactly from the first to the last day. A bar that runs beyond the period is cut off at the edge; so are relation lines. A phase stays as long as one of its tasks falls in the period. Below the dates it says how many tasks fall outside the period. If you clear the checkbox, the whole schedule is on paper again. A closed step names the period, and the PDF uses it. More in [Choosing the reporting period](docs://howto-rapportageperiode-kiezen).
- **Per resource.** If the layout groups by resource, like the *Resource diagram*, each resource gets its own band, also when two resources have the same name. A task with two resources appears under both bands. Under *Per resource* you choose *Each resource on a new page*, *Include tasks without a resource*, *Group by resource type* and *Show the Units and Curve columns*; below that it shows how many resources and assignments there are. The relation lines are then off, because a task appears under more than one band. Your own choice for *Dependencies* is kept and applies again with another choice. *Critical path* stays on: if the bars are coloured by critical path, the critical path is in the legend. You always choose the colour of the bars under *Bar colours*. With *Show the Units and Curve columns* the columns *Units* and *Curve* follow the task name. They are not in the *Columns* step; a click on such a column on the paper takes you to this checkbox.
- **Bars and timeline.** In the *Bars and timeline* step you choose, among other things, the bar colours, the relation lines, the float, the baseline and a *Status line*: a status date line or a progress line.
- **Page.** In the *Page* step you choose *Paper*, the orientation, *Font*, the font size and the scale of the timeline. A larger font leaves less room for the timeline.
- **Click the paper.** Move over the sheet: the part under the mouse lights up and its name shows above the sheet, for example *Columns · Start*. When you click, the step of that part opens. A click on a column highlights that column in the *Columns* step.
- **Columns.** *Add column* opens the same window as in the table. Type part of the name or open a category, and click the column. The window closes and the column is at the bottom of the list. Drag a column by its dots, or use Alt with the up or down arrow. Under *Copy columns from* are two buttons. *Table tab* copies the columns of the Table tab, *Table next to the Gantt* those of the task table next to the Gantt. The two tables can have different columns. After such a click, *Undo* appears above the paper. The task name is required: its cross is off. With *Truncate* you set the width of the name column in millimetres on paper. If you chose *As in the view* under *Tasks and grouping*, the columns follow the table next to the Gantt and you cannot add, move or remove them here.
- **Whole page and Width.** At the top right you choose how the paper fits. *Whole page* (default) shows one whole sheet. *Width* fills the width of the window with one sheet. If the timeline runs over more pages side by side, *Whole row* puts the sheets of a row side by side. With − and + or Ctrl+scroll you zoom; the percentage is relative to the actual size of the paper. The 0 key brings back *Whole page*. *Whole page* goes to the top of the sheet that was most in view. After a change of paper or orientation, sheet 1 is at the top again.
- **Fit to width or Fixed scale.** In the *Page* step, *Fit to width* fits the whole timeline on the sheet width. *Fixed scale* gives every day a fixed width. The app shows it in millimetres per day, or per week, month or year when a day is narrower than 1 mm, with below it how much time fits on one page, for example *≈ 3 months per page*. Fixed scale starts at exactly the width per day you just had, also when it is less than a tenth of a millimetre. So the number of pages does not jump. Only if *Fit to width* printed the report smaller because the table is too wide can the number of pages change: at fixed scale the table gets its full size back.
- **Reset to default and Undo.** In the header of the open step is the *Reset to default* button (an arrow that turns back). It resets only that step. In a small window the button is in the header of the window. Then *Undo* appears above the paper; a small window stays open. It restores exactly what *Reset to default* changed. What you chose in another step after that stays.
- **Status line without status date.** If you choose a status line in *Bars and timeline* while the project has no status date, *Set to today* sets the status date to today. Or you pick a date. The app then recalculates at once, like F5.
- **Collapse the sidebar.** With the button next to the list or `Ctrl+\` you collapse the sidebar to a narrow rail with the steps. A click on a step or on the paper opens that step as a small window. Drag the window by its header if it covers something; it stays next to the rail and above the *Export PDF* button. At the bottom left there is then the *Export PDF* button. The paper stays clear of that button: if a sheet reaches its corner, the paper stops above it.
- **Export.** *Export PDF* is at the bottom of the sidebar. The paper on the screen is the same as the PDF: the same pages, and names and dates are truncated in the same place.
- **Schedule not recalculated.** If you change something in the schedule without F5 (and *Calculate automatically* is off), the paper still shows the last calculation. Above the paper it then says *The schedule has not been recalculated. The PDF recalculates it first.* So the PDF has the new dates and the paper does not yet. Click *Recalculate now* (it does the same as F5); after that the paper is the same as the PDF again.

## Use your own font

1. In *Font:*, choose *Other font…* at the bottom of the list.
2. Choose a font from this computer's list, or click *Choose file…* and choose a font file (.ttf or .ttc). If you choose the regular and the bold file together, the report uses both.
3. The font is now in the list as *Name (own font)*, and the report uses it.

The app keeps a copy on this device and puts the font in the PDF. Anyone who opens the PDF sees the same, even without that font. There is one own font at a time; a new choice replaces the previous one.

**Where the computer's list works.** Always in the desktop app. In the browser only in Chrome and Edge, after you give the browser permission. In other browsers, choose a font file.

**Not every font works.** A font that may not go into a PDF, a variable font and a font with PostScript outlines (many .otf files) are in the list with the reason, and cannot be chosen.

**Without a bold style.** If the font has no bold style, bold text uses the regular style. The app tells you once.

**The font is gone.** If the copy on this device has gone, for example because the browser storage was cleared, the report uses Inter again. The app tells you once.

## Arrange the header, footer and legend

Click the header, footer or legend on the Gantt chart printout. The *Header and footer* step opens at the part you clicked.

Click a box on the page or select left, centre or right in the sidebar. Each of the three boxes in the header and footer offers the same choices.

- Under *Content*, select *Project name*, *Status date* or *Logo*, for example. Click *Choose logo* in an empty logo box to add your company logo to the project.
- Choose *Text* for up to two lines and 58 characters. Try *For construction* with *Revision B* on the second line. Check that the text fits on the page.
- Choose *Image* to add a separate image, such as a client stamp. Pick its size below the image. Your company logo can stay in another box.

Drag one box onto another on the page to swap their contents. You can also use *Move to*. Drag a divider on the page or enter a percentage under *Width*. Use *Alignment* to position the content on the left, in the centre or on the right within the box.

Choose *Legend*. *Automatic* follows the colours and symbols of the report. With *Custom* you can keep the weekend shading and leave out its explanation. Choose *Bar colours* to explain the colours by resource when you colour the bars by resource.

The PDF includes your text and images. The app keeps them and their layout in the project tab until you close the project. Clearing or resetting the boxes in that tab leaves the layout in other projects unchanged. The project file stores your company logo. It excludes custom text and separate images.

Open *House style* and use *Edit house style* to change this project’s details. Use *Copy house style…* to preview and copy a style from another project. See [Setting up a house style](docs://howto-huisstijl-instellen).

## Pitfalls and what the app does

**Ctrl+P opens Report.** Ctrl+P takes you to the Report tab; it does not start an export. You export with *Export PDF*. There is no separate print command in the app: the way to paper goes through the PDF. If Ctrl+P does not work (see step 1), the print dialog of the browser opens in the browser, and that prints the screen, not the report.

**Bar colours: for the report only.** The report has its own *Bar colours*, in the *Bars and timeline* step. By default the bars are coloured by critical path, also when your screen has another choice. Your Gantt on screen does not change. If you chose *As in the view* under *Tasks and grouping*, the bar colours follow your screen.

**The Variance without a baseline.** A baseline is a saved snapshot of your schedule that you measure against later; how to save one is in [Saving and managing a baseline](docs://howto-baseline-opslaan-en-beheren). If you have no active baseline, instead of a comparison it says *No active baseline — save a baseline or set one active.*

**Status line without a status date.** If you choose a *Status line* while the project has no status date, the report warns with *Set a status date first* and draws no line. Set the status date with *Set to today* or pick a date, or set it at *Planning › Baselines & progress › Status date*.

**The schedule contains a loop.** If the schedule contains a loop, the export makes no file and the app shows the error.

**Paper currently applies to all reports.** There is one choice for *Paper:* and *Orientation:*, shared by all reports. The Milestone overview and the Variance have no paper choice of their own: they use what you set in another report, A3 landscape by default. So choose the paper first in a report that offers it, for example the Gantt chart, and then go back.

**The settings apply to all projects.** Paper, font, font size, period and the other choices are remembered by the app on this device, for all your projects. They do not belong to the project file.

## See also

- [Choosing the reporting period](docs://howto-rapportageperiode-kiezen): a look-ahead or progress report over a certain stretch of time.
- [Creating and using a layout](docs://howto-layouts-gebruiken): first filter or group, then print with *As in the view* or a layout.
- [Saving and managing a baseline](docs://howto-baseline-opslaan-en-beheren): the snapshot the Variance compares with.
- [Resolving overallocation](docs://howto-overbezetting-oplossen): what to do when Resource loading shows overloaded weeks.
- [Calculation options and conventions](docs://ref-rekenopties-en-conventies): why an activity is critical or near-critical.
- [Report types](docs://ref-rapporttypes): all report types and their options.

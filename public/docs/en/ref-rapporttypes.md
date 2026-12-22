# Report types

Every report on the *Report* tab, with the options that belong to it: what they do, the starting value, what changes in the report and where you find them. How to make a report and save it as a PDF is in [Making and printing a report](docs://howto-rapport-maken-en-afdrukken).

## How the report window works

Open the *Report* tab (or press Ctrl+P). For the Gantt chart, on the left is a sidebar with the drop-down *Report type*, five steps and at the bottom the button *Export PDF*; on the right is the paper. For the other reports, on the left is the *Report* column with the drop-down *Report type*, the block *Summary* with counts, the block *Report options* and at the bottom the button *Export PDF*; on the right is the report. What you see on the screen goes into the PDF.

**Report type** — which report you see. Choose from eleven reports. Default: *Gantt chart*. Where: *Report*, at the top of the sidebar or the *Report* column.

**Export PDF** — makes the PDF. Effect: the result is only a PDF; the app does not send anything to a printer. If the schedule is out of date, the app calculates first. If the calculation gives an error, for example because of a loop in the relations, the button makes no file and shows the error. Where: *Report*, at the bottom of the sidebar or the *Report* column.

**Remembered.** The app keeps all report options on this device, for all your projects. They do not belong to the project file. Company, logo and contact details do belong to the project: you change them in *Project settings*.

**Current schedule.** The reports use the last calculation. If the schedule has changed since then, the table reports show at the top *The schedule changed since the last calculation — press Calculate (F5) for current values.* If nothing has ever been calculated it says *Not calculated yet — press Calculate (F5) for dates and float.* If the project is in the view *Dates as recorded*, the reports show the dates from the source file and a strip says so.

**Abbreviations.** *wd* is work days. *TF* is total float, *FF* free float.

**Duration and remaining.** The columns *Rem.* and *Duration* show the duration in the measure of the task, like the table. In the OPS profile a day-measure task shows in d (*2.5d*) and an hour-measure task in h (*40h*). Under the P6 and MSP profiles *Duration* and *Rem.* follow the setting *Duration display*, as does the lag in the *Schedule health* report. A summary task in the WBS summary shows work days.

## Paper and orientation

**Paper:** — the paper size of the PDF. Choose from four groups, each size with its dimensions: ISO A (A4, A3, A2, A1), ISO B (B4 250 × 353 mm, B3 353 × 500 mm), US (ANSI) (Letter 8.5 × 11 in, Legal 8.5 × 14 in, Tabloid (ANSI B) 11 × 17 in, ANSI C 17 × 22 in, ANSI D 22 × 34 in, ANSI E 34 × 44 in) and US architectural (ARCH) (Arch A 9 × 12 in, Arch B 12 × 18 in, Arch C 18 × 24 in, Arch D 24 × 36 in, Arch E1 30 × 42 in, Arch E 36 × 48 in). Default: A3. A size this version does not know (for example from a newer version) becomes A3. Effect: the pages are laid out for that size. There is one choice for all reports: what you choose for one report also holds for the others. On portrait A4 a wide table gets small, because the table is scaled to the page width. Where: the *Page* step (Gantt chart) or *Report options* (the table reports).

**Orientation:** — landscape or portrait. Choose from *Landscape* and *Portrait*. Default: *Landscape*. Effect: like *Paper:*. Where: the same place as *Paper:*.

**Font:** — the font of all text in the report. Choose from *Inter (default)*, *Liberation Sans (like Arial)*, *Carlito (like Calibri)*, *Liberation Serif (like Times New Roman)* and *Liberation Mono (monospace)*, plus your own font and *Other font…*. Default: Inter. Effect: screen and PDF use this font, and the PDF contains it, so it prints the same on every computer. The fonts next to Inter have the same character widths as the font in brackets; Liberation Mono those of Courier New. You choose your own font with *Other font…*: from this computer or from a file; the app keeps a copy on this device. A character the chosen font lacks comes from Inter. As with *Paper:*, there is one choice for all reports; the app keeps it on this device and not in the project file. Where: the same place as *Paper:*.

## Gantt chart

The schedule as a bar chart, with a table on the left and a timeline on the right, over more pages if needed. On the right is the paper with page header, table, timeline and legend; the paper is the same as the PDF. The options are in five steps in the sidebar. How you work with them is in [The Gantt chart](docs://howto-rapport-maken-en-afdrukken#the-gantt-chart). Below are the options per step.

### Tasks and grouping

**Which tasks** — which rows go on paper. Choose from *All tasks*, *As in the view* and a layout. Default: *All tasks*. Effect: *All tasks* gives the whole task tree. *As in the view* takes the filter, grouping, sorting, collapsed groups, columns and bar colours of your Gantt chart. A layout sets the rows with its filter, grouping and sorting; your Gantt chart does not change.

**Custom period** — the time span on paper, for every choice at *Which tasks*. Default: off, so the whole duration of the project. Effect: on gives *From* and *To*, starting at the first start and the last finish of the schedule. Then only the tasks that touch the period are on paper, and the time axis runs exactly over the period; a bar or relation line that runs beyond it is cut off at the edge. A phase stays as long as one of its tasks falls in it. Below it says how many tasks fall outside the period. If nothing is in the period, it says *No tasks in the custom period — choose other dates or turn off Custom period.* See [Choosing the reporting period](docs://howto-rapportageperiode-kiezen).

**Per resource** — only with a layout that groups by resource, like the built-in *Resource diagram*. Each resource gets its own band, with its tasks below it by start. The block counts *Resources:*, *Assignments:* and *Without resource:* (with a period also *Outside the period:*). The relation lines are then off, because a task can appear under more than one band, and *Critical path* stays on. With these four switches:

- **Each resource on a new page** — Default: off. Effect: each resource starts on a new page, so you can hand out one sheet per crew or employee.
- **Include tasks without a resource** — Default: off. Effect: the tasks without a resource come as the last band, to see what nobody has yet.
- **Group by resource type** — Default: off. Effect: first a band per resource type (labour, crew, subcontractor, equipment, material), within it per resource.
- **Show the Units and Curve columns** — Default: on. Effect: the *Units* and *Curve* columns after the task name. If there is too little room for the timeline, the report leaves the columns out and says *The Units and Curve columns were left out: …*. For a cost resource, *Units* shows the fixed amount, preceded by *Amount*.

### Columns

**Columns** — the columns of the table, from the same list as the table of the app. Default: WBS, Task name, Duration, Start, End and Completion. The task name is required. With *Copy columns from* you take the columns of the Table tab or of the table next to the Gantt.

**Task name** — *Truncate* or *Full*. Default: *Truncate*. Effect: *Truncate* cuts names off at the *Width of the name column*; *Full* lets the column grow with the longest name.

### Bars and timeline

**Task names next to the bars** — Default: on. Effect: the name of the task next to the bar.

**Dates next to the bars** — Default: off. Effect: one label per bar with the name and the dates (*name | start to finish*), with the same date text as the Start and Finish columns; a milestone gets one date, only beside its full name. Nothing goes to the left of the bar. If the whole label fits inside the bar, it goes there: the name on the left, the dates on the right. If the bar runs outside the time window, the part on the paper counts; if it runs across several sheets, the label has to fit on one sheet. The name and the dates each have to sit on one colour of the bar: not across the progress boundary, a colour change or a pause in a split bar. Each takes the text colour that reads on that colour, so on the finished part the text colour of finished work. A hammock never carries its label inside the bar. Otherwise the whole label goes to the right of the bar, on the same sheet. If it does not fit there, only the name is shown, also on the same sheet, cut off with … if needed; the name is never shortened to make room for the dates. Separate from the *Dates beside bars* button on screen.

**Progress in the bar** — Default: on. Effect: the part that is done, dark in the bar. A completed task gets no float band.

**Show float** — Default: on. Effect: the float as a band behind non-critical bars.

**Show baseline overlay** — Default: off. Effect: a thin bar in the baseline colour below the task bar, only for tasks that are in the active baseline.

**Bar colours** — what the colour of a bar depends on. Choose from *Critical path*, *Per task — automatic*, *By WBS level* and *By category*, with a *Category field* list for *By category*. Default: *Critical path*. Effect: the report only; your Gantt chart does not change. With *As in the view* the bar colours follow your screen. If the chosen field does not exist in this project, it says *This field does not exist in this project. Work category is used temporarily.*

**Dependencies** — Default: on. Effect: draws the relation lines between the bars.

**Critical path** — Default: on. Effect: controls only the red relation lines between two critical tasks and the legend line. The bars themselves follow *Bar colours*.

**Status line** — Choose from *None*, *Status date line* and *Progress line*. Default: *None*. Effect: *Status date line* draws a line on the status date; *Progress line* draws the zigzag line that bulges per task towards its progress. If the project has no status date, it says *Set a status date first*, with *Set to today* and a date field.

**Weekends** — Default: on. Effect: shades weekends and holidays in the timeline, as long as the scale makes days distinguishable.

**Show only working days** — Default: off. Effect: weekends and holidays are skipped on the time axis of this report. Separate from the same setting for the Gantt on screen.

### Page

**Paper**, **Orientation** and **Font** — see *Paper and orientation* above.

**Font size** — size of text and table. Choose from 90%, 100%, 110% and 125%. Default: 100%. Effect: with a larger font, text, rows and table grow and the timeline gives up width.

**Fit** — *Fit to width* or *Fixed scale*. Default: *Fit to width*. Effect: *Fit to width* fits the whole timeline on the sheet width; with *Timeline across* (1 to 8 pages) you spread it over more sheets side by side. *Fixed scale* gives every day a fixed *Width per day*. At *Fixed scale* every sheet repeats the table. If the table is so wide that too little room for the timeline is left next to it, the table is only on the first sheets and the sheets after that continue with the timeline alone. With *Fit to width* the app prints such a report smaller. The *Columns* and *Page* steps say so.

### Header and footer

**Header** and **Footer** each have three boxes. By default the header shows project details on the left and the logo on the right. The footer shows the project name and print date on the left and contact details on the right. The centre boxes are empty. Choose *Empty* to clear a box. The logo and page number each have one position. Choosing a different box swaps the contents.

The sidebar shows the content and width of each box. Use **Width** to divide the space and **Alignment** to position the content within a box. Each box keeps at least 12% of the width. Long text is shortened to fit. The layout applies to Gantt printouts on this device. Company, author, logo and contact details come from the open project.

**Logo size** offers *Small*, *Medium* (default) and *Large*. The logo fits inside its box. With *Large*, the header or footer takes more space.

**Show header**, **Show footer fields** and **Show legend** are on by default. Choose *On each page* to repeat the header or footer. The legend follows the footer repeat setting. With repetition off, the header appears on the first row of sheets and the footer on the last. The page number appears in the bottom margin when the page has no box for it.

**Legend** follows the printout by default. *Custom* remembers which items to explain on the page. Weekends, days off and the status line only appear in the legend when they are visible. For bars coloured by category the legend lists the first eight categories and counts the rest.

## Milestone overview

All milestones of the project in a table. *Report options* shows only *Paper:*, *Orientation:* and *Font:*. The block *Summary* counts *Milestones*, *Mandatory* and *Late*. The columns are *WBS*, *Name*, *Kind* (*Automatic*, *Start* or *Finish*), *Date*, *Constraint/deadline*, *Float*, *Mandatory* and *Status*. The status is *Late* if the constraint is violated, the deadline is missed or the total float is negative; otherwise *Critical* if the milestone is critical according to the critical definition of the project; otherwise *On schedule*. Without milestones it says *No milestones in this project.*

## Variance

The current schedule next to the active baseline, for leaf tasks. *Report options* shows only *Paper:*, *Orientation:* and *Font:*. The block *Summary* counts *Tasks*, *Later* and *Earlier* and shows for example *Project end: +0.6 work days*: the working time between the baseline finish and the current finish, in work days with one decimal. The columns are *WBS*, *Name*, *Baseline start*, *Baseline finish*, *Current start*, *Current finish*, *Δ start (wd)*, *Δ finish (wd)* and *Status*. The variances count the working minutes on the project calendar and show them as work days with one decimal: 5 working hours on an 8-hour workday is +0.6, and a finish that moves from Friday 16:00 to Monday 07:00 is 0, because no work happens in between. A baseline date without a time counts as the start of that day for a start and as the end of that day for a finish. A milestone is one moment: a start milestone counts as the start of its day for both variances, a finish milestone as the end. The status follows the finish: *Later* if the finish variance is above 0, *Earlier* if it is below 0, and *On schedule* if it rounds to 0, so less than a twentieth of a work day (under 24 minutes at 8 hours per day). *New* is a task that is not in the baseline, *Dropped* a task that is in the baseline but no longer in the schedule. Without an active baseline it says *No active baseline — save a baseline or set one active.*

## Look-ahead

What runs or starts in the period: the list for the weekly meeting. Options under *Report options*.

**Reporting period:** — the window of the report. Default: *Next month*. Effect: the report contains the uncompleted activities that touch the period, even if they span the whole period, plus overdue activities from before the reference day, as long as the end of the period is not before the reference day.

**Near-critical ≤ (wd):** — the threshold for *Near-critical*. Number from 0 to 60. Default: 5. Effect: a task with more than 0 and at most that many work days of total float counts as near-critical. At 0 only what the project's calculation option *Mark near-critical* marks counts.

The block *Summary* counts *Activities*, *Overdue*, *In progress*, *Should have started*, *Starting*, *Critical* and *Near-critical*. The status per row, always relative to the reference day: *Overdue* (not completed and the finish is before the reference day), *Should have started* (not started while the start was before the reference day), *In progress*, *Starting* (not yet started, starts in the window). The columns are *WBS*, *Name*, *Start*, *Finish*, *Rem.*, *Compl.*, *TF (wd)*, *Critical*, *Resources* and *Status*.

## Critical & near-critical

The activities that determine the project end and those that are nearly there. Option under *Report options*.

**Near-critical ≤ (wd):** — Default: 5. Number from 0 to 60. Effect and meaning as with the Look-ahead. The subtitle states the chosen threshold.

The report contains the uncompleted tasks that are critical (according to the solver and the critical definition of the project) or near-critical, sorted by float path, then by total float, then by start. The block *Summary* counts *Critical*, *Near-critical*, *Critical chains* and *Leaf tasks*. The columns are *WBS*, *Name*, *Start*, *Finish*, *Rem.*, *TF (wd)*, *FF (wd)*, *Path* and *Status*. The column *Path* shows the float path if the calculation option *Multiple float paths* is on, otherwise a dash.

## Progress report

Where the project stands on the status date. Options under *Report options*.

**Reporting period:** — Default: *Last month*. Effect: *Completed in the past period* counts within the period. *Starting in the next period* looks ahead from the status date, up to *Look ahead until*; with a *Last* period as far ahead as the period looks back.

**Near-critical ≤ (wd):** — Default: 5. As with the Look-ahead.

The block *Summary* shows *Status date*, *Period*, *Look ahead until*, *Baseline finish*, *Forecast finish*, *Δ finish (wd)*, *Planned* (with *(baseline)* or *(current schedule)*), *Actual*, and the counts *Complete*, *In progress*, *Not started*, *Overdue* and *Critical*. Planned and actual are weighted by the duration of the tasks. Planned measures a task against the active baseline if the task is in it, otherwise against the current schedule. It counts the working time that has passed at the status date, also within a day and on every calendar: a task from 08:00 to 11:00 is at one third at status date 09:00. A task in elapsed time counts the clock, breaks included: from 12:05 to 12:25 it is at half at 12:15. If the baseline window holds no working time of the task calendar (the task got a calendar that works on other days), that task counts the clock over the window too. A status date without a time counts as the end of that day. The progress curve counts *planned* the same way. It says *(baseline)* as soon as at least one weighted task comes from the baseline, otherwise *(current schedule)*. The sections are *Completed in the past period*, *In progress*, *Starting in the next period*, *Overdue* and *Open critical activities*; a task can be in more than one section. Every section has the same columns: *WBS*, *Name*, *Baseline finish*, *Forecast finish*, *Compl.*, *Rem.*, *TF (wd)*, *Critical* and *Status*. The status per row is *Complete*, *In progress*, *Not started*, *Should have started* or *Should have finished*.

## Progress curve

Where the project stands, on one sheet: four key figures, an S-curve of progress and the tasks at risk. Options under *Report options*, next to *Paper:*, *Orientation:* and *Font:*.

**Weighting:** — *Work days* or *Cost*. Default: *Work days*. Effect: sets how much each task counts in *Complete* and in the S-curve.

- *Work days* — each task counts by its duration in work days.
- *Cost* — each task counts by its cost. That is the same cost as in the *Total* column of the resource table: a resource's cost per hour times the hours it works on the task, plus the amount of a cost resource. The costs of a hammock count too. A task without cost does not count. Labour cost follows the work over time, including an adjusted hours distribution: if a resource works double in the first half of a task, most of the cost falls there too. Costs follow the hours the app books on the task, per day as the resource table books them; within a day they run evenly over the task's working time. What a shorter workday does depends on how the task counts its duration. If the task has a duration in days and the convention *Duration in working days* is on (the default under Open Planner Studio), every workday counts as a whole day: a shorter workday gets the same share of the cost as a normal one. If the task has a duration in hours, or that convention is off, a shorter workday has less work and so carries less of the cost. During a break in which the app books no work on the task, the cost does not rise; a task marked complete books its work across a recorded break as well (see *Actual*). The amount of a cost resource is spread evenly over the task's work; for a milestone the whole amount counts at the moment of the milestone. When you save a baseline, the app also stores this cost distribution per task. The planned line follows that saved distribution: later changes to the schedule, such as a break or marking a task complete, do not change it. A task added after the baseline does not count on that line. 100% stays the current total cost; if the costs have changed since the baseline, the planned line ends above or below 100%. If the baseline has no saved cost distribution (a baseline from before this feature, a baseline from an imported MS Project or P6 file, or a baseline from when the project had no costs yet), the planned line is an estimate: per task with baseline dates, the current cost spread evenly over the working time between baseline start and baseline finish, counted the way the task counts its duration (in hours or in workdays); a milestone counts its amount at its saved moment. A task added after the baseline does not count here either. The legend then says *Planned (baseline, estimate)* and a footnote explains it; save the baseline again for an exact line. For *Actual*, a task earns the part of its cost that belongs to its entered % complete; that is an estimate. At the top it says *Weighted by cost*, *Overview* shows *Total cost*, and a key figure *Earned cost (estimate)* is added: the earned amount, with the planned amount on the status date below it. Amounts have no currency, because a project has no currency. If the project has no costs, a notice says so and the report draws no curve. A negative cost per hour (a credit, such as a discount) counts with its sign, just as in the resource table: two eight-hour assignments at 10 and −2 cost 64 together, and 64 is then 100%. A task can therefore cost zero or less net; it then counts downwards. A curve can therefore rise above 100% for a while, or go down; the axis extends to fit, with larger steps when the curve goes far above 100%. If all costs add up to zero or less, there is no usable 100%: a notice gives the total and the report draws no curve. If credits almost cancel out the costs, the small total that remains is the 100%. If that total is so close to zero that it cannot be told apart from rounding in the calculation, a notice gives the total and the report draws no curve.

The *Overview* block shows *Status date*, *Baseline finish*, *Forecast finish* and *Δ finish (wd)*. Below it are four key figures:

- *Complete* — the actual progress, weighted as *Weighting:* says. Below it is the planned progress on the status date. Without a baseline, *planned* comes from the current schedule and is followed by *(current schedule)*. The figure is red when you are behind the plan.
- *Late* — open tasks that should already have started or finished according to the schedule, or that finish later than the baseline. Below it is how many of them are critical.
- *Negative float* — open tasks with total float below zero. Below it is the largest negative float.
- *Next milestone* — the first open milestone, with its date and in how many calendar days. If the milestone is before the status date, it shows how many days ago, in red.

The S-curve shows cumulative progress from 0 to 100%, weighted as *Weighting:* says. With *Cost*, the amount that is 100% is shown below the curve:

- *Planned (baseline)* — dashed: progress according to the active baseline. Without a baseline there is no planned line.
- *Actual* — solid, up to the status date. The app does not store progress per week. The line is therefore an estimate: per task, progress runs evenly from the actual start to the current completion, in the same measure as *Planned*: over the working minutes of the task calendar, and for a task in elapsed time over the clock minutes, weekends included. With *Work days*, a task that ran exactly to the baseline thus lies on the planned line, also with workdays of unequal length. With *Cost*, *Planned* follows the saved cost distribution and *Actual* the earned cost (see *Cost* above): even for a task on baseline the lines can differ along the way, and they meet at 100%. With *Cost*, the line is called *Actual (estimate)* and completion follows the work as the app books it on the task, like the resource table: during a break the line stays flat. A task marked complete books its work over its whole actual span, also over a recorded break, so for such a task the line can rise during that break. Each completion earns the share of cost that the task's cost distribution gives it.
- *Target band: early to late dates* — the area between progress if every task runs on its early dates, and if every task runs on its late dates. If *Actual* is below the band, you are behind what is still possible without delay. If the project has credits and you weight by cost, the band is called *Target band: cost on early and on late dates*. It then shows two cost scenarios: all tasks on their early dates, and all tasks on their late dates. A schedule without delay can then fall outside it, for example when a credit falls early and the work falls late. *Actual* below the band then does not necessarily mean you are behind; a footnote below the curve says so. If the schedule has not been calculated, there is no band and a line *Early dates* is shown instead.
- *Status date* — a vertical line.

The table *Tasks at risk: late or negative float* lists the open tasks from *Late* and *Negative float*, lowest float first. The columns are *WBS*, *Name*, *Baseline finish*, *Forecast finish*, *Δ finish (wd)*, *TF (wd)*, *Critical* and *Late*.

## Schedule health

A check of the schedule itself for errors and unusual values, with the DCMA 14-point assessment at the top. Options under *Report options*.

**High float > (wd):** — Number from 1 to 365. Default: 44. Effect: an uncompleted task with more total float than this falls under *High float*.

**Long duration > (wd):** — Number from 1 to 365. Default: 44. Effect: an uncompleted task, not a milestone, with a longer duration falls under *Long duration*.

**Lag > (wd):** — Number from 0 to 365. Default: 10. Effect: a relation with more lag falls under *Long lag*. A negative lag (lead) is always reported.

**Near-critical ≤ (wd):** — Number from 0 to 60. Default: 5. Effect: determines the check *Near-critical*.

The section *DCMA 14-point assessment* comes first. It follows the fourteen checks of the US Defense Contract Management Agency, with the formulas and thresholds from their *EVMS Program Analysis Pamphlet* (DCMA-EA PAM 200.1, October 2012). Per point you see *Count*, *Of* (the total that was counted over), *Value*, *Threshold*, *Result* and *Detail*. The result is *Pass*, *Flag* or *n/a*; for n/a the reason is in the detail. A flag is not a failure: the pamphlet calls it a reason to look further. The thresholds under *Report options* do not apply to this section; it always uses the thresholds from the pamphlet.

It counts incomplete leaf tasks, without milestones and hammocks, and the relationships into such tasks. The note above the report gives both numbers. The fourteen points:

- *Logic*: tasks without a predecessor or successor. Threshold: at most 5%.
- *Leads*: relationships with a negative lag. Threshold: none.
- *Lags*: relationships with a positive lag, however short. Threshold: at most 5%.
- *Relationship types*: the share of FS relationships. Threshold: at least 90%.
- *Hard constraints*: tasks with a mandatory constraint or an MSO, MFO, SNLT or FNLT. Threshold: at most 5%.
- *High float*: tasks with more than 44 working days of total float. Threshold: at most 5%. Needs a calculation.
- *Negative float*: tasks with a total float below 0. Threshold: none. Needs a calculation.
- *High duration*: tasks longer than 44 working days. Counts the baseline duration if the task is in the active baseline, otherwise the current duration. Threshold: at most 5%.
- *Invalid dates*: an actual start or actual finish after the status date, or a forecast start or forecast finish before the status date. Threshold: none. Needs a status date.
- *Resources*: tasks without a resource. Threshold: none. Only if the project uses resources; otherwise n/a.
- *Missed tasks*: of the tasks the baseline says should be finished on or before the status date, the share that finishes later or is forecast later. Threshold: at most 5%. Needs a status date and an active baseline.
- *Critical path test*: the app extends a critical task by 100 working days and recalculates, on a copy, without changing the project. The test passes if the last task of the project then does not finish before that task. It tests the critical, incomplete task with the earliest start; the detail names the task and how many working days the finish moved. In the view *Dates as recorded* this test is n/a (*not calculated*): the test calculates, and the report then shows the dates from the source file. Press Calculate (F5) and the test runs again.
- *CPLI*: (critical path length + float) / critical path length. The length counts the working days from the status date to the finish of the last task; the float is the difference with the baseline finish of that task, or the calculated float if the task is not in the baseline. Threshold: at least 0.95. Needs a status date.
- *BEI*: the number of tasks complete on the status date, divided by the number the baseline says should be complete by then plus the tasks without a baseline. Threshold: at least 0.95. Needs a status date and an active baseline.

Two points differ from the pamphlet because the app does not have the concept: *High duration* counts every incomplete task, as the pamphlet limits it to the detail planning period (rolling wave), and *Resources* looks at assigned resources only, not at costs. The pamphlet gives no number for the critical path test; the 100 working days are the app's choice.

The checks are in this order, with their severity. Error: *Negative float*, *Missed deadline*, *Violated constraint* and *Inconsistent progress* (actual start or finish after the status date, forecast start or forecast finish before the status date, 100% without an actual finish, actual finish but not 100%, progress without an actual start). Warning: *No predecessor (open start)* and *No successor (open end)* (not milestones), *Long duration*, *Lead (negative lag)*, *Hard constraint* (a mandatory constraint or an MSO, MFO, SNLT or FNLT), *Out-of-sequence progress* and *Missed task (against baseline)*. Info: *Near-critical*, *High float*, *Long lag*, *Relationship other than FS* and *Without resource* (only if the project uses resources). The report looks at leaf tasks that are not hammocks only. The block *Summary* counts *DCMA flags*, *Errors*, *Warnings*, *Information*, *Leaf tasks* and *Relations*; below the DCMA section are a section *Overview* (per check the severity and the count) and a section *Findings* (every task or relation). Without a calculation, the checks that need float are missing.

## Resource loading

Per resource per week or month what is required against what is available. Options under *Report options*.

**Reporting period:** — Default: *Project duration*. Effect: every week or month that touches the period is included in full. That way a row shows the same number as the histogram.

**Aggregation:** — Choose from *Weekly* and *Monthly*. Default: *Weekly*. Effect: a row per calendar week (column *Week of*, with the Monday) or per calendar month (column *Month*).

**Overloaded periods only** — Default: off. Effect: on only shows the weeks or months with at least one overloaded day.

The columns are *Resource*, *Type*, *Week of* or *Month*, *Required*, *Available*, *Variance* (available minus required; negative is a shortage), *Peak/day* and *Overloaded*. *Required* is the sum of unit-days. Only weeks or months with demand are in it. The block *Summary* counts *Resources*, *Weeks* or *Months*, *Overloaded weeks* or *Overloaded months* and *Overloaded resources*.

## Resource assignments

Per resource the activities it is attached to: what is this crew or crane doing? Options under *Report options*.

**Reporting period:** — Default: *Project duration*. Effect: with a period only assignments of activities that touch the period are included, plus overdue work from before the reference day. *Project duration* does not filter by date.

**Include completed tasks** — Default: off. Effect: on also includes the assignments of completed activities.

The rows are per resource, and within a resource by start. The block *Summary* counts *Resources*, *Assignments* and *Tasks without a resource*. The columns are *Resource*, *Type*, *WBS*, *Name*, *Start*, *Finish*, *Rem.*, *Units*, *Compl.*, *Critical* and *Status*. *Resource* and *Type* appear only on the first row of a resource. For a cost resource, *Units* shows the fixed amount, preceded by *Amount*. The status per row is the same as in the Progress report: *Complete*, *In progress*, *Not started*, *Should have started* or *Should have finished*.

## WBS summary

The schedule rolled up per WBS element: the management overview. Options under *Report options*.

**Level:** — up to which level the WBS is shown. Choose from *Full WBS* and levels 1 through 8. Default: level 2. Effect: the subtitle says *Up to level 2*.

**Show activities** — Default: off. Effect: on also shows the leaf tasks themselves under each element.

The columns include *WBS*, *Name*, *Start*, *Finish*, *Baseline start*, *Baseline finish*, *Duration*, *Compl.*, *Δ finish (wd)*, *Min. TF*, *Act.* (number of activities), *Crit.*, *Active* and *Done*. Start and finish of a summary task come from the last calculation. Progress is duration-weighted over the leaf tasks. *Min. TF* and the counts concern the leaf tasks below. The block *Summary* counts *WBS elements* and *Activities*.

**Planned cost** adds up planned hours multiplied by hourly rates and the amounts assigned to cost resources for each work package. Each leaf task counts once, even when only summary tasks are shown. Filter rules determine which leaf tasks contribute. The lower of the filter and report level limits determines which rows you see. A dash means there is no known amount. An asterisk next to an amount or dash means a rate or amount is missing. A dagger (†) means assignment hours could not be calculated, for example when a task is manually scheduled on a non-working day. In both cases the report and PDF show only known costs.

## Tasks in the table reports

Five table reports can show part of the tasks: *Look-ahead*, *Critical & near-critical*, *Progress report*, *Resource assignments* and *WBS summary*. Under *Report options* they have the drop-down *Tasks:*. Each report remembers its own choice.

**All tasks** — Default. Effect: the report looks at the whole schedule, as before.

**As the view** — Effect: the report uses the filter of your current Gantt chart. Without a filter on the screen nothing changes.

**Layout: …** — a layout with a filter: one you made yourself or a built-in one (see [Creating and using a layout](docs://howto-layouts-gebruiken)). Effect: the report uses the filter of that layout; your Gantt chart does not change. If you delete the layout or remove its filter, the report shows all tasks again, with a notice. While your own layouts are still being read, the report waits and you cannot make a PDF yet. If reading fails, it stays that way: choose *All tasks* or another source.

The filter picks the activities the way the screen does: the leaf tasks that match the filter, with their summary tasks above them. At the top of the report, and in the PDF, it then says for example *12 of 40 activities, filtered as the view.* Empty WBS elements do not count there, hammocks only in *Resource assignments*, which shows their assignments. Counts and the *Overview* block only cover those activities. In the *Progress report*, *Baseline finish* and *Forecast finish* are then the latest finish of the chosen activities, not of the project. In *Critical & near-critical*, *Critical chains* only counts the chains through the chosen activities. In the *WBS summary*, the start, finish, duration and progress of an element that does not show all its activities run over the activities shown; a hammock shown counts for start, finish and duration, not for progress. The period *Project duration* stays the whole schedule.

*Schedule health*, *Progress curve* and *Resource loading* always look at the whole schedule: the DCMA check, the curve and the load of a resource only mean something for the whole.

## Reporting period

Four table reports work with a *Reporting period:*: *Look-ahead*, *Progress report*, *Resource loading* and *Resource assignments*. Each report remembers its own period. Below the drop-down are *From* and *To*, with the dates the choice produces. The Gantt chart, also with the Resource diagram layout, has no drop-down but the checkbox *Custom period* (see above).

**Reference day.** A period with *Next* or *Last* counts from the status date of the project, or from today if there is no status date. Then the table reports say *No status date set — the report uses today (…).* If you move the status date, the window moves along. Both days count.

**Next week, Next 2 weeks, Next 4 weeks, Next 6 weeks, Next 8 weeks, Next 12 weeks** — from the reference day, 7 days per week long. With status date Thursday 20 May, *Next week* runs from 20 through 26 May and *Next 4 weeks* from 20 May through 16 June.

**Last week, Last 2 weeks, Last 4 weeks, Last 6 weeks, Last 8 weeks, Last 12 weeks** — the same six, but counted back: 7 days per week long, through the reference day. *Last 2 weeks* runs from 7 through 20 May at 20 May.

**Next month, Last month** — a calendar month forward or back, up to a day before the same date in the other month. *Next month* runs through 19 June at 20 May; *Last month* runs from 21 April through 20 May.

**Project duration** — from the first start to the last finish of the schedule.

**Custom** — your own period. Effect: *From* and *To* become two date fields. They start with the dates of the choice you just had. The end date may not be before the start date (*The end date is before the start date.*) and both fields must be filled in (*Fill in both dates.*). If the input is not right, the report stays on the last valid period.

## See also

- [Making and printing a report](docs://howto-rapport-maken-en-afdrukken): the whole route from report type to PDF.
- [Choosing the reporting period](docs://howto-rapportageperiode-kiezen): steps and examples.
- [Calculation options and conventions](docs://ref-rekenopties-en-conventies): what critical and near-critical mean.
- [Updating progress](docs://howto-voortgang-bijwerken): the status date and the baseline the reports work with.
- [Resolving overallocation](docs://howto-overbezetting-oplossen): what to do with the overloaded weeks from Resource loading.
- [Import and export formats](docs://ref-import-exportformaten): PDF next to the other formats.
- [De Vaart Apartment Complex](examples://showcase-appartementencomplex.ifc): two baselines with progress and a status date, to look at the variance report.

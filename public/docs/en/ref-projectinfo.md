# New project and Project settings

The fields of the *New project* window and of *Project settings*: what each field does, what the default is and where it takes effect. They are two sides of the same form. *New project* creates a new project and has a few extra fields. *Project settings* changes the project you have open.

## Opening

**New project** — *File › New*, Ctrl+N, or the plus to the right of the document tabs (*Start a project*, then *New project*). The window opens with the cursor in *Project Name*.

**Project settings** — *Settings › Project › Project settings* opens the form as a window titled *Project settings*. *File › Project settings* shows the same form in the *File* screen. The block *Calculation profile and options* is at the bottom in both places; what is in it is in [Calculation options and conventions](docs://ref-rekenopties-en-conventies).

## Create, Apply and cancel

**Create** (in *New project*) makes the project. If your current tab is empty and unchanged, the app uses that tab; otherwise the project opens in a new tab. **Apply** (in *Project settings*) writes your changes to the project.

- **Only at Apply.** You type into a draft. The project changes only when you click *Apply*. *Apply* writes only what you actually changed, in one step in *Undo*. If you click *Apply* without changing anything, nothing happens and no step is added.
- **Cancel, the cross and Esc** close the window without saving anything. A click next to the window does not close it: what you had typed stays.
- **Enter** does the same as *Create* or *Apply*, except in the *Description* field and in an open drop-down.
- **In the File screen** *Project settings* shows *Changes not applied — click Apply to keep them.* at the bottom as long as your draft differs. If you then leave the screen, the app asks whether you want to apply, discard or cancel. See [The ribbon, tab by tab](docs://ref-lint).
- **A custom calculation profile without a name** blocks *Apply* and *Create*. Give it a name, or discard the change.

## Fields in both windows

**Project Name** — the name of the project in the title bar, on the tab and in the file name when you save. Default: empty. An empty field is allowed: the project is then called *New schedule*, shown as grey text in the field. Where: the whole screen.

**Description** — free text. Default: empty. Effect: stored with the project, in the IFC file and in the export to Primavera P6 XML, and has no influence on the schedule.

**Author** — free text. Default: empty. Effect: goes into the IFC file and appears as *Author:* in the header of a report, where you cannot retype it.

**Resource library** — which resource library the project is linked to. Choose from *none (standalone project)*, your existing libraries and *+ New resource library…*. Default: in *New project* the default library, in *Project settings* the current link. Effect: see [Using the resource library](docs://howto-resourcebibliotheek-gebruiken). With *+ New resource library…* you type a name in a field below; the library is only made at *Create* or *Apply*, so cancelling leaves nothing behind. A link in *Project settings* is only changed if you touch this field yourself.

**Company** — the organisation that makes the schedule. Default: in *New project* the company from the default house style, otherwise empty. Effect: goes into the IFC file and appears as *Company:* in the header of a report and at the start of the first contact line in the footer.

**Start Date** — the start of the project. Default: in *New project* today. What the field does is below under *What the start date does*.

**End Date** — your target finish. This field is blank by default. You can enter a contractual date to check the schedule. The app does not enforce that date. It appears in the header of a report and in exports, and determines up to which year the holidays are generated. Only for a Primavera file with the setting *Calculate float up to the project finish date* (see [Calculation options and conventions](docs://ref-rekenopties-en-conventies)) does the float calculation run up to this date.

**Show contract weeks** is off by default. Turn it on to see contract weeks below calendar weeks in the Gantt chart and Gantt printout, including the PDF. The week containing the **Contract start date** is C1. Week boundaries follow your first day of the week and numbering continues across years. **Follow project start** is on by default, so C1 moves when the project start changes. Turn it off to choose a fixed contract start date. Changing this date leaves the tasks in place.

**Default measure for new tasks** — Choose from *Day measure* and *Hour measure*. Default: *Day measure*. With the profile *Primavera P6* or *Microsoft Project* it is fixed on *Hour measure*. Effect: new tasks get this measure, and a calculated phase shows its duration in it; see [Plan a task in hours](docs://howto-taak-in-uren-plannen).

**Calculation profile and options** — in *Project settings* the whole block, in *New project* only the drop-down *Calculation profile* with *Primavera P6*, *Microsoft Project* and *Open Planner Studio*. Default: *Open Planner Studio*. Choosing a profile also sets the default options of that profile. See [Calculation options and conventions](docs://ref-rekenopties-en-conventies).

**House style: logo and contact details** — a collapsible block with *Address* (one line per address line), *Postal code*, *Town*, *Country (address)*, *Phone*, *E-mail*, *Website* and *Logo*. Default: in *New project* a copy of the default house style from [App settings](docs://ref-instellingen), otherwise empty. Effect: the logo appears in the header of the Gantt chart and the contact details in the footer. The house style belongs to the project: it goes into the IFC file and a change here only affects this project. In *Project settings* there are two buttons: *Use the app default* puts the default house style in the form, *Make this the app default* makes the house style in this form the default for new projects. See [Setting up a house style](docs://howto-huisstijl-instellen).

**Copy house style…** reads the company, logo and contact details from another IFC or IFCX project. Check the preview and choose *Replace house style*. Choose *Apply* to keep the change in your project or *Cancel* to keep the old style.

## Only in Project settings

**Default task type** — choose *Fixed duration and units*, *Fixed duration and work*, *Fixed work* or *Fixed units*. Without a project choice, *Fixed duration and units* applies. After *Apply*, all existing and new tasks set to *Project default* follow this choice; tasks with their own task type keep their choice. The setting is saved in the IFC file and the change is one step in *Undo*. See [Choosing a task type](docs://howto-werkregel-kiezen).

**File type** — for an opened document, this field shows IFC or IFCX. To change the type, choose [File › Save As](docs://howto-bestand-openen-en-opslaan) in the desktop app. For an IFCX schedule, *IFC schema when saving* determines the schema the app uses if you save the schedule as IFC or export it to IFC.

**IFC schema when saving** — which IFC schema is in the header of the saved IFC file. Choice of *IFC 4.3 ADD2 (default)*, *IFC 4.3* and *IFC4*. Default: *IFC 4.3 ADD2 (default)*; for an opened schedule, the schema of the file if the app can write it. Effect: only the header of the file changes, not the content. Use it to merge the schedule with a building model in the same schema. If a plain IFC schedule’s schema has yet to be confirmed and differs from the default, the app asks which schema to use when you first save. A choice here counts as the answer. The schema is locked for a building model or data from another program. Another choice here is not a step in *Undo*: the schema belongs to the file. See [Choosing the IFC schema](docs://howto-ifc-schema-kiezen).

**Take anchors from open documents** — a checkbox, off by default. On: if a source project of an external relation is also open in the app with unsaved changes, the anchors come from that open document. Off: the anchors come from the saved file. The setting is saved in the IFC file and the change is one step in *Undo*. See [External relations to another project](docs://howto-externe-relaties).

## Only in the New project window

**Phasing template** — which phases the project starts with. Choose from *Empty*, *Residential construction* and *Commercial / renovation*. Default: *Empty*. Effect: *Empty* gives a project without tasks. The other two put eight phase tasks ready, each with a duration of 5 working days (or 5 hours if you choose *Hour measure* under *Default measure for new tasks*; under P6 or MSP 5 working days in hours) and without relations; you rename, move and extend them yourself. For *Residential construction* these are: Site setup & groundwork, Foundations, Structural shell, Roof, Facade & fit-out, Building services (MEP), Finishes and Handover. For *Commercial / renovation*: Demolition & strip-out, Groundwork & foundations, Primary structure, Facade & roof, Building services (MEP), Fit-out, Commissioning & testing and Handover. The names come in the interface language set at that moment. After that they are data of your project: if you switch language later, they stay as they are. If *Enable construction mode* is off, only *Empty* exists. See [App settings](docs://ref-instellingen).

**Shift** — Choose from *Day shift*, *2 shifts*, *3 shifts* and *24/7*. Default: *Day shift*. Effect: *Day shift* leaves the standard calendar as it is, an ordinary day calendar from Monday to Friday. The other three put working-time blocks on the project's calendar, like the buttons with the same name in the *Calendars* window. Which times those are is in [Setting working times](docs://howto-werktijden-instellen).

**Holiday set** — which days off the project calendar gets. At *Country* you choose *Netherlands* (default), *Germany*, *Belgium*, *France*, *United Kingdom*, *Austria*, *Switzerland*, *United States*, *Canada*, *Bolivia*, *Mexico*, *Spain*, *Italy*, *Poland*, *Portugal*, *Czechia*, *Sweden*, *Denmark*, *Norway*, *Finland*, *No holidays* or *Custom…*. If the country has regions, a drop-down *Region* is added. For the Netherlands you also choose, if *Enable construction mode* is on, the *Construction holiday*: *None* (default), *North*, *Central* or *South*. Below it is a line like *36 holidays, 2025–2029*, which you expand for the list. The years run from the year before the start date to the year after the end date, or to three years after the start year if there is no end date. *Custom…* gives a calendar without holidays and opens the *Calendars* window straight after creating, so you can fill them in yourself. The project calendar is called *Bouwkalender NL*, or *Standaardkalender* if *Enable construction mode* is off; the choice is then also *No holidays*. How the generator works is in [Generating holidays and the construction holiday](docs://howto-feestdagen-genereren).

## Working back from the end date

If you only know when you need to deliver, clear **Start Date** in **New project**, enter the **End Date** and click **Create**. The project start stays blank. New tasks temporarily start on the end date you entered so you can see them on the timeline.

Enter tasks, durations, calendars and links. Then open **Project settings** and click **Calculate backwards**. Once a task has a duration, the app works back from the end of the working day on the project calendar. It checks the proposal by scheduling a copy forwards, including lag, task calendars and constraints. You can see which tasks drive the finish.

- **Use this start date** fills in the proposed day on the form. Click **Apply** to move provisional task dates and recalculate. You can undo this in one step. Choose the start while the new project is open, before recording progress. After reopening, a blank project start stays blank. You can then only check the end date. New tasks default to today again if the project start is blank.
- **Existing schedule** — enter an end date and click **Check end date**. You can also check a schedule containing only milestones. If a constraint or link conflicts with the schedule, you see the calculated finish and the affected task. The check uses the current inputs, including changes since F5. It leaves tasks, constraints, actual dates and calculation options untouched. The project calendar determines the difference in working days. Existing levelling delays count. The app does not run resource levelling or guarantee availability.

For example, on a Monday to Friday calendar, fitting a deck takes three working days followed by two days of testing. To deliver on Friday 5 March 2027, start by Monday 1 March. If the crane cannot start until Tuesday 2 March, testing finishes on Monday 8 March, one working day late.

## What the start date does

The start date is the anchor of the project. Three rules:

- **New tasks begin on the start date.** A task you add gets the project start as its planned start.
- **A task with a predecessor never begins before the start date.** If the end of the predecessor is earlier, the task waits until the start date. A task *without* a predecessor keeps its own date, even if that lies before the start date. That is needed to show a schedule from MS Project or Primavera the way the source program shows it. A constraint *Must start on (MSO)* or *Must finish on (MFO)* breaks both rules: such a task sits on its date, even if that falls before the start date.
- **A later start date moves loose tasks along.** If you set the start date later in *Project settings* and click *Apply*, tasks without a predecessor and without a constraint that sets a lower bound (*Start no earlier than*, *Must start on*, *Finish no earlier than* or *Must finish on*) that would lie before the new date move to that date, in the same step in *Undo*. The app says how many tasks were moved. That only happens when you change the start date yourself, never when opening a file. Setting the start date later does not move the rest of the schedule: *Move project* does that, see [Moving a project](docs://howto-project-verplaatsen).

## See also

- [Calculation options and conventions](docs://ref-rekenopties-en-conventies): the block *Calculation profile and options*.
- [Calculation profiles and conventions](docs://uitleg-rekenprofielen): why a profile changes the outcome.
- [Moving a project](docs://howto-project-verplaatsen): the whole schedule to another start.
- [Adding tasks and milestones](docs://howto-taken-en-mijlpalen-toevoegen): starting on the first tasks.
- [Generating holidays and the construction holiday](docs://howto-feestdagen-genereren): the holiday set in detail.
- [Choosing the IFC schema](docs://howto-ifc-schema-kiezen): saving for a building model in IFC4.
- [Setting up a house style](docs://howto-huisstijl-instellen): logo and contact details in the report.

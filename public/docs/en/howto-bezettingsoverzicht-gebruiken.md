# Using the occupancy overview

Goal: see on which days two or more open projects together ask for more of a resource than the resource library has.

## When you need this

Your bricklaying crew is on the facades in one project and on the garages in another. Each project finds the crew neatly planned, because the histogram and the overallocation of a project only look at that one project. Only when you lay the projects side by side does it turn out that on the same days they together ask for more than you have bricklayers. The occupancy overview does that laying side by side for you.

The overview only counts resources that come from the resource library, in projects that are linked to the same library.

## Steps

### 1. Get the projects ready

1. Open the projects you want to compare, each in its own tab, see [Working with several projects at once](docs://howto-meerdere-projecten). The overview only sees projects that are open in this app.
2. Link every project to the same library, and use the resource from the library in every project. Without a library link the resource panel does not show the overview. See [Using the resource library](docs://howto-resourcebibliotheek-gebruiken).
3. Calculate the projects with *Calculate* (F5), or turn on *Calculate automatically*. What the overview does with out-of-date projects is described under the pitfalls below.

### 2. Open the overview

1. Go to one of the projects and choose *Resources › Manage › Resources*.
2. Open *Utilisation* in the resource panel or under *File › Companies*. The projects included are listed above the table.

### 3. Read the table

Choose *Include unbooked* to show all company resources. An empty row only means that there are no bookings in the projects included.

- Choose day, week or month. Weeks and months show the highest daily load in each period.
- *Peak* shows the highest daily load across the schedule.
- A red exclamation mark indicates a shortage during the period.
- Click the number of days short to jump to a shortage.

### 4. Look per project

1. Expand the resource to see the load per project.
2. Select a day. The pane below lists its assignments and lets you open a task.
3. Choose *Histogram* to compare project contributions with capacity.

### 5. Resolve it

The overview shows the problem, but does not resolve it. You have two options:

- Move a task in one of the projects, or give it fewer units. Then recalculate that project with F5.
- If someone really joins, raise *Max units* of the resource in the library. You do that in *Resources › Manage › Resources*, *Library* view.

*Level…* in the ribbon does not help here: it looks at the resources of the one project you are in, see [Resolving overallocation](docs://howto-overbezetting-oplossen).

## Pitfalls and what the app does then

**The overview is empty.** It says *No library resources booked in the open documents.* Then no open project has a resource from the library on a task.

**You do not see the button *Occupancy*.** The project you are in is not linked to a library.

**A project does not count.** It is not open in this app, it is linked to another library, or the resource in it is an own resource of that project. At the bottom of the overview it always says *This overview only sees the documents opened in this app.* A copy of a resource that has since been removed from the library does not count either.

**A copy or variant counts in full.** Every open project that is linked to the library counts, also if it is a copy or variant of another open project, for example a variant an MCP client made with the command `document.duplicate`. Original and variant together can then show a double booking that in reality exists only once. The overview does not quietly filter on that: close the variant for a moment, or read around it.

**A project is out of date.** A project is out of date if you changed something in the schedule without recalculating. The overview then handles that project as follows:

- For a project that is not the active tab, the overview calculates in advance itself, without changing the project. Above the table it then says *Changed documents have been calculated in advance for this overview; press F5 in the document, or turn on “Calculate automatically” to do this permanently.* After the project it says *Calculated in advance for this overview — the document itself still shows older dates until you press F5 there or turn on “Calculate automatically”.* If [Calculate automatically](settings://autoCalc) is on (*Settings › Project › App settings*, group *Scheduling*), the app does really recalculate such projects as soon as you look at the overview, and the message disappears. If the active project is out of date too, the message from the next point is shown above the table instead.
- When you open Occupancy, the active project is recalculated once if its schedule is out of date, even when *Calculate automatically* is off. The *Dates as recorded* mode is never exited silently, and a pending conversion to the minute model is never confirmed silently. If you edit afterwards while the overview stays open, it does not recalculate on every keystroke: use F5, reopen the overview or enable *Calculate automatically*. Until then, old dates may be combined with new duration/allocation; the wording *last calculated figures* is not fully accurate in that case. A failed calculation is not automatically retried.
- If the overview cannot calculate a project, for example because of a loop in its relations, that project does not count. It is still listed, with *Not counted: schedule not calculated — activate this document and press F5.* and above the table *At least one document has not been calculated and is not included in the occupancy.*

**The overview does not match what you expect.** The capacity comes from the library (*Max units* of the library item, or its *Time-phased capacity* on that day), not from the *Max units* of the copy in the project. A sum equal to the capacity is not a conflict.

## See also

- [Resource panel](docs://ref-resourcepaneel): the *Occupancy* view field by field.
- [Using the resource library](docs://howto-resourcebibliotheek-gebruiken): linking projects and assigning resources.
- [Resolving overallocation](docs://howto-overbezetting-oplossen): overallocation within one project.

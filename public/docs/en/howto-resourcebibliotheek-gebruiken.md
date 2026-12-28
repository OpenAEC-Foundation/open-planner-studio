# Using the resource library

Goal: use resources from the resource library in your project, and put a resource that you made in a project into the library, so that every project uses the same data.

## When you need this

You have a fixed bricklaying crew, a crane and a plasterer who appear in several projects. Without a library you type them in again in every project, with a risk of different names and rates, and no project sees that another one asks for the same crew as well. In the library you record them once.

What the library decides and what the project decides is listed per field in [Resource panel](docs://ref-resourcepaneel). This article is about the actions. Creating, exporting and deleting libraries is in [Managing and sharing resource libraries](docs://howto-bibliotheken-beheren).

## Steps

### 1. Link the project to a library

The library of a company is under *File › Companies*. You only work with it if the project is linked to that company. Without a link, the *Resources* panel shows the button *Link company…* instead of *From* with the company name, and *Utilisation* asks you to link a company.

For a new project:

1. Choose *File › New*. The *New project* window opens.
2. Choose a company or work without a link.
3. Click *Create*.

For an existing project:

1. Choose *File › Project settings*.
2. Select the company.
3. Click *Apply*. Until then the bottom says *Changes not applied — click Apply to keep them.*

If the project already has resources with the same name as a library item, the *Link resource library* window opens with the section *Recognized*. Each resource with a match says *Suggested: Bricklayer*. Click *Link* to link that one, or *Link all suggestions* if there is more than one suggestion. The app compares names without regard to capital letters or double spaces. When linking, the resource takes over name, type, rate, unit and description from the library item. *Max units* stays what you had in the project. The window also shows calendars of the project that have the same name as a library calendar. With *Decide later* you close the window without linking.

### 2. Put a resource in the library

1. Choose *File › Companies* and select the company.
2. Open *Resources*.
3. Click *New resource*.
4. Type the name, for example *Bricklayer*, and press Enter. The resource is now in the library and an empty row opens straight away for the next one. Press Esc when you are done. Without a name the app creates nothing.
5. Fill in the rest of the row. *Type* is *Labor* by default. Under *Max units* you enter how many of this resource there are in total, for example 3 for three bricklayers. The occupancy overview uses this number as capacity. *Rate/hour* is optional. You can only fill in *Unit* for the type *Material*. Under *Calendar* you choose a calendar from the library, or *+ Resource calendar* to make one, see [Setting up a resource calendar](docs://howto-resourcekalender-instellen). The app stores name, rate and unit when you leave the field, and the other fields straight away.

Every change in the library immediately works through into the unedited copies in your open projects.

### 3. Assign a resource to your project

1. Open your project and go to *Project resources* in the resource panel.
2. Click the company name and choose the resource to add.
3. Set *Max units* for this project. The field starts with the value from the library and stays editable in the project.
4. Now assign the resource to tasks like any other resource, see [Assigning resources with a curve](docs://howto-resource-toewijzen). *Resources › Assignment › Assign* only shows resources that are already in the project, so first assign a library resource to the project in this way.

Under *File › Companies*, *Add to project* on a company resource does the same, as long as the project you have open is linked to that company.

### 4. Bring a resource from your project to the library

You do this for a resource that you made in the project and use more often, such as a hired crane.

1. Right-click the project resource and choose *Add to company…*.
2. Read what the app answers.

That depends on the names in the company:

- The company has no resource with that name. For a resource that is not a cost, the app first asks for the company total: *This sets the capacity for company utilisation. Project quantities stay the same.* The company total is separate from the quantity in your project. After you confirm, a new company resource is made and your resource is linked to it. Above the table it says, for example, *Crane added to* and the name of the company. If you cancel, the company stays as it was. For a cost resource there is no such question: the new company resource is made at once.
- The company has one resource with the same name and type. The app asks *Link “Crane” to the matching resource at …? Company values will be applied and task assignments kept.* After you confirm, your resource takes over the data of the company.
- The company has resources with that name, but not exactly one of the same type. The app says *No unique company resource with the same name and type.* and changes nothing. Rename your resource, or the one in the company, first.

### 5. Unlink a copy

If you want to deviate from the library in one project, for example with a different rate, you unlink the copy.

1. Right-click the resource and choose *Unlink from company*.
2. The resource is now an ordinary project resource. All fields are editable and it no longer follows the library. The calendar that came along with the resource is unlinked too, unless another resource in this project still follows it.

With *Undo* (Ctrl+Z) you take the unlinking back.

### 6. Resolve a deviation

A copy that says *differs — decide* differs from the library item. The app does not choose who is right.

1. Click the marker *differs — decide* on the resource. The *Link resource library* window opens. It also opens by itself when you open a file with such a copy.
2. In the section *Deviations*, choose what you want for the item, see below.
3. Click *Decide later* if you do not want to choose yet. The window closes and the marker stays.

For a deviation you have two choices:

- *Use library values*: the copy gets the data from the library.
- *Adopt file values into the library*: the library gets the data from your copy. Below it says *Note: this changes the library and applies to all your projects.* The copies in other open projects follow.

## Pitfalls and what the app does then

**The example projects have a library of their own.** If you open one of the three showcase examples (*File › Examples*, or through a link in Help), the app once creates the library *Demo resource library* and links the project to it. Resources of the project with the same name as a library item are linked straight away; calendars are not. Your own libraries are left alone. If you open two showcases side by side, together they show conflicts in [Using the occupancy overview](docs://howto-bezettingsoverzicht-gebruiken), for example on the masonry crew (*Masonry crew*) between *Refurbishment & Extension of a Family Home* and *6 New Terraced Houses, De Akkers*.

**You see *Link company…* instead of the company name.** The project is not linked to a company. Do step 1.

**You edit the company by accident.** In the resource panel of your project, *This project* only changes the project. The *Company total* value is the company's own capacity: changing it and choosing *Save company total* changes the company resource for all projects linked to the company and falls outside *Undo*. Other company data you edit directly only under *File › Companies*; *Adopt file values into the library* (see step 6) also writes the values of your copy into the shared library.

**Briefly you see *1 item updated from the library*.** When you open a project and when you switch tabs, the app compares the copies with the library. It silently updates an unedited copy that is behind. With more copies it says *N items updated from the library*. If a copy differs, it gets the marker *differs — decide*. On a tab switch the *Link resource library* window never opens by itself.

**The library switches the type between *Cost* and another type.** If the resource has assignments in your project, the type in the project stays as it is, with its fields, assignments and amounts. The resource then shows as deviating from the library, and on *Update* the app tells you why. Without assignments the project takes the new type. See [Assigning a fixed amount](docs://howto-vast-bedrag-toekennen).

**You delete a resource from the library.** The app first asks *Remove 'Bricklayer' from the library? This applies to all projects and cannot be undone.* The copies in your projects stay and keep working. They get the marker *no longer in the library* and are fully editable. With *Remove from project* you take a copy out of the project.

**Under *Linked company* you choose another company or *No company linked*.** The origin stamps of the previous company disappear. The resources stay in the project as ordinary project resources. With another library, the app looks again for resources with the same name.

**A resource or calendar has no suggestion in *Recognized*.** Select the library item with *Choose and link…*. Choosing links immediately and adopts the library values, just like *Link* for a suggestion. Resources list only library resources; calendars list only library calendars. If no items of that kind exist, the picker is disabled. First add an item of that kind to the library. You can undo a link.

## See also

- [Resource panel](docs://ref-resourcepaneel): which fields the library fixes and which the project decides.
- [Managing and sharing resource libraries](docs://howto-bibliotheken-beheren): creating, exporting and importing libraries.
- [Using the occupancy overview](docs://howto-bezettingsoverzicht-gebruiken): seeing whether two projects ask for the same resource at once.
- [Managing resources](docs://howto-resources-beheren): the resources of a single project.

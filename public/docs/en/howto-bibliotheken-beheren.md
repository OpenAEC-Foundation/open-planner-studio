# Managing and sharing resource libraries

Goal: create and delete resource libraries, put calendars in them, and export or import a library, as a backup or to use it on another computer.

## When you need this

The library is not in your project files but in the app: in the desktop app in a file on this computer, in the browser in that browser's storage. It is not synchronized. If you clear the site data in the browser, the library is gone; so export it as a backup. If a colleague wants to work with the same crews and rates, you also hand the library over as a file. If your organization has several operating companies with their own crews, you make a separate library for each one. For a new project you choose which library it uses. In the app the list of a library is also called the *pool*.

You do not edit the resources themselves here but in the resource panel, see [Using the resource library](docs://howto-resourcebibliotheek-gebruiken).

## Steps

### Open the management screen

Choose *File › Companies* and select the company.

### Create, rename and choose a default library

1. Click *New company…*.
2. Enter the name. You can rename the company under *Company details*.
3. Use the *•••* menu to set the default company for new projects.

The app creates the first library itself, with a name in the interface language: *My resource library* in English. If you switch language later, that name stays.

### Put a calendar in the library

1. In the linked company, open *Calendars* and choose to add a calendar from the project.
2. Select the calendar and confirm the name.
3. Click the calendar name to edit the company calendar.

### Export a library

1. Choose *File › Companies* and select the company.
2. Choose *••• › Export company…*.
3. In the desktop app and in Chrome and Edge you choose where the file goes. In other browsers it goes straight to your downloads folder and the app tells you so. The file is called `bibliotheek-` followed by the name of the library, with the extension `.ifcx`.

Below the buttons it says *Exporting is also your backup: keep the file somewhere safe.*

### Import a library

1. Choose *••• › Import company…*.
2. Click *Choose file…* and pick the `.ifcx` file of an export. An `.ifc` file from an older export or from an IFC export with a library file works too. If the file does not contain a library, it says *This file does not contain a resource library.* If calendars or resources in the file are damaged, the app names them and imports the rest.
3. The app shows what is in it, for example *2 calendars, 5 resources (version 3).*
4. Choose what you want to do with it, see below.
5. Click *Add* or *Replace*, or *Cancel* to stop.

You have two choices:

- *Add as new resource library*: the file becomes a separate library next to your existing ones. Below it says under which name, for example *Will be added as “My resource library (2)”.* Nothing is lost and your active project stays linked to its own library.
- *Replace an existing resource library*: the entire content of the chosen library is replaced by the one from the file. It also says so: *Importing replaces the ENTIRE pool of the selected resource library.* If you have two or more libraries, you choose which one under *Import into resource library*. If your library is newer than the file, the app warns: *Your local library is newer — importing may overwrite your changes.*

The app proposes a choice itself. For a file that contained the default library, *Add as new resource library* is preselected. If the library from the file already exists on your computer and is not the default library, *Replace an existing resource library* is preselected, with exactly that library chosen. If in doubt, choose add: that overwrites nothing.

### Delete a library

1. Choose *••• › Remove company…*. At least one company must remain.
2. Confirm with *Delete*. The question is *Remove this resource library?* If open projects are linked to it, it says *This resource library is linked to 1 open project. Removing it will unlink that project. Continue?* For more projects it says the same with the number, for example *linked to 2 open projects*.

The library is then gone, with all resources and calendars in it. The open projects that used it are unlinked: their resources stay as ordinary project resources. Export first if you want to keep the content.

### Pass on a project together with its library

A project file contains its own copies of the resources. If you also want to hand over the whole library, do the following. The export itself is also described in [Exporting](docs://howto-exporteren).

1. Open a project that is linked to a library and choose *File › Export*.
2. Tick *Save library file alongside*. The checkbox is only there for a linked project.
3. Choose the card *IFC* and save the file. The app then also asks for a second file. It is named like the project with `-bibliotheek` after it, and contains the library.

The checkbox only works for the IFC export, not for the other export formats. Your colleague imports the second file as described above.

## Pitfalls and what the app does then

**Two planners, two libraries.** The app does not synchronize libraries between computers. The import window always shows a warning about it: *Note: libraries are not synchronized between machines. If two planners work with the same resource library, the libraries may diverge. If your organization shares crews across operating companies, deliberately choose one shared pool.*

**Replacing overwrites everything.** Everything you had in the chosen library is gone, and a library change falls outside *Undo*. Export first if you are unsure. Your projects keep their copies. The app updates copies that still exist in the new file. Copies that are no longer in it get the marking *no longer in the library* and keep working. If a copy differs, the window *Link resource library* opens (see [Using the resource library](docs://howto-resourcebibliotheek-gebruiken)).

**Deleting a calendar from the list happens immediately.** The app does not ask for confirmation, whereas deleting a resource does. That looks like a shortcoming. Library changes fall outside *Undo*.

## See also

- [Using the resource library](docs://howto-resourcebibliotheek-gebruiken): linking resources, assigning them and resolving deviations.
- [Exporting](docs://howto-exporteren): the export formats, including IFC with a library file.

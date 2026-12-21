# Setting up a house style

Goal: your logo and your company's contact details on every report, without typing them again for each project.

## When you need this

You send schedules as PDF to a client or subcontractor and want them to look like your company's: your logo in the header, your address, phone number and website in the footer.

The house style lives in two places. The default house style is in the app settings on this device. Every new project gets a copy of it. From then on the house style belongs to the project: it goes into the IFC file, so a colleague who opens the file sees the same logo and details.

## Steps

1. Open the app settings (the gear at the top, *Settings › Project › App settings* or *File › App settings*) and go to the *House style* group.
2. Under *Default house style*, fill in your *Company* and the contact details. Under *Address*, type one line per address line.
3. Click *Choose logo…* and pick a PNG or JPEG. The app converts an SVG or other image to PNG.
4. Create a new project with *File › New*. The *House style: logo and contact details* block is already filled in.
5. Go to *Report › Header and footer › Header*. The logo starts on the right. Drag it to another box on the page or select a box and choose *Logo* under *Content*. Set the *Logo size*.
6. Click *Export PDF*.

For an existing project, open *Settings › Project › Project settings*. In the *House style: logo and contact details* block, click *Use the app default* and then *Apply*. If you updated the house style in a project and want it for every new project from now on, click *Make this the app default*.

## Copy a colleague’s house style

1. Open *House style* under *Report › Header and footer › Header* or *Footer* and choose *Copy house style…*. The same action is available under house style in *Project settings*.
2. Select an IFC or IFCX project. Check the company, logo and contact details in the preview. Your own schedule stays open.
3. Choose *Replace house style*. A logo or address missing from the preview is also removed from your project. In *Project settings*, finish with *Apply*. From *Report*, Ctrl+Z undoes the entire change.

The author, report layout and default for new projects stay the same.

## Pitfalls and what the app does

**A change only affects that project.** If you change the default house style, existing projects stay as they were. If you change the house style in a project, the default does not change.

**A logo that is too large.** A logo may be at most 1200 pixels per side and 192 KB. If it is larger, the app scales it down. If it is still too large after that, the app says so and the old logo stays. A photo is sometimes kept as JPEG to stay within the limit.

**An empty logo box.** In *Header and footer*, click *Choose logo* to add a logo to this project. Choose *Image* to use a stamp or a second logo just for this report.

**A large logo takes space.** The logo keeps its proportions and fits inside its box. With *Large*, fewer tasks may fit on a page. Drag the divider to give a wide logo more room.

**The bottom margin.** Every page keeps the small credit *Made with Open Planner Studio by OpenAEC Foundation*, even when you use your own logo.

**Other programs read the address.** The app keeps the address, phone, e-mail and website as the ordinary IFC address of the organisation. An IFC file from another program with such an address therefore also shows that address in the project settings. The logo is only for Open Planner Studio.

## See also

- [New project and Project settings](docs://ref-projectinfo): all fields of the form.
- [Making and printing a report](docs://howto-rapport-maken-en-afdrukken): the steps of the Gantt chart.
- [App settings](docs://ref-instellingen): the *House style* group.

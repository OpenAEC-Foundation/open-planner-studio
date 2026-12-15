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
5. Open the *Report* tab and choose the *Header and footer* step. Choose the *Logo position* and the *Logo size* there.
6. Click *Export PDF*.

For an existing project, open *Settings › Project › Project settings*. In the *House style: logo and contact details* block, click *Use the app default* and then *Apply*. If you updated the house style in a project and want it for every new project from now on, click *Make this the app default*.

## Pitfalls and what the app does

**A change only affects that project.** If you change the default house style, existing projects stay as they were. If you change the house style in a project, the default does not change.

**A logo that is too large.** A logo may be at most 1200 pixels per side and 192 KB. If it is larger, the app scales it down. If it is still too large after that, the app says so and the old logo stays. A photo is sometimes kept as JPEG to stay within the limit.

**No logo, no choice.** The *Logo position* and *Logo size* choices only appear when the project has a logo.

**A large logo makes the header taller.** With *Large* the page header grows taller, so slightly fewer rows fit on a page. A wide logo takes at most 40% of the header width.

**The name Open Planner Studio disappears.** A logo on the right takes the place of *Open Planner Studio* in the header. Contact details take that place in the footer.

**Other programs read the address.** The app keeps the address, phone, e-mail and website as the ordinary IFC address of the organisation. An IFC file from another program with such an address therefore also shows that address in the project settings. The logo is only for Open Planner Studio.

## See also

- [New project and Project settings](docs://ref-projectinfo): all fields of the form.
- [Making and printing a report](docs://howto-rapport-maken-en-afdrukken): the steps of the Gantt chart.
- [App settings](docs://ref-instellingen): the *House style* group.

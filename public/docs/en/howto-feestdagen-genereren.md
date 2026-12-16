# Generating holidays and the construction holiday

Goal: have the holidays of a country, and possibly the construction holiday, filled into a calendar, and add a day or period off of your own where needed.

## When you need this

Without holidays the app simply plans work on Christmas or King's Day. A new project already gets the Dutch holidays, as long as *Construction mode* is on. You generate again if you need another country or region, if you want to include the construction holiday, or if your project falls outside the years for which holidays were created. Those years matter: to the app a day outside them is simply a work day. How the app takes a holiday into account when counting, you can read in [Calendar windows](docs://ref-kalenders).

The **construction holiday** (*bouwvak*) is the collective holiday in the Dutch building industry, three weeks in summer. In the app it is off by default.

## Steps

### Generating holidays

1. Choose *Planning › Calendar › Calendar* and pick on the left the calendar the holidays must go into.
2. Click *Generate holidays…*. Under the button a block with the choices opens.
3. Choose the *Country*: Netherlands, Germany, Belgium, France, United Kingdom, Austria, Switzerland, United States, Canada, Bolivia, Mexico, Spain, Italy, Poland, Portugal, Czechia, Sweden, Denmark, Norway, Finland, or *No holidays*. For a number of countries a *Region* list appears as well, for example a federal state in Germany. *National* leaves only the holidays that apply everywhere.
4. For the Netherlands, choose the *Construction holiday*: *None* (default), *North*, *Central* or *South*. The construction holiday appears as one period in the list, for example *Bouwvak (Noord)*, three weeks from Monday to Friday. You only see this choice if *Construction mode* is on.
5. Under the choices is a summary, such as *21 holidays, 2026–2028*. Click it to see the dates.
6. Click *Generate*. The *Holidays* list is now filled.
7. Click *Apply*. The app recalculates the schedule right away.

For the Netherlands the app puts Nieuwjaar, Goede Vrijdag, Pasen (two days), Koningsdag, Hemelvaart, Pinksteren (two days) and Kerst (25 and 26 December) in the list each year (New Year's Day, Good Friday, Easter, King's Day, Ascension Day, Whitsun and Christmas). If King's Day falls on a Sunday, it is on 26 April. Bevrijdingsdag (Liberation Day) is only in the list in lustrum years, such as 2025 and 2030.

For the United States the app puts the 11 federal holidays in the list each year: New Year's Day, Martin Luther King Jr. Day, Washington's Birthday (Presidents' Day), Memorial Day, Juneteenth (from 2021), Independence Day, Labor Day, Columbus Day, Veterans Day, Thanksgiving Day and Christmas Day. If a fixed date falls on a Saturday, the day off is the Friday before; on a Sunday, it is the Monday after. So in 2026 Independence Day is on Friday 3 July. This is the rule for federal employees. Private companies do not have to follow it, and not every company gives all 11 days off; Columbus Day and Veterans Day in particular are often worked. Check the list with your client or union agreement and remove the days your project works. State holidays and Inauguration Day (only in the Washington DC area) are not included; add them yourself as a day off if your project needs them.

For Canada, choose a province or territory to use its general public holidays. Choose *Federal* for the federal holidays. For federal weekend holidays, the app uses the next available weekday, with separate days for Christmas and Boxing Day. The regional calendars use the holiday dates. Edit the list to reflect substitute days under your work schedule, local days off and collective agreements. Québec uses Good Friday. If your project takes Easter Monday off instead, change the date in the list.

For Bolivia, *National* lists the nationwide public holidays. Choose *La Paz*, *Potosí*, or *Santa Cruz* to add the public holidays of that department. In Potosí, for example, the list includes 10 November 2026. The generator uses the recurring rules and includes the known temporary changes for 2026, such as the move from 22 to 23 January. Check the local dates for other years and departments and edit the list where needed.

For Mexico, *National* lists the mandatory rest days of the Federal Labour Law (LFT, article 74): 1 January, the first Monday of February, the third Monday of March, 1 May, 16 September, the third Monday of November and 25 December. It adds 1 October in the years of the presidential handover (2024, 2030, …) and the Sunday of the federal election (2027, 2030, …). Choose *Obra: LFT + días de costumbre* to also add the days the construction sector usually takes off: Holy Thursday, Good Friday, 3 May (Día de la Santa Cruz), 2 November and 12 December. Local election days and days off agreed in a collective agreement are not included: add them yourself.

For Spain, Italy, Poland, Portugal, Czechia, Sweden, Denmark, Norway and Finland, the app lists national public holidays in the country's own language. Add any regional holidays your project needs, such as holidays in Spain's autonomous communities and Italian patron saints' days.

- **Spain.** Adjust the dates when an autonomous community moves a national public holiday. In the Madrid region, for example, Monday 2 November and Monday 7 December 2026 are days off. Change the generated dates of 1 November and 6 December accordingly.
- **Poland.** If a public holiday falls on a Saturday that is normally a day off, add the replacement day off your employer designates for that period.
- **Sweden and Finland.** Midsummer Day (Midsommardagen and Juhannuspäivä) falls on the Saturday from 20 to 26 June. All Saints' Day (Alla helgons dag and Pyhäinpäivä) falls on the Saturday from 31 October to 6 November. If your work arrangements give you Swedish Midsummer Eve (Midsommarafton) off, add that Friday yourself.
- **Denmark.** Store bededag (Great Prayer Day) appears through 2023. Add Grundlovsdag (Constitution Day, 5 June) yourself if your project takes the full day off.

The years follow the project period: from the year before the start date through the year after the later of the entered end date and the last calculated project end. If both are missing, up to three years after the start year. This also applies to *Generate holidays…* and *Regenerate* in the *Resource calendar* window. If you have changed tasks, press **Calculate** (F5) first to use their new end. You adjust the start and entered end date under *Settings › Project › Project settings*.

### Regenerating after a new project period

If your project shifts, or gets a later end date, the holidays no longer cover the new years. The app says so in the *Calendars* window, for example *Holidays cover 2025–2028; regenerate through 2030?* Then click *Regenerate*. The app uses the same choices as last time (country, region, construction holiday) for the years of the project. If the list differs from the previously generated list, the app asks before replacing the days off. Choose *Cancel* to keep your edited list. Then click *Apply*. The message about the years only appears for a calendar whose holidays were generated earlier.

### Adding a day or period off of your own

1. In the *Calendars* window, click *Add holiday*. At the bottom of the list a new row appears, with today's date under *From*.
2. Fill in the *Description*, for example *Company outing*.
3. Adjust *From*. Leave *Until* empty for one day, or fill in the last day off for a period, for example for a winter break.
4. Click *Apply*.

With the bin behind a row you remove a holiday.

### Removing all holidays

Choose *No holidays* under *Country* and click *Generate*. The list is then empty.

## Pitfalls and what the app does then

**Generating replaces the whole list.** The days you added yourself disappear too. Add them again afterwards.

**Goede Vrijdag is included.** If your company works on Good Friday, or on Liberation Day in a lustrum year, remove that row with the bin.

**The construction holiday dates are advisory dates.** The app knows them for 2025 up to and including 2028; for other years it makes a rough estimate. With a construction holiday chosen it therefore says *Advisory dates — verify with Bouwend Nederland*. Adjust the period in the list if needed.

**An invalid row.** A row without a valid *From*, an *Until* that lies before *From* or an unreadable date gets a red message, for example *The end date is before the start date.* *Apply* is disabled until you fix it.

**With a new project.** The *New project* window has the same choices under *Holiday set*. With *Custom…* you start without holidays; after creating, the *Calendars* window opens so that you can fill them in yourself.

## See also

- [Creating and assigning a calendar](docs://howto-kalender-maken-en-toewijzen): making a calendar of your own to put holidays in.
- [Calendar windows](docs://ref-kalenders): all fields of the calendar windows.
- [New project and Project settings](docs://ref-projectinfo): the holiday set for a new project.
- [6 New Terraced Houses, De Akkers](examples://showcase-rijwoningen-de-akkers.ifc): besides the holidays, the project calendar has a period off *Frost delay, foundations*.

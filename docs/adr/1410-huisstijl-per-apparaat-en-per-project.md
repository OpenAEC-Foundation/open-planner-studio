# Huisstijl: een standaard per apparaat en een kopie per project

Een rapport toont het logo en de contactgegevens van het bedrijf dat de planning maakt (#1604, besluiten eigenaar).
De huisstijl is *Bedrijf* (`Project.company`), de contactgegevens (`Project.contact`: adresregels, postcode, plaats,
land, telefoon, e-mail, website) en het logo (`Project.logo`).

- **Twee plekken, één richting.** De standaard staat in de app-instellingen op dit apparaat (`ui.houseStyle`, sleutel
  `ops-houseStyle`, groep *Huisstijl*). Een nieuw project krijgt bij *Aanmaken* een kopie (`createNewProject`); vanaf
  dan hoort de huisstijl bij het project en reist hij mee in het bestand. Een wijziging in het project verandert de
  standaard niet en omgekeerd. Twee knoppen in *Projectinstellingen* verbinden ze bewust: *Standaard van de app
  gebruiken* zet de standaard in het concept, *Als standaard van de app instellen* schrijft het concept naar de
  instelling. Alleen bij een nieuw project, nooit bij openen: een bestand van een collega houdt zijn eigen huisstijl.
- **Een gewone app-instelling.** `ops-houseStyle` staat in `HOST_PERSISTED_KEYS`, zoals elke instelling uit het
  register (`check-site-host-preferences.ts` K1): ingebed bewaart de host de standaard voor de gebruiker, zoals hij
  de rapportinstellingen bewaart. Een logo maakt die waarde tot ongeveer 260 KB groot; dat is de prijs van één regel
  voor alle instellingen.
- **Het adres is het gewone IFC-adres.** STEP bewaart de contactgegevens als `IfcPostalAddress` (adresregels, plaats,
  postcode, land) en `IfcTelecomAddress` (telefoon, e-mail, website) in `Addresses` van de `IfcOrganization` van de
  eigenaar. Zo leest een ander programma ze, en toont de app het adres uit een vreemd bestand. De lezer neemt de eerste
  postale en de eerste telecomregel, ook in de vorm van IFC2X3 (zonder `MessagingIDs`); een postbus of regio leest
  hij niet. Zonder contactgegevens blijft de organisatie `IFCORGANIZATION($,'…',$,$,$)` en is het bestand bytegelijk
  aan dat van vóór #1604.
- **Het logo in `OPS_ProjectSettings`.** IFC kent geen plek voor een bedrijfslogo die andere programma's lezen
  (`IfcImageTexture`/`IfcBlobTexture` horen bij een vorm). Het logo staat daarom als `LogoFormat` (`image/png` of
  `image/jpeg`) en `LogoData` (base64 als `IFCTEXT`) in de eigen pset. Alleen PNG en JPEG: die tekenen canvas, SVG en
  vector-PDF (pdf-lib `embedPng`/`embedJpg`) gelijk. Een SVG of ander beeld zet de import om naar PNG (een foto die
  daarna te groot blijft naar JPEG), met hoogstens 1200 pixels per zijde en 196.608 bytes; de lezer aanvaardt geen
  groter of onleesbaar logo. Een SVG bewaren zou in de vector-PDF een eigen vertaling vragen en tekent in de drie
  renderers niet zeker gelijk.
- **IFCX 1.4.0.** De velden `contact` en `logo` staan in `openaec::ops::document` vanaf profielversie `1.4.0`. Een
  document zonder huisstijl houdt het oude documentschema en de oude versie, zodat bestaande IFCX-bestanden bytegelijk
  blijven (`DOCUMENT_VALUE_WITHOUT_HOUSE_STYLE` in `nodes.ts`, zoals de kostenverdeling in `1.3.0`).
- **Het rapport leest het project.** De stap *Kop en voet* van de Gantt-afdruk laat bedrijf, auteur, logo en
  contact uit het project zien. *Huisstijl bewerken* opent de projectinstellingen. De vakken voor het logo en de
  contactgegevens en de grootte van het logo zijn rapportkeuzes op dit apparaat (ADR 0236).
- **Overnemen zonder documentwissel.** *Huisstijl overnemen* leest een IFC- of IFCX-project via het gewone
  formaatregister. De gewone IFC-lezer kan ook planningen lezen met instantienummers boven de grens
  voor bewaakte opslag. Herkent deze lezer een gebouwmodel, dan haalt de byteslezer de planning eruit,
  ook als het openen van zo'n model als document uitstaat. Alleen het bedrijf, het logo en het
  contact gaan naar het voorbeeld. Na bevestiging vervangt
  de nieuwe huisstijl de bestaande als geheel. *Projectinstellingen* werkt in het formulier tot *Toepassen*.
  Vanuit *Rapport* gaat dezelfde wijziging in één stap via `setProject`. De auteur, het opslagdoel, de bron van
  het huidige document en de standaard voor nieuwe projecten blijven ongemoeid.

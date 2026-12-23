# Planningen uit andere programma’s

Zes van deze bestanden zijn met de hand samengesteld voor de importproef. Ze vallen onder de projectlicentie. De kop, paden, taken en modelgegevens zijn fictief.

- `werkpakketten.ifcx` bevat een hoofdtaak, twee deeltaken en een relatie zonder werkplan. Eén taak heeft twee verschillende namen. De taak met het label Stellen loopt van zaterdag tot maandag en heeft alleen een volgnummer in het OPS-taakattribuut. De proef leest haar ook zonder dat volgnummer.
- `gevel.ifcx` bevat een project, gebouw, muur en raam met twee werkplannen. Het gekozen werkplan verwijst naar de tweede kalender. De twee taakpaden dragen dezelfde UUID. De eerste taak heeft een planningskoppeling en een inspectiekoppeling. Een ploeg, toewijzing en baseline horen bij de planning.
- `uitbreidingen.ifcx` bevat op twee taakpaden een extra veld en een onbekend planningsattribuut.
- `oud-attribuut.ifcx` bevat alleen de oude attribuutnaam en een label.
- `ongeldig-veld.ifcx` heeft een bekende startdatum die niet bestaat.
- `heiwerk.ifcx` is het voorbeeld `examples/heiwerk.ifcx` uit [ifcx-schema](https://github.com/OpenAEC-Foundation/ifcx-schema) (95d6613): twee taken en een begrotingspost verwijzen naar hetzelfde werk.
- `precieze-taken.ifcx` bevat een eigen documentattribuut en vier taken met precieze tijden. De gedeelde einddatum is bij drie taken aangepast. De laatste taak stond al op handmatig. Twee kinderen hebben hetzelfde interne id en twee hebben een expliciete plaats.

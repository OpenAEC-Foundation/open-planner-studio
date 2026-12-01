# #1326 T2c — escapeXml-varianten consolideren

Batch T2c van de doorlopende architectuur-entropy-reductie (issue #1326). Deze PR doet één
consolidatie: de drie lokale XML-escape-varianten in `src/services/` gaan naar één canonieke
set helpers in `src/services/xmlInterchange.ts`.

## Wat er was

Drie modules escapeerden XML met eigen, minimale kopieën van dezelfde replace-keten:

- `src/services/xmlInterchange.ts` — `escapeXml` (5 entities: `& < > " '`), de volledige variant.
- `src/services/xlsx/xmlText.ts` — `escapeXmlText` (`& < >`, met pre-pass `escapeXStringSpecials`
  voor controlekarakters als `_xHHHH_`) en `escapeXmlAttr` (daarbij `"` en `'`).
- `src/services/pdf/svgDraw2d.ts` — lokale `esc` (`& < >`) en `escAttr` (`esc` + `&quot;`).

## Wat er is veranderd

- `xmlInterchange.ts` houdt één canonieke drie-entity-implementatie `escapeXmlText` (`& < >`,
  elementtekst) en daarop gebouwd één vijf-entity-implementatie (5 entities: `& < > \" '`),
  geëxporteerd onder beide namen `escapeXml` en `escapeXmlAttr` — één implementatie, twee API-namen.
- `xlsx/xmlText.ts` houdt zijn exported `escapeXmlText`/`escapeXmlAttr` (callers in
  `writeProgressXlsx.ts`, de barrel `xlsx/index.ts` en de tests gebruiken die namen), maar de
  entity-keten is vervangen door delegatie naar `xmlInterchange`, geïmporteerd met alias
  (`escapeXmlTextEntities` / `escapeXmlAttrEntities`) vanwege het naamsconflict. De pre-pass
  `escapeXStringSpecials` (controlekarakters → `_xHHHH_`, letterlijke `_x…_` zelf escapen) blijft
  behouden en draait vóór het entity-gedeelte, exact als voorheen.
- `pdf/svgDraw2d.ts` verloor de lokale `esc`/`escAttr`; de call sites in `paintAttrs` en `opToSvg`
  gebruiken nu `escapeXmlText`/`escapeXmlAttr` uit `xmlInterchange`.

## Gedragsregel

Geen outputwijziging, met één opzettelijke uitzondering: de pdf-`escAttr` escapt nu ook `'` als
`&apos;` (voorheen alleen `&quot;`). Dat is valide XML en semantisch gelijk aan `escapeXml`;
zichtbaar wordt het alleen als een fill/stroke-string een apostrof bevat. De xlsx-varianten zijn
byte-identiek aan de oude uitvoer (pre-pass + 3, resp. 5 entities in dezelfde volgorde).

## Grep-controle

`grep -rn "replace(/&/g" src/services` treft na de Änderung alleen nog `xmlInterchange.ts`
(de canonieke definities). De en enige `escapeXml*`-definities in `src/services` zijn de drie
canonieke in `xmlInterchange.ts` plus de twee pre-pass-wrappers in `xlsx/xmlText.ts`.

## Verificatie

- `npm run typecheck` — groen (exit 0)
- `npm run lint:fast` — groen (exit 0)
- `node scripts/verify-comments.mjs` — groen (exit 0; geen nieuwe commentaarregels)
- `npm run verify:cycles` — groen (exit 0; de nieuwe import van `xmlInterchange` uit `xlsx/xmlText` en `pdf/svgDraw2d` introduceert geen cycle)
- Gerichte checks (`bash tests/planning/run.sh check-<naam>.ts`), alle `EINDOORDEEL planningssuite: GROEN`:
  `check-xlsx-primitives` (pre-pass `_xHHHH_` en round-trips), `check-progress-xlsx-writer`,
  `check-progress-import-xlsx`, `check-xml-export-text`, `check-report-svg`, `check-print-report`,
  `check-mspdi-baseline-export`

## Resultaat

- Branch `chore/1326-t2c-escape-xml`, implementatie-commit `1c138ab64dfb47a03dc675a8686b498fba581caf` (de code-revisie; de branch-head wijkt daarvan alleen af in dit rapport)
- Draft PR: https://github.com/OpenAEC-Foundation/open-planner-studio/pull/1454

## Bestanden

- `src/services/xmlInterchange.ts` — enige entity-implementaties: `escapeXmlText` (3 entities) + vijf-entity export als `escapeXml`/`escapeXmlAttr`
- `src/services/xlsx/xmlText.ts` — delegatie met alias-import, pre-pass behouden
- `src/services/pdf/svgDraw2d.ts` — lokale `esc`/`escAttr` verwijderd, call sites gemigreerd
- `docs/onderhoudbaarheid/1326/t2c-escape-xml.md` — dit rapport

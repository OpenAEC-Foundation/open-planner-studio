# T8 — Implementatie V1-V2 (STEP-tokenizer dedup)

**Issue:** #1326 (doorlopende architectuur-entropy-reductie) · **Taak:** T8, batch V1-V2
**Branch:** `chore/1326-t8-impl` (gebaseerd op `chore/1326-architectuur-entropy`)
**Design-doc:** `docs/onderhoudbaarheid/1326/t8-ifc-tokenizer-design.md` (branch `chore/1326-t8-ifc-design`, PR #1457) — alleen de laag-risico voorstellen V1 en V2 geïmplementeerd; V3+ (lossCheck-alias, splitArgs, skipQuotedOrComment, char-classes, worker-runners) is expres buiten deze batch.

## V1 — FNV/model-type-tabel naar één canonieke plek

De exacte FNV-1a-tabel over `IFC_BUILDING_MODEL_TYPES` stond gedupliceerd in
`src/services/ifc/stepFileGrammar.ts:40-48` en `src/services/ifc/foreign/targetModelScan.ts:46-54`.

**Wijziging:** nieuwe module `src/services/ifc/stepModelTypes.ts` (naast de script-gegenereerde
`ifcBuildingModelTypes.ts`, dus zelf handgeschreven en niet gegenereerd) exporteert:

- `MODEL_TYPE_FNV_OFFSET` (`0x811c9dc5`) en `MODEL_TYPE_FNV_PRIME` (`0x01000193`) — identieke constants;
- `MODEL_TYPE_MAX_LENGTH` — identieke `Math.max(...)`-berekening;
- `isModelTypeHash(hash)` — de gedeelde `Uint8Array(1 << 16)` tabel met `hash & 0xffff`-index.

`stepFileGrammar.ts` en `foreign/targetModelScan.ts` importeren deze en houden hun running-hash
logica (`wordHash`/`typeHash`) lokaal — alleen de tabelbouw en constants zijn verplaatst.
De `Set.has`-confirmatie (`IFC_BUILDING_MODEL_TYPES.has(...)`) blijft per laag staan, dus het
gedrag is bit-voor-bit identiek (zelfde hash, zelfde index, zelfde confirmatie).

## V2 — één gedeelde unquote

Drie kopieën van "STEP-token → kale tekst" zijn consolidated tot `unquoteStepToken` in
`src/services/ifc/stepLexical.ts` (de module die al door L1/L2/L3 gedeeld werd; `stepText.ts`
blijft spezialisiert op `decodeStepText`):

```ts
unquoteStepToken(token): trim → apostroffen eraf → '' → ' ; non-quote of lengte < 2 → ''
```

- `foreign/lossCheck.ts`: de lokale `unquote` (:2913) is verwijderd; de 21 aanroepen gaan via
  `import { unquoteStepToken as unquote }` — semantiek exact gelijk (trim + `length >= 2`-check + `''`→`'`).
- `foreign/stepScanner.ts` `StepIndex.#text` (:302-308): de inline unquote is vervangen door
  `unquoteStepToken(t)`; de quote-guard en de `literalText`-conditie (`#literal` → al dan niet
  `decodeStepText`) blijven lokaal, gedrag identiek.
- `ifcReader.ts` `stripQuotes` (:978): de quote-strip delegeert aan `unquoteStepToken`, maar de
  non-quote-passthrough (`'$'`, `'#123'`, `'.ENUM.'` ongewijzigd terug) blijft als lokale
  policy — 76 aanroepen onchangeerd. (Wanneer `s` met `'` start en eindigt, is `trim` een no-op,
  dus de gedeelde unquote is daar exact `slice(1, -1).replace(/''/g, "'")`; het randgeval `s === "'"`
  geeft in beide varianten `''`.)

## Verificatie (lokaal, deze worktree)

- `npm run typecheck` — groen
- `npm run lint:fast` — groen
- `verify:comments` — groen (eerste versie had 4 nieuwe commentaarregels; verwijderd volgens ADR 0001)
- `verify:cycles` — groen (1144 modules, geen circulaire imports; `stepModelTypes` → `ifcBuildingModelTypes` is acyclisch)
- `verify:conventions`, `verify:store-boundaries` — groen
- Gerichte planning-checks (alle GROEN):
  `check-ifc-roundtrip`, `check-document-contract`, `check-ifc-target-model-scan`,
  `check-ifc-lexical-boundaries`, `check-ifc-step-encoding`, `check-ifc-building-model-guard`,
  `check-ifc-foreign-pariteit`, `check-ifc-foreign-herleestoets`, `check-ifc-foreign-telling-verschil`,
  `check-ifc-foreign-strikt`, `check-ifc-foreign-target`, `check-ifc-foreign-open`,
  `check-ifc-document-save`, `check-ifc-element-links`, `check-ifc-foreign-classify`,
  `check-ifc-foreign-preserve`, `check-ifc-foreign-merge-telling`, `check-ifc-foreign-groot`,
  `check-ifc-foreign-grens`, `check-ifc-foreign-eigen-toets`

## Diffstat

```
 src/services/ifc/foreign/lossCheck.ts       |  5 +----
 src/services/ifc/foreign/stepScanner.ts     |  5 +++--
 src/services/ifc/foreign/targetModelScan.ts | 19 ++++++-------------
 src/services/ifc/ifcReader.ts               |  8 +++-----
 src/services/ifc/stepFileGrammar.ts         | 19 +++++--------------
 src/services/ifc/stepLexical.ts             |  8 ++++++++
 src/services/ifc/stepModelTypes.ts          | nieuw
```

Geen worker- of lossCheck-logica gewijzigd buiten de unquote-delegatie; geen publieke API geraakt.

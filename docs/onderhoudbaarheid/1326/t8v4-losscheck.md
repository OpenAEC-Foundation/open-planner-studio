# #1326 T8 V4 — `stepText`-helper + `explain`-dispatch in `lossCheck.ts`

Branch: `chore/1326-t8v4-losscheck` (vanaf `origin/main`), draft-PR: https://github.com/OpenAEC-Foundation/open-planner-studio/pull/1485.
Scope: scan `scan-ifc-laag.md` §12 (regels 139-155)
en design `t8-ifc-tokenizer-design.md` V3-V7 (PR #1457), met de review-voorwaarde: de gedeelde tokenizer moet
**encoded-string modus én legacy literal strings** behouden, met parity-case voor de verschoven apostrof
`'a\S\',b',42`.

## Bevinding (bevestigd op `origin/main`)

`src/services/ifc/foreign/lossCheck.ts` (2932 regels) had:

- 16× het inline patroon `decodeStepText(unquote(...))` (incl. de twee lokale `outDecode`-arrows), plus 4× kale
  `unquote(...)` — samen met een eigen lokale `unquote()` (trim → apostrof-strip → `''`→`'`, non-quote → `''`).
- `foreign/stepScanner.ts` `StepIndex.#text` had dezelfde unquote-stap inline, met de `literal`-modus ernaast.
- 11 `explain*`-functies die via losse if-chains werden aangeroepen vanuit `explainO1` / `explainScope` / de E8-lus.

## Refactor (strakte gedragbehoud)

1. **`src/services/ifc/stepLexical.ts`** — twee gedeelde exports:
   - `unquoteStepToken(token)`: exact de oude `lossCheck.unquote` / `#text`-unquote (trim, quote-guard
     `length >= 2`, `slice(1,-1)`, `replace(/''/g, "'")`, non-quote → `''`).
   - `stepText(token, literal = false)`: `unquoteStepToken` + `literal ? body : decodeStepText(body)`.
     Beide quote-modi blijven expliciet: `literal=true` is de legacy letterlijke string (body ongewijzigd),
     `false` de encoded-string modus (STEP-decode). `stepLexical` importeert `decodeStepText` uit `stepText`
     (leaf-module, geen cyclus — `verify:cycles` groen).
2. **`foreign/stepScanner.ts`** — `#text(i, token)` wordt `stepText(token, this.#literal(i))`: de
   bare-token-beslissing (`#literal`) blijft per call site, exact zoals V2 voorschrijft.
3. **`foreign/lossCheck.ts`** — alle 16 `decodeStepText(unquote(x))`-sites → `stepText(x)` (de twee
   `outDecode`-arrows → `const outDecode = stepText;`), de 4 kale `unquote(x)`-sites → `unquoteStepToken(x)`,
   de lokale `unquote()` verwijderd. `decodeStepText` is in lossCheck niet meer direct nodig.
4. **Dispatch-tables voor de `explain*`-familie**:
   - `O1_EXPLAIN: Record<'provenance'|'members'|'field'|'relation'|'scope', O1Explainer>` — `explainO1` routeert
     via de tabel (`provenance`, `members`, `field`, `relation`, `scope`); evaluationvolgorde en de
     `!== undefined` / truthy-semantiek per route ongewijzigd.
   - `PROJECT_EXPLAIN` (`codes`/`activeBaseline`/`mapGrowth`) + `PROJECT_EXPLAIN_ORDER` — de project-branch van
     `explainScope` loopt de tabel in vaste volgorde af (eerste met een regel wint); de E8-lus gebruikt dezelfde
     tabel als `some(... === false)`-check (zelfde short-circuit-volgorde als de oude `||`-keten).

## Parity-check (review-voorwaarde)

`tests/planning/check-ifc-step-encoding.ts` (bestaande tokenizer-check) kreeg een parity-blok:

- `'a\S\',b',42`: `stepStringEnd` eindigt de string bij de `'` na `b` (de `\S\`-reeks slikt de `'` erna);
  `stepText("'a\\S\\',b'")` = `a§,b` (0x27+128 = 0xA7), `stepText(..., true)` = `a\S\',b` letterlijk.
- Voor elke token uit `[verschoven-apostrof-token, 'it''s', 'C:\\\\temp\\\\né ''t', '$', '42', hele args, '']`:
  `stepText(tok) === decodeStepText(unquoteStepToken(tok))` (encoded parity) en
  `stepText(tok, true) === unquoteStepToken(tok)` (legacy literal parity); non-quote/`undefined` → `''`.

## Verificatie

- Baseline vóór ingreep: `check-ifc-step-encoding`, `check-ifc-lexical-boundaries`, `check-ifc-foreign-pariteit`,
  `check-ifc-foreign-telling-verschil` groen.
- Na ingreep: zie "Gates" hieronder.

## Gates (resultaten op de finale commit)

- `flock /tmp/ops-zwaar.lock npm run typecheck` — exit 0, 0 errors (src + tests).
- `npm run verify:comments` — OK, geen nieuw commentaar in 4 gewijzigde bestanden (ADR 0001; de eerste
  versie had 9 nieuwe docblock-regels, die zijn verwijderd).
- `npm run verify:cycles` — OK, geen circulaire imports in 1144 modules (nieuwe edge `stepLexical → stepText`
  is naar een leaf).
- `npm run verify:conventions` / `verify:store-boundaries` — OK.
- eslint op de 4 geraakte bestanden — 0 errors.
- Gerichte planning-checks (direct, licht) — GROEN (exit 0, 0 XX):
  `check-ifc-step-encoding` (54 checks, incl. de nieuwe parity-cases), `check-ifc-lexical-boundaries`,
  `check-ifc-foreign-pariteit` (428 checks; 47 eigen bestanden byte-gelijk aan main), 
  `check-ifc-foreign-telling-verschil`, `check-ifc-foreign-strikt` (786), `check-ifc-foreign-preserve`,
  `check-ifc-foreign-herleestoets`, `check-ifc-roundtrip`, `check-ifc-target-model-scan`,
  `check-ifc-foreign-merge-telling`, `check-ifc-foreign-open`, `check-ifc-foreign-target`,
  `check-ifc-source-slots`, `check-ifc-slotsoorten`, `check-ifc-arity`, `check-ifc-legacy-arity`.
- CI doet de rest (volledige `verify` + volledige planningssuite).

## Wat bewust níet is meegenomen

- `ifcReader.stripQuotes` houdt zijn pass-through voor bare tokens (V2: per call site verschillend) — buiten
  scope van V4.
- De worker-runner-skelet-dedup (V7) is een aparte taak (t8v3-worker loopt in een child).

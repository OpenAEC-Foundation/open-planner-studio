# Scan utils-duplicaten — src/utils/ en src/types/

Scope: `src/utils/` (70 bestanden) en `src/types/` (14 bestanden), worktree `chore/1326-architectuur-entropy`.
Methode: per functienaam grep over alle bestanden (`export (function|const|class)`), plus patronen (`Math.min/max`-clamps, `padStart`, `slice(0, 10)`, `split('/').pop()`, `replace(',', '.')`, `supportedLocalesOf`, `JSON.stringify`-vergelijkingen, `throw new` vs `{ok:false}`), en daarna elke bevinding geverifieerd door de code te lezen. Callers geteld over de hele `src/` (exclusief de definitie zelf). Triviale re-exports zijn genegeerd.

## Bevindingen

### 1. `pad2` / ymd-padding in vier kopieën — ernst: middel — [BEVESTIGD]
- `src/utils/dateUtils.ts:19` — `const pad2 = (n) => (n < 10 ? '0' + n : String(n))`, gebruikt in `formatDate` (:24) en `localTodayIso` (:30). Niet geëxporteerd.
- `src/utils/displayTime.ts:5-7` — identieke `function pad2(n)`, gebruikt in `formatClock` (:17, :19) en `formatAxisClock` (:30).
- `src/utils/shiftPresets.ts:77` — `const pad = (h) => String(h).padStart(2, '0')`, gebruikt in `presetDescription` (:79).
- `src/utils/displayDate.ts:7` — inline `${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}` in `existingIsoDate`, semantisch gelijk aan `formatDate`/`localTodayIso` (dateUtils.ts:21-31; `formatDate` heeft 113 refs, `localTodayIso` 68 refs — die twee zijn canoniek).
- **Refactorvoorstel:** exporteer `pad2` (en evt. `isoYmd(y, m, d)`) uit `dateUtils.ts`; `displayTime.ts`, `shiftPresets.ts` en `displayDate.ts` importeren het. Canoniek is `dateUtils.ts` omdat `formatDate`/`localTodayIso` daar al de ISO-standaard dragen.

### 2. Clamp-logica versnipperd, geen gedeelde `clamp()` — ernst: middel — [BEVESTIGD]
- `src/utils/settingParsers.ts:9-17` — `parseClampedInt`/`parseClampedNumber` met `Math.min(max, Math.max(min, …))` (15 resp. 2 refs).
- `src/utils/ganttViewport.ts` — 5 inline clamps: :36 `Math.max(0.5, Math.min(maxZoom, requestedZoom))`, :56 en :62 **identiek** `const clampedRatio = Math.max(0, Math.min(1, ratio))` (in `computeSplitPaneWidths` en `splitPanePrimaryWidthCss`), :134 en :253 zoom-clamps. `clampGanttScroll` (:225-228) doet `Math.min(x, maxScrollX)` per as.
- `src/utils/effectiveWorkTime.ts:30` — `Math.min(Math.max(NOON, startMin), endMin - gap)`.
- `src/utils/collections.ts` heeft wel `minOf`/`maxOf` (12/7 refs) maar geen `clamp`.
- **Refactorvoorstel:** voeg `export function clamp(v, min, max)` toe aan `collections.ts`; `settingParsers.ts` en `ganttViewport.ts` (m.n. de dubbele `clampedRatio` op :56/:62) gebruiken het. Canoniek: `collections.ts`, want `minOf`/`maxOf` staan daar al.

### 3. `basename` gedupliceerd als inline `split('/').pop()` — ernst: middel — [BEVESTIGD]
- `src/utils/filePath.ts:1-3` — `basename(path) = path.split(/[\\/]/).pop() || path` (40 refs, canoniek; o.a. `documents.ts:3`).
- `src/utils/devOpenLink.ts:27` en `:41` — `raw.split('/').pop()!`; `devOpenLink.ts:44` — `filePath.split(/[\\/]/).pop()` (zelfde regex als basename, maar zonder `|| path`-fallback en mét non-null assertion).
- **Refactorvoorstel:** `devOpenLink.ts` importeert `basename` uit `filePath.ts` (3 plekken). Canoniek: `filePath.ts` — breedst gebruikt en behandelt backslash.

### 4. Locale-formatter met fallback in drie Varianten — ernst: middel — [BEVESTIGD] (deel) / [VERMOED] (deel)
- `src/utils/monthLabel.ts:1-10` — `gregorianDateFormat(locale, opts)`: `locale.split('-u-')[0] || 'en'`, `supportedLocalesOf` check, `-u-ca-gregory-nu-latn`, try/catch-fallback naar `'en'` (7 refs, o.a. `datePickerMonth.ts:2`).
- `src/utils/displayTime.ts:33-41` — `formatLocalDateTime` herhaalt exact dit patroon (`locale.split('-u-')[0] || 'en'`, `new Intl.DateTimeFormat(`${base}-u-ca-gregory-nu-latn`, …)`, catch → `'en-u-ca-gregory-nu-latn'`).
- `src/utils/reportNumber.ts:4-22` — `intlFormatter(locale, signed)` met eigen cache + `supportedLocalesOf` + `-u-nu-latn` fallback; `src/utils/decimalInput.ts:19-35` — `formatDecimalInput` heeft opnieuw een eigen `smallFormatters`-cache met identiek `supportedLocalesOf`-fallback-patroon.
- **Refactorvoorstel:** één gedeelde helper `intlFormatterCached(locale, options)` (bijv. in `monthLabel.ts` of nieuwe `intl.ts`); `displayTime.formatLocalDateTime` gebruikt `gregorianDateFormat`; `reportNumber`/`decimalInput` delen één cache-helper. Canoniek: `monthLabel.ts` (reeds de gedeelde gregorian-helper).

### 5. `MS_PER_DAY` vs inline `86400000` — ernst: laag — [BEVESTIGD]
- `src/utils/dateUtils.ts:9` — `export const MS_PER_DAY = 86_400_000` (gebruikt in `utcDayStart`/`utcDayIndex`, `taskDates.ts:3`).
- `src/utils/dateUtils.ts:60` (`diffCalendarDays`, 23 refs) — lokale `const msPerDay = 86400000`; `dateUtils.ts:133` (`getWeekNumber`) en `:158` (`getWeekNumberFor`) — inline `86400000`.
- **Refactorvoorstel:** vervang de drie inline constanten door `MS_PER_DAY`. Canoniek: `dateUtils.ts:9`.

### 6. Curried parser-wrappers dubbelop — ernst: laag — [BEVESTIGD]
- `src/utils/settingsRegistry.ts:42-48` — lokale `parseEnum(allowed)` en `parseClampedInt(min, max)` die 1:1 delegeren naar `settingParsers.ts` (`parseEnumValue`, `clampedInt`); gebruikt op :106-115.
- `src/utils/reportSettings.ts:3,241-352` — importeert `parseClampedInt`/`parseClampedNumber` direct uit `settingParsers.ts` en roept met `(raw, min, max)` aan (15 resp. 2 refs voor de raw-varianten; `parseEnum` 22 refs, `parseBoolean` 55 refs).
- **Refactorvoorstel:** voeg curried factories `clampedIntParser(min,max)` / `enumParser(allowed)` toe aan `settingParsers.ts`; verwijder de lokale wrappers in `settingsRegistry.ts`. Canoniek: `settingParsers.ts` — daar staan alle parse-primitieven.

### 7. Comma→punt parsing in vijf kopieën — ernst: laag — [BEVESTIGD]
- `src/utils/durationFormat.ts:19` — `num = (text) => Number(text.replace(',', '.'))`
- `src/utils/decimalInput.ts:8` en `:15` — `Number(trimmed.replace(',', '.'))` (in `parsePositiveDecimal`/`parseNonNegativeDecimal`)
- `src/utils/lagFormat.ts:32` — `parseFloat(m[1].replace(',', '.'))`
- `src/utils/taskDurationInput.ts:42` — `toNumber = (text) => Number(text.replace(',', '.'))`
- **Refactorvoorstel:** één `parseDecimalFlexible(text): number` (bijv. in `guards.ts` of `numberChoice.ts`); alle vijf ipv. Canoniek: `decimalInput.ts` is thematisch het dichtstbij, maar `guards.ts` is de neutrale helper-locatie.

### 8. Dag-deel uit ISO-string: `slice(0, 10)` / regex op 8+ plekken — ernst: laag — [VERMOED]
- `slice(0, 10)`: `displayDate.ts:34`, `taskDates.ts:42-43` en `:68`, `calendarDaySpan.ts:29`, `statusDateTime.ts:10`, `types/baseline.ts:123-124`, `qaScenes.ts:267-268`.
- Regex-varianten: `statusDateTime.ts:5` (`/^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/`), `statusDateTime.ts:14`, `holidayRange.ts:3` (`ISO_DATE_ONLY`), `dateUtils.ts:2`, `displayDate.ts:35`.
- **Refactorvoorstel:** voeg `dayOf(iso: string): string` (en evt. `timeOfDayMinutes(iso)`) toe aan `dateUtils.ts`; vervang de `slice(0,10)`-aanroepen. Canoniek: `dateUtils.ts`.

### 9. `JSON.stringify`-vergelijking ipv `sameValue` — ernst: laag — [VERMOED]
- `src/utils/settingsStore.ts:443` — `stored.map(l => l.id).join('\n') !== merged.map(l => l.id).join('\n')`
- `src/utils/settingsStore.ts:460` — `JSON.stringify(await loadStoredLayouts()) !== JSON.stringify(normalizeLayouts(next))`
- `src/utils/sameValue.ts:1-19` — deep-equal met 80 refs (de canonieke equal in deze scope).
- **Refactorvoorstel:** gebruik `sameValue(...)` op :460 (key-volgorde-onafhankelijk, NaN-veilig). Canoniek: `sameValue.ts`.

### 10. Strip-extension inline vs `extensionOf` — ernst: laag — [VERMOED]
- `src/utils/documents.ts:34` — `basename(filePath).replace(/\.[^.]+$/, '')`
- `src/utils/filePath.ts:15-17` — `extensionOf(name) = name.split('.').pop()?.toLowerCase() ?? ''` (17 refs)
- **Refactorvoorstel:** voeg `stripExtension(path)` toe aan `filePath.ts` (next to `basename`/`extensionOf`); `documents.ts:34` gebruikt het. Canoniek: `filePath.ts`.

### 11. Twee error-kanalen naast elkaar — ernst: laag — [VERMOED]
- Custom Error-subclasses: `settingsStore.ts:86` (`SettingsUnreadableError`, 4 refs), `settingsStore.ts:93` (`LayoutsNotSavedError`, 5 refs), `idb.ts:62` (`IndexedDbUpgradeBlockedError`).
- Plain `throw new Error(...)` met string uit result: `devBridge.ts:110` (`throw new Error(parsed.error)`), plus `devBridge.ts:131-161` en `helpArticleRegistry.ts:27-28,73` gebruiken een `{ ok: true/false, error }` result-pattern.
- **Refactorvoorstel:** geen code-duplicaat, maar inconsistentie: kies voor parse/validatie-fouten het `{ok:false}`-pattern (al in devBridge/helpArticleRegistry) en reserveer Error-subclasses voor storage-fouten. Canoniek: het result-pattern voor parse-fouten.

### 12. Date-diff paar `diffCalendarDays`/`diffDays` — ernst: laag — [BEVESTIGD] (acceptabel, melding)
- `src/utils/dateUtils.ts:59-62` (`diffCalendarDays`, Date→Date, 23 refs) en `:125-127` (`diffDays`, string→string, 18 refs, wrapper). `addMonthsClamped` (`datePickerMonth.ts:25-27`, 4 refs) is evenzo een string-wrapper rond `addCalendarMonths` (`dateUtils.ts:92-97`, 7 refs). Dit zijn bewuste type-adapters, geen duplicaten — wel opletten dat de wrapper-laag in `dateUtils` blijft en niet elders wordt nagebootst.

### 13. Mogelijk dode code — ernst: laag — [VERMOED]
- `src/utils/ganttViewport.ts:50-59` — `computeSplitPaneWidths` heeft **0 callers** in `src/` (naastgelegen `splitPanePrimaryWidthCss` heeft 3 refs, `clampGanttScroll` 2 refs). Verifieer of dit een overgebleven refactor-restant is; zo ja: verwijderen of callers migreren.

### 14. Categorieën die in scope NIET voorkomen — [BEVESTIGD]
- **debounce/throttle:** geen in `src/utils`/`src/types` (wel daarbuiten: `src/hooks/useAutoSave.ts:96-103` throttle, `src/extensions/guideRuntime.ts:110` debounce). Geen duplicaat in scope.
- **sha256/hash-wrappers:** geen in scope; de enige hash-wrapper in de repo is `precomputeSha256` in `src/services/xerSourceArchive.ts` (gebruikt door `src/state/readRecoveryDocument.ts:35`). Geen parallelle implementaties in utils/types.
- **deep clone:** geen wrapper in scope; `structuredClone` wordt direct gebruikt in `src/state/` en `src/services/` — als er behoefte is aan een genormeerde clone, is `structuredClone` zelf de canonieke keuze, geen eigen helper.
- **deep equal:** `sameValue.ts` is de enige implementatie in scope en de canonieke (80 refs) — zie bevinding 9 voor de twee uitzonderingen.

## Samenvatting

In `src/utils` + `src/types` zijn de echte duplicaten: `pad2`/ymd-padding (4 kopieën, dateUtils.ts:19, displayTime.ts:5, shiftPresets.ts:77, displayDate.ts:7), inline `split('/').pop()` ipv `basename` (devOpenLink.ts:27,41,44 vs filePath.ts:1), clamp-logica zonder gedeelde helper (ganttViewport.ts 5× incl. dubbele `clampedRatio`, settingParsers.ts:11,16, effectiveWorkTime.ts:30), het locale-formatter/fallback-patroon (monthLabel.ts:1 vs displayTime.ts:33 vs reportNumber.ts:4 vs decimalInput.ts:19), inline `86400000` vs `MS_PER_DAY` (dateUtils.ts:60,133,158), en comma→punt parsing (5 plekken). Daarnaast laag-ernstige: curried parser-wrappers in settingsRegistry.ts:42-48 vs direct gebruik in reportSettings.ts, `slice(0,10)`/ISO-regex op 8+ plekken, `JSON.stringify`-compare ipv `sameValue` (settingsStore.ts:460), strip-extension inline (documents.ts:34), en twee error-kanalen (throw vs `{ok:false}`). `computeSplitPaneWidths` (ganttViewport.ts:50) heeft 0 callers. Debounce/throttle, sha256-wrappers en deep-clone kommen in scope niet voor; `sameValue` is de canonieke deep-equal. Aanbevolen canonieke locaties: `dateUtils.ts` (dates/padding), `filePath.ts` (paden), `collections.ts` (clamp/min/max), `settingParsers.ts` (parsers), `monthLabel.ts` (Intl-formatters).

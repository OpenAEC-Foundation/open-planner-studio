# #1326 scan-item 12c — IDB-toegang: één canoniek idiom

Branch: `chore/1326-idb` (vanaf `origin/main`). Bron: `docs/onderhoudbaarheid/1326/scan-services-duplicaten.md` §12c ("IDB-toegang drie idiomen").

## Canoniek idiom: `src/utils/idb.ts`

Alle **enkel-store** IndexedDB-toegang gaat via de `idb*`-helpers:

- Alleen `idbGet(db, store, key, keyPath?)` en `idbPut`/`idbPutOrThrow(db, store, value, keyPath?)` kennen een optionele `keyPath` — standaard `'id'`, en die telt alleen bij het **aanmaken** van een nieuwe database (`onupgradeneeded`); een bestaande database keep zijn originele keyPath. `idbGetAll(db, store)` en `idbDelete(db, store, id)` hebben bewust géén `keyPath`-param (review round 1: geen caller gebruikte hem).
- De leeshelpers én `idbPut`/`idbDelete` falen **stil** (try/catch → `null` / `[]` / `void`): een IDB-fout (private-mode, quota, geblokkeerde open) is daar een bewuste terugval. De enige uitzondering is **`idbPutOrThrow`**: de error-propagating write-variant — een IDB-schrijffout (quota) reject hier, zodat de aanroeper de fout kan melden (review round 1). Wie fouten rond de **verbinding** of multi-store wil zien, gebruikt `openDb` / `openDbStores` en zet zelf de tx.
- Typing van `idbPut`/`idbPutOrThrow`: `<V extends Record<K, unknown>, K extends string = 'id'>(db, store, value: V, keyPath?: K)`. De `Record<K, unknown>`-constraint met `K` als **literal** houdt interfaces zonder index-signature toewijsbaar (structural typing) én garandeert compile-time dat het record het sleutelveld bevat. Een `keyPath` die als `string` is getypeerd wordt afgekeurd (`K = string` → `Record<string, unknown>` weigert interfaces) — gebruik een `const` met literal-type.
- De cache-sleutel van `openDb` bevat sinds deze PR ook de `keyPath` (`db::store::keyPath`), zodat twee keyPath-intenties nooit één gecachte verbinding delen.

## Gemigreerd in deze PR: `libraryStore` (§12c)

`src/services/library/libraryStore.ts` had hand-rolled `loadWeb`/`saveWeb` (eigen tx + `onsuccess`/`onerror`-wrappers rond `openDb('ops-library', 'library', 'key')`). Nu:

- `loadWeb` = `idbGet<LibraryRecord>('ops-library', 'library', 'library', 'key')` → `record?.value ?? null`
- `saveWeb` = `idbPutOrThrow('ops-library', 'library', { key: 'library', value: lib }, 'key')` — de write **propageert** een IDB-fout (review round 1: via `idbPut` slikte de helper de fout stil en skipte `persistLibrary` daardoor zijn melding)

**Geen datamigratie nodig:** DB-naam (`ops-library`), store (`library`), keyPath (`key`) en recordshape (`{ key: 'library', value: CompanyLibrary }`) zijn identiek gebleven — bestaande records in browserprofielen blijven leesbaar. Regel voor een wél benodigde migratie: legacy-data mag pas verwijderd worden **nadat de doel-transactie gecommit is** — een write die faalt (quota) mag de bron nooit wissen.

Foutpropagatie bij het **opslaan** (review round 1): via `idbPutOrThrow` reject een web-IDB-fout (quota, private-mode) door `saveQueue` in de `persistLibrary`-catch → debug-logregel + notificatie `notifications.librarySaveFailed` (ADR 0170, issue #76) — de melding werkt nu óók op het web-pad. Het Tauri-pad (`saveTauri` via `writeTextFileAtomic`) gooit als vanouds. Bij het **laden** is niets veranderd: `loadLibrary` valt terug op `createDefaultLibrary()` (`idbGet` faalt stil; `indexedDB` ongedefinieerd in Node reject de open belofte, die de helper vangt). Getest via het default browser-save-pad met een fake IDB wier write faalt: `tests/library/check-library-save-failure.ts` (de issue-#76 test injecteert een rejectende save-functie en dekt dit gat niet).

Review round 2 (commit-time abort): `idbPutOrThrow` handelt nu ook `tx.onabort` af — bij een abort tijdens commit (bv. quota vol) vuurt alléén `tx.onabort`, en zonder afhandeling bleef de promise (en daarmee de seriële `saveQueue`) voor altijd pending. De reject gebruikt `tx.error ?? req.error ?? fallback-Error`: `tx.error` kan bij een commit-abort null zijn, en een bubbling request-error kan `tx.onerror` bereiken vóórdat `tx.error` gezet is — de fallback garandeert een niet-null detail in melding en debug-log. Gedrag bij `oncomplete` is onveranderd; `idbPut` delegeert aan `idbPutOrThrow` en profiteert mee. Test: `check-library-save-failure.ts` case `fail-abort` (fake vuurt alléén `tx.onabort` zonder `tx.error`) assert dat `saveLibrary` reject, melding + appLog afgaan met niet-null detail, én een daarna gequeueerde save slaagt.

## Bewuste keuze: recovery houdt direct multi-store toegang

`src/services/recovery/recoveryStore.ts` (en `recoverySourceCopies.ts`) blijft `openDbStores` + `tx.objectStore(...)` gebruiken. Redenen:

1. `ops-recovery` heeft **twee** object-stores (`records`, `xer-archives`) plus een index (`kind` op `records`) op een **expliciete versie (3)** — `openDb`/`idb*` zijn single-store en altijd versie 1.
2. Recovery moet fouten **zien**: een geblokkeerde upgrade (`IndexedDbUpgradeBlockedError`) en storage-refusals voeden de centrale meldingsroute (`webUpgradeBlocked`, `markStorageUnavailable`, `RecoveryStorageUnavailableError`). De stille `idb*`-helpers (alles behalve `idbPutOrThrow`) zijn per definitie stil.
3. Multi-store transacties (één tx over `records` + `xer-archives`, bv. `recoveryStore.ts` rond :991 en :1213) passen niet in de per-record helpers.

## Idiomen na deze PR

| toegang | idiom | gebruikers |
|---|---|---|
| enkel-store, stil falen (canon) | `idbGet` / `idbGetAll` / `idbPut` / `idbDelete` | `recentFiles`, `dependentFolder`, `externalSourceHandles`, `fakeSiteHost` |
| enkel-store, schrijffout zichtbaar | `idbPutOrThrow` | **libraryStore (nieuw)** — melding via ADR 0170 |
| enkel-store, fouten zichtbaar (verbinding/tx) | `openDb` + eigen tx | `customFontStore`, `extensionLoader` (extensieopslag) |
| multi-store / versie > 1 / indexen, fouten zichtbaar | `openDbStores` + `tx.objectStore` | `recoveryStore`, `recoverySourceCopies` (crashherstel) — bewuste keuze, zie boven |

## Verificatie (lokaal, deze worktree, na review round 1)

- `flock bash tests/library/run.sh` — exit 0 (alle library-checks groen, incl. de nieuwe `check-library-save-failure.ts` 10/10, plus de tsc-compile-afdwinging over alle `check-*.ts`)
- `flock npm run typecheck` — exit 0
- `verify:comments` — OK, geen nieuw commentaar in 3 gewijzigde bestanden (module-header van `utils/idb.ts` verwijderd, niet herschreven)
- `verify:conventions` / `verify:cycles` — groen (o.a. geen circulaire imports in 1170 modules)

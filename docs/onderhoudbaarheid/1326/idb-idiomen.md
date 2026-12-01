# #1326 scan-item 12c — IDB-toegang: één canoniek idiom

Branch: `chore/1326-idb` (vanaf `origin/main`). Bron: `docs/onderhoudbaarheid/1326/scan-services-duplicaten.md` §12c ("IDB-toegang drie idiomen").

## Canoniek idiom: `src/utils/idb.ts`

Alle **enkel-store** IndexedDB-toegang gaat via de `idb*`-helpers:

- `idbGet(db, store, key, keyPath?)`, `idbGetAll(db, store, keyPath?)`, `idbPut(db, store, value, keyPath?)`, `idbDelete(db, store, key, keyPath?)` — `keyPath` is standaard `'id'` en telt alleen bij het **aanmaken** van een nieuwe database (`onupgradeneeded`); een bestaande database keep zijn originele keyPath.
- De helpers falen **stil** (try/catch → `null` / `[]` / `void`): een IDB-fout (private-mode, quota, geblokkeerde open) is daar een bewuste terugval. Wie fouten wél moet zien, gebruikt alleen de verbinding (`openDb` / `openDbStores`) en zet zelf de tx — zie de header van `utils/idb.ts`.
- Typing van `idbPut`: `idbPut<V extends Record<K, unknown>, K extends string = 'id'>(db, store, value: V, keyPath?: K)`. De `Record<K, unknown>`-constraint met `K` als **literal** houdt interfaces zonder index-signature toewijsbaar (structural typing) én garandeert compile-time dat het record het sleutelveld bevat. Een `keyPath` die als `string` is getypeerd wordt afgekeurd (`K = string` → `Record<string, unknown>` weigert interfaces) — gebruik een `const` met literal-type.
- De cache-sleutel van `openDb` bevat sinds deze PR ook de `keyPath` (`db::store::keyPath`), zodat twee keyPath-intenties nooit één gecachte verbinding delen.

## Gemigreerd in deze PR: `libraryStore` (§12c)

`src/services/library/libraryStore.ts` had hand-rolled `loadWeb`/`saveWeb` (eigen tx + `onsuccess`/`onerror`-wrappers rond `openDb('ops-library', 'library', 'key')`). Nu:

- `loadWeb` = `idbGet<LibraryRecord>('ops-library', 'library', 'library', 'key')` → `record?.value ?? null`
- `saveWeb` = `idbPut('ops-library', 'library', { key: 'library', value: lib }, 'key')`

**Geen datamigratie nodig:** DB-naam (`ops-library`), store (`library`), keyPath (`key`) en recordshape (`{ key: 'library', value: CompanyLibrary }`) zijn identiek gebleven — bestaande records in browserprofielen blijven leesbaar. Het patroon voor een wél benodigde migratie staat in `src/services/fileAccess/recentFiles.ts` (`migrateLegacy`, localStorage → IDB): idempotent, en de legacy-sleutel pas verwijderen ná een succesvolle import.

Gedragsverschil (bewust, canon-semantiek "stil falen"): een web-IDB-fout bij het **opslaan** rejectte vroeger (`saveWeb` → `saveQueue` → `persistLibrary`-catch → notificatie `notifications.librarySaveFailed`); nu faalt een web-save stil. Het Tauri-pad (`saveTauri` via `writeTextFileAtomic`) gooit nog steeds, dus daar blijft de notificatie bestaan. Bij het **laden** veranderde niets: `loadLibrary` viel al terug op `createDefaultLibrary()` (vroeger via `.catch(() => null)`, nu direct omdat `idbGet` nooit reject — `indexedDB` ongedefinieerd in Node reject de open belofte, die de helper vangt).

## Bewuste keuze: recovery houdt direct multi-store toegang

`src/services/recovery/recoveryStore.ts` (en `recoverySourceCopies.ts`) blijft `openDbStores` + `tx.objectStore(...)` gebruiken. Redenen:

1. `ops-recovery` heeft **twee** object-stores (`records`, `xer-archives`) plus een index (`kind` op `records`) op een **expliciete versie (3)** — `openDb`/`idb*` zijn single-store en altijd versie 1.
2. Recovery moet fouten **zien**: een geblokkeerde upgrade (`IndexedDbUpgradeBlockedError`) en storage-refusals voeden de centrale meldingsroute (`webUpgradeBlocked`, `markStorageUnavailable`, `RecoveryStorageUnavailableError`). De `idb*`-helpers zijn per definitie stil.
3. Multi-store transacties (één tx over `records` + `xer-archives`, bv. `recoveryStore.ts` rond :991 en :1213) passen niet in de per-record helpers.

## Idiomen na deze PR

| toegang | idiom | gebruikers |
|---|---|---|
| enkel-store, stil falen (canon) | `idbGet` / `idbGetAll` / `idbPut` / `idbDelete` | `recentFiles`, `dependentFolder`, `externalSourceHandles`, `fakeSiteHost`, **libraryStore (nieuw)** |
| enkel-store, fouten zichtbaar | `openDb` + eigen tx | `customFontStore`, `extensionLoader` (extensieopslag) |
| multi-store / versie > 1 / indexen, fouten zichtbaar | `openDbStores` + `tx.objectStore` | `recoveryStore`, `recoverySourceCopies` (crashherstel) — bewuste keuze, zie boven |

## Verificatie (lokaal, deze worktree)

- `flock npm run typecheck` — exit 0
- `flock bash tests/library/run.sh` — exit 0 (alle library-checks + tsc-compile-afdwinging)
- `verify:comments` — OK, geen nieuw commentaar (docblok van `idbPut` verwijderd, niet herschreven; `idbGet` zonder commentaar)
- `verify:conventions` / `verify:cycles` — groen

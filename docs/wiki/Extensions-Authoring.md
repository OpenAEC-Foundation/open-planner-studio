# Writing extensions for Open Planner Studio

An extension is a ZIP file containing two files — or a single `.js` file with a `@manifest` comment
block. Extensions are entirely frontend; there is no Rust involved.

## manifest.json

```json
{
  "id": "my-extension",
  "name": "My Extension",
  "version": "1.0.0",
  "minAppVersion": "2026.4.0",
  "author": "Your Name",
  "description": "What the extension does.",
  "category": "Import/Export",
  "main": "main.js",
  "permissions": ["ribbon", "events"],
  "icon": "<svg viewBox=\"0 0 24 24\">…</svg>"
}
```

Categories: `Import/Export`, `Planning`, `Reporting`, `Utility`, `Fonts`, `Other`.

The optional `apiVersion` field names the extension contract version the extension was built against
(current: `1.6.0`, readable via `require('open-planner-studio').apiVersion`). History: `1.1.0` —
read-only XER source route (`data.getImportSource*`); `1.2.0` — calculation profile
(`ExtProject.schedulingProfile`) + `getImportSourceIssue()`; `1.3.0` — task types (`ExtTask.workRule`,
`ExtProject.defaultWorkRule` and the optional work fields `plannedWorkMinutes`/`actualWorkMinutes`/
`remainingWorkMinutes` on an assignment); `1.4.0` — Help & guidance: the `help` permission and
`api.help.*` (register Help articles, open a bundled project file, guide panel) plus the generic
ribbon anchors; `1.4.1` — patch, no contract change: `loadProject` with the same project id keeps the
project data that the result cannot carry, a different id gets no save target, and the document is
marked as changed after every load; an importer result opens as a new document; `1.5.0` — read the selected task IDs with `api.data.getSelectedTaskIds()`. It returns a fresh array for the active document and adds no write access or extra permission; `1.6.0` — cost resources (#815): `ExtResource.type` can be `COST` and `ExtAssignment.costAmount` carries the budgeted amount of an assignment to such a resource.

### Permissions

| Permission | Enforcement | Meaning |
|---|---|---|
| `events` | **hard** — missing ⇒ `api.events.*` throws | Subscribe to / emit on the event bus. |
| `ribbon` | **hard** — missing ⇒ `api.ui.addRibbonButton` throws | Add a button to the ribbon. |
| `backstage` | **warn** — missing ⇒ `api.importers.*` still works, but logs a warning | Register an importer (appears under File → Import). |
| `pdf-fonts` | **hard** — missing ⇒ `api.pdfFonts.register` throws | Register a font provider for the vector PDF export (e.g. CJK glyph bytes). |
| `importSource` | **hard, default-deny** — missing ⇒ `api.data.getImportSourceInfo`/`getImportSourceIssue`/`getImportSourceChunk`/`getImportSourceCatalogPage` throw before a single byte is read | Read the **full original source bytes** of an imported file (today: XER), including fields the import layer deliberately never materializes into the project model. See the section below. |
| `help` | **hard** — missing ⇒ every `api.help.*` method throws (synchronously, `openBundledProject` too) | Register Help articles (tutorials), open a bundled project file as a new document and drive the guide panel. Since contract `1.4.0`; see *Help & guidance* below. |
| `filesystem` | informational | No API surface; a declared intent shown at install time — **no** sandbox guarantee. |
| `network` | informational | Likewise — declared intent, not a technical boundary. |

`data.*` is otherwise **core API** — except for the four `getImportSource*` methods above — same
as `settings.*`, `assets.*` and `ui.showNotification`: always available, no permission required.
Enforcement is centralized in `src/extensions/permissions.ts`. `minAppVersion` is also enforced: on
an older app the extension refuses to activate. A fresh install whose manifest lists an unknown
permission is rejected; only already-stored legacy installs have unknown permissions filtered out
with a warning.

## main.js

A CommonJS module that exports `onLoad(api)` (and optionally `onUnload()`):

```js
module.exports = {
  onLoad(api) {
    // Importer: appears under File → Import
    api.importers.register({
      id: 'my-import',
      name: 'My Format',
      description: 'Reads .abc files',
      fileExtensions: ['.abc'],
      handler: async (file) => {
        const text = await file.text();
        // … parse text …
        return { project, calendar, tasks, sequences, resources, assignments };
      },
    });

    // Ribbon button (permission 'ribbon')
    api.ui.addRibbonButton({
      tab: 'start',
      group: 'My Group',
      label: 'Do something',
      onClick: () => api.ui.showNotification('Done!'),
    });
  },
  onUnload() {},
};
```

## API overview

| Area | Functions |
|---|---|
| `api.importers` | `register(def)`, `unregister(id)` |
| `api.data` | `getProject/getCalendar/getTasks/getSelectedTaskIds/getSequences/getResources/getAssignments`, `getImportSourceInfo/getImportSourceIssue/getImportSourceChunk/getImportSourceCatalogPage` (permission `importSource`, see below), `addTask`, `updateTask`, `addSequence`, `loadProject(result)`, `recalculate()`, `batch(fn)` |
| `api.events` | `on/off/emit` (permission `events`) |
| `api.ui` | `addRibbonButton(reg)` (permission `ribbon`), `showNotification(msg, type?)` — a notification the user sees, see below |
| `api.settings` | `get(key, default)`, `set(key, value)` — prefixed per extension in localStorage |
| `api.assets` | `get(name)` — raw bytes of a bundled (non-`main`/`manifest`) ZIP file, or `undefined` |
| `api.pdfFonts` | `register(provider)` (permission `pdf-fonts`) — a font provider for the vector PDF export |
| `api.help` | `registerArticles(articles)`, `unregisterArticles()`, `openBundledProject(assetName)`, `startGuide(guide)`, `stopGuide()` (permission `help`, since `1.4.0`) — all cleaned up automatically on disable/remove |

`showNotification(msg, type?)` shows the text as a notification at the bottom of the screen, through the
same notification channel the app itself uses, prefixed with the extension's name ("Extension Report
maker: Done!"). The text is not translated and is always shown as plain text: HTML or Markdown appears
literally. `type` is `'info'` (default), `'warning'` or `'error'`; `'error'` stays until the user
dismisses it, `'info'` and `'warning'` disappear after a few seconds. Flood protection: repeating the same
text folds into one notification with a counter, and an extension shows at most three new notifications
per ten seconds — the rest only goes to the debug log. Every call is also written to the debug log
(channel `ext:<id>`). Texts longer than 500 characters are truncated in the notification.

Important: after mutating tasks or relations yourself, call `api.data.recalculate()` — the schedule is
not recalculated reactively. `loadProject()` does this automatically.

`loadProject(result)` never takes a scheduling profile from the extension. If `result.project.id` equals
the id of the active project (read, change, load), the project keeps the data that `ExtImportResult`
cannot carry:

- its scheduling profile and all its scheduling options, including the options that
  `ExtSchedulingOptions` does not expose (a public option that you change or remove follows your value);
- its baselines and the active baseline;
- its resource calendars. The project calendar follows `result.calendar`, with the source fields of
  the document calendar on top (`p6Source`, the P6 penalty dates and the holiday generation). If
  `result.calendar` has a different id and you leave `project.calendarId` unchanged, that calendar
  becomes the project calendar. If you switch via `project.calendarId`, that choice counts. In both
  cases the old calendar stays;
- its activity code types and custom field definitions (you send the values on tasks yourself);
- the custom task types that you do not send (on the same id or name, your version wins);
- its IFC GlobalIds;
- the read-only P6 source fields (`p6*`) on tasks and relationships with the same id, so a P6 project
  calculates exactly the same after an unchanged load.

A resource or task that points to a calendar that does not exist then falls back to the project
calendar. The save target and AutoSave to file stay, and the document is marked as changed.

A different id is a new project: it calculates as OPS and these fields are empty. It gets no save
target, so saving asks for a new location instead of overwriting the previous project's file, and it
is marked as changed, so closing warns. With any id, the XER source, the resource library link, the
"unedited import" marker and the document's undo history are removed.

An importer (File → Import) works differently: it opens a foreign file. Its result therefore opens as
a new document in its own tab, like the built-in formats, and becomes the active document. The
document that was open stays untouched, also with unsaved work, so there is no question. The new
document calculates as OPS, is not marked as changed (as after every import) and has no save target:
saving asks for a location. If the importer's handler throws, the user sees an error notification with
the importer's name and your error message; nothing opens.

The id is the only signal. Two documents of the same project share the same id, and an extension that
builds a "new" project from `{ ...getProject() }` keeps the id and the data of the active document.
When you build a new project, give it a new id (for example `crypto.randomUUID()`).

### Binary assets & font providers

Files you place next to `manifest.json` and `main.js` in the install ZIP are kept as **assets** and can
be fetched by name with `api.assets.get(name)` (raw `Uint8Array`, or `undefined`). This is how you ship
binary data such as font bytes. A `.js`-only extension has no assets. Size limits: ≤ 24 MB per file,
≤ 48 MB combined.

With the `pdf-fonts` permission you register such bytes as a **font provider** for the vector PDF
export. A provider supplies raw glyph TTF bytes plus a codepoint coverage; the export subsets and
embeds it conditionally. The registration is undone automatically on disable.

```js
// manifest.json → "permissions": ["pdf-fonts"], and ship test.ttf in the ZIP.
module.exports = {
  onLoad(api) {
    api.pdfFonts.register({
      id: 'my-font',
      covers: (cp) => cp >= 0x4e00 && cp <= 0x9fff,   // e.g. CJK Unified Ideographs
      getRegularBytes: async () => api.assets.get('test.ttf'),
      // getBoldBytes: async () => api.assets.get('test-bold.ttf'),  // optional
    });
  },
};
```

### Help & guidance (permission `help`, since 1.4.0)

This is how an extension ships **tutorials**: articles that appear in Help under *Tutorials*, with
screenshots and project files from its own assets, and a **guide panel** in which the user works
through the tutorial step by step inside the app. Declare `"permissions": ["help"]` and
`"apiVersion": "1.4"`. The shapes live in `src/extensions/types.ts` (`ExtHelpArticle`, `ExtGuide`,
`ExtGuideStep`).

```ts
api.help.registerArticles(articles: ExtHelpArticle[]): void;   // throws on invalid input
api.help.unregisterArticles(): void;
api.help.openBundledProject(assetName: string): Promise<void>;
api.help.startGuide(guide: ExtGuide): void;                     // throws on invalid input
api.help.stopGuide(): void;

interface ExtHelpArticle { id: string; kind: 'tutorial'; order: number;
  title: { nl: string; en: string }; body: { nl: string; en: string } }
interface ExtGuide { id: string; title: { nl: string; en: string }; steps: ExtGuideStep[] }
interface ExtGuideStep {
  id: string;
  body: { nl: string; en: string };            // the task, then a '---' line, then the explanation
  anchor?: string;                             // data-tour-anchor, see below
  check?: (api) => boolean | Promise<boolean>; // is the step done?
  prepare?: (api) => void | Promise<void>;     // "Show me"
  resetAsset?: string;                         // "Start over": .ifc with the step's starting point
}
```

**Articles.** `registerArticles` is a thin layer over the Help registry, with the extension id as the
source. Rules: `id` in lowercase letters, digits and dashes, unique across all sources; `kind` is
`'tutorial'`; `order` is a positive integer (the learning path); title and body in both `nl` and `en`,
non-empty. Invalid input registers **nothing** and throws with every problem in one message; calling
again replaces the previous set. The text uses the same Markdown subset as the built-in guides, plus:

- `![alt](img/{lang}/step-1.webp)` — the image comes from your **own assets** (the ZIP path), with
  `{lang}` replaced by `nl` or `en`, served as a blob URL that is revoked on disable. A missing asset
  shows the alt text in a placeholder.
- `[Open the starting project](project://start.ifc)` — opens that bundled `.ifc` as a new document. If
  that fails, the app reports that the extension's project file could not be opened; a double click
  opens one document.

**Bundled project.** `openBundledProject('start.ifc')` opens an `.ifc` from your assets as a **new
document**, exactly like an example from File → Examples: no save target or file handle, and the
active document is never overwritten — only an empty, unchanged tab is reused. The promise rejects
when the asset is missing, is not an `.ifc`, or cannot be read.

**Guide.** `startGuide` validates the whole guide first and starts nothing on any error. At most one
guide runs at a time. A new `startGuide` from your own extension replaces your previous guide; while a
guide of **another** extension runs, `startGuide` throws and that guide stays — only the user (Close)
or its owner (`stopGuide`) makes room. The panel is drawn by the **app** (theme, text
roles, RTL, translated buttons): title, "Step n of N", the task, and — once the step is done — the
explanation after `---`. Buttons: **Back**, **Show me** (with `prepare`), **Start over** (with
`resetAsset`), **Next** / **Finish** on the last step, and Close.

- The host calls `check(api)` when the step opens and then, batched (at most once per 150 ms), after
  every change in the app. Only `true` counts; the step then stays done until it starts again.
  A late async result from an earlier pass through the step is ignored — also for the same step after
  Start over or Back→Next. While Show me, Start over or a `project://` link is running, the buttons
  are disabled.
- **Without `check`** the panel shows the explanation straight away and a **Done, next** button.
- **Errors** in `check`/`prepare` are caught and reported through the app's notification channel; a
  throwing `check` is not called again and the step falls back to **Done, next**.
- `stopGuide()` only closes a guide of your own extension. Disabling or removing the extension closes
  the panel and removes the articles from Help; after that every `api.help.*` method throws
  (`openBundledProject` rejects), so a leftover timer cannot put anything back.

The panel floats bottom-right (bottom-left in `ar`/`fa`) above the status bar rather than in the right
rail, which does not exist in the full views (Table, IFC, Report, Resources) or in Backstage. If the
step's target lies under the panel and the other side is free, the panel moves there. Users can also
drag the expanded panel by its header. Tutorial steps no longer draw a marking overlay.

**Anchors.** `anchor` is the value of a `data-tour-anchor` attribute. The app measures that target
when placing the guide panel so the panel can avoid it; it does not outline it. Available anchors:

- `ribbon-tab:<tab>` — every ribbon tab, including `ribbon-tab:file`;
- `ribbon-group:<tab>:<groupId>` — every ribbon group;
- `ribbon:<tab>:<itemId>` — every ribbon button and widget, with the ids from
  `src/components/layout/Ribbon/ribbonConfig.tsx` (e.g. `ribbon:start:addTask`,
  `ribbon:planning:calendar`). When the button is on another tab, placement uses
  `ribbon-tab:<tab>` instead. Buttons added by extensions have no anchor (yet);
- fixed anchors for the main panels: `ribbon-tabs`, `gantt-panel`, `properties-panel`,
  `rail:properties`, `rail:resources`, `rail:warnings`, `histogram-strip`, `report-panel`,
  `status-bar`, `backstage-examples`, `feedback-button`.

See `docs/extensions.md` in the repository for a complete example.

### Read-only XER source route (permission `importSource`, `apiVersion` ≥ 1.1)

Besides the mapped `data.*` DTOs (derived, normalized, always available), an extension holding the
`importSource` permission can also reach the **original, unmodified source data** of the current
document — today only for an opened `.xer` file (Primavera P6). Without this permission all three
methods throw before a single byte is read; nothing leaks through a partial call or an error path.
These three methods exist since contract version `1.1.0` — declare `"apiVersion": "1.1"` or higher
if you rely on them; an older host simply doesn't have them.

**Why a separate permission instead of core API.** The rest of `api.data.*` exposes the internal
project model — tasks, calendar, relations — exactly what the importer made of it. The source route
returns the **full original bytes and tables**, including columns the import layer deliberately
never materializes into the project model (provenance fields such as `create_user`/`update_date`,
costs, review/location fields, unused UDFs, …). That is a materially larger exposure than "the app
reads this file" — every installed extension would otherwise be able to read and forward the raw
source text of every opened project, even without any other permission. Hence: default-deny,
explicitly declared in `manifest.json`.

```js
// manifest.json → "permissions": ["importSource"]
const info = api.data.getImportSourceInfo();     // null outside an XER document
if (info) {
  console.log(info.sourceFormat, info.archive.byteLength, info.catalogs.taskSourceRows.totalRows);
}
```

- **`getImportSourceInfo()`** → a small summary (source format, archive identity including
  `sha256`/`byteLength`/`chunkCount`, number formatting, diagnostics counts, the import report, the
  schedule-options provenance and catalog counts). No record contents. **`null`** when the active
  document has no retained XER source (any non-XER document).
- **`getImportSourceIssue()`** (since contract version `1.2.0`) → `null`, unless the document **had**
  an XER source archive that turned out unusable when the file was opened and was left out (a
  corrupt archive, or one rewritten by other IFC software, no longer blocks the project from
  opening). Then `{ code }` with `code` ∈ `schema-version` | `hash-mismatch` | `truncated` |
  `bytes-missing` | `metadata-invalid` | `structure`. This tells "never an XER source" apart from
  "source lost on open"; `getImportSourceInfo()` is `null` in both cases.
- **`getImportSourceChunk(index)`** → a fresh copy of one piece of the original file bytes.
  Concatenate all chunks `0..chunkCount - 1` in order to reconstruct the **exact** original bytes —
  compare against the `sha256` from `getImportSourceInfo()` to confirm. An invalid index throws a
  `RangeError`; outside an XER document the method returns `null`.
- **`getImportSourceCatalogPage(collection, options?)`** → paginated, per-record-copied access to
  the retained source tables (task source rows, resource/role/rate/curve/assignment rows, activity
  codes, custom field definitions, UDF values, schedule-options source rows, …). `options.offset`
  (default 0) and `options.limit` (default 100, **maximum 500 per page**) drive pagination; an
  invalid value throws a `RangeError`. An `offset` past the end of the collection does not throw —
  it is canonicalized to `total`, yielding an empty but valid last page.

All three methods are bound to the **active document**: switching documents follows the source
route (or its absence) of the newly active document automatically. Every call returns a fresh,
independent copy — mutating a returned `info`, page item or chunk never touches the retained
archive.

**Document drift while paginating.** "Follows automatically" is convenient for a single call, but a
**risk when paginating**: pagination is inherently multiple calls over time, and there is no
per-document page session. If the user switches documents (`switchDocument`) between two
`getImportSourceCatalogPage` calls, the second call simply returns a page from the **new** active
document — possibly an empty page that a naive extension reads as "done", while it actually just
mixed two projects together. Pass `options.expectedSourceProjectId` with the `sourceProjectId` you
got from an earlier call: if the active source selector no longer matches (including when the
active document no longer has any XER source at all), the call throws an
`ExtImportSourceDriftError` instead of silently continuing. Without this option there is **no**
drift protection. The same risk applies, to a lesser extent, to fetching a sequence of
`getImportSourceChunk` indices to reconstruct the source bytes — compare `sourceProjectId` (or the
`sha256`) between chunks if you cannot guarantee the document won't switch.

### Data contract: the `Ext*` types

Everything crossing the extension boundary via `api.data.*`, importer handlers and `sdk.factory.*` uses
**stable extension types** (`ExtProject`, `ExtCalendar`, `ExtTask`, `ExtTaskTime`, `ExtSequence`,
`ExtResource`, `ExtAssignment`, `ExtImportResult`; defined in `src/extensions/extTypes.ts`). This is the
**public contract**, deliberately decoupled from the internal domain model so an internal refactor does
not break your extension.

- `api.data.getTasks()` (and the other `get*`) return **fresh, mutable copies**: you may mutate the
  returned object freely — it does not touch the store. Write back via `addTask`/`updateTask`/`addSequence`
  and call `recalculate()`.
- An importer handler returns an `ExtImportResult` (build it with `sdk.factory.emptyImportResult()`).

## Host SDK: `require('open-planner-studio')`

Besides the scoped `api` passed to `onLoad(api)`, you can fetch the **host SDK**. It is global and
stateless — version info, constants and pure helpers to build valid domain objects. You never mutate
through the SDK, only through `api.data.*`.

```js
const sdk = require('open-planner-studio');

sdk.version;            // app version, e.g. "2026.6.0"
sdk.categories;         // valid manifest categories
sdk.permissions;        // valid manifest permissions
sdk.hostEvents;         // { projectLoaded, projectNew, scheduleCalculated, tutorialRequested }

sdk.utils.generateId('seq');                 // id following the app convention
sdk.utils.formatDate(new Date());            // "YYYY-MM-DD"
sdk.utils.parseDate('2026-06-19');           // Date (UTC midnight)
sdk.utils.addBusinessDays(date, 5);          // add work days

sdk.factory.createProject({ name: '…' });    // full Project
sdk.factory.createCalendar();                // default WorkCalendar
sdk.factory.createTask({ name: 'Task' });    // full Task with defaults
sdk.factory.createTaskTime(start, 10);       // TaskTime with a duration in work days
sdk.factory.emptyImportResult();             // { project, calendar, tasks: [], … }
```

## Host events

The app emits lifecycle events on the same bus as `api.events`. Subscribe with `api.events.on(...)`
(permission `events`); the names live in `sdk.hostEvents`:

| Event (`sdk.hostEvents.…`) | Name | Data |
|---|---|---|
| `projectLoaded` | `host:project-loaded` | `{ tasks, sequences, resources }` |
| `projectNew` | `host:project-new` | — |
| `scheduleCalculated` | `host:schedule-calculated` | `{ hasError, error, criticalTasks }` |
| `tutorialRequested` (1.4) | `host:tutorial-requested` | `{ extensionId, tutorialId }` |

```js
api.events.on(sdk.hostEvents.scheduleCalculated, (d) => {
  api.ui.showNotification(`Schedule calculated — critical: ${d.criticalTasks}`);
});
```

**`host:tutorial-requested`** (contract 1.4) is a *request* to one extension: the user wants to start
a tutorial. Currently the app emits it when someone answers "Yes" to the tutorial question after
their first completed tour; the app then picks the extension with id `tutorials` and its first
tutorial in the learning path. Rules:

- `extensionId` is the id of the extension the request is meant for — only react to your own id.
  `tutorialId` is the id of a tutorial article you registered yourself with
  `api.help.registerArticles` (`kind: 'tutorial'`).
- The app only emits once your extension is **active**: a freshly installed extension also gets the
  request only after its `onLoad` (and therefore your `api.events.on`) has finished.
- Call `api.help.startGuide(...)` **synchronously** in the listener. Right after emitting, the app
  checks whether a guide of your extension is running; if not, it opens Help › Tutorials with a
  notification.

```js
api.events.on(sdk.hostEvents.tutorialRequested, (d) => {
  if (!d || d.extensionId !== 'tutorials' || d.tutorialId !== 'tut-1-eerste-planning') return;
  api.help.startGuide(buildGuide());
});
```

## Installing

Backstage → Extensions: **Install from ZIP file** or **Install from JS file** (a local file) on the
**Installed** tab, or the **Browse** tab (catalog: `OpenAEC-Foundation/open-planner-studio-extensions`).

For a standalone `.js` file the manifest may be a comment block at the top:

```js
/** @manifest { "id": "my-extension", "name": "My Extension", "version": "1.0.0", "minAppVersion": "0.0.0", "author": "Me", "description": "…", "category": "Utility", "main": "main.js", "permissions": [] } */
```

### Installing and trust

- **Consent.** Installing asks for confirmation once, showing name, version, author, origin (catalog or
  local file, and whether the download was verified against a checksum) and the declared permissions as
  *intended use*, not as a restriction. If you decline, nothing is stored; an installed earlier version
  keeps running. If the app cannot ask, it does not install.
- **Checksum.** A catalog entry with a `sha256` is verified; a mismatch (or an unreadable hash) refuses the
  download. Without a `sha256` the app installs and logs that the download is unverified.
- **Validation.** Manifest fields are parsed one by one with type and length limits; `id` is required, at
  most 128 characters, lowercase letters, digits, dot, underscore and dash. Fresh input with an unknown
  permission is invalid. Paths must be relative (no `..`, no backslashes).
- **ZIP limits.** Unpacked entries are limited to 24 MiB per file and 48 MiB in total; Zip64 archives are
  refused.
- **Quarantine.** An installed record that fails validation at startup is not executed. Its card has no
  on/off switch and can still be removed; it does not block other extensions.
- **Raw host globals.** `__TAURI_INTERNALS__`, `__TAURI__` and `__OPS__` are shadowed as `undefined` inside
  extension code.

### Updating from the catalog

The app compares the installed `version` with the catalog version, numerically per part (`1.10.0` is
newer than `1.9.0`, `1.2` equals `1.2.0`). Only a newer catalog version whose `minAppVersion` and
`apiVersion` fit this app gets an **Update** button; otherwise the card says why. An older or equal
catalog version is never put over an installed one.

An update takes the same route as an install (download, `sha256`, manifest check, exact identity), and
the package must be newer than the installed version and fit this app before anything is replaced.
Consent is asked again only when the new manifest declares permissions the old one did not have, or
when the catalog entry has no `sha256`. The enabled or disabled state and `api.settings` are kept. If
the download, the check, saving or the new version's `onLoad` fails, the old version is restored and
keeps running. Verified official catalog extensions, such as the tutorials, are also updated in the
background after startup. Raise `version` in both the manifest and the catalog for every release, and
expect users to approve a new permission again.

A ZIP or JS file over an installed extension also replaces it, but always asks for consent and enables
it.

## Limitations

- There is no JavaScript sandbox: extension code runs via `new Function(...)` and has access to `window`,
  `document` and `fetch`. Permissions are enforced hard (default-deny) for `ribbon`/`events`/
  `pdf-fonts`/`importSource`/`help`, in warn mode for `backstage`, and are purely informational for
  `filesystem`/`network`. Only install extensions you trust.
- Objects from `api.data.get*()` are fresh, mutable `Ext*` copies — mutating them does not touch the
  store; write back via the mutating API functions.
- The `@manifest` comment block in a standalone `.js` file must be a flat JSON object (no nested objects).

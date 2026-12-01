import re
import sys
from pathlib import Path


def insert(text, needle, replacement):
    if text.count(needle) != 1:
        raise ValueError(f"Expected one anchor, found {text.count(needle)}: {needle}")
    return text.replace(needle, replacement, 1)


def mark(name):
    return f"performance.mark('ops804:{name}');"


def before(text, anchor, name):
    return insert(text, anchor, mark(name) + "\n" + anchor)


def after(text, anchor, name):
    return insert(text, anchor, anchor + "\n" + mark(name))


def update(path, rewrite):
    path.write_text(rewrite(path.read_text()))


def instrument_app(root):
    def decode(text):
        return insert(text, "return { name: file.name, content: await file.text(), ref };", f"""
        {mark('decode-start')}
        const content = await file.text();
        {mark('decode-end')}
        return {{ name: file.name, content, ref }};
        """)

    def reader(text):
        start = text.index("export function readIFC(")
        end = text.index("\n  return {", start)
        part = text[start:end]
        part = before(part, "assertIfcIntegrity(content);", "read-start")
        part, count = re.subn(r"(const entities = parseSTEP\(content(?:, grammar)?\);)", lambda m: m[1] + "\n" + mark("records-ready"), part)
        if count != 1:
            raise ValueError("Missing parseSTEP boundary")
        return text[:start] + part + "\n" + mark("projection-end") + text[end:]

    def activation(text):
        start = text.index("export function prepareLoadedPayload(")
        end = text.index("\n}", start)
        part = text[start:end]
        part = before(part, "payload.cpmResult = solveProject(", "cpm-start")
        part = before(part, "payload.scheduleStale = false;", "cpm-end")
        return text[:start] + part + text[end:]

    def resource_load(text):
        start = text.index("export function computeResourceLoad(")
        end = text.index("\n}", start)
        part = text[start:end]
        part = after(part, "): ResourceLoadResult {", "resource-start")
        part = before(part, "const contourOf = contourLookup(validAssignments);", "resource-assignments")
        part = before(part, "for (const resource of resources)", "resource-capacity")
        reasons = "for (const [resId, bucket] of loadByResource)" if "of loadByResource)" in part else "for (const resId of Object.keys(load))"
        part = before(part, reasons, "resource-reasons")
        part = before(part, "return { load, capacity, overallocatedDays, overallocatedReasons, hours };", "resource-end")
        return text[:start] + part + text[end:]

    def store(text):
        start = text.index("    applyLoadedProject: (parsed, opts) => {")
        end = text.index("    applyOpenedImport: (parsed, opts) => {", start)
        part = text[start:end]
        part = after(part, "applyLoadedProject: (parsed, opts) => {", "load-start")
        for anchor, name in (
            ("const prepared = prepareLoadedPayload(", "prepare-start"),
            ("const activation = materializeLibraryBoundary(", "library-start"),
            ("const conversion = opts.recompute", "transition-start"),
            ("set((s) => {", "store-start"),
            ("if (editing) runtime.finishMutation(s);", "draft-end"),
            ("for (const cal of [payload.calendar", "store-end"),
            ("return conversion;", "load-end"),
        ):
            part = before(part, anchor, name)
        return text[:start] + part + text[end:]

    update(root / "src/services/fileAccess/webBackend.ts", decode)
    update(root / "src/services/ifc/ifcReader.ts", reader)
    update(root / "src/state/documentActivation.ts", activation)
    update(root / "src/engine/scheduler/ResourceLoad.ts", resource_load)
    renamed = root / "src/state/slices/fileSlice/exportImport.ts"
    update(renamed if renamed.exists() else root / "src/state/slices/fileSlice.ts", store)


def instrument_harness(root):
    fetch = """
        const marks = await ev(() => Object.fromEntries(performance.getEntriesByType('mark')
          .filter(entry => entry.name.startsWith('ops804:'))
          .map(entry => [entry.name.slice(7), entry.startTime])));
        const boundaries = [t0, ...[
          'decode-start', 'decode-end', 'read-start', 'records-ready', 'projection-end', 'load-start',
          'prepare-start', 'cpm-start', 'cpm-end', 'library-start', 'transition-start', 'store-start',
          'draft-end', 'store-end', 'load-end',
        ].map(name => marks[name]), hit.paintStart, hit.paintEnd];
        if (boundaries.some((at, index) => !Number.isFinite(at) || (index > 0 && at < boundaries[index - 1]))) {
          throw new Error('Ongeldige openfase: ' + JSON.stringify({ boundaries, marks }));
        }
        const openPhases = Object.fromEntries([
          'bestand', 'lezenEnDecoderen', 'voorLezer', 'grammaticaEnRecords', 'projectie', 'voorLaden',
          'payload', 'voorCPM', 'CPM', 'datums', 'bibliotheekEnView', 'minutenomzetting', 'storeDraft',
          'immerEnAbonnees', 'naCommit', 'wachtOpTekenen', 'eersteTekening',
        ].map((name, index) => [name, r1(boundaries[index + 1] - boundaries[index])]));
        const resourcePhases = Object.fromEntries([
          ['bibliotheekVooraf', 'library-start', 'resource-start'],
          ['resourceSelectie', 'resource-start', 'resource-assignments'],
          ['resourcePlaatsingEnBoeking', 'resource-assignments', 'resource-capacity'],
          ['resourceCapaciteit', 'resource-capacity', 'resource-reasons'],
          ['resourceOorzakenEnResultaat', 'resource-reasons', 'resource-end'],
          ['weergaverijen', 'resource-end', 'transition-start'],
        ].map(([name, from, to]) => [name, r1(marks[to] - marks[from])]));
    """
    path = root / "scripts/measure-large-plans.mjs"
    anchor = "        return { ms: r1(hit.paintEnd - t0), storeMs:"
    update(path, lambda text: insert(text, anchor, fetch + anchor.replace("return {", "return { openPhases, resourcePhases,")))


(instrument_app if sys.argv[1] == "app" else instrument_harness)(Path(sys.argv[2]))

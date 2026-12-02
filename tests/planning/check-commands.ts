import './domStub';
import { createAppStoreContext, useAppStore } from '@/state/appStore';
import { COMMANDS, isCommandEnabled, type Command } from '@/state/commands';
import { ZOOM_STEP } from '@/utils/ganttViewport';
import { canRunShortcut, SHORTCUTS } from '@/hooks/keyboard/shortcutRegistry';
import { historyDepthsForActiveScope } from '@/state/sessionHistory';

const S = () => useAppStore.getState();

import { createCheckKit } from './checkKit';
const { diffs, eq, addCheck, finish } = createCheckKit();
const run = (cmd: Command) => cmd.run(S());
const enabled = (cmd: Command) => isCommandEnabled(cmd, S());

const enabledSeen = new Map<string, Set<boolean>>();
const observe = (cmd: Command) => {
  if (!cmd.isEnabled) return;
  const set = enabledSeen.get(cmd.id) ?? new Set<boolean>();
  set.add(enabled(cmd));
  enabledSeen.set(cmd.id, set);
};

S().newProject();
observe(COMMANDS.undo);
eq('01 undo: uitgeschakeld op een verse store (lege undo-stack)', enabled(COMMANDS.undo), false);
eq('02 redo: uitgeschakeld op een verse store', enabled(COMMANDS.redo), false);

observe(COMMANDS.redo);
const idA = S().addTask({ name: 'Fundering' });
observe(COMMANDS.undo);
eq('03 undo: ingeschakeld zodra er iets te herroepen valt', enabled(COMMANDS.undo), true);
run(COMMANDS.undo);
eq('04 undo: de taak is weg', S().tasks.some(t => t.id === idA), false);
observe(COMMANDS.redo);
eq('05 redo: ingeschakeld na een undo', enabled(COMMANDS.redo), true);
run(COMMANDS.redo);
eq('06 redo: de taak is terug', S().tasks.some(t => t.id === idA), true);

S().deselectAll();
observe(COMMANDS.delete);
eq('07 delete: uitgeschakeld zonder selectie', enabled(COMMANDS.delete), false);
S().selectTask(idA);
observe(COMMANDS.delete);
eq('08 delete: ingeschakeld met selectie', enabled(COMMANDS.delete), true);
for (const id of ['edit.delete', 'edit.deleteBackspace']) {
  const shortcut = SHORTCUTS.find(entry => entry.id === id);
  eq(`08a ${id}: beschikbaar met zichtbare selectie`, shortcut && canRunShortcut(shortcut, false), true);
  const isEnabled = COMMANDS.delete.isEnabled;
  try {
    COMMANDS.delete.isEnabled = () => false;
    eq(`08b ${id}: geblokkeerd als de gedeelde opdracht uit staat`, shortcut && canRunShortcut(shortcut, false), false);
  } finally {
    COMMANDS.delete.isEnabled = isEnabled;
  }
}
const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;
const idB = S().addTask({ name: 'Ruwbouw' });
S().selectTasks([idA, idB], false);

{
  let rowReads = 0;
  const viewRows = new Proxy(S().viewRows, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) rowReads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const zoom = S().view.zoom;
  eq('08c delete: leest de zichtbare selectie', isCommandEnabled(COMMANDS.delete, { ...S(), viewRows }), true);
  rowReads = 0;
  S().setScroll(28, 12);
  eq('08d delete: blijft beschikbaar tijdens scrollen', isCommandEnabled(COMMANDS.delete, { ...S(), viewRows }), true);
  S().setZoom(zoom + ZOOM_STEP);
  eq('08e delete: blijft beschikbaar tijdens zoomen', isCommandEnabled(COMMANDS.delete, { ...S(), viewRows }), true);
  eq('08f delete: geen rijscan bij ongewijzigde rijen', rowReads, 0);
  S().setZoom(zoom);
  S().setScroll(0, 0);
}

S().setFilter({ kind: 'rule', field: { src: 'builtin', key: 'name' }, operator: 'eq', value: 'Ruwbouw' });
eq('08g delete: nieuwe rijen verbergen een geselecteerde taak', enabled(COMMANDS.delete), false);
const undoBeforeHiddenDelete = historyDepthsForActiveScope(S()).undoDepth;
run(COMMANDS.delete);
eq('08h directe delete-opdracht laat beide taken staan', S().tasks.map(task => task.id), [idA, idB]);
eq('08i directe delete-opdracht maakt geen undo-stap', historyDepthsForActiveScope(S()).undoDepth, undoBeforeHiddenDelete);
S().setFilter(null);
eq('08j delete: beide taken weer zichtbaar', enabled(COMMANDS.delete), true);

run(COMMANDS.delete);
eq('09 delete: beide geselecteerde taken zijn weg', S().tasks.filter(t => t.id === idA || t.id === idB).length, 0);
eq('10 delete: één handeling = één undo-stap (niet N)', S().historyEvents.filter(event => event.state === 'applied').length, undoBefore + 2);
run(COMMANDS.undo);
eq('11 delete: één undo brengt ze allebei terug', S().tasks.filter(t => t.id === idA || t.id === idB).length, 2);

{
  const undoDepthBefore = historyDepthsForActiveScope(S()).undoDepth;
  S().deleteTasksBulk(['onbekend-1', 'onbekend-2']);
  eq('11e deleteTasksBulk met louter onbekende ids: geen dode undo-stap',
    historyDepthsForActiveScope(S()).undoDepth, undoDepthBefore);
}

{
  const contextB = createAppStoreContext();
  const sharedId = contextB.store.getState().addTask({ name: 'Alleen in context B' });

  S().newProject();
  const appId = S().addTask({ name: 'Alleen in appcontext A' });
  useAppStore.setState((s) => {
    const appTask = s.tasks.find((task) => task.id === appId);
    if (appTask) appTask.id = sharedId;
  });

  contextB.store.getState().selectTask(sharedId);
  const appUndoBefore = historyDepthsForActiveScope(S()).undoDepth;
  const contextBUndoBefore = historyDepthsForActiveScope(contextB.store.getState()).undoDepth;
  COMMANDS.delete.run(contextB.store.getState());

  eq('11a delete gebruikt de meegegeven context',
    contextB.store.getState().tasks.some((task) => task.id === sharedId), false);
  eq('11b delete schrijft precies één undo-stap in de meegegeven context',
    historyDepthsForActiveScope(contextB.store.getState()).undoDepth, contextBUndoBefore + 1);
  eq('11c delete laat de appcontext ongemoeid',
    S().tasks.map((task) => task.id), [sharedId]);
  eq('11d delete laat ook de undo van de appcontext ongemoeid',
    historyDepthsForActiveScope(S()).undoDepth, appUndoBefore);
}

S().newProject();
S().setGroup([]);
const idParent = S().addTask({ name: 'Ouder' });
const idChild = S().addTask({ name: 'Kind' });
S().selectTasks([idChild], false);
observe(COMMANDS.indent);
eq('12 indent: ingeschakeld in boommodus met selectie', enabled(COMMANDS.indent), true);
run(COMMANDS.indent);
eq('13 indent: de taak hangt nu onder zijn voorganger', S().tasks.find(t => t.id === idChild)?.parentId, idParent);
observe(COMMANDS.outdent);
run(COMMANDS.outdent);
eq('14 outdent: de taak staat weer op het hoogste niveau', S().tasks.find(t => t.id === idChild)?.parentId, null);

S().deselectAll();
observe(COMMANDS.indent);
eq('15 indent: uitgeschakeld zonder selectie', enabled(COMMANDS.indent), false);

S().selectTasks([idChild], false);
S().setGroup([{ field: { src: 'builtin', key: 'taskType' }, dir: 'asc' }]);
observe(COMMANDS.indent);
observe(COMMANDS.outdent);
eq('16 indent: uitgeschakeld buiten boommodus (het lint grijst de knop uit)', enabled(COMMANDS.indent), false);
const parentBefore = S().tasks.find(t => t.id === idChild)?.parentId ?? null;
const noticeBefore = S().ui.structureLockedNotice;
run(COMMANDS.indent);
eq('17 indent buiten boommodus: de structuur blijft ongewijzigd',
  S().tasks.find(t => t.id === idChild)?.parentId ?? null, parentBefore);
eq('18 indent buiten boommodus: de melding-teller loopt op (geen stille no-op)',
  S().ui.structureLockedNotice, noticeBefore + 1);
run(COMMANDS.outdent);
eq('19 outdent buiten boommodus: ook een melding, geen stilte',
  S().ui.structureLockedNotice, noticeBefore + 2);
S().setGroup([]);

const zoomBegin = S().view.zoom;
run(COMMANDS.zoomIn);
eq('20 zoomIn: precies één stap omhoog', S().view.zoom, zoomBegin + ZOOM_STEP);
run(COMMANDS.zoomOut);
eq('21 zoomOut: precies terug op het startpunt', S().view.zoom, zoomBegin);

const histoBegin = S().ui.showHistogram;
localStorage.removeItem('ops-showHistogram');
run(COMMANDS.toggleHistogram);
eq('22 toggleHistogram: schakelt om', S().ui.showHistogram, !histoBegin);
eq('23 toggleHistogram: de stand wordt weggeschreven',
  localStorage.getItem('ops-showHistogram'), JSON.stringify(!histoBegin));
run(COMMANDS.toggleHistogram);
eq('24 toggleHistogram: en weer terug', S().ui.showHistogram, histoBegin);
eq('25 toggleHistogram: ook de teruggezette stand wordt weggeschreven',
  localStorage.getItem('ops-showHistogram'), JSON.stringify(histoBegin));

{
  const binding = (cmd: Command) => ({
    onClick: () => cmd.run(useAppStore.getState()),
    disabled: !isCommandEnabled(cmd, S()),
  });
  S().newProject();
  eq('26a binding: undo is uitgeschakeld op een lege undo-stack', binding(COMMANDS.undo).disabled, true);
  const tmp = S().addTask({ name: 'Tijdelijk' });
  eq('26b binding: undo is ingeschakeld zodra er iets te herroepen valt', binding(COMMANDS.undo).disabled, false);
  eq('26c binding: een commando zonder isEnabled is nooit uitgeschakeld', binding(COMMANDS.save).disabled, false);
  binding(COMMANDS.undo).onClick();
  eq('26d binding: onClick voert run uit', S().tasks.some(t => t.id === tmp), false);
}

{
  const geroepen: string[] = [];
  const nep = {
    ...S(),
    saveFile: async () => { geroepen.push('saveFile'); },
    saveFileAs: async () => { geroepen.push('saveFileAs'); },
    openFile: async () => { geroepen.push('openFile'); },
  } as unknown as Parameters<Command['run']>[0];
  COMMANDS.save.run(nep);
  COMMANDS.saveAs.run(nep);
  COMMANDS.open.run(nep);
  eq('26e save/saveAs/open roepen elk hun eigen store-actie aan', geroepen, ['saveFile', 'saveFileAs', 'openFile']);
}

for (const cmd of Object.values(COMMANDS) as Command[]) {
  if (!cmd.isEnabled) continue;
  addCheck();
  const seen = enabledSeen.get(cmd.id);
  if (!seen || seen.size < 2) {
    diffs.push(`26 ${cmd.id}: isEnabled is in deze fixture nooit ${seen?.has(true) ? 'false' : 'true'} geweest — die check is dan vacuüm`);
  }
}

{
  const { readFileSync, existsSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { join, dirname } = await import('node:path');
  let root = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(root, 'package.json')) && dirname(root) !== root) root = dirname(root);
  const ribbonPath = join(root, 'src/components/layout/Ribbon/ribbonConfig.tsx');
  const shortcutPath = join(root, 'src/hooks/keyboard/shortcutRegistry.ts');

  addCheck();
  if (!existsSync(ribbonPath) || !existsSync(shortcutPath)) {
    diffs.push('27 bron-assert overgeslagen: registers niet gevonden vanaf de bundelplek');
  } else {
    const strip = (src: string): string => {
      let out = ''; let mode: 'code' | 'line' | 'block' | '"' | "'" | '`' = 'code';
      for (let i = 0; i < src.length; i++) {
        const c = src[i], n = src[i + 1];
        if (mode === 'code') {
          if (c === '/' && n === '/') { mode = 'line'; i++; continue; }
          if (c === '/' && n === '*') { mode = 'block'; i++; continue; }
          if (c === '"' || c === "'" || c === '`') mode = c;
          out += c;
        } else if (mode === 'line') { if (c === '\n') { mode = 'code'; out += c; } }
        else if (mode === 'block') { if (c === '*' && n === '/') { mode = 'code'; i++; } }
        else { if (c === '\\') { out += c + (n ?? ''); i++; continue; } if (c === mode) mode = 'code'; out += c; }
      }
      return out;
    };
    const ribbon = strip(readFileSync(ribbonPath, 'utf8'));
    const shortcuts = strip(readFileSync(shortcutPath, 'utf8'));
    const count = (src: string, re: RegExp) => (src.match(re) ?? []).length;

    eq('27a de stripper haalt commentaar weg', ribbon.includes('K-item 34'), false);
    eq('27b de stripper laat code staan', ribbon.includes('useCommandBinding'), true);

    for (const id of Object.keys(COMMANDS)) {
      const inRibbon = count(ribbon, new RegExp(`useCommandBinding\\(COMMANDS\\.${id}\\b`, 'g'));
      const inShortcuts = count(shortcuts, new RegExp(`COMMANDS\\.${id}\\.run\\b`, 'g'));
      addCheck();
      if (inRibbon < 1) diffs.push(`28.${id} het lint bindt deze knop niet via useCommandBinding(COMMANDS.${id})`);
      addCheck();
      if (inShortcuts < 1) diffs.push(`29.${id} geen enkele sneltoets voert COMMANDS.${id}.run uit`);
    }

    eq('30 het lint gebruikt COMMANDS uitsluitend via useCommandBinding',
      count(ribbon, /COMMANDS\./g), count(ribbon, /useCommandBinding\(COMMANDS\./g));
    const deleteAvailabilityChecks = count(shortcuts, /\bisCommandEnabled\(\s*COMMANDS\.delete\s*,/g);
    eq('31 de sneltoetsen gebruiken COMMANDS voor .run en de beschikbaarheid van verwijderen',
      count(shortcuts, /COMMANDS\./g), count(shortcuts, /COMMANDS\.[a-zA-Z]+\.run\b/g) + deleteAvailabilityChecks);
    eq('31a de sneltoetsen lezen de beschikbaarheid van verwijderen op één plek', deleteAvailabilityChecks, 1);

    const verdwenen: [string, string, string][] = [
      ['lint', 'onClick: () => undo()', ribbon],
      ['lint', 'onClick: () => redo()', ribbon],
      ['lint', 'deleteTasksBulk(', ribbon],
      ['lint', 'indentTasks(', ribbon],
      ['lint', 'outdentTasks(', ribbon],
      ['lint', 'saveShowHistogram(', ribbon],
      ['sneltoets', 'store.indentTasks(', shortcuts],
      ['sneltoets', 'store.outdentTasks(', shortcuts],
      ['sneltoets', 'deleteTasksBulk(store', shortcuts],
      ['sneltoets', 'saveShowHistogram(', shortcuts],
      ['sneltoets', 'store.setZoom(store.view.zoom', shortcuts],
    ];
    for (const [waar, fragment, bron] of verdwenen) {
      eq(`32 ${waar}: geen eigen implementatie meer van "${fragment}"`, bron.includes(fragment), false);
    }
  }
}

{
  const grid = SHORTCUTS.filter(entry => entry.category === 'grid');
  const byId = new Map(grid.map(entry => [entry.id, entry] as const));

  addCheck();
  if (!grid.every(entry => entry.displayOnly === true)) {
    diffs.push('33a alle grid-entries zijn displayOnly (de gridcontainer handelt ze zelf af, niet de globale matcher)');
  }

  const expectTab = (id: string, shift: boolean) => {
    addCheck();
    const entry = byId.get(id);
    if (!entry || entry.combo.key !== 'Tab' || Boolean(entry.combo.shift) !== shift) {
      diffs.push(`33b ${id} ontbreekt of heeft de verkeerde combo`);
    }
  };
  expectTab('grid.navigateNext', false);
  expectTab('grid.navigatePrevious', true);

  const expectKey = (id: string, key: string) => {
    addCheck();
    const entry = byId.get(id);
    if (!entry || entry.combo.key !== key) diffs.push(`33c ${id} ontbreekt of heeft de verkeerde combo`);
  };
  expectKey('grid.editEnter', 'Enter');
  expectKey('grid.editF2', 'F2');
  expectKey('grid.typeToReplace', 'A–Z, 0–9, …');
  expectKey('grid.insertAbove', 'Insert');
  expectKey('grid.clearCell', 'Delete');

  eq('33d Tab en Shift+Tab delen dezelfde labelKey (één rij in de dialoog)',
    byId.get('grid.navigateNext')?.labelKey, byId.get('grid.navigatePrevious')?.labelKey);
  eq('33e Enter en F2 delen dezelfde labelKey (één rij in de dialoog)',
    byId.get('grid.editEnter')?.labelKey, byId.get('grid.editF2')?.labelKey);
  eq('33f de grid-Insert hergebruikt dezelfde labelKey als de globale structure.insertAbove',
    byId.get('grid.insertAbove')?.labelKey,
    SHORTCUTS.find(entry => entry.id === 'structure.insertAbove')?.labelKey);

  addCheck();
  if (byId.get('grid.clearCell')?.labelKey === byId.get('grid.insertAbove')?.labelKey) {
    diffs.push('33g grid.clearCell (celinhoud wissen) moet een ander label hebben dan "Invoegen boven"');
  }
}

{
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { join, dirname } = await import('node:path');
  let root = dirname(fileURLToPath(import.meta.url));
  const { existsSync } = await import('node:fs');
  while (!existsSync(join(root, 'package.json')) && dirname(root) !== root) root = dirname(root);
  const fullGrid = readFileSync(join(root, 'src/components/task-grid/FullTaskGrid.tsx'), 'utf8');
  const insertBlock = /if \(command\.kind === 'insert-task'\) \{([\s\S]*?)\n    \}/.exec(fullGrid)?.[1] ?? '';
  eq('34 de grid voegt via Insert boven de actieve taak in, net als structure.insertAbove',
    /insertTaskRelativeToScope\(\[row\.task\.id\],\s*'above'/.test(insertBlock), true);
}
finish('commands');

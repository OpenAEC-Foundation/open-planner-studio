import { statSync, writeFileSync } from 'node:fs';

let tracing = null;

export async function startTrace(page) {
  if (!process.env.OPS_MEET_TRACE || tracing) return;
  const cdp = await page.context().browser().newBrowserCDPSession();
  await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['toplevel', 'blink.user_timing', '__metadata'], recordMode: 'recordContinuously' },
    transferMode: 'ReturnAsStream' });
  tracing = cdp;
}

export async function markTrace(page, name) {
  if (!tracing) return null;
  return await page.evaluate(n => { const m = performance.mark(n); return m.startTime; }, name).catch(() => null);
}

async function stopTrace() {
  const cdp = tracing;
  tracing = null;
  const done = new Promise(res => cdp.once('Tracing.tracingComplete', res));
  await cdp.send('Tracing.end');
  const { stream } = await done;
  let text = '';
  for (;;) {
    const chunk = await cdp.send('IO.read', { handle: stream, size: 1 << 22 });
    text += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString() : chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send('IO.close', { handle: stream });
  await cdp.detach();
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : parsed.traceEvents;
}

export async function finishTrace(page, anchorName) {
  if (!tracing) return null;
  const anchorAt = await markTrace(page, anchorName);
  const events = await stopTrace();
  const names = new Map();
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(`${e.pid}:${e.tid}`, e.args?.name);
  const marks = events.filter(e => e.cat?.includes('blink.user_timing') && typeof e.name === 'string' && e.name.startsWith('ops:'))
    .map(e => ({ name: e.name, ts: e.ts, th: `${e.pid}:${e.tid}` })).sort((a, b) => a.ts - b.ts);
  const tasks = events.filter(e => e.ph === 'X' && e.cat === 'toplevel' && e.dur >= 1000)
    .map(e => ({ th: `${e.pid}:${e.tid}`, ts: e.ts, dur: e.dur, worker: names.get(`${e.pid}:${e.tid}`) === 'DedicatedWorker thread' }));
  return { marks, tasks, anchor: marks.findLast(m => m.name === anchorName), anchorAt };
}

export function traceWindow(trace, startTs, endTs, mainTh, before = 3000) {
  if (!trace) return null;
  const rel = ts => Math.round((ts - startTs) / 100) / 10;
  const from = startTs - before * 1000;
  return {
    mainBusyMs: Math.round(trace.tasks.filter(t => t.th === mainTh)
      .reduce((sum, t) => sum + Math.max(0, Math.min(t.ts + t.dur, endTs) - Math.max(t.ts, startTs)), 0) / 1000),
    windowMs: rel(endTs),
    posts: trace.marks.filter(m => m.ts >= from && m.ts <= endTs && m.name !== 'ops:phase').map(m => ({ name: m.name.slice(4), t: rel(m.ts), th: m.th })),
    workerTasks: trace.tasks.filter(t => t.worker && t.dur >= 3000 && t.ts + t.dur >= from && t.ts <= endTs)
      .map(t => ({ th: t.th, s: rel(t.ts), d: Math.round(t.dur / 100) / 10 })),
  };
}

export function phaseWindows(trace, phases) {
  if (!trace) return;
  for (const [name, phase] of Object.entries(phases)) {
    const start = trace.marks.find(m => m.name === `ops:phase:${name}:start`);
    const end = trace.marks.find(m => m.name === (name === 'open' ? 'ops:phase:save:start' : `ops:phase:${name}:end`))
      ?? trace.marks.find(m => m.name === `ops:phase:${name}:end`);
    if (phase && start && end) phase.trace = traceWindow(trace, start.ts, end.ts, start.th);
  }
}

export function installPickers({ flags, file }) {
  localStorage.setItem('ops-featureFlags', JSON.stringify(Object.fromEntries(flags.map(id => [id, true]))));
  window.__nm ??= {};
  const state = () => window.__nm;
  Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
  window.showOpenFilePicker = async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(state().nextFile ?? file);
    state().pickedAt = performance.now();
    return [handle];
  };
  window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle('kopie-' + file, { create: true });
  const permission = FileSystemHandle.prototype.queryPermission;
  FileSystemHandle.prototype.queryPermission = function (options) {
    if (options?.mode === 'readwrite' && this.name === state().autoTarget) state().permissionTimes.push(performance.now());
    return permission.call(this, options);
  };
  const step = (kind, detail) => { if (state().stepsOn) (state().steps ??= []).push({ t: performance.now(), kind, ...detail }); };
  const timed = (proto, name, label, keep = () => true) => {
    const fn = proto[name];
    proto[name] = function (...args) {
      const detail = { label: label(this, args) };
      if (!keep(this, args)) return fn.apply(this, args);
      step(name + ':start', detail);
      const out = fn.apply(this, args);
      if (out && typeof out.then === 'function') return out.then(v => { step(name + ':end', { ...detail, size: v?.byteLength ?? v?.size }); return v; },
        e => { step(name + ':error', detail); throw e; });
      step(name + ':end', detail);
      return out;
    };
  };
  timed(FileSystemFileHandle.prototype, 'getFile', h => h.name);
  timed(Blob.prototype, 'arrayBuffer', b => b.size, b => b.size > 65536);
  timed(Blob.prototype, 'text', b => b.size, b => b.size > 65536);
  timed(SubtleCrypto.prototype, 'digest', (_, a) => a[1]?.byteLength, (_, a) => (a[1]?.byteLength ?? 0) > 65536);
  timed(FileSystemHandle.prototype, 'requestPermission', h => h.name);
  timed(FileSystemFileHandle.prototype, 'createWritable', h => h.name);
  timed(FileSystemWritableFileStream.prototype, 'write', (_, a) => a[0]?.byteLength ?? a[0]?.length ?? a[0]?.size);
  timed(FileSystemWritableFileStream.prototype, 'abort', () => '');
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      performance.mark('ops:worker:new');
      step('worker:new', { label: String(args[0]).split('/').pop() });
      this.addEventListener('message', ({ data }) => step('worker:answer', { label: data && typeof data === 'object' ? Object.keys(data).join(',') : typeof data,
        size: data?.result?.bytes?.byteLength }));
    }
  };
  const original = FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable = async function (...args) {
    const stream = await original.apply(this, args);
    const close = stream.close.bind(stream);
    stream.close = async () => {
      step('close:start', { label: this.name });
      await close();
      step('close:end', { label: this.name });
      state().lastWrite = { end: performance.now(), file: this.name };
    };
    return stream;
  };
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...args) {
    if (message && typeof message === 'object' && !message.seed) performance.mark('ops:post:' + Object.keys(message).join(','));
    step('worker:post', { label: message && typeof message === 'object' ? Object.keys(message).join(',') + (message.job ? ':' + message.job.kind + ':' + (message.job.format ?? 'ifc') : '') : typeof message });
    if (state().recoveryMarker && message?.snapshot?.input?.tasks?.some(t => t.name === state().recoveryMarker)) state().snapshotStart = performance.now();
    if (message?.bindOpening || message?.taskTimes || message?.taskStructure || message?.relations || message?.resources
      || message?.calendars || message?.projectSettings) {
      const { id } = message;
      const start = performance.now();
      const onAnswer = ({ data }) => {
        if (data?.id !== id) return;
        this.removeEventListener('message', onAnswer);
        const row = { start, end: performance.now() };
        if (message.taskTimes) state().timeProof = { ...row, changed: message.taskTimes.edits.length, proved: Boolean(data.result) };
        else if (message.taskStructure) state().structureProof = { ...row, changed: message.taskStructure.edit.changed.length, proved: Boolean(data.result) };
        else if (message.relations) state().relationProof = { ...row, changed: message.relations.edit.changed.length, proved: Boolean(data.result) };
        else if (message.resources) state().resourcesProof = { ...row, proved: Boolean(data.result) };
        else if (message.calendars) {
          const edit = message.calendars.edit;
          state().calendarsProof = { ...row, proved: Boolean(data.result), project: edit.calendar?.id ?? null,
            library: edit.library?.changed.map(value => value.id) ?? [], tasks: edit.tasks.length, resources: edit.resources.length };
        } else if (message.projectSettings) state().projectSettingsProof = { ...row, proved: Boolean(data.result) };
        else state().sourceProof = { ...row, ready: Boolean(data.openingProof) };
      };
      this.addEventListener('message', onAnswer);
    }
    return post.call(this, message, ...args);
  };
}

export async function prepareFiles(page, dataset, flags) {
  await page.evaluate(async ({ dataset, flags }) => {
    const values = window.__OPS__.store.getState().ui.featureFlags ?? {};
    if (['ifcx', 'ifcForeignContent'].some(id => Boolean(values[id]) !== flags.includes(id))) throw new Error('Opgeslagen schakelaars zijn niet geladen');
    const root = await navigator.storage.getDirectory();
    for (const name of [dataset.file, dataset.format === 'ifcx' && dataset.modelFile].filter(Boolean)) {
      const response = await fetch('/__dataset/' + name);
      if (!response.ok) throw new Error('Meetbestand ontbreekt: ' + name);
      const file = await root.getFileHandle(name, { create: true });
      await response.body.pipeTo(await file.createWritable());
    }
  }, { dataset, flags });
}

export async function checkOpen(page, dataset, { marker, taskId, modelHash, expectedModel } = {}) {
  return page.evaluate(async ({ ds, marker, taskId, modelHash, expectedModel }) => {
    const s = window.__OPS__.store.getState();
    const source = async () => s.ifcSourceOf ? await s.ifcSourceOf(s.activeDocumentId) : s.ifcSource;
    if (s.fileHandle?.name !== ds.file || (s.fileFormat ?? 'ifc') !== ds.format) throw new Error('Verkeerd bestand of opslagformaat geopend');
    const count = marker?.taskCount ?? ds.tasks;
    if (s.tasks.length !== count) throw new Error(`Verkeerd aantal taken: ${s.tasks.length} in plaats van ${count}`);
    if (marker && typeof marker === 'object' && marker.removed) {
      if (s.tasks.some(t => t.id === taskId)
        || s.sequences.some(r => r.predecessorId === taskId || r.successorId === taskId)
        || s.assignments.some(a => a.taskId === taskId)) throw new Error('Verwijderde taak of verwijzing is teruggekomen');
    } else if (marker && typeof marker === 'object' && 'position' in marker) {
      const task = s.tasks.find(t => t.id === taskId);
      const parent = s.tasks.find(t => t.id === marker.parentId);
      const siblings = marker.parentId === null ? s.tasks.filter(t => t.parentId === null).map(t => t.id) : parent?.childIds;
      if (task?.parentId !== marker.parentId || siblings?.[marker.position] !== taskId || (marker.name && task.name !== marker.name)) {
        throw new Error('Andere zusterpositie ontbreekt na heropenen');
      }
    } else if (marker?.relation) {
      const { id, predecessorId, successorId, lagDays } = marker.relation;
      const relation = s.sequences.find(sequence => sequence.id === id);
      if (s.sequences.length !== marker.relationCount || relation?.predecessorId !== predecessorId
        || relation.successorId !== successorId || relation.lagDays !== lagDays) throw new Error('Andere relatievertraging ontbreekt na heropenen');
    } else if (marker?.resource) {
      const { id, costPerHour } = marker.resource;
      if (s.resources.length !== marker.resourceCount || s.resources.find(resource => resource.id === id)?.costPerHour !== costPerHour) {
        throw new Error('Ander resourcetarief ontbreekt na heropenen');
      }
    } else if (marker?.assignment) {
      const { resourceId, curve } = marker.assignment;
      if (s.assignments.length !== marker.assignmentCount
        || !s.assignments.some(assignment => assignment.taskId === taskId && assignment.resourceId === resourceId && assignment.curve === curve)) {
        throw new Error('Andere verdeling van de toewijzing ontbreekt na heropenen');
      }
    } else if (marker?.calendar) {
      const { name, workStartHour, workEndHour } = marker.calendar;
      const saved = s.calendars.find(calendar => calendar.name === name);
      if (saved?.workStartHour !== workStartHour || saved?.workEndHour !== workEndHour) {
        throw new Error('Andere werktijd ontbreekt na heropenen');
      }
    } else if (marker?.projectSettings) {
      if (s.project.name !== marker.projectSettings.name) throw new Error('Andere projectnaam ontbreekt na heropenen');
    } else if (marker && typeof marker === 'object') {
      const duration = s.tasks.find(t => t.id === taskId)?.time.scheduleDuration;
      if (duration !== marker.duration) throw new Error(`Heropende duur: ${duration} in plaats van ${marker.duration}`);
      if (marker.affected && s.tasks.find(t => t.id === marker.affected.id)?.time.earlyFinish !== marker.affected.earlyFinish) {
        throw new Error('Andere berekende einddatum ontbreekt na heropenen');
      }
    } else if (marker && s.tasks.find(t => t.id === taskId)?.name !== marker) throw new Error(`Bewerkte taak ontbreekt: ${taskId} (${marker})`);
    if (ds.requireTaskTimeProof || ds.requireTaskStructureProof || ds.requireRelationProof || ds.requireResourcesProof
      || ds.requireCalendarsProof || ds.requireProjectSettingsProof) {
      const opened = await source();
      const tail = opened?.foreign && new TextDecoder().decode(opened.bytes.subarray(-256 * (ds.foreignLinks + 1)));
      if (!tail || (tail.match(/'Meting verwijzingsdoel'/g) ?? []).length !== ds.foreignLinks) throw new Error('Vreemde koppeling verloren');
    }
    let model;
    if (ds.modelFile && ds.format === 'ifc') {
      const opened = await source();
      if (!opened?.buildingModel) throw new Error('STEP-gebouwmodel ontbreekt');
      const text = new TextDecoder().decode(opened.bytes);
      model = { walls: (text.match(/^#\d+=IFCWALL\(/gm) ?? []).length, slabs: (text.match(/^#\d+=IFCSLAB\(/gm) ?? []).length };
      if (!model.walls || !model.slabs || (expectedModel && (model.walls !== expectedModel.walls || model.slabs !== expectedModel.slabs))) {
        throw new Error(`Onvolledig STEP-gebouwmodel: ${model.walls} wanden en ${model.slabs} vloeren`);
      }
    }
    if (ds.modelFile && ds.format === 'ifcx' && (s.ifcxReferences?.modelSource?.fileName !== ds.modelFile ||
        (modelHash && s.ifcxReferences.modelSource.sha256 !== modelHash) ||
        s.ui.notifications.some(n => n.messageKey === 'ifcx.model.unchecked'))) throw new Error('IFCX-modelbron ontbreekt');
    return { tasks: s.tasks.length, editedTask: marker, editedTaskId: taskId, model,
      modelSource: s.ifcxReferences?.modelSource ?? null };
  }, { ds: dataset, marker, taskId, modelHash, expectedModel });
}

async function snapshotHandle(page, name, timeout) {
  const url = await page.evaluate(async name => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(name);
    return URL.createObjectURL(await handle.getFile());
  }, name);
  try {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout }), page.evaluate(({ name, url }) => {
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
    }, { name, url })]);
    return await download.path();
  } finally {
    await page.evaluate(url => URL.revokeObjectURL(url), url);
  }
}

async function stageSnapshot(page, name, path) {
  const input = await page.evaluateHandle(() =>
    document.body.appendChild(Object.assign(document.createElement('input'), { type: 'file', hidden: true })));
  try {
    await input.setInputFiles(path);
    await input.evaluate(async (input, name) => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
      await input.files[0].stream().pipeTo(await handle.createWritable());
    }, name);
  } finally {
    await input.dispose();
  }
}

export async function reopenSaved(page, { dataset, flags, marker, taskId, target, path, timeout, original }) {
  const fresh = await page.context().browser().newPage({ locale: 'nl-NL', viewport: page.viewportSize() });
  try {
    fresh.setDefaultTimeout(timeout);
    await fresh.addInitScript(installPickers, { flags, file: target });
    await fresh.goto(page.url());
    await fresh.locator('[data-ops-welcome-dialog] button').filter({ hasText: /^(Overslaan|Skip)$/ }).click();
    const open = fresh.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ });
    let modelHash;
    if (dataset.format === 'ifcx' && dataset.modelFile) {
      const name = dataset.modelFile;
      await stageSnapshot(fresh, name, await snapshotHandle(page, name, timeout));
      await fresh.evaluate(name => { window.__nm.nextFile = name; }, name);
      await open.click();
      const source = await fresh.waitForFunction(name => {
        const ref = window.__OPS__.store.getState().ifcxReferences?.modelSource;
        return ref?.fileName === name && ref.sha256;
      }, name);
      modelHash = await source.jsonValue();
      if (modelHash !== original.modelSource.sha256) throw new Error('De gekoppelde IFCX-modelbron is gewijzigd');
    }
    await stageSnapshot(fresh, target, path);
    await fresh.evaluate(name => { window.__nm.nextFile = name; }, target);
    await open.click();
    const opened = await fresh.waitForFunction(name => {
      const s = window.__OPS__.store.getState();
      return s.ui.notifications.find(n => n.severity === 'error')?.messageKey || s.fileHandle?.name === name;
    }, target);
    const outcome = await opened.jsonValue();
    if (outcome !== true) throw new Error('Opnieuw openen mislukt: ' + outcome);
    return await checkOpen(fresh, { ...dataset, file: target }, { marker, taskId, modelHash, expectedModel: original?.model });
  } finally {
    await fresh.close();
  }
}

async function rename(page, name, timeout) {
  const cells = page.locator('[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]');
  await cells.first().click();
  await page.keyboard.press('Control+Home');
  const firstId = await page.evaluate(() => window.__OPS__.store.getState().tasks[0].id);
  const cell = cells.and(page.locator('[data-grid-row-key="' + firstId + '"]'));
  await cell.click();
  await page.keyboard.press('X');
  await cell.locator('input').fill(name);
  // Bewerklatentie: Enter → taaknaam in de store → eerstvolgende frame (rAF + macrotaak erna).
  await page.evaluate(({ id, name }) => {
    const nm = window.__nm;
    nm.editCommit = null; nm.editFrame = null;
    const unsubscribe = window.__OPS__.store.subscribe(s => {
      if (nm.editCommit !== null || s.tasks.find(t => t.id === id)?.name !== name) return;
      nm.editCommit = performance.now();
      unsubscribe();
      requestAnimationFrame(() => setTimeout(() => { nm.editFrame = performance.now(); }, 0));
    });
  }, { id: firstId, name });
  await cell.locator('input').press('Enter');
  await page.waitForFunction(() => window.__nm.editFrame !== null, null, { timeout });
  const timing = await page.evaluate(() => ({ at: window.__nm.input.keydown, commit: window.__nm.editCommit, frame: window.__nm.editFrame }));
  return { taskId: firstId, at: timing.at, editStoreMs: timing.commit - timing.at, editMs: timing.frame - timing.at };
}

async function editTaskTime(page, dataset, timeout) {
  if (dataset.requireTaskTimeProof) {
    const proof = await page.waitForFunction(() => window.__nm.sourceProof, null, { timeout });
    if (!(await proof.jsonValue()).ready) throw new Error('O0 gaf geen bronbewijs');
  }
  const before = await page.evaluate(() => {
    const state = window.__OPS__.store.getState();
    const task = state.tasks.find(t => t.id === 'bm-leaf-0');
    if (!task || task.isMilestone || task.childIds.length || task.time.durationUnit === 'hours') throw new Error('Duurcel van dagtaak ontbreekt');
    window.__nm.timeBefore = state.tasks;
    return { taskId: task.id, duration: task.time.scheduleDuration };
  });
  const days = before.duration + dataset.durationIncrease;
  const cell = page.locator('[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-cell="true"]' +
    '[data-grid-column-id="task.time.scheduleDuration"][data-grid-row-key="' + before.taskId + '"]');
  await cell.click();
  await page.keyboard.press('Enter');
  await cell.locator('input').fill(days + 'd');
  await page.keyboard.press('Enter');
  await page.waitForFunction(({ id, days }) => window.__OPS__.store.getState().tasks.find(t => t.id === id)?.time.scheduleDuration === days,
    { id: before.taskId, days }, { timeout });
  const at = await page.evaluate(() => window.__nm.input.keydown);
  if (dataset.taskTimeScenario === 'duration') return { ...before, at, marker: { duration: days, affected: null }, f5: null };
  await page.evaluate(() => { window.__nm.preF5 = window.__OPS__.store.getState().cpmResult; });
  await page.keyboard.press('F5');
  await page.waitForFunction(() => {
    const s = window.__OPS__.store.getState();
    return s.cpmResult !== window.__nm.preF5 && !s.scheduleStale && !s.cpmResult?.error;
  }, null, { timeout });
  const f5 = await page.evaluate(taskId => {
    const now = performance.now();
    const s = window.__OPS__.store.getState(), before = window.__nm.timeBefore;
    const changed = s.tasks.filter((task, i) => task.id !== taskId && task.time.earlyFinish !== before[i].time.earlyFinish);
    const witness = changed.find(t => !t.childIds.length) ?? changed[0];
    if (!witness) throw new Error('F5 wijzigde geen tweede taak');
    const start = window.__nm.input.keydown;
    return { start, ms: now - start, count: changed.length, affected: { id: witness.id, earlyFinish: witness.time.earlyFinish } };
  }, before.taskId);
  return { ...before, at, marker: { duration: days, affected: f5.affected }, f5 };
}

async function editTaskStructure(page, dataset, timeout) {
  if (dataset.requireTaskStructureProof) {
    const proof = await page.waitForFunction(() => window.__nm.sourceProof, null, { timeout });
    if (!(await proof.jsonValue()).ready) throw new Error('O0 gaf geen bronbewijs');
  }
  const { taskId, parentId, ancestors, firstId, grandparentId, parentPosition, existingTasks } = await page.evaluate(() => {
    const { tasks } = window.__OPS__.store.getState();
    const byId = new Map(tasks.map(t => [t.id, t]));
    const parent = byId.get(byId.get('bm-leaf-0')?.parentId);
    if (!parent || parent.childIds[0] !== 'bm-leaf-0' || parent.childIds.length < 2) throw new Error('Geen zusterpositie naast de eerste meettaak');
    const ancestors = [];
    for (let task = parent; task; task = byId.get(task.parentId)) ancestors.unshift(task.id);
    const grandparent = byId.get(parent.parentId);
    const parentSiblings = grandparent?.childIds ?? tasks.filter(task => task.parentId === null).map(task => task.id);
    return { taskId: parent.childIds[1], firstId: parent.childIds[0], parentId: parent.id, ancestors,
      grandparentId: parent.parentId, parentPosition: parentSiblings.indexOf(parent.id), existingTasks: parent.childIds };
  });
  const { nameCells, nameCell } = await selectBenchmarkTask(page, taskId, ancestors);
  const scenario = dataset.taskStructureScenario;
  if (scenario === 'delete') {
    await nameCell(taskId).click({ button: 'right' });
    const remove = page.locator('[class~="z-[var(--z-contextmenu)]"]').getByRole('button', { name: /^(Delete|Verwijderen)$/ });
    const at = await page.evaluate(() => performance.now());
    await remove.click();
    await page.waitForFunction(id => !window.__OPS__.store.getState().tasks.some(task => task.id === id), taskId, { timeout });
    return { taskId, at, marker: { removed: true, taskCount: dataset.tasks - 1 } };
  }
  if (scenario === 'add') {
    await page.keyboard.press('Insert');
    const editor = nameCells.locator('input');
    const name = 'Meting ingevoegde taak';
    await editor.fill(name);
    await editor.press('Enter');
    const added = await page.waitForFunction(({ parentId, existingTasks, name }) => {
      const { tasks } = window.__OPS__.store.getState();
      const parent = tasks.find(t => t.id === parentId);
      const id = parent?.childIds[1];
      return id && !existingTasks.includes(id) && tasks.some(task => task.id === id && task.name === name) ? id : false;
    }, { parentId, existingTasks, name }, { timeout });
    return { taskId: await added.jsonValue(), at: await page.evaluate(() => window.__nm.input.keydown),
      marker: { parentId, position: 1, name, taskCount: dataset.tasks + 1 } };
  }
  const nextParent = scenario === 'indent' ? firstId : scenario === 'outdent' ? grandparentId : parentId;
  const position = scenario === 'outdent' ? parentPosition + 1 : 0;
  await page.keyboard.press({ indent: 'Alt+Shift+ArrowRight', outdent: 'Alt+Shift+ArrowLeft', move: 'Alt+ArrowUp' }[scenario]);
  await page.waitForFunction(({ taskId, parentId, position }) => {
    const { tasks } = window.__OPS__.store.getState();
    const siblings = parentId === null ? tasks.filter(t => t.parentId === null).map(t => t.id) : tasks.find(t => t.id === parentId)?.childIds;
    return siblings?.[position] === taskId;
  }, { taskId, parentId: nextParent, position }, { timeout });
  return { taskId, at: await page.evaluate(() => window.__nm.input.keydown), marker: { parentId: nextParent, position } };
}

async function selectBenchmarkTask(page, taskId, ancestors) {
  const nameCells = page.locator('[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]');
  const nameCell = id => nameCells.and(page.locator('[data-grid-row-key="' + id + '"]'));
  await nameCells.first().click();
  await page.keyboard.press('Control+Home');
  for (const id of ancestors) {
    const disclosure = nameCell(id).locator('button.full-task-grid-disclosure');
    if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  }
  await nameCell(taskId).click();
  return { nameCells, nameCell };
}

async function editRelation(page, dataset, timeout) {
  if (dataset.requireRelationProof) {
    const proof = await page.waitForFunction(() => window.__nm.sourceProof, null, { timeout });
    if (!(await proof.jsonValue()).ready) throw new Error('O0 gaf geen bronbewijs');
  }
  const taskId = 'bm-leaf-0';
  const { relation, ancestors, relationCount, successorLabel } = await page.evaluate(id => {
    const { tasks, sequences } = window.__OPS__.store.getState();
    const byId = new Map(tasks.map(task => [task.id, task]));
    const ancestors = [];
    for (let task = byId.get(byId.get(id)?.parentId); task; task = byId.get(task.parentId)) ancestors.unshift(task.id);
    const relation = sequences.find(sequence => sequence.predecessorId === id);
    const successor = relation && byId.get(relation.successorId);
    return { relation, ancestors, relationCount: sequences.length, successorLabel: successor?.wbsCode || successor?.name };
  }, taskId);
  if (!relation) throw new Error('Geen vervolgrelatie voor de eerste meettaak');
  await selectBenchmarkTask(page, taskId, ancestors);
  if (!await page.evaluate(() => window.__OPS__.store.getState().ui.showPropertiesPanel)) {
    await page.locator('[data-ops-ribbon-tab="beeld"]').click();
    await page.locator('[data-ops-ribbon-item="properties"]').click();
  }
  const successor = page.locator('.dependency-wbs-link[data-dependency-role="successor"]').and(page.getByText(successorLabel, { exact: true }));
  const lag = page.locator('.dependency-item').filter({ has: successor }).locator('.dependency-lag-field');
  relation.lagDays = relation.lagDays === 2.5 ? 3.5 : 2.5;
  await lag.fill(`${relation.lagDays}d`);
  await lag.press('Enter');
  const at = await page.evaluate(() => window.__nm.input.keydown);
  await page.waitForFunction(({ id, lagDays }) => window.__OPS__.store.getState().sequences
    .some(sequence => sequence.id === id && sequence.lagDays === lagDays), relation, { timeout });
  return { taskId, at, marker: { relation, relationCount } };
}

async function editResources(page, dataset, timeout) {
  if (dataset.requireResourcesProof) {
    const proof = await page.waitForFunction(() => window.__nm.sourceProof, null, { timeout });
    if (!(await proof.jsonValue()).ready) throw new Error('O0 gaf geen bronbewijs');
  }
  if (dataset.resourceScenario === 'resource') {
    const { taskId, id, resourceCount } = await page.evaluate(() => {
      const state = window.__OPS__.store.getState();
      return { taskId: state.tasks[0].id, id: state.resources.find(resource => resource.type === 'LABOR')?.id, resourceCount: state.resources.length };
    });
    if (!id) throw new Error('Geen resource voor de tariefmeting');
    await page.locator('[data-ops-ribbon-tab="resources"]').click();
    if (!await page.locator('[data-ops-resource-add]').isVisible()) {
      await page.locator('[data-tour-anchor="ribbon:resources:openResourcePanel"]').click();
    }
    const resource = { id, costPerHour: 91.25 };
    const field = page.locator(`[data-ops-grid-cell="${id}:cost"]`);
    await field.fill(String(resource.costPerHour));
    await field.press('Tab');
    const at = await page.evaluate(() => window.__nm.input.keydown);
    await page.waitForFunction(({ id, costPerHour }) => window.__OPS__.store.getState().resources
      .some(value => value.id === id && value.costPerHour === costPerHour), resource, { timeout });
    return { taskId, at, marker: { resource, resourceCount } };
  }
  const { assignment, assignmentCount } = await page.evaluate(() => {
    const state = window.__OPS__.store.getState();
    const assignment = state.assignments.find(value => value.curve !== 'FRONT_LOADED' && !value.curveValues?.length);
    if (assignment) {
      state.selectTask(assignment.taskId);
      state.setUI({ showPropertiesPanel: true, rightPanelCollapsed: false });
    }
    return { assignment, assignmentCount: state.assignments.length };
  });
  if (!assignment) throw new Error('Geen toewijzing voor de verdelingsmeting');
  const { taskId, resourceId, id } = assignment;
  const row = page.locator(`[data-ops-assignment-row="${id}"]`);
  const expand = row.locator('[data-ops-assignment-expand]');
  await expand.waitFor({ state: 'visible', timeout }).catch(error => {
    throw new Error(`Het eigenschappenpaneel toont toewijzing ${id} van taak ${taskId} niet.`, { cause: error });
  });
  if (await expand.getAttribute('aria-expanded') === 'false') await expand.click();
  const button = row.locator('[data-ops-assignment-curve] button');
  await button.click();
  await page.getByRole('listbox').locator('[data-value="FRONT_LOADED"]').hover();
  await button.press('Enter');
  const at = await page.evaluate(() => window.__nm.input.keydown);
  await page.waitForFunction(id => window.__OPS__.store.getState().assignments
    .some(value => value.id === id && value.curve === 'FRONT_LOADED'), id, { timeout });
  return { taskId, at, marker: { assignment: { resourceId, curve: 'FRONT_LOADED' }, assignmentCount } };
}

async function editCalendar(page, dataset, timeout) {
  if (dataset.requireCalendarsProof) {
    const proof = await page.waitForFunction(() => window.__nm.sourceProof, null, { timeout });
    if (!(await proof.jsonValue()).ready) throw new Error('O0 gaf geen bronbewijs');
  }
  const { taskId, calendar } = await page.evaluate(() => {
    const state = window.__OPS__.store.getState();
    return { taskId: state.tasks[0].id, calendar: state.calendars.find(value => value.name === 'Meetkalender') };
  });
  if (!calendar) throw new Error('Meetkalender ontbreekt');
  await page.locator('[data-ops-ribbon-tab="planning"]').click();
  await page.locator('[data-ops-ribbon-item="calendar"]').first().click();
  const dialog = page.locator('[data-ops-calendar-dialog]');
  await dialog.locator(`[data-ops-calendar-row="${calendar.id}"]`).click();
  const workStartHour = calendar.workStartHour + 1, workEndHour = calendar.workEndHour + 1;
  for (const [selector, value] of [['data-ops-work-start', workStartHour], ['data-ops-work-end', workEndHour]]) {
    const field = dialog.locator(`[${selector}]`);
    await field.fill(`${String(value).padStart(2, '0')}:00`);
    await field.press('Tab');
  }
  const pending = await page.evaluate(({ id, workStartHour, workEndHour }) => {
    const saved = window.__OPS__.store.getState().calendars.find(value => value.id === id);
    return saved?.workStartHour === workStartHour && saved?.workEndHour === workEndHour;
  }, calendar);
  if (!pending) throw new Error('De wijziging is vóór Toepassen al vastgelegd');
  await dialog.locator('[data-ops-cal-apply]').click();
  const at = await page.evaluate(() => window.__nm.input.pointerdown);
  const marker = { calendar: { name: calendar.name, workStartHour, workEndHour } };
  await page.waitForFunction(({ name, workStartHour, workEndHour }) => window.__OPS__.store.getState().calendars
    .some(value => value.name === name && value.workStartHour === workStartHour && value.workEndHour === workEndHour), marker.calendar, { timeout });
  return { taskId, at, marker };
}

async function editProjectSettings(page, dataset, timeout) {
  if (dataset.requireProjectSettingsProof) {
    const proof = await page.waitForFunction(() => window.__nm.sourceProof, null, { timeout });
    if (!(await proof.jsonValue()).ready) throw new Error('O0 gaf geen bronbewijs');
  }
  const taskId = await page.evaluate(() => window.__OPS__.store.getState().tasks[0].id);
  const marker = { projectSettings: { name: 'Gewijzigde meetprojectnaam' } };
  const sidebar = page.locator('.backstage-sidebar');
  const clickTimeout = Math.min(timeout, 15000);
  await page.getByRole('button', { name: /^(File|Bestand)$/ }).first().click({ timeout: clickTimeout });
  await sidebar.getByRole('button', { name: /^(Project settings|Project\u00ad?instellingen)$/ }).click({ timeout: clickTimeout });
  await page.locator('[data-ops-project-name]').fill(marker.projectSettings.name, { timeout: clickTimeout });
  await page.locator('[data-ops-project-info-actions]').getByRole('button', { name: /^(Apply|Toepassen)$/ }).click({ timeout: clickTimeout });
  const at = await page.evaluate(() => window.__nm.input.pointerdown);
  await page.waitForFunction(name => window.__OPS__.store.getState().project.name === name, marker.projectSettings.name, { timeout });
  await sidebar.waitFor({ state: 'hidden', timeout: clickTimeout });
  return { taskId, at, marker };
}

async function completedWrite(page, timeout, fileName, allowDownload) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const observed = await page.waitForFunction(({ fileName, allowDownload }) => {
      const m = window.__nm;
      if (m.lastWrite?.file === fileName) return { route: 'handle', end: m.lastWrite.end };
      if (allowDownload && m.downloadAt) return { route: 'download', end: m.downloadAt };
      if (document.querySelector('[data-ops-foreign-changes-save]')) return { button: '[data-ops-foreign-changes-save]' };
      if (document.querySelector('[data-ops-ifc-schema-choice="IFC4X3_ADD2"]')) return { button: '[data-ops-ifc-schema-choice="IFC4X3_ADD2"]' };
      return false;
    }, { fileName, allowDownload }, { timeout: Math.max(1, timeout - (Date.now() - start)) });
    const result = await observed.jsonValue();
    if (!result.button) return result;
    await page.locator(result.button).click({ timeout: Math.max(1, timeout - (Date.now() - start)) });
  }
  throw new Error('Geen voltooide schrijfactie');
}

export async function fileActions({ page, dataset, flags, phases, timeout, longest, fail, skip }) {
  await startTrace(page);
  const toggle = page.locator('[data-ops-autosave]');
  const setAutoSave = async enabled => {
    if (await toggle.getAttribute('aria-checked') !== String(enabled)) await toggle.click();
    await page.waitForFunction(v => window.__OPS__.store.getState().autoSaveToFile === v, enabled, { timeout });
  };
  const attempt = async (phase, fn) => {
    try { await fn(); } catch (err) {
      const notices = await page.evaluate(() => window.__OPS__.store.getState().ui.notifications.slice(-3).map(n => n.messageKey)).catch(() => []);
      const message = String(err.message).split('\n').filter(Boolean);
      fail(phase, [message[0], message.find(line => line.includes('waiting for ')), ...notices].filter(Boolean).join(' '));
    }
  };
  const measureWrite = async (phase, marker, key, target) => {
    let download;
    const downloaded = event => { download = event; };
    page.on('download', downloaded);
    try {
      await page.evaluate(({ phase, target }) => {
        Object.assign(window.__nm, { lastWrite: null, downloadAt: null, permissionTimes: [], autoTarget: phase === 'fileAutoSave' ? target : null,
          steps: [], stepsOn: true });
      }, { phase, target });
      const markStart = await markTrace(page, `ops:phase:${phase}:start`);
      const timeEdit = phase === 'save' && dataset.taskTimeScenario ? await editTaskTime(page, dataset, timeout) : null;
      const structureEdit = phase === 'save' && dataset.taskStructureScenario ? await editTaskStructure(page, dataset, timeout) : null;
      const relationEdit = phase === 'save' && dataset.relationScenario ? await editRelation(page, dataset, timeout) : null;
      const resourceEdit = phase === 'save' && dataset.resourceScenario ? await editResources(page, dataset, timeout) : null;
      const calendarEdit = phase === 'save' && dataset.calendarScenario ? await editCalendar(page, dataset, timeout) : null;
      const projectSettingsEdit = phase === 'save' && dataset.projectSettingsScenario ? await editProjectSettings(page, dataset, timeout) : null;
      const editAction = timeEdit ?? structureEdit ?? relationEdit ?? resourceEdit ?? calendarEdit ?? projectSettingsEdit;
      const { taskId, at: edit, editMs, editStoreMs } = editAction ?? await rename(page, marker, timeout);
      if (editAction) marker = editAction.marker;
      let start = edit;
      const profiled = (process.env.OPS_MEET_CPU_PROFILE ?? '').split(',').includes(phase);
      const cdp = profiled ? await page.context().newCDPSession(page) : null;
      if (cdp) {
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
        await cdp.send('Profiler.start');
      }
      if (key) {
        await page.keyboard.press(key);
        start = await page.evaluate(() => window.__nm.input.keydown);
      }
      const completion = await completedWrite(page, timeout, target, phase === 'saveAs');
      await markTrace(page, `ops:phase:${phase}:end`);
      if (cdp) {
        const { profile } = await cdp.send('Profiler.stop');
        const marks = await page.evaluate(() => ({ now: performance.now(), origin: performance.timeOrigin }));
        writeFileSync(`${process.env.OPS_MEET_CPU_PROFILE_DIR ?? '.'}/${process.env.OPS_MEET_SCENARIO ?? 'x'}-${dataset.tasks}-${phase}-${Date.now()}.cpuprofile`,
          JSON.stringify({ ...profile, opsMarks: { ...marks, edit, key: start, end: completion.end } }));
        await cdp.detach();
      }
      const route = completion.route;
      let end = completion.end;
      if (phase === 'fileAutoSave') {
        start = await page.evaluate(([edit, end]) => window.__nm.permissionTimes.find(t => t >= edit && t <= end), [edit, end]);
        if (start == null) throw new Error('Schrijfrechtcontrole van de AutoSave-tik niet gezien');
      }
      const steps = await page.evaluate(([edit, from, to]) => {
        window.__nm.stepsOn = false;
        const lt = window.__nm.longTasks ? window.__nm.longTasks(from, to).map(e => ({ t: e.s, kind: 'longtask', ms: Math.round(e.d) })) : [];
        return [...(window.__nm.steps ?? []).filter(s => s.t >= Math.min(edit, from) - 1 && s.t <= to + 1), ...lt].sort((a, b) => a.t - b.t)
          .map(s => ({ ...s, t: Math.round((s.t - from) * 10) / 10 }));
      }, [edit, start, end]);
      let path, name = target;
      if (route === 'download') {
        download ??= await page.waitForEvent('download', { timeout });
        name = download.suggestedFilename();
        if (!name.toLowerCase().endsWith('.' + dataset.format)) throw new Error('Verkeerde downloadextensie');
        path = await download.path();
        end = await page.evaluate(() => performance.now());
      } else {
        path = await snapshotHandle(page, target, timeout);
      }
      const reopened = await reopenSaved(page, { dataset, flags, marker, taskId, target: name, path, timeout, original: phases.open });
      let measuredTimeEdit = {};
      if (timeEdit) {
        await page.waitForFunction(() => !window.__OPS__.store.getState().isDirty, null, { timeout });
        const proof = await page.evaluate(() => ({ verification: window.__OPS__.store.getState().ifcSource?.renameProof?.checked ?? null,
          timeProof: window.__nm.timeProof ?? null, sourceProof: window.__nm.sourceProof ?? null }));
        const expected = dataset.taskTimeScenario === 'all-f5' ? dataset.tasks : dataset.taskTimeScenario === 'duration' ? 1 : null;
        if (dataset.requireTaskTimeProof && (proof.verification !== 'task-time' || !proof.timeProof?.proved ||
          expected !== null && proof.timeProof.changed !== expected)) {
          throw new Error('Taaktijden: verkeerd opslagbewijs of taakaantal ' + JSON.stringify(proof));
        }
        measuredTimeEdit = { ...proof, startingDuration: timeEdit.duration, affectedCount: timeEdit.f5?.count ?? 0,
          f5Ms: timeEdit.f5?.ms ?? null, f5ToFileMs: timeEdit.f5 ? end - timeEdit.f5.start : null };
      }
      if (structureEdit) {
        await page.waitForFunction(() => !window.__OPS__.store.getState().isDirty, null, { timeout });
        const proof = await page.evaluate(() => ({ verification: window.__OPS__.store.getState().ifcSource?.renameProof?.checked ?? null,
          structureProof: window.__nm.structureProof ?? null, sourceProof: window.__nm.sourceProof ?? null }));
        if (dataset.requireTaskStructureProof && (proof.verification !== 'task-structure' || !proof.structureProof?.proved)) {
          throw new Error('Taakstructuur: verkeerd opslagbewijs ' + JSON.stringify(proof));
        }
        measuredTimeEdit = proof;
      }
      if (relationEdit) {
        await page.waitForFunction(() => !window.__OPS__.store.getState().isDirty, null, { timeout });
        const proof = await page.evaluate(() => ({ verification: window.__OPS__.store.getState().ifcSource?.renameProof?.checked ?? null,
          relationProof: window.__nm.relationProof ?? null, sourceProof: window.__nm.sourceProof ?? null }));
        if (dataset.requireRelationProof && (proof.verification !== 'relations' || !proof.relationProof?.proved || proof.relationProof.changed !== 1)) {
          throw new Error('Relatie: verkeerd opslagbewijs ' + JSON.stringify(proof));
        }
        measuredTimeEdit = proof;
      }
      if (resourceEdit) {
        await page.waitForFunction(() => !window.__OPS__.store.getState().isDirty, null, { timeout });
        const proof = await page.evaluate(() => ({ verification: window.__OPS__.store.getState().ifcSource?.renameProof?.checked ?? null,
          resourcesProof: window.__nm.resourcesProof ?? null, sourceProof: window.__nm.sourceProof ?? null }));
        if (dataset.requireResourcesProof && (proof.verification !== 'resources' || !proof.resourcesProof?.proved)) {
          throw new Error('Resource: verkeerd opslagbewijs ' + JSON.stringify(proof));
        }
        measuredTimeEdit = proof;
      }
      if (calendarEdit) {
        await page.waitForFunction(() => !window.__OPS__.store.getState().isDirty, null, { timeout });
        const proof = await page.evaluate(() => ({ verification: window.__OPS__.store.getState().ifcSource?.renameProof?.checked ?? null,
          calendarsProof: window.__nm.calendarsProof ?? null, sourceProof: window.__nm.sourceProof ?? null }));
        if (dataset.requireCalendarsProof && (proof.verification !== 'calendars' || !proof.calendarsProof?.proved)) {
          throw new Error('Kalender: verkeerd opslagbewijs ' + JSON.stringify(proof));
        }
        measuredTimeEdit = proof;
      }
      if (projectSettingsEdit) {
        await page.waitForFunction(() => !window.__OPS__.store.getState().isDirty, null, { timeout });
        const proof = await page.evaluate(() => ({ verification: window.__OPS__.store.getState().ifcSource?.renameProof?.checked ?? null,
          projectSettingsProof: window.__nm.projectSettingsProof ?? null, sourceProof: window.__nm.sourceProof ?? null }));
        if (dataset.requireProjectSettingsProof && (proof.verification !== 'project-settings' || !proof.projectSettingsProof?.proved)) {
          throw new Error('Projectinstellingen: verkeerd opslagbewijs ' + JSON.stringify(proof));
        }
        measuredTimeEdit = proof;
      }
      phases[phase] = { ok: true, route, bytes: statSync(path).size, reopened, ms: end - start, editToFileMs: end - edit, editMs, editStoreMs,
        ...measuredTimeEdit, steps, ...(markStart != null ? { clock: { mark: markStart, edit, start, end } } : {}),
        longestTaskMs: await longest(start, end), editLongestTaskMs: await longest(edit, end) };
    } finally { page.off('download', downloaded); }
  };
  if (!skip.has('save')) await attempt('save', async () => {
    if ((!dataset.taskTimeScenario && !dataset.taskStructureScenario && !dataset.relationScenario && !dataset.resourceScenario
      && !dataset.calendarScenario && !dataset.projectSettingsScenario)
      || await page.evaluate(() => window.__OPS__.store.getState().autoSaveToFile)) await setAutoSave(false);
    await measureWrite('save', 'Meting-Opslaan', 'Control+s', dataset.file);
  });
  if (!skip.has('autosave')) await attempt('fileAutoSave', async () => {
    await setAutoSave(true);
    try {
      await measureWrite('fileAutoSave', 'Meting-Automatisch', null, dataset.file);
    } finally { await setAutoSave(false); }
  });
  if (!skip.has('saveAs')) await attempt('saveAs', () => measureWrite('saveAs', 'Meting-Kopie', 'Control+Shift+s', 'kopie-' + dataset.file));
  let recoveryTaskId;
  if (!skip.has('recovery') || !skip.has('autosave')) await attempt('autosave', async () => {
    await setAutoSave(false);
    await page.evaluate(() => { window.__nm.recoveryMarker = 'Meting-Herstel'; });
    await markTrace(page, 'ops:phase:autosave:start');
    const { taskId, at: edit } = await rename(page, 'Meting-Herstel', timeout);
    recoveryTaskId = taskId;
    const handle = await page.waitForFunction(() => window.__nm.idb.find(x => x.marked && x.ok), null, { timeout });
    const tx = await handle.jsonValue();
    await markTrace(page, 'ops:phase:autosave:end');
    const start = await page.evaluate(() => window.__nm.snapshotStart);
    if (start == null || start < edit || tx.end < start) throw new Error('Geen begin van de bijbehorende herstelserialisatie gezien');
    phases.autosave = { ok: true, ms: tx.end - start, editToCommitMs: tx.end - edit, idbTransactionMs: tx.end - tx.start,
      ifcChars: tx.bytes, longestTaskMs: await longest(start, tx.end) };
  });
  return recoveryTaskId;
}

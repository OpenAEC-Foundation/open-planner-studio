import { barPoint, expect, seedProject, state, test } from './fixtures/ops';

test.use({ viewport: { width: 1600, height: 900 } });

test('Gantt bodydrag wijzigt de datum en Ctrl+Z herstelt exact één handeling', async ({ page, ops: _ops }) => {
  const [taskId] = await seedProject(page, [{
    name: 'Sleepbare taak',
    start: '2026-09-07',
    finish: '2026-09-18',
    durationDays: 10,
  }]);
  const before = await state(page);
  const beforeTask = before.tasks.find(task => task.id === taskId)!;
  const point = await barPoint(page, taskId);

  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 72, point.y, { steps: 6 });
  await page.mouse.up();

  await expect.poll(() => state(page).then(snapshot => (
    snapshot.tasks.find(task => task.id === taskId)?.scheduleStart
  ))).not.toBe(beforeTask.scheduleStart);
  const dragged = await state(page);
  expect(dragged.undoDepth).toBe(before.undoDepth + 1);
  expect(dragged.redoDepth).toBe(0);

  await page.keyboard.press('Control+z');

  await expect.poll(() => state(page).then(snapshot => (
    snapshot.tasks.find(task => task.id === taskId)?.scheduleStart
  ))).toBe(beforeTask.scheduleStart);
  const restored = await state(page);
  const restoredTask = restored.tasks.find(task => task.id === taskId)!;
  expect(restoredTask.scheduleFinish).toBe(beforeTask.scheduleFinish);
  expect(restored.undoDepth).toBe(before.undoDepth);
  expect(restored.redoDepth).toBe(before.redoDepth + 1);

  const milestoneId = await page.evaluate((predecessorId) => {
    const s = window.__OPS__!.store.getState();
    const id = s.addTask({ name: 'Oplevering', isMilestone: true });
    window.__OPS__!.store.getState().addSequence({ predecessorId, successorId: id, type: 'FINISH_FINISH', lagDays: 0 });
    window.__OPS__!.store.getState().runCPM();
    return id;
  }, taskId);
  const milestoneTime = () => page.evaluate((id) => {
    const t = window.__OPS__!.store.getState().tasks.find(task => task.id === id)!;
    return { start: t.time.scheduleStart, finish: t.time.scheduleFinish, duration: t.time.scheduleDuration };
  }, milestoneId);
  const msBefore = await milestoneTime();
  expect(msBefore.duration).toBe(0);
  const msUndoBefore = (await state(page)).undoDepth;
  const originalMilestonePoint = await barPoint(page, milestoneId);
  for (const edge of ['body', 'right'] as const) {
    const msPoint = await barPoint(page, milestoneId, edge);
    await page.mouse.move(msPoint.x - (edge === 'right' ? 1 : 0), msPoint.y);
    await page.mouse.down();
    await page.mouse.move(msPoint.x + 72, msPoint.y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => milestoneTime().then(t => t.start)).not.toBe(msBefore.start);
    const moved = await milestoneTime();
    expect(moved.finish).toBe(moved.start);
    expect(moved.duration).toBe(0);
    expect((await state(page)).undoDepth).toBe(msUndoBefore + 1);
    await page.keyboard.press('Control+z');
    await expect.poll(() => milestoneTime()).toEqual(msBefore);
    await expect.poll(() => page.evaluate(id => window.__OPS__!.gantt.taskBarPoint(id), milestoneId), {
      message: 'na undo staat de getekende mijlpaal weer op de oorspronkelijke plek',
    }).toEqual(originalMilestonePoint);
  }
  const msPoint = await barPoint(page, milestoneId);
  await page.mouse.move(msPoint.x, msPoint.y);
  await page.mouse.down();
  await page.mouse.move(msPoint.x + 72, msPoint.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => milestoneTime().then(t => t.start)).not.toBe(msBefore.start);
  const dropped = await milestoneTime();
  await page.keyboard.press('F5');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().scheduleStale)).toBe(false);
  const calculated = await page.evaluate((id) => {
    const t = window.__OPS__!.store.getState().tasks.find(task => task.id === id)!;
    return { start: t.time.earlyStart, constraint: t.constraint?.type };
  }, milestoneId);
  expect(calculated).toEqual({ start: dropped.start, constraint: 'SNET' });

  const looseId = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const b = [{ start: 0, end: 1440 }];
    s.setCalendar({
      ...s.calendar, workDays: [1, 2, 3, 4, 5, 6, 7], workStartHour: 0, workEndHour: 24, hoursPerDay: 24,
      simpleBreakStartMinute: undefined, simpleBreakDurationMinutes: undefined,
      workTime: { byWeekday: { 1: b, 2: b, 3: b, 4: b, 5: b, 6: b, 7: b } },
    });
    const id = window.__OPS__!.store.getState().addTask({ name: 'Los moment', isMilestone: true });
    window.__OPS__!.store.getState().runCPM();
    return id;
  });
  const looseTime = () => page.evaluate((id) => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.time, looseId);
  const looseName = () => page.evaluate((id) => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.name, looseId);
  await page.evaluate((id) => window.__OPS__!.store.getState().updateTask(id, { name: 'Eerst hernoemd' }), looseId);
  const looseBefore = await looseTime();
  const looseUndo = (await state(page)).undoDepth;
  const loosePoint = await barPoint(page, looseId);
  await page.mouse.move(loosePoint.x, loosePoint.y);
  await page.mouse.down();
  await page.mouse.move(loosePoint.x + 72, loosePoint.y, { steps: 6 });
  await expect.poll(() => looseTime().then(t => t.earlyStart)).not.toBe(looseBefore.earlyStart);
  await page.mouse.move(loosePoint.x, loosePoint.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => looseTime()).toEqual(looseBefore);
  expect((await state(page)).undoDepth).toBe(looseUndo);
  await page.mouse.move(loosePoint.x, loosePoint.y);
  await page.mouse.down();
  await page.mouse.move(loosePoint.x + 8, loosePoint.y, { steps: 2 });
  await page.mouse.up();
  expect(await looseTime()).toEqual(looseBefore);
  expect((await state(page)).undoDepth).toBe(looseUndo);
  expect(await looseName()).toBe('Eerst hernoemd');

  const followerId = await page.evaluate((predecessorId) => {
    const ops = window.__OPS__!.store;
    const id = ops.getState().addTask({ name: 'Volgt op een voorganger' });
    ops.getState().addSequence({ predecessorId, successorId: id, type: 'FINISH_START', lagDays: 0 });
    ops.getState().runCPM();
    return id;
  }, taskId);
  const followerTime = () => page.evaluate((id) => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.time, followerId);
  const followerBefore = await followerTime();
  expect(followerBefore.scheduleStart).not.toBe(followerBefore.earlyStart);
  const followerUndo = (await state(page)).undoDepth;
  for (const path of [[5], [72, 0]]) {
    const followerPoint = await barPoint(page, followerId);
    await page.mouse.move(followerPoint.x, followerPoint.y);
    await page.mouse.down();
    for (const dx of path) await page.mouse.move(followerPoint.x + dx, followerPoint.y, { steps: 3 });
    await page.mouse.up();
    expect(await followerTime()).toEqual(followerBefore);
    expect((await state(page)).undoDepth).toBe(followerUndo);
  }
});


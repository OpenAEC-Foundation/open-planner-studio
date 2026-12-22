import type { AppState } from '@/state/appStore';
import type { Command, CommandContext, CommandResult } from './command';
import { ZOOM_STEP } from '@/utils/ganttViewport';
import { saveShowHistogram } from '@/utils/settingsStore';
import { okEnvelope } from './helpers';

const NO_PARAMS = { type: 'object', properties: {}, additionalProperties: false } as const;

const SHOW_PARAMS = {
  type: 'object',
  properties: { show: { type: 'boolean', description: 'Omitted: switch it to the other state.' } },
  additionalProperties: false,
} as const;

function done(ctx: CommandContext, data: unknown): CommandResult {
  return { ok: true, envelope: okEnvelope(ctx), data };
}

function zoomBy(step: number): Command['run'] {
  return (_params, ctx) => {
    const s = ctx.app.store.getState();
    s.setZoom(s.view.zoom + step);
    return done(ctx, { zoom: ctx.app.store.getState().view.zoom });
  };
}

function showPanel(read: (s: AppState) => boolean, write: (s: AppState, show: boolean) => void): Command['run'] {
  return (params, ctx) => {
    const s = ctx.app.store.getState();
    const { show } = params as { show?: boolean };
    const next = show ?? !read(s);
    write(s, next);
    return done(ctx, { shown: next });
  };
}

export const viewCommands: Command[] = [
  {
    id: 'view.zoomIn',
    description: 'Zoom the Gantt chart in one step.',
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    run: zoomBy(ZOOM_STEP),
  },
  {
    id: 'view.zoomOut',
    description: 'Zoom the Gantt chart out one step.',
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    run: zoomBy(-ZOOM_STEP),
  },
  {
    id: 'view.histogram',
    description: 'Show or hide the resource histogram below the Gantt chart.',
    policy: 'look',
    needsApp: true,
    params: SHOW_PARAMS,
    run: showPanel((s) => s.ui.showHistogram, (s, show) => {
      s.setUI({ showHistogram: show });
      void saveShowHistogram(show);
    }),
  },
  {
    id: 'view.warnings',
    description: 'Show or hide the panel with schedule warnings.',
    policy: 'look',
    needsApp: true,
    params: SHOW_PARAMS,
    run: showPanel((s) => s.ui.showWarningsPanel, (s, show) => s.setUI({ showWarningsPanel: show })),
  },
];

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { PageRegions, PaperRect } from '@/services/print/reportPaper';
import {
  MIN_ZONE_PERCENT, REPORT_BANDS, ZONE_POSITIONS, resizeZone, swapZones, zoneEdges,
  type BandLayout, type ReportBand, type ZoneContent, type ReportZones, type ZoneAddress, type ZonePosition,
} from '@/utils/reportZones';
import type { ImageFailure, ImageTarget } from './useZoneImages';

export type ZoneEditor = 'field' | 'text' | 'image';
export type BandSelection = { editor?: ZoneEditor; band: ReportBand | 'legend'; position: ZonePosition };
export interface ZoneControls {
  zones: ReportZones;
  selection: BandSelection;
  selectBand: (selection: BandSelection) => void;
  change: (zones: ReportZones) => void;
  pickImage: (address: ZoneAddress, target: ImageTarget) => void;
  pending: boolean;
  refusal: ImageFailure | null;
  hasLogo: boolean;
}

export const ZoneContext = createContext<ZoneControls | null>(null);

export function useZoneLabels() {
  const { t } = useTranslation('report');
  const label = (field: ZoneContent) => {
    if (typeof field !== 'string') return t(field.kind === 'image' ? 'studio.zones.image' : 'studio.zones.text');
    switch (field) {
      case 'company': case 'contact': case 'logo': return t(`studio.headerFooter.${field}`);
      case 'statusDate': return t('tableReports.statusDate');
      default: return t(`studio.zones.${field}`);
    }
  };
  const place = (position: ZonePosition) => position === 'center'
    ? t('studio.zones.center') : t(`studio.headerFooter.logoPositions.${position}`);
  const address = ({ band, position }: ZoneAddress) => t(band === 'header' ? 'studio.zones.above' : 'studio.zones.below', { position: place(position) });
  return { label, place, address };
}

function slotAt(e: PointerEvent): ZoneAddress | null {
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-rs-paper-slot]');
  const band = REPORT_BANDS.find(b => b === target?.dataset.rsPaperSlot);
  const position = ZONE_POSITIONS.find(p => p === target?.dataset.rsZone);
  return band && position ? { band, position } : null;
}

type Drag = { from: ZoneAddress; to: ZoneAddress | null };
type DragState = { current: Drag | null; set: (value: Drag | null) => void };

export function ZoneStrip({ controls, band, drag }: {
  controls: ZoneControls;
  band: ReportBand;
  drag?: DragState;
}) {
  const { t } = useTranslation('report');
  const { label, place, address } = useZoneLabels();
  const { zones, change, selection, selectBand } = controls;
  const old = zones[band];
  const [resize, setResize] = useState<{ index: 0 | 1; cuts: BandLayout['cuts'] } | null>(null);
  const layout = resize ? { ...old, cuts: resize.cuts } : old;
  const strip = useRef<HTMLDivElement>(null);
  const resizing = resize !== null;
  const dragging = !!drag?.current;
  const cancelDrag = drag?.set;
  useEffect(() => {
    if (!resizing && !dragging) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      cancelDrag?.(null);
      setResize(null);
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [resizing, dragging, cancelDrag]);

  const setCuts = (cuts: BandLayout['cuts']) => {
    if (cuts[0] !== old.cuts[0] || cuts[1] !== old.cuts[1]) change({ ...zones, [band]: { ...old, cuts } });
  };
  const pointerCuts = (e: PointerEvent, index: 0 | 1) => {
    const rect = strip.current?.getBoundingClientRect();
    return rect?.width ? resizeZone(old.cuts, index, 100 * (e.clientX - rect.left) / rect.width) : old.cuts;
  };
  const selectOrSwap = (to: ZoneAddress, from: ZoneAddress) => {
    if (from.band !== to.band || from.position !== to.position) change(swapZones(zones, from, to));
    const clicked = from.band === to.band && from.position === to.position;
    if (clicked && zones[to.band][to.position] === 'logo' && !controls.hasLogo) controls.pickImage(to, 'logo');
    selectBand(to);
  };

  return (
    <div ref={strip} className={drag ? 'rs-zone-strip rs-zone-on-paper' : 'rs-zone-strip rs-zone-widths'}
      dir="ltr" role={drag ? undefined : 'group'} aria-label={drag ? undefined : t('studio.zones.widths')} data-rs-band={band}
      onClick={e => e.stopPropagation()}>
      {ZONE_POSITIONS.map(position => {
        const [start, end] = zoneEdges(layout, position);
        const here = { band, position };
        const target = drag?.current?.to;
        const chosen = selection.band === band && selection.position === position;
        const content = old[position];
        const prompt = content === 'logo' && !controls.hasLogo ? t('studio.zones.pickLogo')
          : content === 'empty' ? t('studio.zones.choose')
          : typeof content !== 'string' && content.kind === 'text' && !content.text.trim() ? t('studio.zones.type') : '';
        const full = t('studio.zones.fieldPosition', { position: address(here), field: label(old[position]) });
        return (
          <button type="button" key={position} className="rs-zone-slot" aria-label={full} title={full}
            aria-pressed={chosen} tabIndex={drag ? -1 : 0} data-rs-zone={position} data-rs-paper-slot={drag ? band : undefined}
            data-destination={target?.band === band && target.position === position || undefined}
            style={{ left: start + '%', width: end - start + '%' }}
            onClick={() => { if (!drag) selectBand(here); }}
            onPointerDown={e => {
              if (!drag || e.button !== 0 || !e.isPrimary) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.set({ from: here, to: null });
            }}
            onPointerMove={e => {
              if (!drag?.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const to = slotAt(e);
              if (target?.band !== to?.band || target?.position !== to?.position) drag.set({ ...drag.current, to });
            }}
            onPointerUp={e => {
              if (!drag?.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const to = slotAt(e);
              if (to) selectOrSwap(to, drag.current.from);
              drag.set(null);
            }}
            onLostPointerCapture={() => drag?.set(null)}>
            {drag && prompt && <span className="rs-zone-invite"><span aria-hidden="true">+</span> <span>{prompt}</span></span>}
            {!drag && (
              <>
                <span className="rs-zone-place" dir="auto">{place(position)}</span>
                <span className="rs-zone-initial" aria-hidden="true">{Array.from(place(position))[0]}</span>
                <span>{end - start}%</span>
              </>
            )}
          </button>
        );
      })}
      {([0, 1] as const).map(index => {
        const min = (index === 0 ? 0 : old.cuts[0]) + MIN_ZONE_PERCENT;
        const max = (index === 0 ? old.cuts[1] : 100) - MIN_ZONE_PERCENT;
        const title = t('studio.zones.divide', { left: place(ZONE_POSITIONS[index]), right: place(ZONE_POSITIONS[index + 1]) });
        return (
          <div className="rs-zone-divider" key={index} data-resizing={resize?.index === index || undefined}
            style={{ left: layout.cuts[index] + '%' }} role="slider" aria-orientation="horizontal"
            aria-label={title} aria-valuemin={min} aria-valuemax={max} aria-valuenow={layout.cuts[index]}
            aria-valuetext={layout.cuts[index] + '%'} tabIndex={drag ? -1 : 0} title={title}
            onKeyDown={e => {
              const step = e.shiftKey ? 5 : 1;
              const value = old.cuts[index];
              const next = e.key === 'Home' ? min : e.key === 'End' ? max
                : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? value - step
                : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? value + step : null;
              if (next === null) return;
              e.preventDefault();
              e.stopPropagation();
              setCuts(resizeZone(old.cuts, index, next));
            }}
            onPointerDown={e => {
              if (e.button !== 0 || !e.isPrimary) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setResize({ index, cuts: old.cuts });
            }}
            onPointerMove={e => {
              if (resize?.index === index && e.currentTarget.hasPointerCapture(e.pointerId)) setResize({ index, cuts: pointerCuts(e, index) });
            }}
            onPointerUp={e => {
              if (resize?.index !== index || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
              setCuts(pointerCuts(e, index));
              setResize(null);
            }}
            onLostPointerCapture={() => setResize(null)}>
            {resize?.index === index && <span>{layout.cuts[index]}%</span>}
          </div>
        );
      })}
    </div>
  );
}

export function PaperZones({ bands, rectStyle }: { bands: PageRegions['bands']; rectStyle: (r: PaperRect) => CSSProperties }) {
  const controls = useContext(ZoneContext);
  const [drag, setDrag] = useState<Drag | null>(null);
  if (!controls) return null;
  return (
    <div aria-hidden="true">
      {controls.selection.band !== 'legend' && REPORT_BANDS.map(band => {
        const rect = bands[band];
        return rect && controls.zones[band].visible && (
          <div key={band} className="rs-paper-band" style={rectStyle(rect)}>
            <ZoneStrip controls={controls} band={band} drag={{ current: drag, set: setDrag }} />
          </div>
        );
      })}
      {bands.legend && controls.selection.band === 'legend' && (
        <div className="rs-legend-focus" style={rectStyle(bands.legend)} />
      )}
    </div>
  );
}

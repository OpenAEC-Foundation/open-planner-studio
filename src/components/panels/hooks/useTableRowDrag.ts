// Verticaal rijen slepen in het DOM-taakraster. Aangeroepen door
// `TaskGridSurface` in `task-grid/FullTaskGrid.tsx`, dus zowel op de Tabel-tab (`FullTaskGrid`) als
// in de takenlijst links van de Gantt (`GanttTaskGrid`). Het canvas heeft geen eigen rijsleep: een
// verticale balkbody-sleep draagt zijn kandidaat via `ganttRowDragBridge` aan déze hook over.
// Twee fasen (kandidaat → gepromoveerde sleep), drempel `ROW_DRAG_THRESHOLD` (geïmporteerd, niet
// gedupliceerd), zone-verdeling 25 / 50 / 25, en muteren gebeurt UITSLUITEND op mouseup, dus één
// sleep = één undo-stap.
//
// De droplogica zelf zit in `resolveDropTarget` (`@/engine/view/dropTarget`) en wordt hier alleen
// aangeroepen; die blijft de enige autoriteit over waar een gesleepte taak landt.
//
// De rij-MEETING gaat via het DOM: `document.elementFromPoint` + `getBoundingClientRect` op de
// rij-elementen (die daarvoor een `data-ops-row-index`-attribuut dragen, gezet in `DataGridCore`).

import { RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { ViewRow } from '@/engine/view/visibleRows';
import type { Task } from '@/types/task';
import { resolveDropTarget, type DropTarget } from '@/engine/view/dropTarget';
import { shouldPromoteToRowDrag } from '@/engine/taskGrid/rowDragIntent';
import { ROW_DRAG_THRESHOLD } from '@/components/canvas/hooks/constants';
import { useLatestRef } from '@/hooks/useLatestRef';
import { listenWindowDrag } from '@/hooks/listenWindowDrag';

/** Nog ONDER de drempel: alleen onthouden vanaf waar we meten. Blijft de sleep onder de drempel
 *  tot mouseup, dan gebeurt er niets en volgt de gewone klik/selectie. */
export interface TableRowDragCandidate {
  taskId: string;
  /** Een ingeklapte mijlpalenreeks (#868): de hele reeks verhuist; `taskId` is de kop. */
  taskIds?: string[];
  startClientX: number;
  startClientY: number;
}

/** Actieve rijsleep (na de drempel). `dropTarget` is het actuele `moveTaskTo`-doel (null = geen
 *  geldig doel); `hoverRowIndex`/`hoverZone` voeden de indicator op de rij zelf. */
interface TableRowDragState {
  taskId: string;
  taskIds?: string[];
  hoverRowIndex: number | null;
  hoverZone: 'before' | 'after' | 'nest' | null;
  dropTarget: DropTarget | null;
}

interface UseTableRowDragOptions {
  /** De VOLLEDIGE `viewRows` (inclusief groepsrijen) — `resolveDropTarget` indexeert hierin. */
  rows: readonly ViewRow[];
  tasksById: ReadonlyMap<string, Task>;
  moveTaskTo: (id: string, target: DropTarget) => void;
  /** De huidige selectie. Sleep je een rij die daar deel van uitmaakt
   *  én telt de selectie meer dan één taak, dan verhuist de HELE groep (`moveTasksTo`). Sleep je
   *  een niet-geselecteerde rij, dan verhuist alleen die rij en blijft de selectie elders met rust
   *  — het gedrag dat men uit MS Project en de bestandsverkenner kent. */
  selectedTaskIds: string[];
  moveTasksTo: (ids: string[], target: DropTarget) => void;
  /** = `isTreeMode(view)`. Wordt door de AANROEPER bepaald (`TaskGridSurface`), niet door deze hook. */
  enabled: boolean;
  /** Aangeroepen wanneer er écht gesleept wordt (drempel gehaald) terwijl `enabled` false is —
   *  zo krijgt de gebruiker de uitleg te zien bij een echte poging, niet bij elke klik. */
  onBlocked?: () => void;
  /** Gedeelde vlag met de click-handler: onderdrukt de eerstvolgende click ná een rijsleep. */
  justDraggedRef: RefObject<boolean>;
  /** Het grid-element zelf. Staat de pointer NIET boven een rij (bv. boven het Gantt-canvas naast
   *  het grid, bij een overgedragen balkbody-sleep — zie `ganttRowDragBridge`), dan wordt de rij op
   *  dezelfde HOOGTE binnen dit element gezocht. Rijen in grid en canvas delen hun verticale
   *  positie, dus dat is exact de rij waar de balk visueel overheen hangt. Zonder ref: alleen
   *  rijen recht onder de pointer. */
  probeRootRef?: RefObject<HTMLElement | null>;
}

/** Terugval voor een pointer die niet boven een rij staat: zoek binnen `root` de rij die deze
 *  hoogte beslaat.
 *
 *  Uitsluitend op Y, en zonder `elementFromPoint`: een prik op een vaste X hangt af van wat daar
 *  toevallig ligt (in RTL landt hij op `.gantt-workspace-splitter`). De rijen dragen hun index al
 *  als attribuut, dus er valt niets te raden — dit is ook immuun voor overlays en portals boven
 *  het grid.
 *
 *  Buiten de verticale band van het grid, boven de kop of onder de laatste rij beslaat geen enkele
 *  rij deze hoogte, dus blijft het antwoord "geen rij". */
function probeRowInRoot(root: HTMLElement | null, clientY: number): Element | null {
  if (!root) return null;
  const rect = root.getBoundingClientRect();
  if (clientY < rect.top || clientY > rect.bottom) return null;
  for (const row of root.querySelectorAll('[data-ops-row-index]')) {
    const rowRect = row.getBoundingClientRect();
    if (clientY >= rowRect.top && clientY < rowRect.bottom) return row;
  }
  return null;
}

function clearNonEmptySelection(): void {
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed) selection.removeAllRanges();
}

function lockRowDragSelection(kind: 'active' | 'blocked'): () => void {
  const root = document.documentElement;
  root.dataset.opsRowDragging = kind;
  const preventSelectStart = (event: Event) => {
    event.preventDefault();
  };
  window.addEventListener('selectstart', preventSelectStart, true);
  document.getSelection()?.removeAllRanges();
  return () => {
    delete root.dataset.opsRowDragging;
    window.removeEventListener('selectstart', preventSelectStart, true);
  };
}

export function useTableRowDrag({ rows, tasksById, moveTaskTo, selectedTaskIds, moveTasksTo, enabled, onBlocked, justDraggedRef, probeRootRef }: UseTableRowDragOptions) {
  const [dragState, setDragState] = useState<TableRowDragState | null>(null);
  const optionsRef = useLatestRef({
    rows,
    tasksById,
    moveTaskTo,
    selectedTaskIds,
    moveTasksTo,
    enabled,
    onBlocked,
    justDraggedRef,
    probeRootRef,
  });
  const endGestureRef = useRef<(() => void) | null>(null);
  const justDraggedClearRef = useRef<(() => void) | null>(null);

  /** Meet de rij onder de cursor via het DOM en vertaalt hem naar rijindex + zone + droptarget.
   *  Geen rij-element onder de cursor (of een groepsrij, die het attribuut niet draagt) ⇒ null. */
  const computeHover = useCallback((
    clientX: number,
    clientY: number,
    draggedTaskId: string,
  ): { rowIndex: number; zone: 'before' | 'after' | 'nest'; target: DropTarget | null } | null => {
    const current = optionsRef.current;
    const el = document.elementFromPoint(clientX, clientY)?.closest('[data-ops-row-index]')
      ?? probeRowInRoot(current.probeRootRef?.current ?? null, clientY);
    if (!el) return null;
    const rowIndex = Number(el.getAttribute('data-ops-row-index'));
    if (!Number.isFinite(rowIndex)) return null; // kapot/afwezig attribuut ⇒ als "niet gevonden"
    const rect = el.getBoundingClientRect();
    // 25/50/25-verdeling. Een overgedragen balkbody-sleep (`ganttRowDragBridge`) loopt ook hierdoor,
    // dus tabel en canvas reageren identiek op dezelfde verticale positie binnen een rij.
    const frac = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
    let zone: 'before' | 'after' | 'nest' = frac < 0.25 ? 'before' : frac > 0.75 ? 'after' : 'nest';
    // draggedTaskId gaat mee zodat de resolver compenseert voor de remove-dan-insert-verschuiving
    // bij herordenen binnen dezelfde ouder.
    let target = resolveDropTarget(current.rows, rowIndex, zone, current.tasksById, draggedTaskId);
    // Nestelen kan alleen op een summary; op een gewone taak geeft de middelste 50% van de rij dus
    // GEEN doel (de indicator zou over de halve rijhoogte wegvallen). Val in dat geval terug op de
    // dichtstbijzijnde rand-zone, en geef
    // die zone óók terug — zone en doel komen zo uit dezelfde berekening en de indicator kan niet
    // iets anders tonen dan waar de taak landt. `resolveDropTarget` blijft de enige autoriteit.
    if (zone === 'nest' && target === null) {
      zone = frac < 0.5 ? 'before' : 'after';
      target = resolveDropTarget(current.rows, rowIndex, zone, current.tasksById, draggedTaskId);
    }
    return { rowIndex, zone, target };
  }, [optionsRef]);

  // Opruimen van de "net-gesleept"-vlag, met een EXTRA vangnet dat een canvas niet nodig zou
  // hebben: een canvas is één blijvend element, dus daar volgt na de mouseup altijd een click.
  // In de DOM-tabel niet — begon de sleep op rij A en eindigt hij op rij B, dan herrendert de drop
  // de rijen en is het mouseup-doel losgekoppeld, waardoor Chromium HELEMAAL geen click meer
  // stuurt. De vlag zou dan blijven staan en de eerstvolgende echte klik
  // inslikken. Daarom wissen we óók bij de eerstvolgende mousedown:
  // die markeert onmiskenbaar een nieuwe interactie, en komt altijd vóór de bijbehorende click.
  // De click-listener blijft in de BUBBLE-fase, zodat de rij-onClick de vlag nog ziet en de
  // sleep-afsluitende klik wél onderdrukt wordt.
  const armJustDraggedClear = useCallback((): void => {
    optionsRef.current.justDraggedRef.current = true;
    justDraggedClearRef.current?.();
    const clear = () => {
      optionsRef.current.justDraggedRef.current = false;
      window.removeEventListener('click', clear);
      window.removeEventListener('mousedown', clear);
      justDraggedClearRef.current = null;
    };
    justDraggedClearRef.current = clear;
    window.addEventListener('click', clear);
    window.addEventListener('mousedown', clear);
  }, [optionsRef]);

  useEffect(() => () => {
    endGestureRef.current?.();
    const clear = justDraggedClearRef.current;
    if (!clear) return;
    window.removeEventListener('click', clear);
    window.removeEventListener('mousedown', clear);
    justDraggedClearRef.current = null;
  }, []);

  // Kandidaatfase: pas bij |dy| >= drempel ÉN een overwegend verticale beweging promoveren tot een
  // echte sleep. De canvas-kant mag zuiver op |dy| gaan (mousedown begint daar in de rijgutter, niet
  // op selecteerbare tekst); hier begint mousedown middenin een celwaarde, dus zonder de
  // asintentie-check van `shouldPromoteToRowDrag` promoveert een horizontale tekstselectie met wat
  // verticale muisruis onterecht tot een rijsleep.
  const startRowDrag = useCallback((next: TableRowDragCandidate) => {
    endGestureRef.current?.();

    type Active = { taskId: string; taskIds?: string[]; dropTarget: DropTarget | null };
    let phase: 'candidate' | 'active' | 'blocked' = 'candidate';
    let active: Active | null = null;
    let releaseLock: (() => void) | null = null;
    // Eén hoverberekening per animatieframe, met de LAATSTE muispositie: per mousemove (60–120 Hz)
    // mat hij het DOM, zocht de siblings in alle rijen en zette hij state, waardoor het hele raster
    // bij elke muisbeweging opnieuw renderde. Een ongewijzigde hover zet geen nieuwe state.
    let frame = 0;
    let pending: { x: number; y: number } | null = null;

    const applyHover = (point: { x: number; y: number }) => {
      if (!active) return;
      const hover = computeHover(point.x, point.y, active.taskId);
      active.dropTarget = hover?.target ?? null;
      const nextHover = {
        hoverRowIndex: hover?.rowIndex ?? null,
        hoverZone: hover?.zone ?? null,
        dropTarget: active.dropTarget,
      };
      setDragState(prev => {
        if (!prev) return null;
        const same = prev.hoverRowIndex === nextHover.hoverRowIndex && prev.hoverZone === nextHover.hoverZone
          && (prev.dropTarget === nextHover.dropTarget || (prev.dropTarget !== null && nextHover.dropTarget !== null
            && prev.dropTarget.parentId === nextHover.dropTarget.parentId
            && prev.dropTarget.childIndex === nextHover.dropTarget.childIndex));
        return same ? prev : { ...prev, ...nextHover };
      });
    };
    const applyPending = () => {
      frame = 0;
      const point = pending;
      pending = null;
      if (point) applyHover(point);
    };

    let stopListening: () => void = () => {};
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      pending = null;
      stopListening();
      releaseLock?.();
      releaseLock = null;
      if (endGestureRef.current === end) endGestureRef.current = null;
      if (phase === 'active') setDragState(null);
    };

    const promote = (e: MouseEvent) => {
      const options = optionsRef.current;
      if (!options.enabled) {
        phase = 'blocked';
        releaseLock = lockRowDragSelection('blocked');
        options.onBlocked?.();
        return;
      }
      phase = 'active';
      releaseLock = lockRowDragSelection('active');
      active = { taskId: next.taskId, ...(next.taskIds ? { taskIds: next.taskIds } : {}), dropTarget: null };
      const hover = computeHover(e.clientX, e.clientY, next.taskId);
      active.dropTarget = hover?.target ?? null;
      setDragState({
        taskId: next.taskId,
        ...(next.taskIds ? { taskIds: next.taskIds } : {}),
        hoverRowIndex: hover?.rowIndex ?? null,
        hoverZone: hover?.zone ?? null,
        dropTarget: active.dropTarget,
      });
    };

    const handleMouseMove = (e: MouseEvent) => {
      if ((e.buttons & 1) === 0) {
        end();
        return;
      }
      if (phase === 'candidate') {
        const dx = e.clientX - next.startClientX;
        const dy = e.clientY - next.startClientY;
        if (shouldPromoteToRowDrag(dx, dy, ROW_DRAG_THRESHOLD)) promote(e);
        return;
      }
      clearNonEmptySelection();
      if (phase !== 'active') return;
      pending = { x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(applyPending);
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const current = active;
      if (phase !== 'active' || !current) {
        end();
        return;
      }
      // Staat er nog een beweging in de wachtrij, dan telt die: het doel van de laatste
      // muispositie, precies wat de onvertraagde versie op dit moment had.
      const dropTarget = pending ? computeHover(pending.x, pending.y, current.taskId)?.target ?? null : current.dropTarget;
      end();
      const options = optionsRef.current;
      if (dropTarget) {
        // Onderdeel van een meervoudige selectie ⇒ de hele groep mee; anders alleen deze rij.
        // `moveTasksTo` doet de groep in één undo-stap.
        const groepssleep = options.selectedTaskIds.length > 1
          && options.selectedTaskIds.includes(current.taskId);
        if (current.taskIds) options.moveTasksTo(current.taskIds, dropTarget);
        else if (groepssleep) options.moveTasksTo(options.selectedTaskIds, dropTarget);
        else options.moveTaskTo(current.taskId, dropTarget);
      }
      // Geen geldig doel ⇒ stille no-op; de store-actie guardt cykels zelf ook nog eens.
      armJustDraggedClear();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || phase === 'candidate') return;
      e.stopImmediatePropagation();
      if (phase === 'active') armJustDraggedClear();
      end();
    };

    stopListening = listenWindowDrag({
      onMove: handleMouseMove,
      onUp: handleMouseUp,
      onKeyDown: handleKeyDown,
      keyCapture: true,
      onBlur: end,
      onDocumentSwitch: end,
    });
    endGestureRef.current = end;
  }, [optionsRef, computeHover, armJustDraggedClear]);

  return {
    startRowDrag,
    dragState,
  };
}

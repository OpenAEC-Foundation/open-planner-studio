import { l, same, type Check, type Snap, type Target, type TutorialScript, type Txt } from './dsl';
import { T } from './project';

const statusBar = { anchor: 'status-bar' } as const;
const report = { anchor: 'report-panel' } as const;
const notStale: Check = { state: (s: Snap) => (s.stale ? ['planning nog verouderd'] : []) };
const status = (nl: string, en: string): Check => ({ see: statusBar, text: l(nl, en) });
const end = (nl: string, en: string): Check => ({ see: { text: l(nl, en), within: statusBar, exact: true }, text: l(nl, en), exact: true });
const reportType = { css: '[aria-haspopup="listbox"]', within: report } as const;
const see = (nl: string, en: string): Check => ({ see: report, text: l(nl, en) });
const exactly = (target: Target, text: Txt): Check => ({ see: target, text, exact: true });
const summary = (label: Txt, value: Txt): Check => exactly({ summary: label, within: report }, value);
const delta = (row: Txt, start: Txt, finish: Txt): Check[] => [
  exactly({ reportCell: { row, column: l('Δ start (wd)', 'Δ start (wd)') }, within: report }, start),
  exactly({ reportCell: { row, column: l('Δ einde (wd)', 'Δ finish (wd)') }, within: report }, finish),
];
const A4_LANDSCAPE: [number, number] = [842, 595];

export const TUTORIAL_7: TutorialScript = {
  id: 'tut-7-rapport',
  start: 'na-tut-6',
  end: 'na-tut-7',
  steps: [
    {
      id: 'startpunt',
      do: [],
      expect: [notStale, end('Einde: 31-08-2027 12:00', 'End: 31-08-2027 12:00'), status('Kritiek pad: 11 taken, 47 werkdagen', 'Critical path: 11 tasks, 47 work days')],
    },
    {
      id: 'rapport-openen',
      do: [{ tab: 'report', label: l('Rapport', 'Report') }],
      expect: [
        { visible: report },
        exactly({ css: '[data-rs-value="all"] .rs-choice-title', within: report }, l('Alle taken', 'All tasks')),
        exactly({ css: '[data-rs-value="all"] .rs-count', within: report }, same('27')),
        { visible: { css: '[data-rs-value="all"][role="radio"][aria-checked="true"]', within: report } },
        exactly({ css: '[data-rs-summary="page"]', within: report }, l('A3 liggend', 'A3 landscape')),
      ],
    },
    {
      id: 'variance',
      do: [{ select: reportType, option: l('Variance', 'Variance') }],
      expect: [
        summary(l('Taken', 'Tasks'), same('23')),
        summary(l('Later', 'Later'), same('19')),
        summary(l('Eerder', 'Earlier'), same('0')),
        see('Projecteinde: +0,6 werkdagen', 'Project end: +0.6 work days'),
        ...[T.start, T.site, T.garden, T.setout].flatMap(task => delta(task, '0', '0')),
        ...delta(T.excavate, '0', '+1'),
        ...[T.rebar, T.inspection, T.pour].flatMap(task => delta(task, '+1', '+1')),
        ...[T.foundBrick, T.floor, T.innerLeaf, T.outerLeaf, T.roofElements, T.roofing].flatMap(task => delta(task, l('+1,3', '+1.3'), l('+1,3', '+1.3'))),
        ...[T.frames, T.breakThrough, T.services, T.plaster, T.screed, T.tiling, T.painting, T.cleaning, T.handover].flatMap(task => delta(task, l('+0,6', '+0.6'), l('+0,6', '+0.6'))),
        exactly({ reportCell: { row: T.handover, column: l('Baseline einde', 'Baseline finish') }, within: report }, same('30-08-2027')),
        exactly({ reportCell: { row: T.handover, column: l('Huidig einde', 'Current finish') }, within: report }, same('31-08-2027 12:00')),
      ],
      shots: [{ name: 'tut-7-variance', of: report, pad: 0, maxHeight: 660, viewport: { width: 1000, height: 1050 } }],
    },
    {
      id: 'voortgangsrapport',
      do: [{ select: reportType, option: l('Voortgangsrapport', 'Progress report') }],
      expect: [
        summary(l('Statusdatum', 'Status date'), same('28-06-2027')),
        summary(l('Periode', 'Period'), same('29-05-2027 – 28-06-2027')),
        summary(l('Vooruitblik t/m', 'Look ahead until'), same('29-07-2027')),
        summary(l('Baseline-einde', 'Baseline finish'), same('30-08-2027')),
        summary(l('Prognose-einde', 'Forecast finish'), same('31-08-2027')),
        summary(l('Δ einde (wd)', 'Δ finish (wd)'), l('+0,6', '+0.6')),
        summary(l('Gepland (baseline)', 'Planned (baseline)'), l('30,1%', '30.1%')),
        summary(l('Werkelijk', 'Actual'), l('24,9%', '24.9%')),
        summary(l('Voltooid', 'Complete'), same('8 / 23')),
        summary(l('In uitvoering', 'In progress'), same('1')),
        summary(l('Niet gestart', 'Not started'), same('14')),
        summary(l('Kritiek', 'Critical'), same('11')),
      ],
      shots: [{ name: 'tut-7-voortgangsrapport', of: report, pad: 0, maxHeight: 600, viewport: { width: 1000, height: 1050 } }],
    },
    {
      id: 'papier',
      do: [{ select: { field: l('Papier:', 'Paper:'), within: report }, option: l('A4', 'A4') }],
      expect: [
        { see: { field: l('Papier:', 'Paper:'), within: report }, text: 'A4' },
        { see: { field: l('Oriëntatie:', 'Orientation:'), within: report }, text: l('Liggend', 'Landscape') },
      ],
    },
    {
      id: 'pdf',
      do: [{
        download: { click: { button: l('PDF exporteren', 'Export PDF'), within: report } },
        filename: l('Aanbouw woning-voortgang.pdf', 'House extension-progress.pdf'),
        pdf: { pages: 3, pageSize: A4_LANDSCAPE },
      }],
      expect: [],
    },
    {
      id: 'delen',
      do: [
        { tab: 'file', label: l('Bestand', 'File') },
        { click: { button: l('Exporteren', 'Export') } },
        { download: { click: { text: l('MS Project XML', 'MS Project XML') } }, filename: l('Aanbouw woning.xml', 'House extension.xml') },
      ],
      expect: [],
    },
  ],
};

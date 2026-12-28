import { charactersWithoutLetters, loadPictureFonts, withOneFontPerText } from '@/services/pdf/pictureText';
import { opsInWindow } from '@/services/pdf/svgDraw2d';
import { svgToPng, type Picture } from '@/services/pdf/svgToPng';
import { prepareGanttReport, type GanttReportInput } from './ganttReport';
import { reportPageSvg } from './reportPaper';
import { createReportPaperRecorder } from './reportPaperModel';
import { pageWindows } from './tileLayout';

const PAGE_PICTURE_WIDTH = 1600;

export interface GanttReportPage extends Picture {
  page: number;
  pages: number;
  rows: number;
  missingColumns: string[];
  missingCharacters: string[];
}

export class NoSuchPageError extends Error {
  constructor(page: number, pages: number) {
    super(`There is no page ${page}: the report has ${pages} ${pages === 1 ? 'page' : 'pages'}.`);
  }
}

export async function drawGanttReportPage(input: GanttReportInput, page: number): Promise<GanttReportPage> {
  const { state, settings, tr } = input;
  const { options, metrics, fontId, projectName, rows, missingColumns } = await prepareGanttReport(input);
  const { layout, recordingFor } = createReportPaperRecorder(
    state.tasks, state.sequences, state.calendar, projectName, options, settings.repeatHeader, settings.repeatFooter, metrics, [page - 1],
  );
  const pages = layout.rows * layout.cols;
  if (page > pages) throw new NoSuchPageError(page, pages);
  const fonts = await loadPictureFonts(fontId, tr.dir);
  const recording = recordingFor([page - 1]);
  const onPage = pageWindows(layout, page - 1)
    .flatMap(({ srcX, srcY, srcW, srcH }) => opsInWindow(recording, srcX, srcY, srcX + srcW, srcY + srcH).map((at) => recording.ops[at]));
  const svg = reportPageSvg(withOneFontPerText(recording, fonts), layout, page - 1, { pageLabelFont: `8px ${fonts.families.main}` });
  const picture = await svgToPng(svg, PAGE_PICTURE_WIDTH, fonts.files, fonts.families.main);
  return { ...picture, page, pages, rows, missingColumns, missingCharacters: charactersWithoutLetters(onPage, fonts) };
}

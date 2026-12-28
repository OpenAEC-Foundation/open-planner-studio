import { isInvisibleCp, layoutRuns, type FontKey } from './bidiShape';
import { fontkit } from './fontkit';
import { getArabicFontBytes, getInterFontBytes, getReportFontBytes } from './fontLoader';
import { hasRtlText, type ReportFontChoice } from './reportFont';
import {
  assembleReportMeasureFonts, fallbackRunWidth, measureReportText, parseReportFont, splitFallbackRuns, type ReportFontkitFont, type ReportMeasureFonts,
} from './reportTextMeasure';
import { indexRecording, type RecordedReport, type SvgOp } from './svgDraw2d';

export interface PictureFonts {
  measure: ReportMeasureFonts;
  families: { main: string; fallback: string; arabic: string };
  files: Uint8Array[];
  covers(codepoint: number): boolean;
}

function open(bytes: Uint8Array): ReportFontkitFont & { familyName: string } {
  return fontkit.create(bytes) as unknown as ReportFontkitFont & { familyName: string };
}

export async function loadPictureFonts(id: ReportFontChoice, baseDir: 'ltr' | 'rtl'): Promise<PictureFonts> {
  const both = async (bytes: (weight: 400 | 700) => Promise<Uint8Array>) => {
    const [regular, bold] = await Promise.all([bytes(400), bytes(700)]);
    return { regular, bold };
  };
  const [main, inter, arabic] = await Promise.all([
    both((weight) => getReportFontBytes(id, weight)), both(getInterFontBytes), both(getArabicFontBytes),
  ]);
  const faces = { main: open(main.regular), fallback: open(inter.regular), arabic: open(arabic.regular) };
  return {
    measure: assembleReportMeasureFonts(open, main, { interFallback: id === 'inter' ? undefined : inter, arabic, baseDir }),
    families: { main: faces.main.familyName, fallback: faces.fallback.familyName, arabic: faces.arabic.familyName },
    files: [...new Set([main, inter, arabic].flatMap(({ regular, bold }) => [regular, bold]))],
    covers: (codepoint) => isInvisibleCp(codepoint) || Object.values(faces).some((face) => face.hasGlyphForCodePoint(codepoint)),
  };
}

interface FontRun { text: string; width: number; family: string }

const RIGHT_TO_LEFT_MARK = '\u200F';
const ARABIC: ReadonlySet<FontKey> = new Set<FontKey>(['F2', 'F3']);

function runsOf(text: string, bold: boolean, size: number, { measure, families }: PictureFonts): FontRun[] {
  if (measure.shaping && hasRtlText(text)) {
    return layoutRuns(text, measure.baseDir, measure.shaping, bold, size)
      .map((run) => ({ text: run.dir === 'rtl' ? `${RIGHT_TO_LEFT_MARK}${run.text}${RIGHT_TO_LEFT_MARK}` : run.text, width: run._width, family: ARABIC.has(run.fontKey) ? families.arabic : families.main }));
  }
  return splitFallbackRuns(measure, text, bold)
    .map((run) => ({ text: run.str, width: fallbackRunWidth(measure, run, bold, size), family: run.fallback < 0 ? families.main : families.fallback }));
}

function leftOf(anchor: 'start' | 'middle' | 'end', x: number, width: number): number {
  return anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
}

export function withOneFontPerText(recording: RecordedReport, fontsOf: PictureFonts): RecordedReport {
  const fonts: string[] = [];
  const fontId = (font: string) => (fonts.includes(font) ? fonts.indexOf(font) : fonts.push(font) - 1);
  const ops = recording.ops.flatMap((op): SvgOp[] => {
    if (op.k !== 'text') return [op];
    const { bold, size } = parseReportFont(recording.fonts[op.font]);
    const fontOf = (family: string) => fontId(`${bold ? 'bold ' : ''}${size}px ${family}`);
    const runs = runsOf(op.text, bold, size, fontsOf);
    if (runs.length === 1) return [{ ...op, font: fontOf(runs[0].family) }];
    let x = leftOf(op.anchor, op.x, measureReportText(fontsOf.measure, op.text, bold, size));
    return runs.map((run) => {
      const placed: SvgOp = { ...op, x, text: run.text, anchor: 'start', font: fontOf(run.family) };
      x += run.width;
      return placed;
    });
  });
  return indexRecording({ width: recording.width, height: recording.height, ops, fonts });
}

export function charactersWithoutLetters(recording: RecordedReport, { covers }: PictureFonts): string[] {
  const used = new Set(recording.ops.flatMap((op) => (op.k === 'text' ? [...op.text] : [])));
  return [...used].filter((character) => !covers(character.codePointAt(0)!));
}

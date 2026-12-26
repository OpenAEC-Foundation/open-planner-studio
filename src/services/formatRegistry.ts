import { MSPDI_NAMESPACE, P6_NAMESPACE } from '@/services/xmlDom';
import type { XerWriteInput, XerWriteResult } from '@/services/xerWriteTypes';
import type { BuiltInProfileId } from '@/types/project';
import type { IfcReadWithXerOptions } from '@/services/ifc/ifcReadWithXer';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { ImportLabels, ImportResult, OpenedImport } from '@/services/importTypes';
import type { FileFilter, FileRef } from '@/services/fileAccess/fileAccessTypes';
import { extensionOf } from '@/utils/filePath';
import { openStarted } from '@/services/fileAccess/fileStamps';

export interface FormatInput { name: string; text?: string; bytes?: Uint8Array }

interface ReadFormat {
  id: string;
  extensions: string[];
  kind: 'text' | 'binary';
  filterName: string;
  canBeSaveTarget?: boolean;
  read(input: FormatInput, labels?: ImportLabels, opts?: FormatReadOptions): Promise<OpenedImport>;
}

export interface FormatReadOptions {
  ifcBytes?: boolean;
  fingerprintIfc?: boolean;
  preferProjectOwner?: boolean;
  deferForeignScan?: boolean;
  scanIfcForSave?: import('@/services/ifc/foreign/foreignScan').ScanIfcForSave;
}

export const DOCUMENT_READ_OPTIONS: Readonly<FormatReadOptions> = Object.freeze({ ifcBytes: true });

function xmlRootElement(content: string): { localName: string; namespace: string } | null {
  let i = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    while (i < content.length && /\s/.test(content[i])) i++;
    if (content.startsWith('<?', i)) {
      const end = content.indexOf('?>', i + 2);
      if (end < 0) return null;
      i = end + 2;
    } else if (content.startsWith('<!--', i)) {
      const end = content.indexOf('-->', i + 4);
      if (end < 0) return null;
      i = end + 3;
    } else if (content.startsWith('<!', i)) {
      const bracket = content.indexOf('[', i);
      const close = content.indexOf('>', i);
      if (close < 0) return null;
      const end = bracket >= 0 && bracket < close ? content.indexOf(']>', bracket) : close - 1;
      if (end < 0) return null;
      i = end + 2;
    } else {
      break;
    }
  }
  const startTag = /<([^\s<>/]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/y;
  startTag.lastIndex = i;
  const tag = startTag.exec(content);
  if (!tag) return null;
  const name = tag[1];
  const colon = name.indexOf(':');
  const localName = name.slice(colon + 1);
  const declaration = colon < 0 ? 'xmlns' : 'xmlns:' + name.slice(0, colon);
  for (const attr of tag[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (attr[1] !== declaration) continue;
    const raw = attr[2] ?? attr[3];
    if (!raw.includes('&')) return { localName, namespace: raw };
    const opening = content.slice(0, i) + '<' + name + ' ' + attr[0] + '/>';
    const root = new DOMParser().parseFromString(opening, 'application/xml').documentElement;
    return { localName, namespace: root.namespaceURI ?? '' };
  }
  return colon < 0 ? { localName, namespace: '' } : null;
}

export function detectXmlFlavor(content: string): 'p6' | 'mspdi' | null {
  const root = xmlRootElement(content);
  if (!root) return null;
  if ((root.localName === 'APIBusinessObjects' && root.namespace === '') || P6_NAMESPACE.test(root.namespace)) return 'p6';
  if (root.localName === 'Project' && (root.namespace === '' || root.namespace === MSPDI_NAMESPACE)) return 'mspdi';
  return null;
}

export class UnknownScheduleXmlError extends Error {
  readonly xmlCode = 'XML_UNKNOWN_SCHEDULE';
  constructor() {
    super('Unknown XML format: the root element is not an MS Project (Project) or Primavera P6 (APIBusinessObjects) schedule');
    this.name = 'UnknownScheduleXmlError';
  }
}

async function parseProjectXml(content: string): Promise<OpenedImport> {
  const flavor = detectXmlFlavor(content);
  if (flavor === 'p6') {
    const { readP6XMLDocuments } = await import('@/services/p6/p6xmlReader');
    return readP6XMLDocuments(content);
  }
  if (flavor === 'mspdi') {
    const { readMSPDI } = await import('@/services/msproject/mspdiReader');
    return readMSPDI(content);
  }
  throw new UnknownScheduleXmlError();
}

export const loadIfcReader = () => import('@/services/ifc/ifcReadWithXer');

export async function readIFCWithXerReconstruction(content: string, labels?: ImportLabels, options?: IfcReadWithXerOptions) {
  const reader = await loadIfcReader();
  return reader.readIFCWithXerReconstruction(content, labels, options);
}

const IFC_FORMAT: ReadFormat = {
  id: 'ifc', extensions: ['ifc'], kind: 'text', filterName: 'IFC Files', canBeSaveTarget: true,
  read: async (i, labels, opts) => {
    if (!opts?.ifcBytes) {
      const text = opts?.fingerprintIfc && i.bytes ? new TextDecoder().decode(i.bytes) : i.text ?? '';
      return readIFCWithXerReconstruction(text, labels, { preferProjectOwner: opts?.preferProjectOwner });
    }
    return i.bytes ? readIfcViaBytesRoute(i.bytes, labels, opts) : readIfcFromText(i.text ?? '', labels, opts);
  },
};

async function readIfcViaBytesRoute(
  bytes: Uint8Array, labels?: ImportLabels,
  options: Pick<IfcReadWithXerOptions, 'resolveXerArchiveReference'> & Pick<FormatReadOptions, 'scanIfcForSave' | 'deferForeignScan' | 'preferProjectOwner'> = {},
): Promise<ImportResult> {
  const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
  return readIfcBytes(bytes, labels, {
    preferProjectOwner: options.preferProjectOwner,
    ...(options.resolveXerArchiveReference ? { resolveXerArchiveReference: options.resolveXerArchiveReference } : {}),
    ...(options.scanIfcForSave ? { scanIfcForSave: options.scanIfcForSave } : {}),
    ...(options.deferForeignScan ? { deferScan: true } : {}),
  });
}

export function readIfcFromText(
  text: string, labels?: ImportLabels, opts?: FormatReadOptions & Pick<IfcReadWithXerOptions, 'resolveXerArchiveReference'>,
): Promise<ImportResult> {
  const xer = { resolveXerArchiveReference: opts?.resolveXerArchiveReference, preferProjectOwner: opts?.preferProjectOwner };
  if (!opts?.ifcBytes) return readIFCWithXerReconstruction(text, labels, xer);
  return readIfcViaBytesRoute(new TextEncoder().encode(text), labels, xer);
}

const IFCX_FORMAT: ReadFormat = {
  id: 'ifcx', extensions: ['ifcx'], kind: 'binary', filterName: 'IFCX Files', canBeSaveTarget: true,
  read: async (i, labels) => {
    if (!i.bytes) throw new Error('IFCX requires binary content');
    const { openIfcx } = await import('@/services/ifc/ifcxOpen');
    return openIfcx(i.bytes, i.name, labels);
  },
};

const READ_FORMATS: ReadFormat[] = [
  IFC_FORMAT,
  IFCX_FORMAT,
  { id: 'csv', extensions: ['csv'], kind: 'text', filterName: 'CSV Files',
    read: async (i) => {
      const { readCSV } = await import('@/services/csv/csvReader');
      return readCSV(i.text ?? '');
    } },
  { id: 'xml', extensions: ['xml'], kind: 'text', filterName: 'XML Files',
    read: async (i) => parseProjectXml(i.text ?? '') },
  { id: 'mpp', extensions: ['mpp'], kind: 'binary', filterName: 'MS Project Files',
    read: async (i, labels) => {
      if (!i.bytes) throw new Error('MPP requires binary content');
      const { readMPP } = await import('@/services/mpp/mppReader');
      return readMPP(i.bytes, labels);
    } },
  { id: 'xer', extensions: ['xer'], kind: 'binary', filterName: 'Primavera XER Files',
    read: async (i) => {
      if (!i.bytes) throw new Error('XER requires original binary content');
      const { readXER } = await import('@/services/xer/xerReader');
      await precomputeSha256(i.bytes);
      return readXER(i.bytes);
    } },
];


export function readFormatForFile(name: string): ReadFormat {
  const ext = extensionOf(name);
  return READ_FORMATS.find(f => f.extensions.includes(ext)) ?? IFC_FORMAT;
}

export const IFCX_FILE_FILTERS: readonly FileFilter[] = [{ name: IFCX_FORMAT.filterName, extensions: IFCX_FORMAT.extensions }];

export function isReadableFileName(name: string): boolean {
  const ext = extensionOf(name);
  return READ_FORMATS.some((f) => f.extensions.includes(ext));
}

export function openDialogFilters(): FileFilter[] {
  const formats = READ_FORMATS;
  return [
    { name: 'All Supported', extensions: formats.flatMap((f) => f.extensions) },
    ...formats.map((f) => ({ name: f.filterName, extensions: f.extensions })),
  ];
}

function readsFormatAsBytes(format: ReadFormat, opts?: FormatReadOptions): boolean {
  return format.kind === 'binary' || ((opts?.ifcBytes || !!opts?.fingerprintIfc) && format === IFC_FORMAT);
}

export function binaryExtensions(opts?: FormatReadOptions): string[] {
  return READ_FORMATS.filter((f) => readsFormatAsBytes(f, opts)).flatMap((f) => f.extensions);
}

export function readsAsBytes(name: string, opts?: FormatReadOptions): boolean {
  return readsFormatAsBytes(readFormatForFile(name), opts);
}

export function allReadFormats(): readonly ReadFormat[] {
  return READ_FORMATS;
}

export function parseOpenedFile(input: FormatInput, labels?: ImportLabels, opts?: FormatReadOptions): Promise<OpenedImport> {
  openStarted();
  return readFormatForFile(input.name).read(input, labels, opts);
}

export interface FormatIO {
  readTextFile(path: string): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
}

export async function readFormatInput(name: string, io: FormatIO, opts?: FormatReadOptions): Promise<FormatInput> {
  openStarted();
  return readsAsBytes(name, opts) ? { name, bytes: await io.readFile(name) } : { name, text: await io.readTextFile(name) };
}

export function saveTargetFor(
  readFormat: ReadFormat,
  ref: FileRef | null,
  name: string,
): { filePath: string | null; fileHandle: FileSystemFileHandle | null; siteFileId: string | null } {
  if (!readFormat.canBeSaveTarget) return { filePath: null, fileHandle: null, siteFileId: null };
  return {
    filePath: ref?.kind === 'path' ? ref.path : name,
    fileHandle: ref?.kind === 'handle' ? ref.handle : null,
    siteFileId: ref?.kind === 'site' ? ref.id : null,
  };
}

export function importErrorMessageKey(
  err: unknown,
):
  | 'notifications.ifcForeignOpenSchema'
  | 'notifications.ifcForeignOpenUnsafe'
  | 'ifcx.open.foreign'
  | 'ifcx.open.newer'
  | 'ifcx.open.unsupportedVersion'
  | 'ifcx.open.invalid'
  | 'ifcx.open.notIfcx'
  | 'ifcx.open.step'
  | 'notifications.openFailed'
  | 'notifications.xmlUnknownSchedule'
  | 'notifications.mppEncrypted'
  | 'notifications.mppLegacy'
  | 'notifications.mppInvalidContainer'
  | 'notifications.xerInvalidInput'
  | 'notifications.xerInvalidFile'
  | 'notifications.xerInvalidEncoding'
  | 'notifications.xerDuplicateTable'
  | 'notifications.xerMissingRequiredColumns'
  | 'notifications.xerMissingRequiredValue'
  | 'notifications.xerAmbiguousDecimal'
  | 'notifications.xerInvalidNumberFormat'
  | 'notifications.xerInvalidNumber'
  | 'notifications.xerSingleProjectRequired'
  | 'notifications.xerEmptyProject'
  | 'notifications.xerDuplicateId'
  | 'notifications.xerAmbiguousLocalRelation'
  | 'notifications.xerDanglingLocalRelation' {
  const typed = err as { name?: string; mppCode?: string; xerCode?: string; xmlCode?: string; cfbCode?: string; code?: string; fallback?: { kind?: string } } | null | undefined;
  if (typed?.name === 'IfcxReadError') {
    if (typed.code === 'foreign') return 'ifcx.open.foreign';
    if (typed.code === 'version') return 'ifcx.open.unsupportedVersion';
    if (typed.code === 'newer-profile') return 'ifcx.open.newer';
    if (typed.code === 'not-ifcx') return 'ifcx.open.notIfcx';
    if (typed.code === 'step') return 'ifcx.open.step';
    return 'ifcx.open.invalid';
  }
  if (typed?.code === 'IFC_FOREIGN_OPEN_REFUSED') return typed.fallback?.kind === 'schema'
    ? 'notifications.ifcForeignOpenSchema' : 'notifications.ifcForeignOpenUnsafe';
  if (typed?.xmlCode === 'XML_UNKNOWN_SCHEDULE') return 'notifications.xmlUnknownSchedule';
  if (typed?.cfbCode === 'CFB_INVALID') return 'notifications.mppInvalidContainer';
  if (typed?.mppCode === 'MPP_ENCRYPTED') return 'notifications.mppEncrypted';
  if (typed?.mppCode === 'MPP_LEGACY') return 'notifications.mppLegacy';
  const xerKeys = {
    XER_INVALID_INPUT: 'notifications.xerInvalidInput',
    XER_INVALID_FILE: 'notifications.xerInvalidFile',
    XER_INVALID_ENCODING: 'notifications.xerInvalidEncoding',
    XER_DUPLICATE_TABLE: 'notifications.xerDuplicateTable',
    XER_MISSING_REQUIRED_COLUMNS: 'notifications.xerMissingRequiredColumns',
    XER_MISSING_REQUIRED_VALUE: 'notifications.xerMissingRequiredValue',
    XER_AMBIGUOUS_DECIMAL: 'notifications.xerAmbiguousDecimal',
    XER_INVALID_NUMBER_FORMAT: 'notifications.xerInvalidNumberFormat',
    XER_INVALID_NUMBER: 'notifications.xerInvalidNumber',
    XER_SINGLE_PROJECT_REQUIRED: 'notifications.xerSingleProjectRequired',
    XER_EMPTY_PROJECT: 'notifications.xerEmptyProject',
    XER_DUPLICATE_ID: 'notifications.xerDuplicateId',
    XER_AMBIGUOUS_LOCAL_RELATION: 'notifications.xerAmbiguousLocalRelation',
    XER_DANGLING_LOCAL_RELATION: 'notifications.xerDanglingLocalRelation',
  } as const;
  if (typed?.xerCode && typed.xerCode in xerKeys) {
    return xerKeys[typed.xerCode as keyof typeof xerKeys];
  }
  return 'notifications.openFailed';
}

export async function writeXerExport(input: XerWriteInput): Promise<XerWriteResult> {
  const { writeXER } = await import('@/services/xer/xerWriter');
  return writeXER(input);
}

export type ExportFormat = 'ifc' | 'csv' | 'mspdi' | 'p6' | 'xer' | 'progress-xlsx';

interface ExportFormatMeta {
  format: ExportFormat;
  icon: string;
  labelKey: string;
  descKey: string;
  shortLabelKey?: string;
  experimental?: boolean;
  recommendedProfile?: BuiltInProfileId;
}

export const EXPORT_FORMATS = [
  { format: 'progress-xlsx', icon: 'XLSX', labelKey: 'export.progressXlsxLabel', descKey: 'export.progressXlsxDesc', shortLabelKey: 'export.progressXlsxShort' },
  { format: 'csv', icon: 'CSV', labelKey: 'export.csvLabel', descKey: 'export.csvDesc', shortLabelKey: 'export.csvShort' },
  { format: 'mspdi', icon: 'XML', labelKey: 'export.mspdiLabel', descKey: 'export.mspdiDesc', shortLabelKey: undefined, recommendedProfile: 'msproject' },
  { format: 'p6', icon: 'P6', labelKey: 'export.p6Label', descKey: 'export.p6Desc', shortLabelKey: undefined, experimental: true, recommendedProfile: 'p6' },
  { format: 'xer', icon: 'XER', labelKey: 'export.xerLabel', descKey: 'export.xerDesc', shortLabelKey: undefined, experimental: true, recommendedProfile: 'p6' },
  { format: 'ifc', icon: 'IFC', labelKey: 'export.ifcLabel', descKey: 'export.ifcDesc', shortLabelKey: undefined },
] as const satisfies readonly ExportFormatMeta[];

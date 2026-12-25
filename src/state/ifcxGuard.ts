import type { FileFilter } from '@/services/fileAccess';
import { IfcxReleaseRefusedError, type IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import { IFCX_FILE_FILTERS } from '@/services/formatRegistry';
import { OPENAEC_SCHEMA_VERSION } from '@/services/ifc/ifcx/profile';
import { isIfcxName } from '@/utils/filePath';
import type { DocumentFileFormat } from './documentContractTypes';
import { refusalNotice } from './refusalNotice';
import type { NotificationDetailLine, NotifyInput } from './slices/types';
import type { ReadImportResult } from '@/services/importTypes';

export type { DocumentFileFormat };

export const IFC_FILE_FILTERS: FileFilter[] = [{ name: 'IFC Files', extensions: ['ifc'] }];

export { isIfcxName };

export function nameFitsFormat(name: string, format: DocumentFileFormat): boolean {
  return isIfcxName(name) === (format === 'ifcx');
}

export function nameWithFormat(name: string, format: DocumentFileFormat): string {
  if (format === 'ifcx') return isIfcxName(name) ? name : `${name.replace(/\.ifc$/i, '')}.ifcx`;
  return isIfcxName(name) ? name.slice(0, -1) : name;
}

export function documentFileFilters(format: DocumentFileFormat): FileFilter[] {
  return [...(format === 'ifcx' ? IFCX_FILE_FILTERS : IFC_FILE_FILTERS)];
}

export function saveAsFileFilters(format: DocumentFileFormat): FileFilter[] {
  return [...documentFileFilters(format), ...documentFileFilters(format === 'ifcx' ? 'ifc' : 'ifcx')];
}

export function formatOfName(name: string): DocumentFileFormat {
  return isIfcxName(name) ? 'ifcx' : 'ifc';
}

export function fileNameWithFormat(base: string, format: DocumentFileFormat): string {
  return `${base}.${format}`;
}

export const IFCX_NAME_MISMATCH_NOTICE: NotifyInput = refusalNotice({ messageKey: 'ifcx.nameMismatch', dedupeKey: 'ifcx-name-mismatch' });

const RELEASE_NOTICES = {
  unknown: 'ifcx.releaseUnknown', unfit: 'ifcx.releaseUnfit', notConvertible: 'ifcx.releaseNotConvertible',
} as const satisfies Record<IfcxReleaseRefusedError['refusal'], NotifyInput['messageKey']>;

export function ifcxWriteRefusedNotice(error: IfcxWriteRefusedError): NotifyInput {
  if (error instanceof IfcxReleaseRefusedError) {
    return refusalNotice({ messageKey: RELEASE_NOTICES[error.refusal], params: { release: error.release, current: OPENAEC_SCHEMA_VERSION },
      ...(error.refusal === 'unknown' ? {} : { detail: error.fields.join(', ') }), dedupeKey: 'ifcx-write-refused', replaceOnDedupe: true });
  }
  const detail = error.fields.length > 0 ? error.fields.join(', ') : error.message;
  return refusalNotice({ messageKey: 'ifcx.writeRefused', detail, dedupeKey: 'ifcx-write-refused', replaceOnDedupe: true });
}

export function ifcxImportNotice(file: string, summary: ReadImportResult['ifcxImport']): NotifyInput {
  if (!summary) return { severity: 'info', messageKey: 'ifcx.model.opened', params: { file } };
  const { leftBehind, convertedToManual, origin, planningContent } = summary;
  const detailLines: NotificationDetailLine[] = [];
  const { imported, inHeader } = origin.schemaVersions;
  const schema = imported ?? inHeader;
  const header = [origin.author, origin.id, schema && `ifcx-schema ${schema}`].filter(Boolean).join(' · ');
  if (!origin.hasOpsDocument && header) detailLines.push({ messageKey: 'ifcx.import.origin', params: { origin: header } });
  if (imported && inHeader && imported !== inHeader) detailLines.push({ messageKey: 'ifcx.import.schemaVersions', params: { imported, inHeader } });
  if (planningContent === 'unknown-only') detailLines.push({ messageKey: 'ifcx.import.noTasks' });
  const items = [
    ...leftBehind.attributes.map(({ attribute, count }) => `${attribute} (×${count})`),
    ...leftBehind.fields.map(({ attribute, field, count }) => `${attribute}.${field} (×${count})`),
    ...leftBehind.linkRelations.map(({ relation, count }) => `openaec::links/${relation} (×${count})`),
  ];
  if (items.length) detailLines.push({ messageKey: 'ifcx.import.leftBehind', params: { file, items: items.join(', ') } });
  if (leftBehind.workplans.length) detailLines.push({ messageKey: 'ifcx.import.workplans',
    params: { total: leftBehind.workplans.length, paths: leftBehind.workplans.join(', ') } });
  if (leftBehind.schedules.length) detailLines.push({ messageKey: 'ifcx.import.schedules',
    params: { total: leftBehind.schedules.length, paths: leftBehind.schedules.join(', ') } });
  if (convertedToManual) detailLines.push({ messageKey: 'ifcx.import.manual', params: { total: convertedToManual } });
  return { severity: 'info', messageKey: planningContent === 'known' ? 'ifcx.import.opened' : 'ifcx.model.opened',
    params: { file }, detailLines, sticky: true };
}

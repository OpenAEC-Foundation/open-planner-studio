import { ifcStr, PROP, PSET } from './ifcPsets';
import type { ForeignSourceRecord } from './foreign/foreignSourceMark';

export const RECOVERY_SOURCE_MARKER_ROWS = 4;

export function writeRecoveryMarker(
  add: (seed: string, body: string) => number, guid: (seed: string) => string, owner: number, project: string, mark: ForeignSourceRecord,
): void {
  const props = [
    add('_recovery_foreign_sha', `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.RecoveryForeignSource.Sha256)},$,IFCTEXT(${ifcStr(mark.sha256)}),$)`),
    add('_recovery_foreign_len', `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.RecoveryForeignSource.ByteLength)},$,IFCINTEGER(${mark.byteLength}),$)`),
  ];
  if (mark.target?.filePath) {
    props.push(add('_recovery_foreign_path',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.RecoveryForeignSource.SourcePath)},$,IFCTEXT(${ifcStr(mark.target.filePath)}),$)`));
  }
  if (mark.target?.siteFileId) {
    props.push(add('_recovery_foreign_site',
      `IFCPROPERTYSINGLEVALUE(${ifcStr(PROP.RecoveryForeignSource.SourceSiteFileId)},$,IFCTEXT(${ifcStr(mark.target.siteFileId)}),$)`));
  }
  const pset = add('_recovery_foreign_pset',
    `IFCPROPERTYSET(${ifcStr(guid('recovery_foreign'))},#${owner},${ifcStr(PSET.RecoveryForeignSource)},$,(${props.map(p => `#${p}`).join(',')}))`);
  add('_recovery_foreign_rel', `IFCRELDEFINESBYPROPERTIES(${ifcStr(guid('recovery_foreign_rel'))},#${owner},$,$,(${project}),#${pset})`);
}

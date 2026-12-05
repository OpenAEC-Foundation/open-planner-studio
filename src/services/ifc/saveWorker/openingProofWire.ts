import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { IfcTaskPropertyRecord } from '@/services/ifc/ifcWriter';

type TaskLayout = NonNullable<RenameIndex['taskStructure']>;
type EmittedRows = readonly (readonly [string, number | readonly number[]])[];
type TaskProperties = readonly (readonly [string, readonly (readonly [string, readonly IfcTaskPropertyRecord[]])[]])[];

export interface OpeningProofProjection {
  readonly layout?: Omit<TaskLayout, 'emitted'>;
  readonly emitted?: string;
  readonly properties?: string;
}

export function packOpeningProof(index: RenameIndex) {
  const { taskStructure, taskProperties, ...openingProof } = index;
  const projection = (() => {
    if (!taskStructure) return {};
    const { emitted, ...layout } = taskStructure;
    return { layout, emitted: JSON.stringify([...emitted]) };
  })();
  return { openingProof, openingProjection: { ...projection,
    ...(taskProperties ? { properties: JSON.stringify([...taskProperties].map(([task, groups]) => [task, [...groups]])) } : {}),
  } };
}

export function unpackOpeningProof(index: RenameIndex, projection: OpeningProofProjection | undefined): RenameIndex {
  if (!projection) return index;
  const { layout, emitted, properties } = projection;
  let rows: TaskLayout['emitted'] | undefined;
  let groups: RenameIndex['taskProperties'];
  return {
    ...index,
    ...(layout && emitted !== undefined ? { taskStructure: {
      ...layout, get emitted() { return rows ??= new Map(JSON.parse(emitted) as EmittedRows); },
    } } : {}),
    get taskProperties() {
      if (properties === undefined) return undefined;
      return groups ??= new Map((JSON.parse(properties) as TaskProperties).map(([task, values]) => [task, new Map(values)]));
    },
  };
}

export type IfcxReadErrorCode = 'not-ifcx' | 'step' | 'version' | 'newer-profile' | 'foreign' | 'invalid';

export interface IfcxErrorPlace {
  readonly path?: string;
  readonly attribute?: string;
  readonly field?: string;
  readonly offset?: number;
}

export class IfcxReadError extends Error {
  readonly code: IfcxReadErrorCode;
  readonly place: IfcxErrorPlace;

  constructor(code: IfcxReadErrorCode, detail: string, place: IfcxErrorPlace = {}) {
    const where = [place.path, place.attribute, place.field, place.offset === undefined ? undefined : `teken ${place.offset}`].filter(Boolean).join(' ');
    super(where ? `${detail} (${where})` : detail);
    this.name = 'IfcxReadError';
    this.code = code;
    this.place = place;
  }
}

export type IfcxWriteRefusedCode = 'unsupported' | 'inconsistent' | 'invalid';

export class IfcxWriteRefusedError extends Error {
  readonly code: IfcxWriteRefusedCode;
  readonly fields: readonly string[];
  readonly place: IfcxErrorPlace;

  constructor(code: IfcxWriteRefusedCode, detail: string, fields: readonly string[] = [], place: IfcxErrorPlace = {}) {
    super(detail);
    this.name = 'IfcxWriteRefusedError';
    this.code = code;
    this.fields = fields;
    this.place = place;
  }
}

export type IfcxReleaseRefusal = 'unknown' | 'unfit' | 'notConvertible';

const RELEASE_REFUSALS: Readonly<Record<IfcxReleaseRefusal, (release: string, names: string) => string>> = {
  unknown: release => `Open Planner Studio kent schemarelease ${release} van dit bestand niet`,
  unfit: (release, names) => `Dit bestand gebruikt schemarelease ${release}; daarin past ${names} van Open Planner Studio niet zonder omzetting`,
  notConvertible: (release, names) => `Dit bestand gebruikt schemarelease ${release}; ${names} kan Open Planner Studio niet omzetten`,
};

export class IfcxReleaseRefusedError extends IfcxWriteRefusedError {
  readonly release: string;
  readonly refusal: IfcxReleaseRefusal;

  constructor(release: string, refusal: IfcxReleaseRefusal, names: readonly string[] = []) {
    super('unsupported', RELEASE_REFUSALS[refusal](release, names.join(', ')), names.length ? names : ['imports']);
    this.name = 'IfcxReleaseRefusedError';
    this.release = release;
    this.refusal = refusal;
  }
}

export class IfcxTargetChangedError extends Error {
  readonly clash: boolean;

  constructor(detail: string, clash = false) {
    super(detail);
    this.name = 'IfcxTargetChangedError';
    this.clash = clash;
  }
}

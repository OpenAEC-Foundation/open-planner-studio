export type IfcParseErrorReason =
  | 'not-step'
  | 'duration'
  | 'assignment-windows'
  | 'building-model'
  | 'truncated'
  | 'no-data-section'
  | 'working-time'
  | 'onduidelijke-tekstgrenzen'
  | 'task-parent-cycle'
  | 'xer-source-archive';

export class IfcParseError extends Error {
  readonly reason: IfcParseErrorReason;

  constructor(reason: IfcParseErrorReason, message: string) {
    super(message);
    this.name = 'IfcParseError';
    this.reason = reason;
    Object.setPrototypeOf(this, IfcParseError.prototype);
  }
}

export function isBuildingModelRefusal(error: unknown): boolean {
  return error instanceof IfcParseError && error.reason === 'building-model';
}

export class IfcAssignmentWindowsError extends IfcParseError {
  constructor(readonly resourceGlobalId: string) {
    super('assignment-windows', `Cannot match IFC assignment settings and work windows for resource ${resourceGlobalId}`);
    Object.setPrototypeOf(this, IfcAssignmentWindowsError.prototype);
  }
}

export class IfcCalendarTimePrecisionError extends Error {
  readonly code = 'IFC_CALENDAR_TIME_PRECISION';
  constructor(readonly minutes: number) {
    super(`Calendar time cannot be saved exactly with its source information: ${minutes} minutes`);
    this.name = 'IfcCalendarTimePrecisionError';
  }
}

export class IfcMissingReferenceError extends Error {
  constructor(readonly referenceKey: string) {
    super(`Missing IFC reference: ${referenceKey}`);
    this.name = 'IfcMissingReferenceError';
  }
}

export class IfcCarriedJsonConflictError extends Error {
  readonly code = 'IFC_CARRIED_JSON_CONFLICT';
  constructor(readonly pset: string, readonly property: string) {
    super(`Saving the changed schedule would discard unreadable data in ${pset}.${property}`);
    this.name = 'IfcCarriedJsonConflictError';
  }
}

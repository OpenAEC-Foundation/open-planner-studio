

export type ElementLinkDirection = 'input' | 'output';

export interface ElementLink {
  readonly direction: ElementLinkDirection;
  readonly target: string;
  readonly found: boolean;
}

export interface StepElementLink extends ElementLink {
  readonly taskStepId: number;
}

export type TaskElementLinks = ReadonlyMap<string, readonly ElementLink[]>;

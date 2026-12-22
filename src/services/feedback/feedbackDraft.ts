import type { ProjectSnapshot } from './anonymousProject';
import type { FeedbackContext } from './feedbackContext';

export interface AnnotationPoint { x: number; y: number; }

interface AnnotationArrow { kind: 'arrow'; from: AnnotationPoint; to: AnnotationPoint; color: string; }
interface AnnotationRect  { kind: 'rect';  from: AnnotationPoint; to: AnnotationPoint; color: string; }
interface AnnotationMask  { kind: 'mask';  from: AnnotationPoint; to: AnnotationPoint; }
interface AnnotationPen   { kind: 'pen';   points: AnnotationPoint[]; color: string; }
export interface AnnotationText  { kind: 'text';  pos: AnnotationPoint; text: string; color: string; }

export type AnnotationShape = AnnotationArrow | AnnotationRect | AnnotationMask | AnnotationPen | AnnotationText;

export type FeedbackType = 'bug' | 'feature' | 'general';

export const UNKNOWN_ACTION = 'unknown';
export const NO_ACTIONS = 'none';

export type FeedbackQuestionId = 'steps' | 'actual' | 'expected' | 'need' | 'wish' | 'message';

export type FeedbackAnswers = Partial<Record<FeedbackQuestionId, string>>;

export interface FeedbackDraft {
  type: FeedbackType;
  answers: FeedbackAnswers;
  context: FeedbackContext;
  project: ProjectSnapshot | null;
  attachProject: boolean;
  suspect: string;
  email: string;
  attachScreenshot: boolean;
  hadUncertain: boolean;
  screenshotDataUrl: string | null;
  annotatedDataUrl: string | null;
  shapes: AnnotationShape[];
}

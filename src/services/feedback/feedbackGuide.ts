import type { FeedbackAnswers, FeedbackQuestionId, FeedbackType } from './feedbackDraft';

const TITLE_MAX_LENGTH = 100;
const SENDABLE_LENGTH = 15;
const DETAILED_LENGTH = 30;
const DETAILED_DISTINCT_CHARACTERS = 8;
const ANSWERS_MAX_LENGTH = 3600;
const ANSWER_RESERVED_LENGTH = 600;
const DENSE_SCRIPT_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const DENSE_SCRIPT_EXTRA_WEIGHT = 2;

export const FEEDBACK_GUIDE = {
  bug: {
    titleFrom: 'actual',
    questions: [
      {
        id: 'steps', heading: 'What I did', required: true,
        label: 'feedback.guide.stepsLabel', tip: 'feedback.guide.stepsTip',
        placeholder: 'feedback.guide.stepsPlaceholder',
      },
      {
        id: 'actual', heading: 'What went wrong', required: true,
        label: 'feedback.guide.actualLabel', tip: 'feedback.guide.actualTip',
        placeholder: 'feedback.guide.actualPlaceholder',
      },
      {
        id: 'expected', heading: 'What I expected', required: false,
        label: 'feedback.guide.expectedLabel', tip: 'feedback.guide.expectedTip',
        placeholder: 'feedback.guide.expectedPlaceholder',
      },
    ],
  },
  feature: {
    titleFrom: 'need',
    questions: [
      {
        id: 'need', heading: 'What I need', required: true,
        label: 'feedback.guide.needLabel', tip: 'feedback.guide.needTip',
        placeholder: 'feedback.guide.needPlaceholder',
      },
      {
        id: 'wish', heading: 'How it should work', required: true,
        label: 'feedback.guide.wishLabel', tip: 'feedback.guide.wishTip',
        placeholder: 'feedback.guide.wishPlaceholder',
      },
    ],
  },
  general: {
    titleFrom: 'message',
    questions: [
      {
        id: 'message', heading: null, required: true,
        label: 'feedback.guide.messageLabel', tip: 'feedback.guide.messageTip',
        placeholder: 'feedback.guide.messagePlaceholder',
      },
    ],
  },
} as const satisfies Record<FeedbackType, {
  titleFrom: FeedbackQuestionId;
  questions: readonly {
    id: FeedbackQuestionId; heading: string | null; required: boolean;
    label: string; tip: string; placeholder: string;
  }[];
}>;

export function answerMaxLength(type: FeedbackType, question: FeedbackQuestionId, answers: FeedbackAnswers): number {
  return FEEDBACK_GUIDE[type].questions
    .filter(({ id }) => id !== question)
    .reduce((room, { id }) => room - Math.max(answers[id]?.length ?? 0, ANSWER_RESERVED_LENGTH), ANSWERS_MAX_LENGTH);
}

function weightedLength(text: string): number {
  const denseCharacters = text.match(DENSE_SCRIPT_CHARACTER)?.length ?? 0;
  return text.length + denseCharacters * DENSE_SCRIPT_EXTRA_WEIGHT;
}

export function isSendableAnswer(answer = ''): boolean {
  return weightedLength(answer.trim()) >= SENDABLE_LENGTH;
}

export function isDetailedAnswer(answer = ''): boolean {
  const distinctWords = [...new Set(answer.trim().toLowerCase().split(/\s+/))].join(' ');
  return weightedLength(distinctWords) >= DETAILED_LENGTH
    && new Set(distinctWords.replace(/\s/g, '')).size >= DETAILED_DISTINCT_CHARACTERS;
}

function firstSentence(text: string): string {
  const line = text.split('\n')[0].trim().replace(/^\d+[.)]\s+/, '');
  const ends = [...line.matchAll(/[.!?](?=\s)|[。！？]/g)].map(({ index }) => index + 1);
  return line.slice(0, ends.find(end => /\s|[。！？]/.test(line.slice(0, end))) ?? line.length).replace(/[.。]$/, '');
}

export function composeTitle(type: FeedbackType, answers: FeedbackAnswers): string {
  const sentence = firstSentence(answers[FEEDBACK_GUIDE[type].titleFrom]?.trim() ?? '');
  if (sentence.length <= TITLE_MAX_LENGTH) return sentence;
  return `${sentence.slice(0, TITLE_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, '').replace(/\s+\S*$/, '')}…`;
}

export function composeDescription(type: FeedbackType, answers: FeedbackAnswers): string {
  return FEEDBACK_GUIDE[type].questions
    .map(({ id, heading }) => ({ heading, answer: answers[id]?.trim() ?? '' }))
    .filter(({ answer }) => answer !== '')
    .map(({ heading, answer }) => heading ? `**${heading}**\n${answer}` : answer)
    .join('\n\n');
}

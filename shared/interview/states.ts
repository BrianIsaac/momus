import type { InterviewState, QuestionStep, SessionStage } from './types.ts';

/** The stages that may follow each stage of a session. */
export const SESSION_MOVES: Readonly<Record<SessionStage, readonly SessionStage[]>> = {
  preparing: ['ready'],
  ready: ['live'],
  live: ['finished'],
  finished: [],
};

/** The steps that may follow each step of one question. */
export const QUESTION_MOVES: Readonly<Record<QuestionStep, readonly QuestionStep[]>> = {
  asking: ['answering'],
  answering: ['reviewing'],
  reviewing: ['done'],
  done: [],
};

/**
 * Says whether an interview may go from one state to another.
 *
 * A session goes live on its first question and moves to the next, or finishes, only once the
 * question in hand is done. So a person may stop after any question, but not in the middle of one.
 *
 * @param from - The state the interview is in.
 * @param to - The state asked for.
 * @param questionCount - How many questions the interview has.
 * @returns True when the move is allowed. Every other move must be refused.
 */
export function isAllowed(
  from: InterviewState,
  to: InterviewState,
  questionCount: number,
): boolean {
  if (from.stage === 'live' && to.stage === 'live') {
    if (from.question === to.question) {
      return QUESTION_MOVES[from.step].includes(to.step);
    }
    return from.step === 'done' && opensQuestion(to, from.question + 1, questionCount);
  }
  if (!SESSION_MOVES[from.stage].includes(to.stage)) {
    return false;
  }
  if (to.stage === 'live') {
    return opensQuestion(to, 0, questionCount);
  }
  return from.stage !== 'live' || from.step === 'done';
}

/**
 * Says whether a state is the opening of one particular question.
 *
 * @param state - The state to look at.
 * @param question - The question that should be opening, counted from 0.
 * @param questionCount - How many questions the interview has.
 */
function opensQuestion(state: InterviewState, question: number, questionCount: number): boolean {
  return (
    state.stage === 'live' &&
    state.step === 'asking' &&
    state.question === question &&
    question < questionCount
  );
}

import type { ReactElement } from 'react';
import type { QuestionVoice, VoiceState } from './useQuestionVoice';
import './QuestionPlayer.css';

/** What the button says in each state. */
const BUTTONS: Readonly<Record<VoiceState['name'], string>> = {
  silent: 'Hear it again',
  beginning: 'Stop the voice',
  speaking: 'Stop the voice',
  blocked: 'Hear the question',
  unable: 'Try the voice again',
};

/** What is said below the question, where there is something to say. */
const NOTES: Readonly<Partial<Record<VoiceState['name'], string>>> = {
  blocked: 'Your browser plays no sound until you press the button.',
  unable: 'The question cannot be read aloud here. Please read it above.',
};

/**
 * Shows a question, and one button for its voice while it is being asked. The text is there whatever
 * the voice does.
 *
 * It calls no backend. The voice comes from `useQuestionVoice`, in whatever screen shows this.
 *
 * @param props.text - The question.
 * @param props.voice - Its voice.
 * @param props.isAsking - True while the question is being asked, and false once the person answers.
 */
export function QuestionPlayer({
  text,
  voice,
  isAsking,
}: {
  text: string;
  voice: QuestionVoice;
  isAsking: boolean;
}): ReactElement {
  const { name } = voice.state;
  const isBusy = name === 'beginning' || name === 'speaking';

  return (
    <section className="question" aria-label="The question">
      <p className="question-text">{text}</p>
      <div className="question-voice">
        {isAsking && (
          <button type="button" onClick={isBusy ? voice.stop : voice.play}>
            {BUTTONS[name]}
          </button>
        )}
        <p role="status">{isAsking && NOTES[name]}</p>
      </div>
    </section>
  );
}

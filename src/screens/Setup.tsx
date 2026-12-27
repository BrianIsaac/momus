import { useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { api } from '../../convex/_generated/api';
import type { Round, SessionView } from '../../shared/interview/types';
import { redact } from '../../shared/redact/redact';
import { redactResume } from '../../shared/resume/redactResume';
import { ResumeField } from '../resume/ResumeField';
import { readConsent } from '../session/consent';
import { sayPlainly, wasCutOff } from '../session/failures';
import type { SessionHandle } from '../session/useSession';
import './Setup.css';

/** Each kind of interview, as a person would call it. */
const ROUNDS: readonly { readonly round: Round; readonly name: string }[] = [
  { round: 'recruiter', name: 'Recruiter call' },
  { round: 'manager', name: 'Hiring manager' },
  { round: 'technical', name: 'Technical' },
  { round: 'final', name: 'Final' },
];

/** What is said when a link gave no text and the backend has no sentence of its own for it. */
const NOT_READ = 'momus could not read that page. Paste the text instead.';

/**
 * How long the backend can take over the questions at most: it asks the model twice, waits 30 seconds
 * each time, and needs a moment around that.
 */
export const LONGEST_WRITING_MS = 75_000;

/**
 * The person's own name, with the session it was given for. It is kept in memory alone and never
 * sent, so a reload forgets it, and another session does not see it.
 */
let own = { secret: '', name: '' };

/** The form with nothing filled in. */
const EMPTY = {
  source: 'text' as 'text' | 'link',
  post: '',
  link: '',
  company: '',
  round: 'manager' as Round,
  name: '',
  notes: '',
  resume: '',
};

/**
 * What was filled in when the person pressed "Start again", for the form of the next session. It is
 * kept in memory alone and is not redacted, so nothing but that form may read it. A reload forgets
 * it, and it is dropped once questions are written.
 */
let draft = EMPTY;

/**
 * Tells the name the person gave in set-up, for `redact` to remove from their own words. It may go
 * nowhere else.
 *
 * @param secret - The secret of the session.
 * @returns The name, or nothing when none was given for this session or the page was reloaded.
 */
export function readOwnName(secret: string): string {
  return own.secret === secret ? own.name : '';
}

/**
 * The screen where the interview is prepared: the job post and the round go in, and the questions
 * come out, each with the line of the post that prompted it.
 *
 * @param props.secret - The secret of the session.
 * @param props.view - The session, which is `preparing` or `ready`.
 * @param props.session - What can be done with the session.
 */
export function Setup({
  secret,
  view,
  session,
}: {
  secret: string;
  view: SessionView;
  session: SessionHandle;
}): ReactElement {
  const endSession = useMutation(api.retention.end);
  const isReady = view.state.stage === 'ready';
  const heading = useRef<HTMLHeadingElement>(null);
  const wasReady = useRef(isReady);

  // The form is gone once the questions are there, and the focus would be lost with it.
  useEffect(() => {
    if (isReady && !wasReady.current) {
      heading.current?.focus();
    }
    wasReady.current = isReady;
    if (isReady) {
      draft = EMPTY;
    }
  }, [isReady]);

  const startAgain = (): Promise<void> =>
    session.attempt(async () => {
      await endSession({ secret });
      own = { secret: '', name: '' };
      session.forget();
    });

  const title = (
    <h1 ref={heading} tabIndex={-1}>
      Set-up
    </h1>
  );
  return isReady ? (
    <main className="page sides setup">
      <Questions secret={secret} session={session} title={title} />
    </main>
  ) : (
    <Preparation secret={secret} session={session} title={title} onStartAgain={startAgain} />
  );
}

/**
 * The first step: what the interview is made from. Nothing is sent before the button is pressed, nor
 * by a page that was reloaded since the person agreed.
 *
 * @param props.secret - The secret of the session.
 * @param props.session - What can be done with the session.
 * @param props.title - The heading of the screen.
 * @param props.onStartAgain - Ends this session, which leads to the consent screen.
 */
function Preparation({
  secret,
  session,
  title,
  onStartAgain,
}: {
  secret: string;
  session: SessionHandle;
  title: ReactNode;
  onStartAgain: () => void;
}): ReactElement {
  const readLink = useAction(api.prepare.readLink);
  const writeQuestions = useAction(api.prepare.writeQuestions);
  const waitForQuestions = useLateQuestions(secret);
  const [source, setSource] = useState(draft.source);
  const [post, setPost] = useState(draft.post);
  const [link, setLink] = useState(draft.link);
  const [company, setCompany] = useState(draft.company);
  const [round, setRound] = useState(draft.round);
  const [name, setName] = useState(() => readOwnName(secret) || draft.name);
  const [notes, setNotes] = useState(draft.notes);
  const [resume, setResume] = useState(draft.resume);
  const [work, setWork] = useState('');
  const id = useId();

  if (!readConsent().microphone) {
    return (
      <main className="page sides plain">
        <div className="wall">
          {title}
          <p className="lead">
            This page was reloaded, so momus asks you again before it sends anything.
          </p>
        </div>
        <div className="foot">
          <div className="actions">
            <button type="button" disabled={session.busy} onClick={onStartAgain}>
              Start again
            </button>
          </div>
        </div>
      </main>
    );
  }

  const prepare = async (): Promise<void> => {
    own = { secret, name };
    let text = post;
    if (source === 'link') {
      setWork('Reading the page.');
      try {
        text = await readLink({ secret, link });
        setPost(text);
      } catch (error) {
        const why =
          error instanceof ConvexError && typeof error.data === 'string' ? error.data : '';
        throw new ConvexError(sayPlainly(why, NOT_READ) || NOT_READ);
      } finally {
        // An interview may read one link, so from here on the text is what counts.
        setSource('text');
      }
    }
    setWork('Writing the questions.');
    try {
      await writeQuestions({
        secret,
        round,
        company: redact(company, { ownName: name }),
        post: redact(text, { ownName: name }),
        notes: redact(notes, { ownName: name }),
        resume: redactResume(resume, { ownName: name }),
      });
    } catch (error) {
      if (!wasCutOff(error) || !(await waitForQuestions())) {
        throw error;
      }
    }
  };

  const startAgain = (): void => {
    draft = { source, post, link, company, round, name, notes, resume };
    onStartAgain();
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void session.attempt(prepare).finally(() => setWork(''));
  };

  return (
    <main className="page sides setup">
      <form onSubmit={submit}>
        <div className="wall">
          {title}
          <p className="lead">
            momus writes up to six questions from a job post, and from your résumé if you give one.
          </p>
          <p className="progress">Step 1 of 2</p>
        </div>

        <div className="table columns">
          <fieldset className="setup-fields" disabled={session.busy}>
            <legend>What are you preparing for?</legend>
            <div className="setup-sources">
              <label>
                <input
                  type="radio"
                  name={`${id}-source`}
                  checked={source === 'text'}
                  onChange={() => setSource('text')}
                />
                Paste the job post
              </label>
              <label>
                <input
                  type="radio"
                  name={`${id}-source`}
                  checked={source === 'link'}
                  onChange={() => setSource('link')}
                />
                Give a link to it
              </label>
            </div>
            {source === 'text' ? (
              <div className="setup-field">
                <label htmlFor={`${id}-post`}>Text of the job post</label>
                <textarea
                  id={`${id}-post`}
                  rows={10}
                  required
                  value={post}
                  onChange={(event) => setPost(event.target.value)}
                />
              </div>
            ) : (
              <div className="setup-field">
                <label htmlFor={`${id}-link`}>Link to the job post</label>
                <input
                  id={`${id}-link`}
                  type="url"
                  required
                  placeholder="https://"
                  aria-describedby={`${id}-link-hint`}
                  value={link}
                  onChange={(event) => setLink(event.target.value)}
                />
                <p id={`${id}-link-hint`} className="setup-hint">
                  A public page that starts with https://. Firecrawl reads it for momus.
                </p>
              </div>
            )}
            <div className="setup-pair">
              <div className="setup-field">
                <label htmlFor={`${id}-company`}>Company, if you like</label>
                <input
                  id={`${id}-company`}
                  type="text"
                  autoComplete="off"
                  value={company}
                  onChange={(event) => setCompany(event.target.value)}
                />
              </div>
              <div className="setup-field">
                <label htmlFor={`${id}-round`}>Round</label>
                <select
                  id={`${id}-round`}
                  value={round}
                  onChange={(event) => setRound(event.target.value as Round)}
                >
                  {ROUNDS.map((each) => (
                    <option key={each.round} value={each.round}>
                      {each.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </fieldset>

          <fieldset className="setup-fields" disabled={session.busy}>
            <legend>About you, if you like</legend>
            <div className="setup-field">
              <label htmlFor={`${id}-name`}>Your name</label>
              <input
                id={`${id}-name`}
                type="text"
                autoComplete="off"
                aria-describedby={`${id}-name-hint`}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <p id={`${id}-name-hint`} className="setup-hint">
                It stays in this tab. momus uses it to take your name out of your text.
              </p>
            </div>
            <div className="setup-field">
              <label htmlFor={`${id}-notes`}>Notes on your work</label>
              <textarea
                id={`${id}-notes`}
                rows={5}
                aria-describedby={`${id}-notes-hint`}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
              <p id={`${id}-notes-hint`} className="setup-hint">
                What you did and how it ended. The notes are for the better answers, and the
                questions do not use them.
              </p>
            </div>
            <ResumeField value={resume} onChange={setResume} />
          </fieldset>
        </div>

        <div className="foot">
          <div className="actions">
            <button type="submit" disabled={session.busy}>
              Write my questions
            </button>
            {session.failure !== null && (
              <button type="button" disabled={session.busy} onClick={startAgain}>
                Start again
              </button>
            )}
          </div>
          <p className="setup-work" role="status">
            {work}
          </p>
        </div>
      </form>
    </main>
  );
}

/**
 * Finds out what became of a request for the questions whose connection went. The backend may still be
 * writing them, and nothing tells the page so. They are not asked for again, because that can be paid
 * for twice.
 *
 * It belongs to the form, which is gone as soon as the questions are there.
 *
 * @param secret - The secret of the session.
 * @returns A function that waits for the questions. It gives false once the backend can no longer be
 *   writing them and says that there are none, for which it needs a connection. It gives true when the
 *   form is gone, and there is nothing left to wait for.
 */
function useLateQuestions(secret: string): () => Promise<boolean> {
  const [waiting, setWaiting] = useState<{ end(isWritten: boolean): void } | null>(null);
  const [isOver, setIsOver] = useState(false);
  const isHere = useRef(true);
  // Nobody else follows the questions yet, so this is what the backend has now and nothing older. When
  // there are some, the session is ready as well, and the form goes.
  const isMissing = useQuery(api.questions.list, isOver ? { secret } : 'skip')?.length === 0;

  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = setTimeout(() => setIsOver(true), LONGEST_WRITING_MS);
    return () => {
      clearTimeout(timer);
      waiting.end(true);
    };
  }, [waiting]);

  useEffect(() => {
    if (isMissing) {
      waiting?.end(false);
      setIsOver(false);
    }
  }, [isMissing, waiting]);

  return () =>
    new Promise((resolve) => {
      if (isHere.current) {
        setWaiting({ end: resolve });
      } else {
        resolve(true);
      }
    });
}

/**
 * The second step: the questions, each with the line of the post that prompted it.
 *
 * @param props.secret - The secret of the session.
 * @param props.session - What can be done with the session.
 * @param props.title - The heading of the screen.
 */
function Questions({
  secret,
  session,
  title,
}: {
  secret: string;
  session: SessionHandle;
  title: ReactNode;
}): ReactElement {
  const questions = useQuery(api.questions.list, { secret });

  return (
    <>
      <div className="wall">
        {title}
        <p className="lead">Your questions are ready.</p>
        <p className="progress">Step 2 of 2</p>
      </div>
      <ol className="table setup-questions">
        {questions?.map(({ order, text, because }) => (
          <li key={order}>
            <p>{text}</p>
            {because !== '' && (
              <p className="setup-hint">
                From the post: <q>{because}</q>
              </p>
            )}
          </li>
        ))}
      </ol>
      <div className="foot">
        <div className="actions">
          <button
            type="button"
            disabled={session.busy}
            onClick={() => session.move({ stage: 'live', question: 0, step: 'asking' })}
          >
            Start the interview
          </button>
        </div>
      </div>
    </>
  );
}

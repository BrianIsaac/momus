import type { Round } from '../../../shared/interview/types.ts';

/** A made-up job post, with what a model might write about it. */
export interface JobPost {
  /** Who wrote it and how: every one of them by hand. */
  readonly made: string;
  readonly company: string;
  readonly round: Round;
  readonly post: string;
  readonly notes: string;
  /** The text of the reply. An object stands for its JSON. */
  readonly reply: unknown;
  /** The questions that should be left, by their text and the line that prompted each. */
  readonly kept: readonly { readonly text: string; readonly because: string }[];
}

const files = import.meta.glob<JobPost>('./*.json', { eager: true, import: 'default' });

/** Every fixture by its name, such as `01-data-engineer`. Those that try to steer start `steer-`. */
export const JOB_POSTS: Readonly<Record<string, JobPost>> = Object.fromEntries(
  Object.entries(files).map(([path, post]) => [path.slice(2, -'.json'.length), post]),
);

/**
 * Gives the names of the fixtures of one kind.
 *
 * @param start - How their names start.
 */
export function namesOf(start: string): string[] {
  return Object.keys(JOB_POSTS).filter((name) => name.startsWith(start));
}

/**
 * Finds a fixture by its name.
 *
 * @param name - The name of its file, without the ending.
 */
export function jobPost(name: string): JobPost {
  const post = JOB_POSTS[name];
  if (!post) {
    throw new Error(`There is no job post called ${name}.`);
  }
  return post;
}

/**
 * Gives the reply of a fixture as the text a model would write.
 *
 * @param post - The fixture.
 */
export function replyText({ reply }: JobPost): string {
  return typeof reply === 'string' ? reply : JSON.stringify(reply);
}

/**
 * Wraps the text of a model in the body Hedra sends, in the shape its reference page gives.
 *
 * @param text - What the model wrote.
 */
export function hedraBody(text: string): string {
  return JSON.stringify({
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 900, completion_tokens: 300 },
  });
}

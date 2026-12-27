/**
 * The longest résumé that is sent and kept, in characters: about five full pages. It is the length
 * the job post may have. Nothing is cut from a longer one, because it is refused as a whole.
 */
export const MAX_RESUME_LENGTH = 15_000;

/**
 * Says what is wrong with the length of a résumé.
 *
 * @param text - The résumé.
 * @returns A sentence for the person, which holds nothing of the résumé, or null when it fits.
 */
export function findLengthFault(text: string): string | null {
  const { length } = text.trim();
  if (length <= MAX_RESUME_LENGTH) {
    return null;
  }
  const [most, has] = [MAX_RESUME_LENGTH, length].map((count) => count.toLocaleString('en-GB'));
  return `That résumé is too long. It has ${has} characters, and momus can use ${most}, about five pages. Cut what matters least for this job.`;
}

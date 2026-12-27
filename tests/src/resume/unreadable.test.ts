import { expect, it } from 'vitest';
import { UnreadableFile } from '../../../src/resume/unreadable';

it('is told from any other failure, and says its sentence', () => {
  expect(new UnreadableFile('Paste the text instead.')).toMatchObject({
    name: 'UnreadableFile',
    message: 'Paste the text instead.',
  });
});

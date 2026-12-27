import { expect, it } from 'vitest';
import { readDocx } from '../../../src/resume/readDocx';
import { makeZip, wordXml } from '../../fixtures/resumes/files';

const DOCUMENT = 'word/document.xml';
const BROKEN = 'momus could not read that Word file. Paste the text instead.';

it('reads the paragraphs, with their tabs and line ends, and each text once', async () => {
  const xml = wordXml(
    '<w:p><w:pPr><w:tabs><w:tab/></w:tabs></w:pPr><w:r><w:t>Plan</w:t></w:r><w:r><w:t xml:space="preserve">ner, été</w:t><w:tab/><w:t>2021</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Ran</w:t><w:br/><w:t>depots</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Skills</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      '<mc:AlternateContent><mc:Choice><w:p><w:r><w:t>Box</w:t></w:r></w:p></mc:Choice><mc:Fallback><w:p><w:r><w:t>Box</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent>',
  );

  expect(await readDocx(await makeZip(DOCUMENT, xml))).toBe(
    'Planner, été\t2021\nRan\ndepots\nSkills\nBox\n',
  );
});

it('gives nothing for a zip file of another kind', async () => {
  expect(await readDocx(await makeZip('xl/workbook.xml', '<a/>'))).toBeNull();
});

it('refuses a file that is cut off, is no XML, has a document type or unpacks to too much', async () => {
  const whole = await makeZip(DOCUMENT, wordXml('<w:p/>'));
  const files = [
    whole.slice(0, 60),
    await makeZip(DOCUMENT, 'Planner'),
    await makeZip(DOCUMENT, '<!DOCTYPE a [<!ENTITY b "c">]><a>&b;</a>'),
    await makeZip(DOCUMENT, ' '.repeat(21 * 1024 * 1024)),
  ];

  for (const file of files) {
    await expect(readDocx(file)).rejects.toMatchObject({ name: 'UnreadableFile', message: BROKEN });
  }
});

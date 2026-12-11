import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkJob, isCliResult, outputFiles, parseCli, plannedNames, renderOutput, type CliJob } from './cli.ts';

const job = (overrides: Partial<CliJob>): CliJob => ({
  files: ['/v/talk.mp4'],
  merge: false,
  format: 'txt',
  language: 'uk',
  summary: false,
  chapters: false,
  translate: false,
  exportAudio: false,
  out: null,
  ...overrides,
});

const run = {
  text: 'Привіт',
  segments: [{ start: 0, end: 1.5, text: 'Привіт' }],
  srt: '1\n00:00:00,000 --> 00:00:01,500\nПривіт\n',
};

test('parseCli leaves a window start alone and ignores Chromium switches', () => {
  assert.equal(parseCli(['--force-device-scale-factor=1']), null);
  assert.equal(parseCli([]), null);
  assert.equal(parseCli(['-h']), 'help');
});

test('parseCli reads files, both spellings of one, and every option', () => {
  assert.deepEqual(parseCli(['--force-device-scale-factor=1', '--transcribe', 'a.mp4']), job({ files: ['a.mp4'] }));
  assert.deepEqual(
    parseCli(['a.mp4', 'b.mp3', '--merge', '--format=json', '--lang', 'auto', '--summary', '--chapters', '--translate',
      '--export-audio', '-o', 'out']),
    job({
      files: ['a.mp4', 'b.mp3'],
      merge: true,
      format: 'json',
      language: null,
      summary: true,
      chapters: true,
      translate: true,
      exportAudio: true,
      out: 'out',
    }),
  );
});

test('parseCli refuses what it does not know', () => {
  assert.equal(typeof parseCli(['a.mp4', '--format', 'vtt']), 'string');
  assert.equal(typeof parseCli(['a.mp4', '--lang', 'toString']), 'string');
  assert.equal(typeof parseCli(['a.mp4', '--lang', 'xx']), 'string');
  assert.equal((parseCli(['a.mp4', '--lang', 'ru']) as CliJob).language, 'ru');
  assert.equal(typeof parseCli(['--transcribe']), 'string');
  assert.equal(typeof parseCli(['--summary']), 'string');
  assert.equal(typeof parseCli(['a.mp4', '-o']), 'string');
});

test('checkJob takes media in any number and a document alone, with what it can do', () => {
  assert.equal(checkJob(job({ files: ['a.mp4', 'b.wav'], merge: true, chapters: true, format: 'json' })), null);
  assert.equal(checkJob(job({ files: ['a.srt'], translate: true, out: '/o' })), null);
  assert.equal(checkJob(job({ files: ['notes.md'], summary: true, out: '/o' })), null);

  assert.match(checkJob(job({ files: ['a.exe'] })) ?? '', /not a file/);
  assert.match(checkJob(job({ files: ['a.srt', 'b.mp4'] })) ?? '', /one at a time/);
  assert.match(checkJob(job({ files: ['a.srt'], exportAudio: true, out: '/o' })) ?? '', /export-audio/);
  assert.match(checkJob(job({ files: ['a.txt'], format: 'srt' })) ?? '', /no timings/);
  assert.match(checkJob(job({ files: ['a.mp4', 'b.mp4'], chapters: true, out: '/o' })) ?? '', /--merge/);
  assert.match(checkJob(job({ exportAudio: true })) ?? '', /-o/);
  assert.match(checkJob(job({ summary: true })) ?? '', /stdout/);
});

test('renderOutput ends every format with a newline, and json carries every result', () => {
  assert.equal(renderOutput('txt', run), 'Привіт\n');
  assert.equal(renderOutput('timed', run), '[00:00] Привіт\n');
  assert.equal(renderOutput('srt', run), run.srt);
  assert.deepEqual(JSON.parse(renderOutput('json', { ...run, summary: 'Коротко' })), { ...run, summary: 'Коротко' });
});

test('outputFiles names every result after the first file, and plannedNames knows them up front', () => {
  const asked = job({ format: 'srt', summary: true, chapters: true, translate: true, exportAudio: true, out: '/o' });
  const names = outputFiles(asked, { ...run, summary: 'S', chapters: '00:00 Intro', translations: { de: 'srt' } })
    .map(({ name }) => name);
  assert.deepEqual(names, ['talk.srt', 'talk.summary.txt', 'talk.chapters.txt', 'talk.de.srt']);
  assert.deepEqual(plannedNames(asked), ['talk.srt', 'talk.summary.txt', 'talk.chapters.txt', 'talk.ogg']);
});

test('isCliResult lets through only the languages the app offers: a code becomes a file name', () => {
  assert.equal(isCliResult({ ...run, translations: { de: 'x' }, failed: { pl: 'why' } }), true);
  assert.equal(isCliResult({ ...run, translations: { '../../etc/x': 'x' } }), false);
  assert.equal(isCliResult({ ...run, segments: [{ start: 'a' }] }), false);
});

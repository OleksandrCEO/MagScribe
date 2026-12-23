import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assembleRun,
  countChapters,
  countCues,
  documentRun,
  isSegment,
  translateSrt,
  fromNumbered,
  fromSubtitles,
  hasParts,
  joinParts,
  mergeParts,
  splitParts,
  srtParts,
  withPartTexts,
  numberedLines,
  parseClock,
  srtCues,
  timecode,
  toSegments,
  toSrt,
  toTimedText,
  translateInto,
  withSpeakers,
  withTexts,
  wordsToLines,
} from './subtitles.ts';
import { STRINGS } from './i18n.ts';

// Everything here is a pure function over numbers and strings: no media file, no model, no fixtures. These are
// the places where a bug is silent and expensive — a timecode off by a digit still looks like a timecode.

test('timecode drops the hours until there are any', () => {
  assert.equal(timecode(0), '00:00');
  assert.equal(timecode(9), '00:09');
  assert.equal(timecode(90), '01:30');
  assert.equal(timecode(599), '09:59');
  assert.equal(timecode(3600), '1:00:00');
  assert.equal(timecode(3661), '1:01:01');
  assert.equal(timecode(45296), '12:34:56');
});

test('timecode floors and never goes negative', () => {
  assert.equal(timecode(59.999), '00:59'); // a cue that starts at 59.999 must not be announced as the minute
  assert.equal(timecode(-5), '00:00');
});

test('srt keeps two-digit hours, a comma, and three digits of milliseconds', () => {
  assert.equal(
    toSrt([{ start: 0, end: 1.5, text: 'Привіт' }]),
    '1\n00:00:00,000 --> 00:00:01,500\nПривіт\n',
  );
  assert.equal(
    toSrt([{ start: 3661.5, end: 3662, text: 'Hour' }]),
    '1\n01:01:01,500 --> 01:01:02,000\nHour\n',
  );
});

test('srt caps the milliseconds instead of carrying them into a fourth digit', () => {
  // 999.6 ms rounds to 1000, which would read as «,1000» and break every player that parses the field.
  assert.match(toSrt([{ start: 0.9996, end: 2, text: 'x' }]), /^1\n00:00:00,999 --> /);
});

test('srt numbers the cues from one and separates them with a blank line', () => {
  const srt = toSrt([
    { start: 0, end: 1, text: 'one' },
    { start: 1, end: 2, text: 'two' },
  ]);
  assert.equal(srt, '1\n00:00:00,000 --> 00:00:01,000\none\n\n2\n00:00:01,000 --> 00:00:02,000\ntwo\n');
});

test('toSegments closes a chunk Whisper left open with the next one', () => {
  const segments = toSegments([
    { timestamp: [0, null], text: ' перший ' },
    { timestamp: [4, 6], text: 'другий' },
  ]);
  assert.deepEqual(segments, [
    { start: 0, end: 4, text: 'перший' },
    { start: 4, end: 6, text: 'другий' },
  ]);
});

test('toSegments gives the last open chunk a minimum length', () => {
  const [last] = toSegments([{ timestamp: [10, null], text: 'tail' }]);
  assert.equal(last.start, 10);
  assert.ok(last.end > last.start, 'a cue must not end before it starts');
});

test('toSegments drops what cannot become a subtitle', () => {
  assert.deepEqual(toSegments([{ timestamp: [null, null], text: 'no start' }]), []);
  assert.deepEqual(toSegments([{ timestamp: [0, 1], text: '   ' }]), []);
});

test('toSegments keeps an end that is not after the start out of the output', () => {
  const [only] = toSegments([{ timestamp: [5, 5], text: 'same' }]);
  assert.ok(only.end > 5);
});

test('parseClock reads what ffmpeg prints in its Duration banner', () => {
  assert.equal(parseClock('00:01:23.45'), 83.45);
  assert.equal(parseClock('01:00:00.00'), 3600);
  assert.equal(parseClock('00:00:00.00'), 0);
});

test('toTimedText is one timecoded line per cue', () => {
  const text = toTimedText([
    { start: 0, end: 2, text: 'Привіт' },
    { start: 3665, end: 3670, text: 'Пізніше' },
  ]);
  assert.equal(text, '[00:00] Привіт\n[1:01:05] Пізніше');
});

test('Ukrainian counts in all three forms, English in two', () => {
  assert.equal(STRINGS.uk.words(1), '1 слово');
  assert.equal(STRINGS.uk.words(2), '2 слова');
  assert.equal(STRINGS.uk.words(5), '5 слів');
  assert.equal(STRINGS.uk.words(11), '11 слів'); // the trap: 11 takes «слів», 21 takes «слово»
  assert.equal(STRINGS.uk.words(21), '21 слово');
  assert.equal(STRINGS.en.words(1), '1 word');
  assert.equal(STRINGS.en.words(2), '2 words');
});

test('both languages answer every key', () => {
  // `en: typeof uk` already makes a missing key a type error; this catches an empty one.
  const flatten = (value: unknown): string[] =>
    typeof value === 'string'
      ? [value]
      : typeof value === 'function'
        ? [String((value as (...args: never[]) => string)(1 as never, 'x' as never))]
        : Array.isArray(value) || (typeof value === 'object' && value !== null)
          ? Object.values(value as object).flatMap(flatten)
          : [];

  for (const [lang, strings] of Object.entries(STRINGS)) {
    for (const line of flatten(strings)) assert.ok(line.trim().length > 0, `${lang} has an empty line`);
  }
});

const word = (start: number, end: number, text: string) => ({ start, end, text });

test('wordsToLines ends a line at the end of a sentence', () => {
  const words = [word(0, 0.5, 'Бонус'), word(0.5, 1, 'працює.'), word(1.2, 1.6, 'Коротше,'), word(1.6, 2, 'так.')];
  const lines = wordsToLines(words);
  assert.deepEqual(lines, [
    { start: 0, end: 1, text: 'Бонус працює.' },
    { start: 1.2, end: 2, text: 'Коротше, так.' },
  ]);
});

test('wordsToLines starts a new line after a pause', () => {
  const lines = wordsToLines([word(0, 0.5, 'один'), word(3, 3.5, 'два')]);
  assert.deepEqual(lines.map(({ text }) => text), ['один', 'два']);
});

test('wordsToLines keeps a line within the time and length limits', () => {
  const words = Array.from({ length: 40 }, (_, index) => word(index * 0.4, index * 0.4 + 0.3, 'слово'));
  const lines = wordsToLines(words);
  assert.ok(lines.length > 1);
  for (const { start, end, text } of lines) {
    assert.ok(end - start <= 6, `${end - start} s`);
    assert.ok(text.length <= 80, `${text.length} chars`);
  }
  assert.equal(lines.map(({ text }) => text).join(' '), words.map(({ text }) => text).join(' '));
});

test('a translation keeps every timing and replaces only the words', () => {
  const srt = toSrt([
    { start: 0, end: 1.5, text: 'Привіт' },
    { start: 2, end: 3, text: 'Як справи?' },
  ]);
  const cues = srtCues(srt.replace(/\n/g, '\r\n')); // edited on Windows or not, the same cues
  assert.equal(numberedLines(cues), '1. Привіт\n2. Як справи?');

  const texts = fromNumbered('1. Hello\n2) How are you?\n', cues.length);
  assert.deepEqual(texts, ['Hello', 'How are you?']);
  assert.equal(
    withTexts(cues, texts ?? []),
    '1\n00:00:00,000 --> 00:00:01,500\nHello\n\n2\n00:00:02,000 --> 00:00:03,000\nHow are you?\n',
  );
});

test('a reply that lost, merged or added a line is refused', () => {
  assert.equal(fromNumbered('1. Hello', 2), null);
  assert.equal(fromNumbered('1. Hello\n3. You', 2), null);
  assert.equal(fromNumbered('1. Hello\n2. You\n3. Extra', 2), null);
  assert.deepEqual(fromNumbered('Here you go:\n1. 3. item\n2. You', 2), ['3. item', 'You']);
});

test('fromSubtitles reads .srt and WebVTT timings and drops the markup', () => {
  const srt = '1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i>\r\nthere\r\n\r\n2\r\n01:02:03,040 --> 01:02:04,000\r\nBye\r\n';
  assert.deepEqual(fromSubtitles(srt), [
    { start: 1.5, end: 3, text: 'Hello there' },
    { start: 3723.04, end: 3724, text: 'Bye' },
  ]);
  const vtt = 'WEBVTT\n\nNOTE made by hand\n\n00:05.000 --> 00:06.5 align:start\nOne <00:05.500><c>two</c>\n';
  assert.deepEqual(fromSubtitles(vtt), [{ start: 5, end: 6.5, text: 'One two' }]);
  assert.deepEqual(fromSubtitles('not subtitles at all'), []);
});

test('the parts of a run join with a rule and come apart at it, timings and all', () => {
  const one = toSrt([{ start: 0, end: 1, text: 'One' }]);
  const two = toSrt([
    { start: 0, end: 2, text: 'Two' },
    { start: 2, end: 3, text: 'Three' },
  ]);
  const srt = `${joinParts([one, two])}\n`;
  assert.equal(
    srt,
    '1\n00:00:00,000 --> 00:00:01,000\nOne\n\n-----\n\n' +
      '1\n00:00:00,000 --> 00:00:02,000\nTwo\n\n2\n00:00:02,000 --> 00:00:03,000\nThree\n',
  );
  assert.equal(hasParts(srt), true);
  assert.equal(hasParts(one), false);
  assert.equal(joinParts(['  only  ']), 'only');
  assert.deepEqual(splitParts('a\r\n\r\n---\r\n\r\nb').map((part) => part.trim()), ['a', 'b']);

  const parts = srtParts(srt);
  assert.deepEqual(parts.map(({ cues }) => cues.length), [1, 2]);
  const translated = srt.replace('One', 'Один').replace('Two', 'Два').replace('Three', 'Три');
  assert.equal(withPartTexts(parts, ['Один', 'Два', 'Три']), translated);
});

test('mergeParts runs each file on from where the one before it ends', () => {
  const merged = mergeParts([
    { segments: [{ start: 0, end: 2, text: 'One' }], duration: 10.5 },
    { segments: [], duration: 4 }, // a file with no speech still takes its time
    { segments: [{ start: 1, end: 3, text: 'Two' }], duration: 5 },
  ]);
  assert.deepEqual(merged, [
    { start: 0, end: 2, text: 'One' },
    { start: 15.5, end: 17.5, text: 'Two' },
  ]);
});

test('a line of dashes inside a cue is text, not a rule between files', () => {
  const srt = '1\n00:00:00,000 --> 00:00:01,000\nHello\n---\nWorld\n\n2\n00:00:01,000 --> 00:00:02,000\n---\n';
  assert.equal(hasParts(srt), false);
  assert.equal(splitParts(srt).length, 1);
  assert.deepEqual(srtParts(srt).map(({ cues }) => cues.length), [2]);
});

test('a file with no speech keeps its place between the rules', () => {
  const one = toSrt([{ start: 0, end: 1, text: 'One' }]);
  const three = toSrt([{ start: 0, end: 1, text: 'Three' }]);
  const srt = `${joinParts([one, toSrt([]), three])}\n`;
  const parts = srtParts(srt);
  assert.deepEqual(parts.map(({ cues }) => cues.length), [1, 0, 1]);
  assert.equal(withPartTexts(parts, ['Один', 'Три']), srt.replace('One', 'Один').replace('Three', 'Три'));
});

test('assembleRun apart: a rule between files in the text and the .srt, every file on its own timings', () => {
  const one = { text: 'one', segments: [{ start: 1, end: 2, text: 'one' }], duration: 10 };
  const three = { text: 'three', segments: [{ start: 0, end: 1, text: 'three' }], duration: 5 };
  const empty = { text: '', segments: [], duration: 3 };
  const run = assembleRun([one, empty, three], false);
  assert.equal(run.text, 'one\n\n-----\n\n\n\n-----\n\nthree');
  assert.deepEqual(run.segments, [...one.segments, ...three.segments]);
  // The empty file stays a part of its own, so the translation puts both rules back.
  assert.equal(srtParts(run.srt).length, 3);
  assert.deepEqual(srtParts(run.srt).map(({ cues }) => cues.map((cue) => cue.text)), [['one'], [], ['three']]);
  assert.equal(countCues(run.srt), 2);
});

test('assembleRun merged: one recording, timings shifted, an empty file leaves no gap', () => {
  const run = assembleRun(
    [
      { text: 'one ', segments: [{ start: 1, end: 2, text: 'one' }], duration: 10 },
      { text: '', segments: [], duration: 3 },
      { text: 'three', segments: [{ start: 0, end: 1, text: 'three' }], duration: 5 },
    ],
    true,
  );
  assert.equal(run.text, 'one\n\nthree');
  assert.deepEqual(run.segments.map(({ start }) => start), [1, 13]);
  assert.equal(run.srt, toSrt(run.segments));
  assert.equal(hasParts(run.srt), false);
});

test('assembleRun of one file is the file itself', () => {
  const segments = [{ start: 0, end: 1.5, text: 'hello' }];
  const run = assembleRun([{ text: ' hello ', segments, duration: 2 }], false);
  assert.deepEqual(run, { text: 'hello', segments, srt: toSrt(segments) });
});

test('translateSrt asks in batches of 200, each numbered from 1, and keeps the rules', async () => {
  const cue = (index: number) => ({ head: `${index + 1}\n00:00:00,000 --> 00:00:01,000`, text: `t${index}` });
  const parts = [
    { name: '', cues: Array.from({ length: 250 }, (_, i) => cue(i)) },
    { name: '', cues: Array.from({ length: 200 }, (_, i) => cue(250 + i)) },
  ];
  const asked: string[] = [];
  const srt = await translateSrt(parts, async (lines) => {
    asked.push(lines);
    return lines.toUpperCase();
  });
  assert.deepEqual(asked.map((lines) => lines.split('\n').length), [200, 200, 50]);
  assert.ok(asked.every((lines) => lines.startsWith('1. ')));
  assert.deepEqual(srtParts(srt ?? '').map(({ cues }) => cues.length), [250, 200]);
  assert.equal(srtParts(srt ?? '')[1].cues[0].text, 'T250');
});

test('translateSrt gives up on a reply that lost a line', async () => {
  const cues = [
    { head: '1\n00:00:00,000 --> 00:00:01,000', text: 'a' },
    { head: '2\n00:00:01,000 --> 00:00:02,000', text: 'b' },
  ];
  const parts = [{ name: '', cues }];
  assert.equal(await translateSrt(parts, async () => '1. A'), null);
});

test('isSegment takes two finite times and a text, nothing else', () => {
  assert.equal(isSegment({ start: 0, end: 1.5, text: 'hi' }), true);
  assert.equal(isSegment({ start: 0, end: Infinity, text: 'hi' }), false);
  assert.equal(isSegment({ start: '0', end: 1, text: 'hi' }), false);
  assert.equal(isSegment({ start: 0, end: 1 }), false);
  assert.equal(isSegment(null), false);
});

test('countChapters counts the lines that start with a timecode', () => {
  assert.equal(countChapters('Here are the chapters:\n00:00 - Intro\n 1:05:10 - End\n\n- no time'), 2);
  assert.equal(countChapters(''), 0);
});

test('documentRun opens subtitles apart at their rules, a text as it is, and refuses what is not UTF-8', () => {
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nА\n\n-----\n\n1\n00:00:00,500 --> 00:00:01,000\nБ\n';
  const opened = documentRun(bytes(srt), 'subtitles');
  assert.equal(opened?.segments.length, 2);
  assert.equal(hasParts(opened?.srt ?? ''), true);
  assert.deepEqual(documentRun(bytes('  нотатки \n'), 'text'), { text: 'нотатки', segments: [], srt: '' });
  assert.equal(documentRun(new Uint8Array([0xcf, 0xf0, 0xe8]), 'text'), null); // «При» in cp1251
});

test('translateInto names the language at the top of every request', async () => {
  const asked: string[] = [];
  const srt = await translateInto(srtParts('1\n00:00:00,000 --> 00:00:01,000\nПривіт\n'), 'de', async (input) => {
    asked.push(input);
    return '1. Hallo';
  });
  assert.deepEqual(asked, ['Target language: German (de)\n\n1. Привіт']);
  assert.equal(srt, '1\n00:00:00,000 --> 00:00:01,000\nHallo\n');
});

test('withSpeakers names a voice where it changes, numbered in the order the voices come in', () => {
  const line = (start: number, end: number, text: string) => ({ start, end, text });
  const file = { text: 'а б в г', segments: [line(0, 2, 'а'), line(2, 4, 'б'), line(4, 6, 'в'), line(9, 10, 'г')] };
  const turns = [
    { start: 0, end: 3.5, speaker: 3 },
    { start: 3.5, end: 7, speaker: 1 },
  ];
  const named = withSpeakers(file, turns, (n) => `S${n}`);
  assert.deepEqual(
    named.segments.map(({ text }) => text),
    ['S1: а', 'б', 'S2: в', 'г'], // «б» is mostly the first voice; «г» is nobody's and stays with the last one
  );
  assert.equal(named.text, 'S1: а б\n\nS2: в г');
  assert.equal(withSpeakers(file, [{ start: 0, end: 10, speaker: 1 }], (n) => `S${n}`), file); // one voice
});

test('the names of the files stand under the rules, and are neither cues nor text to translate', () => {
  const run = assembleRun(
    [
      { name: 'a.mp4', text: 'one', segments: [{ start: 0, end: 1, text: 'one' }], duration: 10 },
      { name: 'b.mp4', text: '', segments: [], duration: 3 },
      { name: 'c.mp4', text: 'three', segments: [{ start: 0, end: 1, text: 'three' }], duration: 5 },
    ],
    false,
  );
  assert.equal(run.text, 'a.mp4\n\none\n\n-----\n\nb.mp4\n\n-----\n\nc.mp4\n\nthree');
  const parts = srtParts(run.srt);
  assert.deepEqual(parts.map(({ name }) => name), ['a.mp4', 'b.mp4', 'c.mp4']);
  assert.equal(countCues(run.srt), 2);
  assert.equal(withPartTexts(parts, ['Один', 'Три']), run.srt.replace('one', 'Один').replace('three', 'Три'));
  // Saved and opened again, the names are still there.
  assert.equal(documentRun(new TextEncoder().encode(run.srt), 'subtitles')?.srt, run.srt);
  const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHi\n';
  assert.equal(documentRun(new TextEncoder().encode(vtt), 'subtitles')?.srt, toSrt([{ start: 0, end: 1, text: 'Hi' }]));
});

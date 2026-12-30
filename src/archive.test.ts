import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSaved, type Result, type Saved } from './archive.ts';

const result: Result = {
  name: 'talk',
  ready: true,
  text: 'Hello.',
  segments: [{ start: 0, end: 1, text: 'Hello.' }],
  subtitles: '1\n00:00:00,000 --> 00:00:01,000\nHello.\n',
  summary: '',
  chapters: '',
  translations: { de: { state: 'done', srt: 'x' }, fr: { state: 'failed', error: 'no' } },
};
const saved: Saved = { language: 'uk', results: [result] };

test('parseSaved reads back what was written', () => {
  assert.deepEqual(parseSaved(JSON.parse(JSON.stringify(saved))), saved);
  assert.notEqual(parseSaved({ ...saved, language: null }), null);
});

test('parseSaved refuses anything else', () => {
  assert.equal(parseSaved(null), null);
  assert.equal(parseSaved({ ...saved, language: 'xx' }), null);
  assert.equal(parseSaved({ ...saved, results: [] }), null);
  assert.equal(parseSaved({ ...saved, results: [{ ...result, text: 1 }] }), null);
  assert.equal(parseSaved({ ...saved, results: [{ ...result, segments: [{ start: 0 }] }] }), null);
  assert.equal(parseSaved({ ...saved, results: [{ ...result, translations: { de: { state: 'running' } } }] }), null);
});

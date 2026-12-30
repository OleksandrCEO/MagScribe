import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  parseSettings,
  readHistory,
  readPrompts,
  readSetting,
  readTranslateLangs,
  settingsSnapshot,
  TRANSLATE_LANGS,
  translateTargets,
  withRecent,
  writeHistory,
  writeTranslateLangs,
} from './storage.ts';
import { DEFAULT_PROMPTS } from './prompts.ts';

// The window's localStorage, as a plain map: node has none of its own here.
const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() {
      return stored.size;
    },
    key: (index: number) => [...stored.keys()][index] ?? null,
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  },
});
beforeEach(() => stored.clear());

const file = (name: string) => ({ path: `/videos/${name}`, name, size: 1 });

test('readSetting takes only an allowed value, the fallback otherwise', () => {
  stored.set('theme', 'dark');
  assert.equal(readSetting('theme', ['light', 'dark'], 'light'), 'dark');
  stored.set('theme', 'purple');
  assert.equal(readSetting('theme', ['light', 'dark'], 'light'), 'light');
  assert.equal(readSetting('missing', ['on', 'off'], 'on'), 'on');
});

test('readPrompts keeps an edited prompt and falls back to the built-in rest', () => {
  stored.set('prompt.summary', 'Short, please.');
  assert.deepEqual(readPrompts(), { ...DEFAULT_PROMPTS, summary: 'Short, please.' });
});

test('readHistory reads a single file stored before batches as a run of one', () => {
  stored.set('history', JSON.stringify([file('old.mp4'), [file('a.mp4'), file('b.mp3')]]));
  assert.deepEqual(readHistory(), [[file('old.mp4')], [file('a.mp4'), file('b.mp3')]]);
});

test('readHistory drops what is not a run of files the window takes', () => {
  const odd = [[file('notes.exe')], [], [{ path: 1, name: 'x.mp4', size: 1 }], 'x', [file('ok.srt')]];
  stored.set('history', JSON.stringify(odd));
  assert.deepEqual(readHistory(), [[file('ok.srt')]]);
  stored.set('history', '{not json');
  assert.deepEqual(readHistory(), []);
  stored.set('history', '{"a":1}');
  assert.deepEqual(readHistory(), []);
});

test('withRecent moves a run that is already there to the top and keeps a hundred, or all', () => {
  const runs = Array.from({ length: 100 }, (_, n) => [file(`${n}.mp4`)]);
  const names = (list: typeof runs) => list.map((run) => run[0].name);
  assert.deepEqual(names(withRecent(runs, [file('2.mp4')], '100')).slice(0, 4), ['2.mp4', '0.mp4', '1.mp4', '3.mp4']);
  assert.equal(withRecent(runs, [file('2.mp4')], '100').length, 100);
  const added = names(withRecent(runs, [file('new.mp4')], '100'));
  assert.deepEqual([added.length, added[0], added.at(-1)], [100, 'new.mp4', '98.mp4']);
  assert.equal(withRecent(runs, [file('new.mp4')], 'all').length, 101);
  // The same files in another order are another run.
  const pair = [file('a.mp4'), file('b.mp4')];
  assert.equal(withRecent([pair], [...pair].reverse(), '100').length, 2);
});

test('the history survives a write and a read', () => {
  writeHistory([[file('a.mp4')]]);
  assert.deepEqual(readHistory(), [[file('a.mp4')]]);
});

test('the settings handed to the command line leave the history out', () => {
  stored.set('lang', 'uk');
  writeHistory([[file('a.mp4')]]);
  assert.deepEqual(settingsSnapshot(), { lang: 'uk' });
});

test('readTranslateLangs keeps the list order and drops a code the list does not know', () => {
  assert.deepEqual(readTranslateLangs(), TRANSLATE_LANGS); // nothing unticked yet
  writeTranslateLangs(['de', 'en', 'xx']);
  assert.deepEqual(readTranslateLangs(), ['en', 'de']);
  writeTranslateLangs([]);
  assert.deepEqual(readTranslateLangs(), []);
  stored.set('translate.langs', '"en"');
  assert.deepEqual(readTranslateLangs(), TRANSLATE_LANGS);
});

test('translateTargets follows the mode and skips the original language', () => {
  assert.deepEqual(translateTargets('pick', ['uk', 'de'], 'uk'), ['de']);
  assert.deepEqual(translateTargets('all', [], null), TRANSLATE_LANGS);
  assert.deepEqual(translateTargets('off', ['de'], null), []);
  // The speech language is a bare code; a translation's may carry a script, and it is the same language.
  assert.equal(translateTargets('all', [], 'zh').includes('zh-Hans'), false);
});

test('parseSettings takes a map of strings and nothing else', () => {
  assert.deepEqual(parseSettings({ lang: 'uk', model: 'turbo' }), { lang: 'uk', model: 'turbo' });
  assert.equal(parseSettings({ lang: 1 }), null);
  assert.equal(parseSettings(['uk']), null);
  assert.equal(parseSettings({ big: 'x'.repeat(2 << 20) }), null);
});

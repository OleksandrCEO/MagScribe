import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSize, pickUiLang, STRINGS } from './i18n.ts';

const { uk, en } = STRINGS;

test('formatSize picks the unit and keeps one digit under a hundred', () => {
  assert.equal(formatSize(0, en), '0 B');
  assert.equal(formatSize(512, en), '512 B');
  assert.equal(formatSize(1536, en), '1.5 KB');
  assert.equal(formatSize(150 * 1024 ** 2, en), '150 MB');
  assert.equal(formatSize(1.62 * 1024 ** 3, en), '1.6 GB');
  assert.equal(formatSize(3 * 1024 ** 4, en), '3,072 GB'); // nothing past gigabytes
});

test('formatSize writes the number the way the interface language does', () => {
  assert.equal(formatSize(1536, uk), '1,5 КБ');
});

test('pickUiLang opens in Ukrainian when it is anywhere among the languages of the system', () => {
  assert.equal(pickUiLang(['uk-UA']), 'uk');
  assert.equal(pickUiLang(['en-US', 'uk']), 'uk');
  assert.equal(pickUiLang(['en-US', 'pl-PL']), 'en');
  assert.equal(pickUiLang([]), 'en');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extensionOf, kindOf } from './formats.ts';

test('kindOf sorts the listed extensions in any case and refuses the rest', () => {
  assert.equal(kindOf('video.MP4'), 'media');
  assert.equal(kindOf('/home/a/Відео/talk.final.opus'), 'media');
  assert.equal(kindOf('talk.uk.srt'), 'subtitles');
  assert.equal(kindOf('talk.vtt'), 'subtitles');
  assert.equal(kindOf('notes.md'), 'text');
  assert.equal(kindOf('cut.magline'), null);
  assert.equal(kindOf('mp4'), null);
  assert.equal(extensionOf('archive'), '');
});

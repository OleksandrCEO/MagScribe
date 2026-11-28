import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAMPLE_RATE, splitAtSilence } from './pcm.ts';
import { transcribeInPieces, type RunHandlers } from './transcribe.ts';

const audio = new Float32Array(Math.round(2.5 * SAMPLE_RATE)); // silence: three one-second pieces
const quiet: RunHandlers = { onProgress: () => undefined, onPartial: () => undefined };

// Every piece says the same line from 0.1 to 0.5 s of its own time, and how long it was.
const echo = {
  seconds: 1,
  send: async (samples: Float32Array) => ({
    text: `piece of ${samples.length}`,
    segments: [{ start: 0.1, end: 0.5, text: 'line' }],
  }),
};

test('each piece is moved to where it starts in the recording', async () => {
  const starts = splitAtSilence(audio, 1).map(([start]) => start / SAMPLE_RATE);
  const result = await transcribeInPieces(echo, audio, 'uk', quiet);
  assert.equal(starts.length, 3);
  assert.deepEqual(
    result?.segments,
    starts.map((at) => ({ start: at + 0.1, end: at + 0.5, text: 'line' })),
  );
  assert.equal(result?.text.split(' piece').length, 3);
});

test('progress counts pieces, and covered is where the last one ended', async () => {
  const seen: [number, number][] = [];
  const partials: string[] = [];
  await transcribeInPieces(echo, audio, null, {
    onProgress: (percent, covered) => seen.push([Math.round(percent), covered]),
    onPartial: (text) => partials.push(text),
  });
  const ends = splitAtSilence(audio, 1).map(([, end]) => end / SAMPLE_RATE);
  assert.deepEqual(seen, [[33, ends[0]], [67, ends[1]], [100, ends[2]]]);
  assert.equal(partials.length, 3);
  assert.ok(partials[2].startsWith(partials[1]));
});

test('a stop after a piece ends the run with null and sends nothing more', async () => {
  let sent = 0;
  let stop = false;
  const send = async (samples: Float32Array) => {
    sent += 1;
    stop = true;
    return echo.send(samples);
  };
  assert.equal(await transcribeInPieces({ seconds: 1, send }, audio, 'en', quiet, () => stop), null);
  assert.equal(sent, 1);
});

test('the piece a stop broke is not a failure', async () => {
  let stop = false;
  const send = async () => {
    stop = true;
    throw new Error('aborted');
  };
  assert.equal(await transcribeInPieces({ seconds: 1, send }, audio, 'uk', quiet, () => stop), null);
});

test('a piece that fails on its own fails the run', async () => {
  const engine = { seconds: 1, send: () => Promise.reject(new Error('429')) };
  await assert.rejects(transcribeInPieces(engine, audio, 'uk', quiet), /429/);
});

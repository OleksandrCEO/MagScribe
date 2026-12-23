import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorText, inPool, messageOf, percentLines, uniqueNames } from './utils.ts';

test('errorText drops the wrapper Electron puts around a rejection from main', () => {
  const wrapped = new Error("Error invoking remote method 'ai:run': Error: The engine is off.");
  assert.equal(errorText(wrapped), 'The engine is off.');
  assert.equal(errorText(new Error("Error invoking remote method 'x': TypeError: bad")), 'bad');
  assert.equal(errorText(new Error('Plain words.')), 'Plain words.');
  assert.equal(errorText('thrown text'), 'thrown text');
});

test('messageOf keeps the message as it is', () => {
  assert.equal(messageOf(new Error("Error invoking remote method 'x': y")), "Error invoking remote method 'x': y");
  assert.equal(messageOf(42), '42');
});

test('inPool runs at most `size` at once, takes every item once, and a stop takes nothing new', async () => {
  let running = 0;
  let most = 0;
  const seen: number[] = [];
  await inPool([1, 2, 3, 4, 5], 2, async (item) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    seen.push(item);
    running -= 1;
  });
  assert.equal(most, 2);
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5]);

  const started: number[] = [];
  await inPool([1, 2, 3], 1, async (item) => void started.push(item), () => started.length >= 2);
  assert.deepEqual(started, [1, 2]);
});

test('percentLines passes a line on only when the whole number changes', () => {
  const lines: string[] = [];
  const report = percentLines((percent) => `${percent}%`, (line) => void lines.push(line));
  [0, 0.4, 1.2, 1.9, 2].forEach(report);
  assert.deepEqual(lines, ['0%', '1%', '2%']);
});

test('uniqueNames numbers a repeat, whatever its case, and takes no name that is already there', () => {
  assert.deepEqual(uniqueNames(['a', 'b']), ['a', 'b']);
  assert.deepEqual(uniqueNames(['a', 'A', 'a 2', 'a']), ['a', 'A 3', 'a 2', 'a 4']);
});

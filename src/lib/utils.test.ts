import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorText, messageOf } from './utils.ts';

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

import assert from 'node:assert/strict';
import test from 'node:test';
import { getMediaShareDurationMs } from './sociabuzz-media-duration.ts';

const duration = (amount, minimumAmount = 1000, maximumSeconds = 300) =>
  getMediaShareDurationMs(amount, 100, maximumSeconds, minimumAmount);

test('uses the viewer amount to calculate MediaShare playback time', () => {
  assert.equal(duration('IDR 25.000'), 250_000);
  assert.equal(duration('MYR 10'), 10_000);
  assert.equal(duration('RM 10'), 10_000);
  assert.equal(duration('USD 10.00'), 10_000);
  assert.equal(duration('IDR 50.000,75', 1000, 600), 500_000);
});

test('rejects invalid or below-minimum amounts instead of using alert duration', () => {
  assert.equal(duration('2 kopi'), null);
  assert.equal(duration('IDR 500'), null);
  assert.equal(duration('MYR 9.99'), null);
});

test('caps playback time at the configured maximum', () => {
  assert.equal(duration('IDR 100.000', 1000, 60), 60_000);
});

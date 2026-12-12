import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSociabuzzAmount } from './sociabuzz-amount.ts';
import {
  getMediaShareDurationMs,
  mediaShareAmountsMatch,
  normalizeMediaShareAmountForMatch,
} from './sociabuzz-media-duration.ts';

const idrPerCurrencyUnit = {
  IDR: 1,
  MYR: 4500,
  USD: 16000,
};
const duration = (amount, minimumAmount = 100, maximumSeconds = 300) =>
  getMediaShareDurationMs(amount, 100, maximumSeconds, minimumAmount, idrPerCurrencyUnit);

test('treats a missing or zero amount as unknown when matching separate share events', () => {
  assert.equal(normalizeMediaShareAmountForMatch('0'), '');
  assert.equal(normalizeMediaShareAmountForMatch('IDR 000'), '');
  assert.equal(normalizeMediaShareAmountForMatch('IDR 0100'), '100');
  assert.equal(normalizeMediaShareAmountForMatch('IDR 100.000,00'), '100000');
  assert.equal(normalizeMediaShareAmountForMatch('100000 IDR'), '100000');
  assert.equal(mediaShareAmountsMatch('0', 'IDR 100.000'), true);
  assert.equal(mediaShareAmountsMatch('IDR 100.000,00', '100000 IDR'), true);
  assert.equal(mediaShareAmountsMatch('IDR 100', 'IDR 200'), false);
});

test('uses the viewer amount to calculate MediaShare playback time', () => {
  assert.equal(duration('IDR 100'), 1000);
  assert.equal(duration('100 IDR'), 1000);
  assert.equal(duration('Rp. 1.000'), 10_000);
  assert.equal(duration('IDR 1.000,00'), 10_000);
  assert.equal(duration('IDR 1,000.00'), 10_000);
  assert.equal(duration(formatSociabuzzAmount('1,000.00', 'IDR', undefined, undefined, '')), 10_000);
  assert.equal(duration('IDR 25.000'), 250_000);
  assert.equal(duration('MYR 10', 1000, 600), 450_000);
  assert.equal(duration('10 MYR', 1000, 600), 450_000);
  assert.equal(duration('RM 10', 1000, 600), 450_000);
  assert.equal(duration('USD 0.10', 1000), 16_000);
  assert.equal(duration('IDR 50.000,75', 1000, 600), 500_000);
});

test('rejects invalid or below-minimum amounts instead of using alert duration', () => {
  assert.equal(duration('2 kopi'), null);
  assert.equal(duration('IDR 99'), null);
  assert.equal(duration('MYR 0.02'), null);
});

test('requires a valid exchange rate for currencies other than IDR', () => {
  assert.throws(
    () => getMediaShareDurationMs('EUR 1', 100, 300, 1000, { IDR: 1 }),
    /Kurs EUR tidak tersedia/,
  );
});

test('caps playback time at the configured maximum', () => {
  assert.equal(duration('IDR 100.000', 1000, 60), 60_000);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSociabuzzAmount } from './sociabuzz-amount.ts';
import { buildSociaBuzzSpeechText } from './sociabuzz-tts.ts';

test('preserves ISO currency codes while formatting grouped amounts', () => {
  assert.equal(formatSociabuzzAmount(50000, 'IDR', undefined, undefined, ''), 'IDR 50.000');
  assert.equal(formatSociabuzzAmount('Rp. 1000', 'IDR', undefined, undefined, ''), 'IDR 1.000');
  assert.equal(formatSociabuzzAmount('MYR 12500', '', undefined, undefined, ''), 'MYR 12.500');
  assert.equal(formatSociabuzzAmount(5000000, 'SGD', undefined, undefined, ''), 'SGD 5.000.000');
  assert.equal(formatSociabuzzAmount('50000,75', 'IDR', undefined, undefined, ''), 'IDR 50.000,75');
  assert.equal(buildSociaBuzzSpeechText('IDR 50.000', '', '', ''), 'lima puluh ribu rupiah');
});

test('preserves non-rupiah currencies and item donations', () => {
  assert.equal(formatSociabuzzAmount('12.50', 'USD', undefined, undefined, ''), 'USD 12,50');
  assert.equal(formatSociabuzzAmount(2, 'IDR', 2, 'Kopi', ''), '2 Kopi');
});

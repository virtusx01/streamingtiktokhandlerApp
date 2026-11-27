import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSociabuzzAmount } from './sociabuzz-amount.ts';
import { buildSociaBuzzSpeechText } from './sociabuzz-tts.ts';

test('formats Indonesian rupiah with thousands and decimal separators', () => {
  assert.equal(formatSociabuzzAmount(50000, 'IDR', undefined, undefined, ''), 'Rp. 50.000');
  assert.equal(formatSociabuzzAmount(50000, 'Rp.', undefined, undefined, ''), 'Rp. 50.000');
  assert.equal(formatSociabuzzAmount('Rp. 50000', '', undefined, undefined, ''), 'Rp. 50.000');
  assert.equal(formatSociabuzzAmount('50000,75', 'IDR', undefined, undefined, ''), 'Rp. 50.000,75');
  assert.equal(buildSociaBuzzSpeechText('Rp. 50.000', '', '', ''), 'lima puluh ribu rupiah');
});

test('preserves non-rupiah currencies and item donations', () => {
  assert.equal(formatSociabuzzAmount('12.50', 'USD', undefined, undefined, ''), 'USD12.50');
  assert.equal(formatSociabuzzAmount(2, 'IDR', 2, 'Kopi', ''), '2 Kopi');
});

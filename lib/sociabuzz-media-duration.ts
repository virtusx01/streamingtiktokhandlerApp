const AMOUNT_PATTERN = /^\s*((?:[A-Z]{3}|RP\.?|RM)\s*)?([0-9][0-9.,\s]*)/i;

export function getMediaShareCurrencyCode(amountText: string): string | null {
  const match = AMOUNT_PATTERN.exec(amountText);
  if (!match) return null;
  const suffixMatch = /(?:^|\s)((?:[A-Z]{3}|RP\.?|RM))\s*$/i.exec(amountText);
  const currency = (match[1] || suffixMatch?.[1] || '').trim().replace(/\.$/, '').toUpperCase();
  if (currency === 'RP') return 'IDR';
  if (currency === 'RM') return 'MYR';
  return currency || 'IDR';
}

export function getMediaShareDurationMs(
  amountText: string,
  pricePerSecondIdr: number,
  maximumSeconds: number,
  minimumAmountIdr: number,
  idrPerCurrencyUnit: Record<string, number>,
): number | null {
  const match = AMOUNT_PATTERN.exec(amountText);
  if (!match) return null;

  let numeric = match[2].replace(/\s/g, '');
  const currencyCode = getMediaShareCurrencyCode(amountText) || 'IDR';
  const hasIdrCurrency = currencyCode === 'IDR';
  const lastDot = numeric.lastIndexOf('.');
  const lastComma = numeric.lastIndexOf(',');
  const lastSeparator = Math.max(lastDot, lastComma);
  if (lastSeparator >= 0) {
    const decimalDigits = numeric.length - lastSeparator - 1;
    const hasBothSeparators = numeric.includes('.') && numeric.includes(',');
    const decimalSeparator = hasBothSeparators
      ? lastDot > lastComma ? '.' : ','
      : lastComma >= 0 ? ',' : '.';
    if (decimalDigits > 0 && decimalDigits <= 2 && (!hasIdrCurrency || decimalSeparator === ',')) {
      const decimal = numeric.slice(lastSeparator + 1);
      numeric = `${numeric.slice(0, lastSeparator).replace(/[.,]/g, '')}.${decimal}`;
    } else {
      numeric = numeric.replace(/[.,]/g, '');
    }
  }

  const amount = Number(numeric);
  if (!Number.isFinite(amount)) return null;
  const exchangeRate = idrPerCurrencyUnit[currencyCode];
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error(`Kurs ${currencyCode} tidak tersedia untuk konversi ke IDR.`);
  }
  const amountInIdr = amount * exchangeRate;
  if (!Number.isFinite(amountInIdr) || amountInIdr < minimumAmountIdr) return null;
  const seconds = Math.min(maximumSeconds, Math.floor(amountInIdr / pricePerSecondIdr));
  return seconds > 0 ? seconds * 1000 : null;
}

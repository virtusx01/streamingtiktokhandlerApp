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

function parseMediaShareAmount(amountText: string): { amount: number; currencyCode: string } | null {
  const match = AMOUNT_PATTERN.exec(amountText);
  if (!match) return null;

  let numeric = match[2].replace(/\s/g, '');
  const lastDot = numeric.lastIndexOf('.');
  const lastComma = numeric.lastIndexOf(',');
  const lastSeparator = Math.max(lastDot, lastComma);
  if (lastSeparator >= 0) {
    const decimalDigits = numeric.length - lastSeparator - 1;
    if (decimalDigits > 0 && decimalDigits <= 2) {
      const decimal = numeric.slice(lastSeparator + 1);
      numeric = `${numeric.slice(0, lastSeparator).replace(/[.,]/g, '')}.${decimal}`;
    } else {
      numeric = numeric.replace(/[.,]/g, '');
    }
  }

  const amount = Number(numeric);
  if (!Number.isFinite(amount)) return null;
  return { amount, currencyCode: getMediaShareCurrencyCode(amountText) || 'IDR' };
}

export function normalizeMediaShareAmountForMatch(amountText: string): string {
  const parsed = parseMediaShareAmount(amountText);
  return !parsed || parsed.amount === 0 ? '' : String(parsed.amount);
}

export function mediaShareAmountsMatch(firstAmount: string, secondAmount: string): boolean {
  const first = normalizeMediaShareAmountForMatch(firstAmount);
  const second = normalizeMediaShareAmountForMatch(secondAmount);
  return !first || !second || first === second;
}

export function getMediaShareDurationMs(
  amountText: string,
  pricePerSecondIdr: number,
  maximumSeconds: number,
  minimumAmountIdr: number,
  idrPerCurrencyUnit: Record<string, number>,
): number | null {
  const parsed = parseMediaShareAmount(amountText);
  if (!parsed) return null;
  const { amount, currencyCode } = parsed;
  const exchangeRate = idrPerCurrencyUnit[currencyCode];
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error(`Kurs ${currencyCode} tidak tersedia untuk konversi ke IDR.`);
  }
  const amountInIdr = amount * exchangeRate;
  if (!Number.isFinite(amountInIdr) || amountInIdr < minimumAmountIdr) return null;
  const seconds = Math.min(maximumSeconds, Math.floor(amountInIdr / pricePerSecondIdr));
  return seconds > 0 ? seconds * 1000 : null;
}

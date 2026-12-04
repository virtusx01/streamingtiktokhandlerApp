export function getMediaShareDurationMs(
  amountText: string,
  pricePerSecond: number,
  maximumSeconds: number,
  minimumAmount: number,
): number | null {
  const match = /^\s*((?:[A-Z]{3}|RP\.?)\s*)?([0-9][0-9.,\s]*)/i.exec(amountText);
  if (!match) return null;

  const currency = (match[1] || '').trim().replace(/\.$/, '').toUpperCase();
  let numeric = match[2].replace(/\s/g, '');
  const hasIdrCurrency = currency === 'IDR';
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
  if (!Number.isFinite(amount) || amount < minimumAmount) return null;
  const seconds = Math.min(maximumSeconds, Math.floor(amount / pricePerSecond));
  return seconds > 0 ? seconds * 1000 : null;
}

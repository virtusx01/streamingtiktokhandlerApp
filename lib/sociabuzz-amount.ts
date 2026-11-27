function formatRupiahAmount(amount: string): string | null {
  const numericText = amount.replace(/\s/g, '');
  if (!/^[+-]?[\d.,]+$/.test(numericText)) return null;

  const lastDot = numericText.lastIndexOf('.');
  const lastComma = numericText.lastIndexOf(',');
  const lastSeparator = Math.max(lastDot, lastComma);
  const decimalDigits = lastSeparator < 0 ? 0 : numericText.length - lastSeparator - 1;
  const hasBothSeparators = lastDot >= 0 && lastComma >= 0;
  const decimalSeparator = decimalDigits > 0 && decimalDigits <= 2
    ? hasBothSeparators
      ? lastDot > lastComma ? '.' : ','
      : lastComma >= 0 ? ',' : '.'
    : '';
  const integerText = (decimalSeparator
    ? numericText.slice(0, lastSeparator)
    : numericText).replace(/[.,]/g, '');
  const decimalText = decimalSeparator ? numericText.slice(lastSeparator + 1) : '';
  const sign = integerText.startsWith('-') ? '-' : '';
  const digits = integerText.replace(/^[+-]/, '').replace(/^0+(?=\d)/, '');
  if (!digits) return null;

  const groupedDigits = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${groupedDigits}${decimalText ? `,${decimalText}` : ''}`;
}

export function formatSociabuzzAmount(
  amount: unknown,
  currency: unknown,
  quantity: unknown,
  item: unknown,
  fallbackAmount: unknown,
): string {
  const amountText = typeof amount === 'string' || typeof amount === 'number' ? String(amount).trim() : '';
  const currencyText = typeof currency === 'string' ? currency.trim().toUpperCase() : '';

  if (typeof item === 'string' && item.trim() && typeof quantity !== 'undefined') {
    return `${String(quantity).trim()} ${item.trim()}`.slice(0, 80);
  }
  const rupiahAmount = amountText.replace(/^(?:IDR|RP\.?)\s*/i, '');
  const isRupiahCurrency = currencyText.replace(/\.$/, '') === 'IDR' ||
    currencyText.replace(/\.$/, '') === 'RP';
  if (amountText && (isRupiahCurrency || /^(?:IDR|RP\.?)/i.test(amountText))) {
    const formattedAmount = formatRupiahAmount(rupiahAmount);
    if (formattedAmount) return `Rp. ${formattedAmount}`.slice(0, 80);
  }
  if (currencyText && amountText) {
    const normalizedAmount = amountText.toUpperCase().startsWith(currencyText)
      ? amountText.slice(currencyText.length).trimStart()
      : amountText;
    return `${currencyText}${normalizedAmount}`.slice(0, 80);
  }
  if (amountText) return amountText.slice(0, 80);
  if (typeof fallbackAmount === 'string' || typeof fallbackAmount === 'number') {
    const fallbackText = String(fallbackAmount).trim();
    if (fallbackText) return fallbackText.slice(0, 80);
  }
  return '0';
}

function formatAmountWithSeparators(amount: string): string | null {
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
  const fallbackText = typeof fallbackAmount === 'string' || typeof fallbackAmount === 'number'
    ? String(fallbackAmount).trim()
    : '';

  if (typeof item === 'string' && item.trim() && typeof quantity !== 'undefined') {
    return `${String(quantity).trim()} ${item.trim()}`.slice(0, 80);
  }
  const value = amountText || fallbackText;
  if (!value) return '0';

  const explicitCurrency = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  const currencyPrefix = /^(?:[A-Z]{3}|RP\.?)\s*/i.exec(value);
  const rawCurrency = (explicitCurrency || currencyPrefix?.[0].trim() || '').toUpperCase();
  const normalizedCurrency = rawCurrency.replace(/\.$/, '') === 'RP' ? 'IDR' : rawCurrency;
  if (!normalizedCurrency) return value.slice(0, 80);

  const prefixedCurrency = currencyPrefix?.[0].trim().replace(/\.$/, '').toUpperCase();
  const currencyPrefixMatches = currencyPrefix &&
    (explicitCurrency === '' ||
      prefixedCurrency === explicitCurrency.replace(/\.$/, '') ||
      (normalizedCurrency === 'IDR' && prefixedCurrency === 'RP'));
  const numericAmount = currencyPrefixMatches ? value.slice(currencyPrefix[0].length).trimStart() : value;
  const formattedAmount = formatAmountWithSeparators(numericAmount);
  const displayedAmount = formattedAmount || numericAmount;
  return `${normalizedCurrency} ${displayedAmount}`.slice(0, 80);
}

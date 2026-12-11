import { NextResponse } from 'next/server';

const EXCHANGE_RATE_URL = 'https://open.er-api.com/v6/latest/IDR';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const response = await fetch(EXCHANGE_RATE_URL, {
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      throw new Error(`Exchange-rate provider returned HTTP ${response.status}.`);
    }

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Exchange-rate provider returned an invalid response.');
    }
    const data = payload as Record<string, unknown>;
    if (data.result !== 'success' || data.base_code !== 'IDR' ||
        !data.rates || typeof data.rates !== 'object' || Array.isArray(data.rates)) {
      throw new Error('Exchange-rate provider returned incomplete IDR rates.');
    }

    const sourceRates = data.rates as Record<string, unknown>;
    const idrPerCurrencyUnit: Record<string, number> = { IDR: 1 };
    for (const [currency, unitsPerIdr] of Object.entries(sourceRates)) {
      if (!/^[A-Z]{3}$/.test(currency) ||
          typeof unitsPerIdr !== 'number' ||
          !Number.isFinite(unitsPerIdr) ||
          unitsPerIdr <= 0) continue;
      idrPerCurrencyUnit[currency] = currency === 'IDR' ? 1 : 1 / unitsPerIdr;
    }

    return NextResponse.json(
      { baseCurrency: 'IDR', rates: idrPerCurrencyUnit },
      { headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' } },
    );
  } catch (error) {
    console.error('[SociaBuzz] Could not load IDR exchange rates:', error);
    return NextResponse.json(
      { error: 'Kurs mata uang gagal dimuat; MediaShare tidak dapat dikonversi.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

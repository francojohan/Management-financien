import type { MarketQuote } from '../types/finance';

export interface MarketQuotesResponse {
  quotes: Record<string, MarketQuote>;
  errors: Record<string, string>;
  fetchedAt: string;
}

const TICKER_REGEX = /^[A-Za-z0-9.^=-]{1,20}$/;

export function normalizeTicker(raw: string): string {
  return raw.trim().toUpperCase().slice(0, 20);
}

export function isValidTicker(raw: string): boolean {
  const norm = normalizeTicker(raw);
  return norm.length > 0 && TICKER_REGEX.test(norm);
}

export async function fetchLiveMarketQuotes(symbols: string[]): Promise<MarketQuotesResponse> {
  const cleaned = Array.from(
    new Set(symbols.map(normalizeTicker).filter((s) => s.length > 0 && TICKER_REGEX.test(s))),
  );

  if (cleaned.length === 0) {
    return { quotes: {}, errors: {}, fetchedAt: new Date().toISOString() };
  }

  const params = new URLSearchParams({ symbols: cleaned.join(',') });
  const resp = await fetch(`/api/market/quotes?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });

  if (!resp.ok) {
    let msg = 'Kon live beurskoersen niet ophalen.';
    try {
      const body = (await resp.json()) as { error?: string };
      if (body?.error) msg = body.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }

  const data = (await resp.json()) as Partial<MarketQuotesResponse>;
  return {
    quotes: data.quotes ?? {},
    errors: data.errors ?? {},
    fetchedAt: data.fetchedAt ?? new Date().toISOString(),
  };
}

export function formatQuotePrice(price: number, currency: string): string {
  const safeVal = Number.isFinite(price) ? price : 0;
  try {
    return new Intl.NumberFormat('nl-BE', {
      style: 'currency',
      currency: currency || 'EUR',
      minimumFractionDigits: 2,
      maximumFractionDigits: safeVal < 1 ? 4 : 2,
    }).format(safeVal);
  } catch {
    return `${safeVal.toFixed(2)} ${currency || 'EUR'}`;
  }
}

export function formatTimeNL(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
}

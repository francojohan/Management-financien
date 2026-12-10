import type { MarketHistoryMetrics, MarketQuote, MarketSearchResult } from '../types/finance';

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

export async function searchMarketInstruments(query: string): Promise<MarketSearchResult[]> {
  const cleaned = query.trim();
  if (cleaned.length < 2) return [];
  const params = new URLSearchParams({ q: cleaned });
  const resp = await fetch(`/api/market/search?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as { results?: MarketSearchResult[] };
  return Array.isArray(data.results) ? data.results : [];
}

export async function fetchMarketHistoryMetrics(symbol: string): Promise<MarketHistoryMetrics> {
  const norm = normalizeTicker(symbol);
  if (!TICKER_REGEX.test(norm)) {
    throw new Error('Ongeldige ticker.');
  }
  const params = new URLSearchParams({ symbol: norm });
  const resp = await fetch(`/api/market/history?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    let msg = 'Kon historische beursdata niet ophalen.';
    try {
      const body = (await resp.json()) as { error?: string };
      if (body?.error) msg = body.error;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }
  const data = (await resp.json()) as { history?: MarketHistoryMetrics } & Partial<MarketHistoryMetrics>;
  const metrics = data.history ?? (data as MarketHistoryMetrics);
  if (!metrics || !metrics.symbol) {
    throw new Error('Geen historische beursdata ontvangen.');
  }
  return metrics;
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


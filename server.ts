import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  checkLoginRateLimit,
  clearFailedLogin,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  recordFailedLogin,
  validatePassword,
  validateUsername,
  verifyPassword,
} from './server/auth.ts';
import {
  checkpointAllDatabases,
  countActiveSessions,
  createAccount,
  createSession,
  deleteAccountRecord,
  deleteSession,
  findAccountById,
  findAccountBySessionTokenHash,
  findAccountByUsername,
  getAuditLogs,
  getAuthStatus,
  getDatabaseHealth,
  getSessionTtlMs,
  initializeAllDatabases,
  isRegistrationAllowed,
  listAllAccounts,
  recordAccountLogin,
  recordAuditLog,
  revokeSessions,
  runFullIntegrityCheck,
  setAccountAdmin,
  setAccountDisabled,
  setAppSetting,
  updateAccountPassword,
  withAccountDb,
  type PublicAccount,
} from './server/db.ts';
import {
  backupSingleAccountDb,
  createEnvironmentBackup,
  deleteBackupDirectory,
  getAppVersion,
  getBackupPaths,
  getDirectorySizeBytes,
  listBackups,
  restoreEnvironmentBackup,
  verifyBackupDirectory,
} from './server/backup.ts';
import {
  generateSectionInsight,
  getPublicAiStatus,
  runAiChat,
  sanitizeClientWorkspace,
  type AiAction,
  type WorkspaceLike,
} from './server/ai.ts';

interface AuthenticatedRequest extends Request {
  account?: PublicAccount;
  sessionTokenHash?: string;
}

const VALID_PROPERTY_TYPES = new Set(['hoofdwoning', 'verhuurd', 'tweede_verblijf', 'overig']);
const VALID_INCOME_CATEGORIES = new Set([
  'loon',
  'pensioen',
  'onderhoudsgeld',
  'uitkering_kinderbijslag',
  'dividend_rente',
  'diverse',
  'huur',
  'seizoensverhuur',
  'energie',
  'parking_garage',
  'subsidie_premie',
  'overig',
]);
const VALID_FREQUENCIES = new Set(['maandelijks', 'driemaandelijks', 'jaarlijks', 'eenmalig']);
const VALID_EXPENSE_FREQUENCIES = new Set(['maandelijks', 'driemaandelijks', 'jaarlijks', 'variabel']);
const VALID_SAVINGS_TYPES = new Set([
  'spaarboekje',
  'termijnrekening',
  'pensioensparen',
  'belegging',
  'overig',
]);
const VALID_ASSET_CLASSES = new Set([
  'etf',
  'etc',
  'aandeel',
  'obligatie',
  'fonds',
  'cash',
  'crypto',
  '',
]);
const VALID_SAVINGS_RETURN_TYPES = new Set([
  'kwartaalrendement',
  'jaarafrekening',
  'storting',
  'opname',
]);
const VALID_EXPENSE_CATEGORIES = new Set([
  'gas',
  'elektriciteit',
  'water',
  'internet_telecom',
  'verzekering',
  'rijbelasting',
  'onderhoud',
  'herstelling',
  'belasting_ki',
  'overig',
]);
const VALID_FUEL_TYPES = new Set(['benzine', 'diesel', 'hybride', 'elektrisch', 'lpg_cng']);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TICKER_REGEX = /^[A-Za-z0-9.^=-]{1,20}$/;
const CURRENCY_REGEX = /^[A-Za-z]{3,4}$/;

interface MarketQuotePayload {
  symbol: string;
  shortName: string;
  currency: string;
  exchange: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  priceEur: number;
  fxRateToEur: number;
  marketTime: string;
}

const QUOTE_CACHE_TTL_MS = 30_000;
const FX_CACHE_TTL_MS = 5 * 60_000;
const HISTORY_CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 500;
const quoteCache = new Map<string, { expiresAt: number; quote: MarketQuotePayload }>();
const fxCache = new Map<string, { expiresAt: number; rate: number }>();

function setBoundedCache<V extends { expiresAt: number }>(
  cache: Map<string, V>,
  key: string,
  value: V,
): void {
  if (cache.size >= MAX_CACHE_ENTRIES && !cache.has(key)) {
    const now = Date.now();
    for (const [k, v] of cache) {
      if (v.expiresAt <= now) cache.delete(k);
    }
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function cleanTicker(val: unknown): string {
  if (typeof val !== 'string') return '';
  const cleaned = val.trim().toUpperCase().slice(0, 20);
  return TICKER_REGEX.test(cleaned) ? cleaned : '';
}

function cleanIsin(val: unknown): string {
  if (typeof val !== 'string') return '';
  const cleaned = val.trim().toUpperCase().slice(0, 16);
  return /^[A-Z]{2}[A-Z0-9]{10}$/.test(cleaned) ? cleaned : '';
}

function cleanNum(val: unknown, fallback = 0, min = -100000000, max = 100000000): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

function cleanShares(val: unknown): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(100000000, Math.round(n * 1_000_000) / 1_000_000);
}

function cleanPrice(val: unknown): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(100000000, Math.round(n * 10_000) / 10_000);
}

function cleanDate(val: unknown): string {
  if (typeof val === 'string' && DATE_REGEX.test(val.trim())) return val.trim();
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function cleanEnum(val: unknown, allowed: Set<string>, fallback: string): string {
  return typeof val === 'string' && allowed.has(val) ? val : fallback;
}

function cleanId(val: unknown): string {
  if (typeof val !== 'string') return '';
  const s = val.trim();
  if (!s || s.length > 80 || !/^[a-zA-Z0-9_-]+$/.test(s)) return '';
  return s;
}

interface YahooChartMeta {
  symbol?: string;
  shortName?: string;
  longName?: string;
  currency?: string;
  exchangeName?: string;
  regularMarketPrice?: number;
  chartPreviousClose?: number;
  previousClose?: number;
  regularMarketTime?: number;
}

async function fetchYahooChartMeta(symbol: string): Promise<YahooChartMeta | null> {
  if (!TICKER_REGEX.test(symbol)) return null;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; VermogenBeheer/1.0)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) return null;
  const json = (await resp.json()) as {
    chart?: { result?: Array<{ meta?: YahooChartMeta }> };
  };
  const meta = json?.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number' || !Number.isFinite(meta.regularMarketPrice)) {
    return null;
  }
  return meta;
}

async function getFxRateToEur(currency: string): Promise<number> {
  const upper = currency.toUpperCase();
  if (upper === 'EUR') return 1;
  if (!CURRENCY_REGEX.test(upper)) return 1;

  const now = Date.now();
  const cached = fxCache.get(upper);
  if (cached && cached.expiresAt > now) {
    return cached.rate;
  }

  try {
    const meta = await fetchYahooChartMeta(`${upper}EUR=X`);
    const rate = meta?.regularMarketPrice;
    if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
      fxCache.set(upper, { expiresAt: now + FX_CACHE_TTL_MS, rate });
      return rate;
    }
  } catch {
    // Fallback below
  }
  return cached?.rate ?? 1;
}

async function fetchMarketQuote(rawSymbol: string): Promise<MarketQuotePayload | null> {
  const symbol = cleanTicker(rawSymbol);
  if (!symbol) return null;

  const now = Date.now();
  const cached = quoteCache.get(symbol);
  if (cached && cached.expiresAt > now) {
    return cached.quote;
  }

  const meta = await fetchYahooChartMeta(symbol);
  if (!meta || typeof meta.regularMarketPrice !== 'number') {
    return null;
  }

  let rawCurrency = typeof meta.currency === 'string' && meta.currency ? meta.currency : 'EUR';
  let price = meta.regularMarketPrice;
  let previousClose =
    typeof meta.previousClose === 'number' && Number.isFinite(meta.previousClose)
      ? meta.previousClose
      : typeof meta.chartPreviousClose === 'number' && Number.isFinite(meta.chartPreviousClose)
        ? meta.chartPreviousClose
        : price;

  // Handle UK pence quotes (GBp / GBX) cleanly by converting to GBP
  if (rawCurrency === 'GBp' || rawCurrency === 'GBX') {
    price = price / 100;
    previousClose = previousClose / 100;
    rawCurrency = 'GBP';
  }

  const currency = rawCurrency.toUpperCase().slice(0, 10);
  const fxRateToEur = await getFxRateToEur(currency);
  const change = price - previousClose;
  const changePercent = previousClose > 0 ? (change / previousClose) * 100 : 0;
  const priceEur = price * fxRateToEur;
  const marketTime =
    typeof meta.regularMarketTime === 'number' && Number.isFinite(meta.regularMarketTime)
      ? new Date(meta.regularMarketTime * 1000).toISOString()
      : new Date().toISOString();

  const quote: MarketQuotePayload = {
    symbol: typeof meta.symbol === 'string' && meta.symbol ? meta.symbol.toUpperCase() : symbol,
    shortName: cleanStr(meta.shortName || meta.longName || symbol, 120),
    currency,
    exchange: cleanStr(meta.exchangeName || '', 40),
    price: Math.round(price * 10_000) / 10_000,
    previousClose: Math.round(previousClose * 10_000) / 10_000,
    change: Math.round(change * 10_000) / 10_000,
    changePercent: Math.round(changePercent * 100) / 100,
    priceEur: Math.round(priceEur * 10_000) / 10_000,
    fxRateToEur: Math.round(fxRateToEur * 100_000) / 100_000,
    marketTime,
  };

  setBoundedCache(quoteCache, symbol, { expiresAt: now + QUOTE_CACHE_TTL_MS, quote });
  return quote;
}

interface MarketSearchItem {
  symbol: string;
  shortName: string;
  exchange: string;
  quoteType: string;
}

interface MarketHistoryPayload {
  symbol: string;
  shortName: string;
  currency: string;
  exchange: string;
  currentPrice: number;
  currentPriceEur: number;
  fxRateToEur: number;
  return1YPct: number | null;
  cagr3YPct: number | null;
  cagr5YPct: number | null;
  cagr10YPct: number | null;
  cagrMaxPct: number | null;
  yearsAvailable: number;
  volatilityPct: number | null;
  maxDrawdownPct: number | null;
  points: Array<{ date: string; close: number; closeEur: number }>;
}

const historyCache = new Map<string, { expiresAt: number; data: MarketHistoryPayload }>();
const searchCache = new Map<string, { expiresAt: number; results: MarketSearchItem[] }>();

async function searchYahooMarket(rawQuery: string): Promise<MarketSearchItem[]> {
  const q = rawQuery.trim().slice(0, 60);
  if (!q || !/^[A-Za-z0-9 .&/^=-]+$/.test(q)) return [];

  const cacheKey = q.toUpperCase();
  const now = Date.now();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.results;

  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; VermogenBeheer/1.0)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) return [];

  const json = (await resp.json()) as {
    quotes?: Array<{
      symbol?: string;
      shortname?: string;
      longname?: string;
      exchDisp?: string;
      exchange?: string;
      quoteType?: string;
    }>;
  };

  const isIsin = /^[A-Z]{2}[A-Z0-9]{10}$/i.test(q);
  const euroSuffixRank = (sym: string): number => {
    if (sym.endsWith('.AS')) return 0; // Euronext Amsterdam
    if (sym.endsWith('.DE')) return 1; // Xetra
    if (sym.endsWith('.BR')) return 2; // Euronext Brussels
    if (sym.endsWith('.PA')) return 3; // Euronext Paris
    if (sym.endsWith('.MI')) return 4; // Milan
    if (!sym.includes('.')) return 5; // US primary
    return 6;
  };

  const items: MarketSearchItem[] = [];
  for (const item of json?.quotes ?? []) {
    const sym = cleanTicker(item.symbol);
    if (!sym) continue;
    items.push({
      symbol: sym,
      shortName: cleanStr(item.shortname || item.longname || sym, 120),
      exchange: cleanStr(item.exchDisp || item.exchange || '', 40),
      quoteType: cleanStr(item.quoteType || 'EQUITY', 20),
    });
  }

  if (isIsin) {
    items.sort((a, b) => euroSuffixRank(a.symbol) - euroSuffixRank(b.symbol));
  }

  setBoundedCache(searchCache, cacheKey, { expiresAt: now + HISTORY_CACHE_TTL_MS, results: items });
  return items;
}

async function fetchMarketHistory(rawSymbol: string): Promise<MarketHistoryPayload | null> {
  const symbol = cleanTicker(rawSymbol);
  if (!symbol) return null;

  const now = Date.now();
  const cached = historyCache.get(symbol);
  if (cached && cached.expiresAt > now) return cached.data;

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1mo&range=10y`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; VermogenBeheer/1.0)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) return null;

  const json = (await resp.json()) as {
    chart?: {
      result?: Array<{
        meta?: YahooChartMeta;
        timestamp?: number[];
        indicators?: {
          adjclose?: Array<{ adjclose?: Array<number | null> }>;
          quote?: Array<{ close?: Array<number | null> }>;
        };
      }>;
    };
  };

  const res0 = json?.chart?.result?.[0];
  const meta = res0?.meta;
  if (!res0 || !meta) return null;

  let rawCurrency = typeof meta.currency === 'string' && meta.currency ? meta.currency : 'EUR';
  const penceDiv = rawCurrency === 'GBp' || rawCurrency === 'GBX' ? 100 : 1;
  if (penceDiv === 100) rawCurrency = 'GBP';
  const currency = rawCurrency.toUpperCase().slice(0, 10);
  const fxRateToEur = await getFxRateToEur(currency);

  const timestamps = res0.timestamp ?? [];
  const adjSeries = res0.indicators?.adjclose?.[0]?.adjclose;
  const rawSeries = res0.indicators?.quote?.[0]?.close;
  const closes = adjSeries && adjSeries.length === timestamps.length ? adjSeries : rawSeries ?? [];

  const points: Array<{ date: string; close: number; closeEur: number }> = [];
  const seenMonths = new Set<string>();
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const rawVal = closes[i];
    if (typeof ts !== 'number' || typeof rawVal !== 'number' || !Number.isFinite(rawVal) || rawVal <= 0) {
      continue;
    }
    const d = new Date(ts * 1000);
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const close = rawVal / penceDiv;
    const closeEur = close * fxRateToEur;
    if (seenMonths.has(ym)) {
      points[points.length - 1] = {
        date: ym,
        close: Math.round(close * 1000) / 1000,
        closeEur: Math.round(closeEur * 1000) / 1000,
      };
    } else {
      seenMonths.add(ym);
      points.push({
        date: ym,
        close: Math.round(close * 1000) / 1000,
        closeEur: Math.round(closeEur * 1000) / 1000,
      });
    }
  }

  const currentPrice =
    typeof meta.regularMarketPrice === 'number' &&
    Number.isFinite(meta.regularMarketPrice) &&
    meta.regularMarketPrice > 0
      ? meta.regularMarketPrice / penceDiv
      : points.length > 0
        ? points[points.length - 1].close
        : 0;

  if (currentPrice <= 0) return null;
  const currentPriceEur = currentPrice * fxRateToEur;

  const calcCagr = (monthsBack: number): number | null => {
    if (points.length <= monthsBack) return null;
    const startVal = points[points.length - 1 - monthsBack]?.close;
    const endVal = points[points.length - 1]?.close;
    if (!startVal || !endVal || startVal <= 0) return null;
    const yrs = monthsBack / 12;
    const cagr = (Math.pow(endVal / startVal, 1 / yrs) - 1) * 100;
    return Math.round(cagr * 100) / 100;
  };

  const monthsAvail = Math.max(0, points.length - 1);
  const yearsAvailable = Math.round((monthsAvail / 12) * 10) / 10;
  const cagrMaxPct =
    monthsAvail >= 6 && points[0].close > 0
      ? Math.round(
          (Math.pow(points[points.length - 1].close / points[0].close, 12 / monthsAvail) - 1) *
            10000,
        ) / 100
      : null;

  const monthlyReturns: number[] = [];
  let peak = 0;
  let maxDd = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i].close;
    if (p > peak) peak = p;
    if (peak > 0) {
      const dd = ((peak - p) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
    if (i > 0 && points[i - 1].close > 0) {
      monthlyReturns.push(p / points[i - 1].close - 1);
    }
  }

  let volatilityPct: number | null = null;
  if (monthlyReturns.length >= 6) {
    const mean = monthlyReturns.reduce((a, b) => a + b, 0) / monthlyReturns.length;
    const variance =
      monthlyReturns.reduce((sum, r) => sum + (r - mean) * (r - mean), 0) /
      (monthlyReturns.length - 1);
    volatilityPct = Math.round(Math.sqrt(variance * 12) * 10000) / 100;
  }

  const payload: MarketHistoryPayload = {
    symbol: typeof meta.symbol === 'string' && meta.symbol ? meta.symbol.toUpperCase() : symbol,
    shortName: cleanStr(meta.shortName || meta.longName || symbol, 120),
    currency,
    exchange: cleanStr(meta.exchangeName || '', 40),
    currentPrice: Math.round(currentPrice * 10_000) / 10_000,
    currentPriceEur: Math.round(currentPriceEur * 10_000) / 10_000,
    fxRateToEur: Math.round(fxRateToEur * 100_000) / 100_000,
    return1YPct: calcCagr(12),
    cagr3YPct: calcCagr(36),
    cagr5YPct: calcCagr(60),
    cagr10YPct: calcCagr(118) ?? (yearsAvailable >= 9.5 ? cagrMaxPct : null),
    cagrMaxPct,
    yearsAvailable,
    volatilityPct,
    maxDrawdownPct: points.length >= 2 ? Math.round(maxDd * 10) / 10 : null,
    points,
  };

  setBoundedCache(historyCache, symbol, { expiresAt: now + HISTORY_CACHE_TTL_MS, data: payload });
  return payload;
}

const SESSION_COOKIE_NAME = 'vb_session';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function shouldUseSecureCookie(req: Request): boolean {
  const mode = process.env.COOKIE_SECURE?.trim().toLowerCase() || 'auto';
  if (mode === 'true') return true;
  if (mode === 'false') return false;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSeconds = Math.floor(getSessionTtlMs() / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (shouldUseSecureCookie(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  if (shouldUseSecureCookie(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractSessionToken(req: Request): { rawToken: string; fromCookie: boolean } | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const rawToken = header.slice('Bearer '.length).trim();
    return rawToken ? { rawToken, fromCookie: false } : null;
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
  if (cookieToken) {
    return { rawToken: cookieToken, fromCookie: true };
  }
  return null;
}

function isSameOriginMutationAllowed(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin || !host) return true;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const extracted = extractSessionToken(req);
  if (!extracted) {
    res.status(401).json({ error: 'Niet aangemeld.' });
    return;
  }
  if (extracted.fromCookie && !isSameOriginMutationAllowed(req)) {
    res.status(403).json({ error: 'Ongeldige herkomst (CSRF-bescherming).' });
    return;
  }
  if (extracted.rawToken.length < 32) {
    if (extracted.fromCookie) clearSessionCookie(req, res);
    res.status(401).json({ error: 'Ongeldige sessie.' });
    return;
  }
  const tokenHash = hashSessionToken(extracted.rawToken);
  const account = findAccountBySessionTokenHash(tokenHash);
  if (!account) {
    if (extracted.fromCookie) clearSessionCookie(req, res);
    res.status(401).json({ error: 'Sessie verlopen. Meld u opnieuw aan.' });
    return;
  }
  req.account = account;
  req.sessionTokenHash = tokenHash;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.account?.isAdmin) {
      res.status(403).json({ error: 'Beheerdersrechten vereist.' });
      return;
    }
    next();
  });
}

function readFullWorkspace(accountId: string) {
  return withAccountDb(accountId, (db) => {
    const profRow = db
      .prepare('SELECT id, initialized_defaults, initialized_persons, currency FROM profile WHERE id = ?')
      .get('main') as
      | { id: string; initialized_defaults: number; initialized_persons: number; currency: string }
      | undefined;

    const profile = profRow
      ? {
          id: accountId,
          ownerId: accountId,
          initializedDefaults: Boolean(profRow.initialized_defaults),
          initializedPersons: Boolean(profRow.initialized_persons),
          currency: 'EUR' as const,
        }
      : {
          id: accountId,
          ownerId: accountId,
          initializedDefaults: false,
          initializedPersons: false,
          currency: 'EUR' as const,
        };

    const persons = (
      db.prepare('SELECT id, name, role, notes FROM persons ORDER BY name ASC').all() as {
        id: string;
        name: string;
        role: string;
        notes: string;
      }[]
    ).map((r) => ({ id: r.id, ownerId: accountId, name: r.name, role: r.role, notes: r.notes }));

    const properties = (
      db
        .prepare(
          'SELECT id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, notes FROM properties ORDER BY name ASC',
        )
        .all() as {
        id: string;
        name: string;
        property_type: string;
        address: string;
        estimated_value: number;
        financial_regime: string;
        monthly_mortgage: number;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      name: r.name,
      propertyType: r.property_type,
      address: r.address,
      estimatedValue: Number(r.estimated_value),
      financialRegime: r.financial_regime,
      monthlyMortgage: Number(r.monthly_mortgage),
      notes: r.notes,
    }));

    const incomeSources = (
      db
        .prepare(
          'SELECT id, property_id, person_id, name, category, default_amount, frequency, active, notes FROM income_sources ORDER BY name ASC',
        )
        .all() as {
        id: string;
        property_id: string;
        person_id: string;
        name: string;
        category: string;
        default_amount: number;
        frequency: string;
        active: number;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      propertyId: r.property_id,
      personId: r.person_id,
      name: r.name,
      category: r.category,
      defaultAmount: Number(r.default_amount),
      frequency: r.frequency,
      active: Boolean(r.active),
      notes: r.notes,
    }));

    const incomeEntries = (
      db
        .prepare(
          'SELECT id, property_id, person_id, category, source_id, source_name, amount, date, notes FROM income_entries ORDER BY date DESC',
        )
        .all() as {
        id: string;
        property_id: string;
        person_id: string;
        category: string;
        source_id: string;
        source_name: string;
        amount: number;
        date: string;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      propertyId: r.property_id,
      personId: r.person_id,
      category: r.category,
      sourceId: r.source_id,
      sourceName: r.source_name,
      amount: Number(r.amount),
      date: r.date,
      notes: r.notes,
    }));

    const savingsProducts = (
      db
        .prepare(
          `SELECT id, name, institution, product_type, initial_balance, current_balance, start_date, notes,
                  ticker, shares, last_price, price_currency, last_price_updated_at,
                  isin, cost_basis, expected_return_pct, volatility_pct, dividend_yield_pct, ter_pct, asset_class
           FROM savings_products ORDER BY name ASC`,
        )
        .all() as {
        id: string;
        name: string;
        institution: string;
        product_type: string;
        initial_balance: number;
        current_balance: number;
        start_date: string;
        notes: string;
        ticker: string;
        shares: number;
        last_price: number;
        price_currency: string;
        last_price_updated_at: string;
        isin: string;
        cost_basis: number;
        expected_return_pct: number;
        volatility_pct: number;
        dividend_yield_pct: number;
        ter_pct: number;
        asset_class: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      name: r.name,
      institution: r.institution,
      productType: r.product_type,
      initialBalance: Number(r.initial_balance),
      currentBalance: Number(r.current_balance),
      startDate: r.start_date,
      notes: r.notes,
      ...(r.ticker ? { ticker: r.ticker } : {}),
      ...(Number(r.shares) > 0 ? { shares: Number(r.shares) } : {}),
      ...(Number(r.last_price) > 0 ? { lastPrice: Number(r.last_price) } : {}),
      ...(r.price_currency ? { priceCurrency: r.price_currency } : {}),
      ...(r.last_price_updated_at ? { lastPriceUpdatedAt: r.last_price_updated_at } : {}),
      ...(r.isin ? { isin: r.isin } : {}),
      ...(Number(r.cost_basis) > 0 ? { costBasis: Number(r.cost_basis) } : {}),
      ...(Number(r.expected_return_pct) !== 0 ? { expectedReturnPct: Number(r.expected_return_pct) } : {}),
      ...(Number(r.volatility_pct) > 0 ? { volatilityPct: Number(r.volatility_pct) } : {}),
      ...(Number(r.dividend_yield_pct) > 0 ? { dividendYieldPct: Number(r.dividend_yield_pct) } : {}),
      ...(Number(r.ter_pct) > 0 ? { terPct: Number(r.ter_pct) } : {}),
      ...(r.asset_class ? { assetClass: r.asset_class } : {}),
    }));

    const savingsReturns = (
      db
        .prepare(
          'SELECT id, product_id, entry_type, year, quarter, date, amount, balance_after, notes FROM savings_returns ORDER BY date DESC',
        )
        .all() as {
        id: string;
        product_id: string;
        entry_type: string;
        year: number;
        quarter: number;
        date: string;
        amount: number;
        balance_after: number;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      productId: r.product_id,
      entryType: r.entry_type,
      year: Number(r.year),
      quarter: Number(r.quarter),
      date: r.date,
      amount: Number(r.amount),
      balanceAfter: Number(r.balance_after),
      notes: r.notes,
    }));

    const expenseDefinitions = (
      db
        .prepare(
          'SELECT id, name, category, default_amount, frequency, property_id, vehicle_id, active, notes FROM expense_definitions ORDER BY name ASC',
        )
        .all() as {
        id: string;
        name: string;
        category: string;
        default_amount: number;
        frequency: string;
        property_id: string;
        vehicle_id: string;
        active: number;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      name: r.name,
      category: r.category,
      defaultAmount: Number(r.default_amount),
      frequency: r.frequency,
      propertyId: r.property_id,
      vehicleId: r.vehicle_id,
      active: Boolean(r.active),
      notes: r.notes,
    }));

    const expenseEntries = (
      db
        .prepare(
          'SELECT id, definition_id, name, category, amount, date, property_id, vehicle_id, notes FROM expense_entries ORDER BY date DESC',
        )
        .all() as {
        id: string;
        definition_id: string;
        name: string;
        category: string;
        amount: number;
        date: string;
        property_id: string;
        vehicle_id: string;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      definitionId: r.definition_id,
      name: r.name,
      category: r.category,
      amount: Number(r.amount),
      date: r.date,
      propertyId: r.property_id,
      vehicleId: r.vehicle_id,
      notes: r.notes,
    }));

    const vehicles = (
      db
        .prepare(
          'SELECT id, name, license_plate, fuel_type, initial_odometer, purchase_year, notes FROM vehicles ORDER BY name ASC',
        )
        .all() as {
        id: string;
        name: string;
        license_plate: string;
        fuel_type: string;
        initial_odometer: number;
        purchase_year: number;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      name: r.name,
      licensePlate: r.license_plate,
      fuelType: r.fuel_type,
      initialOdometer: Number(r.initial_odometer),
      purchaseYear: Number(r.purchase_year),
      notes: r.notes,
    }));

    const fuelLogs = (
      db
        .prepare(
          'SELECT id, vehicle_id, date, odometer, amount, liters, notes FROM fuel_logs ORDER BY date DESC, odometer DESC',
        )
        .all() as {
        id: string;
        vehicle_id: string;
        date: string;
        odometer: number;
        amount: number;
        liters: number;
        notes: string;
      }[]
    ).map((r) => ({
      id: r.id,
      ownerId: accountId,
      vehicleId: r.vehicle_id,
      date: r.date,
      odometer: Number(r.odometer),
      amount: Number(r.amount),
      liters: Number(r.liters),
      notes: r.notes,
    }));

    return {
      profile,
      persons,
      properties,
      incomeSources,
      incomeEntries,
      savingsProducts,
      savingsReturns,
      expenseDefinitions,
      expenseEntries,
      vehicles,
      fuelLogs,
    };
  });
}

function deleteWorkspaceItem(db: DatabaseSync, col: string, id: string): void {
  switch (col) {
    case 'persons':
      db.prepare("UPDATE income_sources SET person_id = '' WHERE person_id = ?").run(id);
      db.prepare("UPDATE income_entries SET person_id = '' WHERE person_id = ?").run(id);
      db.prepare('DELETE FROM persons WHERE id = ?').run(id);
      break;
    case 'properties':
      db.prepare('DELETE FROM income_sources WHERE property_id = ?').run(id);
      db.prepare('DELETE FROM income_entries WHERE property_id = ?').run(id);
      db.prepare("UPDATE expense_definitions SET property_id = '' WHERE property_id = ?").run(id);
      db.prepare("UPDATE expense_entries SET property_id = '' WHERE property_id = ?").run(id);
      db.prepare('DELETE FROM properties WHERE id = ?').run(id);
      break;
    case 'incomeSources':
      db.prepare('DELETE FROM income_sources WHERE id = ?').run(id);
      break;
    case 'incomeEntries':
      db.prepare('DELETE FROM income_entries WHERE id = ?').run(id);
      break;
    case 'savingsProducts':
      db.prepare('DELETE FROM savings_returns WHERE product_id = ?').run(id);
      db.prepare('DELETE FROM savings_products WHERE id = ?').run(id);
      break;
    case 'savingsReturns':
      db.prepare('DELETE FROM savings_returns WHERE id = ?').run(id);
      break;
    case 'expenseDefinitions':
      db.prepare('DELETE FROM expense_definitions WHERE id = ?').run(id);
      break;
    case 'expenseEntries':
      db.prepare('DELETE FROM expense_entries WHERE id = ?').run(id);
      break;
    case 'vehicles':
      db.prepare('DELETE FROM fuel_logs WHERE vehicle_id = ?').run(id);
      db.prepare("UPDATE expense_definitions SET vehicle_id = '' WHERE vehicle_id = ?").run(id);
      db.prepare("UPDATE expense_entries SET vehicle_id = '' WHERE vehicle_id = ?").run(id);
      db.prepare('DELETE FROM vehicles WHERE id = ?').run(id);
      break;
    case 'fuelLogs':
      db.prepare('DELETE FROM fuel_logs WHERE id = ?').run(id);
      break;
    default:
      throw new Error('Onbekende verzameling.');
  }
}

async function startServer() {
  // Run versioned DB migrations (with automatic pre-migration backups) before accepting traffic
  const migrationSummary = initializeAllDatabases();
  if (migrationSummary.accountsDb.appliedVersions.length > 0) {
    console.log(
      `[DB] accounts.db gemigreerd: v${migrationSummary.accountsDb.previousVersion} -> v${migrationSummary.accountsDb.currentVersion}`,
    );
  }
  const migratedAccounts = migrationSummary.accountDbs.filter((r) => r.appliedVersions.length > 0);
  if (migratedAccounts.length > 0) {
    console.log(`[DB] ${migratedAccounts.length} accountdatabase(s) bijgewerkt naar nieuwste schema.`);
  }

  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY !== 'false') {
    const hops = Number(process.env.TRUST_PROXY);
    app.set('trust proxy', Number.isFinite(hops) && hops >= 0 ? hops : 1);
  }
  app.use(express.json({ limit: '10mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // --- HEALTH / READINESS ENDPOINT ---
  app.get('/api/health', (_req, res) => {
    try {
      const db = getDatabaseHealth();
      const status = db.ok ? 'ok' : 'degraded';
      res.status(db.ok ? 200 : 503).json({
        status,
        version: getAppVersion(),
        uptimeSeconds: Math.round(process.uptime()),
        db,
      });
    } catch (err) {
      console.error('[HEALTH] Database health check failed:', err);
      res.status(503).json({
        status: 'error',
        version: getAppVersion(),
        error: 'Database niet beschikbaar.',
      });
    }
  });

  // --- LIVE MARKET QUOTES ROUTE (PUBLIC QUOTES, STRICT TICKER ALLOWLIST, NO SSRF) ---
  app.get('/api/market/quotes', async (req, res) => {
    try {
      const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols : '';
      const rawList = rawSymbols
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      if (rawList.length === 0) {
        res.status(400).json({ error: 'Geef minstens één geldige beursticker op.' });
        return;
      }

      const uniqueSymbols: string[] = [];
      const errors: Record<string, string> = {};

      for (const item of rawList.slice(0, 25)) {
        const cleaned = cleanTicker(item);
        if (!cleaned) {
          errors[item.slice(0, 20)] = 'Ongeldige ticker-notatie.';
          continue;
        }
        if (!uniqueSymbols.includes(cleaned)) {
          uniqueSymbols.push(cleaned);
        }
      }

      const quotes: Record<string, MarketQuotePayload> = {};
      await Promise.all(
        uniqueSymbols.map(async (sym) => {
          try {
            const quote = await fetchMarketQuote(sym);
            if (quote) {
              quotes[sym] = quote;
            } else {
              errors[sym] = 'Koers niet gevonden op de beurs.';
            }
          } catch {
            errors[sym] = 'Beurskoers tijdelijk niet bereikbaar.';
          }
        }),
      );

      res.json({
        quotes,
        errors,
        fetchedAt: new Date().toISOString(),
      });
    } catch {
      res.status(500).json({ error: 'Kon live beurskoersen niet ophalen.' });
    }
  });

  app.get('/api/market/search', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (!q) {
        res.json({ results: [] });
        return;
      }
      const results = await searchYahooMarket(q);
      res.json({ results });
    } catch {
      res.status(500).json({ error: 'Kon beursinstrumenten niet opzoeken.' });
    }
  });

  app.get('/api/market/history', async (req, res) => {
    try {
      const rawSym = typeof req.query.symbol === 'string' ? req.query.symbol : '';
      const sym = cleanTicker(rawSym);
      if (!sym) {
        res.status(400).json({ error: 'Ongeldige ticker.' });
        return;
      }
      const history = await fetchMarketHistory(sym);
      if (!history) {
        res.status(404).json({ error: `Geen koershistoriek gevonden voor ${sym}.` });
        return;
      }
      res.json({ history });
    } catch {
      res.status(500).json({ error: 'Kon koershistoriek en rendementen niet ophalen.' });
    }
  });

  // --- AUTH ROUTES ---
  app.get('/api/auth/status', (_req, res) => {
    try {
      const auth = getAuthStatus();
      const reg = isRegistrationAllowed();
      res.json({ ...auth, allowRegistration: reg.allowed });
    } catch {
      res.status(500).json({ error: 'Kon serverstatus niet laden.' });
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
      const reg = isRegistrationAllowed();
      if (!reg.allowed) {
        res.status(403).json({ error: 'Nieuwe registraties zijn uitgeschakeld op deze server.' });
        return;
      }

      const rateKey = `register:${req.ip || 'local'}`;
      if (!checkLoginRateLimit(rateKey)) {
        res.status(429).json({ error: 'Te veel registratiepogingen. Probeer later opnieuw.' });
        return;
      }

      const { username: rawUser, displayName: rawDisplay, password: rawPass } = req.body ?? {};
      const userCheck = validateUsername(rawUser);
      if (!userCheck.ok) {
        res.status(400).json({ error: userCheck.error });
        return;
      }
      const passCheck = validatePassword(rawPass);
      if (!passCheck.ok) {
        res.status(400).json({ error: passCheck.error });
        return;
      }

      const displayName = cleanStr(rawDisplay, 80) || userCheck.username;
      const existing = findAccountByUsername(userCheck.username);
      if (existing) {
        recordFailedLogin(rateKey);
        res.status(409).json({ error: 'Deze gebruikersnaam bestaat al. Kies een andere naam.' });
        return;
      }

      const passwordHash = await hashPassword(passCheck.password);
      const account = createAccount(userCheck.username, displayName, passwordHash);
      const lastLoginAt = recordAccountLogin(account.id);
      const { rawToken, tokenHash } = generateSessionToken();
      createSession(account.id, tokenHash);
      setSessionCookie(req, res, rawToken);
      recordAuditLog({
        actorAccountId: account.id,
        actorUsername: account.username,
        action: 'auth.register',
        target: account.username,
        details: account.isAdmin ? 'Eerste account aangemaakt (beheerder)' : 'Account aangemaakt',
      });

      res.status(201).json({
        token: rawToken,
        account: { ...account, lastLoginAt },
      });
    } catch (err) {
      console.error('[AUTH] Register error:', err);
      res.status(500).json({ error: 'Account aanmaken mislukt.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const { username: rawUser, password: rawPass } = req.body ?? {};
      const userCheck = validateUsername(rawUser);
      if (!userCheck.ok || typeof rawPass !== 'string' || !rawPass) {
        res.status(400).json({ error: 'Ongeldige gebruikersnaam of wachtwoord.' });
        return;
      }

      const rateKey = `${req.ip || 'local'}:${userCheck.username}`;
      if (!checkLoginRateLimit(rateKey)) {
        res.status(429).json({ error: 'Te veel mislukte pogingen. Probeer over 15 minuten opnieuw.' });
        return;
      }

      const record = findAccountByUsername(userCheck.username);
      if (!record) {
        recordFailedLogin(rateKey);
        res.status(401).json({ error: 'Ongeldige gebruikersnaam of wachtwoord.' });
        return;
      }

      if (record.disabled) {
        res.status(403).json({ error: 'Dit account is uitgeschakeld. Neem contact op met de beheerder.' });
        return;
      }

      const valid = await verifyPassword(rawPass, record.passwordHash);
      if (!valid) {
        recordFailedLogin(rateKey);
        res.status(401).json({ error: 'Ongeldige gebruikersnaam of wachtwoord.' });
        return;
      }

      clearFailedLogin(rateKey);
      const lastLoginAt = recordAccountLogin(record.id);
      const { rawToken, tokenHash } = generateSessionToken();
      createSession(record.id, tokenHash);
      setSessionCookie(req, res, rawToken);

      res.json({
        token: rawToken,
        account: {
          id: record.id,
          username: record.username,
          displayName: record.displayName,
          isAdmin: record.isAdmin,
          disabled: record.disabled,
          lastLoginAt,
          createdAt: record.createdAt,
        },
      });
    } catch (err) {
      console.error('[AUTH] Login error:', err);
      res.status(500).json({ error: 'Aanmelden mislukt.' });
    }
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res) => {
    const extracted = extractSessionToken(req);
    if (extracted && extracted.rawToken.length >= 32) {
      deleteSession(hashSessionToken(extracted.rawToken));
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ account: req.account });
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { currentPassword, newPassword } = req.body ?? {};
      if (typeof currentPassword !== 'string' || !currentPassword) {
        res.status(400).json({ error: 'Huidig wachtwoord is verplicht.' });
        return;
      }
      const passCheck = validatePassword(newPassword);
      if (!passCheck.ok) {
        res.status(400).json({ error: passCheck.error });
        return;
      }

      const record = findAccountById(req.account!.id);
      if (!record) {
        res.status(404).json({ error: 'Account niet gevonden.' });
        return;
      }

      const ok = await verifyPassword(currentPassword, record.passwordHash);
      if (!ok) {
        res.status(401).json({ error: 'Huidig wachtwoord is niet correct.' });
        return;
      }

      const newHash = await hashPassword(passCheck.password);
      updateAccountPassword(record.id, newHash);
      const { rawToken, tokenHash } = generateSessionToken();
      createSession(record.id, tokenHash);
      setSessionCookie(req, res, rawToken);
      recordAuditLog({
        actorAccountId: record.id,
        actorUsername: record.username,
        action: 'auth.change_password',
        target: record.username,
        details: 'Eigen wachtwoord gewijzigd',
      });

      res.json({ token: rawToken, ok: true });
    } catch (err) {
      console.error('[AUTH] Change password error:', err);
      res.status(500).json({ error: 'Wachtwoord wijzigen mislukt.' });
    }
  });

  // --- ADMIN & RECOVERY CONSOLE ROUTES (STANDALONE, ADMIN-ONLY) ---
  app.get('/api/admin/overview', requireAdmin, (_req: AuthenticatedRequest, res) => {
    try {
      const paths = getBackupPaths();
      const db = getDatabaseHealth();
      const backups = listBackups();
      const reg = isRegistrationAllowed();
      res.json({
        version: getAppVersion(),
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        db,
        activeSessions: countActiveSessions(),
        backupCount: backups.length,
        dataDirSizeBytes: getDirectorySizeBytes(paths.dataRoot),
        backupsDirSizeBytes: getDirectorySizeBytes(paths.backupsDir),
        settings: {
          allowRegistration: reg.allowed,
          allowRegistrationSource: reg.source,
          aiRequireAuth: process.env.AI_REQUIRE_AUTH?.trim().toLowerCase() === 'true',
          cookieSecure: process.env.COOKIE_SECURE?.trim().toLowerCase() || 'auto',
          sessionTtlHours: Math.round(getSessionTtlMs() / (60 * 60 * 1000)),
        },
      });
    } catch (err) {
      console.error('[ADMIN] Overview error:', err);
      res.status(500).json({ error: 'Kon systeemoverzicht niet laden.' });
    }
  });

  app.get('/api/admin/users', requireAdmin, (_req: AuthenticatedRequest, res) => {
    try {
      const paths = getBackupPaths();
      const accounts = listAllAccounts().map((acc) => {
        const dbPath = path.join(paths.accountsDir, `${acc.id}.db`);
        let dbSizeBytes = 0;
        let dbExists = false;
        if (fs.existsSync(dbPath)) {
          dbExists = true;
          dbSizeBytes = fs.statSync(dbPath).size;
        }
        return { ...acc, dbExists, dbSizeBytes };
      });
      res.json({ users: accounts });
    } catch (err) {
      console.error('[ADMIN] List users error:', err);
      res.status(500).json({ error: 'Kon gebruikers niet laden.' });
    }
  });

  app.post('/api/admin/users', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const { username: rawUser, displayName: rawDisplay, password: rawPass, isAdmin } = req.body ?? {};
      const userCheck = validateUsername(rawUser);
      if (!userCheck.ok) {
        res.status(400).json({ error: userCheck.error });
        return;
      }
      const passCheck = validatePassword(rawPass);
      if (!passCheck.ok) {
        res.status(400).json({ error: passCheck.error });
        return;
      }
      if (findAccountByUsername(userCheck.username)) {
        res.status(409).json({ error: 'Deze gebruikersnaam bestaat al.' });
        return;
      }
      const hash = await hashPassword(passCheck.password);
      const displayName = cleanStr(rawDisplay, 80) || userCheck.username;
      const account = createAccount(userCheck.username, displayName, hash, {
        isAdmin: isAdmin === true,
      });
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.user_create',
        target: account.username,
        details: account.isAdmin ? 'Beheerder aangemaakt' : 'Gebruiker aangemaakt',
      });
      res.status(201).json({ user: account });
    } catch (err) {
      console.error('[ADMIN] Create user error:', err);
      res.status(500).json({ error: 'Kon gebruiker niet aanmaken.' });
    }
  });

  app.patch('/api/admin/users/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const { isAdmin, disabled } = req.body ?? {};
      let updated = null;
      const changes: string[] = [];

      if (typeof isAdmin === 'boolean') {
        updated = setAccountAdmin(targetId, isAdmin);
        changes.push(`isAdmin=${isAdmin}`);
      }
      if (typeof disabled === 'boolean') {
        updated = setAccountDisabled(targetId, disabled);
        changes.push(`disabled=${disabled}`);
      }
      if (!updated) {
        res.status(400).json({ error: 'Geen geldige wijziging opgegeven.' });
        return;
      }

      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.user_update',
        target: updated.username,
        details: changes.join(', '),
      });
      res.json({ user: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gebruiker bijwerken mislukt.' });
    }
  });

  app.post('/api/admin/users/:id/reset-password', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const { newPassword } = req.body ?? {};
      const passCheck = validatePassword(newPassword);
      if (!passCheck.ok) {
        res.status(400).json({ error: passCheck.error });
        return;
      }
      const target = findAccountById(targetId);
      if (!target) {
        res.status(404).json({ error: 'Gebruiker niet gevonden.' });
        return;
      }
      const newHash = await hashPassword(passCheck.password);
      updateAccountPassword(target.id, newHash);
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.user_reset_password',
        target: target.username,
        details: 'Wachtwoord gereset en oude sessies ingetrokken',
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('[ADMIN] Reset password error:', err);
      res.status(500).json({ error: 'Wachtwoord resetten mislukt.' });
    }
  });

  app.post('/api/admin/users/:id/revoke-sessions', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const target = findAccountById(targetId);
      if (!target) {
        res.status(404).json({ error: 'Gebruiker niet gevonden.' });
        return;
      }
      const count = revokeSessions(target.id);
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.user_revoke_sessions',
        target: target.username,
        details: `${count} sessie(s) ingetrokken`,
      });
      res.json({ ok: true, revokedCount: count });
    } catch (err) {
      console.error('[ADMIN] Revoke sessions error:', err);
      res.status(500).json({ error: 'Sessies intrekken mislukt.' });
    }
  });

  app.delete('/api/admin/users/:id', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const { adminPassword } = req.body ?? {};
      if (typeof adminPassword !== 'string' || !adminPassword) {
        res.status(400).json({ error: 'Bevestig met uw eigen beheerderswachtwoord.' });
        return;
      }
      const actor = findAccountById(req.account!.id);
      if (!actor || !(await verifyPassword(adminPassword, actor.passwordHash))) {
        res.status(401).json({ error: 'Ongeldig beheerderswachtwoord.' });
        return;
      }
      const target = findAccountById(targetId);
      if (!target) {
        res.status(404).json({ error: 'Gebruiker niet gevonden.' });
        return;
      }
      const snapshot = backupSingleAccountDb(target.id, 'pre-admin-delete');
      deleteAccountRecord(target.id);
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.user_delete',
        target: target.username,
        details: snapshot ? `Veiligheidskopie: ${path.basename(snapshot)}` : 'Verwijderd',
      });
      res.json({ ok: true, snapshotCreated: Boolean(snapshot) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gebruiker verwijderen mislukt.' });
    }
  });

  app.get('/api/admin/backups', requireAdmin, (_req: AuthenticatedRequest, res) => {
    try {
      res.json({ backups: listBackups() });
    } catch (err) {
      console.error('[ADMIN] List backups error:', err);
      res.status(500).json({ error: 'Kon back-ups niet laden.' });
    }
  });

  app.post('/api/admin/backups', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const reason = cleanStr(req.body?.reason, 40) || 'admin-ui';
      const { backupDir, manifest } = createEnvironmentBackup(reason);
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.backup_create',
        target: path.basename(backupDir),
        details: `${manifest.files.length} bestanden`,
      });
      res.status(201).json({ name: path.basename(backupDir), manifest });
    } catch (err) {
      console.error('[ADMIN] Create backup error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Back-up maken mislukt.' });
    }
  });

  app.post('/api/admin/backups/verify', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const name = cleanStr(req.body?.name, 160);
      if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
        res.status(400).json({ error: 'Ongeldige back-upnaam.' });
        return;
      }
      const paths = getBackupPaths();
      const target = path.resolve(paths.backupsDir, name);
      if (!target.startsWith(paths.backupsDir + path.sep)) {
        res.status(400).json({ error: 'Ongeldig back-uppad.' });
        return;
      }
      const result = verifyBackupDirectory(target);
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.backup_verify',
        target: name,
        details: result.ok ? 'OK' : `Fouten: ${result.errors.length}`,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verificatie mislukt.' });
    }
  });

  app.post('/api/admin/backups/restore', requireAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const { name, confirmText, adminPassword } = req.body ?? {};
      if (typeof name !== 'string' || !name.trim() || name.includes('/') || name.includes('\\') || name.includes('..')) {
        res.status(400).json({ error: 'Ongeldige back-upnaam.' });
        return;
      }
      if (confirmText !== 'RESTORE') {
        res.status(400).json({ error: 'Typ exact RESTORE ter bevestiging.' });
        return;
      }
      if (typeof adminPassword !== 'string' || !adminPassword) {
        res.status(400).json({ error: 'Bevestig met uw eigen beheerderswachtwoord.' });
        return;
      }
      const actor = findAccountById(req.account!.id);
      if (!actor || !(await verifyPassword(adminPassword, actor.passwordHash))) {
        res.status(401).json({ error: 'Ongeldig beheerderswachtwoord.' });
        return;
      }

      const restoreRes = restoreEnvironmentBackup(name.trim());
      initializeAllDatabases();
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.backup_restore',
        target: name.trim(),
        details: `${restoreRes.restoredFiles.length} bestanden hersteld`,
      });
      res.json({
        ok: true,
        restoredCount: restoreRes.restoredFiles.length,
        safetyBackup: restoreRes.safetyBackupDir ? path.basename(restoreRes.safetyBackupDir) : null,
      });
    } catch (err) {
      console.error('[ADMIN] Restore backup error:', err);
      res.status(400).json({ error: err instanceof Error ? err.message : 'Herstellen mislukt.' });
    }
  });

  app.delete('/api/admin/backups/:name', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.params.name || '').trim();
      const deleted = deleteBackupDirectory(name);
      if (!deleted) {
        res.status(404).json({ error: 'Back-up niet gevonden.' });
        return;
      }
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.backup_delete',
        target: name,
        details: 'Back-up verwijderd',
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verwijderen mislukt.' });
    }
  });

  app.post('/api/admin/maintenance/migrate', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const result = initializeAllDatabases();
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.maintenance_migrate',
        target: 'all_databases',
        details: `accounts.db v${result.accountsDb.currentVersion}, ${result.accountDbs.length} account-DB's`,
      });
      res.json({ ok: true, result });
    } catch (err) {
      console.error('[ADMIN] Migrate error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Migraties mislukt.' });
    }
  });

  app.post('/api/admin/maintenance/checkpoint', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      checkpointAllDatabases();
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.maintenance_checkpoint',
        target: 'all_databases',
        details: 'WAL checkpoints uitgevoerd',
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('[ADMIN] Checkpoint error:', err);
      res.status(500).json({ error: 'WAL checkpoint mislukt.' });
    }
  });

  app.post('/api/admin/maintenance/integrity', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const report = runFullIntegrityCheck();
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.maintenance_integrity',
        target: 'all_databases',
        details: report.ok ? `OK (${report.results.length} DB's)` : 'FOUT GEVONDEN',
      });
      res.json(report);
    } catch (err) {
      console.error('[ADMIN] Integrity check error:', err);
      res.status(500).json({ error: 'Integriteitscontrole mislukt.' });
    }
  });

  app.put('/api/admin/settings', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const { allowRegistration } = req.body ?? {};
      if (typeof allowRegistration !== 'boolean') {
        res.status(400).json({ error: 'Ongeldige instelling.' });
        return;
      }
      setAppSetting('allow_registration', allowRegistration ? 'true' : 'false');
      recordAuditLog({
        actorAccountId: req.account!.id,
        actorUsername: req.account!.username,
        action: 'admin.settings_update',
        target: 'allow_registration',
        details: String(allowRegistration),
      });
      res.json({ ok: true, allowRegistration, source: 'database' });
    } catch (err) {
      console.error('[ADMIN] Settings error:', err);
      res.status(500).json({ error: 'Instellingen opslaan mislukt.' });
    }
  });

  app.get('/api/admin/audit-log', requireAdmin, (req: AuthenticatedRequest, res) => {
    try {
      const limit = Number(req.query.limit) || 100;
      res.json({ logs: getAuditLogs(limit) });
    } catch (err) {
      console.error('[ADMIN] Audit log error:', err);
      res.status(500).json({ error: 'Kon logboek niet laden.' });
    }
  });

  // --- WORKSPACE READ ---
  app.get('/api/workspace', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(readFullWorkspace(req.account!.id));
    } catch {
      res.status(500).json({ error: 'Kon gegevens niet laden.' });
    }
  });

  // --- WORKSPACE INITIALIZE ---
  app.post('/api/workspace/initialize', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const mode = req.body?.mode;
      const accountId = req.account!.id;
      const now = new Date().toISOString();
      const today = cleanDate(null);

      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          db.prepare(
            'INSERT OR REPLACE INTO profile (id, initialized_defaults, initialized_persons, currency, updated_at) VALUES (?, 1, 1, ?, ?)',
          ).run('main', 'EUR', now);

          if (mode === 'three_properties' || mode === 'with_templates') {
            const insProp = db.prepare(
              'INSERT OR IGNORE INTO properties (id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            insProp.run('prop_hoofdwoning', 'Hoofdwoning', 'hoofdwoning', '', 0, 'Eigen bewoning', 0, '', now, now);
            insProp.run(
              'prop_verhuurd',
              'Verhuurde woning',
              'verhuurd',
              '',
              0,
              'Particuliere verhuur (geïndexeerde huur)',
              0,
              '',
              now,
              now,
            );
            insProp.run(
              'prop_tweede',
              'Tweede verblijf',
              'tweede_verblijf',
              '',
              0,
              'Eigen gebruik / seizoensverhuur',
              0,
              '',
              now,
              now,
            );
          }

          if (mode === 'with_templates') {
            const insSource = db.prepare(
              'INSERT OR IGNORE INTO income_sources (id, property_id, person_id, name, category, default_amount, frequency, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
            );
            insSource.run(
              'src_huur_verhuurd',
              'prop_verhuurd',
              '',
              'Maandelijkse huur',
              'huur',
              950,
              'maandelijks',
              'Standaard huurinkomst',
              now,
              now,
            );

            db.prepare(
              'INSERT OR IGNORE INTO savings_products (id, name, institution, product_type, initial_balance, current_balance, start_date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              'sav_boekje',
              'Gereglementeerd Spaarboekje',
              '',
              'spaarboekje',
              0,
              0,
              today,
              'Basisrente + getrouwheidspremie',
              now,
              now,
            );

            db.prepare(
              'INSERT OR IGNORE INTO vehicles (id, name, license_plate, fuel_type, initial_odometer, purchase_year, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run('veh_hoofd', 'Gezinswagen', '', 'benzine', 0, new Date().getFullYear(), '', now, now);

            const insExpDef = db.prepare(
              'INSERT OR IGNORE INTO expense_definitions (id, name, category, default_amount, frequency, property_id, vehicle_id, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
            );
            insExpDef.run('exp_gas', 'Gas voorschot', 'gas', 120, 'maandelijks', 'prop_hoofdwoning', '', '', now, now);
            insExpDef.run(
              'exp_elec',
              'Elektriciteit voorschot',
              'elektriciteit',
              110,
              'maandelijks',
              'prop_hoofdwoning',
              '',
              '',
              now,
              now,
            );
            insExpDef.run(
              'exp_autoverz',
              'Autoverzekering',
              'verzekering',
              650,
              'jaarlijks',
              '',
              'veh_hoofd',
              '',
              now,
              now,
            );
            insExpDef.run(
              'exp_rijbel',
              'Jaarlijkse rijbelasting',
              'rijbelasting',
              320,
              'jaarlijks',
              '',
              'veh_hoofd',
              '',
              now,
              now,
            );
          }

          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });

      res.json(readFullWorkspace(accountId));
    } catch {
      res.status(500).json({ error: 'Werkruimte initialiseren mislukt.' });
    }
  });

  // --- FULL JSON BACKUP RESTORE (ISOLATED TO LOGGED-IN ACCOUNT DB ONLY) ---
  app.post('/api/workspace/restore-json', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const payload = req.body?.backup;
      const mode = req.body?.mode === 'merge' ? 'merge' : 'replace';

      const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
      if (!data || typeof data !== 'object') {
        res.status(400).json({ error: 'Ongeldig JSON back-upbestand.' });
        return;
      }

      const now = new Date().toISOString();
      let importedCount = 0;

      // Always create a verified safety snapshot before a destructive replace restore
      if (mode === 'replace') {
        try {
          const snapshotPath = backupSingleAccountDb(accountId, 'pre-json-restore');
          if (snapshotPath) {
            console.log(`[BACKUP] Veiligheidskopie voor JSON-herstel aangemaakt: ${snapshotPath}`);
          }
        } catch (backupErr) {
          console.error('[BACKUP] Kon veiligheidskopie voor JSON-herstel niet maken:', backupErr);
          res.status(500).json({
            error: 'Kon geen veiligheidskopie maken vóór het overschrijven. Herstel afgebroken om gegevensverlies te voorkomen.',
          });
          return;
        }
      }

      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          if (mode === 'replace') {
            db.exec(`
              DELETE FROM fuel_logs;
              DELETE FROM vehicles;
              DELETE FROM expense_entries;
              DELETE FROM expense_definitions;
              DELETE FROM savings_returns;
              DELETE FROM savings_products;
              DELETE FROM income_entries;
              DELETE FROM income_sources;
              DELETE FROM properties;
              DELETE FROM persons;
            `);
          }

          if (Array.isArray(data.persons)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO persons (id, name, role, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
            );
            for (const p of data.persons) {
              const name = cleanStr(p?.name, 80);
              if (!name) continue;
              stmt.run(cleanId(p?.id) || makeId('pers'), name, cleanStr(p?.role, 80), cleanStr(p?.notes, 300), now, now);
              importedCount++;
            }
          }

          if (Array.isArray(data.properties)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO properties (id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const p of data.properties) {
              const name = cleanStr(p?.name, 120);
              if (!name) continue;
              stmt.run(
                cleanId(p?.id) || makeId('prop'),
                name,
                cleanEnum(p?.propertyType, VALID_PROPERTY_TYPES, 'overig'),
                cleanStr(p?.address, 200),
                cleanNum(p?.estimatedValue, 0, 0, 100000000),
                cleanStr(p?.financialRegime, 300),
                cleanNum(p?.monthlyMortgage, 0, 0, 1000000),
                cleanStr(p?.notes, 500),
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.incomeSources)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO income_sources (id, property_id, person_id, name, category, default_amount, frequency, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const s of data.incomeSources) {
              const name = cleanStr(s?.name, 120);
              if (!name) continue;
              stmt.run(
                cleanId(s?.id) || makeId('src'),
                cleanId(s?.propertyId),
                cleanId(s?.personId),
                name,
                cleanEnum(s?.category, VALID_INCOME_CATEGORIES, 'diverse'),
                cleanNum(s?.defaultAmount, 0, -10000000, 10000000),
                cleanEnum(s?.frequency, VALID_FREQUENCIES, 'maandelijks'),
                s?.active === false ? 0 : 1,
                cleanStr(s?.notes, 300),
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.incomeEntries)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO income_entries (id, property_id, person_id, category, source_id, source_name, amount, date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const e of data.incomeEntries) {
              const sourceName = cleanStr(e?.sourceName, 120);
              const amount = cleanNum(e?.amount, 0, -10000000, 10000000);
              if (!sourceName || amount === 0) continue;
              stmt.run(
                cleanId(e?.id) || makeId('inc'),
                cleanId(e?.propertyId),
                cleanId(e?.personId),
                cleanEnum(e?.category, VALID_INCOME_CATEGORIES, cleanId(e?.propertyId) ? 'huur' : 'diverse'),
                cleanId(e?.sourceId),
                sourceName,
                amount,
                cleanDate(e?.date),
                cleanStr(e?.notes, 300),
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.savingsProducts)) {
            const stmt = db.prepare(
              `INSERT OR REPLACE INTO savings_products (
                id, name, institution, product_type, initial_balance, current_balance, start_date, notes,
                ticker, shares, last_price, price_currency, last_price_updated_at,
                isin, cost_basis, expected_return_pct, volatility_pct, dividend_yield_pct, ter_pct, asset_class,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            );
            for (const p of data.savingsProducts) {
              const name = cleanStr(p?.name, 120);
              if (!name) continue;
              const pType = cleanEnum(p?.productType, VALID_SAVINGS_TYPES, 'spaarboekje');
              const isInv = pType === 'belegging';
              stmt.run(
                cleanId(p?.id) || makeId('sav'),
                name,
                cleanStr(p?.institution, 100),
                pType,
                cleanNum(p?.initialBalance, 0, 0, 100000000),
                cleanNum(p?.currentBalance, 0, 0, 100000000),
                cleanDate(p?.startDate),
                cleanStr(p?.notes, 400),
                isInv ? cleanTicker(p?.ticker) : '',
                isInv ? cleanShares(p?.shares) : 0,
                isInv ? cleanPrice(p?.lastPrice) : 0,
                isInv ? cleanStr(p?.priceCurrency, 10).toUpperCase() : '',
                isInv ? cleanStr(p?.lastPriceUpdatedAt, 40) : '',
                isInv ? cleanIsin(p?.isin) : '',
                isInv ? cleanNum(p?.costBasis, 0, 0, 100000000) : 0,
                isInv ? cleanNum(p?.expectedReturnPct, 0, -50, 100) : 0,
                isInv ? cleanNum(p?.volatilityPct, 0, 0, 150) : 0,
                isInv ? cleanNum(p?.dividendYieldPct, 0, 0, 50) : 0,
                isInv ? cleanNum(p?.terPct, 0, 0, 20) : 0,
                isInv ? cleanEnum(p?.assetClass, VALID_ASSET_CLASSES, '') : '',
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.savingsReturns)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO savings_returns (id, product_id, entry_type, year, quarter, date, amount, balance_after, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const r of data.savingsReturns) {
              const productId = cleanId(r?.productId);
              if (!productId) continue;
              const date = cleanDate(r?.date);
              stmt.run(
                cleanId(r?.id) || makeId('ret'),
                productId,
                cleanEnum(r?.entryType, VALID_SAVINGS_RETURN_TYPES, 'kwartaalrendement'),
                Math.round(cleanNum(r?.year, Number(date.slice(0, 4)), 2000, 2100)),
                Math.round(cleanNum(r?.quarter, 0, 0, 4)),
                date,
                cleanNum(r?.amount, 0, -10000000, 10000000),
                cleanNum(r?.balanceAfter, 0, 0, 100000000),
                cleanStr(r?.notes, 300),
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.expenseDefinitions)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO expense_definitions (id, name, category, default_amount, frequency, property_id, vehicle_id, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const d of data.expenseDefinitions) {
              const name = cleanStr(d?.name, 120);
              if (!name) continue;
              stmt.run(
                cleanId(d?.id) || makeId('expdef'),
                name,
                cleanEnum(d?.category, VALID_EXPENSE_CATEGORIES, 'overig'),
                cleanNum(d?.defaultAmount, 0, -10000000, 10000000),
                cleanEnum(d?.frequency, VALID_EXPENSE_FREQUENCIES, 'maandelijks'),
                cleanId(d?.propertyId),
                cleanId(d?.vehicleId),
                d?.active === false ? 0 : 1,
                cleanStr(d?.notes, 300),
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.expenseEntries)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO expense_entries (id, definition_id, name, category, amount, date, property_id, vehicle_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const e of data.expenseEntries) {
              const name = cleanStr(e?.name, 120);
              const amount = cleanNum(e?.amount, 0, -10000000, 10000000);
              if (!name || amount === 0) continue;
              stmt.run(
                cleanId(e?.id) || makeId('exp'),
                cleanId(e?.definitionId),
                name,
                cleanEnum(e?.category, VALID_EXPENSE_CATEGORIES, 'overig'),
                amount,
                cleanDate(e?.date),
                cleanId(e?.propertyId),
                cleanId(e?.vehicleId),
                cleanStr(e?.notes, 300),
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.vehicles)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO vehicles (id, name, license_plate, fuel_type, initial_odometer, purchase_year, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const v of data.vehicles) {
              const name = cleanStr(v?.name, 120);
              if (!name) continue;
              stmt.run(
                cleanId(v?.id) || makeId('veh'),
                name,
                cleanStr(v?.licensePlate, 30),
                cleanEnum(v?.fuelType, VALID_FUEL_TYPES, 'benzine'),
                Math.round(cleanNum(v?.initialOdometer, 0, 0, 5000000)),
                Math.round(cleanNum(v?.purchaseYear, new Date().getFullYear(), 1950, 2100)),
                cleanStr(v?.notes, 300),
                now,
                now,
              );
              importedCount++;
            }
          }

          if (Array.isArray(data.fuelLogs)) {
            const stmt = db.prepare(
              'INSERT OR REPLACE INTO fuel_logs (id, vehicle_id, date, odometer, amount, liters, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const f of data.fuelLogs) {
              const vehicleId = cleanId(f?.vehicleId);
              const amount = cleanNum(f?.amount, 0, 0, 100000);
              if (!vehicleId || amount <= 0) continue;
              stmt.run(
                cleanId(f?.id) || makeId('fuel'),
                vehicleId,
                cleanDate(f?.date),
                Math.round(cleanNum(f?.odometer, 0, 0, 5000000)),
                amount,
                cleanNum(f?.liters, 0, 0, 10000),
                cleanStr(f?.notes, 300),
                now,
                now,
              );
              importedCount++;
            }
          }

          db.prepare(
            'INSERT OR REPLACE INTO profile (id, initialized_defaults, initialized_persons, currency, updated_at) VALUES (?, 1, 1, ?, ?)',
          ).run('main', 'EUR', now);

          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });

      res.json({ importedCount, workspace: readFullWorkspace(accountId) });
    } catch (err) {
      console.error('[RESTORE] JSON restore error:', err);
      res.status(500).json({ error: 'Herstellen van JSON back-up mislukt.' });
    }
  });

  // --- CRUD ROUTES (ALL STRICTLY SCOPED TO LOGGED-IN ACCOUNT'S ISOLATED DB) ---
  app.post('/api/workspace/items/:collection', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const col = req.params.collection;
      const body = req.body ?? {};
      const now = new Date().toISOString();

      withAccountDb(accountId, (db) => {
        switch (col) {
          case 'persons': {
            const name = cleanStr(body.name, 80);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'INSERT INTO persons (id, name, role, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
            ).run(makeId('pers'), name, cleanStr(body.role, 80), cleanStr(body.notes, 300), now, now);
            break;
          }
          case 'properties': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'INSERT INTO properties (id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('prop'),
              name,
              cleanEnum(body.propertyType, VALID_PROPERTY_TYPES, 'overig'),
              cleanStr(body.address, 200),
              cleanNum(body.estimatedValue, 0, 0, 100000000),
              cleanStr(body.financialRegime, 300),
              cleanNum(body.monthlyMortgage, 0, 0, 1000000),
              cleanStr(body.notes, 500),
              now,
              now,
            );
            break;
          }
          case 'incomeSources': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'INSERT INTO income_sources (id, property_id, person_id, name, category, default_amount, frequency, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('src'),
              cleanId(body.propertyId),
              cleanId(body.personId),
              name,
              cleanEnum(body.category, VALID_INCOME_CATEGORIES, 'diverse'),
              cleanNum(body.defaultAmount, 0, -10000000, 10000000),
              cleanEnum(body.frequency, VALID_FREQUENCIES, 'maandelijks'),
              body.active === false ? 0 : 1,
              cleanStr(body.notes, 300),
              now,
              now,
            );
            break;
          }
          case 'incomeEntries': {
            const sourceName = cleanStr(body.sourceName, 120);
            const amount = cleanNum(body.amount, 0, -10000000, 10000000);
            if (!sourceName || amount === 0) throw new Error('Omschrijving en bedrag ongelijk aan 0 zijn verplicht.');
            db.prepare(
              'INSERT INTO income_entries (id, property_id, person_id, category, source_id, source_name, amount, date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('inc'),
              cleanId(body.propertyId),
              cleanId(body.personId),
              cleanEnum(body.category, VALID_INCOME_CATEGORIES, cleanId(body.propertyId) ? 'huur' : 'diverse'),
              cleanId(body.sourceId),
              sourceName,
              amount,
              cleanDate(body.date),
              cleanStr(body.notes, 300),
              now,
              now,
            );
            break;
          }
          case 'savingsProducts': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            const pType = cleanEnum(body.productType, VALID_SAVINGS_TYPES, 'spaarboekje');
            const isInv = pType === 'belegging';
            db.prepare(
              `INSERT INTO savings_products (
                id, name, institution, product_type, initial_balance, current_balance, start_date, notes,
                ticker, shares, last_price, price_currency, last_price_updated_at,
                isin, cost_basis, expected_return_pct, volatility_pct, dividend_yield_pct, ter_pct, asset_class,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).run(
              makeId('sav'),
              name,
              cleanStr(body.institution, 100),
              pType,
              cleanNum(body.initialBalance, 0, 0, 100000000),
              cleanNum(body.currentBalance, 0, 0, 100000000),
              cleanDate(body.startDate),
              cleanStr(body.notes, 400),
              isInv ? cleanTicker(body.ticker) : '',
              isInv ? cleanShares(body.shares) : 0,
              isInv ? cleanPrice(body.lastPrice) : 0,
              isInv ? cleanStr(body.priceCurrency, 10).toUpperCase() : '',
              isInv ? cleanStr(body.lastPriceUpdatedAt, 40) : '',
              isInv ? cleanIsin(body.isin) : '',
              isInv ? cleanNum(body.costBasis, 0, 0, 100000000) : 0,
              isInv ? cleanNum(body.expectedReturnPct, 0, -50, 100) : 0,
              isInv ? cleanNum(body.volatilityPct, 0, 0, 150) : 0,
              isInv ? cleanNum(body.dividendYieldPct, 0, 0, 50) : 0,
              isInv ? cleanNum(body.terPct, 0, 0, 20) : 0,
              isInv ? cleanEnum(body.assetClass, VALID_ASSET_CLASSES, '') : '',
              now,
              now,
            );
            break;
          }
          case 'savingsReturns': {
            const productId = cleanId(body.productId);
            if (!productId) throw new Error('Spaarproduct is verplicht.');
            const date = cleanDate(body.date);
            const balanceAfter = cleanNum(body.balanceAfter, 0, 0, 100000000);
            db.exec('BEGIN');
            try {
              db.prepare(
                'INSERT INTO savings_returns (id, product_id, entry_type, year, quarter, date, amount, balance_after, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
              ).run(
                makeId('ret'),
                productId,
                cleanEnum(body.entryType, VALID_SAVINGS_RETURN_TYPES, 'kwartaalrendement'),
                Math.round(cleanNum(body.year, Number(date.slice(0, 4)), 2000, 2100)),
                Math.round(cleanNum(body.quarter, 0, 0, 4)),
                date,
                cleanNum(body.amount, 0, -10000000, 10000000),
                balanceAfter,
                cleanStr(body.notes, 300),
                now,
                now,
              );
              if (body.updateProductBalance !== false) {
                db.prepare('UPDATE savings_products SET current_balance = ?, updated_at = ? WHERE id = ?').run(
                  balanceAfter,
                  now,
                  productId,
                );
              }
              db.exec('COMMIT');
            } catch (e) {
              db.exec('ROLLBACK');
              throw e;
            }
            break;
          }
          case 'expenseDefinitions': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'INSERT INTO expense_definitions (id, name, category, default_amount, frequency, property_id, vehicle_id, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('expdef'),
              name,
              cleanEnum(body.category, VALID_EXPENSE_CATEGORIES, 'overig'),
              cleanNum(body.defaultAmount, 0, -10000000, 10000000),
              cleanEnum(body.frequency, VALID_EXPENSE_FREQUENCIES, 'maandelijks'),
              cleanId(body.propertyId),
              cleanId(body.vehicleId),
              body.active === false ? 0 : 1,
              cleanStr(body.notes, 300),
              now,
              now,
            );
            break;
          }
          case 'expenseEntries': {
            const name = cleanStr(body.name, 120);
            const amount = cleanNum(body.amount, 0, -10000000, 10000000);
            if (!name || amount === 0) throw new Error('Omschrijving en bedrag ongelijk aan 0 zijn verplicht.');
            db.prepare(
              'INSERT INTO expense_entries (id, definition_id, name, category, amount, date, property_id, vehicle_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('exp'),
              cleanId(body.definitionId),
              name,
              cleanEnum(body.category, VALID_EXPENSE_CATEGORIES, 'overig'),
              amount,
              cleanDate(body.date),
              cleanId(body.propertyId),
              cleanId(body.vehicleId),
              cleanStr(body.notes, 300),
              now,
              now,
            );
            break;
          }
          case 'vehicles': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'INSERT INTO vehicles (id, name, license_plate, fuel_type, initial_odometer, purchase_year, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('veh'),
              name,
              cleanStr(body.licensePlate, 30),
              cleanEnum(body.fuelType, VALID_FUEL_TYPES, 'benzine'),
              Math.round(cleanNum(body.initialOdometer, 0, 0, 5000000)),
              Math.round(cleanNum(body.purchaseYear, new Date().getFullYear(), 1950, 2100)),
              cleanStr(body.notes, 300),
              now,
              now,
            );
            break;
          }
          case 'fuelLogs': {
            const vehicleId = cleanId(body.vehicleId);
            const amount = cleanNum(body.amount, 0, 0, 100000);
            if (!vehicleId || amount <= 0) throw new Error('Auto en positief tankbedrag zijn verplicht.');
            db.prepare(
              'INSERT INTO fuel_logs (id, vehicle_id, date, odometer, amount, liters, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('fuel'),
              vehicleId,
              cleanDate(body.date),
              Math.round(cleanNum(body.odometer, 0, 0, 5000000)),
              amount,
              cleanNum(body.liters, 0, 0, 10000),
              cleanStr(body.notes, 300),
              now,
              now,
            );
            break;
          }
          default:
            throw new Error('Onbekende verzameling.');
        }
      });

      res.status(201).json(readFullWorkspace(accountId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Opslaan mislukt.' });
    }
  });

  app.put('/api/workspace/items/:collection/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const col = req.params.collection;
      const id = cleanId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Ongeldig ID.' });
        return;
      }
      const body = req.body ?? {};
      const now = new Date().toISOString();

      withAccountDb(accountId, (db) => {
        switch (col) {
          case 'persons': {
            const name = cleanStr(body.name, 80);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare('UPDATE persons SET name = ?, role = ?, notes = ?, updated_at = ? WHERE id = ?').run(
              name,
              cleanStr(body.role, 80),
              cleanStr(body.notes, 300),
              now,
              id,
            );
            break;
          }
          case 'properties': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'UPDATE properties SET name = ?, property_type = ?, address = ?, estimated_value = ?, financial_regime = ?, monthly_mortgage = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cleanEnum(body.propertyType, VALID_PROPERTY_TYPES, 'overig'),
              cleanStr(body.address, 200),
              cleanNum(body.estimatedValue, 0, 0, 100000000),
              cleanStr(body.financialRegime, 300),
              cleanNum(body.monthlyMortgage, 0, 0, 1000000),
              cleanStr(body.notes, 500),
              now,
              id,
            );
            break;
          }
          case 'incomeSources': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'UPDATE income_sources SET property_id = ?, person_id = ?, name = ?, category = ?, default_amount = ?, frequency = ?, active = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              cleanId(body.propertyId),
              cleanId(body.personId),
              name,
              cleanEnum(body.category, VALID_INCOME_CATEGORIES, 'diverse'),
              cleanNum(body.defaultAmount, 0, -10000000, 10000000),
              cleanEnum(body.frequency, VALID_FREQUENCIES, 'maandelijks'),
              body.active === false ? 0 : 1,
              cleanStr(body.notes, 300),
              now,
              id,
            );
            break;
          }
          case 'incomeEntries': {
            const sourceName = cleanStr(body.sourceName, 120);
            const amount = cleanNum(body.amount, 0, -10000000, 10000000);
            if (!sourceName || amount === 0) throw new Error('Omschrijving en bedrag ongelijk aan 0 zijn verplicht.');
            db.prepare(
              'UPDATE income_entries SET property_id = ?, person_id = ?, category = ?, source_id = ?, source_name = ?, amount = ?, date = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              cleanId(body.propertyId),
              cleanId(body.personId),
              cleanEnum(body.category, VALID_INCOME_CATEGORIES, cleanId(body.propertyId) ? 'huur' : 'diverse'),
              cleanId(body.sourceId),
              sourceName,
              amount,
              cleanDate(body.date),
              cleanStr(body.notes, 300),
              now,
              id,
            );
            break;
          }
          case 'savingsProducts': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            const pType = cleanEnum(body.productType, VALID_SAVINGS_TYPES, 'spaarboekje');
            const isInv = pType === 'belegging';
            db.prepare(
              `UPDATE savings_products
               SET name = ?, institution = ?, product_type = ?, initial_balance = ?, current_balance = ?,
                   start_date = ?, notes = ?, ticker = ?, shares = ?, last_price = ?, price_currency = ?,
                   last_price_updated_at = ?, isin = ?, cost_basis = ?, expected_return_pct = ?,
                   volatility_pct = ?, dividend_yield_pct = ?, ter_pct = ?, asset_class = ?, updated_at = ?
               WHERE id = ?`,
            ).run(
              name,
              cleanStr(body.institution, 100),
              pType,
              cleanNum(body.initialBalance, 0, 0, 100000000),
              cleanNum(body.currentBalance, 0, 0, 100000000),
              cleanDate(body.startDate),
              cleanStr(body.notes, 400),
              isInv ? cleanTicker(body.ticker) : '',
              isInv ? cleanShares(body.shares) : 0,
              isInv ? cleanPrice(body.lastPrice) : 0,
              isInv ? cleanStr(body.priceCurrency, 10).toUpperCase() : '',
              isInv ? cleanStr(body.lastPriceUpdatedAt, 40) : '',
              isInv ? cleanIsin(body.isin) : '',
              isInv ? cleanNum(body.costBasis, 0, 0, 100000000) : 0,
              isInv ? cleanNum(body.expectedReturnPct, 0, -50, 100) : 0,
              isInv ? cleanNum(body.volatilityPct, 0, 0, 150) : 0,
              isInv ? cleanNum(body.dividendYieldPct, 0, 0, 50) : 0,
              isInv ? cleanNum(body.terPct, 0, 0, 20) : 0,
              isInv ? cleanEnum(body.assetClass, VALID_ASSET_CLASSES, '') : '',
              now,
              id,
            );
            break;
          }
          case 'savingsReturns': {
            const productId = cleanId(body.productId);
            if (!productId) throw new Error('Spaarproduct is verplicht.');
            const date = cleanDate(body.date);
            const balanceAfter = cleanNum(body.balanceAfter, 0, 0, 100000000);
            db.exec('BEGIN');
            try {
              db.prepare(
                'UPDATE savings_returns SET product_id = ?, entry_type = ?, year = ?, quarter = ?, date = ?, amount = ?, balance_after = ?, notes = ?, updated_at = ? WHERE id = ?',
              ).run(
                productId,
                cleanEnum(body.entryType, VALID_SAVINGS_RETURN_TYPES, 'kwartaalrendement'),
                Math.round(cleanNum(body.year, Number(date.slice(0, 4)), 2000, 2100)),
                Math.round(cleanNum(body.quarter, 0, 0, 4)),
                date,
                cleanNum(body.amount, 0, -10000000, 10000000),
                balanceAfter,
                cleanStr(body.notes, 300),
                now,
                id,
              );
              if (body.updateProductBalance === true) {
                db.prepare('UPDATE savings_products SET current_balance = ?, updated_at = ? WHERE id = ?').run(
                  balanceAfter,
                  now,
                  productId,
                );
              }
              db.exec('COMMIT');
            } catch (e) {
              db.exec('ROLLBACK');
              throw e;
            }
            break;
          }
          case 'expenseDefinitions': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'UPDATE expense_definitions SET name = ?, category = ?, default_amount = ?, frequency = ?, property_id = ?, vehicle_id = ?, active = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cleanEnum(body.category, VALID_EXPENSE_CATEGORIES, 'overig'),
              cleanNum(body.defaultAmount, 0, -10000000, 10000000),
              cleanEnum(body.frequency, VALID_EXPENSE_FREQUENCIES, 'maandelijks'),
              cleanId(body.propertyId),
              cleanId(body.vehicleId),
              body.active === false ? 0 : 1,
              cleanStr(body.notes, 300),
              now,
              id,
            );
            break;
          }
          case 'expenseEntries': {
            const name = cleanStr(body.name, 120);
            const amount = cleanNum(body.amount, 0, -10000000, 10000000);
            if (!name || amount === 0) throw new Error('Omschrijving en bedrag ongelijk aan 0 zijn verplicht.');
            db.prepare(
              'UPDATE expense_entries SET definition_id = ?, name = ?, category = ?, amount = ?, date = ?, property_id = ?, vehicle_id = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              cleanId(body.definitionId),
              name,
              cleanEnum(body.category, VALID_EXPENSE_CATEGORIES, 'overig'),
              amount,
              cleanDate(body.date),
              cleanId(body.propertyId),
              cleanId(body.vehicleId),
              cleanStr(body.notes, 300),
              now,
              id,
            );
            break;
          }
          case 'vehicles': {
            const name = cleanStr(body.name, 120);
            if (!name) throw new Error('Naam is verplicht.');
            db.prepare(
              'UPDATE vehicles SET name = ?, license_plate = ?, fuel_type = ?, initial_odometer = ?, purchase_year = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cleanStr(body.licensePlate, 30),
              cleanEnum(body.fuelType, VALID_FUEL_TYPES, 'benzine'),
              Math.round(cleanNum(body.initialOdometer, 0, 0, 5000000)),
              Math.round(cleanNum(body.purchaseYear, new Date().getFullYear(), 1950, 2100)),
              cleanStr(body.notes, 300),
              now,
              id,
            );
            break;
          }
          case 'fuelLogs': {
            const vehicleId = cleanId(body.vehicleId);
            const amount = cleanNum(body.amount, 0, 0, 100000);
            if (!vehicleId || amount <= 0) throw new Error('Auto en positief tankbedrag zijn verplicht.');
            db.prepare(
              'UPDATE fuel_logs SET vehicle_id = ?, date = ?, odometer = ?, amount = ?, liters = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              vehicleId,
              cleanDate(body.date),
              Math.round(cleanNum(body.odometer, 0, 0, 5000000)),
              amount,
              cleanNum(body.liters, 0, 0, 10000),
              cleanStr(body.notes, 300),
              now,
              id,
            );
            break;
          }
          default:
            throw new Error('Onbekende verzameling.');
        }
      });

      res.json(readFullWorkspace(accountId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bijwerken mislukt.' });
    }
  });

  app.delete('/api/workspace/items/:collection/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const col = req.params.collection;
      const id = cleanId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Ongeldig ID.' });
        return;
      }

      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          deleteWorkspaceItem(db, col, id);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });

      res.json(readFullWorkspace(accountId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verwijderen mislukt.' });
    }
  });

  app.post('/api/workspace/bulk/:collection', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const col = req.params.collection;
      const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
      const updateBalances = req.body?.updateBalances === true;
      const now = new Date().toISOString();

      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          if (col === 'incomeEntries') {
            const stmt = db.prepare(
              'INSERT INTO income_entries (id, property_id, person_id, category, source_id, source_name, amount, date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const e of entries) {
              const sourceName = cleanStr(e?.sourceName, 120);
              const amount = cleanNum(e?.amount, 0, -10000000, 10000000);
              if (!sourceName || amount === 0) continue;
              stmt.run(
                makeId('inc'),
                cleanId(e?.propertyId),
                cleanId(e?.personId),
                cleanEnum(e?.category, VALID_INCOME_CATEGORIES, cleanId(e?.propertyId) ? 'huur' : 'diverse'),
                cleanId(e?.sourceId),
                sourceName,
                amount,
                cleanDate(e?.date),
                cleanStr(e?.notes, 300),
                now,
                now,
              );
            }
          } else if (col === 'savingsReturns') {
            const stmt = db.prepare(
              'INSERT INTO savings_returns (id, product_id, entry_type, year, quarter, date, amount, balance_after, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            const latestByProduct = new Map<string, { date: string; balanceAfter: number }>();
            for (const r of entries) {
              const productId = cleanId(r?.productId);
              if (!productId) continue;
              const date = cleanDate(r?.date);
              const balanceAfter = cleanNum(r?.balanceAfter, 0, 0, 100000000);
              stmt.run(
                makeId('ret'),
                productId,
                cleanEnum(r?.entryType, VALID_SAVINGS_RETURN_TYPES, 'kwartaalrendement'),
                Math.round(cleanNum(r?.year, Number(date.slice(0, 4)), 2000, 2100)),
                Math.round(cleanNum(r?.quarter, 0, 0, 4)),
                date,
                cleanNum(r?.amount, 0, -10000000, 10000000),
                balanceAfter,
                cleanStr(r?.notes, 300),
                now,
                now,
              );
              const prev = latestByProduct.get(productId);
              if (!prev || date >= prev.date) {
                latestByProduct.set(productId, { date, balanceAfter });
              }
            }
            if (updateBalances) {
              const upd = db.prepare('UPDATE savings_products SET current_balance = ?, updated_at = ? WHERE id = ?');
              for (const [productId, info] of latestByProduct.entries()) {
                upd.run(info.balanceAfter, now, productId);
              }
            }
          } else if (col === 'expenseEntries') {
            const stmt = db.prepare(
              'INSERT INTO expense_entries (id, definition_id, name, category, amount, date, property_id, vehicle_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const e of entries) {
              const name = cleanStr(e?.name, 120);
              const amount = cleanNum(e?.amount, 0, -10000000, 10000000);
              if (!name || amount === 0) continue;
              stmt.run(
                makeId('exp'),
                cleanId(e?.definitionId),
                name,
                cleanEnum(e?.category, VALID_EXPENSE_CATEGORIES, 'overig'),
                amount,
                cleanDate(e?.date),
                cleanId(e?.propertyId),
                cleanId(e?.vehicleId),
                cleanStr(e?.notes, 300),
                now,
                now,
              );
            }
          } else if (col === 'fuelLogs') {
            const stmt = db.prepare(
              'INSERT INTO fuel_logs (id, vehicle_id, date, odometer, amount, liters, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            );
            for (const f of entries) {
              const vehicleId = cleanId(f?.vehicleId);
              const amount = cleanNum(f?.amount, 0, 0, 100000);
              if (!vehicleId || amount <= 0) continue;
              stmt.run(
                makeId('fuel'),
                vehicleId,
                cleanDate(f?.date),
                Math.round(cleanNum(f?.odometer, 0, 0, 5000000)),
                amount,
                cleanNum(f?.liters, 0, 0, 10000),
                cleanStr(f?.notes, 300),
                now,
                now,
              );
            }
          } else {
            throw new Error('Onbekende verzameling.');
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });

      res.status(201).json(readFullWorkspace(accountId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk-import mislukt.' });
    }
  });

  // --- AI ASSISTANT ROUTES (DUAL-MODE: STANDALONE SQLITE + FIREBASE SNAPSHOT) ---
  const VALID_AI_SECTIONS = new Set([
    'dashboard',
    'inkomsten',
    'vastgoed',
    'sparen',
    'beleggen',
    'uitgaven',
    'autos',
    'import',
  ]);

  const AI_RATE_WINDOW_MS = 60_000;
  const AI_RATE_MAX = 30;
  const aiRateMap = new Map<string, { count: number; resetAt: number }>();

  function checkAiRateLimit(req: Request, res: Response, next: NextFunction): void {
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const now = Date.now();
    const cur = aiRateMap.get(ip);
    if (!cur || cur.resetAt <= now) {
      if (aiRateMap.size >= 500) {
        const firstKey = aiRateMap.keys().next().value;
        if (firstKey !== undefined) aiRateMap.delete(firstKey);
      }
      aiRateMap.set(ip, { count: 1, resetAt: now + AI_RATE_WINDOW_MS });
      next();
      return;
    }
    if (cur.count >= AI_RATE_MAX) {
      res.status(429).json({
        error: 'Te veel AI-aanvragen kort na elkaar. Probeer over een minuut opnieuw.',
      });
      return;
    }
    cur.count += 1;
    next();
  }

  function optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const extracted = extractSessionToken(req);
    if (!extracted) {
      next();
      return;
    }
    if (extracted.rawToken.length < 32) {
      if (extracted.fromCookie) clearSessionCookie(req, res);
      res.status(401).json({ error: 'Ongeldige sessie.' });
      return;
    }
    const tokenHash = hashSessionToken(extracted.rawToken);
    const account = findAccountBySessionTokenHash(tokenHash);
    if (!account) {
      if (extracted.fromCookie) clearSessionCookie(req, res);
      res.status(401).json({ error: 'Sessie verlopen. Meld u opnieuw aan.' });
      return;
    }
    req.account = account;
    req.sessionTokenHash = tokenHash;
    next();
  }

  const AI_DELETE_TABLE_MAP: Record<string, string> = {
    persons: 'persons',
    properties: 'properties',
    incomeSources: 'income_sources',
    incomeEntries: 'income_entries',
    savingsProducts: 'savings_products',
    savingsReturns: 'savings_returns',
    expenseDefinitions: 'expense_definitions',
    expenseEntries: 'expense_entries',
    vehicles: 'vehicles',
    fuelLogs: 'fuel_logs',
  };

  function executeSingleAiAction(
    accountId: string,
    action: AiAction,
  ): { ok: boolean; label: string; workspaceChanged?: boolean; navigateTo?: string } {
    const label = cleanStr(action.label, 120) || action.type;

    if (action.type === 'navigate') {
      const sec = typeof action.section === 'string' ? action.section.trim() : '';
      if (!VALID_AI_SECTIONS.has(sec)) {
        throw new Error('Onbekende pagina voor navigatie.');
      }
      return { ok: true, label, navigateTo: sec };
    }

    if (action.type === 'delete_item') {
      const col = typeof action.collection === 'string' ? action.collection : '';
      const id = cleanId(action.id);
      if (!AI_DELETE_TABLE_MAP[col] || !id) {
        throw new Error('Ongeldige collectie of ID voor verwijderen.');
      }
      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          deleteWorkspaceItem(db, col, id);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });
      return { ok: true, label, workspaceChanged: true };
    }

    if (action.type === 'add_item' || action.type === 'update_item') {
      const col = typeof action.collection === 'string' ? action.collection : '';
      const d = action.data && typeof action.data === 'object' ? action.data : {};
      const isUpdate = action.type === 'update_item';
      const id = isUpdate ? cleanId(action.id) : makeId(col.slice(0, 4) || 'item');
      if (isUpdate && !id) {
        throw new Error('Ongeldig item-ID voor bijwerken.');
      }
      const now = new Date().toISOString();

      withAccountDb(accountId, (db) => {
        if (col === 'persons') {
          const name = cleanStr(d.name, 80);
          if (!name) throw new Error('Naam is verplicht.');
          if (isUpdate) {
            db.prepare('UPDATE persons SET name = ?, role = ?, notes = ?, updated_at = ? WHERE id = ?').run(
              name,
              cleanStr(d.role, 80),
              cleanStr(d.notes, 300),
              now,
              id,
            );
          } else {
            db.prepare(
              'INSERT INTO persons (id, name, role, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
            ).run(id, name, cleanStr(d.role, 80), cleanStr(d.notes, 300), now, now);
          }
        } else if (col === 'properties') {
          const name = cleanStr(d.name, 120);
          if (!name) throw new Error('Naam van pand is verplicht.');
          const pType = cleanEnum(d.propertyType, VALID_PROPERTY_TYPES, 'hoofdwoning');
          if (isUpdate) {
            db.prepare(
              'UPDATE properties SET name = ?, property_type = ?, address = ?, estimated_value = ?, financial_regime = ?, monthly_mortgage = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              pType,
              cleanStr(d.address, 200),
              cleanNum(d.estimatedValue, 0, 0, 100000000),
              cleanStr(d.financialRegime, 300),
              cleanNum(d.monthlyMortgage, 0, 0, 1000000),
              cleanStr(d.notes, 500),
              now,
              id,
            );
          } else {
            db.prepare(
              'INSERT INTO properties (id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              name,
              pType,
              cleanStr(d.address, 200),
              cleanNum(d.estimatedValue, 0, 0, 100000000),
              cleanStr(d.financialRegime, 300),
              cleanNum(d.monthlyMortgage, 0, 0, 1000000),
              cleanStr(d.notes, 500),
              now,
              now,
            );
          }
        } else if (col === 'incomeSources') {
          const name = cleanStr(d.name, 120);
          if (!name) throw new Error('Naam van inkomstenbron is verplicht.');
          const cat = cleanEnum(d.category, VALID_INCOME_CATEGORIES, 'diverse');
          const freq = cleanEnum(d.frequency, VALID_FREQUENCIES, 'maandelijks');
          const active = d.active === false ? 0 : 1;
          if (isUpdate) {
            db.prepare(
              'UPDATE income_sources SET name = ?, category = ?, default_amount = ?, frequency = ?, active = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cat,
              cleanNum(d.defaultAmount, 0, -10000000, 10000000),
              freq,
              active,
              cleanStr(d.notes, 300),
              now,
              id,
            );
          } else {
            db.prepare(
              'INSERT INTO income_sources (id, property_id, person_id, name, category, default_amount, frequency, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              cleanId(d.propertyId),
              cleanId(d.personId),
              name,
              cat,
              cleanNum(d.defaultAmount, 0, -10000000, 10000000),
              freq,
              active,
              cleanStr(d.notes, 300),
              now,
              now,
            );
          }
        } else if (col === 'incomeEntries') {
          const sourceName = cleanStr(d.sourceName || d.name, 120) || 'Inkomst';
          const amount = cleanNum(d.amount, 0, -10000000, 10000000);
          if (amount === 0) throw new Error('Bedrag ongelijk aan 0 is verplicht.');
          const cat = cleanEnum(d.category, VALID_INCOME_CATEGORIES, 'diverse');
          if (isUpdate) {
            db.prepare(
              'UPDATE income_entries SET source_name = ?, category = ?, amount = ?, date = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(sourceName, cat, amount, cleanDate(d.date), cleanStr(d.notes, 300), now, id);
          } else {
            db.prepare(
              'INSERT INTO income_entries (id, property_id, person_id, category, source_id, source_name, amount, date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              cleanId(d.propertyId),
              cleanId(d.personId),
              cat,
              cleanId(d.sourceId),
              sourceName,
              amount,
              cleanDate(d.date),
              cleanStr(d.notes, 300),
              now,
              now,
            );
          }
        } else if (col === 'savingsProducts') {
          const name = cleanStr(d.name, 120);
          if (!name) throw new Error('Naam van spaar- of beleggingsproduct is verplicht.');
          const pType = cleanEnum(d.productType, VALID_SAVINGS_TYPES, 'spaarboekje');
          const isInv = pType === 'belegging';
          const curBal = cleanNum(d.currentBalance, 0, 0, 100000000);
          const initBal = cleanNum(d.initialBalance ?? curBal, curBal, 0, 100000000);
          if (isUpdate) {
            db.prepare(
              `UPDATE savings_products
               SET name = ?, institution = ?, product_type = ?, initial_balance = ?, current_balance = ?,
                   notes = ?, ticker = ?, shares = ?, isin = ?, cost_basis = ?, expected_return_pct = ?,
                   volatility_pct = ?, ter_pct = ?, asset_class = ?, updated_at = ?
               WHERE id = ?`,
            ).run(
              name,
              cleanStr(d.institution, 100),
              pType,
              initBal,
              curBal,
              cleanStr(d.notes, 400),
              isInv ? cleanTicker(d.ticker) : '',
              isInv ? cleanShares(d.shares) : 0,
              isInv ? cleanIsin(d.isin) : '',
              isInv ? cleanNum(d.costBasis, 0, 0, 100000000) : 0,
              isInv ? cleanNum(d.expectedReturnPct, 0, -50, 100) : 0,
              isInv ? cleanNum(d.volatilityPct, 0, 0, 150) : 0,
              isInv ? cleanNum(d.terPct, 0, 0, 20) : 0,
              isInv ? cleanEnum(d.assetClass, VALID_ASSET_CLASSES, '') : '',
              now,
              id,
            );
          } else {
            db.prepare(
              `INSERT INTO savings_products (
                id, name, institution, product_type, initial_balance, current_balance, start_date, notes,
                ticker, shares, last_price, price_currency, last_price_updated_at,
                isin, cost_basis, expected_return_pct, volatility_pct, dividend_yield_pct, ter_pct, asset_class,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).run(
              id,
              name,
              cleanStr(d.institution, 100),
              pType,
              initBal,
              curBal,
              cleanDate(d.startDate),
              cleanStr(d.notes, 400),
              isInv ? cleanTicker(d.ticker) : '',
              isInv ? cleanShares(d.shares) : 0,
              0,
              '',
              '',
              isInv ? cleanIsin(d.isin) : '',
              isInv ? cleanNum(d.costBasis, 0, 0, 100000000) : 0,
              isInv ? cleanNum(d.expectedReturnPct, 0, -50, 100) : 0,
              isInv ? cleanNum(d.volatilityPct, 0, 0, 150) : 0,
              0,
              isInv ? cleanNum(d.terPct, 0, 0, 20) : 0,
              isInv ? cleanEnum(d.assetClass, VALID_ASSET_CLASSES, '') : '',
              now,
              now,
            );
          }
        } else if (col === 'savingsReturns') {
          const productId = cleanId(d.productId);
          if (!productId) throw new Error('Product-ID is verplicht voor spaarboeking.');
          const rType = cleanEnum(d.entryType ?? d.returnType, VALID_SAVINGS_RETURN_TYPES, 'storting');
          const date = cleanDate(d.date);
          const amount = cleanNum(d.amount, 0, -10000000, 10000000);
          const balanceAfter = cleanNum(d.balanceAfter, 0, 0, 100000000);
          if (isUpdate) {
            db.prepare(
              'UPDATE savings_returns SET product_id = ?, entry_type = ?, year = ?, quarter = ?, date = ?, amount = ?, balance_after = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              productId,
              rType,
              Math.round(cleanNum(d.year, Number(date.slice(0, 4)), 2000, 2100)),
              Math.round(cleanNum(d.quarter, 0, 0, 4)),
              date,
              amount,
              balanceAfter,
              cleanStr(d.notes, 300),
              now,
              id,
            );
          } else {
            db.prepare(
              'INSERT INTO savings_returns (id, product_id, entry_type, year, quarter, date, amount, balance_after, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              productId,
              rType,
              Math.round(cleanNum(d.year, Number(date.slice(0, 4)), 2000, 2100)),
              Math.round(cleanNum(d.quarter, 0, 0, 4)),
              date,
              amount,
              balanceAfter,
              cleanStr(d.notes, 300),
              now,
              now,
            );
          }
        } else if (col === 'expenseDefinitions') {
          const name = cleanStr(d.name, 120);
          if (!name) throw new Error('Naam van uitgave is verplicht.');
          const cat = cleanEnum(d.category, VALID_EXPENSE_CATEGORIES, 'overig');
          const freq = cleanEnum(d.frequency, VALID_EXPENSE_FREQUENCIES, 'maandelijks');
          const active = d.active === false ? 0 : 1;
          if (isUpdate) {
            db.prepare(
              'UPDATE expense_definitions SET name = ?, category = ?, default_amount = ?, frequency = ?, active = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cat,
              cleanNum(d.defaultAmount, 0, -10000000, 10000000),
              freq,
              active,
              cleanStr(d.notes, 300),
              now,
              id,
            );
          } else {
            db.prepare(
              'INSERT INTO expense_definitions (id, name, category, default_amount, frequency, property_id, vehicle_id, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              name,
              cat,
              cleanNum(d.defaultAmount, 0, -10000000, 10000000),
              freq,
              cleanId(d.propertyId),
              cleanId(d.vehicleId),
              active,
              cleanStr(d.notes, 300),
              now,
              now,
            );
          }
        } else if (col === 'expenseEntries') {
          const name = cleanStr(d.name, 120);
          const amount = cleanNum(d.amount, 0, -10000000, 10000000);
          if (!name || amount === 0) throw new Error('Naam en bedrag ongelijk aan 0 zijn verplicht.');
          const cat = cleanEnum(d.category, VALID_EXPENSE_CATEGORIES, 'overig');
          if (isUpdate) {
            db.prepare(
              'UPDATE expense_entries SET name = ?, category = ?, amount = ?, date = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(name, cat, amount, cleanDate(d.date), cleanStr(d.notes, 300), now, id);
          } else {
            db.prepare(
              'INSERT INTO expense_entries (id, definition_id, name, category, amount, date, property_id, vehicle_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              cleanId(d.definitionId),
              name,
              cat,
              amount,
              cleanDate(d.date),
              cleanId(d.propertyId),
              cleanId(d.vehicleId),
              cleanStr(d.notes, 300),
              now,
              now,
            );
          }
        } else if (col === 'vehicles') {
          const name = cleanStr(d.name, 120);
          if (!name) throw new Error('Naam van voertuig is verplicht.');
          const fuelType = cleanEnum(d.fuelType, VALID_FUEL_TYPES, 'benzine');
          const odo = Math.round(cleanNum(d.initialOdometer ?? d.currentOdometer, 0, 0, 5000000));
          if (isUpdate) {
            db.prepare(
              'UPDATE vehicles SET name = ?, license_plate = ?, fuel_type = ?, initial_odometer = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(name, cleanStr(d.licensePlate, 30), fuelType, odo, cleanStr(d.notes, 300), now, id);
          } else {
            db.prepare(
              'INSERT INTO vehicles (id, name, license_plate, fuel_type, initial_odometer, purchase_year, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              name,
              cleanStr(d.licensePlate, 30),
              fuelType,
              odo,
              new Date().getFullYear(),
              cleanStr(d.notes, 300),
              now,
              now,
            );
          }
        } else if (col === 'fuelLogs') {
          const vehicleId = cleanId(d.vehicleId);
          const cost = cleanNum(d.amount ?? d.totalCost, 0, 0, 100000);
          if (!vehicleId || cost <= 0) throw new Error('Voertuig-ID en positief tankbedrag zijn verplicht.');
          const odo = Math.round(cleanNum(d.odometer, 0, 0, 5000000));
          const liters = cleanNum(d.liters, 0, 0, 10000);
          if (isUpdate) {
            db.prepare(
              'UPDATE fuel_logs SET vehicle_id = ?, date = ?, odometer = ?, amount = ?, liters = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(vehicleId, cleanDate(d.date), odo, cost, liters, cleanStr(d.notes, 300), now, id);
          } else {
            db.prepare(
              'INSERT INTO fuel_logs (id, vehicle_id, date, odometer, amount, liters, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(id, vehicleId, cleanDate(d.date), odo, cost, liters, cleanStr(d.notes, 300), now, now);
          }
        } else {
          throw new Error(`Onbekende collectie: ${col}`);
        }
      });

      return { ok: true, label, workspaceChanged: true };
    }

    throw new Error(`Niet-ondersteunde AI-actie: ${action.type}`);
  }

  app.get('/api/ai/status', (_req, res) => {
    res.json(getPublicAiStatus());
  });

  const aiAuthMiddleware =
    process.env.AI_REQUIRE_AUTH?.trim().toLowerCase() === 'true' ? requireAuth : optionalAuth;

  app.post('/api/ai/chat', checkAiRateLimit, aiAuthMiddleware, async (req: AuthenticatedRequest, res) => {
    try {
      const { messages, activeSection, workspace: clientWorkspace, readOnly } = req.body ?? {};
      if (!Array.isArray(messages)) {
        res.status(400).json({ error: 'Ongeldig berichtenformaat.' });
        return;
      }

      const isReadOnly = readOnly === true;

      let workspace: WorkspaceLike;
      if (req.account) {
        workspace = readFullWorkspace(req.account.id);
      } else {
        workspace = sanitizeClientWorkspace(clientWorkspace);
      }

      const result = await runAiChat(
        workspace,
        messages,
        typeof activeSection === 'string' ? activeSection : undefined,
        !isReadOnly,
      );

      if (isReadOnly) {
        res.json({
          reply: result.reply,
          provider: result.provider,
          model: result.model,
          executedActions: [],
          pendingActions: [],
          actionErrors: [],
          clientActions: [],
          workspaceChanged: false,
        });
        return;
      }

      // In standalone mode (authenticated Bearer session), execute safe actions directly on SQLite.
      // In Firebase mode (no Bearer session), return actions to the client to apply via Firestore SDK.
      if (req.account) {
        const executedActions: string[] = [];
        const pendingActions: AiAction[] = [];
        const actionErrors: string[] = [];
        let workspaceChanged = false;
        let navigateTo: string | undefined;

        for (const action of result.actions) {
          if (action.type === 'delete_item') {
            pendingActions.push(action);
            continue;
          }
          try {
            const exec = executeSingleAiAction(req.account.id, action);
            executedActions.push(exec.label);
            if (exec.workspaceChanged) workspaceChanged = true;
            if (exec.navigateTo) navigateTo = exec.navigateTo;
          } catch (err) {
            actionErrors.push(err instanceof Error ? err.message : 'Actie mislukt.');
          }
        }

        res.json({
          reply: result.reply,
          provider: result.provider,
          model: result.model,
          executedActions,
          pendingActions,
          actionErrors,
          workspaceChanged,
          navigateTo,
        });
        return;
      }

      res.json({
        reply: result.reply,
        provider: result.provider,
        model: result.model,
        clientActions: result.actions,
        executedActions: [],
        pendingActions: [],
        actionErrors: [],
        workspaceChanged: false,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'AI-analyse mislukt.',
      });
    }
  });

  app.post('/api/ai/execute', checkAiRateLimit, requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const action = req.body?.action as AiAction | undefined;
      if (!action || typeof action.type !== 'string') {
        res.status(400).json({ error: 'Ongeldige actie.' });
        return;
      }
      const exec = executeSingleAiAction(req.account!.id, action);
      res.json(exec);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Kon actie niet uitvoeren.',
      });
    }
  });

  app.post('/api/ai/insight', checkAiRateLimit, aiAuthMiddleware, async (req: AuthenticatedRequest, res) => {
    try {
      const activeSection =
        typeof req.body?.activeSection === 'string' ? req.body.activeSection : 'dashboard';
      const workspace: WorkspaceLike = req.account
        ? readFullWorkspace(req.account.id)
        : sanitizeClientWorkspace(req.body?.workspace);

      const insight = await generateSectionInsight(workspace, activeSection);
      res.json(insight);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Kon AI-inzicht niet genereren.',
      });
    }
  });

  // --- FRONTEND SERVING (VITE DEV MIDDLEWARE OR STATIC DIST IN PRODUCTION / DOCKER) ---
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build ontbreekt. Voer eerst npm run build uit.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`VermogenBeheer v${getAppVersion()} server actief op http://0.0.0.0:${port}`);
  });

  let shuttingDown = false;
  const handleShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SERVER] ${signal} ontvangen, bezig met veilig afsluiten...`);
    server.close(() => {
      try {
        checkpointAllDatabases();
        console.log('[DB] WAL checkpoints uitgevoerd.');
      } catch (err) {
        console.error('[DB] Fout tijdens WAL checkpoint bij afsluiten:', err);
      }
      process.exit(0);
    });
    setTimeout(() => {
      console.error('[SERVER] Forceer afsluiten na timeout.');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Server opstartfout:', err);
  process.exit(1);
});

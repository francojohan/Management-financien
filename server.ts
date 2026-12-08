import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  type AiAction,
  generateSectionInsight,
  getAiSettings,
  interpretActualBudgetWithAi,
  runAiChat,
  saveAiSettings,
  toPublicAiSettings,
} from './server/ai.ts';
import {
  fetchLubeLoggerData,
  getLubeLoggerSettings,
  saveLubeLoggerSettings,
  toPublicLubeLoggerSettings,
} from './server/lubelogger.ts';
import { parseActualBudgetZip } from './server/actualBudget.ts';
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
  createAccount,
  createSession,
  deleteSession,
  findAccountById,
  findAccountBySessionTokenHash,
  findAccountByUsername,
  getAuthStatus,
  updateAccountPassword,
  withAccountDb,
  type PublicAccount,
} from './server/db.ts';

interface AuthenticatedRequest extends Request {
  account?: PublicAccount;
  sessionTokenHash?: string;
}

const VALID_PROPERTY_TYPES = new Set([
  'hoofdwoning',
  'huurwoning',
  'verhuurd',
  'tweede_verblijf',
  'overig',
]);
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
const VALID_SAVINGS_RETURN_TYPES = new Set([
  'kwartaalrendement',
  'jaarafrekening',
  'storting',
  'opname',
]);
const VALID_EXPENSE_CATEGORIES = new Set([
  'huur',
  'abonnement',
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
      setBoundedCache(fxCache, upper, { expiresAt: now + FX_CACHE_TTL_MS, rate });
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

const SESSION_COOKIE_NAME = 'vb_session';

function extractCookieToken(cookieHeader: string | undefined): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=86400',
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  let rawToken = '';
  if (header && header.startsWith('Bearer ')) {
    rawToken = header.slice('Bearer '.length).trim();
  } else {
    rawToken = extractCookieToken(req.headers.cookie);
  }
  if (!rawToken || rawToken.length < 32) {
    res.status(401).json({ error: 'Niet aangemeld.' });
    return;
  }
  const tokenHash = hashSessionToken(rawToken);
  const account = findAccountBySessionTokenHash(tokenHash);
  if (!account) {
    res.status(401).json({ error: 'Sessie verlopen. Meld u opnieuw aan.' });
    return;
  }
  req.account = account;
  req.sessionTokenHash = tokenHash;
  next();
}

function readFullWorkspace(accountId: string) {
  return withAccountDb(accountId, (db) => {
    const profRow = db
      .prepare(
        'SELECT id, initialized_defaults, initialized_persons, currency, housing_mode, partner_mode FROM profile WHERE id = ?',
      )
      .get('main') as
      | {
          id: string;
          initialized_defaults: number;
          initialized_persons: number;
          currency: string;
          housing_mode: string;
          partner_mode: number;
        }
      | undefined;

    const rawMode = profRow?.housing_mode;
    const housingMode =
      rawMode === 'renting' || rawMode === 'owning' || rawMode === 'both' ? rawMode : 'both';
    const partnerMode = Boolean(profRow?.partner_mode);

    const profile = profRow
      ? {
          id: accountId,
          ownerId: accountId,
          initializedDefaults: Boolean(profRow.initialized_defaults),
          initializedPersons: Boolean(profRow.initialized_persons),
          currency: 'EUR' as const,
          housingMode,
          partnerMode,
        }
      : {
          id: accountId,
          ownerId: accountId,
          initializedDefaults: false,
          initializedPersons: false,
          currency: 'EUR' as const,
          housingMode: 'both' as const,
          partnerMode: false,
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
          'SELECT id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, my_share_pct, notes FROM properties ORDER BY name ASC',
        )
        .all() as {
          id: string;
          name: string;
          property_type: string;
          address: string;
          estimated_value: number;
          financial_regime: string;
          monthly_mortgage: number;
          my_share_pct: number;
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
      mySharePct: Number(r.my_share_pct ?? 100),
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
          'SELECT id, name, institution, product_type, initial_balance, current_balance, start_date, notes, ticker, shares, last_price, price_currency, last_price_updated_at FROM savings_products ORDER BY name ASC',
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
          'SELECT id, name, category, default_amount, frequency, property_id, vehicle_id, active, my_share_pct, notes FROM expense_definitions ORDER BY name ASC',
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
          my_share_pct: number;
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
      mySharePct: Number(r.my_share_pct ?? 100),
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // --- LIVE MARKET QUOTES ROUTE (AUTHENTICATED, STRICT TICKER ALLOWLIST, NO SSRF) ---
  app.get('/api/market/quotes', requireAuth, async (req, res) => {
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

  // --- AUTH ROUTES ---
  app.get('/api/auth/status', (_req, res) => {
    try {
      res.json(getAuthStatus());
    } catch {
      res.status(500).json({ error: 'Kon serverstatus niet laden.' });
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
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
        res.status(409).json({ error: 'Deze gebruikersnaam bestaat al. Kies een andere naam.' });
        return;
      }

      const passwordHash = await hashPassword(passCheck.password);
      const account = createAccount(userCheck.username, displayName, passwordHash);
      const { rawToken, tokenHash } = generateSessionToken();
      createSession(account.id, tokenHash);
      setSessionCookie(req, res, rawToken);

      res.status(201).json({ token: rawToken, account });
    } catch {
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

      const valid = await verifyPassword(rawPass, record.passwordHash);
      if (!valid) {
        recordFailedLogin(rateKey);
        res.status(401).json({ error: 'Ongeldige gebruikersnaam of wachtwoord.' });
        return;
      }

      clearFailedLogin(rateKey);
      const { rawToken, tokenHash } = generateSessionToken();
      createSession(record.id, tokenHash);
      setSessionCookie(req, res, rawToken);

      res.json({
        token: rawToken,
        account: {
          id: record.id,
          username: record.username,
          displayName: record.displayName,
          createdAt: record.createdAt,
        },
      });
    } catch {
      res.status(500).json({ error: 'Aanmelden mislukt.' });
    }
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res) => {
    const header = req.headers.authorization;
    const rawToken =
      header && header.startsWith('Bearer ')
        ? header.slice('Bearer '.length).trim()
        : extractCookieToken(req.headers.cookie);
    if (rawToken && rawToken.length >= 32) {
      deleteSession(hashSessionToken(rawToken));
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

      res.json({ token: rawToken, ok: true });
    } catch {
      res.status(500).json({ error: 'Wachtwoord wijzigen mislukt.' });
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

  app.put('/api/workspace/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const existing = readFullWorkspace(accountId).profile;
      const rawMode = req.body?.housingMode;
      const housingMode =
        rawMode === 'renting' || rawMode === 'owning' || rawMode === 'both'
          ? rawMode
          : (existing.housingMode ?? 'both');
      const partnerMode =
        typeof req.body?.partnerMode === 'boolean'
          ? req.body.partnerMode
          : Boolean(existing.partnerMode);
      const now = new Date().toISOString();
      withAccountDb(accountId, (db) => {
        db.prepare(
          `INSERT INTO profile (id, initialized_defaults, initialized_persons, currency, housing_mode, partner_mode, updated_at)
           VALUES ('main', 1, 1, 'EUR', ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             housing_mode = excluded.housing_mode,
             partner_mode = excluded.partner_mode,
             updated_at = excluded.updated_at`,
        ).run(housingMode, partnerMode ? 1 : 0, now);
      });
      res.json(readFullWorkspace(accountId));
    } catch {
      res.status(500).json({ error: 'Kon profielinstelling niet opslaan.' });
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

  // --- WORKSPACE RESET (DELETE ALL FINANCIAL DATA IN ACCOUNT, KEEP LOGIN & AI SETTINGS) ---
  app.post('/api/workspace/reset', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const now = new Date().toISOString();

      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          db.exec(`
            DELETE FROM persons;
            DELETE FROM properties;
            DELETE FROM income_sources;
            DELETE FROM income_entries;
            DELETE FROM savings_products;
            DELETE FROM savings_returns;
            DELETE FROM expense_definitions;
            DELETE FROM expense_entries;
            DELETE FROM vehicles;
            DELETE FROM fuel_logs;
          `);
          db.prepare(
            `INSERT INTO profile (id, initialized_defaults, initialized_persons, currency, updated_at)
             VALUES ('main', 1, 1, 'EUR', ?)
             ON CONFLICT(id) DO UPDATE SET
               initialized_defaults = 1,
               initialized_persons = 1,
               updated_at = excluded.updated_at`,
          ).run(now);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });

      res.json(readFullWorkspace(accountId));
    } catch {
      res.status(500).json({ error: 'Kon alle gegevens niet wissen.' });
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
                cleanNum(s?.defaultAmount, 0, 0, 10000000),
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
              const amount = cleanNum(e?.amount, 0, 0, 10000000);
              if (!sourceName || amount <= 0) continue;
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
              'INSERT OR REPLACE INTO savings_products (id, name, institution, product_type, initial_balance, current_balance, start_date, notes, ticker, shares, last_price, price_currency, last_price_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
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
    } catch {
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
              'INSERT INTO properties (id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, my_share_pct, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('prop'),
              name,
              cleanEnum(body.propertyType, VALID_PROPERTY_TYPES, 'overig'),
              cleanStr(body.address, 200),
              cleanNum(body.estimatedValue, 0, 0, 100000000),
              cleanStr(body.financialRegime, 300),
              cleanNum(body.monthlyMortgage, 0, 0, 1000000),
              cleanNum(body.mySharePct, 100, 0, 100),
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
              cleanNum(body.defaultAmount, 0, 0, 10000000),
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
            const amount = cleanNum(body.amount, 0, 0, 10000000);
            if (!sourceName || amount <= 0) throw new Error('Omschrijving en positief bedrag zijn verplicht.');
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
              'INSERT INTO savings_products (id, name, institution, product_type, initial_balance, current_balance, start_date, notes, ticker, shares, last_price, price_currency, last_price_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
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
              'INSERT INTO expense_definitions (id, name, category, default_amount, frequency, property_id, vehicle_id, active, my_share_pct, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              makeId('expdef'),
              name,
              cleanEnum(body.category, VALID_EXPENSE_CATEGORIES, 'overig'),
              cleanNum(body.defaultAmount ?? body.amount, 0, -10000000, 10000000),
              cleanEnum(body.frequency, VALID_EXPENSE_FREQUENCIES, 'maandelijks'),
              cleanId(body.propertyId),
              cleanId(body.vehicleId),
              body.active === false ? 0 : 1,
              cleanNum(body.mySharePct, 100, 0, 100),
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
              'UPDATE properties SET name = ?, property_type = ?, address = ?, estimated_value = ?, financial_regime = ?, monthly_mortgage = ?, my_share_pct = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cleanEnum(body.propertyType, VALID_PROPERTY_TYPES, 'overig'),
              cleanStr(body.address, 200),
              cleanNum(body.estimatedValue, 0, 0, 100000000),
              cleanStr(body.financialRegime, 300),
              cleanNum(body.monthlyMortgage, 0, 0, 1000000),
              cleanNum(body.mySharePct, 100, 0, 100),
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
              cleanNum(body.defaultAmount, 0, 0, 10000000),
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
            const amount = cleanNum(body.amount, 0, 0, 10000000);
            if (!sourceName || amount <= 0) throw new Error('Omschrijving en positief bedrag zijn verplicht.');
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
              'UPDATE savings_products SET name = ?, institution = ?, product_type = ?, initial_balance = ?, current_balance = ?, start_date = ?, notes = ?, ticker = ?, shares = ?, last_price = ?, price_currency = ?, last_price_updated_at = ?, updated_at = ? WHERE id = ?',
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
              'UPDATE expense_definitions SET name = ?, category = ?, default_amount = ?, frequency = ?, property_id = ?, vehicle_id = ?, active = ?, my_share_pct = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cleanEnum(body.category, VALID_EXPENSE_CATEGORIES, 'overig'),
              cleanNum(body.defaultAmount ?? body.amount, 0, -10000000, 10000000),
              cleanEnum(body.frequency, VALID_EXPENSE_FREQUENCIES, 'maandelijks'),
              cleanId(body.propertyId),
              cleanId(body.vehicleId),
              body.active === false ? 0 : 1,
              cleanNum(body.mySharePct, 100, 0, 100),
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
              const amount = cleanNum(e?.amount, 0, 0, 10000000);
              if (!sourceName || amount <= 0) continue;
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

  // --- ACTUAL BUDGET ZIP IMPORT PARSER ---
  app.post(
    '/api/import/actual-budget',
    (req, res, next) => {
      if (process.env.NODE_ENV === 'production') {
        requireAuth(req as AuthenticatedRequest, res, next);
        return;
      }
      next();
    },
    express.raw({ type: ['application/zip', 'application/octet-stream'], limit: '50mb' }),
    (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Geen geldig ZIP-bestand ontvangen.' });
          return;
        }
        const parsed = parseActualBudgetZip(req.body);
        res.json(parsed);
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Kon het Actual Budget ZIP-bestand niet verwerken.',
        });
      }
    },
  );

  app.post('/api/import/actual-budget/ai-interpret', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { budgetName, accounts, categoryGroups } = req.body ?? {};
      if (!Array.isArray(accounts) || !Array.isArray(categoryGroups)) {
        res.status(400).json({ error: 'Ongeldige Actual Budget metadata.' });
        return;
      }
      const workspace = readFullWorkspace(req.account!.id);
      const interpretation = await interpretActualBudgetWithAi(req.account!.id, workspace, {
        budgetName: typeof budgetName === 'string' ? budgetName : 'Actual Budget',
        accounts,
        categoryGroups,
      });
      res.json(interpretation);
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Kon Actual Budget-gegevens niet met AI interpreteren.',
      });
    }
  });

  // --- LUBELOGGER INTEGRATION ---
  app.get('/api/lubelogger/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const settings = getLubeLoggerSettings(req.account!.id);
      res.json(toPublicLubeLoggerSettings(settings));
    } catch {
      res.status(500).json({ error: 'Kon LubeLogger-instellingen niet laden.' });
    }
  });

  app.put('/api/lubelogger/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const updated = saveLubeLoggerSettings(req.account!.id, req.body ?? {});
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Kon LubeLogger-instellingen niet opslaan.',
      });
    }
  });

  app.post('/api/lubelogger/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const mode = req.body?.mode === 'import' ? 'import' : 'preview';
      const rawVehicleIds = req.body?.vehicleIds;
      const selectedIds = Array.isArray(rawVehicleIds)
        ? new Set(rawVehicleIds.filter((x): x is number => typeof x === 'number'))
        : null;
      const data = await fetchLubeLoggerData(accountId);

      if (mode === 'preview') {
        res.json({
          preview: data,
          counts: {
            vehicles: data.vehicles.length,
            fuelLogs: data.fuelLogs.length,
            carExpenses: data.carExpenses.length,
          },
        });
        return;
      }

      const targetVehicles = selectedIds
        ? data.vehicles.filter((v) => selectedIds.has(v.lubeId))
        : data.vehicles;

      const now = new Date().toISOString();
      let addedVehicles = 0;
      let addedFuelLogs = 0;
      let addedExpenses = 0;

      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          const existingVehicles = db
            .prepare('SELECT id, name, license_plate FROM vehicles')
            .all() as { id: string; name: string; license_plate: string }[];

          const vehicleIdByLubeId = new Map<number, string>();

          for (const v of targetVehicles) {
            const plateLower = v.licensePlate.trim().toLowerCase();
            const nameLower = v.name.trim().toLowerCase();
            const match = existingVehicles.find(
              (ev) =>
                (plateLower && ev.license_plate.trim().toLowerCase() === plateLower) ||
                ev.name.trim().toLowerCase() === nameLower,
            );
            if (match) {
              vehicleIdByLubeId.set(v.lubeId, match.id);
            } else {
              const newId = makeId('veh');
              const vehicleFuelOdos = data.fuelLogs
                .filter((f) => f.lubeVehicleId === v.lubeId && f.odometer > 0)
                .map((f) => f.odometer);
              const startOdo =
                vehicleFuelOdos.length > 0 ? Math.min(...vehicleFuelOdos) : 0;
              db.prepare(
                'INSERT INTO vehicles (id, name, license_plate, fuel_type, initial_odometer, purchase_year, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
              ).run(
                newId,
                cleanStr(v.name, 120),
                cleanStr(v.licensePlate, 30),
                cleanEnum(v.fuelType, VALID_FUEL_TYPES, 'benzine'),
                Math.round(cleanNum(startOdo, 0, 0, 5000000)),
                new Date().getFullYear(),
                cleanStr(v.notes, 300),
                now,
                now,
              );
              vehicleIdByLubeId.set(v.lubeId, newId);
              addedVehicles += 1;
            }
          }

          const existingFuel = db
            .prepare('SELECT vehicle_id, date, odometer, amount FROM fuel_logs')
            .all() as { vehicle_id: string; date: string; odometer: number; amount: number }[];
          const fuelKeys = new Set(
            existingFuel.map((f) => `${f.vehicle_id}|${f.date}|${f.odometer}|${f.amount}`),
          );

          const insFuel = db.prepare(
            'INSERT INTO fuel_logs (id, vehicle_id, date, odometer, amount, liters, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          );
          for (const fl of data.fuelLogs) {
            const vehicleId = vehicleIdByLubeId.get(fl.lubeVehicleId);
            if (!vehicleId) continue;
            const date = cleanDate(fl.date);
            const odometer = Math.round(cleanNum(fl.odometer, 0, 0, 5000000));
            const amount = cleanNum(fl.totalCost, 0, 0, 100000);
            const key = `${vehicleId}|${date}|${odometer}|${amount}`;
            if (fuelKeys.has(key)) continue;
            fuelKeys.add(key);
            insFuel.run(
              makeId('fuel'),
              vehicleId,
              date,
              odometer,
              amount,
              cleanNum(fl.liters, 0, 0, 10000),
              cleanStr(fl.notes, 300),
              now,
              now,
            );
            addedFuelLogs += 1;
          }

          const existingExp = db
            .prepare('SELECT date, name, amount FROM expense_entries')
            .all() as { date: string; name: string; amount: number }[];
          const expKeys = new Set(
            existingExp.map((e) => `${e.date}|${e.name.trim().toLowerCase()}|${e.amount}`),
          );

          const insExp = db.prepare(
            'INSERT INTO expense_entries (id, definition_id, name, category, amount, date, property_id, vehicle_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          );
          for (const ce of data.carExpenses) {
            const vehicleId = vehicleIdByLubeId.get(ce.lubeVehicleId) || '';
            const date = cleanDate(ce.date);
            const name = cleanStr(ce.name, 120);
            const amount = cleanNum(ce.amount, 0, 0, 10000000);
            const key = `${date}|${name.toLowerCase()}|${amount}`;
            if (expKeys.has(key)) continue;
            expKeys.add(key);
            insExp.run(
              makeId('exp'),
              '',
              name,
              cleanEnum(ce.category, VALID_EXPENSE_CATEGORIES, 'overig'),
              amount,
              date,
              '',
              vehicleId,
              cleanStr(ce.notes, 300),
              now,
              now,
            );
            addedExpenses += 1;
          }

          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });

      res.json({
        addedVehicles,
        addedFuelLogs,
        addedExpenses,
        totalFetched: {
          vehicles: data.vehicles.length,
          fuelLogs: data.fuelLogs.length,
          carExpenses: data.carExpenses.length,
        },
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Kon geen verbinding maken met LubeLogger.',
      });
    }
  });

  // --- MONTHLY BUDGET & JOINT ACCOUNT ALLOCATION ---
  app.get('/api/workspace/allocation', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const result = withAccountDb(accountId, (db) => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS budget_allocation (
            id TEXT PRIMARY KEY,
            joint_my_amount REAL NOT NULL DEFAULT 0,
            joint_partner_amount REAL NOT NULL DEFAULT 0,
            joint_note TEXT NOT NULL DEFAULT '',
            product_pcts_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL
          );
        `);
        const row = db
          .prepare(
            'SELECT joint_my_amount, joint_partner_amount, joint_note, product_pcts_json FROM budget_allocation WHERE id = ?',
          )
          .get('main') as
          | {
              joint_my_amount: number;
              joint_partner_amount: number;
              joint_note: string;
              product_pcts_json: string;
            }
          | undefined;
        let productPcts: Record<string, number> = {};
        if (row?.product_pcts_json) {
          try {
            productPcts = JSON.parse(row.product_pcts_json);
          } catch {
            productPcts = {};
          }
        }
        return {
          jointMyAmount: Number(row?.joint_my_amount ?? 0),
          jointPartnerAmount: Number(row?.joint_partner_amount ?? 0),
          jointNote: row?.joint_note || '',
          productPcts,
        };
      });
      res.json(result);
    } catch {
      res.status(500).json({ error: 'Kon budgetverdeling niet laden.' });
    }
  });

  app.put('/api/workspace/allocation', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const accountId = req.account!.id;
      const jointMyAmount = cleanNum(req.body?.jointMyAmount, 0, 0, 1000000);
      const jointPartnerAmount = cleanNum(req.body?.jointPartnerAmount, 0, 0, 1000000);
      const jointNote = cleanStr(req.body?.jointNote, 300);
      const rawPcts = req.body?.productPcts;
      const cleanPcts: Record<string, number> = {};
      if (rawPcts && typeof rawPcts === 'object') {
        for (const [k, v] of Object.entries(rawPcts as Record<string, unknown>)) {
          const cid = cleanId(k);
          if (cid) {
            cleanPcts[cid] = cleanNum(v, 0, 0, 100);
          }
        }
      }
      const now = new Date().toISOString();
      withAccountDb(accountId, (db) => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS budget_allocation (
            id TEXT PRIMARY KEY,
            joint_my_amount REAL NOT NULL DEFAULT 0,
            joint_partner_amount REAL NOT NULL DEFAULT 0,
            joint_note TEXT NOT NULL DEFAULT '',
            product_pcts_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL
          );
        `);
        db.prepare(
          `INSERT INTO budget_allocation (id, joint_my_amount, joint_partner_amount, joint_note, product_pcts_json, updated_at)
           VALUES ('main', ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             joint_my_amount = excluded.joint_my_amount,
             joint_partner_amount = excluded.joint_partner_amount,
             joint_note = excluded.joint_note,
             product_pcts_json = excluded.product_pcts_json,
             updated_at = excluded.updated_at`,
        ).run(jointMyAmount, jointPartnerAmount, jointNote, JSON.stringify(cleanPcts), now);
      });
      res.json({
        jointMyAmount,
        jointPartnerAmount,
        jointNote,
        productPcts: cleanPcts,
      });
    } catch {
      res.status(500).json({ error: 'Kon budgetverdeling niet opslaan.' });
    }
  });

  // --- AI ADVISOR SETTINGS & CHAT ---
  app.get('/api/ai/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const settings = getAiSettings(req.account!.id);
      res.json(toPublicAiSettings(settings));
    } catch {
      res.status(500).json({ error: 'Kon AI-instellingen niet laden.' });
    }
  });

  app.put('/api/ai/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const updated = saveAiSettings(req.account!.id, req.body ?? {});
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Kon AI-instellingen niet opslaan.',
      });
    }
  });

  const COLLECTION_TABLE_MAP: Record<string, string> = {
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
  ): { ok: boolean; label: string; workspaceChanged: boolean; navigateTo?: string } {
    const label = action.label || action.type;
    if (action.type === 'navigate' && typeof action.section === 'string') {
      return { ok: true, label, workspaceChanged: false, navigateTo: action.section };
    }

    const now = new Date().toISOString();

    if (action.type === 'update_profile') {
      const currency = cleanStr(action.data?.currency, 6).toUpperCase();
      if (!currency) throw new Error('Ongeldige munteenheid.');
      withAccountDb(accountId, (db) => {
        db.prepare(
          `INSERT INTO profile (id, initialized_defaults, initialized_persons, currency, updated_at)
           VALUES ('main', 1, 1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET currency = excluded.currency, updated_at = excluded.updated_at`,
        ).run(currency, now);
      });
      return { ok: true, label: `Munteenheid gewijzigd naar ${currency}`, workspaceChanged: true };
    }

    if (action.type === 'reset_workspace') {
      withAccountDb(accountId, (db) => {
        db.exec('BEGIN');
        try {
          db.exec(`
            DELETE FROM persons;
            DELETE FROM properties;
            DELETE FROM income_sources;
            DELETE FROM income_entries;
            DELETE FROM savings_products;
            DELETE FROM savings_returns;
            DELETE FROM expense_definitions;
            DELETE FROM expense_entries;
            DELETE FROM vehicles;
            DELETE FROM fuel_logs;
          `);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });
      return { ok: true, label: 'Alle financiële gegevens gewist', workspaceChanged: true };
    }

    if (action.type === 'delete_item') {
      const table = action.collection ? COLLECTION_TABLE_MAP[action.collection] : undefined;
      const id = cleanId(action.id);
      if (!table || !id) throw new Error('Ongeldige collectie of ID voor verwijderen.');
      withAccountDb(accountId, (db) => {
        db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
      });
      return { ok: true, label, workspaceChanged: true };
    }

    if (action.type === 'add_item' || action.type === 'update_item') {
      const col = action.collection || '';
      const d = (action.data ?? {}) as Record<string, unknown>;
      const isUpdate = action.type === 'update_item';
      const id = isUpdate ? cleanId(action.id) : makeId(col.slice(0, 4) || 'item');
      if (isUpdate && !id) throw new Error('Ongeldig item-ID voor bijwerken.');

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
              'UPDATE properties SET name = ?, property_type = ?, address = ?, estimated_value = ?, financial_regime = ?, monthly_mortgage = ?, my_share_pct = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              pType,
              cleanStr(d.address, 200),
              cleanNum(d.estimatedValue, 0, 0, 100000000),
              cleanStr(d.financialRegime, 160),
              cleanNum(d.monthlyMortgage, 0, 0, 1000000),
              cleanNum(d.mySharePct, 100, 0, 100),
              cleanStr(d.notes, 400),
              now,
              id,
            );
          } else {
            db.prepare(
              'INSERT INTO properties (id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, my_share_pct, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              name,
              pType,
              cleanStr(d.address, 200),
              cleanNum(d.estimatedValue, 0, 0, 100000000),
              cleanStr(d.financialRegime, 160),
              cleanNum(d.monthlyMortgage, 0, 0, 1000000),
              cleanNum(d.mySharePct, 100, 0, 100),
              cleanStr(d.notes, 400),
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
              cleanNum(d.defaultAmount, 0, 0, 10000000),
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
              cleanNum(d.defaultAmount, 0, 0, 10000000),
              freq,
              active,
              cleanStr(d.notes, 300),
              now,
              now,
            );
          }
        } else if (col === 'incomeEntries') {
          const sourceName = cleanStr(d.sourceName || d.name, 120) || 'Inkomst';
          const amount = cleanNum(d.amount, 0, 0, 10000000);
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
          if (!name) throw new Error('Naam van spaarproduct is verplicht.');
          const pType = cleanEnum(d.productType, VALID_SAVINGS_TYPES, 'spaarboekje');
          const curBal = cleanNum(d.currentBalance, 0, -10000000, 100000000);
          const initBal = cleanNum(d.initialBalance ?? curBal, curBal, -10000000, 100000000);
          const retRate = cleanNum(d.expectedReturnRate, 1.5, -50, 100);
          const active = d.active === false ? 0 : 1;
          if (isUpdate) {
            db.prepare(
              'UPDATE savings_products SET name = ?, institution = ?, product_type = ?, initial_balance = ?, current_balance = ?, expected_return_rate = ?, active = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(
              name,
              cleanStr(d.institution, 100),
              pType,
              initBal,
              curBal,
              retRate,
              active,
              cleanStr(d.notes, 300),
              now,
              id,
            );
          } else {
            db.prepare(
              'INSERT INTO savings_products (id, name, institution, product_type, initial_balance, current_balance, expected_return_rate, is_market_tracked, ticker_symbol, shares_count, last_quote_price, last_quote_currency, last_quote_date, active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?, ?, ?, ?, ?)',
            ).run(
              id,
              name,
              cleanStr(d.institution, 100),
              pType,
              initBal,
              curBal,
              retRate,
              '',
              'EUR',
              '',
              active,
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
              cleanNum(d.defaultAmount ?? d.amount, 0, 0, 10000000),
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
              cleanNum(d.defaultAmount ?? d.amount, 0, 0, 10000000),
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
          const name = cleanStr(d.name, 120) || 'Uitgave';
          const cat = cleanEnum(d.category, VALID_EXPENSE_CATEGORIES, 'overig');
          const amount = cleanNum(d.amount, 0, 0, 10000000);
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
          const odo = Math.round(cleanNum(d.currentOdometer ?? d.initialOdometer, 0, 0, 5000000));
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
          if (!vehicleId) throw new Error('Voertuig-ID is verplicht voor tankbeurt.');
          const cost = cleanNum(d.totalCost ?? d.amount, 0, 0, 100000);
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
        } else if (col === 'savingsReturns') {
          const productId = cleanId(d.productId);
          if (!productId) throw new Error('Product-ID is verplicht voor spaarboeking.');
          const rType = cleanEnum(d.returnType, VALID_SAVINGS_RETURN_TYPES, 'storting');
          const amount = cleanNum(d.amount, 0, -10000000, 10000000);
          if (isUpdate) {
            db.prepare(
              'UPDATE savings_returns SET product_id = ?, return_type = ?, amount = ?, date = ?, notes = ?, updated_at = ? WHERE id = ?',
            ).run(productId, rType, amount, cleanDate(d.date), cleanStr(d.notes, 300), now, id);
          } else {
            db.prepare(
              'INSERT INTO savings_returns (id, product_id, return_type, amount, date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            ).run(id, productId, rType, amount, cleanDate(d.date), cleanStr(d.notes, 300), now, now);
          }
        } else {
          throw new Error(`Onbekende collectie: ${col}`);
        }
      });

      return { ok: true, label, workspaceChanged: true };
    }

    throw new Error(`Niet-ondersteunde AI-actie: ${action.type}`);
  }

  app.post('/api/ai/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { messages, activeSection } = req.body ?? {};
      if (!Array.isArray(messages)) {
        res.status(400).json({ error: 'Ongeldig berichtenformaat.' });
        return;
      }
      const accountId = req.account!.id;
      const workspace = readFullWorkspace(accountId);
      const result = await runAiChat(
        accountId,
        workspace,
        messages,
        typeof activeSection === 'string' ? activeSection : undefined,
      );

      const executedActions: string[] = [];
      const pendingActions: AiAction[] = [];
      const actionErrors: string[] = [];
      let workspaceChanged = false;
      let navigateTo: string | undefined;

      for (const action of result.actions) {
        if (action.type === 'delete_item' || action.type === 'reset_workspace') {
          pendingActions.push(action);
          continue;
        }
        try {
          const exec = executeSingleAiAction(accountId, action);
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
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'AI-analyse mislukt.',
      });
    }
  });

  app.post('/api/ai/execute', requireAuth, (req: AuthenticatedRequest, res) => {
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

  app.post('/api/ai/insight', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const activeSection =
        typeof req.body?.activeSection === 'string' ? req.body.activeSection : 'dashboard';
      const workspace = readFullWorkspace(req.account!.id);
      const insight = await generateSectionInsight(req.account!.id, workspace, activeSection);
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
  app.listen(port, '0.0.0.0', () => {
    console.log(`VermogenBeheer server actief op http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Server opstartfout:', err);
  process.exit(1);
});

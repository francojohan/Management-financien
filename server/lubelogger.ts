import { withAccountDb } from './db.ts';

export interface LubeLoggerSettings {
  baseUrl: string;
  apiKey: string;
  updatedAt: string;
}

export interface PublicLubeLoggerSettings {
  baseUrl: string;
  hasApiKey: boolean;
}

export interface LubeLoggerParsedVehicle {
  lubeId: number;
  name: string;
  licensePlate: string;
  fuelType: 'benzine' | 'diesel' | 'hybride' | 'elektrisch' | 'lpg_cng';
  currentOdometer: number;
  notes: string;
}

export interface LubeLoggerParsedFuel {
  lubeVehicleId: number;
  vehicleName: string;
  date: string;
  odometer: number;
  liters: number;
  totalCost: number;
  notes: string;
}

export interface LubeLoggerParsedExpense {
  lubeVehicleId: number;
  vehicleName: string;
  category: 'onderhoud' | 'herstelling' | 'rijbelasting' | 'overig';
  name: string;
  amount: number;
  date: string;
  notes: string;
}

export interface LubeLoggerSyncPreview {
  vehicles: LubeLoggerParsedVehicle[];
  fuelLogs: LubeLoggerParsedFuel[];
  carExpenses: LubeLoggerParsedExpense[];
}

function ensureLubeLoggerTable(accountId: string): void {
  withAccountDb(accountId, (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS lubelogger_settings (
        id TEXT PRIMARY KEY,
        base_url TEXT NOT NULL DEFAULT '',
        api_key TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `);
  });
}

export function getLubeLoggerSettings(accountId: string): LubeLoggerSettings {
  ensureLubeLoggerTable(accountId);
  return withAccountDb(accountId, (db) => {
    const row = db
      .prepare('SELECT base_url, api_key, updated_at FROM lubelogger_settings WHERE id = ?')
      .get('main') as { base_url: string; api_key: string; updated_at: string } | undefined;

    return {
      baseUrl: row?.base_url || '',
      apiKey: row?.api_key || '',
      updatedAt: row?.updated_at || new Date().toISOString(),
    };
  });
}

export function toPublicLubeLoggerSettings(s: LubeLoggerSettings): PublicLubeLoggerSettings {
  return {
    baseUrl: s.baseUrl,
    hasApiKey: Boolean(s.apiKey),
  };
}

export function saveLubeLoggerSettings(
  accountId: string,
  input: { baseUrl?: unknown; apiKey?: unknown; clearApiKey?: unknown },
): PublicLubeLoggerSettings {
  ensureLubeLoggerTable(accountId);
  const existing = getLubeLoggerSettings(accountId);

  let baseUrl = existing.baseUrl;
  if (typeof input.baseUrl === 'string') {
    const trimmed = input.baseUrl.trim().replace(/\/+$/, '');
    if (!trimmed) {
      baseUrl = '';
    } else {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error('Ongeldige LubeLogger URL.');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('LubeLogger URL moet beginnen met http:// of https://.');
      }
      baseUrl = parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
  }

  let apiKey = existing.apiKey;
  if (input.clearApiKey === true) {
    apiKey = '';
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    apiKey = input.apiKey.trim().slice(0, 300);
  }

  const now = new Date().toISOString();
  withAccountDb(accountId, (db) => {
    db.prepare(
      `INSERT INTO lubelogger_settings (id, base_url, api_key, updated_at)
       VALUES ('main', ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         base_url = excluded.base_url,
         api_key = excluded.api_key,
         updated_at = excluded.updated_at`,
    ).run(baseUrl, apiKey, now);
  });

  return toPublicLubeLoggerSettings(getLubeLoggerSettings(accountId));
}

function parseLubeNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val !== 'string') return 0;
  let cleaned = val.trim().replace(/[^\d.,-]/g, '');
  if (!cleaned) return 0;
  // Handle European comma decimals (e.g. "1.234,56" or "65,40")
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    cleaned = cleaned.replace(',', '.');
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseLubeDate(val: unknown): string {
  if (typeof val !== 'string') return new Date().toISOString().slice(0, 10);
  const s = val.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, a, b, yyyy] = dmy;
    const p1 = Number(a);
    const p2 = Number(b);
    // Prefer DD/MM/YYYY when p2 <= 12 and p1 > 12 or default European format
    const day = p2 > 12 ? p2 : p1;
    const month = p2 > 12 ? p1 : p2;
    return `${yyyy}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

async function lubeFetchJson<T>(baseUrl: string, apiKey: string, endpoint: string): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'culture-invariant': 'true',
  };
  if (apiKey) {
    headers['X-Api-Key'] = apiKey;
  }

  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('LubeLogger weigerde toegang (controleer uw API-sleutel).');
  }
  if (!res.ok) {
    throw new Error(`LubeLogger gaf status ${res.status} op ${endpoint}.`);
  }
  return (await res.json()) as T;
}

interface RawLubeVehicleInfo {
  vehicleData?: {
    id?: number;
    year?: number;
    make?: string;
    model?: string;
    licensePlate?: string;
    isElectric?: boolean;
    isDiesel?: boolean;
  };
  id?: number;
  year?: number;
  make?: string;
  model?: string;
  licensePlate?: string;
  isElectric?: boolean;
  isDiesel?: boolean;
  lastReportedOdometer?: unknown;
}

interface RawLubeRecord {
  date?: unknown;
  odometer?: unknown;
  mileage?: unknown;
  fuelConsumed?: unknown;
  cost?: unknown;
  description?: unknown;
  notes?: unknown;
}

export async function fetchLubeLoggerData(accountId: string): Promise<LubeLoggerSyncPreview> {
  const settings = getLubeLoggerSettings(accountId);
  if (!settings.baseUrl) {
    throw new Error('Stel eerst uw LubeLogger URL in.');
  }

  let rawInfoList: RawLubeVehicleInfo[];
  try {
    rawInfoList = await lubeFetchJson<RawLubeVehicleInfo[]>(
      settings.baseUrl,
      settings.apiKey,
      '/api/vehicle/info',
    );
  } catch {
    // Fallback to /api/vehicles if /api/vehicle/info is unavailable
    rawInfoList = await lubeFetchJson<RawLubeVehicleInfo[]>(
      settings.baseUrl,
      settings.apiKey,
      '/api/vehicles',
    );
  }

  if (!Array.isArray(rawInfoList) || rawInfoList.length === 0) {
    return { vehicles: [], fuelLogs: [], carExpenses: [] };
  }

  const vehicles: LubeLoggerParsedVehicle[] = [];
  const fuelLogs: LubeLoggerParsedFuel[] = [];
  const carExpenses: LubeLoggerParsedExpense[] = [];

  for (const item of rawInfoList) {
    const v = item.vehicleData ?? item;
    const lubeId = typeof v.id === 'number' ? v.id : 0;
    if (!lubeId) continue;

    const name = [v.year, v.make, v.model].filter(Boolean).join(' ').trim() || `Voertuig #${lubeId}`;
    const fuelType: LubeLoggerParsedVehicle['fuelType'] = v.isElectric
      ? 'elektrisch'
      : v.isDiesel
        ? 'diesel'
        : 'benzine';
    const currentOdometer = Math.round(parseLubeNumber(item.lastReportedOdometer));

    vehicles.push({
      lubeId,
      name,
      licensePlate: (v.licensePlate || '').trim(),
      fuelType,
      currentOdometer,
      notes: `Gesynchroniseerd vanuit LubeLogger (ID ${lubeId})`,
    });

    // Fetch gas/fuel records
    try {
      const gasRows = await lubeFetchJson<RawLubeRecord[]>(
        settings.baseUrl,
        settings.apiKey,
        `/api/vehicle/gasrecords?vehicleId=${lubeId}`,
      );
      if (Array.isArray(gasRows)) {
        for (const g of gasRows) {
          const totalCost = Math.round(parseLubeNumber(g.cost) * 100) / 100;
          if (totalCost <= 0) continue;
          fuelLogs.push({
            lubeVehicleId: lubeId,
            vehicleName: name,
            date: parseLubeDate(g.date),
            odometer: Math.round(parseLubeNumber(g.odometer ?? g.mileage)),
            liters: Math.round(parseLubeNumber(g.fuelConsumed) * 100) / 100,
            totalCost,
            notes: typeof g.notes === 'string' ? g.notes.trim().slice(0, 300) : '',
          });
        }
      }
    } catch {
      // skip if gasrecords unavailable
    }

    // Fetch service, repair, tax, and upgrade records
    const expenseSources: Array<{
      endpoint: string;
      category: LubeLoggerParsedExpense['category'];
      fallbackName: string;
    }> = [
      { endpoint: 'servicerecords', category: 'onderhoud', fallbackName: 'Onderhoud' },
      { endpoint: 'repairrecords', category: 'herstelling', fallbackName: 'Herstelling' },
      { endpoint: 'taxrecords', category: 'rijbelasting', fallbackName: 'Rijbelasting' },
      { endpoint: 'upgraderecords', category: 'overig', fallbackName: 'Voertuig-upgrade' },
    ];

    for (const src of expenseSources) {
      try {
        const recs = await lubeFetchJson<RawLubeRecord[]>(
          settings.baseUrl,
          settings.apiKey,
          `/api/vehicle/${src.endpoint}?vehicleId=${lubeId}`,
        );
        if (!Array.isArray(recs)) continue;
        for (const r of recs) {
          const amount = Math.round(parseLubeNumber(r.cost) * 100) / 100;
          if (amount <= 0) continue;
          const desc =
            typeof r.description === 'string' && r.description.trim()
              ? r.description.trim()
              : src.fallbackName;
          carExpenses.push({
            lubeVehicleId: lubeId,
            vehicleName: name,
            category: src.category,
            name: `${name}: ${desc}`.slice(0, 120),
            amount,
            date: parseLubeDate(r.date),
            notes: typeof r.notes === 'string' ? r.notes.trim().slice(0, 300) : '',
          });
        }
      } catch {
        // skip unsupported record type
      }
    }
  }

  return { vehicles, fuelLogs, carExpenses };
}

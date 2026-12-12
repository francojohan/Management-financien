import type { FinanceContextValue } from '../context/FinanceTypes';
import type {
  AppSection,
  ExpenseCategory,
  ExpenseFrequency,
  Frequency,
  FuelType,
  IncomeCategory,
  InvestmentAssetClass,
  PropertyType,
  SavingsProductType,
  SavingsReturnType,
} from '../types/finance';
import { getTodayISO, sanitizeDate, sanitizeString } from './formatters';

export type AiProviderType = 'gemini' | 'ollama';

export interface PublicAiStatus {
  provider: AiProviderType;
  model: string;
  configured: boolean;
}

export interface AiAction {
  type: 'add_item' | 'update_item' | 'delete_item' | 'navigate';
  collection?: string;
  id?: string;
  data?: Record<string, unknown>;
  section?: string;
  label?: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatApiResponse {
  reply: string;
  provider: AiProviderType;
  model: string;
  executedActions?: string[];
  pendingActions?: AiAction[];
  actionErrors?: string[];
  clientActions?: AiAction[];
  workspaceChanged?: boolean;
  navigateTo?: string;
}

export interface SectionInsightResponse {
  summary: string;
  suggestions: string[];
  provider: AiProviderType;
  model: string;
  disclaimer: string;
}

export const AI_DISCLAIMER =
  'Informatieve AI-analyse — geen gereglementeerd financieel, fiscaal of juridisch advies.';

const VALID_SECTIONS = new Set<AppSection>([
  'dashboard',
  'inkomsten',
  'vastgoed',
  'sparen',
  'beleggen',
  'uitgaven',
  'autos',
  'import',
]);

const VALID_PROPERTY_TYPES = new Set<PropertyType>([
  'hoofdwoning',
  'verhuurd',
  'tweede_verblijf',
  'overig',
]);

const VALID_INCOME_CATEGORIES = new Set<IncomeCategory>([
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

const VALID_FREQUENCIES = new Set<Frequency>([
  'maandelijks',
  'driemaandelijks',
  'jaarlijks',
  'eenmalig',
]);

const VALID_EXPENSE_FREQUENCIES = new Set<ExpenseFrequency>([
  'maandelijks',
  'driemaandelijks',
  'jaarlijks',
  'variabel',
]);

const VALID_EXPENSE_CATEGORIES = new Set<ExpenseCategory>([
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

const VALID_SAVINGS_TYPES = new Set<SavingsProductType>([
  'spaarboekje',
  'termijnrekening',
  'pensioensparen',
  'belegging',
  'overig',
]);

const VALID_SAVINGS_RETURN_TYPES = new Set<SavingsReturnType>([
  'kwartaalrendement',
  'jaarafrekening',
  'storting',
  'opname',
]);

const VALID_ASSET_CLASSES = new Set<InvestmentAssetClass>([
  'etf',
  'etc',
  'aandeel',
  'obligatie',
  'fonds',
  'cash',
  'crypto',
  '',
]);

const VALID_FUEL_TYPES = new Set<FuelType>([
  'benzine',
  'diesel',
  'hybride',
  'elektrisch',
  'lpg_cng',
]);

function pickEnum<T extends string>(raw: unknown, allowed: Set<T>, fallback: T): T {
  return typeof raw === 'string' && allowed.has(raw as T) ? (raw as T) : fallback;
}

function pickNum(raw: unknown, fallback = 0): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function buildClientWorkspaceSnapshot(ctx: FinanceContextValue) {
  return {
    profile: ctx.profile
      ? {
          currency: ctx.profile.currency,
          initializedDefaults: ctx.profile.initializedDefaults,
          initializedPersons: ctx.profile.initializedPersons,
        }
      : { currency: 'EUR' },
    persons: ctx.persons.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
    })),
    properties: ctx.properties.map((p) => ({
      id: p.id,
      name: p.name,
      propertyType: p.propertyType,
      address: p.address,
      estimatedValue: p.estimatedValue,
      financialRegime: p.financialRegime,
      monthlyMortgage: p.monthlyMortgage,
    })),
    incomeSources: ctx.incomeSources.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      defaultAmount: s.defaultAmount,
      frequency: s.frequency,
      active: s.active,
    })),
    incomeEntries: ctx.incomeEntries.slice(0, 400).map((e) => ({
      id: e.id,
      category: e.category || 'diverse',
      sourceName: e.sourceName,
      amount: e.amount,
      date: e.date,
    })),
    savingsProducts: ctx.savingsProducts.map((s) => ({
      id: s.id,
      name: s.name,
      institution: s.institution,
      productType: s.productType,
      initialBalance: s.initialBalance,
      currentBalance: s.currentBalance,
      startDate: s.startDate,
      ticker: s.ticker,
      isin: s.isin,
      shares: s.shares,
      costBasis: s.costBasis,
      expectedReturnPct: s.expectedReturnPct,
      volatilityPct: s.volatilityPct,
      terPct: s.terPct,
      assetClass: s.assetClass,
    })),
    savingsReturns: ctx.savingsReturns.slice(0, 400).map((r) => ({
      id: r.id,
      productId: r.productId,
      entryType: r.entryType,
      date: r.date,
      amount: r.amount,
      balanceAfter: r.balanceAfter,
    })),
    expenseDefinitions: ctx.expenseDefinitions.map((d) => ({
      id: d.id,
      name: d.name,
      category: d.category,
      defaultAmount: d.defaultAmount,
      frequency: d.frequency,
      active: d.active,
    })),
    expenseEntries: ctx.expenseEntries.slice(0, 400).map((e) => ({
      id: e.id,
      name: e.name,
      category: e.category,
      amount: e.amount,
      date: e.date,
    })),
    vehicles: ctx.vehicles.map((v) => ({
      id: v.id,
      name: v.name,
      licensePlate: v.licensePlate,
      fuelType: v.fuelType,
      initialOdometer: v.initialOdometer,
    })),
    fuelLogs: ctx.fuelLogs.slice(0, 400).map((f) => ({
      id: f.id,
      vehicleId: f.vehicleId,
      date: f.date,
      odometer: f.odometer,
      amount: f.amount,
      liters: f.liters,
    })),
  };
}

export async function fetchAiStatus(): Promise<PublicAiStatus> {
  const res = await fetch('/api/ai/status');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Kon AI-status niet ophalen.');
  }
  return data as PublicAiStatus;
}

export async function sendAiChatRequest(
  ctx: FinanceContextValue,
  messages: AiChatMessage[],
  activeSection: AppSection,
  options?: { readOnly?: boolean },
): Promise<AiChatApiResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...ctx.getAuthHeaders(),
  };

  const payload: Record<string, unknown> = {
    messages,
    activeSection,
    ...(options?.readOnly ? { readOnly: true } : {}),
  };
  if (ctx.authMode === 'firebase') {
    payload.workspace = buildClientWorkspaceSnapshot(ctx);
  }

  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'AI-aanvraag mislukt.');
  }
  return data as AiChatApiResponse;
}

export async function sendAiInsightRequest(
  ctx: FinanceContextValue,
  activeSection: AppSection,
): Promise<SectionInsightResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...ctx.getAuthHeaders(),
  };

  const payload: Record<string, unknown> = {
    activeSection,
  };
  if (ctx.authMode === 'firebase') {
    payload.workspace = buildClientWorkspaceSnapshot(ctx);
  }

  const res = await fetch('/api/ai/insight', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof data?.error === 'string' ? data.error : 'Kon geen AI-inzicht ophalen.',
    );
  }
  return data as SectionInsightResponse;
}

/**
 * Executes an AI action on the client via Firestore (Firebase mode)
 * or calls `/api/ai/execute` (Standalone SQLite mode).
 */
export async function executeAiActionForCurrentMode(
  ctx: FinanceContextValue,
  action: AiAction,
  onNavigate?: (section: AppSection) => void,
): Promise<{ label: string; navigateTo?: AppSection; workspaceChanged: boolean }> {
  if (action.type === 'navigate') {
    const rawSec = String(action.section || '') as AppSection;
    if (!VALID_SECTIONS.has(rawSec)) {
      throw new Error(`Onbekende sectie: ${action.section || ''}`);
    }
    if (onNavigate) onNavigate(rawSec);
    return {
      label: action.label || `Genavigeerd naar ${rawSec}`,
      navigateTo: rawSec,
      workspaceChanged: false,
    };
  }

  if (ctx.authMode === 'standalone') {
    const res = await fetch('/api/ai/execute', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...ctx.getAuthHeaders(),
      },
      body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(typeof data?.error === 'string' ? data.error : 'Uitvoeren mislukt.');
    }
    if (data.workspaceChanged) {
      await ctx.refreshWorkspace();
    }
    return {
      label: typeof data.label === 'string' ? data.label : action.label || 'Actie uitgevoerd',
      workspaceChanged: Boolean(data.workspaceChanged),
    };
  }

  // Firebase mode: execute directly via Firestore-backed context mutations
  return executeFirebaseClientAction(ctx, action);
}

async function executeFirebaseClientAction(
  ctx: FinanceContextValue,
  action: AiAction,
): Promise<{ label: string; workspaceChanged: boolean }> {
  const col = String(action.collection || '');
  const d = action.data || {};
  const today = getTodayISO();

  if (action.type === 'delete_item') {
    const id = String(action.id || '').trim();
    if (!id) throw new Error('Item-ID ontbreekt om te verwijderen.');

    switch (col) {
      case 'persons':
        await ctx.deletePerson(id);
        break;
      case 'properties':
        await ctx.deleteProperty(id);
        break;
      case 'incomeSources':
        await ctx.deleteIncomeSource(id);
        break;
      case 'incomeEntries':
        await ctx.deleteIncomeEntry(id);
        break;
      case 'savingsProducts':
        await ctx.deleteSavingsProduct(id);
        break;
      case 'savingsReturns':
        await ctx.deleteSavingsReturn(id);
        break;
      case 'expenseDefinitions':
        await ctx.deleteExpenseDefinition(id);
        break;
      case 'expenseEntries':
        await ctx.deleteExpenseEntry(id);
        break;
      case 'vehicles':
        await ctx.deleteVehicle(id);
        break;
      case 'fuelLogs':
        await ctx.deleteFuelLog(id);
        break;
      default:
        throw new Error(`Onbekende collectie: ${col}`);
    }
    return { label: action.label || `Item uit ${col} verwijderd`, workspaceChanged: true };
  }

  if (action.type === 'add_item' || action.type === 'update_item') {
    const isUpdate = action.type === 'update_item';
    const id = String(action.id || '').trim();
    if (isUpdate && !id) {
      throw new Error('Item-ID ontbreekt om bij te werken.');
    }

    if (col === 'persons') {
      const existing = isUpdate ? ctx.persons.find((p) => p.id === id) : undefined;
      const name = sanitizeString(String(d.name ?? existing?.name ?? ''), 80);
      if (!name) throw new Error('Naam is verplicht voor een persoon.');
      const input = {
        name,
        role: sanitizeString(String(d.role ?? existing?.role ?? 'Gezinslid'), 60) || 'Gezinslid',
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
      };
      if (isUpdate) await ctx.updatePerson(id, input);
      else await ctx.addPerson(input);
    } else if (col === 'properties') {
      const existing = isUpdate ? ctx.properties.find((p) => p.id === id) : undefined;
      const name = sanitizeString(String(d.name ?? existing?.name ?? ''), 120);
      if (!name) throw new Error('Naam is verplicht voor vastgoed.');
      const input = {
        name,
        propertyType: pickEnum(
          d.propertyType ?? existing?.propertyType,
          VALID_PROPERTY_TYPES,
          'hoofdwoning',
        ),
        address: sanitizeString(String(d.address ?? existing?.address ?? ''), 200),
        estimatedValue: Math.max(0, pickNum(d.estimatedValue ?? existing?.estimatedValue, 0)),
        financialRegime: sanitizeString(
          String(d.financialRegime ?? existing?.financialRegime ?? ''),
          240,
        ),
        monthlyMortgage: Math.max(0, pickNum(d.monthlyMortgage ?? existing?.monthlyMortgage, 0)),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 600),
      };
      if (isUpdate) await ctx.updateProperty(id, input);
      else await ctx.addProperty(input);
    } else if (col === 'incomeSources') {
      const existing = isUpdate ? ctx.incomeSources.find((s) => s.id === id) : undefined;
      const name = sanitizeString(String(d.name ?? existing?.name ?? ''), 120);
      if (!name) throw new Error('Naam is verplicht voor een inkomstenbron.');
      const input = {
        propertyId: String(d.propertyId ?? existing?.propertyId ?? ''),
        personId: String(d.personId ?? existing?.personId ?? ''),
        name,
        category: pickEnum(d.category ?? existing?.category, VALID_INCOME_CATEGORIES, 'loon'),
        defaultAmount: Math.min(
          10000000,
          Math.max(-10000000, Math.round(pickNum(d.defaultAmount ?? existing?.defaultAmount, 0) * 100) / 100),
        ),
        frequency: pickEnum(d.frequency ?? existing?.frequency, VALID_FREQUENCIES, 'maandelijks'),
        active: d.active === undefined ? (existing?.active ?? true) : Boolean(d.active),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
      };
      if (isUpdate) await ctx.updateIncomeSource(id, input);
      else await ctx.addIncomeSource(input);
    } else if (col === 'incomeEntries') {
      const existing = isUpdate ? ctx.incomeEntries.find((e) => e.id === id) : undefined;
      const sourceName = sanitizeString(
        String(d.sourceName ?? d.name ?? existing?.sourceName ?? ''),
        120,
      );
      const amount = Math.min(
        10000000,
        Math.max(-10000000, Math.round(pickNum(d.amount ?? existing?.amount, 0) * 100) / 100),
      );
      if (!sourceName || amount === 0) {
        throw new Error('Bronnaam en bedrag ongelijk aan 0 zijn verplicht voor een inkomst.');
      }
      const input = {
        propertyId: String(d.propertyId ?? existing?.propertyId ?? ''),
        personId: String(d.personId ?? existing?.personId ?? ''),
        category: pickEnum(d.category ?? existing?.category, VALID_INCOME_CATEGORIES, 'diverse'),
        sourceId: String(d.sourceId ?? existing?.sourceId ?? ''),
        sourceName,
        amount,
        date: sanitizeDate(String(d.date ?? existing?.date ?? today)),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
      };
      if (isUpdate) await ctx.updateIncomeEntry(id, input);
      else await ctx.addIncomeEntry(input);
    } else if (col === 'savingsProducts') {
      const existing = isUpdate ? ctx.savingsProducts.find((s) => s.id === id) : undefined;
      const name = sanitizeString(String(d.name ?? existing?.name ?? ''), 120);
      if (!name) throw new Error('Naam is verplicht voor spaar- of beleggingsproduct.');
      const curBal = Math.max(0, pickNum(d.currentBalance ?? existing?.currentBalance, 0));
      const initBal = Math.max(
        0,
        pickNum(d.initialBalance ?? existing?.initialBalance, curBal),
      );
      const productType = pickEnum(
        d.productType ?? existing?.productType,
        VALID_SAVINGS_TYPES,
        'spaarboekje',
      );
      const input = {
        name,
        institution: sanitizeString(String(d.institution ?? existing?.institution ?? ''), 120),
        productType,
        initialBalance: initBal,
        currentBalance: curBal,
        startDate: sanitizeDate(String(d.startDate ?? existing?.startDate ?? today)),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 400),
        ticker: String(d.ticker ?? existing?.ticker ?? ''),
        shares: Math.max(0, pickNum(d.shares ?? existing?.shares, 0)),
        lastPrice: Math.max(0, pickNum(d.lastPrice ?? existing?.lastPrice, 0)),
        priceCurrency: String(d.priceCurrency ?? existing?.priceCurrency ?? ''),
        lastPriceUpdatedAt: String(d.lastPriceUpdatedAt ?? existing?.lastPriceUpdatedAt ?? ''),
        isin: String(d.isin ?? existing?.isin ?? ''),
        costBasis: Math.max(0, pickNum(d.costBasis ?? existing?.costBasis, 0)),
        expectedReturnPct: pickNum(d.expectedReturnPct ?? existing?.expectedReturnPct, 0),
        volatilityPct: Math.max(0, pickNum(d.volatilityPct ?? existing?.volatilityPct, 0)),
        dividendYieldPct: Math.max(0, pickNum(d.dividendYieldPct ?? existing?.dividendYieldPct, 0)),
        terPct: Math.max(0, pickNum(d.terPct ?? existing?.terPct, 0)),
        assetClass: pickEnum(d.assetClass ?? existing?.assetClass, VALID_ASSET_CLASSES, ''),
      };
      if (isUpdate) await ctx.updateSavingsProduct(id, input);
      else await ctx.addSavingsProduct(input);
    } else if (col === 'savingsReturns') {
      const existing = isUpdate ? ctx.savingsReturns.find((r) => r.id === id) : undefined;
      const productId = String(d.productId ?? existing?.productId ?? '').trim();
      if (!productId) throw new Error('Product-ID is verplicht voor een spaarboeking.');
      const dateStr = sanitizeDate(String(d.date ?? existing?.date ?? today));
      const entryType = pickEnum(
        d.entryType ?? existing?.entryType,
        VALID_SAVINGS_RETURN_TYPES,
        'storting',
      );
      const input = {
        productId,
        entryType,
        year: Math.round(
          pickNum(d.year ?? existing?.year, Number(dateStr.slice(0, 4)) || new Date().getFullYear()),
        ),
        quarter:
          entryType === 'kwartaalrendement'
            ? Math.min(4, Math.max(1, Math.round(pickNum(d.quarter ?? existing?.quarter, 1))))
            : 0,
        date: dateStr,
        amount: pickNum(d.amount ?? existing?.amount, 0),
        balanceAfter: Math.max(0, pickNum(d.balanceAfter ?? existing?.balanceAfter, 0)),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
        updateProductBalance: d.balanceAfter !== undefined,
      };
      if (isUpdate) await ctx.updateSavingsReturn(id, input);
      else await ctx.addSavingsReturn(input);
    } else if (col === 'expenseDefinitions') {
      const existing = isUpdate ? ctx.expenseDefinitions.find((e) => e.id === id) : undefined;
      const name = sanitizeString(String(d.name ?? existing?.name ?? ''), 120);
      if (!name) throw new Error('Naam is verplicht voor een vast uitgave-profiel.');
      const input = {
        name,
        category: pickEnum(d.category ?? existing?.category, VALID_EXPENSE_CATEGORIES, 'overig'),
        defaultAmount: pickNum(d.defaultAmount ?? existing?.defaultAmount, 0),
        frequency: pickEnum(
          d.frequency ?? existing?.frequency,
          VALID_EXPENSE_FREQUENCIES,
          'maandelijks',
        ),
        propertyId: String(d.propertyId ?? existing?.propertyId ?? ''),
        vehicleId: String(d.vehicleId ?? existing?.vehicleId ?? ''),
        active: d.active === undefined ? (existing?.active ?? true) : Boolean(d.active),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
      };
      if (isUpdate) await ctx.updateExpenseDefinition(id, input);
      else await ctx.addExpenseDefinition(input);
    } else if (col === 'expenseEntries') {
      const existing = isUpdate ? ctx.expenseEntries.find((e) => e.id === id) : undefined;
      const name = sanitizeString(String(d.name ?? existing?.name ?? ''), 120);
      const amount = pickNum(d.amount ?? existing?.amount, 0);
      if (!name || amount === 0) {
        throw new Error('Naam en bedrag ongelijk aan 0 zijn verplicht voor een uitgave.');
      }
      const input = {
        definitionId: String(d.definitionId ?? existing?.definitionId ?? ''),
        name,
        category: pickEnum(d.category ?? existing?.category, VALID_EXPENSE_CATEGORIES, 'overig'),
        amount,
        date: sanitizeDate(String(d.date ?? existing?.date ?? today)),
        propertyId: String(d.propertyId ?? existing?.propertyId ?? ''),
        vehicleId: String(d.vehicleId ?? existing?.vehicleId ?? ''),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
      };
      if (isUpdate) await ctx.updateExpenseEntry(id, input);
      else await ctx.addExpenseEntry(input);
    } else if (col === 'vehicles') {
      const existing = isUpdate ? ctx.vehicles.find((v) => v.id === id) : undefined;
      const name = sanitizeString(String(d.name ?? existing?.name ?? ''), 120);
      if (!name) throw new Error('Naam van voertuig is verplicht.');
      const input = {
        name,
        licensePlate: sanitizeString(String(d.licensePlate ?? existing?.licensePlate ?? ''), 30),
        fuelType: pickEnum(d.fuelType ?? existing?.fuelType, VALID_FUEL_TYPES, 'benzine'),
        initialOdometer: Math.max(
          0,
          Math.round(pickNum(d.initialOdometer ?? d.currentOdometer ?? existing?.initialOdometer, 0)),
        ),
        purchaseYear: Math.round(
          pickNum(d.purchaseYear ?? existing?.purchaseYear, new Date().getFullYear()),
        ),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
      };
      if (isUpdate) await ctx.updateVehicle(id, input);
      else await ctx.addVehicle(input);
    } else if (col === 'fuelLogs') {
      const existing = isUpdate ? ctx.fuelLogs.find((f) => f.id === id) : undefined;
      const vehicleId = String(d.vehicleId ?? existing?.vehicleId ?? '').trim();
      const amount = pickNum(d.amount ?? d.totalCost ?? existing?.amount, 0);
      if (!vehicleId || amount <= 0) {
        throw new Error('Voertuig-ID en positief tankbedrag zijn verplicht.');
      }
      const input = {
        vehicleId,
        date: sanitizeDate(String(d.date ?? existing?.date ?? today)),
        odometer: Math.max(0, Math.round(pickNum(d.odometer ?? existing?.odometer, 0))),
        amount,
        liters: Math.max(0, pickNum(d.liters ?? existing?.liters, 0)),
        notes: sanitizeString(String(d.notes ?? existing?.notes ?? ''), 300),
      };
      if (isUpdate) await ctx.updateFuelLog(id, input);
      else await ctx.addFuelLog(input);
    } else {
      throw new Error(`Onbekende collectie: ${col}`);
    }

    return {
      label: action.label || `${isUpdate ? 'Bijgewerkt' : 'Toegevoegd'} in ${col}`,
      workspaceChanged: true,
    };
  }

  throw new Error(`Niet-ondersteunde AI-actie: ${action.type}`);
}

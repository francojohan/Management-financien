import { GoogleGenAI, Type } from '@google/genai';

export type AiProviderType = 'gemini' | 'ollama';

export interface PublicAiStatus {
  provider: AiProviderType;
  model: string;
  configured: boolean;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type AiActionType =
  | 'add_item'
  | 'update_item'
  | 'delete_item'
  | 'navigate';

export interface AiAction {
  type: AiActionType;
  collection?: string;
  id?: string;
  data?: Record<string, unknown>;
  section?: string;
  label?: string;
}

export interface WorkspaceLike {
  profile: {
    currency: string;
    initializedDefaults?: boolean;
    initializedPersons?: boolean;
  } | null;
  persons: Array<{
    id: string;
    name: string;
    role: string;
  }>;
  properties: Array<{
    id: string;
    name: string;
    propertyType: string;
    address: string;
    estimatedValue: number;
    financialRegime: string;
    monthlyMortgage: number;
  }>;
  incomeSources: Array<{
    id: string;
    name: string;
    category: string;
    defaultAmount: number;
    frequency: string;
    active: boolean;
  }>;
  incomeEntries: Array<{
    id: string;
    category: string;
    sourceName: string;
    amount: number;
    date: string;
  }>;
  savingsProducts: Array<{
    id: string;
    name: string;
    institution: string;
    productType: string;
    initialBalance: number;
    currentBalance: number;
    startDate: string;
    ticker?: string;
    isin?: string;
    shares?: number;
    costBasis?: number;
    expectedReturnPct?: number;
    volatilityPct?: number;
    terPct?: number;
    assetClass?: string;
  }>;
  savingsReturns: Array<{
    id: string;
    entryType: string;
    amount: number;
    date: string;
  }>;
  expenseDefinitions: Array<{
    id: string;
    name: string;
    category: string;
    defaultAmount: number;
    frequency: string;
    active: boolean;
  }>;
  expenseEntries: Array<{
    id: string;
    category: string;
    name: string;
    amount: number;
    date: string;
  }>;
  vehicles: Array<{
    id: string;
    name: string;
    licensePlate: string;
    fuelType: string;
    initialOdometer: number;
  }>;
  fuelLogs: Array<{
    id: string;
    date: string;
    amount: number;
    liters: number;
  }>;
}

export interface SectionInsightResult {
  summary: string;
  suggestions: string[];
  provider: AiProviderType;
  model: string;
  disclaimer: string;
}

export const AI_DISCLAIMER =
  'Let op: De AI kan fouten maken en geeft geen officieel financieel, fiscaal of juridisch advies. Controleer cijfers en beslissingen altijd zelf.';

const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const DEFAULT_OLLAMA_MODEL = 'llama3.2';
const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

function getServerAiConfig(): {
  provider: AiProviderType;
  model: string;
  geminiApiKey: string;
  ollamaBaseUrl: string;
} {
  const provider: AiProviderType =
    process.env.AI_PROVIDER?.trim().toLowerCase() === 'ollama' ? 'ollama' : 'gemini';
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() || '';
  const geminiModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const ollamaModel = process.env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;

  let ollamaBaseUrl = DEFAULT_OLLAMA_URL;
  const rawOllamaUrl = process.env.OLLAMA_BASE_URL?.trim();
  if (rawOllamaUrl) {
    try {
      const parsed = new URL(rawOllamaUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        ollamaBaseUrl = parsed.origin + parsed.pathname.replace(/\/+$/, '');
      }
    } catch {
      ollamaBaseUrl = DEFAULT_OLLAMA_URL;
    }
  }

  return {
    provider,
    model: provider === 'ollama' ? ollamaModel : geminiModel,
    geminiApiKey,
    ollamaBaseUrl,
  };
}

export function getPublicAiStatus(): PublicAiStatus {
  const cfg = getServerAiConfig();
  return {
    provider: cfg.provider,
    model: cfg.model,
    configured: cfg.provider === 'ollama' ? true : Boolean(cfg.geminiApiKey),
  };
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function toMonthly(amount: number, frequency: string): number {
  switch (frequency) {
    case 'maandelijks':
      return amount;
    case 'driemaandelijks':
      return amount / 3;
    case 'jaarlijks':
      return amount / 12;
    default:
      return 0;
  }
}

function safeStr(v: unknown, max = 100): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function safeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Strictly bounds and sanitizes a client-supplied workspace snapshot (used in Google Studio/Firebase mode).
 */
export function sanitizeClientWorkspace(raw: unknown): WorkspaceLike {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const arr = (key: string, maxItems: number): Record<string, unknown>[] => {
    const val = obj[key];
    if (!Array.isArray(val)) return [];
    return val
      .slice(0, maxItems)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  };

  const prof = obj.profile && typeof obj.profile === 'object' ? (obj.profile as Record<string, unknown>) : null;

  return {
    profile: prof ? { currency: safeStr(prof.currency, 8) || 'EUR' } : { currency: 'EUR' },
    persons: arr('persons', 30).map((p) => ({
      id: safeStr(p.id, 60),
      name: safeStr(p.name, 80),
      role: safeStr(p.role, 60),
    })),
    properties: arr('properties', 40).map((p) => ({
      id: safeStr(p.id, 60),
      name: safeStr(p.name, 120),
      propertyType: safeStr(p.propertyType, 30),
      address: safeStr(p.address, 140),
      estimatedValue: safeNum(p.estimatedValue),
      financialRegime: safeStr(p.financialRegime, 120),
      monthlyMortgage: safeNum(p.monthlyMortgage),
    })),
    incomeSources: arr('incomeSources', 80).map((s) => ({
      id: safeStr(s.id, 60),
      name: safeStr(s.name, 120),
      category: safeStr(s.category, 40),
      defaultAmount: safeNum(s.defaultAmount),
      frequency: safeStr(s.frequency, 30),
      active: s.active !== false,
    })),
    incomeEntries: arr('incomeEntries', 500).map((e) => ({
      id: safeStr(e.id, 60),
      category: safeStr(e.category, 40),
      sourceName: safeStr(e.sourceName, 120),
      amount: safeNum(e.amount),
      date: safeStr(e.date, 16),
    })),
    savingsProducts: arr('savingsProducts', 120).map((p) => ({
      id: safeStr(p.id, 60),
      name: safeStr(p.name, 120),
      institution: safeStr(p.institution, 80),
      productType: safeStr(p.productType, 30),
      initialBalance: safeNum(p.initialBalance),
      currentBalance: safeNum(p.currentBalance),
      startDate: safeStr(p.startDate, 16),
      ticker: safeStr(p.ticker, 20),
      isin: safeStr(p.isin, 16),
      shares: safeNum(p.shares),
      costBasis: safeNum(p.costBasis),
      expectedReturnPct: safeNum(p.expectedReturnPct),
      volatilityPct: safeNum(p.volatilityPct),
      terPct: safeNum(p.terPct),
      assetClass: safeStr(p.assetClass, 20),
    })),
    savingsReturns: arr('savingsReturns', 400).map((r) => ({
      id: safeStr(r.id, 60),
      entryType: safeStr(r.entryType, 30),
      amount: safeNum(r.amount),
      date: safeStr(r.date, 16),
    })),
    expenseDefinitions: arr('expenseDefinitions', 100).map((d) => ({
      id: safeStr(d.id, 60),
      name: safeStr(d.name, 120),
      category: safeStr(d.category, 40),
      defaultAmount: safeNum(d.defaultAmount),
      frequency: safeStr(d.frequency, 30),
      active: d.active !== false,
    })),
    expenseEntries: arr('expenseEntries', 500).map((e) => ({
      id: safeStr(e.id, 60),
      category: safeStr(e.category, 40),
      name: safeStr(e.name, 120),
      amount: safeNum(e.amount),
      date: safeStr(e.date, 16),
    })),
    vehicles: arr('vehicles', 20).map((v) => ({
      id: safeStr(v.id, 60),
      name: safeStr(v.name, 100),
      licensePlate: safeStr(v.licensePlate, 24),
      fuelType: safeStr(v.fuelType, 24),
      initialOdometer: safeNum(v.initialOdometer),
    })),
    fuelLogs: arr('fuelLogs', 400).map((f) => ({
      id: safeStr(f.id, 60),
      date: safeStr(f.date, 16),
      amount: safeNum(f.amount),
      liters: safeNum(f.liters),
    })),
  };
}

function summarizeBookedEntries(
  entries: Array<{
    id: string;
    category: string;
    amount: number;
    date: string;
    name?: string;
    sourceName?: string;
  }>,
  includeRecent = true,
) {
  let total = 0;
  const byCategory: Record<string, number> = {};
  const byMonth: Record<string, number> = {};

  for (const e of entries) {
    const amt = Number(e.amount) || 0;
    total += amt;
    const cat = e.category || 'overig';
    byCategory[cat] = Math.round(((byCategory[cat] || 0) + amt) * 100) / 100;
    const ym = (e.date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) {
      byMonth[ym] = Math.round(((byMonth[ym] || 0) + amt) * 100) / 100;
    }
  }

  const sortedMonths = Object.entries(byMonth)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 6);
  const avgMonthly =
    sortedMonths.length > 0
      ? sortedMonths.reduce((s, [, v]) => s + v, 0) / sortedMonths.length
      : 0;

  const recentEntries = includeRecent
    ? [...entries]
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
        .slice(0, 8)
        .map((e) => ({
          id: e.id,
          datum: e.date,
          omschrijving: (e.sourceName || e.name || e.category).slice(0, 40),
          categorie: e.category,
          bedragEUR: Math.round((e.amount || 0) * 100) / 100,
        }))
    : undefined;

  return {
    aantal: entries.length,
    totaalEUR: Math.round(total * 100) / 100,
    gemPerMaandEUR: Math.round(avgMonthly),
    perCategorieEUR: byCategory,
    laatste6MaandenEUR: Object.fromEntries(sortedMonths),
    ...(recentEntries ? { recent: recentEntries } : {}),
  };
}

function buildFinancialContextSummary(
  workspace: WorkspaceLike,
  activeSection?: string,
  compact = false,
): string {
  const totalPropertyValue = workspace.properties.reduce(
    (s, p) => s + (p.estimatedValue || 0),
    0,
  );
  const totalMonthlyMortgage = workspace.properties.reduce(
    (s, p) => s + (p.monthlyMortgage || 0),
    0,
  );

  const pureSavings = workspace.savingsProducts.filter((p) => p.productType !== 'belegging');
  const investments = workspace.savingsProducts.filter((p) => p.productType === 'belegging');

  const totalPureSavings = pureSavings.reduce((s, p) => s + (p.currentBalance || 0), 0);
  const totalInvestments = investments.reduce((s, p) => s + (p.currentBalance || 0), 0);
  const totalNetWorth = totalPropertyValue + totalPureSavings + totalInvestments;

  const monthlyRecurringIncome = workspace.incomeSources
    .filter((i) => i.active)
    .reduce((s, i) => s + toMonthly(i.defaultAmount || 0, i.frequency), 0);

  const monthlyRecurringExpenses = workspace.expenseDefinitions
    .filter((e) => e.active)
    .reduce((s, e) => s + toMonthly(e.defaultAmount || 0, e.frequency), 0);

  const bookedIncomes = summarizeBookedEntries(workspace.incomeEntries, !compact);
  const bookedExpenses = summarizeBookedEntries(workspace.expenseEntries, !compact);

  const fuelByMonth: Record<string, number> = {};
  let totalFuelEur = 0;
  for (const f of workspace.fuelLogs) {
    totalFuelEur += f.amount || 0;
    const ym = (f.date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) {
      fuelByMonth[ym] = (fuelByMonth[ym] || 0) + (f.amount || 0);
    }
  }
  const fuelMonths = Object.values(fuelByMonth).slice(-6);
  const avgMonthlyFuel =
    fuelMonths.length > 0 ? fuelMonths.reduce((s, v) => s + v, 0) / fuelMonths.length : 0;

  const effMonthlyIncome =
    monthlyRecurringIncome > 0 ? monthlyRecurringIncome : bookedIncomes.gemPerMaandEUR;
  const effMonthlyExpenses =
    (monthlyRecurringExpenses > 0 ? monthlyRecurringExpenses : bookedExpenses.gemPerMaandEUR) +
    totalMonthlyMortgage +
    avgMonthlyFuel;
  const monthlySurplus = effMonthlyIncome - effMonthlyExpenses;
  const savingsRatePct =
    effMonthlyIncome > 0 ? Math.round((monthlySurplus / effMonthlyIncome) * 1000) / 10 : 0;
  const emergencyMonths =
    effMonthlyExpenses > 0 ? Math.round((totalPureSavings / effMonthlyExpenses) * 10) / 10 : 0;

  const summary = {
    actievePagina: activeSection || 'dashboard',
    munteenheid: workspace.profile?.currency || 'EUR',
    kerncijfers: {
      totaalVermogenEUR: Math.round(totalNetWorth),
      vastgoedWaardeEUR: Math.round(totalPropertyValue),
      spaargeldEUR: Math.round(totalPureSavings),
      beleggingenEUR: Math.round(totalInvestments),
      geschatMaandInkomenEUR: Math.round(effMonthlyIncome),
      geschatteMaandUitgavenInclLeningEnBrandstofEUR: Math.round(effMonthlyExpenses),
      maandelijkseHypotheekEUR: Math.round(totalMonthlyMortgage),
      gemMaandBrandstofEUR: Math.round(avgMonthlyFuel),
      maandelijksOverschotEUR: Math.round(monthlySurplus),
      spaarquotePct: savingsRatePct,
      noodbufferInMaanden: emergencyMonths,
    },
    gezinsleden: workspace.persons.map((p) => ({ id: p.id, naam: p.name, rol: p.role })),
    vastgoed: workspace.properties.map((p) => ({
      id: p.id,
      naam: p.name,
      type: p.propertyType,
      waardeEUR: Math.round(p.estimatedValue || 0),
      regime: p.financialRegime,
      maandLeningEUR: Math.round(p.monthlyMortgage || 0),
    })),
    spaarproducten: pureSavings.map((s) => ({
      id: s.id,
      naam: s.name,
      instelling: s.institution,
      type: s.productType,
      saldoEUR: Math.round(s.currentBalance || 0),
    })),
    beleggingen: investments.map((b) => ({
      id: b.id,
      naam: b.name,
      broker: b.institution,
      activaklasse: b.assetClass || 'etf',
      ticker: b.ticker || '',
      isin: b.isin || '',
      stuks: b.shares || 0,
      aankoopwaardeEUR: Math.round(b.costBasis || b.initialBalance || 0),
      actueleWaardeEUR: Math.round(b.currentBalance || 0),
      cagrPct: b.expectedReturnPct ?? 0,
      volatiliteitPct: b.volatilityPct ?? 0,
      terPct: b.terPct ?? 0,
    })),
    inkomstenbronnen: workspace.incomeSources.map((i) => ({
      id: i.id,
      naam: i.name,
      categorie: i.category,
      actief: i.active,
      maandEquivalentEUR: Math.round(toMonthly(i.defaultAmount || 0, i.frequency)),
    })),
    geboekteInkomsten: bookedIncomes,
    terugkerendeVasteUitgaven: workspace.expenseDefinitions.map((e) => ({
      id: e.id,
      naam: e.name,
      categorie: e.category,
      actief: e.active,
      maandEquivalentEUR: Math.round(toMonthly(e.defaultAmount || 0, e.frequency)),
    })),
    geboekteUitgaven: bookedExpenses,
    voertuigen: workspace.vehicles.map((v) => ({
      id: v.id,
      naam: v.name,
      brandstof: v.fuelType,
      kilometerstand: v.initialOdometer,
    })),
    tankbeurten: {
      aantal: workspace.fuelLogs.length,
      totaalEUR: Math.round(totalFuelEur),
      gemPerMaandEUR: Math.round(avgMonthlyFuel),
    },
  };

  return JSON.stringify(summary);
}

export function extractAiActions(rawReply: string): { cleanReply: string; actions: AiAction[] } {
  const match = rawReply.match(/```ai-actions\s*([\s\S]*?)```/i);
  if (!match) {
    return { cleanReply: rawReply.trim(), actions: [] };
  }
  const cleanReply = rawReply.replace(match[0], '').trim();
  try {
    const parsed = JSON.parse(match[1].trim());
    const list = Array.isArray(parsed) ? parsed : [];
    const validTypes = new Set<AiActionType>([
      'add_item',
      'update_item',
      'delete_item',
      'navigate',
    ]);
    const actions: AiAction[] = list.filter(
      (a): a is AiAction =>
        Boolean(a && typeof a === 'object' && validTypes.has(a.type as AiActionType)),
    );
    return { cleanReply: cleanReply || 'Actie voorbereid.', actions };
  } catch {
    return { cleanReply: rawReply.trim(), actions: [] };
  }
}

export async function runAiChat(
  workspace: WorkspaceLike,
  messages: AiChatMessage[],
  activeSection?: string,
  includeActionInstructions = true,
): Promise<{
  reply: string;
  actions: AiAction[];
  provider: AiProviderType;
  model: string;
}> {
  const cfg = getServerAiConfig();
  const contextJson = buildFinancialContextSummary(
    workspace,
    activeSection,
    !includeActionInstructions,
  );

  const actionGuide = includeActionInstructions
    ? [
        '',
        'APP-ACTIES UITVOEREN:',
        'Wanneer de gebruiker je uitdrukkelijk vraagt om gegevens toe te voegen, te wijzigen, te verwijderen, of naar een pagina te navigeren, voeg dan helemaal onderaan je antwoord exact één codeblok toe met ```ai-actions ... ``` met een JSON-array van acties.',
        'Ondersteunde acties:',
        '- {"type":"add_item","collection":"persons|properties|incomeSources|incomeEntries|savingsProducts|savingsReturns|expenseDefinitions|expenseEntries|vehicles|fuelLogs","data":{...},"label":"Korte omschrijving"}',
        '- {"type":"update_item","collection":"...","id":"BESTAAND_ID","data":{...},"label":"Korte omschrijving"}',
        '- {"type":"delete_item","collection":"...","id":"BESTAAND_ID","label":"Korte omschrijving"}',
        '- {"type":"navigate","section":"dashboard|inkomsten|vastgoed|sparen|beleggen|uitgaven|autos|import","label":"Open pagina"}',
        'Velden per collectie:',
        '- persons: {name, role, notes}',
        '- properties: {name, propertyType ("hoofdwoning"|"verhuurd"|"tweede_verblijf"|"overig"), address, estimatedValue, financialRegime, monthlyMortgage, notes}',
        '- incomeSources: {name, category ("loon"|"pensioen"|"onderhoudsgeld"|"uitkering_kinderbijslag"|"dividend_rente"|"diverse"|"huur"|"seizoensverhuur"|"energie"|"parking_garage"|"subsidie_premie"|"overig"), defaultAmount, frequency ("maandelijks"|"driemaandelijks"|"jaarlijks"|"eenmalig"), active, notes}',
        '- incomeEntries: {sourceName, category, amount, date ("YYYY-MM-DD"), notes}',
        '- savingsProducts: {name, institution, productType ("spaarboekje"|"termijnrekening"|"pensioensparen"|"belegging"|"overig"), initialBalance, currentBalance, startDate ("YYYY-MM-DD"), ticker, isin, shares, costBasis, expectedReturnPct, volatilityPct, terPct, assetClass ("etf"|"etc"|"aandeel"|"obligatie"|"fonds"|"cash"|"crypto"), notes}',
        '- savingsReturns: {productId, entryType ("kwartaalrendement"|"jaarafrekening"|"storting"|"opname"), amount, balanceAfter, date ("YYYY-MM-DD"), notes}',
        '- expenseDefinitions: {name, category ("gas"|"elektriciteit"|"water"|"internet_telecom"|"verzekering"|"rijbelasting"|"onderhoud"|"herstelling"|"belasting_ki"|"overig"), defaultAmount, frequency ("maandelijks"|"driemaandelijks"|"jaarlijks"|"variabel"), active, notes}',
        '- expenseEntries: {name, category, amount, date ("YYYY-MM-DD"), notes}',
        '- vehicles: {name, licensePlate, fuelType ("benzine"|"diesel"|"hybride"|"elektrisch"|"lpg_cng"), initialOdometer, notes}',
        '- fuelLogs: {vehicleId, date ("YYYY-MM-DD"), odometer, liters, amount, notes}',
        'Gebruik voor update_item/delete_item altijd het exacte id uit het overzicht. Voeg GEEN ai-actions blok toe als de gebruiker alleen om advies of analyse vraagt.',
      ]
    : [];

  const systemPrompt = [
    'Je bent de ingebouwde financiële AI-assistent van VermogenBeheer.',
    'Antwoord altijd in helder, natuurlijk Vlaams Nederlands (nl-BE) en blijf bondig, gestructureerd en to-the-point.',
    'Baseer al je berekeningen, inzichten en suggesties strikt op de onderstaande financiële gegevens van de gebruiker.',
    'Wees concreet met bedragen in euro, percentages en haalbare suggesties (bv. spaarquote, noodbuffer, vastgoed, beleggingsspreiding, TER-kosten, inflatie-impact).',
    'Geef eerlijk aan als bepaalde gegevens ontbreken in het overzicht.',
    'Belangrijk: presenteer suggesties altijd als informatieve overwegingen, nooit als bindend of erkend financieel advies.',
    ...actionGuide,
    '',
    'HUIDIG FINANCIEEL OVERZICHT (JSON):',
    contextJson,
  ].join('\n');

  const cleanMessages = messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-10)
    .map((m) => ({
      role: m.role,
      content: m.content.trim().slice(0, 2000),
    }))
    .filter((m) => m.content.length > 0);

  if (cleanMessages.length === 0) {
    throw new Error('Geef een vraag op voor de AI-assistent.');
  }

  if (cfg.provider === 'ollama') {
    const res = await fetch(`${cfg.ollamaBaseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.model,
        stream: false,
        messages: [{ role: 'system', content: systemPrompt }, ...cleanMessages],
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Ollama gaf fout ${res.status}${errText ? `: ${errText.slice(0, 150)}` : ''}`,
      );
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const rawReply = data.message?.content?.trim();
    if (!rawReply) {
      throw new Error('Ollama gaf geen antwoord terug.');
    }
    const { cleanReply, actions } = extractAiActions(rawReply);
    return { reply: cleanReply, actions, provider: 'ollama', model: cfg.model };
  }

  if (!cfg.geminiApiKey) {
    throw new Error(
      'De AI-assistent is nog niet geconfigureerd op deze server (GEMINI_API_KEY ontbreekt).',
    );
  }

  const ai = createGeminiClient(cfg.geminiApiKey);
  const contents = cleanMessages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  let response;
  try {
    response = await ai.models.generateContent({
      model: cfg.model,
      contents,
      config: {
        systemInstruction: systemPrompt,
      },
    });
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }

  const rawReply = response.text?.trim();
  if (!rawReply) {
    throw new Error('Gemini gaf geen antwoord terug.');
  }
  const { cleanReply, actions } = extractAiActions(rawReply);

  return {
    reply: cleanReply,
    actions,
    provider: 'gemini',
    model: cfg.model,
  };
}

const SECTION_FOCUS: Record<string, string> = {
  dashboard:
    'Het volledige vermogensoverzicht (netto vermogen, spaarquote, noodbuffer en cashflow).',
  inkomsten: 'De inkomstenbronnen, spreiding en maandelijkse spaarcapaciteit.',
  vastgoed:
    'Het vastgoed, de geschatte waarde, maandelijkse hypotheeklasten en rendementskansen.',
  sparen:
    'De Belgische spaarrekeningen, termijnrekeningen, pensioensparen en koopkracht/inflatie.',
  beleggen:
    "De beleggingsportefeuille (DEGIRO/brokers), spreiding over ETF's, ETC's en aandelen, historisch CAGR, volatiliteit en TER-fondskosten.",
  uitgaven: 'De vaste uitgaven, maandelijkse reserve (jaarbedrag / 12) en besparingskansen.',
  autos: 'De voertuigen, kilometerkost en maandelijkse brandstof- en onderhoudskosten.',
  import: 'De volledigheid van de geïmporteerde gegevens voor betrouwbare analyses.',
};

export async function generateSectionInsight(
  workspace: WorkspaceLike,
  activeSection: string,
): Promise<SectionInsightResult> {
  const cfg = getServerAiConfig();
  const focus = SECTION_FOCUS[activeSection] || SECTION_FOCUS.dashboard;
  const contextJson = buildFinancialContextSummary(workspace, activeSection, true);

  const systemPrompt = [
    'Je bent de ingebouwde financiële AI-assistent van VermogenBeheer.',
    'Antwoord altijd in helder, natuurlijk Vlaams Nederlands (nl-BE).',
    'Baseer je samenvatting en suggesties strikt op de onderstaande financiële cijfers van de gebruiker.',
    'Wees concreet met eurobedragen en percentages. Geef nooit bindend financieel of fiscaal advies.',
    '',
    'HUIDIG FINANCIEEL OVERZICHT (JSON):',
    contextJson,
  ].join('\n');

  const userPrompt = [
    `De gebruiker bekijkt momenteel de pagina "${activeSection}" (${focus}).`,
    'Geef een korte, heldere duiding van wat de gebruiker ziet (max. 2 zinnen) en exact 3 concrete, realistische suggesties om de financiën te optimaliseren op basis van de cijfers.',
  ].join('\n');

  if (cfg.provider === 'ollama') {
    const res = await fetch(`${cfg.ollamaBaseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.model,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `${userPrompt}\nAntwoord UITSLUITEND als geldig JSON: {"summary":"...","suggestions":["...","...","..."]}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      throw new Error(`Ollama gaf fout ${res.status}`);
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const raw = (data.message?.content ?? '').trim();
    try {
      const cleaned = raw.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleaned) as { summary?: unknown; suggestions?: unknown };
      return {
        summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : raw,
        suggestions: Array.isArray(parsed.suggestions)
          ? parsed.suggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 4)
          : [],
        provider: 'ollama',
        model: cfg.model,
        disclaimer: AI_DISCLAIMER,
      };
    } catch {
      return {
        summary: raw || 'Geen samenvatting beschikbaar.',
        suggestions: [],
        provider: 'ollama',
        model: cfg.model,
        disclaimer: AI_DISCLAIMER,
      };
    }
  }

  if (!cfg.geminiApiKey) {
    throw new Error(
      'De AI-assistent is nog niet geconfigureerd op deze server (GEMINI_API_KEY ontbreekt).',
    );
  }

  const ai = createGeminiClient(cfg.geminiApiKey);
  let response;
  try {
    response = await ai.models.generateContent({
      model: cfg.model,
      contents: userPrompt,
      config: {
        systemInstruction: systemPrompt,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          required: ['summary', 'suggestions'],
          propertyOrdering: ['summary', 'suggestions'],
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Korte, heldere duiding in maximaal 2 zinnen in Vlaams Nederlands.',
            },
            suggestions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Verplicht exact 3 concrete, niet-lege optimalisatiesuggesties in het Nederlands.',
            },
          },
        },
      },
    });
  } catch (err) {
    throw new Error(formatGeminiError(err));
  }

  const rawText = (response.text ?? '').trim();
  let summary = '';
  let suggestions: string[] = [];

  try {
    const cleaned = rawText.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as { summary?: unknown; suggestions?: unknown };
    if (typeof parsed.summary === 'string') {
      summary = parsed.summary.trim();
    }
    if (Array.isArray(parsed.suggestions)) {
      suggestions = parsed.suggestions
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 4);
    }
  } catch {
    summary = rawText;
    suggestions = [];
  }

  return {
    summary: summary || 'Geen samenvatting beschikbaar.',
    suggestions,
    provider: 'gemini',
    model: cfg.model,
    disclaimer: AI_DISCLAIMER,
  };
}

function formatGeminiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand')) {
    return 'De AI-dienst is tijdelijk erg druk bezet. Probeer het binnen enkele seconden opnieuw.';
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota')) {
    return 'De AI-aanvraaglimiet is tijdelijk bereikt. Probeer het over een moment opnieuw.';
  }
  if (msg.includes('401') || msg.includes('403') || msg.includes('API_KEY')) {
    return 'De AI-dienst kon niet authentiseren. Controleer de serverconfiguratie.';
  }
  return 'De AI-analyse kon tijdelijk niet worden uitgevoerd. Probeer het opnieuw.';
}

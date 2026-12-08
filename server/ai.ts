import { GoogleGenAI } from '@google/genai';
import { withAccountDb } from './db.ts';

export type AiProviderType = 'gemini' | 'ollama';

export interface AiSettingsRecord {
  provider: AiProviderType;
  model: string;
  apiKey: string;
  baseUrl: string;
  updatedAt: string;
}

export interface PublicAiSettings {
  provider: AiProviderType;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  hasEnvGeminiKey: boolean;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_OLLAMA_MODEL = 'llama3.2';
const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

function ensureAiSettingsTable(accountId: string): void {
  withAccountDb(accountId, (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ai_settings (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL DEFAULT 'gemini',
        model TEXT NOT NULL DEFAULT '${DEFAULT_GEMINI_MODEL}',
        api_key TEXT NOT NULL DEFAULT '',
        base_url TEXT NOT NULL DEFAULT '${DEFAULT_OLLAMA_URL}',
        updated_at TEXT NOT NULL
      );
    `);
  });
}

export function getAiSettings(accountId: string): AiSettingsRecord {
  ensureAiSettingsTable(accountId);
  return withAccountDb(accountId, (db) => {
    const row = db
      .prepare('SELECT provider, model, api_key, base_url, updated_at FROM ai_settings WHERE id = ?')
      .get('main') as
      | {
        provider: string;
        model: string;
        api_key: string;
        base_url: string;
        updated_at: string;
      }
      | undefined;

    if (!row) {
      return {
        provider: 'gemini',
        model: DEFAULT_GEMINI_MODEL,
        apiKey: '',
        baseUrl: DEFAULT_OLLAMA_URL,
        updatedAt: new Date().toISOString(),
      };
    }

    const provider: AiProviderType = row.provider === 'ollama' ? 'ollama' : 'gemini';
    return {
      provider,
      model: row.model || (provider === 'ollama' ? DEFAULT_OLLAMA_MODEL : DEFAULT_GEMINI_MODEL),
      apiKey: row.api_key || '',
      baseUrl: row.base_url || DEFAULT_OLLAMA_URL,
      updatedAt: row.updated_at,
    };
  });
}

export function toPublicAiSettings(record: AiSettingsRecord): PublicAiSettings {
  return {
    provider: record.provider,
    model: record.model,
    baseUrl: record.baseUrl,
    hasApiKey: Boolean(record.apiKey),
    hasEnvGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
  };
}

export function saveAiSettings(
  accountId: string,
  input: {
    provider?: unknown;
    model?: unknown;
    apiKey?: unknown;
    clearApiKey?: unknown;
    baseUrl?: unknown;
  },
): PublicAiSettings {
  ensureAiSettingsTable(accountId);
  const existing = getAiSettings(accountId);
  const provider: AiProviderType = input.provider === 'ollama' ? 'ollama' : 'gemini';

  const rawModel = typeof input.model === 'string' ? input.model.trim().slice(0, 100) : '';
  const model =
    rawModel || (provider === 'ollama' ? DEFAULT_OLLAMA_MODEL : DEFAULT_GEMINI_MODEL);

  let apiKey = existing.apiKey;
  if (input.clearApiKey === true) {
    apiKey = '';
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    apiKey = input.apiKey.trim().slice(0, 300);
  }

  let baseUrl = existing.baseUrl || DEFAULT_OLLAMA_URL;
  if (typeof input.baseUrl === 'string' && input.baseUrl.trim()) {
    const candidate = input.baseUrl.trim().replace(/\/+$/, '');
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new Error('Ongeldige Ollama URL.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Ollama URL moet beginnen met http:// of https://.');
    }
    baseUrl = parsed.origin + parsed.pathname.replace(/\/+$/, '');
  }

  const now = new Date().toISOString();
  withAccountDb(accountId, (db) => {
    db.prepare(
      `INSERT INTO ai_settings (id, provider, model, api_key, base_url, updated_at)
       VALUES ('main', ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         provider = excluded.provider,
         model = excluded.model,
         api_key = excluded.api_key,
         base_url = excluded.base_url,
         updated_at = excluded.updated_at`,
    ).run(provider, model, apiKey, baseUrl, now);
  });

  return toPublicAiSettings(getAiSettings(accountId));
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

export interface WorkspaceLike {
  profile: {
    currency: string;
    initializedDefaults: boolean;
    initializedPersons: boolean;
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
    mySharePct?: number;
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
    expectedReturnRate: number;
    isMarketTracked: boolean;
    tickerSymbol: string;
    sharesCount: number;
    active: boolean;
  }>;
  savingsReturns: Array<{
    id: string;
    returnType: string;
    amount: number;
    date: string;
  }>;
  expenseDefinitions: Array<{
    id: string;
    name: string;
    category: string;
    defaultAmount?: number;
    amount?: number;
    frequency: string;
    active: boolean;
    mySharePct?: number;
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
    currentOdometer: number;
  }>;
  fuelLogs: Array<{
    id: string;
    date: string;
    totalCost: number;
    liters: number;
  }>;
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

export function buildFinancialContextSummary(
  workspace: WorkspaceLike,
  activeSection?: string,
  compact = false,
): string {
  const activeSavings = workspace.savingsProducts.filter((p) => p.active);
  const totalLiquid = activeSavings.reduce((s, p) => s + (p.currentBalance || 0), 0);
  const totalProperty = workspace.properties
    .filter((p) => p.propertyType !== 'huurwoning')
    .reduce((s, p) => s + (p.estimatedValue || 0), 0);
  const totalMortgage = workspace.properties.reduce(
    (s, p) => s + (p.monthlyMortgage || 0) * ((p.mySharePct ?? 100) / 100),
    0,
  );

  const bookedIncomes = summarizeBookedEntries(workspace.incomeEntries, !compact);
  const bookedExpenses = summarizeBookedEntries(workspace.expenseEntries, !compact);

  const recurringIncome = workspace.incomeSources
    .filter((i) => i.active)
    .reduce((s, i) => s + toMonthly(i.defaultAmount || 0, i.frequency), 0);

  const recurringExpense = workspace.expenseDefinitions
    .filter((e) => e.active)
    .reduce(
      (s, e) =>
        s + toMonthly(e.defaultAmount ?? e.amount ?? 0, e.frequency) * ((e.mySharePct ?? 100) / 100),
      0,
    );

  // Use recurring definitions if present, otherwise fall back to booked entries monthly average
  const monthlyIncome =
    recurringIncome > 0 ? recurringIncome : bookedIncomes.gemPerMaandEUR;
  const monthlyFixedExpense =
    recurringExpense > 0 ? recurringExpense : bookedExpenses.gemPerMaandEUR;

  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 1);
  const cutoffIso = cutoff.toISOString().slice(0, 10);
  const recentFuelMonthly =
    workspace.fuelLogs
      .filter((f) => f.date >= cutoffIso)
      .reduce((s, f) => s + (f.totalCost || 0), 0) / 12;

  const totalMonthlyOutflow = monthlyFixedExpense + totalMortgage + recentFuelMonthly;
  const monthlyNetSavings = monthlyIncome - totalMonthlyOutflow;
  const savingsRatePct =
    monthlyIncome > 0 ? Math.round((monthlyNetSavings / monthlyIncome) * 1000) / 10 : 0;
  const emergencyRunwayMonths =
    totalMonthlyOutflow > 0 ? Math.round((totalLiquid / totalMonthlyOutflow) * 10) / 10 : 0;

  const summary = {
    actievePagina: activeSection || 'dashboard',
    instellingen: {
      munteenheid: workspace.profile?.currency || 'EUR',
      personenAantal: workspace.persons.length,
      personen: workspace.persons.map((p) => ({ id: p.id, naam: p.name, rol: p.role })),
    },
    totaalLiquideVermogenEUR: Math.round(totalLiquid),
    totaalVastgoedWaardeEUR: Math.round(totalProperty),
    totaalVermogenBrutoEUR: Math.round(totalLiquid + totalProperty),
    maandelijkseInkomstenEUR: Math.round(monthlyIncome),
    maandelijkseVasteUitgavenEUR: Math.round(monthlyFixedExpense),
    maandelijkseHypotheekEUR: Math.round(totalMortgage),
    maandelijkseBrandstofGemEUR: Math.round(recentFuelMonthly),
    maandelijkseNettoSpaarcapaciteitEUR: Math.round(monthlyNetSavings),
    spaarquotePct: savingsRatePct,
    noodbufferMaanden: emergencyRunwayMonths,
    spaarproducten: workspace.savingsProducts.map((p) => ({
      id: p.id,
      naam: p.name,
      instelling: p.institution,
      type: p.productType,
      actief: p.active,
      startsadoEUR: Math.round(p.initialBalance),
      huidigSaldoEUR: Math.round(p.currentBalance),
      verwachtRendementPct: p.expectedReturnRate,
      beursTicker: p.isMarketTracked ? p.tickerSymbol : null,
      aantalStuks: p.isMarketTracked ? p.sharesCount : null,
    })),
    spaarboekingenAantal: workspace.savingsReturns.length,
    vastgoed: workspace.properties.map((p) => ({
      id: p.id,
      naam: p.name,
      type: p.propertyType,
      adres: p.address,
      geschatteWaardeEUR: p.propertyType === 'huurwoning' ? 0 : Math.round(p.estimatedValue),
      fiscaalRegime: p.financialRegime,
      maandlastTotaalEUR: Math.round(p.monthlyMortgage),
      jouwAandeelPct: p.mySharePct ?? 100,
      jouwDeelPerMaandEUR: Math.round((p.monthlyMortgage || 0) * ((p.mySharePct ?? 100) / 100)),
    })),
    terugkerendeInkomstenbronnen: workspace.incomeSources.map((i) => ({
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
      jouwAandeelPct: e.mySharePct ?? 100,
      maandEquivalentJouwDeelEUR: Math.round(
        toMonthly(e.defaultAmount ?? e.amount ?? 0, e.frequency) * ((e.mySharePct ?? 100) / 100),
      ),
    })),
    geboekteUitgaven: bookedExpenses,
    voertuigen: workspace.vehicles.map((v) => ({
      id: v.id,
      naam: v.name,
      brandstof: v.fuelType,
      kilometerstand: v.currentOdometer,
    })),
    tankbeurtenAantal: workspace.fuelLogs.length,
  };

  return JSON.stringify(summary);
}

export const AI_DISCLAIMER =
  'Let op: De AI kan fouten maken en geeft geen officieel financieel, fiscaal of juridisch advies. Controleer cijfers en beslissingen altijd zelf.';

export type AiActionType =
  | 'add_item'
  | 'update_item'
  | 'delete_item'
  | 'update_profile'
  | 'navigate'
  | 'reset_workspace';

export interface AiAction {
  type: AiActionType;
  collection?: string;
  id?: string;
  data?: Record<string, unknown>;
  section?: string;
  label?: string;
}

function extractAiActions(rawReply: string): { cleanReply: string; actions: AiAction[] } {
  const match = rawReply.match(/```ai-actions\s*([\s\S]*?)```/i);
  if (!match) {
    return { cleanReply: rawReply.trim(), actions: [] };
  }
  const cleanReply = rawReply.replace(match[0], '').trim();
  try {
    const parsed = JSON.parse(match[1].trim());
    const list = Array.isArray(parsed) ? parsed : [];
    const actions: AiAction[] = list.filter(
      (a): a is AiAction => Boolean(a && typeof a === 'object' && typeof a.type === 'string'),
    );
    return { cleanReply: cleanReply || 'Actie voorbereid.', actions };
  } catch {
    return { cleanReply: rawReply.trim(), actions: [] };
  }
}

export async function runAiChat(
  accountId: string,
  workspace: WorkspaceLike,
  messages: AiChatMessage[],
  activeSection?: string,
  includeActionInstructions = true,
  maxOutputTokens = 800,
): Promise<{
  reply: string;
  actions: AiAction[];
  provider: AiProviderType;
  model: string;
}> {
  const settings = getAiSettings(accountId);
  const contextJson = buildFinancialContextSummary(
    workspace,
    activeSection,
    !includeActionInstructions,
  );

  const actionGuide = includeActionInstructions
    ? [
      '',
      'APP-ACTIES UITVOEREN:',
      'Wanneer de gebruiker je uitdrukkelijk vraagt om gegevens toe te voegen, te wijzigen, te verwijderen, instellingen aan te passen, of naar een pagina te navigeren, voeg dan helemaal onderaan je antwoord exact één codeblok toe met ```ai-actions ... ``` met een JSON-array van acties.',
      'Ondersteunde acties:',
      '- {"type":"add_item","collection":"persons|properties|incomeSources|incomeEntries|savingsProducts|savingsReturns|expenseDefinitions|expenseEntries|vehicles|fuelLogs","data":{...},"label":"Korte omschrijving"}',
      '- {"type":"update_item","collection":"...","id":"BESTAAND_ID","data":{...},"label":"Korte omschrijving"}',
      '- {"type":"delete_item","collection":"...","id":"BESTAAND_ID","label":"Korte omschrijving"}',
      '- {"type":"update_profile","data":{"currency":"EUR|USD|GBP"},"label":"Munteenheid wijzigen"}',
      '- {"type":"navigate","section":"dashboard|inkomsten|vastgoed|sparen|uitgaven|autos|analyse|import","label":"Open pagina"}',
      '- {"type":"reset_workspace","label":"Alle gegevens wissen"}',
      'Velden per collectie:',
      '- persons: {name, role, notes}',
      '- properties: {name, propertyType ("hoofdwoning"|"huurwoning"|"verhuurd"|"tweede_verblijf"|"overig"), address, estimatedValue, financialRegime, monthlyMortgage, notes}',
      '- incomeSources: {name, category ("loon"|"pensioen"|"onderhoudsgeld"|"uitkering_kinderbijslag"|"dividend_rente"|"diverse"|"huur"|"seizoensverhuur"|"energie"|"parking_garage"|"subsidie_premie"|"overig"), defaultAmount, frequency ("maandelijks"|"driemaandelijks"|"jaarlijks"|"eenmalig"), active, notes}',
      '- incomeEntries: {sourceName, category, amount, date ("YYYY-MM-DD"), notes}',
      '- savingsProducts: {name, institution, productType ("spaarboekje"|"termijnrekening"|"pensioensparen"|"belegging"|"overig"), initialBalance, currentBalance, expectedReturnRate, active, notes}',
      '- savingsReturns: {productId, productName, returnType ("kwartaalrendement"|"jaarafrekening"|"storting"|"opname"), amount, date ("YYYY-MM-DD"), notes}',
      '- expenseDefinitions: {name, category ("huur"|"abonnement"|"gas"|"elektriciteit"|"water"|"internet_telecom"|"verzekering"|"rijbelasting"|"onderhoud"|"herstelling"|"belasting_ki"|"overig"), defaultAmount, frequency ("maandelijks"|"driemaandelijks"|"jaarlijks"|"variabel"), active, notes}',
      '- expenseEntries: {name, category, amount, date ("YYYY-MM-DD"), notes}',
      '- vehicles: {name, licensePlate, fuelType ("benzine"|"diesel"|"hybride"|"elektrisch"|"lpg_cng"), currentOdometer, notes}',
      '- fuelLogs: {vehicleId, vehicleName, date ("YYYY-MM-DD"), odometer, liters, totalCost, notes}',
      'Gebruik voor update_item/delete_item altijd het exacte id uit het overzicht. Voeg GEEN ai-actions blok toe als de gebruiker alleen om advies of analyse vraagt.',
    ]
    : [];

  const systemPrompt = [
    'Je bent de ingebouwde financiële AI-assistent van VermogenBeheer.',
    'Antwoord altijd in helder, natuurlijk Vlaams Nederlands (nl-BE).',
    'Baseer al je berekeningen, inzichten en suggesties strikt op de onderstaande financiële gegevens van de gebruiker.',
    'Wees concreet met bedragen in euro, percentages en haalbare suggesties (bv. spaarquote, noodbuffer, vastgoed aan-/verkoop, portefeuillespreiding, inflatie-impact).',
    'Geef eerlijk aan als bepaalde gegevens ontbreken in het overzicht.',
    'Belangrijk: presenteer suggesties altijd als informatieve overwegingen, nooit als bindend of erkend financieel advies.',
    ...actionGuide,
    '',
    'HUIDIG FINANCIEEL OVERZICHT (JSON):',
    contextJson,
  ].join('\n');

  const cleanMessages = messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-8)
    .map((m) => ({
      role: m.role,
      content: m.content.trim().slice(0, 1500),
    }))
    .filter((m) => m.content.length > 0);

  if (cleanMessages.length === 0) {
    throw new Error('Geef een vraag op voor de AI-adviseur.');
  }

  if (settings.provider === 'ollama') {
    const res = await fetch(`${settings.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: settings.model,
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
    return { reply: cleanReply, actions, provider: 'ollama', model: settings.model };
  }

  // Gemini provider
  const apiKey = settings.apiKey || process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) {
    throw new Error(
      'Geen Gemini API-sleutel geconfigureerd. Vul uw sleutel in bij de AI-instellingen.',
    );
  }

  const ai = new GoogleGenAI({ apiKey });
  const contents = cleanMessages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const response = await ai.models.generateContent({
    model: settings.model || DEFAULT_GEMINI_MODEL,
    contents,
    config: {
      systemInstruction: systemPrompt,
      maxOutputTokens,
    },
  });

  const rawReply = response.text?.trim();
  if (!rawReply) {
    throw new Error('Gemini gaf geen antwoord terug.');
  }
  const { cleanReply, actions } = extractAiActions(rawReply);

  return {
    reply: cleanReply,
    actions,
    provider: 'gemini',
    model: settings.model || DEFAULT_GEMINI_MODEL,
  };
}

export interface SectionInsightResult {
  summary: string;
  suggestions: string[];
  provider: AiProviderType;
  model: string;
  disclaimer: string;
}

const SECTION_FOCUS: Record<string, string> = {
  dashboard: 'Het volledige vermogensoverzicht (netto vermogen, spaarquote, noodbuffer en cashflow).',
  inkomsten: 'De inkomstenbronnen, spreiding en maandelijkse spaarcapaciteit.',
  vastgoed: 'Het vastgoed, de geschatte waarde, maandelijkse hypotheeklasten en aan-/verkoopkansen.',
  sparen: 'De spaar- en beleggingsproducten, risico/rendement-balans en inflatie-erosie.',
  uitgaven: 'De vaste uitgaven, maandelijkse leefkost en mogelijke besparingsposten.',
  autos: 'De voertuigen en maandelijkse brandstof- en vervoerskosten.',
  analyse: 'De groeiprognose, Monte Carlo-kansen, volatiliteit en haalbaarheid van doelen.',
  import: 'De volledigheid van de geïmporteerde gegevens voor betrouwbare analyses.',
};

export async function generateSectionInsight(
  accountId: string,
  workspace: WorkspaceLike,
  activeSection: string,
): Promise<SectionInsightResult> {
  const focus = SECTION_FOCUS[activeSection] || SECTION_FOCUS.dashboard;
  const prompt = [
    `De gebruiker bekijkt momenteel de pagina "${activeSection}" (${focus}).`,
    'Geef een korte, heldere duiding van wat de gebruiker ziet (max. 2 zinnen) en exact 3 concrete, realistische suggesties om de financiën te optimaliseren op basis van de cijfers.',
    'Antwoord UITSLUITEND als geldig JSON in dit formaat (geen markdown-codeblok):',
    '{"summary": "...", "suggestions": ["...", "...", "..."]}',
  ].join('\n');

  const chatRes = await runAiChat(
    accountId,
    workspace,
    [{ role: 'user', content: prompt }],
    activeSection,
    false,
    450,
  );

  let summary = '';
  let suggestions: string[] = [];

  try {
    const cleaned = chatRes.reply
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/i, '')
      .trim();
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
    summary = chatRes.reply;
    suggestions = [];
  }

  return {
    summary: summary || chatRes.reply,
    suggestions,
    provider: chatRes.provider,
    model: chatRes.model,
    disclaimer: AI_DISCLAIMER,
  };
}

export interface ActualCategoryGroupInput {
  key: string;
  originalCategory: string;
  categoryGroupName: string;
  direction: 'income' | 'expense';
  samplePayees: string[];
  count: number;
  totalEur: number;
}

export interface ActualAiInterpretation {
  summary: string;
  accountMappings: Array<{
    id: string;
    include: boolean;
    productType: 'spaarboekje' | 'termijnrekening' | 'pensioensparen' | 'belegging' | 'overig';
  }>;
  categoryMappings: Array<{
    key: string;
    targetKind: 'income' | 'expense' | 'fuel' | 'skip';
    mappedCategory: string;
  }>;
  provider: AiProviderType;
  model: string;
  disclaimer: string;
}

export async function interpretActualBudgetWithAi(
  accountId: string,
  workspace: WorkspaceLike,
  payload: {
    budgetName: string;
    accounts: Array<{
      id: string;
      name: string;
      offbudget: boolean;
      closed: boolean;
      balanceEur: number;
    }>;
    categoryGroups: ActualCategoryGroupInput[];
  },
): Promise<ActualAiInterpretation> {
  const prompt = [
    'Je helpt de gebruiker bij het importeren van een Actual Budget ZIP-export naar VermogenBeheer.',
    'Gebruik alle metadata (rekeningnamen zoals Santander/Pensioensparen/DEGIRO, offbudget/closed vlaggen, categoriegroepen, categorienamen, begunstigden zoals werkgevers bv. Materialise NV, brandstof/tanken, en bedragen) om elke rekening en categorie logisch te koppelen.',
    'Geldige spaarproduct-types: "spaarboekje" (ook Santander/spaarrekeningen), "termijnrekening", "pensioensparen", "belegging" (ook DEGIRO/aandelen/ETF), "overig".',
    'Geldige inkomstencategorieën: "loon", "pensioen", "onderhoudsgeld", "uitkering_kinderbijslag", "dividend_rente", "diverse", "huur", "seizoensverhuur", "energie", "parking_garage", "subsidie_premie", "overig".',
    'Geldige uitgavencategorieën: "gas", "elektriciteit", "water", "internet_telecom", "verzekering", "rijbelasting", "onderhoud", "herstelling", "belasting_ki", "overig" (ook huur/vaste kosten/boodschappen).',
    'Voor tankbeurten/brandstof: gebruik targetKind "fuel" en mappedCategory "brandstof".',
    'Antwoord UITSLUITEND als geldig JSON zonder markdown-codeblok:',
    '{"summary":"Korte Vlaams-Nederlandse samenvatting van het budget en wat je hebt gekoppeld","accountMappings":[{"id":"...","include":true,"productType":"..."}],"categoryMappings":[{"key":"...","targetKind":"income|expense|fuel|skip","mappedCategory":"..."}]}',
    '',
    'ACTUAL BUDGET METADATA:',
    JSON.stringify(payload).slice(0, 12000),
  ].join('\n');

  const chatRes = await runAiChat(
    accountId,
    workspace,
    [{ role: 'user', content: prompt }],
    'import',
    false,
  );

  const cleaned = chatRes.reply
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();

  let parsed: {
    summary?: unknown;
    accountMappings?: unknown;
    categoryMappings?: unknown;
  } = {};
  try {
    parsed = JSON.parse(cleaned) as typeof parsed;
  } catch {
    throw new Error('AI gaf geen geldig JSON-voorstel terug voor de Actual Budget-import.');
  }

  return {
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : 'AI heeft uw Actual Budget-gegevens geanalyseerd.',
    accountMappings: Array.isArray(parsed.accountMappings)
      ? (parsed.accountMappings as ActualAiInterpretation['accountMappings'])
      : [],
    categoryMappings: Array.isArray(parsed.categoryMappings)
      ? (parsed.categoryMappings as ActualAiInterpretation['categoryMappings'])
      : [],
    provider: chatRes.provider,
    model: chatRes.model,
    disclaimer: AI_DISCLAIMER,
  };
}

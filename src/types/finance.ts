export type PropertyType = 'hoofdwoning' | 'verhuurd' | 'tweede_verblijf' | 'overig';

export type IncomeCategory =
  | 'loon'
  | 'pensioen'
  | 'onderhoudsgeld'
  | 'uitkering_kinderbijslag'
  | 'dividend_rente'
  | 'diverse'
  | 'huur'
  | 'seizoensverhuur'
  | 'energie'
  | 'parking_garage'
  | 'subsidie_premie'
  | 'overig';

export type Frequency = 'maandelijks' | 'driemaandelijks' | 'jaarlijks' | 'eenmalig';

export type ExpenseFrequency = 'maandelijks' | 'driemaandelijks' | 'jaarlijks' | 'variabel';

export type SavingsProductType =
  | 'spaarboekje'
  | 'termijnrekening'
  | 'pensioensparen'
  | 'belegging'
  | 'overig';

export type InvestmentAssetClass =
  | 'etf'
  | 'etc'
  | 'aandeel'
  | 'obligatie'
  | 'fonds'
  | 'cash'
  | 'crypto'
  | '';

export type SavingsReturnType = 'kwartaalrendement' | 'jaarafrekening' | 'storting' | 'opname';

export type ExpenseCategory =
  | 'gas'
  | 'elektriciteit'
  | 'water'
  | 'internet_telecom'
  | 'verzekering'
  | 'rijbelasting'
  | 'onderhoud'
  | 'herstelling'
  | 'belasting_ki'
  | 'overig';

export type FuelType = 'benzine' | 'diesel' | 'hybride' | 'elektrisch' | 'lpg_cng';

export type AppSection =
  | 'dashboard'
  | 'inkomsten'
  | 'vastgoed'
  | 'sparen'
  | 'beleggen'
  | 'uitgaven'
  | 'autos'
  | 'import'
  | 'admin';

export type WealthTimeframe = '6M' | '1J' | '3J' | '5J' | 'ALLES';

export interface UserProfile {
  id: string;
  ownerId: string;
  initializedDefaults: boolean;
  initializedPersons?: boolean;
  currency: 'EUR';
}

export interface Person {
  id: string;
  ownerId: string;
  name: string;
  role: string;
  notes: string;
}

export interface Property {
  id: string;
  ownerId: string;
  name: string;
  propertyType: PropertyType;
  address: string;
  estimatedValue: number;
  financialRegime: string;
  monthlyMortgage: number;
  notes: string;
}

export interface IncomeSource {
  id: string;
  ownerId: string;
  propertyId: string;
  personId?: string;
  name: string;
  category: IncomeCategory;
  defaultAmount: number;
  frequency: Frequency;
  active: boolean;
  notes: string;
}

export interface IncomeEntry {
  id: string;
  ownerId: string;
  propertyId: string;
  personId?: string;
  category?: IncomeCategory;
  sourceId: string;
  sourceName: string;
  amount: number;
  date: string; // YYYY-MM-DD
  notes: string;
}

export interface SavingsProduct {
  id: string;
  ownerId: string;
  name: string;
  institution: string;
  productType: SavingsProductType;
  initialBalance: number;
  currentBalance: number;
  startDate: string; // YYYY-MM-DD
  notes: string;
  ticker?: string;
  shares?: number;
  lastPrice?: number;
  priceCurrency?: string;
  lastPriceUpdatedAt?: string;
  isin?: string;
  costBasis?: number;
  expectedReturnPct?: number;
  volatilityPct?: number;
  dividendYieldPct?: number;
  terPct?: number;
  assetClass?: InvestmentAssetClass;
}

export interface MarketSearchResult {
  symbol: string;
  shortName: string;
  exchange: string;
  quoteType: string;
  currency?: string;
}

export interface MarketHistoryPoint {
  date: string; // YYYY-MM
  close: number;
  closeEur: number;
}

export interface MarketHistoryMetrics {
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
  points: MarketHistoryPoint[];
}

export interface MarketQuote {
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

export interface SavingsReturn {
  id: string;
  ownerId: string;
  productId: string;
  entryType: SavingsReturnType;
  year: number;
  quarter: number; // 0 for non-quarterly, 1..4 for quarterly
  date: string; // YYYY-MM-DD
  amount: number;
  balanceAfter: number;
  notes: string;
}

export interface ExpenseDefinition {
  id: string;
  ownerId: string;
  name: string;
  category: ExpenseCategory;
  defaultAmount: number;
  frequency: ExpenseFrequency;
  propertyId: string;
  vehicleId: string;
  active: boolean;
  notes: string;
}

export interface ExpenseEntry {
  id: string;
  ownerId: string;
  definitionId: string;
  name: string;
  category: ExpenseCategory;
  amount: number;
  date: string; // YYYY-MM-DD
  propertyId: string;
  vehicleId: string;
  notes: string;
}

export interface Vehicle {
  id: string;
  ownerId: string;
  name: string;
  licensePlate: string;
  fuelType: FuelType;
  initialOdometer: number;
  purchaseYear: number;
  notes: string;
}

export interface FuelLog {
  id: string;
  ownerId: string;
  vehicleId: string;
  date: string; // YYYY-MM-DD
  odometer: number;
  amount: number;
  liters: number;
  notes: string;
}

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  hoofdwoning: 'Hoofdwoning (Eigen bewoning)',
  verhuurd: 'Verhuurde woning',
  tweede_verblijf: 'Tweede verblijf',
  overig: 'Overig vastgoed',
};

export const INCOME_CATEGORY_LABELS: Record<IncomeCategory, string> = {
  loon: 'Loon / Salaris',
  pensioen: 'Pensioen',
  onderhoudsgeld: 'Onderhoudsgeld',
  uitkering_kinderbijslag: 'Kinderbijslag / Uitkering',
  dividend_rente: 'Dividend / Rente',
  diverse: 'Diverse inkomsten',
  huur: 'Huurinkomsten',
  seizoensverhuur: 'Seizoensverhuur',
  energie: 'Zonnepanelen / Energie',
  parking_garage: 'Garage / Parking',
  subsidie_premie: 'Premie / Terugbetaling',
  overig: 'Overige inkomsten',
};

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  maandelijks: 'Maandelijks',
  driemaandelijks: 'Per kwartaal',
  jaarlijks: 'Jaarlijks',
  eenmalig: 'Eenmalig',
};

export const EXPENSE_FREQUENCY_LABELS: Record<ExpenseFrequency, string> = {
  maandelijks: 'Maandelijks',
  driemaandelijks: 'Per kwartaal',
  jaarlijks: 'Jaarlijks',
  variabel: 'Op aanvraag / Variabel',
};

export const SAVINGS_TYPE_LABELS: Record<SavingsProductType, string> = {
  spaarboekje: 'Spaarboekje',
  termijnrekening: 'Termijnrekening',
  pensioensparen: 'Pensioensparen',
  belegging: 'Belegging / Portefeuille',
  overig: 'Overig spaarproduct',
};

export const ASSET_CLASS_LABELS: Record<Exclude<InvestmentAssetClass, ''>, string> = {
  etf: 'ETF / Tracker',
  etc: 'ETC / Grondstoffen',
  aandeel: 'Individueel aandeel',
  obligatie: 'Obligatie / Vastrentend',
  fonds: 'Beleggingsfonds',
  cash: 'Beurs-cash / Geldmarkt',
  crypto: 'Crypto / Alternatief',
};

export const SAVINGS_RETURN_LABELS: Record<SavingsReturnType, string> = {
  kwartaalrendement: 'Kwartaalrendement',
  jaarafrekening: 'Jaarafrekening',
  storting: 'Bijstorting',
  opname: 'Opname',
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  gas: 'Gas',
  elektriciteit: 'Elektriciteit',
  water: 'Water',
  internet_telecom: 'Internet & Telecom',
  verzekering: 'Verzekering',
  rijbelasting: 'Rijbelasting',
  onderhoud: 'Onderhoud',
  herstelling: 'Herstelling',
  belasting_ki: 'Onroerende voorheffing / Belasting',
  overig: 'Overige vaste uitgaven',
};

export const VEHICLE_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'verzekering',
  'rijbelasting',
  'onderhoud',
  'herstelling',
  'overig',
];

export const FUEL_TYPE_LABELS: Record<FuelType, string> = {
  benzine: 'Benzine',
  diesel: 'Diesel',
  hybride: 'Hybride',
  elektrisch: 'Elektrisch',
  lpg_cng: 'LPG / CNG',
};

// Synchronized validation bounds from firebase-blueprint.json
export const FIELD_LIMITS = {
  name: 120,
  personName: 80,
  personRole: 80,
  address: 200,
  financialRegime: 300,
  propertyNotes: 500,
  savingsNotes: 400,
  institution: 100,
  licensePlate: 30,
  ticker: 20,
  isin: 16,
  notes: 300,
} as const;

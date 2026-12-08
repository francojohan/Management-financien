import type {
  ExpenseEntry,
  FuelLog,
  IncomeEntry,
  Property,
  SavingsProduct,
} from '../types/finance';

export interface WealthBucket {
  name: string;
  value: number;
  color: string;
}

export interface InflationPoint {
  label: string;
  cashReal: number;
  cashNominal: number;
  investedReal: number;
  lostPurchasingPower: number;
}

export interface SavingsRateScenario {
  label: string;
  savingsRatePct: number;
  monthlySavings: number;
  yearsToTarget: number | null;
}

export interface MonthlyCashflowPoint {
  month: string;
  income: number;
  expenses: number;
  fuel: number;
  net: number;
}

export function computeWealthBreakdown(
  savingsProducts: SavingsProduct[],
  properties: Property[],
): {
  buckets: WealthBucket[];
  cashTotal: number;
  investTotal: number;
  pensioenTotal: number;
  liquidTotal: number;
  propertyTotal: number;
  weightedCashRatePct: number;
} {
  let cashTotal = 0;
  let cashWeightedRate = 0;
  let investTotal = 0;
  let pensioenTotal = 0;

  for (const p of savingsProducts) {
    if (!p.active) continue;
    const bal = Math.max(0, p.currentBalance || 0);
    if (p.productType === 'pensioensparen') {
      pensioenTotal += bal;
    } else if (p.productType === 'belegging') {
      investTotal += bal;
    } else {
      cashTotal += bal;
      const rate = p.expectedReturnRate > 0 ? p.expectedReturnRate : 1.5;
      cashWeightedRate += bal * rate;
    }
  }

  const propertyTotal = properties
    .filter((p) => p.propertyType !== 'huurwoning')
    .reduce((sum, p) => sum + Math.max(0, p.estimatedValue || 0), 0);

  const buckets: WealthBucket[] = [
    { name: 'Spaargeld & Cash', value: Math.round(cashTotal), color: '#0ea5e9' },
    { name: 'Beleggingen (vrij)', value: Math.round(investTotal), color: '#6366f1' },
    { name: 'Pensioensparen (geblokkeerd)', value: Math.round(pensioenTotal), color: '#f59e0b' },
    { name: 'Vastgoed', value: Math.round(propertyTotal), color: '#10b981' },
  ].filter((b) => b.value > 0);

  return {
    buckets,
    cashTotal: Math.round(cashTotal),
    investTotal: Math.round(investTotal),
    pensioenTotal: Math.round(pensioenTotal),
    liquidTotal: Math.round(cashTotal + investTotal),
    propertyTotal: Math.round(propertyTotal),
    weightedCashRatePct:
      cashTotal > 0 ? Math.round((cashWeightedRate / cashTotal) * 10) / 10 : 1.5,
  };
}

export function computeInflationErosion(
  cashBalance: number,
  cashRatePct: number,
  investReturnPct: number,
  inflationPct: number,
  years: number,
): InflationPoint[] {
  const currentYear = new Date().getFullYear();
  const rCash = cashRatePct / 100;
  const rInv = investReturnPct / 100;
  const inf = inflationPct / 100;
  const points: InflationPoint[] = [];

  for (let y = 0; y <= years; y++) {
    const deflator = Math.pow(1 + inf, y);
    const cashNominal = cashBalance * Math.pow(1 + rCash, y);
    const cashReal = cashNominal / deflator;
    const investedReal = (cashBalance * Math.pow(1 + rInv, y)) / deflator;
    points.push({
      label: y === 0 ? 'Nu' : `${currentYear + y}`,
      cashReal: Math.round(cashReal),
      cashNominal: Math.round(cashNominal),
      investedReal: Math.round(investedReal),
      lostPurchasingPower: Math.round(Math.max(0, cashBalance - cashReal)),
    });
  }

  return points;
}

export function estimateYearsToTarget(
  initialCapital: number,
  monthlyContribution: number,
  realAnnualReturnPct: number,
  targetAmount: number,
): number | null {
  if (targetAmount <= initialCapital) return 0;
  if (monthlyContribution <= 0 && realAnnualReturnPct <= 0) return null;
  const monthlyRate = realAnnualReturnPct / 100 / 12;
  let bal = initialCapital;
  for (let m = 1; m <= 600; m++) {
    bal = bal * (1 + monthlyRate) + monthlyContribution;
    if (bal >= targetAmount) {
      return Math.round((m / 12) * 10) / 10;
    }
  }
  return null;
}

export function computeSavingsRateScenarios(
  initialCapital: number,
  monthlyIncome: number,
  currentMonthlySavings: number,
  realReturnPct: number,
  targetAmount: number,
): SavingsRateScenario[] {
  const baseRate =
    monthlyIncome > 0 ? Math.round((currentMonthlySavings / monthlyIncome) * 1000) / 10 : 0;

  const deltas = [
    { label: 'Huidige spaarquote', deltaPct: 0 },
    { label: '+5% extra sparen', deltaPct: 5 },
    { label: '+10% extra sparen', deltaPct: 10 },
    { label: '+15% extra sparen', deltaPct: 15 },
  ];

  return deltas.map((d) => {
    const rate = Math.max(0, Math.round((baseRate + d.deltaPct) * 10) / 10);
    const monthly =
      monthlyIncome > 0
        ? Math.max(0, Math.round((monthlyIncome * rate) / 100))
        : Math.max(0, currentMonthlySavings);
    return {
      label: d.label,
      savingsRatePct: rate,
      monthlySavings: monthly,
      yearsToTarget: estimateYearsToTarget(initialCapital, monthly, realReturnPct, targetAmount),
    };
  });
}

export function buildMonthlyCashflowHistory(
  incomeEntries: IncomeEntry[],
  expenseEntries: ExpenseEntry[],
  fuelLogs: FuelLog[],
  monthsCount = 12,
): MonthlyCashflowPoint[] {
  const map = new Map<string, { income: number; expenses: number; fuel: number }>();

  const now = new Date();
  for (let i = monthsCount - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    map.set(ym, { income: 0, expenses: 0, fuel: 0 });
  }

  for (const inc of incomeEntries) {
    const ym = (inc.date || '').slice(0, 7);
    const bucket = map.get(ym);
    if (bucket) bucket.income += inc.amount || 0;
  }
  for (const exp of expenseEntries) {
    const ym = (exp.date || '').slice(0, 7);
    const bucket = map.get(ym);
    if (bucket) bucket.expenses += exp.amount || 0;
  }
  for (const fl of fuelLogs) {
    const ym = (fl.date || '').slice(0, 7);
    const bucket = map.get(ym);
    if (bucket) bucket.fuel += fl.totalCost || 0;
  }

  return Array.from(map.entries()).map(([month, v]) => {
    const inc = Math.round(v.income);
    const exp = Math.round(v.expenses);
    const fuel = Math.round(v.fuel);
    return {
      month,
      income: inc,
      expenses: exp,
      fuel,
      net: inc - exp - fuel,
    };
  });
}

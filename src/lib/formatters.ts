import type {
  ExpenseCategory,
  ExpenseEntry,
  FuelLog,
  Property,
  SavingsProduct,
  SavingsReturn,
  Vehicle,
  WealthTimeframe,
} from '../types/finance';

const eurFormatterCache = new Map<number, Intl.NumberFormat>();
const eurPerKmFormatter = new Intl.NumberFormat('nl-BE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const kmFormatter = new Intl.NumberFormat('nl-BE');
const dateNLFormatter = new Intl.DateTimeFormat('nl-BE', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const monthShortFormatter = new Intl.DateTimeFormat('nl-BE', {
  month: 'short',
  year: '2-digit',
});

export function formatEUR(value: number, decimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  let fmt = eurFormatterCache.get(decimals);
  if (!fmt) {
    fmt = new Intl.NumberFormat('nl-BE', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    eurFormatterCache.set(decimals, fmt);
  }
  return fmt.format(safe);
}

export function formatEURPerKm(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  return eurPerKmFormatter.format(value) + ' / km';
}

export function formatKm(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return `${kmFormatter.format(safe)} km`;
}

export function formatDateNL(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dateNLFormatter.format(dt);
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentYear(): number {
  return new Date().getFullYear();
}

export function getYearFromISO(isoDate: string): number {
  if (!isoDate || isoDate.length < 4) return getCurrentYear();
  return Number(isoDate.slice(0, 4)) || getCurrentYear();
}

export function getMonthKey(isoDate: string): string {
  return isoDate.slice(0, 7); // YYYY-MM
}

export function formatMonthShort(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const dt = new Date(y, m - 1, 1);
  return monthShortFormatter.format(dt);
}

export function sanitizeString(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function sanitizeDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : getTodayISO();
}

export interface WealthPoint {
  monthKey: string;
  label: string;
  sparen: number;
  vastgoed: number;
  totaal: number;
  cumulatiefRendement: number;
}

/**
 * Generates monthly wealth growth points across the chosen timeframe.
 * Reconstructs savings balances accurately from product start dates, initial balances,
 * and every logged quarterly return, annual settlement, deposit, or withdrawal.
 */
export function buildWealthSeries(
  products: SavingsProduct[],
  returns: SavingsReturn[],
  properties: Property[],
  timeframe: WealthTimeframe,
): WealthPoint[] {
  const now = new Date();
  const endYear = now.getFullYear();
  const endMonth = now.getMonth() + 1;

  const totalPropertyValue = properties.reduce((sum, p) => sum + (p.estimatedValue || 0), 0);

  // Determine earliest relevant date
  let earliestYM = `${endYear}-${String(endMonth).padStart(2, '0')}`;
  const candidateDates: string[] = [];
  products.forEach((p) => {
    if (p.startDate) candidateDates.push(p.startDate);
  });
  returns.forEach((r) => {
    if (r.date) candidateDates.push(r.date);
  });
  if (candidateDates.length > 0) {
    candidateDates.sort();
    earliestYM = candidateDates[0].slice(0, 7);
  }

  let monthsBack = 12;
  if (timeframe === '6M') monthsBack = 6;
  else if (timeframe === '1J') monthsBack = 12;
  else if (timeframe === '3J') monthsBack = 36;
  else if (timeframe === '5J') monthsBack = 60;
  else {
    // ALLES: from earliest product/return date (min 6 months, max 120 months)
    const [ey, em] = earliestYM.split('-').map(Number);
    const diff = (endYear - ey) * 12 + (endMonth - em) + 1;
    monthsBack = Math.max(6, Math.min(120, diff));
  }

  // Build ordered list of month keys YYYY-MM
  const months: string[] = [];
  for (let i = monthsBack - 1; i >= 0; i--) {
    const dt = new Date(endYear, endMonth - 1 - i, 1);
    const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    months.push(ym);
  }

  // Group returns by productId sorted by date ascending
  const returnsByProduct = new Map<string, SavingsReturn[]>();
  for (const r of returns) {
    const arr = returnsByProduct.get(r.productId) ?? [];
    arr.push(r);
    returnsByProduct.set(r.productId, arr);
  }
  for (const arr of returnsByProduct.values()) {
    arr.sort((a, b) => a.date.localeCompare(b.date));
  }

  return months.map((ym) => {
    let sparen = 0;
    let cumulatiefRendement = 0;

    for (const product of products) {
      const startYM = product.startDate ? product.startDate.slice(0, 7) : '1900-01';
      const pReturns = returnsByProduct.get(product.id) ?? [];

      if (ym < startYM) {
        // Before product started, check if there were earlier returns anyway
        const earlier = pReturns.filter((r) => r.date.slice(0, 7) <= ym);
        if (earlier.length === 0) continue;
      }

      const relevantReturns = pReturns.filter((r) => r.date.slice(0, 7) <= ym);
      if (relevantReturns.length > 0) {
        // Use the balanceAfter of the most recent entry on or before this month
        const latest = relevantReturns[relevantReturns.length - 1];
        sparen += latest.balanceAfter;
        for (const r of relevantReturns) {
          if (r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening') {
            cumulatiefRendement += r.amount;
          }
        }
      } else if (ym >= startYM) {
        // Product exists, no returns yet by this month
        // If this is the current month and no returns exist at all, use currentBalance
        sparen += pReturns.length === 0 ? product.currentBalance : product.initialBalance;
      }
    }

    const vastgoed = totalPropertyValue;
    return {
      monthKey: ym,
      label: formatMonthShort(ym),
      sparen: Math.round(sparen * 100) / 100,
      vastgoed: Math.round(vastgoed * 100) / 100,
      totaal: Math.round((sparen + vastgoed) * 100) / 100,
      cumulatiefRendement: Math.round(cumulatiefRendement * 100) / 100,
    };
  });
}

export interface VehicleCostMetrics {
  vehicle: Vehicle;
  drivenKm: number;
  latestOdometer: number;
  fuelCostTotal: number;
  fuelCostPerKm: number;
  fuelCostPerYear: number;
  totalLiters: number;
  litersPer100Km: number;
  fixedCostBreakdown: Record<ExpenseCategory, number>;
  fixedCostTotal: number;
  totalCost: number;
  totalCostPerKm: number;
  totalCostPerYear: number;
  yearsSpanned: number;
  fuelCount: number;
  linkedExpenseCount: number;
}

/**
 * Calculates comprehensive vehicle costs combining:
 * 1. Direct fuel logs (tankkosten + kilometerstand)
 * 2. Linked fixed expenses (verzekering, rijbelasting, onderhoud, herstelling, overig)
 * Supports filtering by a specific calendar year ('ALL' or YYYY string).
 */
export function calculateVehicleMetrics(
  vehicle: Vehicle,
  allFuelLogs: FuelLog[],
  allExpenseEntries: ExpenseEntry[],
  selectedYear: string,
): VehicleCostMetrics {
  const vehicleFuelAll = allFuelLogs
    .filter((l) => l.vehicleId === vehicle.id)
    .sort((a, b) => a.date.localeCompare(b.date) || a.odometer - b.odometer);

  const vehicleExpensesAll = allExpenseEntries
    .filter((e) => e.vehicleId === vehicle.id)
    .sort((a, b) => a.date.localeCompare(b.date));

  const isAllYears = selectedYear === 'ALL';
  const yearNum = isAllYears ? null : Number(selectedYear);

  const fuelLogs = isAllYears
    ? vehicleFuelAll
    : vehicleFuelAll.filter((l) => getYearFromISO(l.date) === yearNum);

  const linkedExpenses = isAllYears
    ? vehicleExpensesAll
    : vehicleExpensesAll.filter((e) => getYearFromISO(e.date) === yearNum);

  const fuelCostTotal = fuelLogs.reduce((sum, l) => sum + l.amount, 0);
  const totalLiters = fuelLogs.reduce((sum, l) => sum + (l.liters || 0), 0);

  const fixedCostBreakdown: Record<ExpenseCategory, number> = {
    gas: 0,
    elektriciteit: 0,
    water: 0,
    internet_telecom: 0,
    verzekering: 0,
    rijbelasting: 0,
    onderhoud: 0,
    herstelling: 0,
    belasting_ki: 0,
    overig: 0,
  };

  for (const exp of linkedExpenses) {
    fixedCostBreakdown[exp.category] = (fixedCostBreakdown[exp.category] || 0) + exp.amount;
  }

  const fixedCostTotal = linkedExpenses.reduce((sum, e) => sum + e.amount, 0);
  const totalCost = fuelCostTotal + fixedCostTotal;

  // Determine driven km accurately
  let drivenKm = 0;
  let latestOdometer = vehicle.initialOdometer;

  if (vehicleFuelAll.length > 0) {
    latestOdometer = Math.max(
      vehicle.initialOdometer,
      ...vehicleFuelAll.map((l) => l.odometer),
    );
  }

  if (fuelLogs.length > 0) {
    const maxOdoInPeriod = Math.max(...fuelLogs.map((l) => l.odometer));
    if (isAllYears) {
      const minOdo = Math.min(vehicle.initialOdometer, ...fuelLogs.map((l) => l.odometer));
      const baseOdo = vehicle.initialOdometer > 0 ? vehicle.initialOdometer : minOdo;
      drivenKm = Math.max(0, maxOdoInPeriod - baseOdo);
    } else {
      // Find last odometer reading strictly before the selected year, or fall back to initialOdometer / first log of the year
      const priorLogs = vehicleFuelAll.filter((l) => getYearFromISO(l.date) < (yearNum ?? 0));
      let baselineOdo: number;
      if (priorLogs.length > 0) {
        baselineOdo = priorLogs[priorLogs.length - 1].odometer;
      } else if (
        vehicle.initialOdometer > 0 &&
        vehicle.initialOdometer <= Math.min(...fuelLogs.map((l) => l.odometer))
      ) {
        baselineOdo = vehicle.initialOdometer;
      } else {
        baselineOdo = Math.min(...fuelLogs.map((l) => l.odometer));
      }
      drivenKm = Math.max(0, maxOdoInPeriod - baselineOdo);
    }
  }

  // Years spanned for annualized averages
  let yearsSpanned = 1;
  if (isAllYears) {
    const allDates = [
      ...fuelLogs.map((l) => l.date),
      ...linkedExpenses.map((e) => e.date),
    ].sort();
    if (allDates.length >= 2) {
      const first = new Date(allDates[0]).getTime();
      const last = new Date(allDates[allDates.length - 1]).getTime();
      const diffYears = (last - first) / (1000 * 60 * 60 * 24 * 365.25);
      // Count distinct active calendar years as lower bound if logs span multiple years
      const distinctYears = new Set(allDates.map((d) => getYearFromISO(d))).size;
      yearsSpanned = Math.max(1, Math.max(diffYears, distinctYears >= 2 ? distinctYears : 1));
    }
  }

  const fuelCostPerKm = drivenKm > 0 ? fuelCostTotal / drivenKm : 0;
  const totalCostPerKm = drivenKm > 0 ? totalCost / drivenKm : 0;
  const fuelCostPerYear = fuelCostTotal / yearsSpanned;
  const totalCostPerYear = totalCost / yearsSpanned;
  const litersPer100Km = drivenKm > 0 && totalLiters > 0 ? (totalLiters / drivenKm) * 100 : 0;

  return {
    vehicle,
    drivenKm,
    latestOdometer,
    fuelCostTotal,
    fuelCostPerKm,
    fuelCostPerYear,
    totalLiters,
    litersPer100Km,
    fixedCostBreakdown,
    fixedCostTotal,
    totalCost,
    totalCostPerKm,
    totalCostPerYear,
    yearsSpanned,
    fuelCount: fuelLogs.length,
    linkedExpenseCount: linkedExpenses.length,
  };
}

export interface FixedExpenseCategoryBreakdown {
  key: ExpenseCategory | 'tankkosten';
  yearTotal: number;
  monthlyReserve: number;
}

export interface YearlyFixedExpenseSummary {
  year: number;
  totalYear: number;
  monthlyReserve: number;
  count: number;
  deltaPct: number | null;
  categories: FixedExpenseCategoryBreakdown[];
}

/**
 * Aggregates fixed expenses (and optionally fuel logs) per calendar year
 * and calculates the exact monthly reserve (jaarbedrag / 12) + per-category split.
 */
export function buildFixedExpensesHistory(
  expenseEntries: ExpenseEntry[],
  fuelLogs: FuelLog[],
  includeFuel = false,
): YearlyFixedExpenseSummary[] {
  const yearMap = new Map<
    number,
    {
      totalYear: number;
      count: number;
      catTotals: Map<ExpenseCategory | 'tankkosten', number>;
    }
  >();

  const addItem = (year: number, key: ExpenseCategory | 'tankkosten', amount: number) => {
    if (!Number.isFinite(amount) || amount === 0) return;
    let bucket = yearMap.get(year);
    if (!bucket) {
      bucket = { totalYear: 0, count: 0, catTotals: new Map() };
      yearMap.set(year, bucket);
    }
    bucket.totalYear += amount;
    bucket.count += 1;
    bucket.catTotals.set(key, (bucket.catTotals.get(key) || 0) + amount);
  };

  for (const exp of expenseEntries) {
    addItem(getYearFromISO(exp.date), exp.category, exp.amount);
  }

  if (includeFuel) {
    for (const fuel of fuelLogs) {
      addItem(getYearFromISO(fuel.date), 'tankkosten', fuel.amount);
    }
  }

  const yearsAsc = Array.from(yearMap.keys()).sort((a, b) => a - b);
  const rowsAsc: YearlyFixedExpenseSummary[] = yearsAsc.map((year, idx) => {
    const bucket = yearMap.get(year)!;
    const totalYear = Math.round(bucket.totalYear * 100) / 100;
    const monthlyReserve = Math.round((totalYear / 12) * 100) / 100;

    let deltaPct: number | null = null;
    if (idx > 0) {
      const prevBucket = yearMap.get(yearsAsc[idx - 1]);
      if (prevBucket && prevBucket.totalYear > 0) {
        deltaPct = ((totalYear - prevBucket.totalYear) / prevBucket.totalYear) * 100;
      }
    }

    const categories: FixedExpenseCategoryBreakdown[] = Array.from(bucket.catTotals.entries())
      .map(([key, val]) => ({
        key,
        yearTotal: Math.round(val * 100) / 100,
        monthlyReserve: Math.round((val / 12) * 100) / 100,
      }))
      .sort((a, b) => b.yearTotal - a.yearTotal);

    return {
      year,
      totalYear,
      monthlyReserve,
      count: bucket.count,
      deltaPct,
      categories,
    };
  });

  return rowsAsc.reverse();
}


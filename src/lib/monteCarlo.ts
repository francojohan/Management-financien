export type LifeEventType = 'none' | 'buy_house' | 'sell_house';

export interface LifeEventConfig {
  type: LifeEventType;
  year: number; // 1..years
  propertyPrice: number; // buy_house: purchase price; sell_house: net proceeds
  downPaymentPct: number; // buy_house: % of price paid upfront
  closingCostsPct: number; // buy_house: registration/notary fees %
  monthlyCashflowDelta: number; // +/- EUR/month after event (e.g. -1400 new mortgage, or +900 freed mortgage)
  propertyGrowthPct: number; // annual real estate appreciation %
}

export interface MonteCarloParams {
  initialCapital: number;
  initialPropertyValue: number;
  monthlyContribution: number;
  years: number;
  expectedReturnPct: number;
  volatilityPct: number;
  inflationPct: number;
  simulations: number;
  targetAmount: number;
  adjustForInflation: boolean;
  lifeEvent?: LifeEventConfig;
}

export interface MonteCarloYearPoint {
  year: number;
  label: string;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  contributed: number;
  propertyEquity: number;
}

export interface MonteCarloResult {
  series: MonteCarloYearPoint[];
  finalP10: number;
  finalP25: number;
  finalP50: number;
  finalP75: number;
  finalP90: number;
  finalPropertyEquity: number;
  totalContributed: number;
  targetProbabilityPct: number;
  medianRealGain: number;
  cagrMedianPct: number;
  shortfallEvents: number; // count of runs where liquid capital hit 0 after down payment
}

function randomNormal(): number {
  let u1 = 0;
  let u2 = 0;
  while (u1 === 0) u1 = Math.random();
  while (u2 === 0) u2 = Math.random();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Runs a monthly-step Monte Carlo simulation using Geometric Brownian Motion,
 * incorporating optional house buy/sell life events, property appreciation,
 * and inflation deflation.
 */
export function runMonteCarloSimulation(params: MonteCarloParams): MonteCarloResult {
  const years = Math.max(1, Math.min(50, Math.round(params.years)));
  const sims = Math.max(100, Math.min(5000, Math.round(params.simulations)));
  const mu = params.expectedReturnPct / 100;
  const sigma = Math.max(0, params.volatilityPct / 100);
  const inflation = params.inflationPct / 100;
  const dt = 1 / 12;
  const drift = (mu - 0.5 * sigma * sigma) * dt;
  const volStep = sigma * Math.sqrt(dt);

  const event = params.lifeEvent && params.lifeEvent.type !== 'none' ? params.lifeEvent : null;
  const eventYear = event ? Math.max(1, Math.min(years, Math.round(event.year))) : -1;
  const propGrowth = (event?.propertyGrowthPct ?? 2.0) / 100;

  const yearlyBalances: number[][] = Array.from({ length: years + 1 }, () =>
    new Array<number>(sims),
  );
  const propertySeries: number[] = new Array<number>(years + 1).fill(0);
  const contributedSeries: number[] = new Array<number>(years + 1).fill(0);

  let shortfallEvents = 0;

  for (let y = 0; y <= years; y++) {
    let propVal = Math.max(0, params.initialPropertyValue) * Math.pow(1 + propGrowth, y);
    if (event && y >= eventYear) {
      const yearsSinceEvent = y - eventYear;
      if (event.type === 'buy_house') {
        const downRatio = Math.min(1, Math.max(0, event.downPaymentPct / 100));
        // Equity starts at down payment and appreciates with property value
        propVal += event.propertyPrice * (Math.pow(1 + propGrowth, yearsSinceEvent) - (1 - downRatio));
      } else if (event.type === 'sell_house') {
        propVal = Math.max(0, propVal - event.propertyPrice * Math.pow(1 + propGrowth, yearsSinceEvent));
      }
    }
    const deflator = params.adjustForInflation ? Math.pow(1 + inflation, y) : 1;
    propertySeries[y] = Math.round(propVal / deflator);
  }

  for (let s = 0; s < sims; s++) {
    let balance = Math.max(0, params.initialCapital);
    let currentMonthly = params.monthlyContribution;
    let hadShortfall = false;
    yearlyBalances[0][s] = balance;

    for (let y = 1; y <= years; y++) {
      if (event && y === eventYear) {
        if (event.type === 'buy_house') {
          const upfront =
            event.propertyPrice * ((event.downPaymentPct + event.closingCostsPct) / 100);
          if (balance < upfront) hadShortfall = true;
          balance = Math.max(0, balance - upfront);
          currentMonthly += event.monthlyCashflowDelta;
        } else if (event.type === 'sell_house') {
          balance += Math.max(0, event.propertyPrice);
          currentMonthly += event.monthlyCashflowDelta;
        }
      }

      for (let m = 0; m < 12; m++) {
        const z = sigma > 0 ? randomNormal() : 0;
        const growthFactor = Math.exp(drift + volStep * z);
        balance = Math.max(0, balance * growthFactor + currentMonthly);
      }

      const deflator = params.adjustForInflation ? Math.pow(1 + inflation, y) : 1;
      yearlyBalances[y][s] = balance / deflator;
    }

    if (hadShortfall) shortfallEvents += 1;
  }

  let runningContrib = params.initialCapital;
  contributedSeries[0] = Math.round(runningContrib);
  for (let y = 1; y <= years; y++) {
    let monthly = params.monthlyContribution;
    if (event && y >= eventYear) {
      monthly += event.monthlyCashflowDelta;
    }
    runningContrib += monthly * 12;
    const deflator = params.adjustForInflation ? Math.pow(1 + inflation, y) : 1;
    contributedSeries[y] = Math.round(runningContrib / deflator);
  }

  const currentYear = new Date().getFullYear();
  const series: MonteCarloYearPoint[] = [];

  for (let y = 0; y <= years; y++) {
    const sorted = [...yearlyBalances[y]].sort((a, b) => a - b);
    series.push({
      year: currentYear + y,
      label: y === 0 ? 'Nu' : `${currentYear + y}`,
      p10: Math.round(percentile(sorted, 0.1)),
      p25: Math.round(percentile(sorted, 0.25)),
      p50: Math.round(percentile(sorted, 0.5)),
      p75: Math.round(percentile(sorted, 0.75)),
      p90: Math.round(percentile(sorted, 0.9)),
      contributed: contributedSeries[y],
      propertyEquity: propertySeries[y],
    });
  }

  const finalSorted = [...yearlyBalances[years]].sort((a, b) => a - b);
  const targetHits =
    params.targetAmount > 0
      ? finalSorted.filter((v) => v >= params.targetAmount).length
      : 0;
  const targetProbabilityPct =
    params.targetAmount > 0 ? Math.round((targetHits / sims) * 1000) / 10 : 0;

  const last = series[series.length - 1];
  const totalContributed = last.contributed;
  const medianRealGain = last.p50 - totalContributed;
  const cagrMedianPct =
    params.initialCapital > 0 && last.p50 > 0
      ? (Math.pow(last.p50 / params.initialCapital, 1 / years) - 1) * 100
      : 0;

  return {
    series,
    finalP10: last.p10,
    finalP25: last.p25,
    finalP50: last.p50,
    finalP75: last.p75,
    finalP90: last.p90,
    finalPropertyEquity: last.propertyEquity,
    totalContributed,
    targetProbabilityPct,
    medianRealGain,
    cagrMedianPct: Math.round(cagrMedianPct * 10) / 10,
    shortfallEvents,
  };
}

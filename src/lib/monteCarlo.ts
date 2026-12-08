export type LifeEventType = 'none' | 'buy_house' | 'sell_house';
export type PartnerSplitMode = 'proportional' | '50_50' | 'custom';

export interface PartnerSplitConfig {
  enabled: boolean;
  mode: PartnerSplitMode;
  myMonthlyIncome: number;
  partnerMonthlyIncome: number;
  customMyUpfrontPct: number; // 0..100
  customMyMonthlyPct: number; // 0..100
}

export interface LifeEventConfig {
  type: LifeEventType;
  year: number; // 1..years
  propertyPrice: number; // buy_house: purchase price; sell_house: net proceeds
  downPaymentPct: number; // buy_house: % of price paid upfront
  closingCostsPct: number; // buy_house: registration/notary fees %
  mortgageRatePct: number; // annual interest rate %
  loanTermYears: number; // e.g. 20 or 25
  monthlyCashflowDelta: number; // used for sell_house (e.g. +freed mortgage or -lost rent)
  propertyGrowthPct: number; // annual real estate appreciation %
  partnerSplit?: PartnerSplitConfig;
}

export interface MonteCarloParams {
  initialCapital: number;
  initialPropertyValue: number;
  monthlyContribution: number;
  annualContributionGrowthPct: number; // e.g. salary indexation
  annualFeeDragPct: number; // e.g. ETF TER / taxes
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
  totalNetWorthP50: number;
  contributed: number;
  propertyEquity: number;
}

export interface HouseSplitBreakdown {
  totalUpfront: number;
  myUpfront: number;
  partnerUpfront: number;
  totalMonthlyMortgage: number;
  myMonthlyMortgage: number;
  partnerMonthlyMortgage: number;
  myUpfrontPct: number;
  myMonthlyPct: number;
  myEffectiveOwnershipPct: number;
}

export interface MonteCarloResult {
  series: MonteCarloYearPoint[];
  finalP10: number;
  finalP25: number;
  finalP50: number;
  finalP75: number;
  finalP90: number;
  finalPropertyEquity: number;
  finalTotalNetWorthP50: number;
  totalContributed: number;
  targetProbabilityPct: number;
  medianRealGain: number;
  cagrMedianPct: number;
  shortfallEvents: number;
  houseSplit: HouseSplitBreakdown | null;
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

export function computeMonthlyAnnuity(
  principal: number,
  annualRatePct: number,
  termYears: number,
): number {
  if (principal <= 0 || termYears <= 0) return 0;
  const n = Math.round(termYears * 12);
  const r = annualRatePct / 100 / 12;
  if (r <= 0) return principal / n;
  return (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
}

export function computeHouseSplit(event: LifeEventConfig): HouseSplitBreakdown {
  const price = Math.max(0, event.propertyPrice);
  const down = price * (Math.max(0, Math.min(100, event.downPaymentPct)) / 100);
  const closing = price * (Math.max(0, Math.min(30, event.closingCostsPct)) / 100);
  const totalUpfront = down + closing;
  const loanPrincipal = Math.max(0, price - down);
  const totalMonthlyMortgage = computeMonthlyAnnuity(
    loanPrincipal,
    event.mortgageRatePct,
    event.loanTermYears,
  );

  const split = event.partnerSplit;
  let myUpfrontPct = 100;
  let myMonthlyPct = 100;

  if (split && split.enabled) {
    if (split.mode === '50_50') {
      myUpfrontPct = 50;
      myMonthlyPct = 50;
    } else if (split.mode === 'proportional') {
      const totalInc = Math.max(0, split.myMonthlyIncome) + Math.max(0, split.partnerMonthlyIncome);
      const ratio = totalInc > 0 ? (Math.max(0, split.myMonthlyIncome) / totalInc) * 100 : 50;
      myUpfrontPct = Math.round(ratio * 10) / 10;
      myMonthlyPct = Math.round(ratio * 10) / 10;
    } else {
      myUpfrontPct = Math.max(0, Math.min(100, split.customMyUpfrontPct));
      myMonthlyPct = Math.max(0, Math.min(100, split.customMyMonthlyPct));
    }
  }

  const myUpfront = Math.round(totalUpfront * (myUpfrontPct / 100));
  const partnerUpfront = Math.round(totalUpfront - myUpfront);
  const myMonthlyMortgage = Math.round(totalMonthlyMortgage * (myMonthlyPct / 100));
  const partnerMonthlyMortgage = Math.round(totalMonthlyMortgage - myMonthlyMortgage);

  // Effective ownership weight combining upfront capital + loan principal share
  const myLoanShare = loanPrincipal * (myMonthlyPct / 100);
  const myDownShare = down * (myUpfrontPct / 100);
  const myEffectiveOwnershipPct =
    price > 0 ? Math.round(((myDownShare + myLoanShare) / price) * 1000) / 10 : myUpfrontPct;

  return {
    totalUpfront: Math.round(totalUpfront),
    myUpfront,
    partnerUpfront,
    totalMonthlyMortgage: Math.round(totalMonthlyMortgage),
    myMonthlyMortgage,
    partnerMonthlyMortgage,
    myUpfrontPct,
    myMonthlyPct,
    myEffectiveOwnershipPct,
  };
}

/**
 * Runs a monthly-step Monte Carlo simulation using Geometric Brownian Motion,
 * incorporating contribution indexation, fee drag, inflation, and partner-split
 * house buy/sell life events.
 */
export function runMonteCarloSimulation(params: MonteCarloParams): MonteCarloResult {
  const years = Math.max(1, Math.min(50, Math.round(params.years)));
  const sims = Math.max(100, Math.min(5000, Math.round(params.simulations)));
  const netReturnPct = params.expectedReturnPct - (params.annualFeeDragPct || 0);
  const mu = netReturnPct / 100;
  const sigma = Math.max(0, params.volatilityPct / 100);
  const inflation = params.inflationPct / 100;
  const contribGrowth = (params.annualContributionGrowthPct || 0) / 100;
  const dt = 1 / 12;
  const drift = (mu - 0.5 * sigma * sigma) * dt;
  const volStep = sigma * Math.sqrt(dt);

  const event = params.lifeEvent && params.lifeEvent.type !== 'none' ? params.lifeEvent : null;
  const eventYear = event ? Math.max(1, Math.min(years, Math.round(event.year))) : -1;
  const propGrowth = (event?.propertyGrowthPct ?? 2.0) / 100;
  const houseSplit = event && event.type === 'buy_house' ? computeHouseSplit(event) : null;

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
      if (event.type === 'buy_house' && houseSplit) {
        const ownershipFrac = houseSplit.myEffectiveOwnershipPct / 100;
        const downFrac = Math.min(1, Math.max(0, event.downPaymentPct / 100));
        // User's share of equity grows with property appreciation + principal paydown approximation
        const loanFrac = 1 - downFrac;
        const term = Math.max(1, event.loanTermYears || 20);
        const paidOffLoanFrac = loanFrac * Math.min(1, yearsSinceEvent / term);
        const myEquity =
          event.propertyPrice *
          ownershipFrac *
          (Math.pow(1 + propGrowth, yearsSinceEvent) - (loanFrac - paidOffLoanFrac));
        propVal += Math.max(0, myEquity);
      } else if (event.type === 'sell_house') {
        propVal = Math.max(
          0,
          propVal - event.propertyPrice * Math.pow(1 + propGrowth, yearsSinceEvent),
        );
      }
    }
    const deflator = params.adjustForInflation ? Math.pow(1 + inflation, y) : 1;
    propertySeries[y] = Math.round(propVal / deflator);
  }

  for (let s = 0; s < sims; s++) {
    let balance = Math.max(0, params.initialCapital);
    let baseMonthly = params.monthlyContribution;
    let eventMonthlyShift = 0;
    let hadShortfall = false;
    yearlyBalances[0][s] = balance;

    for (let y = 1; y <= years; y++) {
      if (y > 1) {
        baseMonthly = baseMonthly * (1 + contribGrowth);
      }
      if (event && y === eventYear) {
        if (event.type === 'buy_house' && houseSplit) {
          if (balance < houseSplit.myUpfront) hadShortfall = true;
          balance = Math.max(0, balance - houseSplit.myUpfront);
          eventMonthlyShift = -houseSplit.myMonthlyMortgage;
        } else if (event.type === 'sell_house') {
          balance += Math.max(0, event.propertyPrice);
          eventMonthlyShift = event.monthlyCashflowDelta;
        }
      }

      const effectiveMonthly = baseMonthly + eventMonthlyShift;
      for (let m = 0; m < 12; m++) {
        const z = sigma > 0 ? randomNormal() : 0;
        const growthFactor = Math.exp(drift + volStep * z);
        balance = Math.max(0, balance * growthFactor + effectiveMonthly);
      }

      const deflator = params.adjustForInflation ? Math.pow(1 + inflation, y) : 1;
      yearlyBalances[y][s] = balance / deflator;
    }

    if (hadShortfall) shortfallEvents += 1;
  }

  let runningContrib = params.initialCapital;
  let contribMonthly = params.monthlyContribution;
  let contribShift = 0;
  contributedSeries[0] = Math.round(runningContrib);
  for (let y = 1; y <= years; y++) {
    if (y > 1) contribMonthly *= 1 + contribGrowth;
    if (event && y === eventYear) {
      if (event.type === 'buy_house' && houseSplit) {
        contribShift = -houseSplit.myMonthlyMortgage;
      } else if (event.type === 'sell_house') {
        contribShift = event.monthlyCashflowDelta;
      }
    }
    runningContrib += (contribMonthly + contribShift) * 12;
    const deflator = params.adjustForInflation ? Math.pow(1 + inflation, y) : 1;
    contributedSeries[y] = Math.round(runningContrib / deflator);
  }

  const currentYear = new Date().getFullYear();
  const series: MonteCarloYearPoint[] = [];

  for (let y = 0; y <= years; y++) {
    const sorted = [...yearlyBalances[y]].sort((a, b) => a - b);
    const p50 = Math.round(percentile(sorted, 0.5));
    series.push({
      year: currentYear + y,
      label: y === 0 ? 'Nu' : `${currentYear + y}`,
      p10: Math.round(percentile(sorted, 0.1)),
      p25: Math.round(percentile(sorted, 0.25)),
      p50,
      p75: Math.round(percentile(sorted, 0.75)),
      p90: Math.round(percentile(sorted, 0.9)),
      totalNetWorthP50: p50 + propertySeries[y],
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
    finalTotalNetWorthP50: last.totalNetWorthP50,
    totalContributed,
    targetProbabilityPct,
    medianRealGain,
    cagrMedianPct: Math.round(cagrMedianPct * 10) / 10,
    shortfallEvents,
    houseSplit,
  };
}

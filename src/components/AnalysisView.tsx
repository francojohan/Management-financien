import React, { useMemo, useState } from 'react';
import {
  Activity,
  Home,
  Lightbulb,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useFinance } from '../context/FinanceContext';
import { formatEUR } from '../lib/formatters';
import {
  LifeEventConfig,
  LifeEventType,
  runMonteCarloSimulation,
} from '../lib/monteCarlo';

function toMonthlyAmount(amount: number, frequency: string): number {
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

export function AnalysisView() {
  const {
    savingsProducts,
    incomeSources,
    expenseDefinitions,
    properties,
    fuelLogs,
  } = useFinance();

  const workspaceRefined = useMemo(() => {
    const activeSavings = savingsProducts.filter((p) => p.active);
    const totalLiquid = activeSavings.reduce((sum, p) => sum + (p.currentBalance || 0), 0);

    // Weighted expected return & volatility based on product types
    let weightedReturn = 0;
    let weightedVol = 0;
    if (totalLiquid > 0) {
      for (const p of activeSavings) {
        const w = (p.currentBalance || 0) / totalLiquid;
        const defaultRet =
          p.productType === 'belegging' || p.productType === 'pensioensparen' ? 6.5 : 1.8;
        const r = p.expectedReturnRate > 0 ? p.expectedReturnRate : defaultRet;
        const vol =
          p.productType === 'belegging'
            ? 14.5
            : p.productType === 'pensioensparen'
              ? 10.0
              : 1.0;
        weightedReturn += w * r;
        weightedVol += w * vol;
      }
    } else {
      weightedReturn = 5.5;
      weightedVol = 11.0;
    }

    const monthlyIncome = incomeSources
      .filter((s) => s.active)
      .reduce((sum, s) => sum + toMonthlyAmount(s.defaultAmount || 0, s.frequency), 0);

    const monthlyFixedExpense = expenseDefinitions
      .filter((e) => e.active)
      .reduce((sum, e) => sum + toMonthlyAmount(e.amount || 0, e.frequency), 0);

    const totalMortgage = properties.reduce((sum, p) => sum + (p.monthlyMortgage || 0), 0);
    const totalPropertyValue = properties.reduce((sum, p) => sum + (p.estimatedValue || 0), 0);

    // Average monthly fuel cost from last 12 months
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - 1);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    const recentFuel = fuelLogs
      .filter((f) => f.date >= cutoffIso)
      .reduce((sum, f) => sum + (f.totalCost || 0), 0);
    const monthlyFuel = recentFuel / 12;

    const totalMonthlyOutflow = monthlyFixedExpense + totalMortgage + monthlyFuel;
    const netMonthlyCashflow = Math.round(monthlyIncome - totalMonthlyOutflow);

    // Realistic house buying capacity (6-month emergency buffer + 25% upfront = 20% down + 5% costs; max 33% DTI)
    const emergencyBuffer = totalMonthlyOutflow * 6;
    const investableForDown = Math.max(0, totalLiquid - emergencyBuffer);
    const maxPriceByCash = investableForDown / 0.25;
    const maxMonthlyMortgageRoom = Math.max(0, monthlyIncome * 0.33 - totalMortgage);
    // 20-year loan at ~3.5% => ~€5.80/month per €1,000 borrowed
    const maxLoanByIncome = (maxMonthlyMortgageRoom / 5.8) * 1000;
    const maxPriceByIncome = maxLoanByIncome / 0.8;
    const realisticMaxHousePrice = Math.round(Math.min(maxPriceByCash, maxPriceByIncome));

    return {
      initialCapital: Math.round(totalLiquid),
      initialPropertyValue: Math.round(totalPropertyValue),
      monthlyIncome: Math.round(monthlyIncome),
      monthlyOutflow: Math.round(totalMonthlyOutflow),
      monthlyContribution: Math.max(0, netMonthlyCashflow),
      expectedReturnPct: Math.round(weightedReturn * 10) / 10,
      volatilityPct: Math.round(weightedVol * 10) / 10,
      emergencyBuffer: Math.round(emergencyBuffer),
      realisticMaxHousePrice,
      maxMonthlyMortgageRoom: Math.round(maxMonthlyMortgageRoom),
      totalMortgage: Math.round(totalMortgage),
    };
  }, [savingsProducts, incomeSources, expenseDefinitions, properties, fuelLogs]);

  const [initialCapital, setInitialCapital] = useState<number>(workspaceRefined.initialCapital);
  const [initialPropertyValue, setInitialPropertyValue] = useState<number>(
    workspaceRefined.initialPropertyValue,
  );
  const [monthlyContribution, setMonthlyContribution] = useState<number>(
    workspaceRefined.monthlyContribution,
  );
  const [years, setYears] = useState<number>(15);
  const [expectedReturnPct, setExpectedReturnPct] = useState<number>(
    workspaceRefined.expectedReturnPct,
  );
  const [volatilityPct, setVolatilityPct] = useState<number>(workspaceRefined.volatilityPct);
  const [inflationPct, setInflationPct] = useState<number>(2.2);
  const [targetAmount, setTargetAmount] = useState<number>(250000);
  const [simulations, setSimulations] = useState<number>(1000);
  const [adjustForInflation, setAdjustForInflation] = useState<boolean>(true);
  const [runSeed, setRunSeed] = useState<number>(0);

  // Life-event scenario (buy/sell house)
  const [eventType, setEventType] = useState<LifeEventType>('none');
  const [eventYear, setEventYear] = useState<number>(2);
  const [propertyPrice, setPropertyPrice] = useState<number>(
    workspaceRefined.realisticMaxHousePrice > 0
      ? workspaceRefined.realisticMaxHousePrice
      : 325000,
  );
  const [downPaymentPct, setDownPaymentPct] = useState<number>(20);
  const [closingCostsPct, setClosingCostsPct] = useState<number>(5);
  const [monthlyCashflowDelta, setMonthlyCashflowDelta] = useState<number>(-1250);
  const [propertyGrowthPct, setPropertyGrowthPct] = useState<number>(2.2);

  const lifeEvent: LifeEventConfig = useMemo(
    () => ({
      type: eventType,
      year: eventYear,
      propertyPrice,
      downPaymentPct,
      closingCostsPct,
      monthlyCashflowDelta,
      propertyGrowthPct,
    }),
    [
      eventType,
      eventYear,
      propertyPrice,
      downPaymentPct,
      closingCostsPct,
      monthlyCashflowDelta,
      propertyGrowthPct,
    ],
  );

  const result = useMemo(
    () =>
      runMonteCarloSimulation({
        initialCapital,
        initialPropertyValue,
        monthlyContribution,
        years,
        expectedReturnPct,
        volatilityPct,
        inflationPct,
        simulations,
        targetAmount,
        adjustForInflation,
        lifeEvent,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      initialCapital,
      initialPropertyValue,
      monthlyContribution,
      years,
      expectedReturnPct,
      volatilityPct,
      inflationPct,
      simulations,
      targetAmount,
      adjustForInflation,
      lifeEvent,
      runSeed,
    ],
  );

  const resetToWorkspace = () => {
    setInitialCapital(workspaceRefined.initialCapital);
    setInitialPropertyValue(workspaceRefined.initialPropertyValue);
    setMonthlyContribution(workspaceRefined.monthlyContribution);
    setExpectedReturnPct(workspaceRefined.expectedReturnPct);
    setVolatilityPct(workspaceRefined.volatilityPct);
    setRunSeed((s) => s + 1);
  };

  const applyBuyHousePreset = () => {
    const suggestedPrice =
      workspaceRefined.realisticMaxHousePrice > 50000
        ? workspaceRefined.realisticMaxHousePrice
        : 325000;
    const estLoan = suggestedPrice * 0.8;
    const estMonthly = Math.round((estLoan / 1000) * 5.8);
    setEventType('buy_house');
    setEventYear(2);
    setPropertyPrice(suggestedPrice);
    setDownPaymentPct(20);
    setClosingCostsPct(5);
    setMonthlyCashflowDelta(-estMonthly);
  };

  const applySellHousePreset = (propId?: string) => {
    const prop = properties.find((p) => p.id === propId) ?? properties[0];
    setEventType('sell_house');
    setEventYear(2);
    if (prop) {
      setPropertyPrice(Math.round(prop.estimatedValue));
      setMonthlyCashflowDelta(Math.round(prop.monthlyMortgage || 0));
    } else {
      setPropertyPrice(300000);
      setMonthlyCashflowDelta(1000);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Groeiprognose & Monte Carlo</h1>
          <p className="text-sm text-slate-500 mt-1">
            Gebruikt uw actuele spaarproducten, vastgoed, inkomsten, vaste uitgaven en brandstofkosten
            als startpunt voor toekomstsimulaties.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetToWorkspace}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            Laad huidige cijfers
          </button>
          <button
            type="button"
            onClick={() => setRunSeed((s) => s + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Nieuwe simulatie
          </button>
        </div>
      </div>

      {/* Realistic Data-Driven Suggestions */}
      <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-950">
          <Lightbulb className="w-4 h-4 text-indigo-600" />
          <span>Realistische inzichten op basis van uw cijfers</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-indigo-950">
          <div className="bg-white/80 rounded-lg p-3 border border-indigo-100">
            <div className="font-semibold">Maandelijkse spaarcapaciteit</div>
            <div className="mt-1 text-slate-600">
              Inkomsten {formatEUR(workspaceRefined.monthlyIncome, 0)} − uitgaven{' '}
              {formatEUR(workspaceRefined.monthlyOutflow, 0)} ={' '}
              <strong className="text-slate-900">
                {formatEUR(workspaceRefined.monthlyContribution, 0)}/mnd
              </strong>
            </div>
          </div>
          <div className="bg-white/80 rounded-lg p-3 border border-indigo-100">
            <div className="font-semibold">Realistisch aankoopbudget woning</div>
            <div className="mt-1 text-slate-600">
              Met 6 mnd buffer ({formatEUR(workspaceRefined.emergencyBuffer, 0)}), 25% eigen inbreng
              + kosten en max. 33% woonquote:{' '}
              <strong className="text-slate-900">
                {formatEUR(workspaceRefined.realisticMaxHousePrice, 0)}
              </strong>
            </div>
          </div>
          <div className="bg-white/80 rounded-lg p-3 border border-indigo-100">
            <div className="font-semibold">Portefeuillemix & risico</div>
            <div className="mt-1 text-slate-600">
              Gewogen verwacht rendement{' '}
              <strong className="text-slate-900">{workspaceRefined.expectedReturnPct}%</strong> met{' '}
              <strong className="text-slate-900">{workspaceRefined.volatilityPct}%</strong>{' '}
              volatiliteit op {formatEUR(workspaceRefined.initialCapital, 0)} liquide vermogen.
            </div>
          </div>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Mediaan (P50) over {years} jaar</span>
            <TrendingUp className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">{formatEUR(result.finalP50, 0)}</p>
          <p className="text-xs text-slate-500 mt-1">
            + Vastgoed: {formatEUR(result.finalPropertyEquity, 0)}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pessimistisch (P10)</span>
            <ShieldAlert className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">{formatEUR(result.finalP10, 0)}</p>
          <p className="text-xs text-slate-500 mt-1">
            {result.shortfallEvents > 0
              ? `Let op: ${result.shortfallEvents} runs met liquiditeitstekort`
              : '90% kans op minstens dit liquide bedrag'}
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Optimistisch (P90)</span>
            <Sparkles className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">{formatEUR(result.finalP90, 0)}</p>
          <p className="text-xs text-slate-500 mt-1">10% kans op dit bedrag of meer</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Kans op doelbedrag</span>
            <Target className="w-4 h-4 text-slate-700" />
          </div>
          <p className="text-xl font-bold text-slate-900 mt-1">{result.targetProbabilityPct}%</p>
          <p className="text-xs text-slate-500 mt-1">
            Doel: {formatEUR(targetAmount, 0)} ({simulations} runs)
          </p>
        </div>
      </div>

      {/* Parameters + Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Activity className="w-4 h-4 text-slate-600" />
            <span>Simulatieparameters</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Liquide startkapitaal (€)
              </label>
              <input
                type="number"
                min={0}
                step={500}
                value={initialCapital}
                onChange={(e) => setInitialCapital(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Maandelijkse inleg (€)
              </label>
              <input
                type="number"
                step={50}
                value={monthlyContribution}
                onChange={(e) => setMonthlyContribution(Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Looptijd (jaar)
              </label>
              <input
                type="number"
                min={1}
                max={50}
                value={years}
                onChange={(e) =>
                  setYears(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                }
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Doelbedrag (€)
              </label>
              <input
                type="number"
                min={0}
                step={5000}
                value={targetAmount}
                onChange={(e) => setTargetAmount(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Rendement (%/jr)
              </label>
              <input
                type="number"
                step={0.5}
                value={expectedReturnPct}
                onChange={(e) => setExpectedReturnPct(Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Volatiliteit (%/jr)
              </label>
              <input
                type="number"
                min={0}
                step={0.5}
                value={volatilityPct}
                onChange={(e) => setVolatilityPct(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Inflatie (%/jr)
              </label>
              <input
                type="number"
                step={0.1}
                value={inflationPct}
                onChange={(e) => setInflationPct(Number(e.target.value) || 0)}
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Simulaties
              </label>
              <select
                value={simulations}
                onChange={(e) => setSimulations(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value={500}>500</option>
                <option value={1000}>1.000</option>
                <option value={2500}>2.500</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 pt-2 border-t border-slate-100 cursor-pointer">
            <input
              type="checkbox"
              checked={adjustForInflation}
              onChange={(e) => setAdjustForInflation(e.target.checked)}
              className="rounded border-slate-300 text-slate-900"
            />
            <span className="text-xs text-slate-700">
              Corrigeer voor inflatie (koopkracht van vandaag)
            </span>
          </label>

          {/* Life-Event Scenario */}
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Home className="w-4 h-4 text-slate-600" />
                <span>Wat-als scenario (vastgoed)</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setEventType('none')}
                className={`px-2.5 py-1 text-xs rounded-md border ${
                  eventType === 'none'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                Geen
              </button>
              <button
                type="button"
                onClick={applyBuyHousePreset}
                className={`px-2.5 py-1 text-xs rounded-md border ${
                  eventType === 'buy_house'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                Huis kopen
              </button>
              <button
                type="button"
                onClick={() => applySellHousePreset()}
                className={`px-2.5 py-1 text-xs rounded-md border ${
                  eventType === 'sell_house'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                Huis verkopen
              </button>
            </div>

            {eventType !== 'none' && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                {eventType === 'sell_house' && properties.length > 0 && (
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Kies pand om te verkopen
                    </label>
                    <select
                      onChange={(e) => applySellHousePreset(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {properties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatEUR(p.estimatedValue, 0)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    In jaar
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={years}
                    value={eventYear}
                    onChange={(e) => setEventYear(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {eventType === 'buy_house' ? 'Aankoopprijs (€)' : 'Netto verkoopopbrengst (€)'}
                  </label>
                  <input
                    type="number"
                    step={5000}
                    min={0}
                    value={propertyPrice}
                    onChange={(e) => setPropertyPrice(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                {eventType === 'buy_house' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Eigen inbreng (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={downPaymentPct}
                        onChange={(e) => setDownPaymentPct(Number(e.target.value) || 0)}
                        className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Notaris & reg. (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={25}
                        value={closingCostsPct}
                        onChange={(e) => setClosingCostsPct(Number(e.target.value) || 0)}
                        className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Cashflow-impact (€/mnd)
                  </label>
                  <input
                    type="number"
                    step={50}
                    value={monthlyCashflowDelta}
                    onChange={(e) => setMonthlyCashflowDelta(Number(e.target.value) || 0)}
                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Vastgoedgroei (%/jr)
                  </label>
                  <input
                    type="number"
                    step={0.5}
                    value={propertyGrowthPct}
                    onChange={(e) => setPropertyGrowthPct(Number(e.target.value) || 0)}
                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Vermogensprojectie (P10 – P90 bandbreedte)
            </h2>
            <span className="text-xs text-slate-500">
              {adjustForInflation ? 'Reële waarde (vandaag)' : 'Nominale waarde'}
            </span>
          </div>

          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={result.series} margin={{ top: 10, right: 12, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(v) => `€${Math.round(Number(v) / 1000)}k`}
                />
                <Tooltip
                  formatter={(value: number, name: string) => [formatEUR(value, 0), name]}
                  labelFormatter={(label) => `Jaar: ${label}`}
                />
                <Area
                  type="monotone"
                  dataKey="p90"
                  name="Optimistisch (P90)"
                  stroke="none"
                  fill="#6366f1"
                  fillOpacity={0.12}
                />
                <Area
                  type="monotone"
                  dataKey="p75"
                  name="Bovenkant (P75)"
                  stroke="none"
                  fill="#6366f1"
                  fillOpacity={0.16}
                />
                <Area
                  type="monotone"
                  dataKey="p25"
                  name="Onderkant (P25)"
                  stroke="none"
                  fill="#ffffff"
                  fillOpacity={0.75}
                />
                <Line
                  type="monotone"
                  dataKey="p50"
                  name="Mediaan liquide (P50)"
                  stroke="#0f172a"
                  strokeWidth={2.5}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="p10"
                  name="Pessimistisch (P10)"
                  stroke="#d97706"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="contributed"
                  name="Totale inleg"
                  stroke="#10b981"
                  strokeWidth={1.5}
                  strokeDasharray="2 2"
                  dot={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

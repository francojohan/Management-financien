import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Car,
  CheckCircle2,
  Flame,
  Home,
  Lightbulb,
  Lock,
  PieChart as PieChartIcon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useFinance } from '../context/FinanceContext';
import { NumericInput } from './NumericInput';
import { formatEUR } from '../lib/formatters';
import {
  LifeEventConfig,
  LifeEventType,
  PartnerSplitMode,
  runMonteCarloSimulation,
} from '../lib/monteCarlo';
import {
  buildMonthlyCashflowHistory,
  computeInflationErosion,
  computeSavingsRateScenarios,
  computeWealthBreakdown,
  estimateYearsToTarget,
} from '../lib/wealthAnalytics';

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

type AnalysisTab = 'montecarlo' | 'allocation' | 'fire' | 'inflation' | 'cashflow';

export function AnalysisView() {
  const {
    authMode,
    profile,
    persons,
    savingsProducts,
    savingsReturns,
    incomeSources,
    incomeEntries,
    expenseDefinitions,
    expenseEntries,
    properties,
    fuelLogs,
    showToast,
  } = useFinance();

  const hasPartner = Boolean(profile?.partnerMode);
  const [activeTab, setActiveTab] = useState<AnalysisTab>('montecarlo');
  const [jointMyAmount, setJointMyAmount] = useState<number>(0);
  const [jointPartnerAmount, setJointPartnerAmount] = useState<number>(0);
  const [jointNote, setJointNote] = useState<string>(
    'Huur, boodschappen, nutsvoorzieningen & gedeelde leefkosten',
  );
  const [productPcts, setProductPcts] = useState<Record<string, number>>({});
  const [savingAllocation, setSavingAllocation] = useState<boolean>(false);

  useEffect(() => {
    if (authMode !== 'standalone') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/workspace/allocation', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          jointMyAmount?: number;
          jointPartnerAmount?: number;
          jointNote?: string;
          productPcts?: Record<string, number>;
        };
        if (cancelled) return;
        if (typeof data.jointMyAmount === 'number') setJointMyAmount(data.jointMyAmount);
        if (typeof data.jointPartnerAmount === 'number') {
          setJointPartnerAmount(data.jointPartnerAmount);
        }
        if (typeof data.jointNote === 'string' && data.jointNote) setJointNote(data.jointNote);
        if (data.productPcts && typeof data.productPcts === 'object') {
          setProductPcts(data.productPcts);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authMode]);

  const workspaceRefined = useMemo(() => {
    const activeSavings = savingsProducts;
    const totalLiquid = activeSavings.reduce((sum, p) => sum + (p.currentBalance || 0), 0);
    // Locked retirement funds (pensioensparen) cannot be used for emergency buffer or house down payment
    const freeLiquid = activeSavings
      .filter((p) => p.productType !== 'pensioensparen')
      .reduce((sum, p) => sum + (p.currentBalance || 0), 0);
    const lockedPensionTotal = activeSavings
      .filter((p) => p.productType === 'pensioensparen')
      .reduce((sum, p) => sum + (p.currentBalance || 0), 0);

    let weightedReturn = 0;
    let weightedVol = 0;
    if (totalLiquid > 0) {
      for (const p of activeSavings) {
        const w = (p.currentBalance || 0) / totalLiquid;
        const r =
          p.productType === 'belegging'
            ? 6.5
            : p.productType === 'pensioensparen'
              ? 5.0
              : 1.8;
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

    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - 1);
    const cutoffIso = cutoff.toISOString().slice(0, 10);

    const recurringIncome = incomeSources
      .filter((s) => s.active)
      .reduce((sum, s) => sum + toMonthlyAmount(s.defaultAmount || 0, s.frequency), 0);

    // Fallback to last 12 months booked incomes if no recurring sources configured
    const recentBookedIncome = incomeEntries
      .filter((e) => e.date >= cutoffIso)
      .reduce((sum, e) => sum + (e.amount || 0), 0);
    const bookedIncomeMonths = new Set(
      incomeEntries.filter((e) => e.date >= cutoffIso).map((e) => e.date.slice(0, 7)),
    ).size;
    const avgBookedIncome = bookedIncomeMonths > 0 ? recentBookedIncome / bookedIncomeMonths : 0;
    const monthlyIncome = recurringIncome > 0 ? recurringIncome : avgBookedIncome;

    const recurringNonCarFixed = expenseDefinitions
      .filter((e) => e.active && !e.vehicleId)
      .reduce(
        (sum, e) =>
          sum +
          toMonthlyAmount(e.defaultAmount || 0, e.frequency) * ((e.mySharePct ?? 100) / 100),
        0,
      );

    // Non-shared fixed expenses (for Geldstroom & Verdeling when jointMyAmount already covers rent/shared)
    const recurringPersonalOnly = expenseDefinitions
      .filter(
        (e) =>
          e.active &&
          !e.vehicleId &&
          e.category !== 'huur' &&
          !/shared|huur|gemeenschappelijk/i.test(e.name),
      )
      .reduce(
        (sum, e) =>
          sum +
          toMonthlyAmount(e.defaultAmount || 0, e.frequency) * ((e.mySharePct ?? 100) / 100),
        0,
      );

    const hasAnyExpenseDefs = expenseDefinitions.some((e) => e.active);
    const recentBookedNonCarExpense = expenseEntries
      .filter((e) => e.date >= cutoffIso && !e.vehicleId)
      .reduce((sum, e) => sum + (e.amount || 0), 0);
    const avgBookedNonCarExpense = recentBookedNonCarExpense / 12;
    const monthlyFixedWithoutCar = hasAnyExpenseDefs ? recurringNonCarFixed : avgBookedNonCarExpense;

    // Car-specific costs: fuel + car-linked expenses (from LubeLogger / Vaste uitgaven)
    const recentFuel = fuelLogs
      .filter((f) => f.date >= cutoffIso)
      .reduce((sum, f) => sum + (f.amount || 0), 0);
    const monthlyFuel = recentFuel / 12;

    const recurringCarDefs = expenseDefinitions
      .filter((e) => e.active && Boolean(e.vehicleId))
      .reduce((sum, e) => sum + toMonthlyAmount(e.defaultAmount || 0, e.frequency), 0);
    const recentCarBooked =
      expenseEntries
        .filter((e) => e.date >= cutoffIso && Boolean(e.vehicleId))
        .reduce((sum, e) => sum + (e.amount || 0), 0) / 12;
    const monthlyCarMaintenanceAndTax =
      recurringCarDefs > 0 ? recurringCarDefs : recentCarBooked;
    const totalMonthlyCarCost = monthlyFuel + monthlyCarMaintenanceAndTax;

    // Average monthly transfers ("storting") to savings/investment accounts over last 12 months
    const recentTransfers = savingsReturns
      .filter((r) => r.date >= cutoffIso && r.entryType === 'storting' && r.amount > 0)
      .reduce((sum, r) => sum + r.amount, 0);
    const transferMonths = new Set(
      savingsReturns
        .filter((r) => r.date >= cutoffIso && r.entryType === 'storting' && r.amount > 0)
        .map((r) => r.date.slice(0, 7)),
    ).size;
    const avgMonthlyInvestTransfer =
      transferMonths > 0 ? Math.round(recentTransfers / transferMonths) : 0;

    const totalMortgage = properties.reduce(
      (sum, p) => sum + (p.monthlyMortgage || 0) * ((p.mySharePct ?? 100) / 100),
      0,
    );
    const totalPropertyValue = properties
      .filter((p) => p.propertyType !== 'huurwoning')
      .reduce((sum, p) => sum + (p.estimatedValue || 0), 0);

    // Detect partner income from Persons + IncomeSources if configured
    const partnerPerson =
      persons.find((p) => /partner|echtgen|vrouw|man|samenwonend/i.test(p.role || '')) ??
      (persons.length >= 2 ? persons[1] : undefined);
    const detectedPartnerIncome = partnerPerson
      ? Math.round(
          incomeSources
            .filter((s) => s.active && s.personId === partnerPerson.id)
            .reduce((sum, s) => sum + toMonthlyAmount(s.defaultAmount || 0, s.frequency), 0),
        )
      : 0;

    const totalMonthlyOutflow = monthlyFixedWithoutCar + totalMortgage + totalMonthlyCarCost;
    const netMonthlyCashflow = Math.round(monthlyIncome - totalMonthlyOutflow);
    const savingsRatePct =
      monthlyIncome > 0 ? Math.round((netMonthlyCashflow / monthlyIncome) * 1000) / 10 : 0;
    const emergencyRunwayMonths =
      totalMonthlyOutflow > 0 ? Math.round((freeLiquid / totalMonthlyOutflow) * 10) / 10 : 0;
    const fireTarget = Math.round(totalMonthlyOutflow * 12 * 25);

    // Realistic house buying capacity (6-month emergency buffer + 25% upfront = 20% down + 5% costs; max 33% DTI)
    const emergencyBuffer = totalMonthlyOutflow * 6;
    const investableForDown = Math.max(0, freeLiquid - emergencyBuffer);
    const maxPriceByCash = investableForDown / 0.25;
    const maxMonthlyMortgageRoom = Math.max(0, monthlyIncome * 0.33 - totalMortgage);
    const maxLoanByIncome = (maxMonthlyMortgageRoom / 5.8) * 1000;
    const maxPriceByIncome = maxLoanByIncome / 0.8;
    const realisticMaxHousePrice = Math.round(Math.min(maxPriceByCash, maxPriceByIncome));

    return {
      initialCapital: Math.round(totalLiquid),
      initialPropertyValue: Math.round(totalPropertyValue),
      monthlyIncome: Math.round(monthlyIncome),
      monthlyOutflow: Math.round(totalMonthlyOutflow),
      monthlyCarCost: Math.round(totalMonthlyCarCost),
      monthlyContribution: Math.max(0, netMonthlyCashflow),
      avgMonthlyInvestTransfer,
      expectedReturnPct: Math.round(weightedReturn * 10) / 10,
      volatilityPct: Math.round(weightedVol * 10) / 10,
      emergencyBuffer: Math.round(emergencyBuffer),
      realisticMaxHousePrice,
      maxMonthlyMortgageRoom: Math.round(maxMonthlyMortgageRoom),
      totalMortgage: Math.round(totalMortgage),
      savingsRatePct,
      emergencyRunwayMonths,
      fireTarget,
      detectedPartnerIncome,
      freeLiquid: Math.round(freeLiquid),
      lockedPensionTotal: Math.round(lockedPensionTotal),
      monthlyFixedWithoutCar: Math.round(monthlyFixedWithoutCar),
      monthlyPersonalOnly: Math.round(
        hasAnyExpenseDefs ? recurringPersonalOnly : avgBookedNonCarExpense,
      ),
    };
  }, [
    persons,
    savingsProducts,
    savingsReturns,
    incomeSources,
    incomeEntries,
    expenseDefinitions,
    expenseEntries,
    properties,
    fuelLogs,
  ]);

  const [initialCapital, setInitialCapital] = useState<number>(workspaceRefined.initialCapital);
  const [initialPropertyValue, setInitialPropertyValue] = useState<number>(
    workspaceRefined.initialPropertyValue,
  );
  const [monthlyContribution, setMonthlyContribution] = useState<number>(
    workspaceRefined.avgMonthlyInvestTransfer > 0
      ? workspaceRefined.avgMonthlyInvestTransfer
      : workspaceRefined.monthlyContribution,
  );
  const [annualContributionGrowthPct, setAnnualContributionGrowthPct] = useState<number>(2.0);
  const [annualFeeDragPct, setAnnualFeeDragPct] = useState<number>(0.25);
  const [years, setYears] = useState<number>(15);
  const [expectedReturnPct, setExpectedReturnPct] = useState<number>(
    workspaceRefined.expectedReturnPct,
  );
  const [volatilityPct, setVolatilityPct] = useState<number>(workspaceRefined.volatilityPct);
  const [inflationPct, setInflationPct] = useState<number>(2.2);
  const [useTargetGoal, setUseTargetGoal] = useState<boolean>(true);
  const [targetAmount, setTargetAmount] = useState<number>(250000);
  const [simulations, setSimulations] = useState<number>(1000);
  const [adjustForInflation, setAdjustForInflation] = useState<boolean>(true);
  const [runSeed, setRunSeed] = useState<number>(0);

  // Life-event scenario (buy/sell house + partner split)
  const [eventType, setEventType] = useState<LifeEventType>('none');
  const [eventYear, setEventYear] = useState<number>(2);
  const [propertyPrice, setPropertyPrice] = useState<number>(
    workspaceRefined.realisticMaxHousePrice > 50000
      ? workspaceRefined.realisticMaxHousePrice
      : 375000,
  );
  const [downPaymentPct, setDownPaymentPct] = useState<number>(20);
  const [closingCostsPct, setClosingCostsPct] = useState<number>(5);
  const [mortgageRatePct, setMortgageRatePct] = useState<number>(3.4);
  const [loanTermYears, setLoanTermYears] = useState<number>(20);
  const [monthlyCashflowDelta, setMonthlyCashflowDelta] = useState<number>(1000);
  const [propertyGrowthPct, setPropertyGrowthPct] = useState<number>(2.2);

  // Partner cost-splitting (follows account partnerMode setting)
  const [partnerEnabled, setPartnerEnabled] = useState<boolean>(hasPartner);
  useEffect(() => {
    setPartnerEnabled(hasPartner);
  }, [hasPartner]);
  const [partnerMode, setPartnerMode] = useState<PartnerSplitMode>('proportional');
  const [myMonthlyIncome, setMyMonthlyIncome] = useState<number>(
    workspaceRefined.monthlyIncome || 2800,
  );
  const [partnerMonthlyIncome, setPartnerMonthlyIncome] = useState<number>(
    workspaceRefined.detectedPartnerIncome > 0
      ? workspaceRefined.detectedPartnerIncome
      : 3800,
  );
  const [customMyUpfrontPct, setCustomMyUpfrontPct] = useState<number>(50);
  const [customMyMonthlyPct, setCustomMyMonthlyPct] = useState<number>(42);

  const lifeEvent: LifeEventConfig = useMemo(
    () => ({
      type: eventType,
      year: eventYear,
      propertyPrice,
      downPaymentPct,
      closingCostsPct,
      mortgageRatePct,
      loanTermYears,
      monthlyCashflowDelta,
      propertyGrowthPct,
      partnerSplit: {
        enabled: partnerEnabled,
        mode: partnerMode,
        myMonthlyIncome,
        partnerMonthlyIncome,
        customMyUpfrontPct,
        customMyMonthlyPct,
      },
    }),
    [
      eventType,
      eventYear,
      propertyPrice,
      downPaymentPct,
      closingCostsPct,
      mortgageRatePct,
      loanTermYears,
      monthlyCashflowDelta,
      propertyGrowthPct,
      partnerEnabled,
      partnerMode,
      myMonthlyIncome,
      partnerMonthlyIncome,
      customMyUpfrontPct,
      customMyMonthlyPct,
    ],
  );

  const result = useMemo(
    () =>
      runMonteCarloSimulation({
        initialCapital,
        initialPropertyValue,
        monthlyContribution,
        annualContributionGrowthPct,
        annualFeeDragPct,
        years,
        expectedReturnPct,
        volatilityPct,
        inflationPct,
        simulations,
        targetAmount: useTargetGoal ? targetAmount : 0,
        adjustForInflation,
        lifeEvent,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      initialCapital,
      initialPropertyValue,
      monthlyContribution,
      annualContributionGrowthPct,
      annualFeeDragPct,
      years,
      expectedReturnPct,
      volatilityPct,
      inflationPct,
      simulations,
      useTargetGoal,
      targetAmount,
      adjustForInflation,
      lifeEvent,
      runSeed,
    ],
  );

  const wealthBreakdown = useMemo(
    () => computeWealthBreakdown(savingsProducts, properties),
    [savingsProducts, properties],
  );

  const inflationSeries = useMemo(
    () =>
      computeInflationErosion(
        wealthBreakdown.cashTotal,
        wealthBreakdown.weightedCashRatePct,
        expectedReturnPct,
        inflationPct,
        years,
      ),
    [
      wealthBreakdown.cashTotal,
      wealthBreakdown.weightedCashRatePct,
      expectedReturnPct,
      inflationPct,
      years,
    ],
  );

  const realReturnPct = Math.max(-10, expectedReturnPct - inflationPct - annualFeeDragPct);

  const savingsScenarios = useMemo(
    () =>
      computeSavingsRateScenarios(
        initialCapital,
        workspaceRefined.monthlyIncome,
        workspaceRefined.monthlyContribution,
        realReturnPct,
        targetAmount,
      ),
    [
      initialCapital,
      workspaceRefined.monthlyIncome,
      workspaceRefined.monthlyContribution,
      realReturnPct,
      targetAmount,
    ],
  );

  const yearsToFire = useMemo(
    () =>
      workspaceRefined.fireTarget > 0
        ? estimateYearsToTarget(
            initialCapital,
            monthlyContribution,
            realReturnPct,
            workspaceRefined.fireTarget,
          )
        : null,
    [initialCapital, monthlyContribution, realReturnPct, workspaceRefined.fireTarget],
  );

  const cashflowHistory = useMemo(
    () => buildMonthlyCashflowHistory(incomeEntries, expenseEntries, fuelLogs, 12),
    [incomeEntries, expenseEntries, fuelLogs],
  );

  const resetToWorkspace = () => {
    setInitialCapital(workspaceRefined.initialCapital);
    setInitialPropertyValue(workspaceRefined.initialPropertyValue);
    setMonthlyContribution(
      workspaceRefined.avgMonthlyInvestTransfer > 0
        ? workspaceRefined.avgMonthlyInvestTransfer
        : workspaceRefined.monthlyContribution,
    );
    setExpectedReturnPct(workspaceRefined.expectedReturnPct);
    setVolatilityPct(workspaceRefined.volatilityPct);
    setMyMonthlyIncome(workspaceRefined.monthlyIncome || 2800);
    setRunSeed((s) => s + 1);
  };

  const applyBuyHousePreset = () => {
    setEventType('buy_house');
    setEventYear(2);
    setDownPaymentPct(20);
    setClosingCostsPct(5);
    setMortgageRatePct(3.4);
    setLoanTermYears(20);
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

  // Joint buying capacity with partner (33% combined DTI)
  const jointMaxMortgageRoom = Math.max(
    0,
    (myMonthlyIncome + (partnerEnabled ? partnerMonthlyIncome : 0)) * 0.33 -
      workspaceRefined.totalMortgage,
  );
  const jointMaxPriceByIncome = Math.round(((jointMaxMortgageRoom / 5.5) * 1000) / 0.8);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Vermogensanalyse & Prognoses</h1>
          <p className="text-sm text-slate-500 mt-1">
            Combineert uw spaarproducten, beleggingen, vastgoed, autokosten, inkomsten en
            stortingen met partner-kostenverdeling.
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

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'montecarlo', label: 'Monte Carlo & Partner-aankoop', icon: Activity },
            { id: 'allocation', label: 'Geldstroom & Verdeling', icon: Users },
            { id: 'fire', label: 'FIRE, Spaarquote & Buffer', icon: Flame },
            { id: 'inflation', label: 'Vermogensspreiding & Inflatie', icon: PieChartIcon },
            { id: 'cashflow', label: 'Cashflowtrends (12 mnd)', icon: Wallet },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'montecarlo' && (
        <>
          {/* Data-Driven Insights Bar */}
          <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-indigo-950">
              <Lightbulb className="w-4 h-4 text-indigo-600" />
              <span>Automatische kalibratie uit uw app-gegevens</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs text-indigo-950">
              <div className="bg-white/80 rounded-lg p-3 border border-indigo-100">
                <div className="font-semibold">Netto spaarcapaciteit</div>
                <div className="mt-1 text-slate-600">
                  {formatEUR(workspaceRefined.monthlyIncome, 0)} −{' '}
                  {formatEUR(workspaceRefined.monthlyOutflow, 0)} ={' '}
                  <strong className="text-slate-900">
                    {formatEUR(workspaceRefined.monthlyContribution, 0)}/mnd
                  </strong>
                </div>
              </div>
              <div className="bg-white/80 rounded-lg p-3 border border-indigo-100">
                <div className="font-semibold flex items-center gap-1">
                  <Car className="w-3.5 h-3.5 text-purple-600" />
                  Autokosten meegenomen
                </div>
                <div className="mt-1 text-slate-600">
                  Gemiddeld{' '}
                  <strong className="text-slate-900">
                    {formatEUR(workspaceRefined.monthlyCarCost, 0)}/mnd
                  </strong>{' '}
                  (brandstof + taks/onderhoud)
                </div>
              </div>
              <div className="bg-white/80 rounded-lg p-3 border border-indigo-100">
                <div className="font-semibold">Gem. beleggingsstortingen</div>
                <div className="mt-1 text-slate-600">
                  <strong className="text-slate-900">
                    {formatEUR(workspaceRefined.avgMonthlyInvestTransfer, 0)}/mnd
                  </strong>{' '}
                  {workspaceRefined.avgMonthlyInvestTransfer > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setMonthlyContribution(workspaceRefined.avgMonthlyInvestTransfer)
                      }
                      className="ml-1 text-indigo-700 underline"
                    >
                      gebruik
                    </button>
                  )}
                </div>
              </div>
              <div className="bg-white/80 rounded-lg p-3 border border-indigo-100">
                <div className="font-semibold">
                  {hasPartner ? 'Gezamenlijke leencapaciteit' : 'Realistische leencapaciteit'}
                </div>
                <div className="mt-1 text-slate-600">
                  Solo: <strong className="text-slate-900">{formatEUR(workspaceRefined.realisticMaxHousePrice, 0)}</strong>
                  {hasPartner && (
                    <>
                      {' '}• Met partner:{' '}
                      <strong className="text-slate-900">
                        {formatEUR(jointMaxPriceByIncome, 0)}
                      </strong>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Liquide mediaan (P50)</span>
                <TrendingUp className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1">
                {formatEUR(result.finalP50, 0)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Totaal incl. vastgoed:{' '}
                <strong className="text-slate-800">
                  {formatEUR(result.finalTotalNetWorthP50, 0)}
                </strong>
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Pessimistisch (P10)</span>
                <ShieldAlert className="w-4 h-4 text-amber-600" />
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1">
                {formatEUR(result.finalP10, 0)}
              </p>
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
              <p className="text-xl font-bold text-slate-900 mt-1">
                {formatEUR(result.finalP90, 0)}
              </p>
              <p className="text-xs text-slate-500 mt-1">10% kans op dit bedrag of meer</p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4">
              {useTargetGoal ? (
                <>
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>Kans op doelbedrag</span>
                    <Target className="w-4 h-4 text-slate-700" />
                  </div>
                  <p className="text-xl font-bold text-slate-900 mt-1">
                    {result.targetProbabilityPct}%
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Doel: {formatEUR(targetAmount, 0)} over {years} jr
                  </p>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>Scenario over {years} jaar</span>
                    <Target className="w-4 h-4 text-emerald-600" />
                  </div>
                  <p className="text-xl font-bold text-slate-900 mt-1">
                    {result.medianRealGain >= 0 ? '+' : ''}
                    {formatEUR(result.medianRealGain, 0)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Rendement bovenop inleg ({result.cagrMedianPct}%/jr)
                  </p>
                </>
              )}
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
                  <NumericInput
                    min={0}
                    step={500}
                    value={initialCapital}
                    onValueChange={setInitialCapital}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Maandelijkse inleg (€)
                  </label>
                  <NumericInput
                    step={50}
                    value={monthlyContribution}
                    onValueChange={setMonthlyContribution}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Inleggroei / index (%/jr)
                  </label>
                  <NumericInput
                    step={0.5}
                    value={annualContributionGrowthPct}
                    onValueChange={setAnnualContributionGrowthPct}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Looptijd (jaar)
                  </label>
                  <NumericInput
                    min={1}
                    max={50}
                    value={years}
                    onValueChange={(v) => setYears(Math.max(1, Math.min(50, v)))}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Rendement (%/jr)
                  </label>
                  <NumericInput
                    step={0.5}
                    value={expectedReturnPct}
                    onValueChange={setExpectedReturnPct}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Volatiliteit (%/jr)
                  </label>
                  <NumericInput
                    min={0}
                    step={0.5}
                    value={volatilityPct}
                    onValueChange={setVolatilityPct}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Inflatie (%/jr)
                  </label>
                  <NumericInput
                    step={0.1}
                    value={inflationPct}
                    onValueChange={setInflationPct}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Kosten/taks TER (%/jr)
                  </label>
                  <NumericInput
                    min={0}
                    step={0.05}
                    value={annualFeeDragPct}
                    onValueChange={setAnnualFeeDragPct}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="flex items-center justify-between text-xs font-medium text-slate-600 mb-1">
                    <span title="Optioneel streefbedrag dat u binnen de looptijd wilt bereiken">
                      Doelbedrag (€)
                    </span>
                    <input
                      type="checkbox"
                      checked={useTargetGoal}
                      onChange={(e) => setUseTargetGoal(e.target.checked)}
                      title="Doelbedrag aan/uitzetten"
                      className="rounded border-slate-300 text-slate-900"
                    />
                  </label>
                  {useTargetGoal ? (
                    <NumericInput
                      min={0}
                      step={5000}
                      value={targetAmount}
                      onValueChange={setTargetAmount}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <div className="w-full px-2.5 py-1.5 text-xs text-slate-400 border border-slate-200 bg-slate-50 rounded-lg">
                      Uitgeschakeld
                    </div>
                  )}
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

              {/* Life-Event Scenario + Partner Split */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Home className="w-4 h-4 text-slate-600" />
                  <span>Grote aankoop / vastgoedscenario</span>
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
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-2 gap-2.5">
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
                        <NumericInput
                          min={1}
                          max={years}
                          value={eventYear}
                          onValueChange={(v) => setEventYear(Math.max(1, v))}
                          className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {eventType === 'buy_house'
                            ? 'Aankoopprijs (€)'
                            : 'Netto verkoopopbrengst (€)'}
                        </label>
                        <NumericInput
                          step={5000}
                          min={0}
                          value={propertyPrice}
                          onValueChange={setPropertyPrice}
                          className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                        />
                      </div>

                      {eventType === 'buy_house' ? (
                        <>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Eigen inbreng (%)
                            </label>
                            <NumericInput
                              min={0}
                              max={100}
                              value={downPaymentPct}
                              onValueChange={setDownPaymentPct}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Notaris &amp; reg. (%)
                            </label>
                            <NumericInput
                              min={0}
                              max={25}
                              value={closingCostsPct}
                              onValueChange={setClosingCostsPct}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Hypotheekrente (%/jr)
                            </label>
                            <NumericInput
                              min={0}
                              step={0.1}
                              value={mortgageRatePct}
                              onValueChange={setMortgageRatePct}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Looptijd lening (jr)
                            </label>
                            <NumericInput
                              min={5}
                              max={30}
                              value={loanTermYears}
                              onValueChange={(v) => setLoanTermYears(Math.max(5, Math.min(30, v)))}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                            />
                          </div>
                        </>
                      ) : (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Cashflow-impact (€/mnd)
                          </label>
                          <NumericInput
                            step={50}
                            value={monthlyCashflowDelta}
                            onValueChange={setMonthlyCashflowDelta}
                            className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Vastgoedgroei (%/jr)
                        </label>
                        <NumericInput
                          step={0.5}
                          value={propertyGrowthPct}
                          onValueChange={setPropertyGrowthPct}
                          className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>

                    {/* Partner Cost Splitting (only shown when account has partnerMode enabled) */}
                    {eventType === 'buy_house' && hasPartner && (
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={partnerEnabled}
                            onChange={(e) => setPartnerEnabled(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <Users className="w-3.5 h-3.5 text-indigo-600" />
                          <span className="text-xs font-semibold text-slate-900">
                            Kosten delen met partner
                          </span>
                        </label>

                        {partnerEnabled && (
                          <div className="space-y-2.5">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                Verdeelsleutel
                              </label>
                              <select
                                value={partnerMode}
                                onChange={(e) =>
                                  setPartnerMode(e.target.value as PartnerSplitMode)
                                }
                                className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                              >
                                <option value="proportional">
                                  Naar rato van inkomen (aanbevolen)
                                </option>
                                <option value="50_50">50% / 50% gelijk verdeeld</option>
                                <option value="custom">
                                  Aangepast % (inbreng vs. maandlast)
                                </option>
                              </select>
                            </div>

                            {partnerMode === 'proportional' && (
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                    Jouw nettoloon (€/mnd)
                                  </label>
                                  <NumericInput
                                    min={0}
                                    step={100}
                                    value={myMonthlyIncome}
                                    onValueChange={setMyMonthlyIncome}
                                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                    Loon partner (€/mnd)
                                  </label>
                                  <NumericInput
                                    min={0}
                                    step={100}
                                    value={partnerMonthlyIncome}
                                    onValueChange={setPartnerMonthlyIncome}
                                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                  />
                                </div>
                              </div>
                            )}

                            {partnerMode === 'custom' && (
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                    Jouw % inbreng
                                  </label>
                                  <NumericInput
                                    min={0}
                                    max={100}
                                    value={customMyUpfrontPct}
                                    onValueChange={setCustomMyUpfrontPct}
                                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                    Jouw % lening/mnd
                                  </label>
                                  <NumericInput
                                    min={0}
                                    max={100}
                                    value={customMyMonthlyPct}
                                    onValueChange={setCustomMyMonthlyPct}
                                    className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-2 space-y-6">
              <div className="bg-white rounded-xl border border-slate-200 p-5">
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
                    <ComposedChart
                      data={result.series}
                      margin={{ top: 10, right: 12, left: 8, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        tickFormatter={(v) => `€${Math.round(Number(v) / 1000)}k`}
                      />
                      <Tooltip
                        formatter={(value, name) => [
                          formatEUR(Number(value) || 0, 0),
                          String(name ?? ''),
                        ]}
                        labelFormatter={(label) => `Jaar: ${label}`}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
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
                        dataKey="totalNetWorthP50"
                        name="Totaal vermogen incl. vastgoed (P50)"
                        stroke="#4f46e5"
                        strokeWidth={2}
                        dot={false}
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

              {/* Partner Cost-Split Visual Breakdown */}
              {result.houseSplit && (
                <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-indigo-600" />
                      <h3 className="text-sm font-semibold text-slate-900">
                        Verdeling huisaankoop ({formatEUR(propertyPrice, 0)})
                      </h3>
                    </div>
                    <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                      Jouw eigendomsaandeel: {result.houseSplit.myEffectiveOwnershipPct}%
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex justify-between font-semibold text-slate-900">
                        <span>Eigen inbreng + kosten</span>
                        <span>{formatEUR(result.houseSplit.totalUpfront, 0)}</span>
                      </div>
                      <div className="w-full h-3 rounded-full bg-slate-200 overflow-hidden flex">
                        <div
                          className="bg-indigo-600 h-full"
                          style={{ width: `${result.houseSplit.myUpfrontPct}%` }}
                        />
                        <div
                          className="bg-emerald-500 h-full"
                          style={{ width: `${100 - result.houseSplit.myUpfrontPct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>
                          Jij ({result.houseSplit.myUpfrontPct}%):{' '}
                          <strong>{formatEUR(result.houseSplit.myUpfront, 0)}</strong>
                        </span>
                        <span>
                          Partner:{' '}
                          <strong>{formatEUR(result.houseSplit.partnerUpfront, 0)}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                      <div className="flex justify-between font-semibold text-slate-900">
                        <span>Maandelijkse hypotheek ({loanTermYears} jr @ {mortgageRatePct}%)</span>
                        <span>{formatEUR(result.houseSplit.totalMonthlyMortgage, 0)}/mnd</span>
                      </div>
                      <div className="w-full h-3 rounded-full bg-slate-200 overflow-hidden flex">
                        <div
                          className="bg-indigo-600 h-full"
                          style={{ width: `${result.houseSplit.myMonthlyPct}%` }}
                        />
                        <div
                          className="bg-emerald-500 h-full"
                          style={{ width: `${100 - result.houseSplit.myMonthlyPct}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>
                          Jij ({result.houseSplit.myMonthlyPct}%):{' '}
                          <strong>{formatEUR(result.houseSplit.myMonthlyMortgage, 0)}/mnd</strong>
                        </span>
                        <span>
                          Partner:{' '}
                          <strong>
                            {formatEUR(result.houseSplit.partnerMonthlyMortgage, 0)}/mnd
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {activeTab === 'allocation' && (() => {
        const effectiveJointMy = hasPartner ? jointMyAmount : 0;
        const fixedPersonalBase =
          hasPartner && effectiveJointMy > 0
            ? workspaceRefined.monthlyPersonalOnly
            : workspaceRefined.monthlyFixedWithoutCar;
        const personalOutflow = fixedPersonalBase + workspaceRefined.monthlyCarCost;
        const freeToAllocate = Math.max(
          0,
          workspaceRefined.monthlyIncome - effectiveJointMy - personalOutflow,
        );
        const allocatableProducts = savingsProducts.filter(
          (p) => p.productType !== 'pensioensparen',
        );
        const lockedPensionProducts = savingsProducts.filter(
          (p) => p.productType === 'pensioensparen',
        );
        const totalPct = allocatableProducts.reduce(
          (s, p) => s + (productPcts[p.id] ?? 0),
          0,
        );

        const saveAllocation = async () => {
          setSavingAllocation(true);
          try {
            if (authMode === 'standalone') {
              const res = await fetch('/api/workspace/allocation', {
                method: 'PUT',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  jointMyAmount,
                  jointPartnerAmount,
                  jointNote,
                  productPcts,
                }),
              });
              if (!res.ok) throw new Error('Opslaan mislukt');
            }
            const allocatedMonthly = Math.round((freeToAllocate * Math.min(100, totalPct)) / 100);
            if (allocatedMonthly > 0) {
              setMonthlyContribution(allocatedMonthly);
            }
            showToast('Maandelijkse geldverdeling opgeslagen en toegepast op Monte Carlo');
          } catch {
            showToast('Kon geldverdeling niet opslaan');
          } finally {
            setSavingAllocation(false);
          }
        };

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Joint Household Account (when partnerMode is enabled) or Solo Cashflow */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                {hasPartner ? (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-indigo-600" />
                        <h2 className="text-sm font-semibold text-slate-900">
                          Gemeenschappelijke rekening (Partner)
                        </h2>
                      </div>
                      <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                        Totaal: {formatEUR(jointMyAmount + jointPartnerAmount, 0)}/mnd
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Stort elke maand een vast bedrag naar de gezamenlijke rekening voor huur,
                      boodschappen en gedeelde kosten.
                    </p>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Jouw storting (€/mnd)
                        </label>
                        <NumericInput
                          min={0}
                          step={10}
                          value={jointMyAmount}
                          onValueChange={setJointMyAmount}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Storting partner (€/mnd)
                        </label>
                        <NumericInput
                          min={0}
                          step={10}
                          value={jointPartnerAmount}
                          onValueChange={setJointPartnerAmount}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Wat dekt deze rekening?
                      </label>
                      <input
                        type="text"
                        value={jointNote}
                        onChange={(e) => setJointNote(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <div className="flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-indigo-600" />
                      <h2 className="text-sm font-semibold text-slate-900">
                        Maandelijkse geldstroom (Alleen)
                      </h2>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Overzicht van uw netto maandinkomen min uw vaste uitgaven en autokosten.
                      (Zet links bij &ldquo;Huishouden&rdquo; op <strong>Met partner</strong> om
                      een gezamenlijke rekening toe te voegen.)
                    </p>
                  </div>
                )}

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Netto maandinkomen:</span>
                    <strong className="text-slate-900">
                      {formatEUR(workspaceRefined.monthlyIncome, 0)}
                    </strong>
                  </div>
                  {hasPartner && (
                    <div className="flex justify-between">
                      <span className="text-slate-600">− Gemeenschappelijke rekening (jouw deel):</span>
                      <span className="text-slate-900">− {formatEUR(effectiveJointMy, 0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-600">− Eigen vaste uitgaven (excl. huur/auto):</span>
                    <span className="text-slate-900">− {formatEUR(fixedPersonalBase, 0)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">− Gemiddelde autokosten (brandstof + onderhoud/taks):</span>
                    <span className="text-slate-900">
                      − {formatEUR(workspaceRefined.monthlyCarCost, 0)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-slate-200 font-semibold">
                    <span className="text-emerald-800">Vrij te verdelen (sparen/beleggen):</span>
                    <span className="text-emerald-700">{formatEUR(freeToAllocate, 0)}/mnd</span>
                  </div>
                </div>
              </div>

              {/* Percentage Allocation to Savings & Investments */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Verdeling naar Spaarproducten &amp; Beleggingen
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Verdeel de resterende {formatEUR(freeToAllocate, 0)}/mnd procentueel over uw
                      rekeningen.
                    </p>
                  </div>
                  <span
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                      Math.round(totalPct) === 100
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    Totaal: {Math.round(totalPct)}%
                  </span>
                </div>

                {allocatableProducts.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    Voeg eerst spaar- of beleggingsproducten toe (zoals Santander of DEGIRO) onder
                    Spaarproducten.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {allocatableProducts.map((p) => {
                      const pct = productPcts[p.id] ?? 0;
                      const eurPerMonth = Math.round((freeToAllocate * pct) / 100);
                      return (
                        <div
                          key={p.id}
                          className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Huidig saldo: {formatEUR(p.currentBalance, 0)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <NumericInput
                              min={0}
                              max={100}
                              step={5}
                              value={pct}
                              onValueChange={(v) =>
                                setProductPcts((prev) => ({
                                  ...prev,
                                  [p.id]: Math.max(0, Math.min(100, v)),
                                }))
                              }
                              className="w-20 px-2 py-1 text-xs border border-slate-300 rounded-md bg-white text-right"
                            />
                            <span className="text-xs text-slate-500">%</span>
                            <span className="w-24 text-right text-xs font-semibold text-indigo-700">
                              {formatEUR(eurPerMonth, 0)}/mnd
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {lockedPensionProducts.length > 0 && (
                  <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200 text-xs text-amber-950 flex items-start gap-2">
                    <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">
                        Geblokkeerd tot pensioen ({formatEUR(workspaceRefined.lockedPensionTotal, 0)}):
                      </span>{' '}
                      {lockedPensionProducts.map((p) => p.name).join(', ')} wordt apart gevolgd en
                      niet meegeteld als vrije noodbuffer of eigen inbreng.
                    </div>
                  </div>
                )}

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={savingAllocation}
                    onClick={() => void saveAllocation()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {savingAllocation
                      ? 'Opslaan...'
                      : 'Opslaan & toepassen op Monte Carlo'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {activeTab === 'fire' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Huidige spaarquote</span>
                <TrendingUp className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl font-bold text-slate-900">
                {workspaceRefined.savingsRatePct}%
              </p>
              <p className="text-xs text-slate-500">
                {formatEUR(workspaceRefined.monthlyContribution, 0)} / maand netto gespaard
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Noodbuffer (liquide)</span>
                <ShieldCheck className="w-4 h-4 text-sky-600" />
              </div>
              <p className="text-2xl font-bold text-slate-900">
                {workspaceRefined.emergencyRunwayMonths} maanden
              </p>
              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    workspaceRefined.emergencyRunwayMonths >= 6
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                  }`}
                  style={{
                    width: `${Math.min(100, (workspaceRefined.emergencyRunwayMonths / 6) * 100)}%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-slate-500">Richtlijn: minstens 6 maanden uitgaven</p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>FIRE-doel (4%-regel)</span>
                <Flame className="w-4 h-4 text-orange-500" />
              </div>
              <p className="text-2xl font-bold text-slate-900">
                {formatEUR(workspaceRefined.fireTarget, 0)}
              </p>
              <p className="text-xs text-slate-500">
                {yearsToFire !== null
                  ? `Geschatte vrijheidsdatum: ${new Date().getFullYear() + Math.ceil(yearsToFire)} (over ${yearsToFire} jr)`
                  : 'Verhoog spaarquote of rendement om FIRE te bereiken'}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Impact van uw spaarquote op doelbedrag ({formatEUR(targetAmount, 0)})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Hoeveel jaar sneller u uw doel bereikt bij een reëel rendement van{' '}
                {realReturnPct.toFixed(1)}% per jaar.
              </p>
            </div>

            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={savingsScenarios.map((s) => ({
                    ...s,
                    years: s.yearsToTarget ?? 0,
                  }))}
                  margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} unit=" jr" />
                  <Tooltip
                    formatter={(val, _name, props) => {
                      const p = props?.payload as { monthlySavings?: number; savingsRatePct?: number };
                      return [
                        `${Number(val) || 0} jaar (${p?.savingsRatePct ?? 0}% = ${formatEUR(p?.monthlySavings ?? 0, 0)}/mnd)`,
                        'Tijd tot doel',
                      ];
                    }}
                  />
                  <Bar dataKey="years" name="Jaren tot doel" fill="#6366f1" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'inflation' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Vermogenssamenstelling</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Verdeling tussen cash, beleggingen en vastgoed.
              </p>
            </div>
            {wealthBreakdown.buckets.length === 0 ? (
              <p className="text-xs text-slate-500 py-12 text-center">
                Nog geen vermogensgegevens beschikbaar.
              </p>
            ) : (
              <>
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={wealthBreakdown.buckets}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={52}
                        outerRadius={82}
                        paddingAngle={3}
                      >
                        {wealthBreakdown.buckets.map((b) => (
                          <Cell key={b.name} fill={b.color} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(val) => formatEUR(Number(val) || 0, 0)} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-1.5 text-xs">
                  {wealthBreakdown.buckets.map((b) => {
                    const total =
                      wealthBreakdown.cashTotal +
                      wealthBreakdown.investTotal +
                      wealthBreakdown.propertyTotal;
                    const pct = total > 0 ? Math.round((b.value / total) * 100) : 0;
                    return (
                      <div key={b.name} className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 text-slate-700">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: b.color }}
                          />
                          {b.name}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {formatEUR(b.value, 0)} ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Inflatie-erosie op spaargeld ({formatEUR(wealthBreakdown.cashTotal, 0)})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Reële koopkracht aan {wealthBreakdown.weightedCashRatePct}% spaarrente vs.{' '}
                  {expectedReturnPct}% beleggingsrendement bij {inflationPct}% inflatie.
                </p>
              </div>
              {inflationSeries.length > 0 && (
                <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                  Koopkrachtverlies cash over {years} jr:{' '}
                  {formatEUR(inflationSeries[inflationSeries.length - 1].lostPurchasingPower, 0)}
                </span>
              )}
            </div>

            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={inflationSeries}
                  margin={{ top: 10, right: 12, left: 8, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v) => `€${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(v, name) => [formatEUR(Number(v) || 0, 0), String(name ?? '')]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="investedReal"
                    name="Belegd (reële koopkracht)"
                    stroke="#6366f1"
                    fill="#6366f1"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                  <Line
                    type="monotone"
                    dataKey="cashNominal"
                    name="Spaargeld (nominaal)"
                    stroke="#94a3b8"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="cashReal"
                    name="Spaargeld (reële koopkracht)"
                    stroke="#d97706"
                    strokeWidth={2.5}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'cashflow' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Geboekte cashflow laatste 12 maanden
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Maandelijks overzicht van uw geboekte inkomsten, vaste uitgaven, tankbeurten en
              netto resultaat.
            </p>
          </div>
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={cashflowHistory}
                margin={{ top: 10, right: 12, left: 8, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickFormatter={(v) => `€${Math.round(Number(v))}`}
                />
                <Tooltip
                  formatter={(v, name) => [formatEUR(Number(v) || 0, 0), String(name ?? '')]}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="income" name="Inkomsten" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" name="Vaste uitgaven" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="fuel" name="Brandstof" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
                <Line
                  type="monotone"
                  dataKey="net"
                  name="Netto cashflow"
                  stroke="#0f172a"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

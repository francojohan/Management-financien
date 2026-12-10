import { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Plus } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  calculateVehicleMetrics,
  formatEUR,
  formatEURPerKm,
  formatKm,
  getCurrentYear,
  getTodayISO,
  getYearFromISO,
} from '../lib/formatters';
import {
  AppSection,
  EXPENSE_CATEGORY_LABELS,
  FREQUENCY_LABELS,
  INCOME_CATEGORY_LABELS,
  PROPERTY_TYPE_LABELS,
} from '../types/finance';
import { FixedExpensesReserveCard } from './FixedExpensesReserveCard';
import { WealthGrowthChart } from './WealthGrowthChart';

interface DashboardViewProps {
  onNavigate: (section: AppSection) => void;
}

export function DashboardView({ onNavigate }: DashboardViewProps) {
  const {
    profile,
    dataLoading,
    persons,
    properties,
    incomeSources,
    incomeEntries,
    savingsProducts,
    savingsReturns,
    expenseDefinitions,
    expenseEntries,
    vehicles,
    fuelLogs,
    initializeWorkspace,
    addIncomeEntry,
    bookMultipleIncomeEntries,
    addExpenseEntry,
  } = useFinance();

  const currentYear = getCurrentYear();
  const [bookingDate, setBookingDate] = useState(getTodayISO());
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});
  const [customExpAmounts, setCustomExpAmounts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [initLoading, setInitLoading] = useState(false);

  const personMap = useMemo(() => {
    const map = new Map<string, string>();
    persons.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [persons]);

  const propertyMap = useMemo(() => {
    const map = new Map<string, string>();
    properties.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [properties]);

  const totalPropertyValue = useMemo(
    () => properties.reduce((sum, p) => sum + p.estimatedValue, 0),
    [properties],
  );

  const totalPureSavings = useMemo(
    () =>
      savingsProducts
        .filter((p) => p.productType !== 'belegging')
        .reduce((sum, p) => sum + p.currentBalance, 0),
    [savingsProducts],
  );

  const totalInvestments = useMemo(
    () =>
      savingsProducts
        .filter((p) => p.productType === 'belegging')
        .reduce((sum, p) => sum + p.currentBalance, 0),
    [savingsProducts],
  );

  const totalNetWorth = totalPropertyValue + totalPureSavings + totalInvestments;

  const ytdIncomeBreakdown = useMemo(() => {
    let general = 0;
    let property = 0;
    for (const e of incomeEntries) {
      if (getYearFromISO(e.date) !== currentYear) continue;
      if (e.propertyId) property += e.amount;
      else general += e.amount;
    }
    return { total: general + property, general, property };
  }, [incomeEntries, currentYear]);

  const ytdExpenses = useMemo(() => {
    const fixedYtd = expenseEntries
      .filter((e) => getYearFromISO(e.date) === currentYear)
      .reduce((sum, e) => sum + e.amount, 0);
    const fuelYtd = fuelLogs
      .filter((f) => getYearFromISO(f.date) === currentYear)
      .reduce((sum, f) => sum + f.amount, 0);
    return fixedYtd + fuelYtd;
  }, [expenseEntries, fuelLogs, currentYear]);

  const ytdSavingsYield = useMemo(
    () =>
      savingsReturns
        .filter(
          (r) =>
            r.year === currentYear &&
            (r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening'),
        )
        .reduce((sum, r) => sum + r.amount, 0),
    [savingsReturns, currentYear],
  );

  const vehicleSummaries = useMemo(
    () =>
      vehicles.map((v) =>
        calculateVehicleMetrics(v, fuelLogs, expenseEntries, String(currentYear)),
      ),
    [vehicles, fuelLogs, expenseEntries, currentYear],
  );

  const fleetTotals = useMemo(() => {
    const totalCost = vehicleSummaries.reduce((s, m) => s + m.totalCost, 0);
    const totalKm = vehicleSummaries.reduce((s, m) => s + m.drivenKm, 0);
    return {
      totalCost,
      totalKm,
      avgPerKm: totalKm > 0 ? totalCost / totalKm : 0,
    };
  }, [vehicleSummaries]);

  const activeSources = useMemo(
    () => incomeSources.filter((s) => s.active && (s.propertyId === '' || propertyMap.has(s.propertyId))),
    [incomeSources, propertyMap],
  );

  const monthlyActiveSources = useMemo(
    () => activeSources.filter((s) => s.frequency === 'maandelijks'),
    [activeSources],
  );

  const activeExpenseDefs = useMemo(
    () => expenseDefinitions.filter((d) => d.active),
    [expenseDefinitions],
  );

  const handleInit = async (mode: 'three_properties' | 'with_templates' | 'empty') => {
    setInitLoading(true);
    try {
      await initializeWorkspace(mode);
    } finally {
      setInitLoading(false);
    }
  };

  const handleBookSource = async (sourceId: string) => {
    const src = incomeSources.find((s) => s.id === sourceId);
    if (!src) return;
    const raw = customAmounts[src.id];
    const amt = raw !== undefined && raw !== '' ? Number(raw) : src.defaultAmount;
    if (!Number.isFinite(amt) || amt <= 0) return;
    setBusyId(src.id);
    try {
      await addIncomeEntry({
        propertyId: src.propertyId,
        personId: src.personId || '',
        category: src.category,
        sourceId: src.id,
        sourceName: src.name,
        amount: amt,
        date: bookingDate,
        notes: `Periodieke boeking (${FREQUENCY_LABELS[src.frequency]})`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleBookAllMonthly = async () => {
    if (monthlyActiveSources.length === 0) return;
    setBusyId('ALL_MONTHLY');
    try {
      const entries = monthlyActiveSources
        .map((src) => {
          const raw = customAmounts[src.id];
          const amt = raw !== undefined && raw !== '' ? Number(raw) : src.defaultAmount;
          return {
            propertyId: src.propertyId,
            personId: src.personId || '',
            category: src.category,
            sourceId: src.id,
            sourceName: src.name,
            amount: amt,
            date: bookingDate,
            notes: 'Maandelijkse batchboeking via dashboard',
          };
        })
        .filter((e) => Number.isFinite(e.amount) && e.amount > 0);
      await bookMultipleIncomeEntries(entries);
    } finally {
      setBusyId(null);
    }
  };

  const handleBookExpenseDef = async (defId: string) => {
    const def = expenseDefinitions.find((d) => d.id === defId);
    if (!def) return;
    const raw = customExpAmounts[def.id];
    const amt = raw !== undefined && raw !== '' ? Number(raw) : def.defaultAmount;
    if (!Number.isFinite(amt) || amt === 0) return;
    setBusyId(def.id);
    try {
      await addExpenseEntry({
        definitionId: def.id,
        name: def.name,
        category: def.category,
        amount: amt,
        date: bookingDate,
        propertyId: def.propertyId,
        vehicleId: def.vehicleId,
        notes: 'Geboekt vanuit vaste uitgave-sjabloon',
      });
    } finally {
      setBusyId(null);
    }
  };

  const showOnboarding = !dataLoading && !profile?.initializedDefaults && properties.length === 0;

  return (
    <div className="space-y-8">
      {showOnboarding && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8">
          <div className="max-w-3xl">
            <h2 className="text-xl font-bold text-slate-900">
              Welkom bij VermogenBeheer — Stel uw 3 woningen in
            </h2>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Start direct met uw drie standaardwoningen met elk een eigen financiële regeling
              (Hoofdwoning, Verhuurde woning en Tweede verblijf). U kunt nadien elk detail,
              inkomstenbron, spaarproduct of voertuig vrij aanpassen.
            </p>
            <div className="flex flex-wrap items-center gap-3 mt-6">
              <button
                type="button"
                disabled={initLoading}
                onClick={() => handleInit('with_templates')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4" />
                {initLoading
                  ? 'Bezig met instellen...'
                  : 'Start met 3 woningen + standaardsjablonen'}
              </button>
              <button
                type="button"
                disabled={initLoading}
                onClick={() => handleInit('three_properties')}
                className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
              >
                Alleen de 3 woningen aanmaken
              </button>
              <button
                type="button"
                disabled={initLoading}
                onClick={() => handleInit('empty')}
                className="px-4 py-2.5 text-sm font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              >
                Leeg beginnen
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Totaal vermogen</p>
          <p className="text-2xl font-bold text-slate-900 font-num mt-2">
            {formatEUR(totalNetWorth, 0)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Vastgoed {formatEUR(totalPropertyValue, 0)} · Sparen {formatEUR(totalPureSavings, 0)} ·
            Beleggen {formatEUR(totalInvestments, 0)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">
            Totale inkomsten ({currentYear})
          </p>
          <p className="text-2xl font-bold text-emerald-700 font-num mt-2">
            {formatEUR(ytdIncomeBreakdown.total)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Algemeen {formatEUR(ytdIncomeBreakdown.general, 0)} · Vastgoed{' '}
            {formatEUR(ytdIncomeBreakdown.property, 0)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">
            Uitgaven & brandstof ({currentYear})
          </p>
          <p className="text-2xl font-bold text-slate-900 font-num mt-2">
            {formatEUR(ytdExpenses)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Rendement sparen {currentYear}:{' '}
            <span className="font-num text-emerald-700">+{formatEUR(ytdSavingsYield)}</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">
            Totale autokost ({currentYear})
          </p>
          <p className="text-2xl font-bold text-slate-900 font-num mt-2">
            {fleetTotals.avgPerKm > 0 ? formatEURPerKm(fleetTotals.avgPerKm) : formatEUR(fleetTotals.totalCost)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {vehicles.length} {vehicles.length === 1 ? 'auto' : "auto's"} ·{' '}
            {formatEUR(fleetTotals.totalCost)} / {formatKm(fleetTotals.totalKm)}
          </p>
        </div>
      </section>

      {/* Wealth Growth Chart */}
      <WealthGrowthChart
        products={savingsProducts}
        returns={savingsReturns}
        properties={properties}
        defaultMode="totaal"
        title="Vermogensgroei overzicht"
      />

      {/* Historical Fixed Expenses & Monthly Reserve (Jaarbedrag / 12) */}
      <FixedExpensesReserveCard
        expenseEntries={expenseEntries}
        fuelLogs={fuelLogs}
        onNavigate={onNavigate}
      />

      {/* Periodic Quick Booking Panels */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Quick Periodic Property Income Booking */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Terugkerende inkomsten snel boeken
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Loon, pensioen, onderhoudsgeld, huur of diverse inkomsten met één klik boeken
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={bookingDate}
                onChange={(e) => setBookingDate(e.target.value)}
                aria-label="Boekingsdatum"
                className="px-2.5 py-1.5 text-xs font-num border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
              {monthlyActiveSources.length > 1 && (
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={handleBookAllMonthly}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {busyId === 'ALL_MONTHLY' ? 'Bezig...' : 'Alle maandelijkse'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('inkomsten')}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Beheren
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {activeSources.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-slate-700">
                Nog geen terugkerende inkomstenbronnen gedefinieerd
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Definieer terugkerende bronnen (zoals loon, pensioen, onderhoudsgeld, huur of
                diverse inkomsten) om ze hier periodiek met één klik te boeken.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('inkomsten')}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Inkomstenbronnen beheren
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {activeSources.map((src) => {
                const valueStr =
                  customAmounts[src.id] !== undefined
                    ? customAmounts[src.id]
                    : String(src.defaultAmount);
                return (
                  <div
                    key={src.id}
                    className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{src.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        {src.personId && personMap.get(src.personId)
                          ? `${personMap.get(src.personId)} · `
                          : ''}
                        {INCOME_CATEGORY_LABELS[src.category]}
                        {src.propertyId && propertyMap.get(src.propertyId)
                          ? ` · ${propertyMap.get(src.propertyId)}`
                          : ''}{' '}
                        · {FREQUENCY_LABELS[src.frequency]}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                          €
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={valueStr}
                          onChange={(e) =>
                            setCustomAmounts((prev) => ({ ...prev, [src.id]: e.target.value }))
                          }
                          aria-label={`Bedrag voor ${src.name}`}
                          className="w-28 pl-6 pr-2.5 py-1.5 text-xs font-num text-right border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => handleBookSource(src.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {busyId === src.id ? 'Boeken...' : '+ Boek'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Quick Fixed Expenses Booking */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Vaste uitgaven boeken</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Boek gedefinieerde vaste kosten op datum ({bookingDate})
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('uitgaven')}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Alle kosten
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {activeExpenseDefs.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-slate-700">Nog geen sjablonen ingesteld</p>
              <p className="text-xs text-slate-500 mt-1">
                Definieer terugkerende kosten zoals gas, elektriciteit, autoverzekering of
                rijbelasting.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('uitgaven')}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Vaste uitgaven instellen
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {activeExpenseDefs.slice(0, 6).map((def) => {
                const valueStr =
                  customExpAmounts[def.id] !== undefined
                    ? customExpAmounts[def.id]
                    : String(def.defaultAmount);
                return (
                  <div
                    key={def.id}
                    className="px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{def.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        {EXPENSE_CATEGORY_LABELS[def.category]}
                        {def.propertyId && propertyMap.get(def.propertyId)
                          ? ` · ${propertyMap.get(def.propertyId)}`
                          : ''}
                        {def.vehicleId ? ' · Autokost' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        step="0.01"
                        value={valueStr}
                        onChange={(e) =>
                          setCustomExpAmounts((prev) => ({ ...prev, [def.id]: e.target.value }))
                        }
                        aria-label={`Bedrag voor ${def.name}`}
                        className="w-24 px-2.5 py-1.5 text-xs font-num text-right border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                      />
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => handleBookExpenseDef(def.id)}
                        className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {busyId === def.id ? '...' : 'Boek'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Properties & Vehicles Snapshot */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Uw vastgoedportefeuille</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Overzicht van regelingen, waarde en inkomsten in {currentYear}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('vastgoed')}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Beheren
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {properties.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">Nog geen woningen toegevoegd.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">Vastgoed & regeling</th>
                    <th className="py-3 px-4 text-right">Waarde</th>
                    <th className="py-3 px-6 text-right">Inkomsten {currentYear}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {properties.map((prop) => {
                    const propYtd = incomeEntries
                      .filter(
                        (e) => e.propertyId === prop.id && getYearFromISO(e.date) === currentYear,
                      )
                      .reduce((s, e) => s + e.amount, 0);
                    return (
                      <tr key={prop.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3.5 px-6">
                          <p className="font-medium text-slate-900">{prop.name}</p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {PROPERTY_TYPE_LABELS[prop.propertyType]}
                            {prop.financialRegime ? ` · ${prop.financialRegime}` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-right font-num text-slate-700 whitespace-nowrap">
                          {formatEUR(prop.estimatedValue, 0)}
                        </td>
                        <td className="py-3.5 px-6 text-right font-num font-medium text-emerald-700 whitespace-nowrap">
                          {formatEUR(propYtd)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Wagenpark ({currentYear})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Tanken + verzekering, rijbelasting, onderhoud & herstelling
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('autos')}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Details
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {vehicleSummaries.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              Nog geen auto&apos;s toegevoegd. Voeg een voertuig toe om tankkosten en totale
              kilometerprijs te berekenen.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {vehicleSummaries.map((m) => (
                <div key={m.vehicle.id} className="px-6 py-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">
                      {m.vehicle.name}
                      {m.vehicle.licensePlate ? (
                        <span className="font-normal text-slate-500">
                          {' '}
                          · {m.vehicle.licensePlate}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-sm font-semibold font-num text-slate-900 whitespace-nowrap">
                      {formatEURPerKm(m.totalCostPerKm)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mt-1.5">
                    <span>
                      Tanken: <strong className="font-num text-slate-700">{formatEUR(m.fuelCostTotal)}</strong> ·
                      Vaste kosten:{' '}
                      <strong className="font-num text-slate-700">{formatEUR(m.fixedCostTotal)}</strong>
                    </span>
                    <span className="font-num">{formatKm(m.drivenKm)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

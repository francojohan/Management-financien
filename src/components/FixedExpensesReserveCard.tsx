import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Upload } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildFixedExpensesHistory,
  formatEUR,
  getCurrentYear,
} from '../lib/formatters';
import {
  AppSection,
  EXPENSE_CATEGORY_LABELS,
  ExpenseEntry,
  FuelLog,
} from '../types/finance';

interface FixedExpensesReserveCardProps {
  expenseEntries: ExpenseEntry[];
  fuelLogs: FuelLog[];
  onNavigate: (section: AppSection) => void;
}

export function FixedExpensesReserveCard({
  expenseEntries,
  fuelLogs,
  onNavigate,
}: FixedExpensesReserveCardProps) {
  const currentYear = getCurrentYear();
  const [includeFuel, setIncludeFuel] = useState(false);
  const [expandedYear, setExpandedYear] = useState<number | null>(null);

  const history = useMemo(
    () => buildFixedExpensesHistory(expenseEntries, fuelLogs, includeFuel),
    [expenseEntries, fuelLogs, includeFuel],
  );

  // Recommend monthly reserve based on completed historical years (or all years if only current year exists)
  const summaryStats = useMemo(() => {
    if (history.length === 0) {
      return {
        avgMonthly: 0,
        maxMonthly: 0,
        maxYear: null as number | null,
        latestCompleteMonthly: 0,
        latestCompleteYear: null as number | null,
        basisLabel: 'Nog geen gegevens',
      };
    }

    const completedYears = history.filter((row) => row.year < currentYear);
    const referenceRows = completedYears.length > 0 ? completedYears : history;

    const avgMonthly =
      referenceRows.reduce((sum, r) => sum + r.monthlyReserve, 0) / referenceRows.length;

    const highestRow = referenceRows.reduce((best, r) =>
      r.totalYear > best.totalYear ? r : best,
    );

    const latestRow = referenceRows[0]; // sorted descending

    return {
      avgMonthly,
      maxMonthly: highestRow.monthlyReserve,
      maxYear: highestRow.year,
      latestCompleteMonthly: latestRow.monthlyReserve,
      latestCompleteYear: latestRow.year,
      basisLabel:
        completedYears.length > 0
          ? `${completedYears.length} ${completedYears.length === 1 ? 'volledig boekjaar' : 'volledige boekjaren'}`
          : `${currentYear} (lopend jaar)`,
    };
  }, [history, currentYear]);

  const chartData = useMemo(
    () =>
      [...history]
        .reverse()
        .map((row) => ({
          year: String(row.year),
          maandbedrag: Math.round(row.monthlyReserve * 100) / 100,
          jaarbedrag: Math.round(row.totalYear * 100) / 100,
        })),
    [history],
  );

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-6 py-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Historisch overzicht vaste kosten & maandelijkse provisie
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Jaarbedrag en maandbedrag (jaarbedrag ÷ 12) zodat u elke maand exact hetzelfde bedrag op
            uw vaste-kostenrekening kunt reserveren
          </p>
        </div>

        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setIncludeFuel(false)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              !includeFuel
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Alleen vaste kosten
          </button>
          <button
            type="button"
            onClick={() => setIncludeFuel(true)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              includeFuel
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Incl. tankkosten
          </button>
        </div>
      </div>

      {history.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-medium text-slate-700">
            Nog geen historische vaste kosten geregistreerd
          </p>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Boek uw vaste uitgaven of importeer voorgaande jaren via Excel/CSV om automatisch het
            benodigde maandelijkse provisiebedrag (jaarbedrag ÷ 12) te berekenen.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
            <button
              type="button"
              onClick={() => onNavigate('uitgaven')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Vaste uitgaven invoeren
            </button>
            <button
              type="button"
              onClick={() => onNavigate('import')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Historiek importeren (Excel/CSV)
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 3-Column Reserve Recommendation Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-100 border-b border-slate-200 bg-slate-50/50">
            <div className="px-6 py-4">
              <p className="text-xs text-slate-500">
                Gemiddelde maandprovisie (jaar ÷ 12)
              </p>
              <p className="text-2xl font-bold font-num text-slate-900 mt-1">
                {formatEUR(summaryStats.avgMonthly)}
                <span className="text-xs font-normal text-slate-500"> / mnd</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Basis: {summaryStats.basisLabel}
              </p>
            </div>

            <div className="px-6 py-4">
              <p className="text-xs text-slate-500">
                Veilige buffer (hoogste jaar ÷ 12)
              </p>
              <p className="text-2xl font-bold font-num text-slate-900 mt-1">
                {formatEUR(summaryStats.maxMonthly)}
                <span className="text-xs font-normal text-slate-500"> / mnd</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Piekjaar {summaryStats.maxYear} · voorkomt tekorten in duurdere jaren
              </p>
            </div>

            <div className="px-6 py-4">
              <p className="text-xs text-slate-500">
                Laatste referentiejaar ({summaryStats.latestCompleteYear})
              </p>
              <p className="text-2xl font-bold font-num text-slate-900 mt-1">
                {formatEUR(summaryStats.latestCompleteMonthly)}
                <span className="text-xs font-normal text-slate-500"> / mnd</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Jaarbedrag {formatEUR(summaryStats.latestCompleteMonthly * 12)}
              </p>
            </div>
          </div>

          {/* Visual Bar Comparison (shown when 2+ years available) */}
          {chartData.length >= 2 && (
            <div className="px-6 pt-5 pb-4 border-b border-slate-100">
              <p className="text-xs font-medium text-slate-500 mb-3">
                Evolutie maandelijks provisiebedrag (jaarbedrag ÷ 12) per jaar
              </p>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="year"
                      tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono, monospace' }}
                      axisLine={{ stroke: '#e2e8f0' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono, monospace' }}
                      axisLine={false}
                      tickLine={false}
                      width={74}
                      tickFormatter={(v: number) => `€${Math.round(v)}`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#ffffff',
                        borderColor: '#e2e8f0',
                        borderRadius: '8px',
                        fontSize: '12px',
                        boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                      }}
                      formatter={(value: unknown, name: unknown) => [
                        formatEUR(Number(value) || 0),
                        String(name) === 'maandbedrag' ? 'Maandbedrag (÷ 12)' : 'Jaarbedrag',
                      ]}
                    />
                    <Bar dataKey="maandbedrag" fill="#0f172a" radius={[4, 4, 0, 0]} maxBarSize={44} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Historical Yearly Table with Expandable Category Breakdown */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Jaar</th>
                  <th className="py-3 px-4 text-right">Boekingen</th>
                  <th className="py-3 px-4 text-right">Jaarbedrag</th>
                  <th className="py-3 px-4 text-right">Maandbedrag (÷ 12)</th>
                  <th className="py-3 px-6 text-right">t.o.v. vorig jaar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {history.map((row) => {
                  const isExpanded = expandedYear === row.year;
                  const isCurrent = row.year === currentYear;
                  return (
                    <React.Fragment key={row.year}>
                      <tr
                        onClick={() => setExpandedYear(isExpanded ? null : row.year)}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-6 whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <span className="font-num font-semibold text-slate-900">
                              {row.year}
                            </span>
                            {isCurrent && (
                              <span className="text-xs text-slate-500">· lopend jaar</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-num text-xs text-slate-500 whitespace-nowrap">
                          {row.count}
                        </td>
                        <td className="py-3.5 px-4 text-right font-num text-slate-700 whitespace-nowrap">
                          {formatEUR(row.totalYear)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-num font-bold text-slate-900 whitespace-nowrap">
                          {formatEUR(row.monthlyReserve)} / mnd
                        </td>
                        <td className="py-3.5 px-6 text-right font-num text-xs whitespace-nowrap">
                          {row.deltaPct === null ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <span
                              className={
                                row.deltaPct > 0 ? 'text-red-700' : 'text-emerald-700'
                              }
                            >
                              {row.deltaPct > 0 ? '+' : ''}
                              {row.deltaPct.toFixed(1)}%
                            </span>
                          )}
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={5} className="px-6 py-4">
                            <p className="text-xs font-medium text-slate-600 mb-2.5">
                              Uitsplitsing per kostencategorie in {row.year} (jaarbedrag en
                              maandelijkse provisie ÷ 12)
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-xs">
                              {row.categories.map((cat) => (
                                <div
                                  key={cat.key}
                                  className="flex items-baseline justify-between gap-2 py-1.5 border-b border-slate-200/70"
                                >
                                  <span className="text-slate-700 truncate">
                                    {cat.key === 'tankkosten'
                                      ? 'Tankkosten'
                                      : EXPENSE_CATEGORY_LABELS[cat.key]}
                                  </span>
                                  <span className="font-num text-slate-900 whitespace-nowrap">
                                    {formatEUR(cat.yearTotal)}{' '}
                                    <span className="text-slate-500">
                                      ({formatEUR(cat.monthlyReserve)}/mnd)
                                    </span>
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-6 py-3 bg-slate-50/50 border-t border-slate-100 text-xs text-slate-500">
            Klik op een jaartal om de uitsplitsing per categorie (gas, elektriciteit, verzekering,
            rijbelasting, enz.) te bekijken.
          </div>
        </>
      )}
    </section>
  );
}

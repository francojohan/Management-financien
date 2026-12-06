import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { buildWealthSeries, formatEUR } from '../lib/formatters';
import type { Property, SavingsProduct, SavingsReturn, WealthTimeframe } from '../types/finance';

interface WealthGrowthChartProps {
  products: SavingsProduct[];
  returns: SavingsReturn[];
  properties: Property[];
  defaultMode?: 'totaal' | 'sparen';
  title?: string;
}

const TIMEFRAMES: { id: WealthTimeframe; label: string }[] = [
  { id: '6M', label: '6 mnd' },
  { id: '1J', label: '1 jaar' },
  { id: '3J', label: '3 jaar' },
  { id: '5J', label: '5 jaar' },
  { id: 'ALLES', label: 'Alles' },
];

export function WealthGrowthChart({
  products,
  returns,
  properties,
  defaultMode = 'totaal',
  title = 'Vermogensgroei',
}: WealthGrowthChartProps) {
  const [timeframe, setTimeframe] = useState<WealthTimeframe>('1J');
  const [mode, setMode] = useState<'totaal' | 'sparen'>(defaultMode);

  const series = useMemo(
    () => buildWealthSeries(products, returns, properties, timeframe),
    [products, returns, properties, timeframe],
  );

  const firstVal = series.length > 0 ? series[0][mode] : 0;
  const lastVal = series.length > 0 ? series[series.length - 1][mode] : 0;
  const delta = lastVal - firstVal;
  const deltaPct = firstVal > 0 ? (delta / firstVal) * 100 : 0;

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-100">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mt-1">
            <span className="text-2xl font-bold tracking-tight text-slate-900 font-num">
              {formatEUR(lastVal, 0)}
            </span>
            <span
              className={`text-xs font-medium font-num ${
                delta >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {delta >= 0 ? '+' : ''}
              {formatEUR(delta, 0)}
              {firstVal > 0 ? ` (${delta >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%)` : ''} over
              geselecteerde periode
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {properties.length > 0 && (
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('totaal')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'totaal'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Totaal vermogen
              </button>
              <button
                type="button"
                onClick={() => setMode('sparen')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'sparen'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Alleen sparen
              </button>
            </div>
          )}

          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setTimeframe(tf.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  timeframe === tf.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="pt-5 h-72 w-full">
        {products.length === 0 && properties.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-sm font-medium text-slate-700">Nog geen vermogensgegevens</p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              Voeg uw woningen of spaarproducten met kwartaal- en jaarrendementen toe om hier uw
              vermogensgroei te volgen.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="wealthFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f172a" stopOpacity={0.14} />
                  <stop offset="95%" stopColor="#0f172a" stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id="savingsFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#059669" stopOpacity={0.18} />
                  <stop offset="95%" stopColor="#059669" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={{ stroke: '#e2e8f0' }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono, monospace' }}
                axisLine={false}
                tickLine={false}
                width={82}
                tickFormatter={(v: number) =>
                  v >= 1000 ? `€${Math.round(v / 1000)}k` : `€${Math.round(v)}`
                }
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e8f0',
                  borderRadius: '8px',
                  fontSize: '12px',
                  boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                }}
                formatter={(value: unknown, name: unknown) => {
                  const num = Number(value) || 0;
                  const labelMap: Record<string, string> = {
                    totaal: 'Totaal vermogen',
                    sparen: 'Spaarproducten',
                    vastgoed: 'Vastgoedwaarde',
                  };
                  const key = String(name);
                  return [formatEUR(num, 2), labelMap[key] || key];
                }}
              />
              {mode === 'totaal' ? (
                <>
                  <Area
                    type="monotone"
                    dataKey="totaal"
                    stroke="#0f172a"
                    strokeWidth={2}
                    fill="url(#wealthFill)"
                    activeDot={{ r: 4, fill: '#0f172a' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="sparen"
                    stroke="#059669"
                    strokeWidth={1.75}
                    fill="url(#savingsFill)"
                    activeDot={{ r: 3.5, fill: '#059669' }}
                  />
                </>
              ) : (
                <Area
                  type="monotone"
                  dataKey="sparen"
                  stroke="#059669"
                  strokeWidth={2}
                  fill="url(#savingsFill)"
                  activeDot={{ r: 4, fill: '#059669' }}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 pt-4 mt-4 border-t border-slate-100 text-xs text-slate-500">
        <div className="flex items-center gap-4">
          {mode === 'totaal' && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-slate-900 inline-block" />
              Totaal vermogen (vastgoed + sparen)
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-emerald-600 inline-block" />
            Spaarproducten
          </span>
        </div>
        <span>Gebaseerd op beginsaldi, kwartaalrendementen, jaarafrekeningen en stortingen</span>
      </div>
    </section>
  );
}

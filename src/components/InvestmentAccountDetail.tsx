import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Loader2,
  Pencil,
  PieChart as PieChartIcon,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { useFinance } from '../context/FinanceContext';
import { AI_DISCLAIMER, sendAiChatRequest } from '../lib/aiClient';
import {
  ASSET_CLASS_LABELS,
  type InvestmentAssetClass,
  type MarketQuote,
  type SavingsProduct,
} from '../types/finance';
import { formatEUR } from '../lib/formatters';
import { formatQuotePrice, normalizeTicker } from '../lib/marketQuotes';

const CHART_COLORS = ['#6366f1', '#10b981', '#0ea5e9', '#f59e0b', '#ec4899', '#8b5cf6', '#64748b'];

interface InvestmentAccountDetailProps {
  brokerName: string;
  holdings: SavingsProduct[];
  liveQuotes: Record<string, MarketQuote>;
  quotesLoading: boolean;
  onBack: () => void;
  onRefreshQuotes: () => void;
  onOpenImport: (brokerName: string) => void;
  onAddHolding: (brokerName: string) => void;
  onEditHolding: (holding: SavingsProduct) => void;
  onDeleteHolding: (id: string) => void;
  onInspectHolding: (holding: SavingsProduct) => void;
}

export function InvestmentAccountDetail({
  brokerName,
  holdings,
  liveQuotes,
  quotesLoading,
  onBack,
  onRefreshQuotes,
  onOpenImport,
  onAddHolding,
  onEditHolding,
  onDeleteHolding,
  onInspectHolding,
}: InvestmentAccountDetailProps) {
  const finance = useFinance();
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const placeholderHoldings = useMemo(
    () =>
      holdings.filter(
        (h) =>
          (!h.ticker || h.ticker.trim() === '') &&
          (!h.shares || h.shares <= 0) &&
          h.assetClass !== 'cash',
      ),
    [holdings],
  );

  const stats = useMemo(() => {
    let totalLiveValue = 0;
    let totalCostBasis = 0;
    let cashValue = 0;
    let dayChangeEur = 0;
    let weightedReturnNum = 0;
    let weightedVolNum = 0;
    let weightedTerNum = 0;

    const byAssetClass = new Map<string, number>();

    const enriched = holdings.map((h) => {
      const sym = h.ticker ? normalizeTicker(h.ticker) : '';
      const quote = sym ? liveQuotes[sym] : undefined;
      const shares = h.shares || 0;
      const liveVal =
        quote && shares > 0
          ? Math.round(shares * quote.priceEur * 100) / 100
          : h.currentBalance || 0;
      const cost = (h.costBasis && h.costBasis > 0 ? h.costBasis : h.initialBalance) || liveVal;
      const gainEur = liveVal - cost;
      const gainPct = cost > 0 ? (gainEur / cost) * 100 : 0;

      if (quote && shares > 0) {
        const prevEur = quote.previousClose * quote.fxRateToEur;
        dayChangeEur += shares * (quote.priceEur - prevEur);
      }

      totalLiveValue += liveVal;
      totalCostBasis += cost;

      if (h.assetClass === 'cash') {
        cashValue += liveVal;
      } else {
        const ret = h.expectedReturnPct && h.expectedReturnPct !== 0 ? h.expectedReturnPct : 7.0;
        const vol = h.volatilityPct && h.volatilityPct > 0 ? h.volatilityPct : 14.5;
        const ter = h.terPct ?? 0.2;
        weightedReturnNum += liveVal * ret;
        weightedVolNum += liveVal * vol;
        weightedTerNum += liveVal * ter;
      }

      const clsKey =
        h.assetClass && h.assetClass in ASSET_CLASS_LABELS
          ? ASSET_CLASS_LABELS[h.assetClass as Exclude<InvestmentAssetClass, ''>]
          : !h.ticker && !shares
            ? 'Ongekoppelde totaalbalans'
            : 'ETF / Tracker';
      byAssetClass.set(clsKey, (byAssetClass.get(clsKey) || 0) + liveVal);

      return { holding: h, quote, liveVal, cost, gainEur, gainPct };
    });

    const investedValue = Math.max(0, totalLiveValue - cashValue);
    const unrealizedGainEur = totalLiveValue - totalCostBasis;
    const unrealizedGainPct =
      totalCostBasis > 0 ? (unrealizedGainEur / totalCostBasis) * 100 : 0;

    const slices = Array.from(byAssetClass.entries())
      .map(([name, value], i) => ({
        name,
        value: Math.round(value),
        color: CHART_COLORS[i % CHART_COLORS.length],
      }))
      .filter((s) => s.value > 0);

    const nonCashEnriched = enriched.filter((e) => e.holding.assetClass !== 'cash');
    const topHolding =
      nonCashEnriched.length > 0
        ? nonCashEnriched.reduce((best, cur) => (cur.liveVal > best.liveVal ? cur : best))
        : null;

    const maxHoldingWeightPct =
      totalLiveValue > 0 && topHolding ? (topHolding.liveVal / totalLiveValue) * 100 : 0;

    return {
      enriched: enriched.sort((a, b) => b.liveVal - a.liveVal),
      totalLiveValue,
      totalCostBasis,
      cashValue,
      investedValue,
      dayChangeEur,
      unrealizedGainEur,
      unrealizedGainPct,
      weightedCagrPct: investedValue > 0 ? weightedReturnNum / investedValue : 0,
      weightedVolPct: investedValue > 0 ? weightedVolNum / investedValue : 0,
      weightedTerPct: investedValue > 0 ? weightedTerNum / investedValue : 0,
      cashPct: totalLiveValue > 0 ? (cashValue / totalLiveValue) * 100 : 0,
      maxHoldingWeightPct,
      topHoldingName: topHolding?.holding.name ?? '',
      slices,
    };
  }, [holdings, liveQuotes]);

  const observations = useMemo(() => {
    const list: { tone: 'warn' | 'ok' | 'info'; text: string }[] = [];
    if (holdings.length === 0) return list;

    if (stats.maxHoldingWeightPct > 35 && stats.topHoldingName) {
      list.push({
        tone: 'warn',
        text: `Hoge concentratie: "${stats.topHoldingName}" vertegenwoordigt ${stats.maxHoldingWeightPct.toFixed(1)}% van deze rekening. Overweeg verdere spreiding bij nieuwe inleg.`,
      });
    } else if (stats.maxHoldingWeightPct > 0) {
      list.push({
        tone: 'ok',
        text: `Gezonde positiespreiding: de grootste positie weegt ${stats.maxHoldingWeightPct.toFixed(1)}% binnen ${brokerName}.`,
      });
    }

    if (stats.cashPct > 15) {
      list.push({
        tone: 'warn',
        text: `Relatief veel vrije ruimte (${stats.cashPct.toFixed(1)}% of ${formatEUR(stats.cashValue, 0)}). Niet-belegde cash drukt op het langetermijnrendement.`,
      });
    }

    if (stats.weightedTerPct > 0.5) {
      list.push({
        tone: 'warn',
        text: `Gemiddelde lopende kosten (TER) bedragen ${stats.weightedTerPct.toFixed(2)}%/jr. Brede UCITS-ETF's zitten doorgaans onder 0,25%/jr.`,
      });
    } else if (stats.investedValue > 0) {
      list.push({
        tone: 'ok',
        text: `Kostenefficiënte portefeuille met een gewogen TER van ${stats.weightedTerPct.toFixed(2)}%/jr (ca. ${formatEUR((stats.investedValue * stats.weightedTerPct) / 100, 0)}/jr).`,
      });
    }

    const untrackedCount = holdings.filter(
      (h) => h.assetClass !== 'cash' && (!h.ticker || !h.shares),
    ).length;
    if (untrackedCount > 0) {
      list.push({
        tone: 'info',
        text: `${untrackedCount} positie(s) hebben nog geen gekoppelde ticker of aantal stuks en worden niet live bijgewerkt.`,
      });
    }

    return list;
  }, [holdings, stats, brokerName]);

  const handleRunAiAnalysis = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const summaryLines = stats.enriched.map(
        ({ holding, liveVal, gainPct }) =>
          `- ${holding.name} (${holding.ticker || holding.isin || 'geen ticker'}, ${holding.assetClass || 'onbekend'}): €${Math.round(liveVal)} (${stats.totalLiveValue > 0 ? ((liveVal / stats.totalLiveValue) * 100).toFixed(1) : 0}%), ongerealiseerd ${gainPct >= 0 ? '+' : ''}${gainPct.toFixed(1)}%, verwacht CAGR ${holding.expectedReturnPct ?? 7}%, TER ${holding.terPct ?? 0.2}%`,
      );
      const prompt = [
        `Geef een beknopte, objectieve portefeuille-analyse specifiek voor mijn beleggingsrekening bij "${brokerName}".`,
        `Totale waarde: €${Math.round(stats.totalLiveValue)} (belegd €${Math.round(stats.investedValue)}, cash €${Math.round(stats.cashValue)}).`,
        `Gewogen verwacht CAGR: ${stats.weightedCagrPct.toFixed(2)}%/jr, volatiliteit: ${stats.weightedVolPct.toFixed(1)}%, gewogen TER: ${stats.weightedTerPct.toFixed(2)}%.`,
        `Posities:\n${summaryLines.join('\n')}`,
        `Bespreek kort in het Nederlands (België): (1) spreiding & concentratie, (2) fondskosten (TER) en fiscaal-Belgische aandachtspunten (TOB/RV), (3) cash-aandeel, en (4) 2-3 concrete aandachtspunten. Voer geen wijzigingen uit in de database.`,
      ].join('\n\n');

      const res = await sendAiChatRequest(
        finance,
        [{ role: 'user', content: prompt }],
        'beleggen',
        { readOnly: true },
      );
      setAiAnalysis(res.reply);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Kon AI-analyse niet genereren.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Terug naar Beleggingen
          </button>
          <h2 className="text-xl font-bold text-slate-900">{brokerName} — Rekeningoverzicht</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Detailanalyse van aandelen, ETF&apos;s, ETC&apos;s, obligaties en cash op deze rekening.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={quotesLoading}
            onClick={onRefreshQuotes}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${quotesLoading ? 'animate-spin' : ''}`} />
            Koersen verversen
          </button>
          <button
            type="button"
            onClick={() => onOpenImport(brokerName)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Statement importeren
          </button>
          <button
            type="button"
            onClick={() => onAddHolding(brokerName)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Positie toevoegen
          </button>
        </div>
      </div>

      {/* Unlinked placeholder notice */}
      {placeholderHoldings.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            <div className="text-xs text-amber-900">
              <p className="font-semibold">
                Geïmporteerd totaalbedrag zonder individuele posities gedetecteerd
              </p>
              <p className="mt-0.5">
                Importeer uw {brokerName}-statement (Portfolio.csv of Transactions.csv) om alle
                aandelen, ETF&apos;s, ETC&apos;s en cash uit te splitsen. Het totaalbedrag (
                {formatEUR(
                  placeholderHoldings.reduce((s, p) => s + (p.currentBalance || 0), 0),
                  0,
                )}
                ) wordt automatisch vervangen zodra de posities zijn ingelezen.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenImport(brokerName)}
            className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Statement importeren
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Totale rekeningwaarde</p>
          <p className="text-2xl font-bold font-num text-slate-900 mt-1.5">
            {formatEUR(stats.totalLiveValue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Belegd: {formatEUR(stats.investedValue, 0)} · Cash: {formatEUR(stats.cashValue, 0)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Ongerealiseerd resultaat</span>
            {stats.unrealizedGainEur >= 0 ? (
              <TrendingUp className="w-4 h-4 text-emerald-600" />
            ) : (
              <TrendingDown className="w-4 h-4 text-rose-600" />
            )}
          </div>
          <p
            className={`text-2xl font-bold font-num mt-1.5 ${
              stats.unrealizedGainEur >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {stats.unrealizedGainEur >= 0 ? '+' : ''}
            {formatEUR(stats.unrealizedGainEur)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Inleg/GAK: {formatEUR(stats.totalCostBasis, 0)} (
            {stats.unrealizedGainPct >= 0 ? '+' : ''}
            {stats.unrealizedGainPct.toFixed(1)}%)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Verwacht CAGR &amp; Risico</p>
          <p className="text-2xl font-bold font-num text-slate-900 mt-1.5">
            {stats.weightedCagrPct.toFixed(2)}%/jr
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Volatiliteit σ: <strong>{stats.weightedVolPct.toFixed(1)}%</strong>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Dagresultaat</p>
          <p
            className={`text-2xl font-bold font-num mt-1.5 ${
              stats.dayChangeEur >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {stats.dayChangeEur >= 0 ? '+' : ''}
            {formatEUR(stats.dayChangeEur)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {holdings.length} {holdings.length === 1 ? 'positie' : 'posities'} in {brokerName}
          </p>
        </div>
      </div>

      {/* Allocation + Deterministic Account Health */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Donut Chart */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2">
              <PieChartIcon className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-semibold text-slate-900">Verdeling per activaklasse</h3>
            </div>
            {stats.slices.length > 0 ? (
              <div className="h-52 w-full mt-3">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={stats.slices}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={78}
                      paddingAngle={2}
                    >
                      {stats.slices.map((s) => (
                        <Cell key={s.name} fill={s.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => formatEUR(Number(v) || 0, 0)} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-xs text-slate-400 py-10 text-center">Geen waarden beschikbaar.</p>
            )}
          </div>
          {stats.slices.length > 0 && (
            <div className="space-y-1.5 pt-3 border-t border-slate-100 text-xs">
              {stats.slices.map((s) => {
                const pct = stats.totalLiveValue > 0 ? (s.value / stats.totalLiveValue) * 100 : 0;
                return (
                  <div key={s.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-slate-700 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: s.color }}
                      />
                      <span className="truncate">{s.name}</span>
                    </span>
                    <span className="font-num font-semibold text-slate-900 whitespace-nowrap">
                      {formatEUR(s.value, 0)} ({pct.toFixed(0)}%)
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Deterministic Account Metrics, Diagnostics & AI Broker Review */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Rekeninganalyse &amp; AI-advies
              </h3>
            </div>
            <button
              type="button"
              disabled={aiLoading || holdings.length === 0}
              onClick={() => void handleRunAiAnalysis()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {aiLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{aiLoading ? 'Analyseren...' : `Analyseer ${brokerName}`}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Concentratie (max. 1 positie)</span>
              <strong
                className={`text-sm font-num ${
                  stats.maxHoldingWeightPct > 35 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {stats.maxHoldingWeightPct.toFixed(1)}%
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Cash-aandeel</span>
              <strong
                className={`text-sm font-num ${
                  stats.cashPct > 15 ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {stats.cashPct.toFixed(1)}%
              </strong>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Gemiddelde TER</span>
              <strong
                className={`text-sm font-num ${
                  stats.weightedTerPct > 0.5 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {stats.weightedTerPct.toFixed(2)}%
              </strong>
            </div>
          </div>

          {aiError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {aiError}
            </div>
          )}

          {aiAnalysis && (
            <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200/80 space-y-2">
              <p className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                {aiAnalysis}
              </p>
              <p className="text-[10px] text-slate-400">{AI_DISCLAIMER}</p>
            </div>
          )}

          {observations.length > 0 ? (
            <div className="space-y-2">
              {observations.map((obs, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs leading-relaxed ${
                    obs.tone === 'warn'
                      ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                      : obs.tone === 'ok'
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  {obs.tone === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        obs.tone === 'warn' ? 'text-amber-600' : 'text-slate-500'
                      }`}
                    />
                  )}
                  <span>{obs.text}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Voeg posities toe of importeer een statement om spreiding, concentratie en fondskosten
              voor {brokerName} te analyseren.
            </p>
          )}
        </section>
      </div>

      {/* Positions Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Posities in {brokerName} ({stats.enriched.length})
          </h3>
        </div>
        {stats.enriched.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Nog geen posities in {brokerName}. Importeer een statement of voeg handmatig een
            positie toe.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Instrument</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4 text-right">Aantal</th>
                  <th className="py-3 px-4 text-right">Koers</th>
                  <th className="py-3 px-4 text-right">Waarde</th>
                  <th className="py-3 px-4 text-right">Resultaat</th>
                  <th className="py-3 px-6 text-right">Acties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {stats.enriched.map(({ holding, quote, liveVal, gainEur, gainPct }) => {
                  const clsLabel =
                    holding.assetClass && holding.assetClass in ASSET_CLASS_LABELS
                      ? ASSET_CLASS_LABELS[holding.assetClass as Exclude<InvestmentAssetClass, ''>]
                      : 'Belegging';
                  return (
                    <tr key={holding.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6">
                        <p className="font-medium text-slate-900">{holding.name}</p>
                        <p className="text-xs text-slate-500 font-mono">
                          {holding.ticker || holding.isin || 'Geen ticker'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{clsLabel}</td>
                      <td className="py-3 px-4 text-right font-num text-xs text-slate-700">
                        {holding.shares
                          ? holding.shares.toLocaleString('nl-BE', { maximumFractionDigits: 4 })
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-num text-xs text-slate-700">
                        {quote
                          ? formatQuotePrice(quote.priceEur, 'EUR')
                          : holding.lastPrice
                            ? formatQuotePrice(holding.lastPrice, holding.priceCurrency || 'EUR')
                            : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-num font-semibold text-slate-900">
                        {formatEUR(liveVal)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-num text-xs font-semibold ${
                          gainEur >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {gainEur >= 0 ? '+' : ''}
                        {formatEUR(gainEur, 0)} ({gainPct >= 0 ? '+' : ''}
                        {gainPct.toFixed(1)}%)
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {holding.ticker && (
                            <button
                              type="button"
                              onClick={() => onInspectHolding(holding)}
                              title="10J historiek"
                              className="p-1.5 text-slate-400 hover:text-indigo-700 rounded-md hover:bg-indigo-50 cursor-pointer"
                            >
                              <BarChart3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditHolding(holding)}
                            title="Bewerken"
                            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteHolding(holding.id)}
                            title="Verwijderen"
                            className="p-1.5 text-slate-400 hover:text-rose-700 rounded-md hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

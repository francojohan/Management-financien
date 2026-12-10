import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Loader2,
  Pencil,
  PieChart as PieChartIcon,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useFinance, type SavingsProductInput } from '../context/FinanceContext';
import {
  ASSET_CLASS_LABELS,
  FIELD_LIMITS,
  type InvestmentAssetClass,
  type MarketHistoryMetrics,
  type MarketQuote,
  type MarketSearchResult,
  type SavingsProduct,
} from '../types/finance';
import { formatEUR, getTodayISO } from '../lib/formatters';
import {
  fetchLiveMarketQuotes,
  fetchMarketHistoryMetrics,
  formatQuotePrice,
  formatTimeNL,
  normalizeTicker,
  searchMarketInstruments,
} from '../lib/marketQuotes';
import {
  enrichDegiroPositionsWithMarketData,
  parseDegiroStatement,
  type DegiroPosition,
} from '../lib/degiroParser';
import { Modal } from './Modal';
import { NumericInput } from './NumericInput';
import { InvestmentAccountDetail } from './InvestmentAccountDetail';

const CHART_COLORS = ['#6366f1', '#10b981', '#0ea5e9', '#f59e0b', '#ec4899', '#8b5cf6', '#64748b'];

const EMPTY_HOLDING: SavingsProductInput = {
  name: '',
  institution: 'DEGIRO',
  productType: 'belegging',
  initialBalance: 0,
  currentBalance: 0,
  startDate: getTodayISO(),
  notes: '',
  ticker: '',
  isin: '',
  shares: 0,
  lastPrice: 0,
  priceCurrency: 'EUR',
  lastPriceUpdatedAt: '',
  costBasis: 0,
  expectedReturnPct: 7.0,
  volatilityPct: 14.5,
  dividendYieldPct: 0,
  terPct: 0.2,
  assetClass: 'etf',
};

export function InvestmentsView() {
  const {
    savingsProducts,
    addSavingsProduct,
    updateSavingsProduct,
    deleteSavingsProduct,
    showToast,
  } = useFinance();

  const holdings = useMemo(
    () =>
      savingsProducts
        .filter((p) => p.productType === 'belegging')
        .sort((a, b) => (b.currentBalance || 0) - (a.currentBalance || 0)),
    [savingsProducts],
  );

  // Live quotes state
  const [liveQuotes, setLiveQuotes] = useState<Record<string, MarketQuote>>({});
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [lastQuotesFetch, setLastQuotesFetch] = useState<string | null>(null);
  const [syncingBalances, setSyncingBalances] = useState(false);

  // Broker filter & detail view
  const [selectedBroker, setSelectedBroker] = useState<string>('ALL');
  const [activeBrokerDetail, setActiveBrokerDetail] = useState<string | null>(null);

  // 10Y Historical Inspector
  const [inspectedHolding, setInspectedHolding] = useState<SavingsProduct | null>(null);
  const [inspectedHistory, setInspectedHistory] = useState<MarketHistoryMetrics | null>(null);
  const [inspectedLoading, setInspectedLoading] = useState(false);
  const [inspectedError, setInspectedError] = useState<string | null>(null);

  // Add/Edit Holding Modal + live Yahoo search
  const [holdingModalOpen, setHoldingModalOpen] = useState(false);
  const [editingHolding, setEditingHolding] = useState<SavingsProduct | null>(null);
  const [holdingForm, setHoldingForm] = useState<SavingsProductInput>(EMPTY_HOLDING);
  const [submitting, setSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<MarketSearchResult[]>([]);
  const [modalHistory, setModalHistory] = useState<MarketHistoryMetrics | null>(null);
  const [modalHistoryLoading, setModalHistoryLoading] = useState(false);
  const [modalHistoryError, setModalHistoryError] = useState<string | null>(null);

  // DEGIRO Statement / Transactions Import Modal
  const [degiroModalOpen, setDegiroModalOpen] = useState(false);
  const [degiroBrokerName, setDegiroBrokerName] = useState('DEGIRO');
  const [degiroPositions, setDegiroPositions] = useState<DegiroPosition[]>([]);
  const [degiroParsing, setDegiroParsing] = useState(false);
  const [degiroEnriching, setDegiroEnriching] = useState(false);
  const [degiroImporting, setDegiroImporting] = useState(false);
  const [degiroPruneSold, setDegiroPruneSold] = useState(false);
  const [degiroError, setDegiroError] = useState<string | null>(null);

  const brokers = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of holdings) {
      const b = (h.institution || 'Overig').trim() || 'Overig';
      const sym = h.ticker ? normalizeTicker(h.ticker) : '';
      const q = sym ? liveQuotes[sym] : undefined;
      const val =
        q && h.shares && h.shares > 0
          ? Math.round(h.shares * q.priceEur * 100) / 100
          : h.currentBalance || 0;
      map.set(b, (map.get(b) || 0) + val);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [holdings, liveQuotes]);

  const trackedSymbols = useMemo(() => {
    return Array.from(
      new Set(
        holdings
          .map((h) => (h.ticker ? normalizeTicker(h.ticker) : ''))
          .filter((t) => t.length > 0),
      ),
    );
  }, [holdings]);

  const refreshLiveQuotes = useCallback(async (symbols: string[]) => {
    if (symbols.length === 0) return;
    setQuotesLoading(true);
    try {
      const resp = await fetchLiveMarketQuotes(symbols);
      setLiveQuotes((prev) => ({ ...prev, ...resp.quotes }));
      setLastQuotesFetch(resp.fetchedAt);
    } catch {
      // silent fallback
    } finally {
      setQuotesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (trackedSymbols.length === 0) return;
    void refreshLiveQuotes(trackedSymbols);
    const interval = window.setInterval(() => {
      void refreshLiveQuotes(trackedSymbols);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [trackedSymbols, refreshLiveQuotes]);

  const visibleHoldings = useMemo(() => {
    if (selectedBroker === 'ALL') return holdings;
    return holdings.filter(
      (h) => ((h.institution || 'Overig').trim() || 'Overig') === selectedBroker,
    );
  }, [holdings, selectedBroker]);

  const portfolioStats = useMemo(() => {
    let totalLiveValue = 0;
    let totalCostBasis = 0;
    let dayChangeEur = 0;
    let weightedReturnNum = 0;
    let weightedVolNum = 0;
    let weightedTerNum = 0;
    let outOfSyncCount = 0;

    const byAssetClass = new Map<string, number>();

    for (const h of visibleHoldings) {
      const sym = h.ticker ? normalizeTicker(h.ticker) : '';
      const quote = sym ? liveQuotes[sym] : undefined;
      const shares = h.shares || 0;
      const liveVal =
        quote && shares > 0
          ? Math.round(shares * quote.priceEur * 100) / 100
          : h.currentBalance || 0;

      if (quote && shares > 0 && Math.abs(liveVal - (h.currentBalance || 0)) >= 0.5) {
        outOfSyncCount += 1;
      }

      if (quote && shares > 0) {
        const prevEur = quote.previousClose * quote.fxRateToEur;
        dayChangeEur += shares * (quote.priceEur - prevEur);
      }

      const cost = (h.costBasis && h.costBasis > 0 ? h.costBasis : h.initialBalance) || liveVal;

      totalLiveValue += liveVal;
      totalCostBasis += cost;

      const ret = h.expectedReturnPct && h.expectedReturnPct !== 0 ? h.expectedReturnPct : 7.0;
      const vol = h.volatilityPct && h.volatilityPct > 0 ? h.volatilityPct : 14.5;
      const ter = h.terPct ?? 0.2;

      weightedReturnNum += liveVal * ret;
      weightedVolNum += liveVal * vol;
      weightedTerNum += liveVal * ter;

      const clsKey =
        h.assetClass && h.assetClass in ASSET_CLASS_LABELS
          ? ASSET_CLASS_LABELS[h.assetClass as Exclude<InvestmentAssetClass, ''>]
          : 'ETF / Tracker';
      byAssetClass.set(clsKey, (byAssetClass.get(clsKey) || 0) + liveVal);
    }

    const unrealizedGainEur = totalLiveValue - totalCostBasis;
    const unrealizedGainPct =
      totalCostBasis > 0 ? (unrealizedGainEur / totalCostBasis) * 100 : 0;
    const prevTotal = totalLiveValue - dayChangeEur;
    const dayChangePct = prevTotal > 0 ? (dayChangeEur / prevTotal) * 100 : 0;

    const allocationSlices = Array.from(byAssetClass.entries())
      .map(([name, value], i) => ({
        name,
        value: Math.round(value),
        color: CHART_COLORS[i % CHART_COLORS.length],
      }))
      .filter((s) => s.value > 0);

    return {
      totalLiveValue: Math.round(totalLiveValue * 100) / 100,
      totalCostBasis: Math.round(totalCostBasis * 100) / 100,
      unrealizedGainEur: Math.round(unrealizedGainEur * 100) / 100,
      unrealizedGainPct: Math.round(unrealizedGainPct * 100) / 100,
      dayChangeEur: Math.round(dayChangeEur * 100) / 100,
      dayChangePct: Math.round(dayChangePct * 100) / 100,
      weightedCagrPct:
        totalLiveValue > 0 ? Math.round((weightedReturnNum / totalLiveValue) * 100) / 100 : 0,
      weightedVolPct:
        totalLiveValue > 0 ? Math.round((weightedVolNum / totalLiveValue) * 100) / 100 : 0,
      weightedTerPct:
        totalLiveValue > 0 ? Math.round((weightedTerNum / totalLiveValue) * 100) / 100 : 0,
      outOfSyncCount,
      allocationSlices,
    };
  }, [visibleHoldings, liveQuotes]);

  const handleSyncAllLiveBalances = async () => {
    setSyncingBalances(true);
    try {
      let updated = 0;
      for (const h of visibleHoldings) {
        if (!h.ticker || !h.shares || h.shares <= 0) continue;
        const quote = liveQuotes[normalizeTicker(h.ticker)];
        if (!quote) continue;
        const nextVal = Math.round(h.shares * quote.priceEur * 100) / 100;
        if (Math.abs(nextVal - h.currentBalance) < 0.05) continue;
        await updateSavingsProduct(h.id, {
          name: h.name,
          institution: h.institution,
          productType: 'belegging',
          initialBalance: h.initialBalance,
          currentBalance: nextVal,
          startDate: h.startDate,
          notes: h.notes,
          ticker: h.ticker,
          isin: h.isin,
          shares: h.shares,
          lastPrice: quote.price,
          priceCurrency: quote.currency,
          lastPriceUpdatedAt: quote.marketTime,
          costBasis: h.costBasis,
          expectedReturnPct: h.expectedReturnPct,
          volatilityPct: h.volatilityPct,
          dividendYieldPct: h.dividendYieldPct,
          terPct: h.terPct,
          assetClass: h.assetClass,
        });
        updated += 1;
      }
      showToast(
        updated > 0
          ? `${updated} beleggingspositie(s) bijgewerkt naar actuele beurskoers.`
          : 'Alle posities zijn al gesynchroniseerd.',
      );
    } finally {
      setSyncingBalances(false);
    }
  };

  const handleInspectHolding = async (holding: SavingsProduct) => {
    setInspectedHolding(holding);
    setInspectedHistory(null);
    setInspectedError(null);
    const sym = holding.ticker ? normalizeTicker(holding.ticker) : '';
    if (!sym) {
      setInspectedError('Deze positie heeft nog geen beursticker gekoppeld.');
      return;
    }
    setInspectedLoading(true);
    try {
      const hist = await fetchMarketHistoryMetrics(sym);
      setInspectedHistory(hist);
    } catch (err) {
      setInspectedError(
        err instanceof Error ? err.message : 'Kon 10-jarige koershistoriek niet laden.',
      );
    } finally {
      setInspectedLoading(false);
    }
  };

  const applyInspectedHistoryToHolding = async () => {
    if (!inspectedHolding || !inspectedHistory) return;
    const bestCagr =
      inspectedHistory.cagr10YPct ??
      inspectedHistory.cagr5YPct ??
      inspectedHistory.cagr3YPct ??
      inspectedHistory.cagrMaxPct ??
      7.0;
    const nextVal =
      (inspectedHolding.shares || 0) > 0 && inspectedHistory.currentPriceEur > 0
        ? Math.round((inspectedHolding.shares || 0) * inspectedHistory.currentPriceEur * 100) / 100
        : inspectedHolding.currentBalance;

    await updateSavingsProduct(inspectedHolding.id, {
      name: inspectedHolding.name,
      institution: inspectedHolding.institution,
      productType: 'belegging',
      initialBalance: inspectedHolding.initialBalance,
      currentBalance: nextVal,
      startDate: inspectedHolding.startDate,
      notes: inspectedHolding.notes,
      ticker: inspectedHistory.symbol,
      isin: inspectedHolding.isin,
      shares: inspectedHolding.shares,
      lastPrice: inspectedHistory.currentPrice,
      priceCurrency: inspectedHistory.currency,
      lastPriceUpdatedAt: new Date().toISOString(),
      costBasis: inspectedHolding.costBasis,
      expectedReturnPct: Math.round(bestCagr * 100) / 100,
      volatilityPct: inspectedHistory.volatilityPct ?? inspectedHolding.volatilityPct,
      dividendYieldPct: inspectedHolding.dividendYieldPct,
      terPct: inspectedHolding.terPct,
      assetClass: inspectedHolding.assetClass,
    });
    showToast(`Historisch CAGR (${bestCagr.toFixed(1)}%) en volatiliteit opgeslagen.`);
  };

  const openNewHolding = () => {
    setEditingHolding(null);
    setSearchQuery('');
    setSearchResults([]);
    setModalHistory(null);
    setModalHistoryError(null);
    setHoldingForm({
      ...EMPTY_HOLDING,
      institution: selectedBroker !== 'ALL' ? selectedBroker : 'DEGIRO',
      startDate: getTodayISO(),
    });
    setHoldingModalOpen(true);
  };

  const openEditHolding = (h: SavingsProduct) => {
    setEditingHolding(h);
    setSearchQuery(h.ticker || h.isin || '');
    setSearchResults([]);
    setModalHistory(null);
    setModalHistoryError(null);
    setHoldingForm({
      name: h.name,
      institution: h.institution || 'DEGIRO',
      productType: 'belegging',
      initialBalance: h.initialBalance,
      currentBalance: h.currentBalance,
      startDate: h.startDate,
      notes: h.notes,
      ticker: h.ticker || '',
      isin: h.isin || '',
      shares: h.shares || 0,
      lastPrice: h.lastPrice || 0,
      priceCurrency: h.priceCurrency || 'EUR',
      lastPriceUpdatedAt: h.lastPriceUpdatedAt || '',
      costBasis: h.costBasis && h.costBasis > 0 ? h.costBasis : h.initialBalance,
      expectedReturnPct: h.expectedReturnPct ?? 7.0,
      volatilityPct: h.volatilityPct ?? 14.5,
      dividendYieldPct: h.dividendYieldPct ?? 0,
      terPct: h.terPct ?? 0.2,
      assetClass: h.assetClass || 'etf',
    });
    setHoldingModalOpen(true);
  };

  const handleModalSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setModalHistoryError(null);
    try {
      const results = await searchMarketInstruments(q);
      setSearchResults(results);
      if (results.length === 0) {
        setModalHistoryError('Geen beursinstrument gevonden voor deze ticker, ISIN of naam.');
      }
    } catch {
      setModalHistoryError('Zoeken op de beurs mislukt.');
    } finally {
      setSearching(false);
    }
  };

  const handleSelectSearchResult = async (item: MarketSearchResult) => {
    setSearchResults([]);
    setSearchQuery(item.symbol);
    const maybeIsin = /^[A-Z]{2}[A-Z0-9]{10}$/i.test(searchQuery.trim())
      ? searchQuery.trim().toUpperCase()
      : holdingForm.isin || '';

    const inferredClass: InvestmentAssetClass =
      /\bETC\b|\bETN\b|PHYSICAL GOLD|PHYSICAL SILVER/i.test(item.shortName)
        ? 'etc'
        : item.quoteType.toUpperCase() === 'ETF' || /ETF|UCITS/i.test(item.shortName)
          ? 'etf'
          : item.quoteType.toUpperCase() === 'MUTUALFUND'
            ? 'fonds'
            : 'aandeel';

    setModalHistoryLoading(true);
    setModalHistoryError(null);
    try {
      const hist = await fetchMarketHistoryMetrics(item.symbol);
      setModalHistory(hist);
      const bestCagr =
        hist.cagr10YPct ?? hist.cagr5YPct ?? hist.cagr3YPct ?? hist.cagrMaxPct ?? hist.return1YPct;

      setHoldingForm((prev) => {
        const shares = prev.shares || 0;
        const nextVal =
          shares > 0 && hist.currentPriceEur > 0
            ? Math.round(shares * hist.currentPriceEur * 100) / 100
            : prev.currentBalance;
        return {
          ...prev,
          name: prev.name.trim() ? prev.name : hist.shortName || item.shortName,
          ticker: hist.symbol,
          isin: maybeIsin,
          assetClass: inferredClass,
          lastPrice: hist.currentPrice,
          priceCurrency: hist.currency,
          lastPriceUpdatedAt: new Date().toISOString(),
          currentBalance: nextVal,
          expectedReturnPct:
            bestCagr !== null ? Math.round(bestCagr * 100) / 100 : prev.expectedReturnPct,
          volatilityPct: hist.volatilityPct ?? prev.volatilityPct,
        };
      });
    } catch (err) {
      setModalHistoryError(
        err instanceof Error ? err.message : 'Kon koershistoriek niet ophalen.',
      );
      setHoldingForm((prev) => ({
        ...prev,
        name: prev.name.trim() ? prev.name : item.shortName,
        ticker: item.symbol,
        isin: maybeIsin,
        assetClass: inferredClass,
      }));
    } finally {
      setModalHistoryLoading(false);
    }
  };

  const handleSaveHolding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holdingForm.name.trim()) return;
    setSubmitting(true);
    try {
      const payload: SavingsProductInput = {
        ...holdingForm,
        name: holdingForm.name.trim(),
        institution: (holdingForm.institution || 'DEGIRO').trim(),
        productType: 'belegging',
        ticker: holdingForm.ticker ? normalizeTicker(holdingForm.ticker) : '',
        isin: (holdingForm.isin || '').trim().toUpperCase(),
        initialBalance:
          holdingForm.costBasis && holdingForm.costBasis > 0
            ? holdingForm.costBasis
            : holdingForm.currentBalance,
      };
      if (editingHolding) {
        await updateSavingsProduct(editingHolding.id, payload);
        showToast('Beleggingspositie bijgewerkt.');
      } else {
        await addSavingsProduct(payload);
        showToast('Beleggingspositie toegevoegd.');
      }
      setHoldingModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDegiroFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDegiroError(null);
    setDegiroParsing(true);
    try {
      const parsed = await parseDegiroStatement(file);
      if (parsed.length === 0) {
        setDegiroError('Geen openstaande posities gevonden in dit bestand.');
        setDegiroPositions([]);
        return;
      }
      setDegiroPositions(parsed);
      setDegiroParsing(false);
      setDegiroEnriching(true);
      const enriched = await enrichDegiroPositionsWithMarketData(parsed);
      setDegiroPositions(enriched);
    } catch (err) {
      setDegiroError(
        err instanceof Error ? err.message : 'Kon het DEGIRO-overzicht niet verwerken.',
      );
      setDegiroPositions([]);
    } finally {
      setDegiroParsing(false);
      setDegiroEnriching(false);
    }
  };

  const handleConfirmDegiroImport = async () => {
    if (degiroPositions.length === 0) return;
    setDegiroImporting(true);
    setDegiroError(null);
    try {
      const broker = degiroBrokerName.trim() || 'DEGIRO';
      const existingBrokerHoldings = holdings.filter(
        (h) => (h.institution || '').trim().toLowerCase() === broker.toLowerCase(),
      );
      const matchedIds = new Set<string>();

      for (const pos of degiroPositions) {
        const normTick = pos.ticker ? normalizeTicker(pos.ticker) : '';
        const existing = existingBrokerHoldings.find(
          (h) =>
            (pos.isin && h.isin && h.isin.toUpperCase() === pos.isin.toUpperCase()) ||
            (normTick && h.ticker && normalizeTicker(h.ticker) === normTick) ||
            h.name.trim().toLowerCase() === pos.productName.trim().toLowerCase(),
        );

        const costBasis =
          pos.costBasisEur > 0
            ? pos.costBasisEur
            : existing?.costBasis && existing.costBasis > 0
              ? existing.costBasis
              : existing?.initialBalance || pos.valueEur;

        const payload: SavingsProductInput = {
          name: pos.productName,
          institution: broker,
          productType: 'belegging',
          initialBalance: costBasis,
          currentBalance: Math.round(pos.valueEur * 100) / 100,
          startDate: existing ? existing.startDate : getTodayISO(),
          notes: pos.isin ? `ISIN: ${pos.isin} (${broker} import)` : `${broker} import`,
          ticker: normTick,
          isin: pos.isin,
          shares: pos.shares,
          lastPrice: pos.price,
          priceCurrency: 'EUR',
          lastPriceUpdatedAt: new Date().toISOString(),
          costBasis,
          expectedReturnPct: pos.expectedReturnPct,
          volatilityPct: pos.volatilityPct,
          dividendYieldPct: existing?.dividendYieldPct ?? 0,
          terPct: existing?.terPct ?? pos.terPct ?? (pos.assetClass === 'etf' ? 0.2 : 0),
          assetClass: pos.assetClass,
        };

        if (existing) {
          matchedIds.add(existing.id);
          await updateSavingsProduct(existing.id, payload);
        } else {
          await addSavingsProduct(payload);
        }
      }

      if (degiroPruneSold) {
        for (const old of existingBrokerHoldings) {
          if (!matchedIds.has(old.id)) {
            await deleteSavingsProduct(old.id);
          }
        }
      } else {
        // Verwijder automatisch ongekoppelde totaalbalans-placeholders
        // zodra echte posities via een statement zijn geïmporteerd.
        for (const old of existingBrokerHoldings) {
          const isPlaceholder =
            !matchedIds.has(old.id) &&
            (!old.ticker || old.ticker.trim() === '') &&
            (!old.shares || old.shares <= 0) &&
            old.assetClass !== 'cash';
          if (isPlaceholder) {
            await deleteSavingsProduct(old.id);
          }
        }
      }

      showToast(
        `${degiroPositions.length} positie(s) geïmporteerd en bijgewerkt onder ${broker}.`,
      );
      setDegiroModalOpen(false);
      setDegiroPositions([]);
    } catch (err) {
      setDegiroError(err instanceof Error ? err.message : 'Kon DEGIRO-posities niet opslaan.');
    } finally {
      setDegiroImporting(false);
    }
  };

  const brokerDetailHoldings = useMemo(() => {
    if (!activeBrokerDetail) return [];
    return holdings.filter(
      (h) => ((h.institution || 'Overig').trim() || 'Overig') === activeBrokerDetail,
    );
  }, [holdings, activeBrokerDetail]);

  return (
    <div className="space-y-7">
      {activeBrokerDetail ? (
        <InvestmentAccountDetail
          brokerName={activeBrokerDetail}
          holdings={brokerDetailHoldings}
          liveQuotes={liveQuotes}
          quotesLoading={quotesLoading}
          onBack={() => setActiveBrokerDetail(null)}
          onRefreshQuotes={() => void refreshLiveQuotes(trackedSymbols)}
          onOpenImport={(broker) => {
            setDegiroBrokerName(broker);
            setDegiroPositions([]);
            setDegiroError(null);
            setDegiroModalOpen(true);
          }}
          onAddHolding={(broker) => {
            setEditingHolding(null);
            setSearchQuery('');
            setSearchResults([]);
            setModalHistory(null);
            setModalHistoryError(null);
            setHoldingForm({
              ...EMPTY_HOLDING,
              institution: broker,
              startDate: getTodayISO(),
            });
            setHoldingModalOpen(true);
          }}
          onEditHolding={openEditHolding}
          onDeleteHolding={deleteSavingsProduct}
          onInspectHolding={(h) => {
            setActiveBrokerDetail(null);
            void handleInspectHolding(h);
          }}
        />
      ) : (
        <>
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Beleggingen &amp; Portefeuilles</h1>
              <p className="text-sm text-slate-500 mt-1">
                DEGIRO- en brokerportefeuilles met automatische ISIN/ticker-detectie, live
                beurskoersen en 10-jarig historisch rendement (CAGR &amp; volatiliteit).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {trackedSymbols.length > 0 && (
                <button
                  type="button"
                  disabled={quotesLoading}
                  onClick={() => void refreshLiveQuotes(trackedSymbols)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${quotesLoading ? 'animate-spin' : ''}`} />
                  Koersen verversen
                  {lastQuotesFetch ? ` (${formatTimeNL(lastQuotesFetch)})` : ''}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDegiroError(null);
                  setDegiroPositions([]);
                  setDegiroModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                DEGIRO-overzicht importeren
              </button>
              <button
                type="button"
                onClick={openNewHolding}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Positie toevoegen
              </button>
            </div>
          </div>

          {/* Broker / Rekening Tabs */}
          {brokers.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedBroker('ALL')}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    selectedBroker === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Alle portefeuilles ({holdings.length})
                </button>
                {brokers.map(([brokerName, val]) => (
                  <button
                    key={brokerName}
                    type="button"
                    onClick={() => setSelectedBroker(brokerName)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      selectedBroker === brokerName
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {brokerName} · {formatEUR(val, 0)}
                  </button>
                ))}
              </div>

              {portfolioStats.outOfSyncCount > 0 && (
                <button
                  type="button"
                  disabled={syncingBalances}
                  onClick={handleSyncAllLiveBalances}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {syncingBalances
                    ? 'Bijwerken...'
                    : `Live waarden opslaan (${portfolioStats.outOfSyncCount})`}
                </button>
              )}
            </div>
          )}

          {/* Broker Account Cards */}
          {brokers.length > 0 && (
            <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {brokers.map(([brokerName, val]) => {
                const items = holdings.filter(
                  (h) => ((h.institution || 'Overig').trim() || 'Overig') === brokerName,
                );
                const hasOnlyPlaceholder = items.every(
                  (h) =>
                    (!h.ticker || h.ticker.trim() === '') &&
                    (!h.shares || h.shares <= 0) &&
                    h.assetClass !== 'cash',
                );
                return (
                  <div
                    key={brokerName}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-indigo-300 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                          Beleggingsrekening
                        </span>
                        <h3 className="text-base font-bold text-slate-900 mt-1.5">{brokerName}</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {hasOnlyPlaceholder
                            ? 'Totaalbalans — importeer statement om posities te analyseren'
                            : `${items.length} positie(s) · aandelen, ETF's, ETC's & cash`}
                        </p>
                      </div>
                      <div className="text-right font-num font-bold text-lg text-slate-900">
                        {formatEUR(val, 0)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setActiveBrokerDetail(brokerName)}
                        className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
                      >
                        Open rekeningoverzicht
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDegiroBrokerName(brokerName);
                          setDegiroPositions([]);
                          setDegiroError(null);
                          setDegiroModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Statement
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Actuele portefeuillewaarde</span>
                <TrendingUp className="w-4 h-4 text-indigo-600" />
              </div>
              <p className="text-2xl font-bold font-num text-slate-900 mt-2">
                {formatEUR(portfolioStats.totalLiveValue)}
              </p>
              <p
                className={`text-xs font-num mt-1.5 ${
                  portfolioStats.dayChangeEur >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                Vandaag: {portfolioStats.dayChangeEur >= 0 ? '+' : ''}
                {formatEUR(portfolioStats.dayChangeEur)} (
                {portfolioStats.dayChangePct >= 0 ? '+' : ''}
                {portfolioStats.dayChangePct.toFixed(2)}%)
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Ongerealiseerd rendement</span>
                {portfolioStats.unrealizedGainEur >= 0 ? (
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-rose-600" />
                )}
              </div>
              <p
                className={`text-2xl font-bold font-num mt-2 ${
                  portfolioStats.unrealizedGainEur >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {portfolioStats.unrealizedGainEur >= 0 ? '+' : ''}
                {formatEUR(portfolioStats.unrealizedGainEur)}
              </p>
              <p className="text-xs text-slate-500 mt-1.5">
                Inleg / GAK: {formatEUR(portfolioStats.totalCostBasis, 0)} (
                {portfolioStats.unrealizedGainPct >= 0 ? '+' : ''}
                {portfolioStats.unrealizedGainPct.toFixed(1)}%)
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Gewogen historisch CAGR</span>
                <Activity className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl font-bold font-num text-slate-900 mt-2">
                {portfolioStats.weightedCagrPct.toFixed(2)}%/jr
              </p>
              <p className="text-xs text-slate-500 mt-1.5">
                Volatiliteit (σ): <strong>{portfolioStats.weightedVolPct.toFixed(1)}%</strong>
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Spreiding &amp; Fondskosten</span>
                <PieChartIcon className="w-4 h-4 text-amber-600" />
              </div>
              <p className="text-2xl font-bold font-num text-slate-900 mt-2">
                {visibleHoldings.length} {visibleHoldings.length === 1 ? 'positie' : 'posities'}
              </p>
              <p className="text-xs text-slate-500 mt-1.5">
                Gewogen TER: <strong>{portfolioStats.weightedTerPct.toFixed(2)}%/jr</strong>
              </p>
            </div>
          </div>

          {/* Inline 10-Year Historical Inspector Panel */}
          {inspectedHolding && (
            <section className="bg-white border-2 border-indigo-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <BarChart3 className="w-4 h-4 text-indigo-600" />
                    <h3 className="text-base font-bold text-slate-900">
                      10-Jarige Koers- &amp; Rendementsanalyse: {inspectedHolding.name}
                    </h3>
                    {inspectedHolding.ticker && (
                      <span className="px-2 py-0.5 text-xs font-mono rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {inspectedHolding.ticker}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Echte maandelijkse slotkoersen (omgerekend naar EUR) en historische
                    groeipercentages
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {inspectedHistory && (
                    <button
                      type="button"
                      onClick={applyInspectedHistoryToHolding}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
                    >
                      Gebruik dit CAGR &amp; σ voor positie
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectedHolding(null)}
                    className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {inspectedLoading && (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                  10 jaar beurshistoriek ophalen...
                </div>
              )}

              {inspectedError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {inspectedError}
                </div>
              )}

              {inspectedHistory && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
                    {[
                      { label: 'Actuele koers', val: formatEUR(inspectedHistory.currentPriceEur) },
                      {
                        label: '1J Rendement',
                        val:
                          inspectedHistory.return1YPct !== null
                            ? `${inspectedHistory.return1YPct >= 0 ? '+' : ''}${inspectedHistory.return1YPct}%`
                            : '—',
                      },
                      {
                        label: '3J CAGR',
                        val:
                          inspectedHistory.cagr3YPct !== null
                            ? `${inspectedHistory.cagr3YPct >= 0 ? '+' : ''}${inspectedHistory.cagr3YPct}%/jr`
                            : '—',
                      },
                      {
                        label: '5J CAGR',
                        val:
                          inspectedHistory.cagr5YPct !== null
                            ? `${inspectedHistory.cagr5YPct >= 0 ? '+' : ''}${inspectedHistory.cagr5YPct}%/jr`
                            : '—',
                      },
                      {
                        label: `Max/10J CAGR (${inspectedHistory.yearsAvailable}j)`,
                        val:
                          (inspectedHistory.cagr10YPct ?? inspectedHistory.cagrMaxPct) !== null
                            ? `${(inspectedHistory.cagr10YPct ?? inspectedHistory.cagrMaxPct)! >= 0 ? '+' : ''}${inspectedHistory.cagr10YPct ?? inspectedHistory.cagrMaxPct}%/jr`
                            : '—',
                      },
                      {
                        label: 'Volatiliteit / Max DD',
                        val: `${inspectedHistory.volatilityPct ?? '—'}% / -${inspectedHistory.maxDrawdownPct ?? '—'}%`,
                      },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="p-2.5 rounded-lg bg-slate-50 border border-slate-200"
                      >
                        <div className="text-[11px] text-slate-500">{stat.label}</div>
                        <div className="font-bold font-num text-slate-900 mt-0.5">{stat.val}</div>
                      </div>
                    ))}
                  </div>

                  {inspectedHistory.points.length > 2 && (
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={inspectedHistory.points}>
                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" />
                          <XAxis
                            dataKey="date"
                            tick={{ fontSize: 11, fill: '#94a3b8' }}
                            minTickGap={28}
                          />
                          <YAxis
                            tick={{ fontSize: 11, fill: '#94a3b8' }}
                            domain={['auto', 'auto']}
                            tickFormatter={(v) => `€${Number(v).toFixed(0)}`}
                          />
                          <Tooltip
                            formatter={(v) => [formatEUR(Number(v) || 0), 'Slotkoers (EUR)']}
                            labelFormatter={(l) => `Maand: ${l}`}
                          />
                          <Area
                            type="monotone"
                            dataKey="closeEur"
                            stroke="#6366f1"
                            strokeWidth={2}
                            fill="#6366f1"
                            fillOpacity={0.18}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {/* Main Content: Holdings Table + Allocation Chart */}
          {visibleHoldings.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
              <TrendingUp className="w-8 h-8 text-indigo-500 mx-auto" />
              <h3 className="text-sm font-bold text-slate-900">
                Nog geen beleggingen of DEGIRO-posities
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Importeer rechtstreeks een DEGIRO Portefeuille- of Transactiebestand (CSV/XLSX), of
                zoek een ETF of aandeel op ISIN/ticker om live koersen en 10-jarig rendement op te
                halen.
              </p>
              <div className="flex flex-wrap justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setDegiroModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  DEGIRO-overzicht importeren
                </button>
                <button
                  type="button"
                  onClick={openNewHolding}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Handmatig ETF / aandeel toevoegen
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
              {/* Holdings Table */}
              <div className="xl:col-span-9 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="text-base font-bold text-slate-900">Portefeuilleposities</h2>
                  <span className="text-xs text-slate-500">
                    Klik op &ldquo;Historiek&rdquo; voor 10-jaars koersgrafiek &amp; CAGR
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 uppercase tracking-wider text-[11px]">
                        <th className="py-2.5 px-4 font-semibold">Positie &amp; Broker</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Stuks</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Live koers</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Marktwaarde</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Winst / Verlies</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Hist. CAGR / σ</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Acties</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleHoldings.map((h) => {
                        const sym = h.ticker ? normalizeTicker(h.ticker) : '';
                        const quote = sym ? liveQuotes[sym] : undefined;
                        const shares = h.shares || 0;
                        const liveVal =
                          quote && shares > 0
                            ? Math.round(shares * quote.priceEur * 100) / 100
                            : h.currentBalance;
                        const cost =
                          (h.costBasis && h.costBasis > 0 ? h.costBasis : h.initialBalance) ||
                          liveVal;
                        const gain = liveVal - cost;
                        const gainPct = cost > 0 ? (gain / cost) * 100 : 0;

                        return (
                          <tr key={h.id} className="hover:bg-slate-50">
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900">{h.name}</div>
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                                <span className="font-medium text-slate-700">
                                  {h.institution || 'DEGIRO'}
                                </span>
                                {sym && (
                                  <span className="px-1.5 py-0.5 font-mono rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                    {sym}
                                  </span>
                                )}
                                {h.isin && (
                                  <span className="font-mono text-slate-400">{h.isin}</span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-num text-slate-700">
                              {shares > 0
                                ? shares.toLocaleString('nl-BE', { maximumFractionDigits: 4 })
                                : '—'}
                            </td>
                            <td className="py-3 px-3 text-right font-num text-slate-800 whitespace-nowrap">
                              {quote ? (
                                <div>
                                  <div>{formatQuotePrice(quote.priceEur, 'EUR')}</div>
                                  <div
                                    className={`text-[10px] ${
                                      quote.changePercent >= 0
                                        ? 'text-emerald-700'
                                        : 'text-rose-700'
                                    }`}
                                  >
                                    {quote.changePercent >= 0 ? '+' : ''}
                                    {quote.changePercent.toFixed(2)}%
                                  </div>
                                </div>
                              ) : h.lastPrice ? (
                                formatQuotePrice(h.lastPrice, h.priceCurrency || 'EUR')
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-num font-bold text-slate-900 whitespace-nowrap">
                              {formatEUR(liveVal)}
                            </td>
                            <td
                              className={`py-3 px-3 text-right font-num font-semibold whitespace-nowrap ${
                                gain >= 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              <div>
                                {gain >= 0 ? '+' : ''}
                                {formatEUR(gain, 0)}
                              </div>
                              <div className="text-[10px]">
                                ({gainPct >= 0 ? '+' : ''}
                                {gainPct.toFixed(1)}%)
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-num text-slate-700 whitespace-nowrap">
                              <div className="font-semibold text-slate-900">
                                {(h.expectedReturnPct ?? 7.0).toFixed(1)}%/jr
                              </div>
                              <div className="text-[10px] text-slate-500">
                                σ {(h.volatilityPct ?? 14.5).toFixed(1)}%
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {sym && (
                                <button
                                  type="button"
                                  onClick={() => void handleInspectHolding(h)}
                                  className="px-2 py-1 mr-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                                >
                                  Historiek
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditHolding(h)}
                                title="Bewerken"
                                className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5 inline" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteSavingsProduct(h.id)}
                                title="Verwijderen"
                                className="p-1 ml-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Allocation Donut */}
              <div className="xl:col-span-3 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Activaklassen</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Verdeling naar actuele waarde</p>
                  <div className="h-48 w-full mt-3">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={portfolioStats.allocationSlices}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={45}
                          outerRadius={72}
                          paddingAngle={2}
                        >
                          {portfolioStats.allocationSlices.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(v) => formatEUR(Number(v) || 0, 0)} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div className="space-y-1.5 pt-3 border-t border-slate-100 text-xs">
                  {portfolioStats.allocationSlices.map((s) => {
                    const pct =
                      portfolioStats.totalLiveValue > 0
                        ? (s.value / portfolioStats.totalLiveValue) * 100
                        : 0;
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
                          {pct.toFixed(0)}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal: Positie toevoegen / bewerken met live Yahoo Finance zoekfunctie */}
      <Modal
        open={holdingModalOpen}
        onClose={() => setHoldingModalOpen(false)}
        title={editingHolding ? 'Beleggingspositie bewerken' : 'Beleggingspositie toevoegen'}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveHolding} className="space-y-4">
          {/* Live Search Bar */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <label className="block text-xs font-semibold text-slate-800">
              Zoek op ISIN, Ticker of Naam (haalt automatisch live koers &amp; 10J CAGR op)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleModalSearch();
                  }
                }}
                placeholder="Bijv. IE00B4L5Y983, IWDA.AS, VWCE.DE, ASML.AS, AAPL..."
                className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                disabled={searching || searchQuery.trim().length < 2}
                onClick={() => void handleModalSearch()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                Zoek
              </button>
            </div>

            {searchResults.length > 0 && (
              <div className="max-h-40 overflow-y-auto bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                {searchResults.map((item) => (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => void handleSelectSearchResult(item)}
                    className="w-full px-3 py-2 text-left hover:bg-indigo-50 flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-indigo-700 mr-2">
                        {item.symbol}
                      </span>
                      <span className="text-slate-800 truncate">{item.shortName}</span>
                    </div>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {item.exchange} · {item.quoteType}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {modalHistoryLoading && (
              <div className="flex items-center gap-2 text-xs text-indigo-700">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Live koers en 10-jaars koershistoriek laden...
              </div>
            )}

            {modalHistoryError && <p className="text-xs text-rose-600">{modalHistoryError}</p>}

            {modalHistory && (
              <div className="flex flex-wrap items-center gap-3 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                <span className="font-bold">{modalHistory.symbol}</span>
                <span>Koers: {formatEUR(modalHistory.currentPriceEur)}</span>
                {modalHistory.cagr5YPct !== null && (
                  <span>5J CAGR: {modalHistory.cagr5YPct}%/jr</span>
                )}
                {modalHistory.cagr10YPct !== null && (
                  <span>10J CAGR: {modalHistory.cagr10YPct}%/jr</span>
                )}
                {modalHistory.volatilityPct !== null && (
                  <span>σ: {modalHistory.volatilityPct}%</span>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Broker / Platform
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.institution}
                placeholder="DEGIRO, Bolero, Saxo, Rebel..."
                value={holdingForm.institution}
                onChange={(e) => setHoldingForm((p) => ({ ...p, institution: e.target.value }))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Activaklasse
              </label>
              <select
                value={holdingForm.assetClass || 'etf'}
                onChange={(e) =>
                  setHoldingForm((p) => ({
                    ...p,
                    assetClass: e.target.value as InvestmentAssetClass,
                  }))
                }
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(ASSET_CLASS_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Naam van ETF / Aandeel *
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                placeholder="Bijv. iShares Core MSCI World UCITS ETF"
                value={holdingForm.name}
                onChange={(e) => setHoldingForm((p) => ({ ...p, name: e.target.value }))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Beursticker</label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.ticker}
                placeholder="IWDA.AS"
                value={holdingForm.ticker || ''}
                onChange={(e) =>
                  setHoldingForm((p) => ({ ...p, ticker: e.target.value.toUpperCase() }))
                }
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                ISIN-code (optioneel)
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.isin}
                placeholder="IE00B4L5Y983"
                value={holdingForm.isin || ''}
                onChange={(e) =>
                  setHoldingForm((p) => ({ ...p, isin: e.target.value.toUpperCase() }))
                }
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Aantal stuks
              </label>
              <NumericInput
                min={0}
                step="any"
                value={holdingForm.shares ?? 0}
                onValueChange={(v) =>
                  setHoldingForm((p) => {
                    const sym = p.ticker ? normalizeTicker(p.ticker) : '';
                    const liveQ = sym ? liveQuotes[sym] : undefined;
                    const unitEur =
                      modalHistory?.currentPriceEur || liveQ?.priceEur || p.lastPrice || 0;
                    return {
                      ...p,
                      shares: v,
                      currentBalance:
                        unitEur > 0 ? Math.round(v * unitEur * 100) / 100 : p.currentBalance,
                    };
                  })
                }
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Totale aankoopwaarde / GAK (€)
              </label>
              <NumericInput
                min={0}
                step="0.01"
                value={holdingForm.costBasis ?? 0}
                onValueChange={(v) => setHoldingForm((p) => ({ ...p, costBasis: v }))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Actuele waarde (€)
              </label>
              <NumericInput
                min={0}
                step="0.01"
                value={holdingForm.currentBalance}
                onValueChange={(v) => setHoldingForm((p) => ({ ...p, currentBalance: v }))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Fondskosten TER (%/jr)
              </label>
              <NumericInput
                min={0}
                max={10}
                step={0.05}
                value={holdingForm.terPct ?? 0.2}
                onValueChange={(v) => setHoldingForm((p) => ({ ...p, terPct: v }))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Historisch / Verwacht CAGR (%/jr)
              </label>
              <NumericInput
                step={0.2}
                value={holdingForm.expectedReturnPct ?? 7.0}
                onValueChange={(v) => setHoldingForm((p) => ({ ...p, expectedReturnPct: v }))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Jaarlijkse volatiliteit σ (%)
              </label>
              <NumericInput
                min={0}
                step={0.5}
                value={holdingForm.volatilityPct ?? 14.5}
                onValueChange={(v) => setHoldingForm((p) => ({ ...p, volatilityPct: v }))}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setHoldingModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Opslaan...' : editingHolding ? 'Positie bijwerken' : 'Positie opslaan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Slimme DEGIRO Statement & Transactions Importer */}
      <Modal
        open={degiroModalOpen}
        onClose={() => setDegiroModalOpen(false)}
        title="DEGIRO Portefeuille- of Transactieoverzicht importeren"
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 space-y-1">
            <p className="font-semibold">Ondersteunt beide DEGIRO-exports (.csv en .xlsx):</p>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
              <li>
                <strong>Portefeuille-export (Portfolio.csv):</strong> leest direct alle huidige
                aantallen, slotkoersen, vrije ruimte (cash) en EUR-waarden in.
              </li>
              <li>
                <strong>Transactieoverzicht (Transactions.csv):</strong> berekent uit al uw aan- en
                verkopen automatisch zowel het huidige aantal stuks als uw exacte{' '}
                <strong>aankoopwaarde (GAK)</strong>.
              </li>
            </ul>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Rekeningnaam / Broker
              </label>
              <input
                type="text"
                value={degiroBrokerName}
                onChange={(e) => setDegiroBrokerName(e.target.value)}
                placeholder="DEGIRO"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                DEGIRO-bestand kiezen
              </label>
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={handleDegiroFileUpload}
                className="block w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-200 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-700 cursor-pointer"
              />
            </div>
          </div>

          {(degiroParsing || degiroEnriching) && (
            <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 flex items-center gap-2 text-xs text-sky-800">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>
                {degiroParsing
                  ? 'DEGIRO-bestand ontleden...'
                  : 'ISIN-codes koppelen aan Europese beurstickers en 10-jaars CAGR ophalen...'}
              </span>
            </div>
          )}

          {degiroError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {degiroError}
            </div>
          )}

          {degiroPositions.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs gap-2 flex-wrap">
                <span className="font-semibold text-slate-800">
                  Gedetecteerde posities ({degiroPositions.length}) — Totaal:{' '}
                  <strong className="font-num">
                    {formatEUR(degiroPositions.reduce((s, p) => s + p.valueEur, 0))}
                  </strong>
                </span>
                <span className="text-slate-500">
                  {degiroPositions[0]?.sourceType === 'transactions'
                    ? 'Uit Transactiehistorie (incl. GAK)'
                    : 'Uit Portefeuille-overzicht'}
                </span>
              </div>

              <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {degiroPositions.map((pos, idx) => (
                  <div
                    key={pos.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 truncate">{pos.productName}</div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap gap-2 mt-0.5">
                        {pos.isin && <span className="font-mono">{pos.isin}</span>}
                        {!pos.isCash && <span>{pos.shares} stuks</span>}
                        <span className="font-semibold text-slate-800">
                          Waarde: {formatEUR(pos.valueEur)}
                        </span>
                        {pos.costBasisEur > 0 && !pos.isCash && (
                          <span>GAK: {formatEUR(pos.costBasisEur, 0)}</span>
                        )}
                        {!pos.isCash && (
                          <span className="text-emerald-700">
                            CAGR: {pos.expectedReturnPct.toFixed(1)}%
                          </span>
                        )}
                      </div>
                    </div>
                    {!pos.isCash && (
                      <input
                        type="text"
                        value={pos.ticker}
                        placeholder="Ticker (bv. IWDA.AS)"
                        onChange={(e) => {
                          const val = e.target.value.toUpperCase();
                          setDegiroPositions((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, ticker: val } : p)),
                          );
                        }}
                        className="w-28 px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                      />
                    )}
                  </div>
                ))}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={degiroPruneSold}
                  onChange={(e) => setDegiroPruneSold(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>
                  Verwijder eerder opgeslagen {degiroBrokerName || 'DEGIRO'}-posities die niet meer
                  in dit overzicht voorkomen (volledig verkochte posities opschonen)
                </span>
              </label>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDegiroModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Annuleren
                </button>
                <button
                  type="button"
                  disabled={degiroImporting || degiroEnriching}
                  onClick={handleConfirmDegiroImport}
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  {degiroImporting
                    ? 'Importeren...'
                    : `${degiroPositions.length} posities opslaan in portefeuille`}
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}

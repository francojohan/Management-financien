import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, RefreshCw, Search, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import {
  SavingsProductInput,
  SavingsReturnInput,
  useFinance,
} from '../context/FinanceContext';
import { formatDateNL, formatEUR, getCurrentYear, getTodayISO } from '../lib/formatters';
import {
  fetchLiveMarketQuotes,
  formatQuotePrice,
  formatTimeNL,
  isValidTicker,
  normalizeTicker,
} from '../lib/marketQuotes';
import {
  FIELD_LIMITS,
  MarketQuote,
  SAVINGS_RETURN_LABELS,
  SAVINGS_TYPE_LABELS,
  SavingsProduct,
  SavingsProductType,
  SavingsReturn,
  SavingsReturnType,
} from '../types/finance';
import { Modal } from './Modal';
import { WealthGrowthChart } from './WealthGrowthChart';

const EMPTY_PRODUCT: SavingsProductInput = {
  name: '',
  institution: '',
  productType: 'spaarboekje',
  initialBalance: 0,
  currentBalance: 0,
  startDate: getTodayISO(),
  notes: '',
  ticker: '',
  shares: 0,
  lastPrice: 0,
  priceCurrency: '',
  lastPriceUpdatedAt: '',
};

const QUOTE_REFRESH_INTERVAL_MS = 60_000;

export function SavingsView() {
  const {
    properties,
    savingsProducts,
    savingsReturns,
    addSavingsProduct,
    updateSavingsProduct,
    deleteSavingsProduct,
    addSavingsReturn,
    updateSavingsReturn,
    deleteSavingsReturn,
    showToast,
  } = useFinance();

  const currentYear = getCurrentYear();
  const [selectedProductId, setSelectedProductId] = useState<string>('ALL');

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<SavingsProduct | null>(null);
  const [productForm, setProductForm] = useState<SavingsProductInput>(EMPTY_PRODUCT);
  const [modalQuote, setModalQuote] = useState<MarketQuote | null>(null);
  const [modalQuoteLoading, setModalQuoteLoading] = useState(false);
  const [modalQuoteError, setModalQuoteError] = useState<string | null>(null);

  const [liveQuotes, setLiveQuotes] = useState<Record<string, MarketQuote>>({});
  const [quoteErrors, setQuoteErrors] = useState<Record<string, string>>({});
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [lastQuotesFetch, setLastQuotesFetch] = useState<string | null>(null);
  const [syncingBalances, setSyncingBalances] = useState(false);

  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [editingReturn, setEditingReturn] = useState<SavingsReturn | null>(null);
  const [returnAmountStr, setReturnAmountStr] = useState('');
  const [returnForm, setReturnForm] = useState<SavingsReturnInput>({
    productId: '',
    entryType: 'kwartaalrendement',
    year: currentYear,
    quarter: Math.ceil((new Date().getMonth() + 1) / 3),
    date: getTodayISO(),
    amount: 0,
    balanceAfter: 0,
    notes: '',
    updateProductBalance: true,
  });

  const [submitting, setSubmitting] = useState(false);

  const trackedTickers = useMemo(() => {
    const syms = savingsProducts
      .filter((p) => p.productType === 'belegging' && p.ticker && p.ticker.trim().length > 0)
      .map((p) => normalizeTicker(p.ticker!))
      .filter((s) => isValidTicker(s));
    return Array.from(new Set(syms));
  }, [savingsProducts]);

  const trackedTickersKey = trackedTickers.join(',');

  const refreshLiveQuotes = useCallback(
    async (silent = false) => {
      if (!trackedTickersKey) return;
      const symbols = trackedTickersKey.split(',').filter(Boolean);
      if (symbols.length === 0) return;

      setQuotesLoading(true);
      try {
        const res = await fetchLiveMarketQuotes(symbols);
        setLiveQuotes((prev) => ({ ...prev, ...res.quotes }));
        setQuoteErrors(res.errors);
        setLastQuotesFetch(res.fetchedAt);
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Kon beurskoersen niet vernieuwen.');
        }
      } finally {
        setQuotesLoading(false);
      }
    },
    [trackedTickersKey, showToast],
  );

  useEffect(() => {
    if (!trackedTickersKey) return;
    let active = true;
    const run = async () => {
      if (!active) return;
      await refreshLiveQuotes(true);
    };
    void run();
    const timer = window.setInterval(() => {
      if (active) void refreshLiveQuotes(true);
    }, QUOTE_REFRESH_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [trackedTickersKey, refreshLiveQuotes]);

  const productMap = useMemo(() => {
    const map = new Map<string, SavingsProduct>();
    savingsProducts.forEach((p) => map.set(p.id, p));
    return map;
  }, [savingsProducts]);

  const totals = useMemo(() => {
    const totalBalance = savingsProducts.reduce((s, p) => s + p.currentBalance, 0);
    const totalYieldAll = savingsReturns
      .filter((r) => r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening')
      .reduce((s, r) => s + r.amount, 0);
    const totalYieldYear = savingsReturns
      .filter(
        (r) =>
          r.year === currentYear &&
          (r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening'),
      )
      .reduce((s, r) => s + r.amount, 0);
    return { totalBalance, totalYieldAll, totalYieldYear };
  }, [savingsProducts, savingsReturns, currentYear]);

  const syncableProducts = useMemo(() => {
    return savingsProducts.filter((p) => {
      if (p.productType !== 'belegging' || !p.ticker || !p.shares || p.shares <= 0) return false;
      const quote = liveQuotes[normalizeTicker(p.ticker)];
      if (!quote) return false;
      const liveValue = Math.round(p.shares * quote.priceEur * 100) / 100;
      return Math.abs(liveValue - p.currentBalance) >= 0.01;
    });
  }, [savingsProducts, liveQuotes]);

  const filteredReturns = useMemo(() => {
    if (selectedProductId === 'ALL') return savingsReturns;
    return savingsReturns.filter((r) => r.productId === selectedProductId);
  }, [savingsReturns, selectedProductId]);

  const openNewProduct = () => {
    setEditingProduct(null);
    setProductForm({ ...EMPTY_PRODUCT, startDate: getTodayISO() });
    setModalQuote(null);
    setModalQuoteError(null);
    setProductModalOpen(true);
  };

  const openEditProduct = (prod: SavingsProduct) => {
    setEditingProduct(prod);
    const normTicker = prod.ticker ? normalizeTicker(prod.ticker) : '';
    setProductForm({
      name: prod.name,
      institution: prod.institution,
      productType: prod.productType,
      initialBalance: prod.initialBalance,
      currentBalance: prod.currentBalance,
      startDate: prod.startDate,
      notes: prod.notes,
      ticker: normTicker,
      shares: prod.shares ?? 0,
      lastPrice: prod.lastPrice ?? 0,
      priceCurrency: prod.priceCurrency ?? '',
      lastPriceUpdatedAt: prod.lastPriceUpdatedAt ?? '',
    });
    setModalQuote(normTicker && liveQuotes[normTicker] ? liveQuotes[normTicker] : null);
    setModalQuoteError(null);
    setProductModalOpen(true);
  };

  const handleLookupModalTicker = async () => {
    const sym = normalizeTicker(productForm.ticker || '');
    if (!isValidTicker(sym)) {
      setModalQuoteError('Voer een geldige ticker in (bijv. IWDA.AS, VWCE.DE, KBC.BR of AAPL).');
      setModalQuote(null);
      return;
    }

    setModalQuoteLoading(true);
    setModalQuoteError(null);
    try {
      const res = await fetchLiveMarketQuotes([sym]);
      const found = res.quotes[sym];
      if (!found) {
        setModalQuote(null);
        setModalQuoteError(res.errors[sym] || 'Geen beurskoers gevonden voor deze ticker.');
        return;
      }

      setModalQuote(found);
      setLiveQuotes((prev) => ({ ...prev, [sym]: found }));
      setLastQuotesFetch(res.fetchedAt);

      setProductForm((prev) => {
        const shares = Number(prev.shares) || 0;
        const computedValue =
          shares > 0 ? Math.round(shares * found.priceEur * 100) / 100 : prev.currentBalance;
        return {
          ...prev,
          ticker: sym,
          name: prev.name.trim() ? prev.name : found.shortName,
          lastPrice: found.price,
          priceCurrency: found.currency,
          lastPriceUpdatedAt: found.marketTime,
          currentBalance:
            shares > 0 && prev.currentBalance === 0 ? computedValue : prev.currentBalance,
          initialBalance:
            !editingProduct && shares > 0 && prev.initialBalance === 0
              ? computedValue
              : prev.initialBalance,
        };
      });
    } catch (err) {
      setModalQuoteError(err instanceof Error ? err.message : 'Kon beurskoers niet ophalen.');
    } finally {
      setModalQuoteLoading(false);
    }
  };

  const handleSyncSingleProductBalance = async (prod: SavingsProduct, quote: MarketQuote) => {
    if (!prod.shares || prod.shares <= 0) return;
    const liveValue = Math.round(prod.shares * quote.priceEur * 100) / 100;
    setSyncingBalances(true);
    try {
      await updateSavingsProduct(prod.id, {
        name: prod.name,
        institution: prod.institution,
        productType: prod.productType,
        initialBalance: prod.initialBalance,
        currentBalance: liveValue,
        startDate: prod.startDate,
        notes: prod.notes,
        ticker: prod.ticker,
        shares: prod.shares,
        lastPrice: quote.price,
        priceCurrency: quote.currency,
        lastPriceUpdatedAt: quote.marketTime,
      });
    } finally {
      setSyncingBalances(false);
    }
  };

  const handleSyncAllBalances = async () => {
    if (syncableProducts.length === 0) return;
    setSyncingBalances(true);
    try {
      for (const prod of syncableProducts) {
        const quote = prod.ticker ? liveQuotes[normalizeTicker(prod.ticker)] : undefined;
        if (!quote || !prod.shares || prod.shares <= 0) continue;
        const liveValue = Math.round(prod.shares * quote.priceEur * 100) / 100;
        await updateSavingsProduct(prod.id, {
          name: prod.name,
          institution: prod.institution,
          productType: prod.productType,
          initialBalance: prod.initialBalance,
          currentBalance: liveValue,
          startDate: prod.startDate,
          notes: prod.notes,
          ticker: prod.ticker,
          shares: prod.shares,
          lastPrice: quote.price,
          priceCurrency: quote.currency,
          lastPriceUpdatedAt: quote.marketTime,
        });
      }
      showToast(
        `${syncableProducts.length} ${
          syncableProducts.length === 1 ? 'belegging' : 'beleggingen'
        } bijgewerkt op basis van live beurskoers.`,
      );
    } finally {
      setSyncingBalances(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productForm.name.trim()) return;
    const isInvestment = productForm.productType === 'belegging';
    const cleanedTicker = isInvestment ? normalizeTicker(productForm.ticker || '') : '';
    if (isInvestment && cleanedTicker && !isValidTicker(cleanedTicker)) {
      setModalQuoteError('Ongeldige ticker-notatie. Gebruik enkel letters, cijfers, punt of streepje.');
      return;
    }

    const payload: SavingsProductInput = {
      ...productForm,
      ticker: cleanedTicker,
      shares: isInvestment ? Math.max(0, Number(productForm.shares) || 0) : 0,
      lastPrice: isInvestment ? Math.max(0, Number(productForm.lastPrice) || 0) : 0,
      priceCurrency: isInvestment ? productForm.priceCurrency || '' : '',
      lastPriceUpdatedAt: isInvestment ? productForm.lastPriceUpdatedAt || '' : '',
    };

    setSubmitting(true);
    try {
      if (editingProduct) {
        await updateSavingsProduct(editingProduct.id, payload);
      } else {
        await addSavingsProduct({
          ...payload,
          currentBalance:
            payload.currentBalance > 0 ? payload.currentBalance : payload.initialBalance,
        });
      }
      setProductModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const openNewReturn = (product?: SavingsProduct, defaultType: SavingsReturnType = 'kwartaalrendement') => {
    const target = product || savingsProducts[0];
    if (!target) return;
    setEditingReturn(null);
    setReturnAmountStr('');
    setReturnForm({
      productId: target.id,
      entryType: defaultType,
      year: currentYear,
      quarter: Math.ceil((new Date().getMonth() + 1) / 3),
      date: getTodayISO(),
      amount: 0,
      balanceAfter: target.currentBalance,
      notes: '',
      updateProductBalance: true,
    });
    setReturnModalOpen(true);
  };

  const openEditReturn = (ret: SavingsReturn) => {
    setEditingReturn(ret);
    setReturnAmountStr(String(ret.amount));
    setReturnForm({
      productId: ret.productId,
      entryType: ret.entryType,
      year: ret.year,
      quarter: ret.quarter || 1,
      date: ret.date,
      amount: ret.amount,
      balanceAfter: ret.balanceAfter,
      notes: ret.notes,
      updateProductBalance: false,
    });
    setReturnModalOpen(true);
  };

  const handleReturnAmountStrChange = (
    rawStr: string,
    nextType = returnForm.entryType,
    nextProdId = returnForm.productId,
  ) => {
    setReturnAmountStr(rawStr);
    const parsed = Number(rawStr.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setReturnForm((prev) => ({ ...prev, productId: nextProdId, entryType: nextType }));
      return;
    }
    const signed = nextType === 'opname' ? -Math.abs(parsed) : parsed;
    if (editingReturn) {
      setReturnForm((prev) => ({
        ...prev,
        productId: nextProdId,
        entryType: nextType,
        amount: signed,
      }));
      return;
    }
    const prod = productMap.get(nextProdId);
    const base = prod ? prod.currentBalance : 0;
    const computedAfter = Math.max(0, Math.round((base + signed) * 100) / 100);
    setReturnForm((prev) => ({
      ...prev,
      productId: nextProdId,
      entryType: nextType,
      amount: signed,
      balanceAfter: computedAfter,
    }));
  };

  const handleSaveReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Number(returnAmountStr.replace(',', '.'));
    if (!returnForm.productId || !Number.isFinite(parsedAmount)) return;
    const finalAmount =
      returnForm.entryType === 'opname' ? -Math.abs(parsedAmount) : parsedAmount;
    const payload: SavingsReturnInput = { ...returnForm, amount: finalAmount };
    setSubmitting(true);
    try {
      if (editingReturn) {
        await updateSavingsReturn(editingReturn.id, payload);
      } else {
        await addSavingsReturn(payload);
      }
      setReturnModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Spaarproducten & Vermogensgroei</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Beheer spaarboekjes, termijnrekeningen en pensioensparen met kwartaal- en
            jaarafrekeningen.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openNewProduct}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Spaarproduct toevoegen
          </button>
          <button
            type="button"
            disabled={savingsProducts.length === 0}
            onClick={() => openNewReturn(undefined, 'kwartaalrendement')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Rendement / afrekening invoeren
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Totaal spaarsaldo</p>
          <p className="text-2xl font-bold font-num text-slate-900 mt-2">
            {formatEUR(totals.totalBalance)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            Verdeeld over {savingsProducts.length}{' '}
            {savingsProducts.length === 1 ? 'product' : 'producten'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Rendement {currentYear}</p>
          <p className="text-2xl font-bold font-num text-emerald-700 mt-2">
            {totals.totalYieldYear >= 0 ? '+' : ''}
            {formatEUR(totals.totalYieldYear)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">Kwartaalrendementen + jaarafrekening</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Cumulatief rendement (alle jaren)</p>
          <p className="text-2xl font-bold font-num text-emerald-700 mt-2">
            {totals.totalYieldAll >= 0 ? '+' : ''}
            {formatEUR(totals.totalYieldAll)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {savingsReturns.length} geregistreerde mutaties
          </p>
        </div>
      </div>

      {/* Wealth Growth Chart */}
      <WealthGrowthChart
        products={savingsProducts}
        returns={savingsReturns}
        properties={properties}
        defaultMode="sparen"
        title="Grafisch overzicht vermogensgroei"
      />

      {/* Savings Products List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Uw spaarproducten</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Spaarboekjes, termijnrekeningen, pensioensparen en beleggingen met live beurskoersen
            </p>
          </div>
          {trackedTickers.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {lastQuotesFetch && (
                <span className="text-xs font-num text-slate-500">
                  Beurskoers {formatTimeNL(lastQuotesFetch)}
                </span>
              )}
              <button
                type="button"
                disabled={quotesLoading}
                onClick={() => void refreshLiveQuotes(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${quotesLoading ? 'animate-spin' : ''}`} />
                Koersen vernieuwen
              </button>
              {syncableProducts.length > 0 && (
                <button
                  type="button"
                  disabled={syncingBalances}
                  onClick={() => void handleSyncAllBalances()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Saldi bijwerken ({syncableProducts.length})
                </button>
              )}
            </div>
          )}
        </div>

        {savingsProducts.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-700">Nog geen spaarproducten</p>
            <p className="text-xs text-slate-500 mt-1">
              Voeg uw spaarboekje, termijnrekening, pensioensparen of belegging toe om het
              rendement op te volgen.
            </p>
            <button
              type="button"
              onClick={openNewProduct}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Eerste spaarproduct toevoegen
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Product & instelling</th>
                  <th className="py-3 px-4">Type</th>
                  {trackedTickers.length > 0 && (
                    <th className="py-3 px-4 text-right">Live beurskoers</th>
                  )}
                  <th className="py-3 px-4 text-right">Startsaldo</th>
                  <th className="py-3 px-4 text-right">Huidig saldo</th>
                  <th className="py-3 px-4 text-right">Rendement</th>
                  <th className="py-3 px-6 text-right">Acties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {savingsProducts.map((prod) => {
                  const prodYield = savingsReturns
                    .filter(
                      (r) =>
                        r.productId === prod.id &&
                        (r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening'),
                    )
                    .reduce((s, r) => s + r.amount, 0);
                  const sym =
                    prod.productType === 'belegging' && prod.ticker
                      ? normalizeTicker(prod.ticker)
                      : '';
                  const quote = sym ? liveQuotes[sym] : undefined;
                  const quoteErr = sym ? quoteErrors[sym] : undefined;
                  const livePositionEur =
                    quote && prod.shares && prod.shares > 0
                      ? Math.round(prod.shares * quote.priceEur * 100) / 100
                      : null;
                  const canSyncRow =
                    livePositionEur !== null &&
                    Math.abs(livePositionEur - prod.currentBalance) >= 0.01;

                  return (
                    <tr key={prod.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-slate-900">{prod.name}</p>
                          {sym && (
                            <span className="font-mono text-[11px] font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                              {sym}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {prod.institution || 'Instelling niet opgegeven'} · Start{' '}
                          {formatDateNL(prod.startDate)}
                          {prod.productType === 'belegging' && prod.shares && prod.shares > 0
                            ? ` · ${prod.shares.toLocaleString('nl-BE', { maximumFractionDigits: 4 })} stuks`
                            : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600">
                        {SAVINGS_TYPE_LABELS[prod.productType]}
                      </td>
                      {trackedTickers.length > 0 && (
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {!sym ? (
                            <span className="text-xs text-slate-400">—</span>
                          ) : quote ? (
                            <div className="space-y-0.5">
                              <p className="font-num font-semibold text-slate-900">
                                {formatQuotePrice(quote.price, quote.currency)}
                                {quote.currency !== 'EUR' && (
                                  <span className="text-xs font-normal text-slate-500 ml-1">
                                    ({formatEUR(quote.priceEur)})
                                  </span>
                                )}
                              </p>
                              <p
                                className={`inline-flex items-center justify-end gap-1 text-xs font-num font-medium ${
                                  quote.changePercent >= 0 ? 'text-emerald-700' : 'text-red-700'
                                }`}
                              >
                                {quote.changePercent >= 0 ? (
                                  <TrendingUp className="w-3 h-3" />
                                ) : (
                                  <TrendingDown className="w-3 h-3" />
                                )}
                                {quote.changePercent >= 0 ? '+' : ''}
                                {quote.changePercent.toFixed(2)}%
                              </p>
                              {livePositionEur !== null && (
                                <p className="text-xs font-num text-slate-500">
                                  Waarde: {formatEUR(livePositionEur)}
                                </p>
                              )}
                            </div>
                          ) : quoteErr ? (
                            <span className="text-xs text-amber-700">{quoteErr}</span>
                          ) : prod.lastPrice && prod.lastPrice > 0 ? (
                            <span className="text-xs font-num text-slate-500">
                              {formatQuotePrice(prod.lastPrice, prod.priceCurrency || 'EUR')}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">Laden...</span>
                          )}
                        </td>
                      )}
                      <td className="py-3.5 px-4 text-right font-num text-slate-600 whitespace-nowrap">
                        {formatEUR(prod.initialBalance)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-num font-semibold text-slate-900 whitespace-nowrap">
                        <div>{formatEUR(prod.currentBalance)}</div>
                        {canSyncRow && quote && (
                          <button
                            type="button"
                            disabled={syncingBalances}
                            onClick={() => void handleSyncSingleProductBalance(prod, quote)}
                            className="mt-0.5 text-[11px] font-sans font-medium text-emerald-700 hover:text-emerald-900 underline underline-offset-2 cursor-pointer"
                          >
                            Bijwerken naar {formatEUR(livePositionEur!)}
                          </button>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-num font-medium text-emerald-700 whitespace-nowrap">
                        {prodYield >= 0 ? '+' : ''}
                        {formatEUR(prodYield)}
                      </td>
                      <td className="py-3.5 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openNewReturn(prod, 'kwartaalrendement')}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 transition-colors cursor-pointer"
                          >
                            + Rendement
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditProduct(prod)}
                            aria-label={`Bewerk ${prod.name}`}
                            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteSavingsProduct(prod.id)}
                            aria-label={`Verwijder ${prod.name}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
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

      {/* Quarterly Returns & Annual Settlements Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Kwartaalrendementen, jaarafrekeningen & stortingen
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Handmatige rendementsboekingen per kwartaal en jaarafrekening
            </p>
          </div>
          {savingsProducts.length > 0 && (
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              aria-label="Filter op spaarproduct"
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              <option value="ALL">Alle spaarproducten</option>
              {savingsProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {filteredReturns.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Nog geen kwartaalrendementen of jaarafrekeningen geregistreerd.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Datum</th>
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Type & periode</th>
                  <th className="py-3 px-4 text-right">Bedrag</th>
                  <th className="py-3 px-4 text-right">Saldo na boeking</th>
                  <th className="py-3 px-6 text-right">Actie</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredReturns.map((ret) => {
                  const periodLabel =
                    ret.entryType === 'kwartaalrendement'
                      ? `Q${ret.quarter} ${ret.year}`
                      : ret.entryType === 'jaarafrekening'
                        ? `Jaar ${ret.year}`
                        : String(ret.year);
                  return (
                    <tr key={ret.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-6 font-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateNL(ret.date)}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {productMap.get(ret.productId)?.name || 'Verwijderd product'}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-800">
                          {SAVINGS_RETURN_LABELS[ret.entryType]} · {periodLabel}
                        </p>
                        {ret.notes && <p className="text-xs text-slate-500">{ret.notes}</p>}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-num font-semibold whitespace-nowrap ${
                          ret.amount >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {ret.amount >= 0 ? '+' : ''}
                        {formatEUR(ret.amount)}
                      </td>
                      <td className="py-3 px-4 text-right font-num text-slate-700 whitespace-nowrap">
                        {formatEUR(ret.balanceAfter)}
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditReturn(ret)}
                            aria-label="Bewerk rendementsboeking"
                            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteSavingsReturn(ret.id)}
                            aria-label="Verwijder boeking"
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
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

      {/* Modal: Add/Edit Savings Product */}
      <Modal
        open={productModalOpen}
        title={editingProduct ? 'Spaarproduct bewerken' : 'Spaarproduct toevoegen'}
        subtitle="Voeg een spaarboekje, termijnrekening, pensioensparen of beleggingsrekening toe."
        onClose={() => setProductModalOpen(false)}
      >
        <form onSubmit={handleSaveProduct} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Naam *</label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                value={productForm.name}
                onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                placeholder={
                  productForm.productType === 'belegging'
                    ? 'Bijv. iShares MSCI World ETF'
                    : 'Bijv. KBC Spaarboekje'
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={productForm.productType}
                onChange={(e) => {
                  const nextType = e.target.value as SavingsProductType;
                  setProductForm({
                    ...productForm,
                    productType: nextType,
                  });
                  if (nextType !== 'belegging') {
                    setModalQuote(null);
                    setModalQuoteError(null);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(SAVINGS_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {productForm.productType === 'belegging' && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Beursticker (live koers)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.ticker}
                      value={productForm.ticker || ''}
                      onChange={(e) => {
                        setProductForm({
                          ...productForm,
                          ticker: e.target.value.toUpperCase(),
                        });
                        setModalQuoteError(null);
                      }}
                      placeholder="Bijv. IWDA.AS, KBC.BR, AAPL"
                      className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg bg-white"
                    />
                    <button
                      type="button"
                      disabled={modalQuoteLoading || !(productForm.ticker || '').trim()}
                      onClick={() => void handleLookupModalTicker()}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Search className="w-3.5 h-3.5" />
                      {modalQuoteLoading ? 'Zoeken...' : 'Koers'}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Aantal stuks (optioneel)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.0001"
                    value={productForm.shares || ''}
                    onChange={(e) => {
                      const sharesVal = Math.max(0, Number(e.target.value) || 0);
                      setProductForm((prev) => ({
                        ...prev,
                        shares: sharesVal,
                      }));
                    }}
                    placeholder="Bijv. 25"
                    className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg bg-white"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                Gebruik beurssymbolen zoals <span className="font-mono">IWDA.AS</span> (Amsterdam),{' '}
                <span className="font-mono">KBC.BR</span> (Brussel),{' '}
                <span className="font-mono">VWCE.DE</span> (Xetra) of{' '}
                <span className="font-mono">AAPL</span> (VS). Koersen worden automatisch omgezet
                naar EUR.
              </p>

              {modalQuoteError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  {modalQuoteError}
                </p>
              )}

              {modalQuote && (
                <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-900">
                        {modalQuote.shortName}{' '}
                        <span className="font-mono text-slate-500">({modalQuote.symbol})</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {modalQuote.exchange || 'Beurs'} · Bijgewerkt{' '}
                        {formatTimeNL(modalQuote.marketTime)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-bold font-num text-slate-900">
                        {formatQuotePrice(modalQuote.price, modalQuote.currency)}
                      </p>
                      <p
                        className={`text-xs font-num font-medium ${
                          modalQuote.changePercent >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {modalQuote.changePercent >= 0 ? '+' : ''}
                        {modalQuote.changePercent.toFixed(2)}%
                        {modalQuote.currency !== 'EUR'
                          ? ` · ${formatEUR(modalQuote.priceEur)}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {Number(productForm.shares) > 0 && (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-600">
                        Live positiewaarde:{' '}
                        <strong className="font-num text-slate-900">
                          {formatEUR(
                            Math.round(Number(productForm.shares) * modalQuote.priceEur * 100) /
                              100,
                          )}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const computed =
                            Math.round(Number(productForm.shares) * modalQuote.priceEur * 100) /
                            100;
                          setProductForm((prev) => ({
                            ...prev,
                            currentBalance: computed,
                            initialBalance:
                              !editingProduct && prev.initialBalance === 0
                                ? computed
                                : prev.initialBalance,
                          }));
                        }}
                        className="px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors cursor-pointer"
                      >
                        Overnemen als huidig saldo
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bank / Instelling
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.institution}
                value={productForm.institution}
                onChange={(e) => setProductForm({ ...productForm, institution: e.target.value })}
                placeholder="Bijv. Argenta, KBC, Belfius"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Startdatum</label>
              <input
                type="date"
                required
                value={productForm.startDate}
                onChange={(e) => setProductForm({ ...productForm, startDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Beginsaldo (€) *
              </label>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={productForm.initialBalance}
                onChange={(e) => {
                  const val = Number(e.target.value) || 0;
                  setProductForm((prev) => ({
                    ...prev,
                    initialBalance: val,
                    currentBalance: editingProduct ? prev.currentBalance : val,
                  }));
                }}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Huidig saldo (€) *
              </label>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={productForm.currentBalance}
                onChange={(e) =>
                  setProductForm({ ...productForm, currentBalance: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Opmerkingen</label>
            <textarea
              rows={2}
              maxLength={FIELD_LIMITS.savingsNotes}
              value={productForm.notes}
              onChange={(e) => setProductForm({ ...productForm, notes: e.target.value })}
              placeholder="Bijv. basisrente, getrouwheidspremie of vervaldag termijnrekening"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setProductModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Opslaan...' : 'Opslaan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add or Edit Quarterly Return / Annual Settlement */}
      <Modal
        open={returnModalOpen}
        title={
          editingReturn
            ? 'Rendement of mutatie bewerken'
            : 'Kwartaalrendement of jaarafrekening invoeren'
        }
        subtitle={
          editingReturn
            ? 'Pas product, type, datum, bedrag, saldo of opmerking van deze boeking aan.'
            : 'Voer handmatig het behaalde rendement of een storting/opname in om de vermogensgroei bij te werken.'
        }
        onClose={() => setReturnModalOpen(false)}
      >
        <form onSubmit={handleSaveReturn} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Spaarproduct *
            </label>
            <select
              required
              value={returnForm.productId}
              onChange={(e) =>
                handleReturnAmountStrChange(returnAmountStr, returnForm.entryType, e.target.value)
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {savingsProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (huidig: {formatEUR(p.currentBalance)})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type boeking</label>
              <select
                value={returnForm.entryType}
                onChange={(e) =>
                  handleReturnAmountStrChange(
                    returnAmountStr,
                    e.target.value as SavingsReturnType,
                    returnForm.productId,
                  )
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(SAVINGS_RETURN_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Jaar</label>
              <input
                type="number"
                min="2000"
                max="2100"
                required
                value={returnForm.year}
                onChange={(e) =>
                  setReturnForm({ ...returnForm, year: Number(e.target.value) || currentYear })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            {returnForm.entryType === 'kwartaalrendement' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Kwartaal</label>
                <select
                  value={returnForm.quarter}
                  onChange={(e) =>
                    setReturnForm({ ...returnForm, quarter: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value={1}>Q1 (jan – mrt)</option>
                  <option value={2}>Q2 (apr – jun)</option>
                  <option value={3}>Q3 (jul – sep)</option>
                  <option value={4}>Q4 (okt – dec)</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Datum</label>
                <input
                  type="date"
                  required
                  value={returnForm.date}
                  onChange={(e) => setReturnForm({ ...returnForm, date: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>

          {returnForm.entryType === 'kwartaalrendement' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Boekingsdatum</label>
              <input
                type="date"
                required
                value={returnForm.date}
                onChange={(e) => setReturnForm({ ...returnForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Rendement / Mutatiebedrag (€) *
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={returnAmountStr}
                onChange={(e) => handleReturnAmountStrChange(e.target.value)}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nieuw saldo na boeking (€) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={returnForm.balanceAfter}
                onChange={(e) =>
                  setReturnForm({ ...returnForm, balanceAfter: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Opmerking</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={returnForm.notes}
              onChange={(e) => setReturnForm({ ...returnForm, notes: e.target.value })}
              placeholder="Bijv. Getrouwheidspremie + basisrente"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={returnForm.updateProductBalance === true}
              onChange={(e) =>
                setReturnForm({ ...returnForm, updateProductBalance: e.target.checked })
              }
              className="rounded border-slate-300"
            />
            Huidig saldo van dit spaarproduct bijwerken met &ldquo;Saldo na boeking&rdquo;
          </label>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setReturnModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? 'Opslaan...'
                : editingReturn
                  ? 'Wijzigingen opslaan'
                  : 'Boeking opslaan'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

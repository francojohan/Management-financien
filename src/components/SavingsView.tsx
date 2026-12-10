import React, { useMemo, useState } from 'react';
import { ArrowRight, Pencil, Plus, Trash2, TrendingUp } from 'lucide-react';
import {
  SavingsProductInput,
  SavingsReturnInput,
  useFinance,
} from '../context/FinanceContext';
import { formatDateNL, formatEUR, getCurrentYear, getTodayISO } from '../lib/formatters';
import {
  AppSection,
  FIELD_LIMITS,
  SAVINGS_RETURN_LABELS,
  SAVINGS_TYPE_LABELS,
  SavingsProduct,
  SavingsProductType,
  SavingsReturn,
  SavingsReturnType,
} from '../types/finance';
import { Modal } from './Modal';
import { WealthGrowthChart } from './WealthGrowthChart';

const PURE_SAVINGS_TYPES: Exclude<SavingsProductType, 'belegging'>[] = [
  'spaarboekje',
  'termijnrekening',
  'pensioensparen',
  'overig',
];

const EMPTY_PRODUCT: SavingsProductInput = {
  name: '',
  institution: '',
  productType: 'spaarboekje',
  initialBalance: 0,
  currentBalance: 0,
  startDate: getTodayISO(),
  notes: '',
};

interface SavingsViewProps {
  onNavigate?: (section: AppSection) => void;
}

export function SavingsView({ onNavigate }: SavingsViewProps) {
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
  } = useFinance();

  const currentYear = getCurrentYear();
  const [selectedProductId, setSelectedProductId] = useState<string>('ALL');

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<SavingsProduct | null>(null);
  const [productForm, setProductForm] = useState<SavingsProductInput>(EMPTY_PRODUCT);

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

  const savingsOnlyProducts = useMemo(
    () => savingsProducts.filter((p) => p.productType !== 'belegging'),
    [savingsProducts],
  );

  const investmentSummary = useMemo(() => {
    const list = savingsProducts.filter((p) => p.productType === 'belegging');
    return {
      count: list.length,
      total: list.reduce((s, p) => s + (p.currentBalance || 0), 0),
    };
  }, [savingsProducts]);

  const productMap = useMemo(() => {
    const map = new Map<string, SavingsProduct>();
    savingsOnlyProducts.forEach((p) => map.set(p.id, p));
    return map;
  }, [savingsOnlyProducts]);

  const savingsOnlyReturns = useMemo(() => {
    const ids = new Set(savingsOnlyProducts.map((p) => p.id));
    return savingsReturns.filter((r) => ids.has(r.productId));
  }, [savingsOnlyProducts, savingsReturns]);

  const totals = useMemo(() => {
    const totalBalance = savingsOnlyProducts.reduce((s, p) => s + p.currentBalance, 0);
    const totalYieldAll = savingsOnlyReturns
      .filter((r) => r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening')
      .reduce((s, r) => s + r.amount, 0);
    const totalYieldYear = savingsOnlyReturns
      .filter(
        (r) =>
          r.year === currentYear &&
          (r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening'),
      )
      .reduce((s, r) => s + r.amount, 0);
    return { totalBalance, totalYieldAll, totalYieldYear };
  }, [savingsOnlyProducts, savingsOnlyReturns, currentYear]);

  const filteredReturns = useMemo(() => {
    if (selectedProductId === 'ALL') return savingsOnlyReturns;
    return savingsOnlyReturns.filter((r) => r.productId === selectedProductId);
  }, [savingsOnlyReturns, selectedProductId]);

  const openNewProduct = () => {
    setEditingProduct(null);
    setProductForm({ ...EMPTY_PRODUCT, startDate: getTodayISO() });
    setProductModalOpen(true);
  };

  const openEditProduct = (prod: SavingsProduct) => {
    setEditingProduct(prod);
    setProductForm({
      name: prod.name,
      institution: prod.institution,
      productType: prod.productType,
      initialBalance: prod.initialBalance,
      currentBalance: prod.currentBalance,
      startDate: prod.startDate,
      notes: prod.notes,
    });
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productForm.name.trim()) return;

    setSubmitting(true);
    try {
      if (editingProduct) {
        await updateSavingsProduct(editingProduct.id, productForm);
      } else {
        await addSavingsProduct({
          ...productForm,
          currentBalance:
            productForm.currentBalance > 0 ? productForm.currentBalance : productForm.initialBalance,
        });
      }
      setProductModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const openNewReturn = (
    product?: SavingsProduct,
    defaultType: SavingsReturnType = 'kwartaalrendement',
  ) => {
    const target = product || savingsOnlyProducts[0];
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
          <h2 className="text-xl font-bold text-slate-900">Spaarproducten &amp; Vermogensgroei</h2>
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
            disabled={savingsOnlyProducts.length === 0}
            onClick={() => openNewReturn(undefined, 'kwartaalrendement')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Rendement / afrekening invoeren
          </button>
        </div>
      </div>

      {/* Link banner to dedicated Beleggingen tab */}
      {onNavigate && (
        <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <TrendingUp className="w-4 h-4 text-indigo-600 shrink-0" />
            <p className="text-xs text-indigo-950">
              {investmentSummary.count > 0 ? (
                <>
                  Uw <strong>{investmentSummary.count}</strong> beleggingspositie(s) (
                  <strong className="font-num">{formatEUR(investmentSummary.total, 0)}</strong>)
                  staan in het aparte overzicht <strong>Beleggingen</strong> met live koersen,
                  10-jaars CAGR en DEGIRO-import.
                </>
              ) : (
                <>
                  ETF&apos;s, aandelen en DEGIRO-portefeuilles met live beurskoersen beheert u in
                  het aparte overzicht <strong>Beleggingen</strong>.
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('beleggen')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Naar Beleggingen
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Totaal spaarsaldo</p>
          <p className="text-2xl font-bold font-num text-slate-900 mt-2">
            {formatEUR(totals.totalBalance)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            Verdeeld over {savingsOnlyProducts.length}{' '}
            {savingsOnlyProducts.length === 1 ? 'spaarproduct' : 'spaarproducten'}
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
            {savingsOnlyReturns.length} geregistreerde mutaties
          </p>
        </div>
      </div>

      {/* Wealth Growth Chart */}
      <WealthGrowthChart
        products={savingsOnlyProducts}
        returns={savingsOnlyReturns}
        properties={properties}
        defaultMode="sparen"
        title="Grafisch overzicht spaargroei"
      />

      {/* Savings Products List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">Uw spaarproducten</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Spaarboekjes, termijnrekeningen, pensioensparen en overige spaartegoeden
          </p>
        </div>

        {savingsOnlyProducts.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-700">Nog geen spaarproducten</p>
            <p className="text-xs text-slate-500 mt-1">
              Voeg uw spaarboekje, termijnrekening of pensioensparen toe om het rendement op te
              volgen.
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
                  <th className="py-3 px-6">Product &amp; instelling</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4 text-right">Startsaldo</th>
                  <th className="py-3 px-4 text-right">Huidig saldo</th>
                  <th className="py-3 px-4 text-right">Rendement</th>
                  <th className="py-3 px-6 text-right">Acties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {savingsOnlyProducts.map((prod) => {
                  const prodYield = savingsOnlyReturns
                    .filter(
                      (r) =>
                        r.productId === prod.id &&
                        (r.entryType === 'kwartaalrendement' || r.entryType === 'jaarafrekening'),
                    )
                    .reduce((s, r) => s + r.amount, 0);

                  return (
                    <tr key={prod.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-6">
                        <p className="font-medium text-slate-900">{prod.name}</p>
                        <p className="text-xs text-slate-500">
                          {prod.institution || 'Instelling niet opgegeven'} · Start{' '}
                          {formatDateNL(prod.startDate)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600">
                        {SAVINGS_TYPE_LABELS[prod.productType]}
                      </td>
                      <td className="py-3.5 px-4 text-right font-num text-slate-600 whitespace-nowrap">
                        {formatEUR(prod.initialBalance)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-num font-semibold text-slate-900 whitespace-nowrap">
                        {formatEUR(prod.currentBalance)}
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
              Kwartaalrendementen, jaarafrekeningen &amp; stortingen
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Handmatige rendementsboekingen per kwartaal en jaarafrekening
            </p>
          </div>
          {savingsOnlyProducts.length > 0 && (
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              aria-label="Filter op spaarproduct"
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              <option value="ALL">Alle spaarproducten</option>
              {savingsOnlyProducts.map((p) => (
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
                  <th className="py-3 px-4">Type &amp; periode</th>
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
        subtitle="Voeg een spaarboekje, termijnrekening of pensioensparen toe."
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
                placeholder="Bijv. KBC Spaarboekje"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={productForm.productType}
                onChange={(e) =>
                  setProductForm({
                    ...productForm,
                    productType: e.target.value as SavingsProductType,
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {PURE_SAVINGS_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {SAVINGS_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
          </div>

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
              {savingsOnlyProducts.map((p) => (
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

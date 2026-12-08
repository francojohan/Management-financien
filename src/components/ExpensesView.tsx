import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  ExpenseDefinitionInput,
  ExpenseEntryInput,
  useFinance,
} from '../context/FinanceContext';
import {
  formatDateNL,
  formatEUR,
  getCurrentYear,
  getTodayISO,
  getYearFromISO,
} from '../lib/formatters';
import {
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_FREQUENCY_LABELS,
  ExpenseCategory,
  ExpenseDefinition,
  ExpenseEntry,
  ExpenseFrequency,
  FIELD_LIMITS,
} from '../types/finance';
import { Modal } from './Modal';
import { NumericInput } from './NumericInput';

const EMPTY_DEF: ExpenseDefinitionInput = {
  name: '',
  category: 'elektriciteit',
  defaultAmount: 0,
  frequency: 'maandelijks',
  propertyId: '',
  vehicleId: '',
  active: true,
  notes: '',
};

const EMPTY_ENTRY: ExpenseEntryInput = {
  definitionId: '',
  name: '',
  category: 'elektriciteit',
  amount: 0,
  date: getTodayISO(),
  propertyId: '',
  vehicleId: '',
  notes: '',
};

export function ExpensesView() {
  const {
    properties,
    vehicles,
    expenseDefinitions,
    expenseEntries,
    addExpenseDefinition,
    updateExpenseDefinition,
    deleteExpenseDefinition,
    addExpenseEntry,
    updateExpenseEntry,
    deleteExpenseEntry,
  } = useFinance();

  const currentYear = getCurrentYear();
  const [selectedYear, setSelectedYear] = useState<string>(String(currentYear));
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [defModalOpen, setDefModalOpen] = useState(false);
  const [editingDef, setEditingDef] = useState<ExpenseDefinition | null>(null);
  const [defForm, setDefForm] = useState<ExpenseDefinitionInput>(EMPTY_DEF);

  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<ExpenseEntry | null>(null);
  const [entryForm, setEntryForm] = useState<ExpenseEntryInput>(EMPTY_ENTRY);
  const [entryAmountStr, setEntryAmountStr] = useState('');

  const [submitting, setSubmitting] = useState(false);

  const propertyMap = useMemo(() => {
    const map = new Map<string, string>();
    properties.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [properties]);

  const vehicleMap = useMemo(() => {
    const map = new Map<string, string>();
    vehicles.forEach((v) => map.set(v.id, v.name));
    return map;
  }, [vehicles]);

  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear, currentYear - 1]);
    expenseEntries.forEach((e) => set.add(getYearFromISO(e.date)));
    return Array.from(set).sort((a, b) => b - a);
  }, [expenseEntries, currentYear]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return expenseEntries.filter((e) => {
      if (selectedYear !== 'ALL' && String(getYearFromISO(e.date)) !== selectedYear) return false;
      if (selectedCategory !== 'ALL' && e.category !== selectedCategory) return false;
      if (q) {
        const propName = propertyMap.get(e.propertyId)?.toLowerCase() || '';
        const vehName = vehicleMap.get(e.vehicleId)?.toLowerCase() || '';
        const match =
          e.name.toLowerCase().includes(q) ||
          e.notes.toLowerCase().includes(q) ||
          EXPENSE_CATEGORY_LABELS[e.category].toLowerCase().includes(q) ||
          propName.includes(q) ||
          vehName.includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [expenseEntries, selectedYear, selectedCategory, searchQuery, propertyMap, vehicleMap]);

  const totals = useMemo(() => {
    const total = filteredEntries.reduce((s, e) => s + e.amount, 0);
    const vehicleLinked = filteredEntries
      .filter((e) => e.vehicleId !== '')
      .reduce((s, e) => s + e.amount, 0);
    const propertyLinked = filteredEntries
      .filter((e) => e.propertyId !== '')
      .reduce((s, e) => s + e.amount, 0);
    return { total, vehicleLinked, propertyLinked };
  }, [filteredEntries]);

  const openNewDef = () => {
    setEditingDef(null);
    setDefForm(EMPTY_DEF);
    setDefModalOpen(true);
  };

  const openEditDef = (def: ExpenseDefinition) => {
    setEditingDef(def);
    setDefForm({
      name: def.name,
      category: def.category,
      defaultAmount: def.defaultAmount,
      frequency: def.frequency,
      propertyId: def.propertyId,
      vehicleId: def.vehicleId,
      active: def.active,
      mySharePct: def.mySharePct ?? 100,
      notes: def.notes,
    });
    setDefModalOpen(true);
  };

  const handleSaveDef = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defForm.name.trim()) return;
    setSubmitting(true);
    try {
      if (editingDef) {
        await updateExpenseDefinition(editingDef.id, defForm);
      } else {
        await addExpenseDefinition(defForm);
      }
      setDefModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const openNewEntry = (def?: ExpenseDefinition) => {
    setEditingEntry(null);
    if (def) {
      setEntryForm({
        definitionId: def.id,
        name: def.name,
        category: def.category,
        amount: def.defaultAmount,
        date: getTodayISO(),
        propertyId: def.propertyId,
        vehicleId: def.vehicleId,
        notes: '',
      });
      setEntryAmountStr(def.defaultAmount !== 0 ? String(def.defaultAmount) : '');
    } else {
      setEntryForm({ ...EMPTY_ENTRY, date: getTodayISO() });
      setEntryAmountStr('');
    }
    setEntryModalOpen(true);
  };

  const openEditEntry = (entry: ExpenseEntry) => {
    setEditingEntry(entry);
    setEntryForm({
      definitionId: entry.definitionId || '',
      name: entry.name,
      category: entry.category,
      amount: entry.amount,
      date: entry.date,
      propertyId: entry.propertyId || '',
      vehicleId: entry.vehicleId || '',
      notes: entry.notes,
    });
    setEntryAmountStr(String(entry.amount));
    setEntryModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Number(entryAmountStr.replace(',', '.'));
    if (!entryForm.name.trim() || !Number.isFinite(parsedAmount) || parsedAmount === 0) return;
    setSubmitting(true);
    try {
      if (editingEntry) {
        await updateExpenseEntry(editingEntry.id, { ...entryForm, amount: parsedAmount });
      } else {
        await addExpenseEntry({ ...entryForm, amount: parsedAmount });
      }
      setEntryModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Vaste uitgaven</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Definieer vaste kosten zoals gas, elektriciteit, verzekering, rijbelasting, onderhoud en
            herstelling en boek ze op datum.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openNewDef}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Uitgave-sjabloon definiëren
          </button>
          <button
            type="button"
            onClick={() => openNewEntry()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Uitgave op datum boeken
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">
            Totaal gefilterde uitgaven ({selectedYear === 'ALL' ? 'alle jaren' : selectedYear})
          </p>
          <p className="text-2xl font-bold font-num text-slate-900 mt-2">
            {formatEUR(totals.total)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">{filteredEntries.length} boekingen</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Gekoppeld aan vastgoed</p>
          <p className="text-2xl font-bold font-num text-slate-900 mt-2">
            {formatEUR(totals.propertyLinked)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">Gas, elektriciteit, water, brandverzekering...</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Gekoppeld aan auto&apos;s</p>
          <p className="text-2xl font-bold font-num text-slate-900 mt-2">
            {formatEUR(totals.vehicleLinked)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            Telt automatisch mee in kostprijs/km bij Auto&apos;s
          </p>
        </div>
      </div>

      {/* Definable Fixed Expense Templates */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">
            Gedefinieerde vaste uitgaven (sjablonen)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Herbruikbare kostenposten — koppel verzekering, rijbelasting, onderhoud of herstelling
            aan een auto om deze direct mee te rekenen in de totale kilometerkost.
          </p>
        </div>

        {expenseDefinitions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Nog geen vaste uitgaven gedefinieerd. Klik op &ldquo;Uitgave-sjabloon definiëren&rdquo;
            om bijv. gas, elektriciteit, autoverzekering of rijbelasting vast te leggen.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Omschrijving</th>
                  <th className="py-3 px-4">Categorie & koppeling</th>
                  <th className="py-3 px-4">Periodiciteit</th>
                  <th className="py-3 px-4 text-right">Standaardbedrag</th>
                  <th className="py-3 px-6 text-right">Acties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {expenseDefinitions.map((def) => {
                  const linkParts: string[] = [];
                  if (def.propertyId && propertyMap.get(def.propertyId)) {
                    linkParts.push(`Vastgoed: ${propertyMap.get(def.propertyId)}`);
                  }
                  if (def.vehicleId && vehicleMap.get(def.vehicleId)) {
                    linkParts.push(`Auto: ${vehicleMap.get(def.vehicleId)}`);
                  }
                  return (
                    <tr key={def.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-6">
                        <p className="font-medium text-slate-900">
                          {def.name}
                          {!def.active && (
                            <span className="text-xs font-normal text-slate-400"> · Inactief</span>
                          )}
                        </p>
                        {def.notes && <p className="text-xs text-slate-500">{def.notes}</p>}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-700">{EXPENSE_CATEGORY_LABELS[def.category]}</p>
                        {linkParts.length > 0 && (
                          <p className="text-xs text-slate-500">{linkParts.join(' · ')}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {EXPENSE_FREQUENCY_LABELS[def.frequency]}
                      </td>
                      <td className="py-3 px-4 text-right font-num font-medium text-slate-900 whitespace-nowrap">
                        {formatEUR(def.defaultAmount)}
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openNewEntry(def)}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 transition-colors cursor-pointer"
                          >
                            + Boek op datum
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditDef(def)}
                            aria-label={`Bewerk ${def.name}`}
                            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteExpenseDefinition(def.id)}
                            aria-label={`Verwijder ${def.name}`}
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

      {/* Date-based Expense Entries */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Geboekte uitgaven op datum</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Chronologisch overzicht van alle ingevoerde vaste kosten
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Zoek omschrijving of auto..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 w-48"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              aria-label="Filter op categorie"
              className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              <option value="ALL">Alle categorieën</option>
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              aria-label="Filter op jaar"
              className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              <option value="ALL">Alle jaren</option>
              {availableYears.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Geen uitgaven gevonden voor de geselecteerde filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Datum</th>
                  <th className="py-3 px-4">Omschrijving</th>
                  <th className="py-3 px-4">Categorie & koppeling</th>
                  <th className="py-3 px-4 text-right">Bedrag</th>
                  <th className="py-3 px-6 text-right">Actie</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredEntries.map((entry) => {
                  const linkParts: string[] = [];
                  if (entry.propertyId && propertyMap.get(entry.propertyId)) {
                    linkParts.push(propertyMap.get(entry.propertyId)!);
                  }
                  if (entry.vehicleId && vehicleMap.get(entry.vehicleId)) {
                    linkParts.push(`Auto: ${vehicleMap.get(entry.vehicleId)!}`);
                  }
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-6 font-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateNL(entry.date)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{entry.name}</p>
                        {entry.notes && <p className="text-xs text-slate-500">{entry.notes}</p>}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-700">
                          {EXPENSE_CATEGORY_LABELS[entry.category]}
                          {linkParts.length > 0 ? (
                            <span className="text-xs text-slate-500">
                              {' '}
                              · {linkParts.join(' · ')}
                            </span>
                          ) : null}
                        </p>
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-num font-semibold whitespace-nowrap ${
                          entry.amount < 0 ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {formatEUR(entry.amount)}
                        {entry.amount < 0 && (
                          <span className="block text-[11px] font-sans font-normal text-emerald-700">
                            Teruggave
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditEntry(entry)}
                            aria-label={`Bewerk ${entry.name}`}
                            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteExpenseEntry(entry.id)}
                            aria-label="Verwijder uitgave"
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

      {/* Modal: Define Expense Template */}
      <Modal
        open={defModalOpen}
        title={editingDef ? 'Vaste uitgave-sjabloon bewerken' : 'Vaste uitgave definiëren'}
        subtitle="Stel een herbruikbare uitgave in voor energie, verzekeringen, belastingen of autokosten."
        onClose={() => setDefModalOpen(false)}
      >
        <form onSubmit={handleSaveDef} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Naam *</label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                value={defForm.name}
                onChange={(e) => setDefForm({ ...defForm, name: e.target.value })}
                placeholder="Bijv. Autoverzekering BA + Omnium"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Categorie</label>
              <select
                value={defForm.category}
                onChange={(e) =>
                  setDefForm({ ...defForm, category: e.target.value as ExpenseCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Jouw aandeel (%) — bijv. gedeeld met partner
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 100 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    (defForm.mySharePct ?? 100) === 100
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 50 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    defForm.mySharePct === 50
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  50%
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <NumericInput
                min={0}
                max={100}
                step="0.5"
                value={defForm.mySharePct ?? 100}
                onValueChange={(v) =>
                  setDefForm({ ...defForm, mySharePct: Math.max(0, Math.min(100, v)) })
                }
                className="w-28 px-2.5 py-1.5 text-sm font-num border border-slate-300 rounded-lg bg-white"
              />
              <span className="text-xs text-slate-600">
                Jouw deel:{' '}
                <strong className="text-slate-900">
                  {formatEUR((defForm.defaultAmount * (defForm.mySharePct ?? 100)) / 100)}
                </strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Standaardbedrag (€)
              </label>
              <NumericInput
                step="0.01"
                value={defForm.defaultAmount}
                onValueChange={(v) => setDefForm({ ...defForm, defaultAmount: v })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Periodiciteit
              </label>
              <select
                value={defForm.frequency}
                onChange={(e) =>
                  setDefForm({ ...defForm, frequency: e.target.value as ExpenseFrequency })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(EXPENSE_FREQUENCY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Jouw aandeel (%) — bijv. gedeeld met partner
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 100 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    (defForm.mySharePct ?? 100) === 100
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 50 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    defForm.mySharePct === 50
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  50%
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <NumericInput
                min={0}
                max={100}
                step="0.5"
                value={defForm.mySharePct ?? 100}
                onValueChange={(v) =>
                  setDefForm({ ...defForm, mySharePct: Math.max(0, Math.min(100, v)) })
                }
                className="w-28 px-2.5 py-1.5 text-sm font-num border border-slate-300 rounded-lg bg-white"
              />
              <span className="text-xs text-slate-600">
                Jouw deel:{' '}
                <strong className="text-slate-900">
                  {formatEUR((defForm.defaultAmount * (defForm.mySharePct ?? 100)) / 100)}
                </strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Koppel aan vastgoed (optioneel)
              </label>
              <select
                value={defForm.propertyId}
                onChange={(e) => setDefForm({ ...defForm, propertyId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Geen vastgoedkoppeling</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Koppel aan auto (optioneel)
              </label>
              <select
                value={defForm.vehicleId}
                onChange={(e) => setDefForm({ ...defForm, vehicleId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Geen autokoppeling</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} {v.licensePlate ? `(${v.licensePlate})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notitie</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={defForm.notes}
              onChange={(e) => setDefForm({ ...defForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={defForm.active}
              onChange={(e) => setDefForm({ ...defForm, active: e.target.checked })}
              className="rounded border-slate-300"
            />
            Actief tonen in snelboekingspaneel op dashboard
          </label>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setDefModalOpen(false)}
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

      {/* Modal: Record or Edit Date-Based Expense Entry */}
      <Modal
        open={entryModalOpen}
        title={editingEntry ? 'Uitgave bewerken' : 'Uitgave op datum boeken'}
        subtitle={
          editingEntry
            ? 'Pas omschrijving, categorie, bedrag, datum, koppelingen of notitie aan.'
            : 'Autogekoppelde kosten (verzekering, rijbelasting, onderhoud, herstelling) tellen direct mee in het Auto-overzicht.'
        }
        onClose={() => setEntryModalOpen(false)}
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Omschrijving *
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                value={entryForm.name}
                onChange={(e) => setEntryForm({ ...entryForm, name: e.target.value })}
                placeholder="Bijv. Jaarlijks onderhoud garage"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Categorie</label>
              <select
                value={entryForm.category}
                onChange={(e) =>
                  setEntryForm({ ...entryForm, category: e.target.value as ExpenseCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Jouw aandeel (%) — bijv. gedeeld met partner
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 100 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    (defForm.mySharePct ?? 100) === 100
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 50 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    defForm.mySharePct === 50
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  50%
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <NumericInput
                min={0}
                max={100}
                step="0.5"
                value={defForm.mySharePct ?? 100}
                onValueChange={(v) =>
                  setDefForm({ ...defForm, mySharePct: Math.max(0, Math.min(100, v)) })
                }
                className="w-28 px-2.5 py-1.5 text-sm font-num border border-slate-300 rounded-lg bg-white"
              />
              <span className="text-xs text-slate-600">
                Jouw deel:{' '}
                <strong className="text-slate-900">
                  {formatEUR((defForm.defaultAmount * (defForm.mySharePct ?? 100)) / 100)}
                </strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bedrag (€) * <span className="font-normal text-slate-500">(negatief = teruggave)</span>
              </label>
              <input
                type="number"
                required
                step="0.01"
                value={entryAmountStr}
                onChange={(e) => setEntryAmountStr(e.target.value)}
                placeholder="Bijv. 185,00 of -240,00"
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Datum *</label>
              <input
                type="date"
                required
                value={entryForm.date}
                onChange={(e) => setEntryForm({ ...entryForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Jouw aandeel (%) — bijv. gedeeld met partner
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 100 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    (defForm.mySharePct ?? 100) === 100
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  100%
                </button>
                <button
                  type="button"
                  onClick={() => setDefForm({ ...defForm, mySharePct: 50 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    defForm.mySharePct === 50
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  50%
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <NumericInput
                min={0}
                max={100}
                step="0.5"
                value={defForm.mySharePct ?? 100}
                onValueChange={(v) =>
                  setDefForm({ ...defForm, mySharePct: Math.max(0, Math.min(100, v)) })
                }
                className="w-28 px-2.5 py-1.5 text-sm font-num border border-slate-300 rounded-lg bg-white"
              />
              <span className="text-xs text-slate-600">
                Jouw deel:{' '}
                <strong className="text-slate-900">
                  {formatEUR((defForm.defaultAmount * (defForm.mySharePct ?? 100)) / 100)}
                </strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Koppel aan vastgoed (optioneel)
              </label>
              <select
                value={entryForm.propertyId}
                onChange={(e) => setEntryForm({ ...entryForm, propertyId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Geen vastgoedkoppeling</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Koppel aan auto (optioneel)
              </label>
              <select
                value={entryForm.vehicleId}
                onChange={(e) => setEntryForm({ ...entryForm, vehicleId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Geen autokoppeling</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} {v.licensePlate ? `(${v.licensePlate})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notitie</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={entryForm.notes}
              onChange={(e) => setEntryForm({ ...entryForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setEntryModalOpen(false)}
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
                : editingEntry
                  ? 'Wijzigingen opslaan'
                  : 'Uitgave boeken'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  IncomeEntryInput,
  IncomeSourceInput,
  PropertyInput,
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
  FIELD_LIMITS,
  Frequency,
  FREQUENCY_LABELS,
  INCOME_CATEGORY_LABELS,
  IncomeCategory,
  IncomeEntry,
  IncomeSource,
  Property,
  PROPERTY_TYPE_LABELS,
  PropertyType,
} from '../types/finance';
import { Modal } from './Modal';
import { NumericInput } from './NumericInput';

const EMPTY_PROPERTY: PropertyInput = {
  name: '',
  propertyType: 'hoofdwoning',
  address: '',
  estimatedValue: 0,
  financialRegime: '',
  monthlyMortgage: 0,
  mySharePct: 100,
  notes: '',
};

const EMPTY_SOURCE: IncomeSourceInput = {
  propertyId: '',
  personId: '',
  name: '',
  category: 'huur',
  defaultAmount: 0,
  frequency: 'maandelijks',
  active: true,
  notes: '',
};

export function PropertiesView() {
  const {
    profile,
    persons,
    properties,
    incomeSources,
    incomeEntries,
    addProperty,
    updateProperty,
    deleteProperty,
    addIncomeSource,
    updateIncomeSource,
    deleteIncomeSource,
    addIncomeEntry,
    updateIncomeEntry,
    deleteIncomeEntry,
  } = useFinance();

  const currentYear = getCurrentYear();
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('ALL');
  const [selectedYear, setSelectedYear] = useState<string>(String(currentYear));

  // Property modal
  const [propModalOpen, setPropModalOpen] = useState(false);
  const [editingProperty, setEditingProperty] = useState<Property | null>(null);
  const [propForm, setPropForm] = useState<PropertyInput>(EMPTY_PROPERTY);

  // Source modal
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<IncomeSource | null>(null);
  const [sourceForm, setSourceForm] = useState<IncomeSourceInput>(EMPTY_SOURCE);

  // Entry modal
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<IncomeEntry | null>(null);
  const [entryForm, setEntryForm] = useState<IncomeEntryInput>({
    propertyId: '',
    personId: '',
    category: 'huur',
    sourceId: '',
    sourceName: '',
    amount: 0,
    date: getTodayISO(),
    notes: '',
  });

  const [submitting, setSubmitting] = useState(false);

  const propertyMap = useMemo(() => {
    const map = new Map<string, Property>();
    properties.forEach((p) => map.set(p.id, p));
    return map;
  }, [properties]);

  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear, currentYear - 1]);
    incomeEntries.forEach((e) => set.add(getYearFromISO(e.date)));
    return Array.from(set).sort((a, b) => b - a);
  }, [incomeEntries, currentYear]);

  const filteredSources = useMemo(() => {
    const propLinked = incomeSources.filter((s) => s.propertyId !== '');
    if (selectedPropertyId === 'ALL') return propLinked;
    return propLinked.filter((s) => s.propertyId === selectedPropertyId);
  }, [incomeSources, selectedPropertyId]);

  const filteredEntries = useMemo(() => {
    return incomeEntries.filter((e) => {
      if (!e.propertyId) return false;
      if (selectedPropertyId !== 'ALL' && e.propertyId !== selectedPropertyId) return false;
      if (selectedYear !== 'ALL' && String(getYearFromISO(e.date)) !== selectedYear) return false;
      return true;
    });
  }, [incomeEntries, selectedPropertyId, selectedYear]);

  const filteredIncomeTotal = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + e.amount, 0),
    [filteredEntries],
  );

  const housingMode = profile?.housingMode ?? 'both';
  const partnerMode = Boolean(profile?.partnerMode);
  const showRenting = housingMode === 'renting' || housingMode === 'both';
  const showOwning = housingMode === 'owning' || housingMode === 'both';

  // Handlers: Property
  const rentedProperties = useMemo(
    () => properties.filter((p) => p.propertyType === 'huurwoning'),
    [properties],
  );
  const ownedProperties = useMemo(
    () => properties.filter((p) => p.propertyType !== 'huurwoning'),
    [properties],
  );

  const openNewProperty = (defaultType: PropertyType = 'hoofdwoning') => {
    setEditingProperty(null);
    setPropForm({ ...EMPTY_PROPERTY, propertyType: defaultType });
    setPropModalOpen(true);
  };

  const openEditProperty = (prop: Property) => {
    setEditingProperty(prop);
    setPropForm({
      name: prop.name,
      propertyType: prop.propertyType,
      address: prop.address,
      estimatedValue: prop.estimatedValue,
      financialRegime: prop.financialRegime,
      monthlyMortgage: prop.monthlyMortgage,
      mySharePct: prop.mySharePct ?? 100,
      notes: prop.notes,
    });
    setPropModalOpen(true);
  };

  const handleSaveProperty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propForm.name.trim()) return;
    setSubmitting(true);
    try {
      if (editingProperty) {
        await updateProperty(editingProperty.id, propForm);
      } else {
        await addProperty(propForm);
      }
      setPropModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Source
  const openNewSource = (propertyId?: string) => {
    setEditingSource(null);
    const defaultPropId =
      propertyId ||
      (selectedPropertyId !== 'ALL' ? selectedPropertyId : properties[0]?.id || '');
    setSourceForm({ ...EMPTY_SOURCE, propertyId: defaultPropId });
    setSourceModalOpen(true);
  };

  const openEditSource = (src: IncomeSource) => {
    setEditingSource(src);
    setSourceForm({
      propertyId: src.propertyId,
      personId: src.personId || '',
      name: src.name,
      category: src.category,
      defaultAmount: src.defaultAmount,
      frequency: src.frequency,
      active: src.active,
      notes: src.notes,
    });
    setSourceModalOpen(true);
  };

  const handleSaveSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceForm.propertyId || !sourceForm.name.trim()) return;
    setSubmitting(true);
    try {
      if (editingSource) {
        await updateIncomeSource(editingSource.id, sourceForm);
      } else {
        await addIncomeSource(sourceForm);
      }
      setSourceModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Entry
  const openNewEntry = (source?: IncomeSource) => {
    setEditingEntry(null);
    if (source) {
      setEntryForm({
        propertyId: source.propertyId,
        personId: source.personId || '',
        category: source.category,
        sourceId: source.id,
        sourceName: source.name,
        amount: source.defaultAmount,
        date: getTodayISO(),
        notes: '',
      });
    } else {
      const defaultPropId =
        selectedPropertyId !== 'ALL' ? selectedPropertyId : properties[0]?.id || '';
      setEntryForm({
        propertyId: defaultPropId,
        personId: '',
        category: 'huur',
        sourceId: '',
        sourceName: '',
        amount: 0,
        date: getTodayISO(),
        notes: '',
      });
    }
    setEntryModalOpen(true);
  };

  const openEditEntry = (entry: IncomeEntry) => {
    setEditingEntry(entry);
    setEntryForm({
      propertyId: entry.propertyId,
      personId: entry.personId || '',
      category: entry.category || 'huur',
      sourceId: entry.sourceId || '',
      sourceName: entry.sourceName,
      amount: entry.amount,
      date: entry.date,
      notes: entry.notes,
    });
    setEntryModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryForm.propertyId || !entryForm.sourceName.trim() || entryForm.amount <= 0) return;
    setSubmitting(true);
    try {
      if (editingEntry) {
        await updateIncomeEntry(editingEntry.id, entryForm);
      } else {
        await addIncomeEntry(entryForm);
      }
      setEntryModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {housingMode === 'renting'
              ? 'Huurwoning'
              : housingMode === 'owning'
                ? 'Vastgoed & Huurinkomsten'
                : 'Wonen, Huur & Vastgoed'}
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {housingMode === 'renting'
              ? 'Beheer uw huurwoning en de maandelijkse kostenverdeling met uw partner.'
              : housingMode === 'owning'
                ? 'Beheer uw eigen of verhuurd vastgoed, hypotheken en opbrengsten.'
                : 'Beheer uw huurwoning (met partnerverdeling) apart van uw eigen vastgoed en huurinkomsten.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {showRenting && (
            <button
              type="button"
              onClick={() => openNewProperty('huurwoning')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Huurwoning toevoegen
            </button>
          )}
          {showOwning && (
            <button
              type="button"
              onClick={() => openNewProperty('hoofdwoning')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Eigen vastgoed toevoegen
            </button>
          )}
          {showOwning && ownedProperties.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => openNewSource()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Inkomstenbron definiëren
              </button>
              <button
                type="button"
                onClick={() => openNewEntry()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Inkomst boeken
              </button>
            </>
          )}
        </div>
      </div>

      {/* Section 1: Rented Homes (Huurwoningen) */}
      {rentedProperties.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-800">
            Huurwoningen ({rentedProperties.length})
          </h3>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {rentedProperties.map((prop) => {
              const sharePct = prop.mySharePct ?? 100;
              const myMonthlyRent = (prop.monthlyMortgage * sharePct) / 100;
              return (
                <div
                  key={prop.id}
                  className="bg-white border border-indigo-200 rounded-xl p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                          Huurwoning
                        </span>
                        <h4 className="text-base font-bold text-slate-900 mt-1">{prop.name}</h4>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditProperty(prop)}
                          aria-label={`Bewerk ${prop.name}`}
                          className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProperty(prop.id)}
                          aria-label={`Verwijder ${prop.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {prop.address && <p className="text-xs text-slate-500 mt-1">{prop.address}</p>}
                    {prop.financialRegime && (
                      <p className="text-xs text-slate-700 mt-3 pt-3 border-t border-slate-100 leading-relaxed">
                        <span className="font-medium text-slate-900">Contract:</span>{' '}
                        {prop.financialRegime}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">Totale maandhuur</span>
                      <span className="font-num font-semibold text-slate-900 text-sm">
                        {formatEUR(prop.monthlyMortgage)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-500 block">Jouw deel ({sharePct}%)</span>
                      <span className="font-num font-semibold text-indigo-700 text-sm">
                        {formatEUR(myMonthlyRent)}/mnd
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Section 2: Owned Properties (Eigen vastgoed) */}
      {properties.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-base font-semibold text-slate-900">
            Nog geen huurwoning of eigen vastgoed geregistreerd
          </p>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Voeg uw huurwoning (met partnerverdeling) of uw eigen/verhuurd vastgoed toe.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={() => openNewProperty('huurwoning')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Huurwoning toevoegen
            </button>
            <button
              type="button"
              onClick={() => openNewProperty('hoofdwoning')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Eigen vastgoed toevoegen
            </button>
          </div>
        </div>
      ) : (
        ownedProperties.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-800">
              Eigen vastgoed ({ownedProperties.length})
            </h3>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {ownedProperties.map((prop) => {
            const propSources = incomeSources.filter((s) => s.propertyId === prop.id);
            const propYtd = incomeEntries
              .filter((e) => e.propertyId === prop.id && getYearFromISO(e.date) === currentYear)
              .reduce((s, e) => s + e.amount, 0);
            const isSelected = selectedPropertyId === prop.id;

            return (
              <div
                key={prop.id}
                className={`bg-white border rounded-xl p-5 flex flex-col justify-between transition-colors ${
                  isSelected ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs text-slate-500">
                        {PROPERTY_TYPE_LABELS[prop.propertyType]}
                      </p>
                      <h3 className="text-base font-bold text-slate-900 mt-0.5">{prop.name}</h3>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditProperty(prop)}
                        aria-label={`Bewerk ${prop.name}`}
                        className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteProperty(prop.id)}
                        aria-label={`Verwijder ${prop.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {prop.address && (
                    <p className="text-xs text-slate-500 mt-1">{prop.address}</p>
                  )}

                  {prop.financialRegime && (
                    <p className="text-xs text-slate-700 mt-3 pt-3 border-t border-slate-100 leading-relaxed">
                      <span className="font-medium text-slate-900">Regeling:</span>{' '}
                      {prop.financialRegime}
                    </p>
                  )}
                </div>

                <div className="mt-4 pt-4 border-t border-slate-100">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">Geschatte waarde</span>
                      <span className="font-num font-semibold text-slate-900 text-sm">
                        {formatEUR(prop.estimatedValue, 0)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-500 block">Inkomsten {currentYear}</span>
                      <span className="font-num font-semibold text-emerald-700 text-sm">
                        {formatEUR(propYtd)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-100 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPropertyId(isSelected ? 'ALL' : prop.id)
                      }
                      className="font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                    >
                      {isSelected
                        ? 'Filter opheffen'
                        : `Filter (${propSources.length} ${
                            propSources.length === 1 ? 'bron' : 'bronnen'
                          })`}
                    </button>
                    <button
                      type="button"
                      onClick={() => openNewSource(prop.id)}
                      className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      + Bron toevoegen
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
          </div>
        )
      )}

      {/* Filter Bar (Only relevant for owned properties with income sources) */}
      {ownedProperties.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setSelectedPropertyId('ALL')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedPropertyId === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Alle woningen
            </button>
            {ownedProperties.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPropertyId(p.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedPropertyId === p.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.name}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="prop-year-filter" className="text-xs text-slate-500">
              Boekjaar:
            </label>
            <select
              id="prop-year-filter"
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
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
      )}

      {/* Definable Reusable Income Sources & Entries (only for owned properties) */}
      {(ownedProperties.length > 0 || filteredSources.length > 0 || filteredEntries.length > 0) && (
        <>
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Gedefinieerde inkomstenbronnen
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Herbruikbare bronnen die ook direct op het dashboard periodiek geboekt kunnen worden
            </p>
          </div>
        </div>

        {filteredSources.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Geen inkomstenbronnen gevonden voor deze selectie.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Bron</th>
                  <th className="py-3 px-4">Vastgoed</th>
                  <th className="py-3 px-4">Periodiciteit</th>
                  <th className="py-3 px-4 text-right">Standaardbedrag</th>
                  <th className="py-3 px-6 text-right">Acties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredSources.map((src) => (
                  <tr key={src.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900">
                        {src.name}
                        {!src.active && (
                          <span className="text-xs font-normal text-slate-400"> · Gepauzeerd</span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500">
                        {INCOME_CATEGORY_LABELS[src.category]}
                        {src.notes ? ` · ${src.notes}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      {propertyMap.get(src.propertyId)?.name || 'Onbekend pand'}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {FREQUENCY_LABELS[src.frequency]}
                    </td>
                    <td className="py-3 px-4 text-right font-num font-medium text-slate-900 whitespace-nowrap">
                      {formatEUR(src.defaultAmount)}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openNewEntry(src)}
                          className="px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors cursor-pointer"
                        >
                          + Boek nu
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditSource(src)}
                          aria-label={`Bewerk ${src.name}`}
                          className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteIncomeSource(src.id)}
                          aria-label={`Verwijder ${src.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recorded Income Entries Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Geboekte inkomsten</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {filteredEntries.length} boekingen · Totaal:{' '}
              <span className="font-num font-semibold text-emerald-700">
                {formatEUR(filteredIncomeTotal)}
              </span>
            </p>
          </div>
        </div>

        {filteredEntries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Nog geen inkomsten geboekt voor deze selectie.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Datum</th>
                  <th className="py-3 px-4">Vastgoed</th>
                  <th className="py-3 px-4">Bron & omschrijving</th>
                  <th className="py-3 px-4 text-right">Bedrag</th>
                  <th className="py-3 px-6 text-right">Actie</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-6 font-num text-xs text-slate-600 whitespace-nowrap">
                      {formatDateNL(entry.date)}
                    </td>
                    <td className="py-3 px-4 text-slate-800 font-medium">
                      {propertyMap.get(entry.propertyId)?.name || 'Onbekend pand'}
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-slate-900">{entry.sourceName}</p>
                      {entry.notes && (
                        <p className="text-xs text-slate-500 mt-0.5">{entry.notes}</p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-num font-semibold text-emerald-700 whitespace-nowrap">
                      +{formatEUR(entry.amount)}
                    </td>
                    <td className="py-3 px-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditEntry(entry)}
                          aria-label={`Bewerk ${entry.sourceName}`}
                          className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteIncomeEntry(entry.id)}
                          aria-label="Verwijder inkomst"
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
        </>
      )}

      {/* Modal: Add/Edit Property */}
      <Modal
        open={propModalOpen}
        title={editingProperty ? 'Vastgoed bewerken' : 'Nieuw vastgoed toevoegen'}
        subtitle="Definieer het type woning en de specifieke financiële regeling."
        onClose={() => setPropModalOpen(false)}
      >
        <form onSubmit={handleSaveProperty} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Naam *</label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                value={propForm.name}
                onChange={(e) => setPropForm({ ...propForm, name: e.target.value })}
                placeholder="Bijv. Hoofdwoning"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type woning</label>
              <select
                value={propForm.propertyType}
                onChange={(e) =>
                  setPropForm({ ...propForm, propertyType: e.target.value as PropertyType })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              >
                {Object.entries(PROPERTY_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Adres of locatie
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.address}
              value={propForm.address}
              onChange={(e) => setPropForm({ ...propForm, address: e.target.value })}
              placeholder="Straat, gemeente of regio"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {propForm.propertyType !== 'huurwoning' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Geschatte waarde (€)
                </label>
                <NumericInput
                  min={0}
                  step="100"
                  value={propForm.estimatedValue}
                  onValueChange={(v) => setPropForm({ ...propForm, estimatedValue: v })}
                  className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {propForm.propertyType === 'huurwoning'
                  ? 'Maandelijkse huur (€)'
                  : 'Maandelijkse hypotheek / last (€)'}
              </label>
              <NumericInput
                min={0}
                step="1"
                value={propForm.monthlyMortgage}
                onValueChange={(v) => setPropForm({ ...propForm, monthlyMortgage: v })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          </div>

          {partnerMode && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700">
                Jouw aandeel in huur / woonlast (%)
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setPropForm({ ...propForm, mySharePct: 100 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    (propForm.mySharePct ?? 100) === 100
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  100% (alleen)
                </button>
                <button
                  type="button"
                  onClick={() => setPropForm({ ...propForm, mySharePct: 50 })}
                  className={`px-2 py-0.5 text-[11px] rounded border ${
                    propForm.mySharePct === 50
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  50% (partner)
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <NumericInput
                min={0}
                max={100}
                step="0.5"
                value={propForm.mySharePct ?? 100}
                onValueChange={(v) =>
                  setPropForm({ ...propForm, mySharePct: Math.max(0, Math.min(100, v)) })
                }
                className="w-28 px-2.5 py-1.5 text-sm font-num border border-slate-300 rounded-lg bg-white"
              />
              <span className="text-xs text-slate-600">
                Jouw deel:{' '}
                <strong className="text-slate-900">
                  {formatEUR((propForm.monthlyMortgage * (propForm.mySharePct ?? 100)) / 100)}
                  /mnd
                </strong>{' '}
                (partner:{' '}
                {formatEUR((propForm.monthlyMortgage * (100 - (propForm.mySharePct ?? 100))) / 100)}
                /mnd)
              </span>
            </div>
          </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Financiële regeling
            </label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.financialRegime}
              value={propForm.financialRegime}
              onChange={(e) => setPropForm({ ...propForm, financialRegime: e.target.value })}
              placeholder="Bijv. Eigen bewoning, verhuurcontract 9 jaar met indexatie, tweedeverblijfstaks..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notities</label>
            <textarea
              rows={2}
              maxLength={FIELD_LIMITS.propertyNotes}
              value={propForm.notes}
              onChange={(e) => setPropForm({ ...propForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPropModalOpen(false)}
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

      {/* Modal: Add/Edit Income Source */}
      <Modal
        open={sourceModalOpen}
        title={editingSource ? 'Inkomstenbron bewerken' : 'Herbruikbare inkomstenbron definiëren'}
        subtitle="Eenmaal gedefinieerd kunt u deze bron snel en periodiek boeken via het dashboard."
        onClose={() => setSourceModalOpen(false)}
      >
        <form onSubmit={handleSaveSource} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Vastgoed *</label>
            <select
              required
              value={sourceForm.propertyId}
              onChange={(e) => setSourceForm({ ...sourceForm, propertyId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="" disabled>
                Kies een woning
              </option>
              {ownedProperties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Naam bron *</label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                value={sourceForm.name}
                onChange={(e) => setSourceForm({ ...sourceForm, name: e.target.value })}
                placeholder="Bijv. Maandhuur appartement"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Categorie</label>
              <select
                value={sourceForm.category}
                onChange={(e) =>
                  setSourceForm({ ...sourceForm, category: e.target.value as IncomeCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(INCOME_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Standaardbedrag (€) *
              </label>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={sourceForm.defaultAmount}
                onChange={(e) =>
                  setSourceForm({ ...sourceForm, defaultAmount: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Periodiciteit
              </label>
              <select
                value={sourceForm.frequency}
                onChange={(e) =>
                  setSourceForm({ ...sourceForm, frequency: e.target.value as Frequency })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(FREQUENCY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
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
              value={sourceForm.notes}
              onChange={(e) => setSourceForm({ ...sourceForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={sourceForm.active}
              onChange={(e) => setSourceForm({ ...sourceForm, active: e.target.checked })}
              className="rounded border-slate-300"
            />
            Actief tonen in snelboekingspaneel op dashboard
          </label>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setSourceModalOpen(false)}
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

      {/* Modal: Record or Edit Income Entry */}
      <Modal
        open={entryModalOpen}
        title={editingEntry ? 'Vastgoedinkomst bewerken' : 'Inkomst boeken'}
        subtitle={
          editingEntry
            ? 'Pas vastgoed, omschrijving, bedrag, datum of notitie van deze boeking aan.'
            : 'Registreer een ontvangen bedrag op datum voor een specifiek vastgoed.'
        }
        onClose={() => setEntryModalOpen(false)}
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Vastgoed *</label>
              <select
                required
                value={entryForm.propertyId}
                onChange={(e) => setEntryForm({ ...entryForm, propertyId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="" disabled>
                  Kies een woning
                </option>
                {ownedProperties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Persoon</label>
              <select
                value={entryForm.personId || ''}
                onChange={(e) => setEntryForm({ ...entryForm, personId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Gezin / Gemeenschappelijk</option>
                {persons.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Omschrijving / Bron *
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                value={entryForm.sourceName}
                onChange={(e) => setEntryForm({ ...entryForm, sourceName: e.target.value })}
                placeholder="Bijv. Huur december"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Aard van inkomst
              </label>
              <select
                value={entryForm.category || 'huur'}
                onChange={(e) =>
                  setEntryForm({ ...entryForm, category: e.target.value as IncomeCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(INCOME_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bedrag (€) *</label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                value={entryForm.amount || ''}
                onChange={(e) =>
                  setEntryForm({ ...entryForm, amount: Number(e.target.value) || 0 })
                }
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
                  : 'Inkomst boeken'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, UserPlus } from 'lucide-react';
import {
  IncomeEntryInput,
  IncomeSourceInput,
  PersonInput,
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
  Person,
} from '../types/finance';
import { Modal } from './Modal';

type ScopeFilter = 'ALL' | 'ALGEMEEN' | 'VASTGOED';

const EMPTY_PERSON: PersonInput = {
  name: '',
  role: 'Gezinslid',
  notes: '',
};

const EMPTY_SOURCE: IncomeSourceInput = {
  propertyId: '',
  personId: '',
  name: '',
  category: 'loon',
  defaultAmount: 0,
  frequency: 'maandelijks',
  active: true,
  notes: '',
};

const QUICK_PRESETS: { label: string; category: IncomeCategory; frequency: Frequency }[] = [
  { label: 'Maandloon', category: 'loon', frequency: 'maandelijks' },
  { label: 'Pensioen', category: 'pensioen', frequency: 'maandelijks' },
  { label: 'Onderhoudsgeld', category: 'onderhoudsgeld', frequency: 'maandelijks' },
  { label: 'Kinderbijslag / Groeipakket', category: 'uitkering_kinderbijslag', frequency: 'maandelijks' },
  { label: 'Diverse inkomsten', category: 'diverse', frequency: 'eenmalig' },
];

export function IncomesView() {
  const {
    persons,
    properties,
    incomeSources,
    incomeEntries,
    addPerson,
    updatePerson,
    deletePerson,
    addIncomeSource,
    updateIncomeSource,
    deleteIncomeSource,
    addIncomeEntry,
    updateIncomeEntry,
    bookMultipleIncomeEntries,
    deleteIncomeEntry,
  } = useFinance();

  const currentYear = getCurrentYear();
  const [selectedPersonId, setSelectedPersonId] = useState<string>('ALL');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedYear, setSelectedYear] = useState<string>(String(currentYear));
  const [searchQuery, setSearchQuery] = useState('');
  const [bookingDate, setBookingDate] = useState(getTodayISO());
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Person modal
  const [personModalOpen, setPersonModalOpen] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [personForm, setPersonForm] = useState<PersonInput>(EMPTY_PERSON);

  // Source modal
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<IncomeSource | null>(null);
  const [sourceForm, setSourceForm] = useState<IncomeSourceInput>(EMPTY_SOURCE);
  const [sourceDefaultAmountStr, setSourceDefaultAmountStr] = useState<string>('');

  // Direct entry modal (create or edit)
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<IncomeEntry | null>(null);
  const [entryForm, setEntryForm] = useState<IncomeEntryInput>({
    propertyId: '',
    personId: '',
    category: 'loon',
    sourceId: '',
    sourceName: '',
    amount: 0,
    date: getTodayISO(),
    notes: '',
  });
  const [entryAmountStr, setEntryAmountStr] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const personMap = useMemo(() => {
    const map = new Map<string, Person>();
    persons.forEach((p) => map.set(p.id, p));
    return map;
  }, [persons]);

  const propertyMap = useMemo(() => {
    const map = new Map<string, string>();
    properties.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [properties]);

  const sourceMap = useMemo(() => {
    const map = new Map<string, IncomeSource>();
    incomeSources.forEach((s) => map.set(s.id, s));
    return map;
  }, [incomeSources]);

  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear, currentYear - 1]);
    incomeEntries.forEach((e) => set.add(getYearFromISO(e.date)));
    return Array.from(set).sort((a, b) => b - a);
  }, [incomeEntries, currentYear]);

  const resolveEntryCategory = (entry: IncomeEntry): IncomeCategory => {
    if (entry.category) return entry.category;
    if (entry.sourceId && sourceMap.has(entry.sourceId)) {
      return sourceMap.get(entry.sourceId)!.category;
    }
    return entry.propertyId ? 'huur' : 'diverse';
  };

  // YTD KPIs
  const kpis = useMemo(() => {
    let totalYtd = 0;
    let generalYtd = 0;
    let propertyYtd = 0;
    for (const e of incomeEntries) {
      if (getYearFromISO(e.date) !== currentYear) continue;
      totalYtd += e.amount;
      if (e.propertyId) {
        propertyYtd += e.amount;
      } else {
        generalYtd += e.amount;
      }
    }

    const activeSources = incomeSources.filter((s) => s.active);
    const expectedMonthly = activeSources.reduce((sum, s) => {
      if (s.frequency === 'maandelijks') return sum + s.defaultAmount;
      if (s.frequency === 'driemaandelijks') return sum + s.defaultAmount / 3;
      if (s.frequency === 'jaarlijks') return sum + s.defaultAmount / 12;
      return sum;
    }, 0);

    return {
      totalYtd,
      generalYtd,
      propertyYtd,
      activeCount: activeSources.length,
      expectedMonthly,
    };
  }, [incomeEntries, incomeSources, currentYear]);

  const filteredSources = useMemo(() => {
    return incomeSources.filter((s) => {
      const pid = s.personId || '';
      if (selectedPersonId === 'GEZIN' && pid !== '') return false;
      if (selectedPersonId !== 'ALL' && selectedPersonId !== 'GEZIN' && pid !== selectedPersonId) {
        return false;
      }
      if (scopeFilter === 'ALGEMEEN' && s.propertyId !== '') return false;
      if (scopeFilter === 'VASTGOED' && s.propertyId === '') return false;
      return true;
    });
  }, [incomeSources, selectedPersonId, scopeFilter]);

  const monthlyFilteredActiveSources = useMemo(
    () => filteredSources.filter((s) => s.active && s.frequency === 'maandelijks'),
    [filteredSources],
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return incomeEntries.filter((e) => {
      const pid = e.personId || '';
      if (selectedPersonId === 'GEZIN' && pid !== '') return false;
      if (selectedPersonId !== 'ALL' && selectedPersonId !== 'GEZIN' && pid !== selectedPersonId) {
        return false;
      }
      if (scopeFilter === 'ALGEMEEN' && e.propertyId !== '') return false;
      if (scopeFilter === 'VASTGOED' && e.propertyId === '') return false;
      const cat = resolveEntryCategory(e);
      if (selectedCategory !== 'ALL' && cat !== selectedCategory) return false;
      if (selectedYear !== 'ALL' && String(getYearFromISO(e.date)) !== selectedYear) return false;
      if (q) {
        const propName = e.propertyId ? propertyMap.get(e.propertyId) || '' : '';
        const persName = pid ? personMap.get(pid)?.name || '' : 'gezin algemeen';
        const catLabel = INCOME_CATEGORY_LABELS[cat];
        const hay = `${e.sourceName} ${e.notes} ${propName} ${persName} ${catLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    incomeEntries,
    selectedPersonId,
    scopeFilter,
    selectedCategory,
    selectedYear,
    searchQuery,
    propertyMap,
    personMap,
    sourceMap,
  ]);

  const filteredTotal = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + e.amount, 0),
    [filteredEntries],
  );

  // Handlers: Person
  const openNewPerson = () => {
    setEditingPerson(null);
    setPersonForm(EMPTY_PERSON);
    setPersonModalOpen(true);
  };

  const openEditPerson = (p: Person) => {
    setEditingPerson(p);
    setPersonForm({
      name: p.name,
      role: p.role,
      notes: p.notes,
    });
    setPersonModalOpen(true);
  };

  const handleSavePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!personForm.name.trim()) return;
    setSubmitting(true);
    try {
      if (editingPerson) {
        await updatePerson(editingPerson.id, personForm);
      } else {
        await addPerson(personForm);
      }
      setPersonModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Source
  const openNewSource = (
    preset?: { label: string; category: IncomeCategory; frequency: Frequency },
    forPersonId?: string,
  ) => {
    setEditingSource(null);
    const defaultPersonId =
      forPersonId !== undefined
        ? forPersonId
        : selectedPersonId !== 'ALL' && selectedPersonId !== 'GEZIN'
          ? selectedPersonId
          : persons[0]?.id || '';
    setSourceForm({
      ...EMPTY_SOURCE,
      personId: defaultPersonId,
      name: preset ? preset.label : '',
      category: preset ? preset.category : 'loon',
      frequency: preset ? preset.frequency : 'maandelijks',
      propertyId: scopeFilter === 'VASTGOED' ? properties[0]?.id || '' : '',
    });
    setSourceDefaultAmountStr('');
    setSourceModalOpen(true);
  };

  const openEditSource = (src: IncomeSource) => {
    setEditingSource(src);
    setSourceForm({
      propertyId: src.propertyId || '',
      personId: src.personId || '',
      name: src.name,
      category: src.category,
      defaultAmount: src.defaultAmount,
      frequency: src.frequency,
      active: src.active,
      notes: src.notes,
    });
    setSourceDefaultAmountStr(String(src.defaultAmount));
    setSourceModalOpen(true);
  };

  const handleSaveSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceForm.name.trim()) return;
    const parsedDefault = Number(sourceDefaultAmountStr.replace(',', '.'));
    const payload: IncomeSourceInput = {
      ...sourceForm,
      defaultAmount: Number.isFinite(parsedDefault) ? parsedDefault : 0,
    };
    setSubmitting(true);
    try {
      if (editingSource) {
        await updateIncomeSource(editingSource.id, payload);
      } else {
        await addIncomeSource(payload);
      }
      setSourceModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  // Handlers: Entry
  const openNewEntry = (source?: IncomeSource, forPersonId?: string) => {
    setEditingEntry(null);
    if (source) {
      const raw = customAmounts[source.id];
      const amt = raw !== undefined && raw !== '' ? Number(raw) : source.defaultAmount;
      const resolvedAmt = Number.isFinite(amt) && amt !== 0 ? amt : source.defaultAmount;
      setEntryForm({
        propertyId: source.propertyId || '',
        personId: source.personId || '',
        category: source.category,
        sourceId: source.id,
        sourceName: source.name,
        amount: resolvedAmt,
        date: bookingDate,
        notes: '',
      });
      setEntryAmountStr(resolvedAmt !== 0 ? String(resolvedAmt) : '');
    } else {
      const defaultPersonId =
        forPersonId !== undefined
          ? forPersonId
          : selectedPersonId !== 'ALL' && selectedPersonId !== 'GEZIN'
            ? selectedPersonId
            : persons[0]?.id || '';
      setEntryForm({
        propertyId: scopeFilter === 'VASTGOED' ? properties[0]?.id || '' : '',
        personId: defaultPersonId,
        category: scopeFilter === 'VASTGOED' ? 'huur' : 'loon',
        sourceId: '',
        sourceName: '',
        amount: 0,
        date: bookingDate,
        notes: '',
      });
      setEntryAmountStr('');
    }
    setEntryModalOpen(true);
  };

  const openEditEntry = (entry: IncomeEntry) => {
    setEditingEntry(entry);
    setEntryForm({
      propertyId: entry.propertyId || '',
      personId: entry.personId || '',
      category: resolveEntryCategory(entry),
      sourceId: entry.sourceId || '',
      sourceName: entry.sourceName,
      amount: entry.amount,
      date: entry.date,
      notes: entry.notes,
    });
    setEntryAmountStr(String(entry.amount));
    setEntryModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Number(entryAmountStr.replace(',', '.'));
    if (!entryForm.sourceName.trim() || !Number.isFinite(parsedAmount) || parsedAmount === 0) return;
    const payload: IncomeEntryInput = {
      ...entryForm,
      amount: parsedAmount,
    };
    setSubmitting(true);
    try {
      if (editingEntry) {
        await updateIncomeEntry(editingEntry.id, payload);
      } else {
        await addIncomeEntry(payload);
      }
      setEntryModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickBookSource = async (src: IncomeSource) => {
    const raw = customAmounts[src.id];
    const amt = raw !== undefined && raw !== '' ? Number(raw) : src.defaultAmount;
    if (!Number.isFinite(amt) || amt === 0) {
      openNewEntry(src);
      return;
    }
    setBusyId(src.id);
    try {
      await addIncomeEntry({
        propertyId: src.propertyId || '',
        personId: src.personId || '',
        category: src.category,
        sourceId: src.id,
        sourceName: src.name,
        amount: amt,
        date: bookingDate,
        notes: `Terugkerende boeking (${FREQUENCY_LABELS[src.frequency]})`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleBookAllMonthly = async () => {
    if (monthlyFilteredActiveSources.length === 0) return;
    setBusyId('ALL_MONTHLY');
    try {
      const entries = monthlyFilteredActiveSources
        .map((src) => {
          const raw = customAmounts[src.id];
          const amt = raw !== undefined && raw !== '' ? Number(raw) : src.defaultAmount;
          return {
            propertyId: src.propertyId || '',
            personId: src.personId || '',
            category: src.category,
            sourceId: src.id,
            sourceName: src.name,
            amount: amt,
            date: bookingDate,
            notes: 'Maandelijkse batchboeking',
          };
        })
        .filter((item) => Number.isFinite(item.amount) && item.amount !== 0);
      await bookMultipleIncomeEntries(entries);
    } finally {
      setBusyId(null);
    }
  };

  const handleSelectSourcePresetInEntry = (sourceId: string) => {
    const found = incomeSources.find((s) => s.id === sourceId);
    if (!found) {
      setEntryForm((prev) => ({ ...prev, sourceId: '' }));
      return;
    }
    setEntryForm((prev) => ({
      ...prev,
      sourceId: found.id,
      sourceName: found.name,
      personId: found.personId || '',
      category: found.category,
      propertyId: found.propertyId || '',
      amount: found.defaultAmount,
    }));
    setEntryAmountStr(found.defaultAmount !== 0 ? String(found.defaultAmount) : '');
  };

  return (
    <div className="space-y-8">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Inkomsten & Gezinsleden</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Beheer personen en boek terugkerende of eenmalige inkomsten per persoon en aard (loon,
            pensioen, onderhoudsgeld, huur, diverse).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openNewPerson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Persoon toevoegen
          </button>
          <button
            type="button"
            onClick={() => openNewSource()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Terugkerende bron
          </button>
          <button
            type="button"
            onClick={() => openNewEntry()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Inkomst boeken
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Totaal inkomsten ({currentYear})</p>
          <p className="text-2xl font-bold text-emerald-700 font-num mt-2">
            {formatEUR(kpis.totalYtd)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Alle gezins- en vastgoedinkomsten
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">
            Persoonlijk & algemeen ({currentYear})
          </p>
          <p className="text-2xl font-bold text-slate-900 font-num mt-2">
            {formatEUR(kpis.generalYtd)}
          </p>
          <p className="text-xs text-slate-500 mt-2">Loon, pensioen, onderhoudsgeld, diverse</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Vastgoedinkomsten ({currentYear})</p>
          <p className="text-2xl font-bold text-slate-900 font-num mt-2">
            {formatEUR(kpis.propertyYtd)}
          </p>
          <p className="text-xs text-slate-500 mt-2">Gekoppeld aan uw panden</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Verwacht maandelijks (bronnen)</p>
          <p className="text-2xl font-bold text-slate-900 font-num mt-2">
            {formatEUR(kpis.expectedMonthly)}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            {kpis.activeCount} actieve terugkerende {kpis.activeCount === 1 ? 'bron' : 'bronnen'}
          </p>
        </div>
      </section>

      {/* Household Members (Persons) Overview Strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Gezinsleden ({persons.length})
            </h3>
            <p className="text-xs text-slate-500">
              Klik op een persoon om direct alle bronnen en inkomsten te filteren
            </p>
          </div>
          {selectedPersonId !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedPersonId('ALL')}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
            >
              Toon alle personen
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {persons.map((person) => {
            const personYtd = incomeEntries
              .filter(
                (e) =>
                  (e.personId || '') === person.id && getYearFromISO(e.date) === currentYear,
              )
              .reduce((sum, e) => sum + e.amount, 0);
            const personSourcesCount = incomeSources.filter(
              (s) => (s.personId || '') === person.id && s.active,
            ).length;
            const isSelected = selectedPersonId === person.id;

            return (
              <div
                key={person.id}
                onClick={() => setSelectedPersonId(isSelected ? 'ALL' : person.id)}
                className={`bg-white border rounded-xl p-5 cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-slate-900 ring-1 ring-slate-900'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-base font-bold text-slate-900">{person.name}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {person.role || 'Gezinslid'}
                      {person.notes ? ` · ${person.notes}` : ''}
                    </p>
                  </div>
                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => openEditPerson(person)}
                      aria-label={`Bewerk ${person.name}`}
                      className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePerson(person.id)}
                      aria-label={`Verwijder ${person.name}`}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-baseline justify-between gap-2 mt-4 pt-3 border-t border-slate-100">
                  <div>
                    <span className="text-xs text-slate-500 block">
                      Inkomsten {currentYear}
                    </span>
                    <span
                      className={`text-base font-semibold font-num ${
                        personYtd < 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatEUR(personYtd)}
                    </span>
                  </div>
                  <div className="text-right" onClick={(e) => e.stopPropagation()}>
                    <span className="text-xs text-slate-500 block">
                      {personSourcesCount}{' '}
                      {personSourcesCount === 1 ? 'actieve bron' : 'actieve bronnen'}
                    </span>
                    <button
                      type="button"
                      onClick={() => openNewEntry(undefined, person.id)}
                      className="text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2 mt-0.5 cursor-pointer"
                    >
                      + Inkomst boeken
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Filter Bar (Person + Scope + Quick Presets) */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setSelectedPersonId('ALL')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedPersonId === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Alle personen
            </button>
            {persons.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPersonId(p.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedPersonId === p.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelectedPersonId('GEZIN')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedPersonId === 'GEZIN'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Gezin / Gemeenschappelijk
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(
              [
                { id: 'ALL', label: 'Alle bronnen' },
                { id: 'ALGEMEEN', label: 'Persoonlijk / Algemeen' },
                { id: 'VASTGOED', label: 'Vastgoed' },
              ] as { id: ScopeFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  scopeFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">Snel terugkerende bron aanmaken:</span>
          {QUICK_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => openNewSource(preset)}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              + {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Reusable Recurring Income Sources */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Terugkerende inkomstenbronnen
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pas het bedrag indien nodig aan en boek afzonderlijk of alle maandelijkse inkomsten
              tegelijk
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
            {monthlyFilteredActiveSources.length > 1 && (
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleBookAllMonthly}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {busyId === 'ALL_MONTHLY'
                  ? 'Bezig...'
                  : `Alle maandelijkse (${monthlyFilteredActiveSources.length})`}
              </button>
            )}
          </div>
        </div>

        {filteredSources.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-700">
              Nog geen terugkerende inkomstenbronnen voor deze selectie
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Definieer per persoon terugkerende inkomsten zoals loon, pensioen, onderhoudsgeld of
              diverse inkomsten om ze met één klik te boeken.
            </p>
            <button
              type="button"
              onClick={() => openNewSource()}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Eerste bron definiëren
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Bron & aard</th>
                  <th className="py-3 px-4">Persoon & koppeling</th>
                  <th className="py-3 px-4">Periodiciteit</th>
                  <th className="py-3 px-4 text-right">Bedrag (€)</th>
                  <th className="py-3 px-6 text-right">Acties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredSources.map((src) => {
                  const valueStr =
                    customAmounts[src.id] !== undefined
                      ? customAmounts[src.id]
                      : String(src.defaultAmount);
                  const persName = src.personId
                    ? personMap.get(src.personId)?.name || 'Onbekende persoon'
                    : 'Gezin / Algemeen';
                  const propName = src.propertyId
                    ? propertyMap.get(src.propertyId) || 'Vastgoed'
                    : '';

                  return (
                    <tr key={src.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-6">
                        <p className="font-medium text-slate-900">
                          {src.name}
                          {!src.active && (
                            <span className="text-xs font-normal text-slate-400">
                              {' '}
                              · Gepauzeerd
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500">
                          {INCOME_CATEGORY_LABELS[src.category]}
                          {src.notes ? ` · ${src.notes}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-800 whitespace-nowrap">{persName}</p>
                        {propName && <p className="text-xs text-slate-500">{propName}</p>}
                      </td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {FREQUENCY_LABELS[src.frequency]}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <input
                          type="number"
                          step="0.01"
                          value={valueStr}
                          onChange={(e) =>
                            setCustomAmounts((prev) => ({ ...prev, [src.id]: e.target.value }))
                          }
                          aria-label={`Bedrag voor ${src.name}`}
                          className="w-28 px-2.5 py-1.5 text-xs font-num text-right border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        />
                      </td>
                      <td className="py-3 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => handleQuickBookSource(src)}
                            className="px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {busyId === src.id ? 'Boeken...' : '+ Boek nu'}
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
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recorded Income Entries Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Geboekte inkomsten</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {filteredEntries.length} {filteredEntries.length === 1 ? 'boeking' : 'boekingen'} ·
              Totaal:{' '}
              <span
                className={`font-num font-semibold ${
                  filteredTotal < 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {formatEUR(filteredTotal)}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Zoek op persoon, bron..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 w-44 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              aria-label="Filter op aard van inkomst"
              className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
            >
              <option value="ALL">Alle soorten inkomsten</option>
              {Object.entries(INCOME_CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              aria-label="Filter op boekjaar"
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
            Nog geen inkomsten geboekt voor deze selectie.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                  <th className="py-3 px-6">Datum</th>
                  <th className="py-3 px-4">Persoon</th>
                  <th className="py-3 px-4">Aard & omschrijving</th>
                  <th className="py-3 px-4 text-right">Bedrag</th>
                  <th className="py-3 px-6 text-right">Acties</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredEntries.map((entry) => {
                  const cat = resolveEntryCategory(entry);
                  const persName = entry.personId
                    ? personMap.get(entry.personId)?.name || 'Onbekende persoon'
                    : 'Gezin / Algemeen';
                  const propName = entry.propertyId
                    ? propertyMap.get(entry.propertyId) || 'Vastgoed'
                    : '';

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-6 font-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateNL(entry.date)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-medium text-slate-800">{persName}</p>
                        {propName && <p className="text-xs text-slate-500">{propName}</p>}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{entry.sourceName}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {INCOME_CATEGORY_LABELS[cat]}
                          {entry.notes ? ` · ${entry.notes}` : ''}
                        </p>
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-num font-semibold whitespace-nowrap ${
                          entry.amount < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {entry.amount >= 0 ? `+${formatEUR(entry.amount)}` : formatEUR(entry.amount)}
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
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal: Add/Edit Person */}
      <Modal
        open={personModalOpen}
        title={editingPerson ? 'Persoon bewerken' : 'Gezinslid / persoon toevoegen'}
        subtitle="Voeg een gezinslid toe om inkomsten per persoon op te volgen."
        onClose={() => setPersonModalOpen(false)}
      >
        <form onSubmit={handleSavePerson} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Naam *</label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.personName}
                value={personForm.name}
                onChange={(e) => setPersonForm({ ...personForm, name: e.target.value })}
                placeholder="Bijv. Sylvia, Johan, Jasper"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Rol / omschrijving
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.personRole}
                value={personForm.role}
                onChange={(e) => setPersonForm({ ...personForm, role: e.target.value })}
                placeholder="Bijv. Gezinslid, Partner, Zoon"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notitie</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={personForm.notes}
              onChange={(e) => setPersonForm({ ...personForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPersonModalOpen(false)}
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

      {/* Modal: Add/Edit Recurring Income Source */}
      <Modal
        open={sourceModalOpen}
        title={
          editingSource
            ? 'Terugkerende inkomstenbron bewerken'
            : 'Terugkerende inkomstenbron definiëren'
        }
        subtitle="Kies de persoon en de aard van de inkomst om deze maandelijks of periodiek met één klik te boeken."
        onClose={() => setSourceModalOpen(false)}
      >
        <form onSubmit={handleSaveSource} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Persoon</label>
              <select
                value={sourceForm.personId || ''}
                onChange={(e) => setSourceForm({ ...sourceForm, personId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              >
                <option value="">Gezin / Gemeenschappelijk</option>
                {persons.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Aard van inkomst *
              </label>
              <select
                value={sourceForm.category}
                onChange={(e) =>
                  setSourceForm({ ...sourceForm, category: e.target.value as IncomeCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              >
                {Object.entries(INCOME_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Omschrijving / naam bron *
            </label>
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.name}
              value={sourceForm.name}
              onChange={(e) => setSourceForm({ ...sourceForm, name: e.target.value })}
              placeholder="Bijv. Nettoloon, Pensioen, Onderhoudsgeld, Diverse"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Standaardbedrag (€) *{' '}
                <span className="font-normal text-slate-500">(negatief toegestaan)</span>
              </label>
              <input
                type="number"
                required
                step="0.01"
                value={sourceDefaultAmountStr}
                onChange={(e) => setSourceDefaultAmountStr(e.target.value)}
                placeholder="Bijv. 2400,00 of -150,00"
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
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
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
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
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Koppeling aan vastgoed (optioneel)
            </label>
            <select
              value={sourceForm.propertyId}
              onChange={(e) => setSourceForm({ ...sourceForm, propertyId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Notitie</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={sourceForm.notes}
              onChange={(e) => setSourceForm({ ...sourceForm, notes: e.target.value })}
              placeholder="Bijv. Werkgever, uitbetalingsdag of referentie"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={sourceForm.active}
              onChange={(e) => setSourceForm({ ...sourceForm, active: e.target.checked })}
              className="rounded border-slate-300"
            />
            Actief tonen in snelboekingspaneel op het dashboard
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
        title={editingEntry ? 'Inkomst bewerken' : 'Inkomst boeken'}
        subtitle={
          editingEntry
            ? 'Pas persoon, aard van inkomst, bedrag, datum, omschrijving of notitie aan.'
            : 'Kies persoon en aard van de inkomst (loon, pensioen, onderhoudsgeld, divers, ...).'
        }
        onClose={() => setEntryModalOpen(false)}
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          {!editingEntry && incomeSources.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Kies bestaand sjabloon (optioneel)
              </label>
              <select
                value={entryForm.sourceId}
                onChange={(e) => handleSelectSourcePresetInEntry(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              >
                <option value="">— Vrije / eenmalige boeking —</option>
                {incomeSources.map((s) => {
                  const pLabel = s.personId ? personMap.get(s.personId)?.name : '';
                  return (
                    <option key={s.id} value={s.id}>
                      {pLabel ? `${pLabel} · ` : ''}
                      {s.name} ({formatEUR(s.defaultAmount)})
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Persoon</label>
              <select
                value={entryForm.personId || ''}
                onChange={(e) => setEntryForm({ ...entryForm, personId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              >
                <option value="">Gezin / Gemeenschappelijk</option>
                {persons.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Aard van inkomst *
              </label>
              <select
                value={entryForm.category || 'diverse'}
                onChange={(e) =>
                  setEntryForm({ ...entryForm, category: e.target.value as IncomeCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              >
                {Object.entries(INCOME_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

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
              placeholder="Bijv. Nettoloon maart, Pensioen, Onderhoudsgeld, Vakantiegeld..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bedrag (€) *{' '}
                <span className="font-normal text-slate-500">(negatief = correctie)</span>
              </label>
              <input
                type="number"
                required
                step="0.01"
                value={entryAmountStr}
                onChange={(e) => setEntryAmountStr(e.target.value)}
                placeholder="Bijv. 2400,00 of -150,00"
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Datum *</label>
              <input
                type="date"
                required
                value={entryForm.date}
                onChange={(e) => setEntryForm({ ...entryForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Koppeling aan vastgoed (optioneel)
            </label>
            <select
              value={entryForm.propertyId}
              onChange={(e) => setEntryForm({ ...entryForm, propertyId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Notitie</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={entryForm.notes}
              onChange={(e) => setEntryForm({ ...entryForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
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
              {submitting ? 'Opslaan...' : editingEntry ? 'Wijzigingen opslaan' : 'Inkomst boeken'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

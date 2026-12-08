import React, { useMemo, useState } from 'react';
import { Fuel, Pencil, Plus, Trash2, Wrench } from 'lucide-react';
import {
  ExpenseEntryInput,
  FuelLogInput,
  useFinance,
  VehicleInput,
} from '../context/FinanceContext';
import {
  calculateVehicleMetrics,
  formatDateNL,
  formatEUR,
  formatEURPerKm,
  formatKm,
  getCurrentYear,
  getTodayISO,
  getYearFromISO,
} from '../lib/formatters';
import {
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  ExpenseEntry,
  FIELD_LIMITS,
  FUEL_TYPE_LABELS,
  FuelLog,
  FuelType,
  Vehicle,
  VEHICLE_EXPENSE_CATEGORIES,
} from '../types/finance';
import { LubeLoggerSyncCard } from './LubeLoggerSyncCard';
import { Modal } from './Modal';
import { NumericInput } from './NumericInput';

const EMPTY_VEHICLE: VehicleInput = {
  name: '',
  licensePlate: '',
  fuelType: 'benzine',
  initialOdometer: 0,
  purchaseYear: getCurrentYear(),
  notes: '',
};

export function VehiclesView() {
  const {
    vehicles,
    fuelLogs,
    expenseEntries,
    addVehicle,
    updateVehicle,
    deleteVehicle,
    addFuelLog,
    updateFuelLog,
    deleteFuelLog,
    addExpenseEntry,
    updateExpenseEntry,
    deleteExpenseEntry,
  } = useFinance();

  const currentYear = getCurrentYear();
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');

  // Modals
  const [vehModalOpen, setVehModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [vehForm, setVehForm] = useState<VehicleInput>(EMPTY_VEHICLE);

  const [fuelModalOpen, setFuelModalOpen] = useState(false);
  const [editingFuelLog, setEditingFuelLog] = useState<FuelLog | null>(null);
  const [fuelForm, setFuelForm] = useState<FuelLogInput>({
    vehicleId: '',
    date: getTodayISO(),
    odometer: 0,
    amount: 0,
    liters: 0,
    notes: '',
  });

  const [carExpenseModalOpen, setCarExpenseModalOpen] = useState(false);
  const [editingCarExpense, setEditingCarExpense] = useState<ExpenseEntry | null>(null);
  const [carExpenseAmountStr, setCarExpenseAmountStr] = useState('');
  const [carExpenseForm, setCarExpenseForm] = useState<ExpenseEntryInput>({
    definitionId: '',
    name: '',
    category: 'verzekering',
    amount: 0,
    date: getTodayISO(),
    propertyId: '',
    vehicleId: '',
    notes: '',
  });

  const [submitting, setSubmitting] = useState(false);

  const activeVehicleId = useMemo(() => {
    if (selectedVehicleId && vehicles.some((v) => v.id === selectedVehicleId)) {
      return selectedVehicleId;
    }
    return vehicles[0]?.id || '';
  }, [vehicles, selectedVehicleId]);

  const availableYears = useMemo(() => {
    const set = new Set<number>([currentYear, currentYear - 1]);
    fuelLogs.forEach((l) => set.add(getYearFromISO(l.date)));
    expenseEntries
      .filter((e) => e.vehicleId !== '')
      .forEach((e) => set.add(getYearFromISO(e.date)));
    return Array.from(set).sort((a, b) => b - a);
  }, [fuelLogs, expenseEntries, currentYear]);

  const metricsList = useMemo(
    () =>
      vehicles.map((v) => calculateVehicleMetrics(v, fuelLogs, expenseEntries, selectedYear)),
    [vehicles, fuelLogs, expenseEntries, selectedYear],
  );

  const activeMetrics = useMemo(
    () => metricsList.find((m) => m.vehicle.id === activeVehicleId) || null,
    [metricsList, activeVehicleId],
  );

  const activeFuelLogsWithDelta = useMemo(() => {
    if (!activeMetrics) return [];
    const allSortedAsc = fuelLogs
      .filter((l) => l.vehicleId === activeMetrics.vehicle.id)
      .sort((a, b) => a.date.localeCompare(b.date) || a.odometer - b.odometer);

    const deltaMap = new Map<string, number>();
    let prevOdo = activeMetrics.vehicle.initialOdometer;
    for (const log of allSortedAsc) {
      const diff = prevOdo > 0 && log.odometer >= prevOdo ? log.odometer - prevOdo : 0;
      deltaMap.set(log.id, diff);
      prevOdo = log.odometer;
    }

    const filtered =
      selectedYear === 'ALL'
        ? allSortedAsc
        : allSortedAsc.filter((l) => String(getYearFromISO(l.date)) === selectedYear);

    return filtered
      .slice()
      .reverse()
      .map((log) => ({ ...log, deltaKm: deltaMap.get(log.id) || 0 }));
  }, [activeMetrics, fuelLogs, selectedYear]);

  const activeLinkedExpenses = useMemo(() => {
    if (!activeMetrics) return [];
    return expenseEntries.filter((e) => {
      if (e.vehicleId !== activeMetrics.vehicle.id) return false;
      if (selectedYear !== 'ALL' && String(getYearFromISO(e.date)) !== selectedYear) return false;
      return true;
    });
  }, [activeMetrics, expenseEntries, selectedYear]);

  // Handlers
  const openNewVehicle = () => {
    setEditingVehicle(null);
    setVehForm(EMPTY_VEHICLE);
    setVehModalOpen(true);
  };

  const openEditVehicle = (v: Vehicle) => {
    setEditingVehicle(v);
    setVehForm({
      name: v.name,
      licensePlate: v.licensePlate,
      fuelType: v.fuelType,
      initialOdometer: v.initialOdometer,
      purchaseYear: v.purchaseYear,
      notes: v.notes,
    });
    setVehModalOpen(true);
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehForm.name.trim()) return;
    setSubmitting(true);
    try {
      if (editingVehicle) {
        await updateVehicle(editingVehicle.id, vehForm);
      } else {
        await addVehicle(vehForm);
      }
      setVehModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const openNewFuelLog = (vehicleId?: string) => {
    setEditingFuelLog(null);
    const targetId = vehicleId || activeVehicleId;
    const targetMetrics = metricsList.find((m) => m.vehicle.id === targetId);
    setFuelForm({
      vehicleId: targetId,
      date: getTodayISO(),
      odometer: targetMetrics ? targetMetrics.latestOdometer : 0,
      amount: 0,
      liters: 0,
      notes: '',
    });
    setFuelModalOpen(true);
  };

  const openEditFuelLog = (log: FuelLog) => {
    setEditingFuelLog(log);
    setFuelForm({
      vehicleId: log.vehicleId,
      date: log.date,
      odometer: log.odometer,
      amount: log.amount,
      liters: log.liters,
      notes: log.notes,
    });
    setFuelModalOpen(true);
  };

  const handleSaveFuelLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fuelForm.vehicleId || fuelForm.amount <= 0) return;
    setSubmitting(true);
    try {
      if (editingFuelLog) {
        await updateFuelLog(editingFuelLog.id, fuelForm);
      } else {
        await addFuelLog(fuelForm);
      }
      setFuelModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const openNewCarExpense = (vehicleId?: string) => {
    setEditingCarExpense(null);
    const targetId = vehicleId || activeVehicleId;
    setCarExpenseForm({
      definitionId: '',
      name: '',
      category: 'verzekering',
      amount: 0,
      date: getTodayISO(),
      propertyId: '',
      vehicleId: targetId,
      notes: '',
    });
    setCarExpenseAmountStr('');
    setCarExpenseModalOpen(true);
  };

  const openEditCarExpense = (exp: ExpenseEntry) => {
    setEditingCarExpense(exp);
    setCarExpenseForm({
      definitionId: exp.definitionId || '',
      name: exp.name,
      category: exp.category,
      amount: exp.amount,
      date: exp.date,
      propertyId: exp.propertyId || '',
      vehicleId: exp.vehicleId || activeVehicleId,
      notes: exp.notes,
    });
    setCarExpenseAmountStr(String(exp.amount));
    setCarExpenseModalOpen(true);
  };

  const handleSaveCarExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = Number(carExpenseAmountStr.replace(',', '.'));
    if (
      !carExpenseForm.vehicleId ||
      !carExpenseForm.name.trim() ||
      !Number.isFinite(parsedAmount) ||
      parsedAmount === 0
    ) {
      return;
    }
    setSubmitting(true);
    try {
      if (editingCarExpense) {
        await updateExpenseEntry(editingCarExpense.id, { ...carExpenseForm, amount: parsedAmount });
      } else {
        await addExpenseEntry({ ...carExpenseForm, amount: parsedAmount });
      }
      setCarExpenseModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const periodSuffix = selectedYear === 'ALL' ? 'gem. / jaar' : `in ${selectedYear}`;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Auto&apos;s & Tankkosten</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Volg tankbeurten met kilometerstand en combineer automatisch verzekering, rijbelasting,
            onderhoud en herstellingen uit uw vaste uitgaven.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            aria-label="Periode"
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="ALL">Alle jaren (gemiddeld)</option>
            {availableYears.map((y) => (
              <option key={y} value={String(y)}>
                Jaar {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={openNewVehicle}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Auto toevoegen
          </button>
          <button
            type="button"
            disabled={vehicles.length === 0}
            onClick={() => openNewFuelLog()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Fuel className="w-3.5 h-3.5" />
            Tankbeurt invoeren
          </button>
        </div>
      </div>

      {/* LubeLogger API Sync */}
      <LubeLoggerSyncCard />

      {vehicles.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-base font-semibold text-slate-900">Nog geen voertuigen geregistreerd</p>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Voeg uw wagen toe met de start-kilometerstand om brandstofkosten en totale autokosten
            per km en per jaar automatisch te berekenen.
          </p>
          <button
            type="button"
            onClick={openNewVehicle}
            className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Eerste auto toevoegen
          </button>
        </div>
      ) : (
        <>
          {/* Vehicle Overview Cards (Always showing fuel & total cost per km and per year) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {metricsList.map((m) => {
              const isSelected = m.vehicle.id === activeVehicleId;
              return (
                <div
                  key={m.vehicle.id}
                  onClick={() => setSelectedVehicleId(m.vehicle.id)}
                  className={`bg-white border rounded-xl p-5 cursor-pointer transition-colors ${
                    isSelected ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">{m.vehicle.name}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {m.vehicle.licensePlate || 'Geen nummerplaat'} ·{' '}
                        {FUEL_TYPE_LABELS[m.vehicle.fuelType]} · Huidige stand:{' '}
                        <span className="font-num text-slate-700">
                          {formatKm(m.latestOdometer)}
                        </span>
                      </p>
                    </div>
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEditVehicle(m.vehicle)}
                        aria-label={`Bewerk ${m.vehicle.name}`}
                        className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteVehicle(m.vehicle.id)}
                        aria-label={`Verwijder ${m.vehicle.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Always-visible 4-cell cost breakdown */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-100">
                    <div>
                      <span className="text-xs text-slate-500 block">Tanken / km</span>
                      <span className="text-sm font-semibold font-num text-slate-900">
                        {formatEURPerKm(m.fuelCostPerKm)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-slate-500 block">Tanken ({periodSuffix})</span>
                      <span className="text-sm font-semibold font-num text-slate-900">
                        {formatEUR(m.fuelCostPerYear)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-slate-500 block">Totale kost / km</span>
                      <span className="text-sm font-bold font-num text-slate-900">
                        {formatEURPerKm(m.totalCostPerKm)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-slate-500 block">Totaal ({periodSuffix})</span>
                      <span className="text-sm font-bold font-num text-slate-900">
                        {formatEUR(m.totalCostPerYear)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500">
                    <span>
                      Gereden: <strong className="font-num text-slate-700">{formatKm(m.drivenKm)}</strong>
                      {m.litersPer100Km > 0
                        ? ` · Verbruik: ${m.litersPer100Km.toFixed(1)} L/100km`
                        : ''}
                    </span>
                    <span>
                      Vaste autokosten:{' '}
                      <strong className="font-num text-slate-700">
                        {formatEUR(m.fixedCostTotal)}
                      </strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Active Vehicle Detailed Cost Sheet */}
          {activeMetrics && (
            <div className="space-y-6">
              {/* Detailed Breakdown Bar */}
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      Kostprijsuitsplitsing — {activeMetrics.vehicle.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Alle tankkosten plus gekoppelde vaste kosten (verzekering, rijbelasting,
                      onderhoud, herstelling) voor{' '}
                      {selectedYear === 'ALL' ? 'alle jaren' : selectedYear}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openNewCarExpense(activeMetrics.vehicle.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      Autokost boeken (vaste uitgave)
                    </button>
                    <button
                      type="button"
                      onClick={() => openNewFuelLog(activeMetrics.vehicle.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Fuel className="w-3.5 h-3.5" />
                      Tankbeurt
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-5">
                  <div>
                    <p className="text-xs text-slate-500">Tankkosten</p>
                    <p className="text-base font-semibold font-num text-slate-900 mt-1">
                      {formatEUR(activeMetrics.fuelCostTotal)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Verzekering</p>
                    <p className="text-base font-semibold font-num text-slate-900 mt-1">
                      {formatEUR(activeMetrics.fixedCostBreakdown.verzekering)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Rijbelasting</p>
                    <p className="text-base font-semibold font-num text-slate-900 mt-1">
                      {formatEUR(activeMetrics.fixedCostBreakdown.rijbelasting)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Onderhoud</p>
                    <p className="text-base font-semibold font-num text-slate-900 mt-1">
                      {formatEUR(activeMetrics.fixedCostBreakdown.onderhoud)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Herstelling</p>
                    <p className="text-base font-semibold font-num text-slate-900 mt-1">
                      {formatEUR(activeMetrics.fixedCostBreakdown.herstelling)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Totaal (alle kosten)</p>
                    <p className="text-base font-bold font-num text-slate-900 mt-1">
                      {formatEUR(activeMetrics.totalCost)}
                    </p>
                  </div>
                </div>
              </section>

              {/* Two Tables: Fuel Logs + Linked Fixed Car Expenses */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                {/* Fuel Logs Table */}
                <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Tankbeurten & kilometerstanden ({activeFuelLogsWithDelta.length})
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Startstand: <span className="font-num">{formatKm(activeMetrics.vehicle.initialOdometer)}</span> ·
                      Gem. brandstof: <span className="font-num">{formatEURPerKm(activeMetrics.fuelCostPerKm)}</span>
                    </p>
                  </div>

                  {activeFuelLogsWithDelta.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      Nog geen tankbeurten ingevoerd voor deze periode.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                            <th className="py-3 px-6">Datum</th>
                            <th className="py-3 px-4 text-right">Kilometerstand</th>
                            <th className="py-3 px-4 text-right">Afstand</th>
                            <th className="py-3 px-4 text-right">Bedrag</th>
                            <th className="py-3 px-6 text-right">Actie</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {activeFuelLogsWithDelta.map((log) => (
                            <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                              <td className="py-3 px-6">
                                <p className="font-num text-xs text-slate-700 whitespace-nowrap">
                                  {formatDateNL(log.date)}
                                </p>
                                {log.notes && (
                                  <p className="text-xs text-slate-500 mt-0.5">{log.notes}</p>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right font-num text-slate-900 whitespace-nowrap">
                                {formatKm(log.odometer)}
                              </td>
                              <td className="py-3 px-4 text-right font-num text-xs text-slate-500 whitespace-nowrap">
                                {log.deltaKm > 0 ? `+${formatKm(log.deltaKm)}` : '—'}
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <p className="font-num font-semibold text-slate-900">
                                  {formatEUR(log.amount)}
                                </p>
                                {log.liters > 0 && (
                                  <p className="font-num text-xs text-slate-500">
                                    {log.liters.toFixed(1)} L
                                  </p>
                                )}
                              </td>
                              <td className="py-3 px-6 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditFuelLog(log)}
                                    aria-label="Bewerk tankbeurt"
                                    className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteFuelLog(log.id)}
                                    aria-label="Verwijder tankbeurt"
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

                {/* Linked Fixed Expenses Table */}
                <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200">
                    <h4 className="text-sm font-semibold text-slate-900">
                      Gekoppelde vaste autokosten ({activeLinkedExpenses.length})
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Automatisch overgenomen uit Vaste uitgaven (verzekering, rijbelasting,
                      onderhoud, herstelling)
                    </p>
                  </div>

                  {activeLinkedExpenses.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      Nog geen vaste autokosten gekoppeld. Boek verzekering, rijbelasting, onderhoud
                      of herstellingen hier of in het tabblad Vaste uitgaven.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-100 text-xs font-medium text-slate-500">
                            <th className="py-3 px-6">Datum</th>
                            <th className="py-3 px-4">Kost</th>
                            <th className="py-3 px-4 text-right">Bedrag</th>
                            <th className="py-3 px-6 text-right">Actie</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {activeLinkedExpenses.map((exp) => (
                            <tr key={exp.id} className="hover:bg-slate-50/70 transition-colors">
                              <td className="py-3 px-6 font-num text-xs text-slate-600 whitespace-nowrap">
                                {formatDateNL(exp.date)}
                              </td>
                              <td className="py-3 px-4">
                                <p className="font-medium text-slate-900">{exp.name}</p>
                                <p className="text-xs text-slate-500">
                                  {EXPENSE_CATEGORY_LABELS[exp.category]}
                                </p>
                              </td>
                              <td
                                className={`py-3 px-4 text-right font-num font-semibold whitespace-nowrap ${
                                  exp.amount < 0 ? 'text-emerald-700' : 'text-slate-900'
                                }`}
                              >
                                {formatEUR(exp.amount)}
                              </td>
                              <td className="py-3 px-6 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditCarExpense(exp)}
                                    aria-label={`Bewerk ${exp.name}`}
                                    className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteExpenseEntry(exp.id)}
                                    aria-label="Verwijder autokost"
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
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal: Add/Edit Vehicle */}
      <Modal
        open={vehModalOpen}
        title={editingVehicle ? 'Auto bewerken' : 'Auto toevoegen'}
        subtitle="Stel uw voertuig en begin-kilometerstand in voor automatische kilometerprijsberekening."
        onClose={() => setVehModalOpen(false)}
      >
        <form onSubmit={handleSaveVehicle} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Merk & model *
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.name}
                value={vehForm.name}
                onChange={(e) => setVehForm({ ...vehForm, name: e.target.value })}
                placeholder="Bijv. Volvo XC40"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nummerplaat</label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.licensePlate}
                value={vehForm.licensePlate}
                onChange={(e) => setVehForm({ ...vehForm, licensePlate: e.target.value })}
                placeholder="Bijv. 1-ABC-123"
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Brandstof</label>
              <select
                value={vehForm.fuelType}
                onChange={(e) =>
                  setVehForm({ ...vehForm, fuelType: e.target.value as FuelType })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {Object.entries(FUEL_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Start-kilometerstand *
              </label>
              <input
                type="number"
                required
                min="0"
                step="1"
                value={vehForm.initialOdometer}
                onChange={(e) =>
                  setVehForm({ ...vehForm, initialOdometer: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bouwjaar</label>
              <input
                type="number"
                min="1950"
                max="2100"
                value={vehForm.purchaseYear}
                onChange={(e) =>
                  setVehForm({ ...vehForm, purchaseYear: Number(e.target.value) || currentYear })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notities</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={vehForm.notes}
              onChange={(e) => setVehForm({ ...vehForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setVehModalOpen(false)}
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

      {/* Modal: Add or Edit Fuel Log */}
      <Modal
        open={fuelModalOpen}
        title={editingFuelLog ? 'Tankbeurt bewerken' : 'Tankbeurt invoeren'}
        subtitle={
          editingFuelLog
            ? 'Pas datum, kilometerstand, tankbedrag, liters of notitie van deze tankbeurt aan.'
            : 'Voer de tankkosten en huidige kilometerstand in.'
        }
        onClose={() => setFuelModalOpen(false)}
      >
        <form onSubmit={handleSaveFuelLog} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Auto *</label>
            <select
              required
              value={fuelForm.vehicleId}
              onChange={(e) => setFuelForm({ ...fuelForm, vehicleId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} {v.licensePlate ? `(${v.licensePlate})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Datum *</label>
              <input
                type="date"
                required
                value={fuelForm.date}
                onChange={(e) => setFuelForm({ ...fuelForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Kilometerstand (km) *
              </label>
              <NumericInput
                required
                min={0}
                step="1"
                value={fuelForm.odometer}
                onValueChange={(val) => setFuelForm({ ...fuelForm, odometer: val })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Tankbedrag (€) *
              </label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                value={fuelForm.amount || ''}
                onChange={(e) =>
                  setFuelForm({ ...fuelForm, amount: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Aantal liter / kWh (optioneel)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={fuelForm.liters || ''}
                onChange={(e) =>
                  setFuelForm({ ...fuelForm, liters: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notitie</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={fuelForm.notes}
              onChange={(e) => setFuelForm({ ...fuelForm, notes: e.target.value })}
              placeholder="Bijv. Volle tank Euro 95"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setFuelModalOpen(false)}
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
                : editingFuelLog
                  ? 'Wijzigingen opslaan'
                  : 'Tankbeurt opslaan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add or Edit Linked Fixed Car Expense (Syncs with Vaste Uitgaven) */}
      <Modal
        open={carExpenseModalOpen}
        title={editingCarExpense ? 'Autokost bewerken' : 'Autokost boeken (vaste uitgave)'}
        subtitle={
          editingCarExpense
            ? 'Pas auto, kostensoort, omschrijving, bedrag, datum of notitie aan.'
            : 'Deze boeking wordt opgeslagen bij Vaste uitgaven én direct meegerekend in de totale kostprijs per km en per jaar.'
        }
        onClose={() => setCarExpenseModalOpen(false)}
      >
        <form onSubmit={handleSaveCarExpense} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Auto *</label>
              <select
                required
                value={carExpenseForm.vehicleId}
                onChange={(e) => setCarExpenseForm({ ...carExpenseForm, vehicleId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Kostensoort</label>
              <select
                value={carExpenseForm.category}
                onChange={(e) =>
                  setCarExpenseForm({
                    ...carExpenseForm,
                    category: e.target.value as ExpenseCategory,
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {VEHICLE_EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {EXPENSE_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Omschrijving *</label>
            <input
              type="text"
              required
              maxLength={FIELD_LIMITS.name}
              value={carExpenseForm.name}
              onChange={(e) => setCarExpenseForm({ ...carExpenseForm, name: e.target.value })}
              placeholder="Bijv. Jaarlijkse rijbelasting of groot onderhoud"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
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
                value={carExpenseAmountStr}
                onChange={(e) => setCarExpenseAmountStr(e.target.value)}
                placeholder="Bijv. 450,00 of -85,00"
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Datum *</label>
              <input
                type="date"
                required
                value={carExpenseForm.date}
                onChange={(e) => setCarExpenseForm({ ...carExpenseForm, date: e.target.value })}
                className="w-full px-3 py-2 text-sm font-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notitie</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.notes}
              value={carExpenseForm.notes}
              onChange={(e) => setCarExpenseForm({ ...carExpenseForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCarExpenseModalOpen(false)}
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
                : editingCarExpense
                  ? 'Wijzigingen opslaan'
                  : 'Autokost opslaan'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

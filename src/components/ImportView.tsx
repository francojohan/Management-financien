import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { ActualBudgetImportPanel } from './ActualBudgetImportPanel';
import { useFinance } from '../context/FinanceContext';
import {
  countBackupRecords,
  exportBackupToExcel,
  exportBackupToJSON,
} from '../lib/backupExporter';
import { formatEUR, formatKm } from '../lib/formatters';
import {
  autoMapColumns,
  downloadImportTemplate,
  IMPORT_FIELD_SPECS,
  ImportTargetType,
  ParsedSpreadsheet,
  parseUploadedFile,
  validateExpenseRows,
  validateFuelRows,
  validateIncomeRows,
  validateSavingsRows,
  ValidationContext,
} from '../lib/importParser';
import {
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  INCOME_CATEGORY_LABELS,
  IncomeCategory,
  SAVINGS_RETURN_LABELS,
  SavingsReturnType,
} from '../types/finance';

const TARGET_TABS: { id: ImportTargetType; label: string; description: string }[] = [
  {
    id: 'income',
    label: 'Inkomsten',
    description: 'Loon, pensioen, onderhoudsgeld, huurinkomsten of diverse inkomsten',
  },
  {
    id: 'savings',
    label: 'Spaarrendementen',
    description: 'Kwartaalrendementen, jaarafrekeningen, stortingen en historische saldi',
  },
  {
    id: 'expenses',
    label: 'Vaste uitgaven',
    description: 'Gas, elektriciteit, verzekering, rijbelasting, onderhoud en herstellingen',
  },
  {
    id: 'fuel',
    label: 'Tankbeurten',
    description: 'Historische tankkosten met datum, kilometerstand en liters',
  },
];

export function ImportView() {
  const {
    user,
    persons,
    properties,
    incomeSources,
    incomeEntries,
    savingsProducts,
    savingsReturns,
    expenseDefinitions,
    expenseEntries,
    vehicles,
    fuelLogs,
    showToast,
    restoreBackupFromJSON,
    resetWorkspace,
    importIncomeEntries,
    importSavingsReturns,
    importExpenseEntries,
    importFuelLogs,
  } = useFinance();

  const jsonRestoreInputRef = useRef<HTMLInputElement | null>(null);
  const [restoringJson, setRestoringJson] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreDoneCount, setRestoreDoneCount] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const backupSnapshot = useMemo(
    () => ({
      persons,
      properties,
      incomeSources,
      incomeEntries,
      savingsProducts,
      savingsReturns,
      expenseDefinitions,
      expenseEntries,
      vehicles,
      fuelLogs,
    }),
    [
      persons,
      properties,
      incomeSources,
      incomeEntries,
      savingsProducts,
      savingsReturns,
      expenseDefinitions,
      expenseEntries,
      vehicles,
      fuelLogs,
    ],
  );
  const totalBackupRecords = useMemo(() => countBackupRecords(backupSnapshot), [backupSnapshot]);

  const handleBackupExcel = () => {
    const count = exportBackupToExcel(backupSnapshot);
    showToast(`Excel back-up gedownload (${count} gegevens)`);
  };

  const handleBackupJSON = () => {
    const count = exportBackupToJSON(backupSnapshot, user?.email);
    showToast(`JSON back-up gedownload (${count} gegevens)`);
  };

  const handleJsonRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreError(null);
    setRestoreDoneCount(null);
    setRestoringJson(true);
    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text);
      const count = await restoreBackupFromJSON(parsedJson, 'replace');
      setRestoreDoneCount(count);
    } catch (err) {
      setRestoreError(
        err instanceof Error
          ? err.message
          : 'Kon JSON back-upbestand niet lezen of herstellen.',
      );
    } finally {
      setRestoringJson(false);
      if (jsonRestoreInputRef.current) {
        jsonRestoreInputRef.current.value = '';
      }
    }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [target, setTarget] = useState<ImportTargetType>('income');
  const [rawFile, setRawFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedSpreadsheet | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importDoneCount, setImportDoneCount] = useState<number | null>(null);

  // Default fallbacks when the spreadsheet does not include a target column
  const [defaultPersonId, setDefaultPersonId] = useState<string>('');
  const [defaultIncomeCategory, setDefaultIncomeCategory] = useState<IncomeCategory>('diverse');
  const [defaultPropertyId, setDefaultPropertyId] = useState<string>('');
  const [defaultSavingsProductId, setDefaultSavingsProductId] = useState<string>(
    savingsProducts[0]?.id || '',
  );
  const [defaultVehicleId, setDefaultVehicleId] = useState<string>(vehicles[0]?.id || '');
  const [defaultExpenseCategory, setDefaultExpenseCategory] = useState<ExpenseCategory>('overig');
  const [defaultReturnType, setDefaultReturnType] =
    useState<SavingsReturnType>('kwartaalrendement');
  const [updateSavingsBalances, setUpdateSavingsBalances] = useState(true);

  const effectiveDefaultPropertyId = useMemo(() => {
    if (defaultPropertyId && properties.some((p) => p.id === defaultPropertyId)) {
      return defaultPropertyId;
    }
    return '';
  }, [defaultPropertyId, properties]);

  const effectiveDefaultSavingsId = useMemo(() => {
    if (defaultSavingsProductId && savingsProducts.some((p) => p.id === defaultSavingsProductId)) {
      return defaultSavingsProductId;
    }
    return savingsProducts[0]?.id || '';
  }, [defaultSavingsProductId, savingsProducts]);

  const effectiveDefaultVehicleId = useMemo(() => {
    if (defaultVehicleId && vehicles.some((v) => v.id === defaultVehicleId)) {
      return defaultVehicleId;
    }
    return target === 'fuel' ? vehicles[0]?.id || '' : '';
  }, [defaultVehicleId, vehicles, target]);

  const handleChangeTarget = (next: ImportTargetType) => {
    setTarget(next);
    setImportDoneCount(null);
    if (parsed) {
      setMapping(autoMapColumns(parsed.headers, next));
    }
  };

  const loadFile = async (file: File, sheetName?: string) => {
    setParseError(null);
    setImportDoneCount(null);
    try {
      const result = await parseUploadedFile(file, sheetName);
      if (result.headers.length === 0 || result.rows.length === 0) {
        setParseError('Het bestand bevat geen rijen of kolomkoppen.');
        setParsed(null);
        return;
      }
      setRawFile(file);
      setParsed(result);
      setMapping(autoMapColumns(result.headers, target));
    } catch (err) {
      setParseError(
        err instanceof Error
          ? `Kon bestand niet lezen: ${err.message}`
          : 'Kon Excel- of CSV-bestand niet lezen.',
      );
      setParsed(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void loadFile(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void loadFile(file);
    }
  };

  const validationCtx = useMemo<ValidationContext>(
    () => ({
      persons,
      properties,
      savingsProducts,
      vehicles,
      defaultPersonId,
      defaultIncomeCategory,
      defaultPropertyId: target === 'expenses' ? defaultPropertyId : effectiveDefaultPropertyId,
      defaultSavingsProductId: effectiveDefaultSavingsId,
      defaultVehicleId: target === 'expenses' ? defaultVehicleId : effectiveDefaultVehicleId,
      defaultExpenseCategory,
      defaultReturnType,
    }),
    [
      persons,
      properties,
      savingsProducts,
      vehicles,
      target,
      defaultPersonId,
      defaultIncomeCategory,
      defaultPropertyId,
      effectiveDefaultPropertyId,
      effectiveDefaultSavingsId,
      defaultVehicleId,
      effectiveDefaultVehicleId,
      defaultExpenseCategory,
      defaultReturnType,
    ],
  );

  const validatedIncome = useMemo(
    () =>
      parsed && target === 'income'
        ? validateIncomeRows(parsed.rows, mapping, validationCtx, parsed.rowNumbers)
        : [],
    [parsed, target, mapping, validationCtx],
  );
  const validatedSavings = useMemo(
    () =>
      parsed && target === 'savings'
        ? validateSavingsRows(parsed.rows, mapping, validationCtx, parsed.rowNumbers)
        : [],
    [parsed, target, mapping, validationCtx],
  );
  const validatedExpenses = useMemo(
    () =>
      parsed && target === 'expenses'
        ? validateExpenseRows(parsed.rows, mapping, validationCtx, parsed.rowNumbers)
        : [],
    [parsed, target, mapping, validationCtx],
  );
  const validatedFuel = useMemo(
    () =>
      parsed && target === 'fuel'
        ? validateFuelRows(parsed.rows, mapping, validationCtx, parsed.rowNumbers)
        : [],
    [parsed, target, mapping, validationCtx],
  );

  const activeValidated =
    target === 'income'
      ? validatedIncome
      : target === 'savings'
        ? validatedSavings
        : target === 'expenses'
          ? validatedExpenses
          : validatedFuel;

  const missingRequiredMapping = !mapping.date || !mapping.amount;
  const visibleRows = useMemo(
    () => activeValidated.filter((r) => r.status !== 'empty'),
    [activeValidated],
  );
  const validCount = activeValidated.filter((r) => r.status === 'valid').length;
  const invalidCount = activeValidated.filter((r) => r.status === 'invalid').length;
  const emptyCount = activeValidated.filter((r) => r.status === 'empty').length;

  const handleExecuteImport = async () => {
    if (validCount === 0) return;
    setImporting(true);
    try {
      if (target === 'income') {
        const items = validatedIncome.filter((r) => r.valid && r.data).map((r) => r.data!);
        await importIncomeEntries(items);
        setImportDoneCount(items.length);
      } else if (target === 'savings') {
        const items = validatedSavings.filter((r) => r.valid && r.data).map((r) => r.data!);
        await importSavingsReturns(items, updateSavingsBalances);
        setImportDoneCount(items.length);
      } else if (target === 'expenses') {
        const items = validatedExpenses.filter((r) => r.valid && r.data).map((r) => r.data!);
        await importExpenseEntries(items);
        setImportDoneCount(items.length);
      } else if (target === 'fuel') {
        const items = validatedFuel.filter((r) => r.valid && r.data).map((r) => r.data!);
        await importFuelLogs(items);
        setImportDoneCount(items.length);
      }
      setParsed(null);
      setRawFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } finally {
      setImporting(false);
    }
  };

  const activeTabInfo = TARGET_TABS.find((t) => t.id === target) || TARGET_TABS[0];
  const fieldSpecs = IMPORT_FIELD_SPECS[target];

  const missingPrereqMessage =
    target === 'savings' && savingsProducts.length === 0
      ? 'Voeg eerst minstens één spaarproduct toe onder Spaarproducten voordat u rendementen importeert.'
      : target === 'fuel' && vehicles.length === 0
        ? "Voeg eerst minstens één auto toe onder Auto's voordat u tankbeurten importeert."
        : null;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Importeren & Back-up</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Maak met één klik een volledige back-up naar Excel of JSON voor uw Google Drive of
            OneDrive, of importeer historische gegevens via Excel/CSV.
          </p>
        </div>
      </div>

      {/* One-Click Backup & JSON Restore Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Volledige back-up & herstellen met één klik
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              Exporteer in één keer al uw gegevens ({totalBackupRecords} records) naar Excel of
              JSON, of herstel een eerder gedownloade JSON back-up in dit account (bijv. om uw
              bestaande gegevens over te zetten naar uw eigen NAS).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleBackupExcel}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Back-up Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={handleBackupJSON}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileJson className="w-4 h-4" />
              Back-up JSON (.json)
            </button>
            <button
              type="button"
              disabled={restoringJson}
              onClick={() => jsonRestoreInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {restoringJson ? 'Bezig met herstellen...' : 'Herstel JSON back-up'}
            </button>
            <input
              ref={jsonRestoreInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleJsonRestoreFile}
              className="hidden"
            />
          </div>
        </div>

        {restoreError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {restoreError}
          </div>
        )}
        {restoreDoneCount !== null && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              <strong>{restoreDoneCount}</strong> gegevens zijn hersteld in dit account.
            </span>
          </div>
        )}

        {/* Reset / Delete All Data */}
        <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-xs text-slate-600">
            <span className="font-semibold text-slate-800">Opnieuw beginnen?</span> Wis alle
            financiële gegevens (inkomsten, uitgaven, spaarproducten, vastgoed en voertuigen) in
            dit account. Uw login en AI-instellingen blijven bewaard.
          </div>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => {
                setResetError(null);
                setConfirmReset(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 shrink-0 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              Alle gegevens wissen
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmReset(false)}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Annuleren
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={async () => {
                  setResetError(null);
                  setResetting(true);
                  try {
                    await resetWorkspace();
                    setConfirmReset(false);
                    setRestoreDoneCount(null);
                  } catch (err) {
                    setResetError(
                      err instanceof Error ? err.message : 'Kon gegevens niet wissen.',
                    );
                  } finally {
                    setResetting(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                {resetting ? 'Bezig met wissen...' : 'Ja, wis alles definitief'}
              </button>
            </div>
          )}
        </div>
        {resetError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {resetError}
          </div>
        )}
      </section>

      {/* Actual Budget ZIP Export Importer */}
      <ActualBudgetImportPanel />

      {/* Step 1: Select Data Type & Upload File */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            1. Kies het type gegevens om te importeren
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
            {TARGET_TABS.map((tab) => {
              const active = target === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleChangeTarget(tab.id)}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-900 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-sm font-semibold">{tab.label}</p>
                  <p className={`text-xs mt-1 leading-relaxed ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    {tab.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {missingPrereqMessage && (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>{missingPrereqMessage}</span>
          </div>
        )}

        {importDoneCount !== null && (
          <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>
              <strong>{importDoneCount}</strong> historische rijen zijn succesvol opgeslagen. U kunt
              direct een volgend bestand importeren of de gegevens in de overzichten bekijken.
            </span>
          </div>
        )}

        {/* Templates + Dropzone */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2 border-t border-slate-100">
          <div className="lg:col-span-7">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">
              2. Upload uw Excel- of CSV-bestand ({activeTabInfo.label})
            </h3>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-slate-500 rounded-xl p-8 text-center bg-slate-50/70 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <Upload className="w-7 h-7 text-slate-500 mx-auto mb-3" />
              <p className="text-sm font-semibold text-slate-900">
                {parsed
                  ? `${parsed.fileName} (${parsed.rows.length} rijen geladen)`
                  : 'Sleep een Excel- of CSV-bestand hierheen of klik om te kiezen'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Ondersteunt .xlsx, .xls en .csv (komma of puntkomma gescheiden, datums DD/MM/JJJJ of
                JJJJ-MM-DD)
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {parseError && (
              <p className="mt-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {parseError}
              </p>
            )}
          </div>

          <div className="lg:col-span-5 flex flex-col justify-between bg-slate-50 border border-slate-200 rounded-xl p-5">
            <div>
              <div className="flex items-center gap-2 text-slate-900">
                <FileSpreadsheet className="w-4 h-4" />
                <h4 className="text-sm font-semibold">Voorbeeldsjabloon downloaden</h4>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Heeft u al een eigen Excel- of CSV-bestand? Upload het gerust direct — u kunt
                hieronder elke kolom koppelen. Of download een kant-en-klaar sjabloon voor{' '}
                <strong>{activeTabInfo.label.toLowerCase()}</strong>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 mt-4">
              <button
                type="button"
                onClick={() => downloadImportTemplate(target, 'xlsx')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Excel sjabloon (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => downloadImportTemplate(target, 'csv')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                CSV sjabloon (.csv)
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Step 2 & 3: Column Mapping + Defaults + Preview */}
      {parsed && (
        <>
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  3. Kolommen koppelen & standaardwaarden
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Controleer de automatisch herkende kolommen uit <strong>{parsed.fileName}</strong>
                </p>
              </div>
              {parsed.sheetNames.length > 1 && rawFile && (
                <div className="flex items-center gap-2">
                  <label htmlFor="sheet-select" className="text-xs text-slate-500">
                    Werkblad:
                  </label>
                  <select
                    id="sheet-select"
                    value={parsed.activeSheet}
                    onChange={(e) => void loadFile(rawFile, e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white"
                  >
                    {parsed.sheetNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Column mapping grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {fieldSpecs.map((spec) => (
                <div key={spec.key}>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {spec.label}
                    {spec.required ? ' *' : ''}
                  </label>
                  <select
                    value={mapping[spec.key] || ''}
                    onChange={(e) =>
                      setMapping((prev) => ({ ...prev, [spec.key]: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                  >
                    <option value="">— Niet gekoppeld —</option>
                    {parsed.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {/* Fallback default selectors */}
            <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {target === 'income' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Standaard persoon (indien kolom leeg)
                    </label>
                    <select
                      value={defaultPersonId}
                      onChange={(e) => setDefaultPersonId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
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
                      Standaard aard van inkomst (indien niet herkend)
                    </label>
                    <select
                      value={defaultIncomeCategory}
                      onChange={(e) =>
                        setDefaultIncomeCategory(e.target.value as IncomeCategory)
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                    >
                      {Object.entries(INCOME_CATEGORY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {(target === 'income' || target === 'expenses') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Standaard vastgoed (indien kolom leeg)
                  </label>
                  <select
                    value={effectiveDefaultPropertyId}
                    onChange={(e) => setDefaultPropertyId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                  >
                    <option value="">
                      {target === 'income'
                        ? 'Geen vastgoedkoppeling'
                        : 'Geen standaard vastgoed'}
                    </option>
                    {properties.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {target === 'savings' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Standaard spaarproduct (indien kolom leeg)
                    </label>
                    <select
                      value={effectiveDefaultSavingsId}
                      onChange={(e) => setDefaultSavingsProductId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                    >
                      {savingsProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Standaard boekingstype (indien kolom leeg)
                    </label>
                    <select
                      value={defaultReturnType}
                      onChange={(e) =>
                        setDefaultReturnType(e.target.value as SavingsReturnType)
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                    >
                      {Object.entries(SAVINGS_RETURN_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-end pb-1.5">
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={updateSavingsBalances}
                        onChange={(e) => setUpdateSavingsBalances(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Huidig saldo bijwerken met laatst geïmporteerde stand
                    </label>
                  </div>
                </>
              )}

              {target === 'expenses' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Standaard categorie (indien niet herkend)
                    </label>
                    <select
                      value={defaultExpenseCategory}
                      onChange={(e) =>
                        setDefaultExpenseCategory(e.target.value as ExpenseCategory)
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                    >
                      {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Standaard auto (indien autokosten)
                    </label>
                    <select
                      value={defaultVehicleId}
                      onChange={(e) => setDefaultVehicleId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                    >
                      <option value="">Geen standaard auto</option>
                      {vehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} {v.licensePlate ? `(${v.licensePlate})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {target === 'fuel' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Standaard auto (indien kolom leeg)
                  </label>
                  <select
                    value={effectiveDefaultVehicleId}
                    onChange={(e) => setDefaultVehicleId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                  >
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} {v.licensePlate ? `(${v.licensePlate})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </section>

          {/* Preview & Confirm */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  4. Voorbeeld & controle vóór importeren
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {missingRequiredMapping ? (
                    <span className="text-amber-700 font-medium">
                      Koppel hierboven eerst de kolommen Datum en Bedrag om de gegevens te controleren.
                    </span>
                  ) : (
                    <>
                      <span className="font-semibold text-emerald-700">{validCount} geldig</span>
                      {invalidCount > 0 && (
                        <>
                          {' '}
                          ·{' '}
                          <span className="font-semibold text-red-700">
                            {invalidCount} ongeldig
                          </span>
                        </>
                      )}
                      {emptyCount > 0 && (
                        <>
                          {' '}
                          ·{' '}
                          <span className="text-slate-500">
                            {emptyCount} lege {emptyCount === 1 ? 'cel/rij' : 'cellen/rijen'} genegeerd
                          </span>
                        </>
                      )}
                      {invalidCount === 0 && validCount > 0 && ' · Klaar voor import'}
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={importing || validCount === 0}
                onClick={handleExecuteImport}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                {importing
                  ? 'Bezig met importeren...'
                  : `Importeer ${validCount} geldige ${validCount === 1 ? 'rij' : 'rijen'}`}
              </button>
            </div>

            {missingRequiredMapping ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                Selecteer bij stap 3 een kolom voor <strong>Datum</strong> en <strong>Bedrag</strong>.
                Rijen met lege cellen worden daarna automatisch genegeerd.
              </div>
            ) : visibleRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                Geen ingevulde rijen gevonden voor de gekozen kolommen (alle rijen bevatten lege cellen).
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-white z-10">
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-3 px-6 w-16">Rij</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Geïnterpreteerde gegevens</th>
                      <th className="py-3 px-6 text-right">Waarde</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {visibleRows.slice(0, 100).map((row) => {
                      let rightDisplay = '—';
                      if (row.valid && row.data) {
                        if (target === 'fuel') {
                          const d = row.data as { amount: number; odometer: number };
                          rightDisplay =
                            d.odometer > 0
                              ? `${formatEUR(d.amount)} · ${formatKm(d.odometer)}`
                              : formatEUR(d.amount);
                        } else if (target === 'savings') {
                          const d = row.data as { amount: number; balanceAfter: number };
                          rightDisplay = `${d.amount >= 0 ? '+' : ''}${formatEUR(d.amount)} (saldo ${formatEUR(d.balanceAfter)})`;
                        } else {
                          const d = row.data as { amount: number };
                          rightDisplay = formatEUR(d.amount);
                        }
                      }

                      return (
                        <tr
                          key={row.rowNumber}
                          className={row.valid ? 'hover:bg-slate-50/70' : 'bg-red-50/50'}
                        >
                          <td className="py-2.5 px-6 font-num text-slate-500">{row.rowNumber}</td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            {row.valid ? (
                              <span className="text-emerald-700 font-medium">Geldig</span>
                            ) : (
                              <span className="text-red-700 font-medium">{row.error}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-slate-800">{row.summary}</td>
                          <td className="py-2.5 px-6 text-right font-num font-medium text-slate-900 whitespace-nowrap">
                            {rightDisplay}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {visibleRows.length > 100 && (
                  <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 text-xs text-slate-500">
                    Eerste 100 van {visibleRows.length} ingevulde rijen getoond. Alle {validCount} geldige
                    rijen worden bij klikken geïmporteerd.
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

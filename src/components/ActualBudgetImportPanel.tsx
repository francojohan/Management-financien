import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Car,
  CheckCircle2,
  FileWarning,
  RefreshCw,
  Repeat,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { NumericInput } from './NumericInput';
import { formatEUR } from '../lib/formatters';
import type {
  ActualBudgetParseResult,
  ActualParsedTransaction,
  ActualTargetKind,
} from '../types/actualBudget';
import {
  EXPENSE_CATEGORY_LABELS,
  ExpenseCategory,
  INCOME_CATEGORY_LABELS,
  IncomeCategory,
  SAVINGS_TYPE_LABELS,
} from '../types/finance';

type FilterMode = 'all' | 'issues' | 'income' | 'expense' | 'fuel' | 'transfer';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function ActualBudgetImportPanel() {
  const {
    authMode,
    parseActualBudgetZip,
    importIncomeEntries,
    importExpenseEntries,
    importFuelLogs,
    addSavingsProduct,
    addIncomeSource,
    addExpenseDefinition,
    addVehicle,
    savingsProducts,
    incomeSources,
    expenseDefinitions,
    vehicles,
    showToast,
  } = useFinance();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<ActualBudgetParseResult | null>(null);
  const [granularity, setGranularity] = useState<'aggregated' | 'raw'>('aggregated');
  const [rows, setRows] = useState<ActualParsedTransaction[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<Set<string>>(new Set());
  const [selectedRecurringIds, setSelectedRecurringIds] = useState<Set<string>>(new Set());
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('');
  const [importingAccounts, setImportingAccounts] = useState(false);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [aiInterpreting, setAiInterpreting] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiDisclaimer, setAiDisclaimer] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<string | null>(null);

  const runAiInterpretation = async (
    parsed: ActualBudgetParseResult,
    activeGranularity: 'aggregated' | 'raw',
  ) => {
    if (authMode !== 'standalone') return;
    setAiInterpreting(true);
    setAiNote(null);

    try {
      const catMap = new Map<
        string,
        {
          key: string;
          originalCategory: string;
          categoryGroupName: string;
          direction: 'income' | 'expense';
          samplePayees: string[];
          count: number;
          totalEur: number;
        }
      >();

      for (const tx of parsed.transactions) {
        if (tx.status === 'transfer' || tx.status === 'error') continue;
        const direction: 'income' | 'expense' = tx.rawCents >= 0 ? 'income' : 'expense';
        const orig = tx.originalCategory || '';
        const grp = tx.categoryGroupName || '';
        const key = `${direction}__${orig}__${grp}`;
        const existing = catMap.get(key);
        if (!existing) {
          catMap.set(key, {
            key,
            originalCategory: orig,
            categoryGroupName: grp,
            direction,
            samplePayees: tx.payeeName ? [tx.payeeName] : [],
            count: 1,
            totalEur: Math.round(tx.amount * 100) / 100,
          });
        } else {
          existing.count += 1;
          existing.totalEur = Math.round((existing.totalEur + tx.amount) * 100) / 100;
          if (
            tx.payeeName &&
            existing.samplePayees.length < 4 &&
            !existing.samplePayees.includes(tx.payeeName)
          ) {
            existing.samplePayees.push(tx.payeeName);
          }
        }
      }

      const res = await fetch('/api/import/actual-budget/ai-interpret', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          budgetName: parsed.budgetName,
          accounts: parsed.accounts,
          categoryGroups: Array.from(catMap.values()).slice(0, 80),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        summary?: string;
        disclaimer?: string;
        accountMappings?: Array<{
          id: string;
          include: boolean;
          productType: ActualBudgetParseResult['accounts'][number]['suggestedType'];
        }>;
        categoryMappings?: Array<{
          key: string;
          targetKind: ActualTargetKind;
          mappedCategory: string;
        }>;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'AI-interpretatie niet beschikbaar.');
      }

      const acctMap = new Map((data.accountMappings || []).map((a) => [a.id, a]));
      const catMapResult = new Map((data.categoryMappings || []).map((c) => [c.key, c]));

      const applyMappings = (list: ActualParsedTransaction[]) =>
        list.map((tx) => {
          if (tx.status === 'transfer' || tx.status === 'error') return tx;
          const direction = tx.rawCents >= 0 ? 'income' : 'expense';
          const key = `${direction}__${tx.originalCategory || ''}__${tx.categoryGroupName || ''}`;
          const mapped = catMapResult.get(key);
          if (!mapped) return tx;
          return {
            ...tx,
            targetKind: mapped.targetKind,
            mappedCategory: mapped.mappedCategory || tx.mappedCategory,
            status: 'ready' as const,
            issueMessage: null,
          };
        });

      const updatedAccounts = parsed.accounts.map((acc) => {
        const m = acctMap.get(acc.id);
        return m ? { ...acc, suggestedType: m.productType || acc.suggestedType } : acc;
      });
      const updatedAgg = applyMappings(parsed.aggregatedTransactions);
      const updatedRaw = applyMappings(parsed.transactions);

      const nextParsed: ActualBudgetParseResult = {
        ...parsed,
        accounts: updatedAccounts,
        aggregatedTransactions: updatedAgg,
        transactions: updatedRaw,
      };
      setResult(nextParsed);
      const activeRows = activeGranularity === 'aggregated' ? updatedAgg : updatedRaw;
      setRows(activeRows);
      setSelectedAccountIds(
        new Set(
          updatedAccounts
            .filter((a) => {
              const m = acctMap.get(a.id);
              return m ? m.include : a.recommendedInclude;
            })
            .map((a) => a.id),
        ),
      );
      setAiSummary(data.summary || null);
      setAiDisclaimer(data.disclaimer || null);
      const hasIssues = activeRows.some((r) => r.status === 'needs_review' || r.status === 'error');
      setFilter(hasIssues ? 'issues' : 'all');
    } catch (err) {
      setAiNote(
        err instanceof Error
          ? `AI-koppeling overgeslagen: ${err.message}`
          : 'AI-koppeling overgeslagen.',
      );
    } finally {
      setAiInterpreting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setImportError(null);
    setImportSummary(null);
    setParsing(true);

    try {
      const parsed = await parseActualBudgetZip(file);
      setResult(parsed);
      setGranularity('aggregated');
      setRows(parsed.aggregatedTransactions);
      setAiSummary(null);
      setAiNote(null);
      setSelectedAccountIds(
        new Set(parsed.accounts.filter((a) => a.recommendedInclude).map((a) => a.id)),
      );
      setSelectedRecurringIds(new Set(parsed.recurringCandidates.map((r) => r.id)));
      if (!selectedVehicleId && vehicles.length > 0) {
        setSelectedVehicleId(vehicles[0].id);
      }
      const hasIssues = parsed.aggregatedTransactions.some(
        (r) => r.status === 'needs_review' || r.status === 'error',
      );
      setFilter(hasIssues ? 'issues' : 'all');
    } catch (err) {
      setResult(null);
      setRows([]);
      setParseError(
        err instanceof Error
          ? err.message
          : 'Kon het Actual Budget ZIP-bestand niet inlezen.',
      );
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const updateRow = (id: string, patch: Partial<ActualParsedTransaction>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, ...patch };
        if (next.targetKind === 'skip') {
          return {
            ...next,
            status: row.status === 'transfer' ? 'transfer' : 'ready',
            issueMessage: null,
          };
        }
        if (!DATE_RE.test(next.date)) {
          return {
            ...next,
            status: 'error',
            issueMessage: 'Datum moet het formaat JJJJ-MM-DD hebben.',
          };
        }
        if (!Number.isFinite(next.amount) || next.amount <= 0) {
          return {
            ...next,
            status: 'error',
            issueMessage: 'Bedrag moet groter zijn dan €0,00.',
          };
        }
        return { ...next, status: 'ready', issueMessage: null };
      }),
    );
  };

  const counts = useMemo(() => {
    let incomeReady = 0;
    let expenseReady = 0;
    let fuelReady = 0;
    let issues = 0;
    let transfers = 0;
    let skipped = 0;

    for (const r of rows) {
      if (r.status === 'error' || r.status === 'needs_review') issues += 1;
      if (r.status === 'transfer' && r.targetKind === 'skip') transfers += 1;
      if (r.targetKind === 'skip') {
        skipped += 1;
      } else if (DATE_RE.test(r.date) && r.amount > 0) {
        if (r.targetKind === 'income') incomeReady += 1;
        else if (r.targetKind === 'expense') expenseReady += 1;
        else if (r.targetKind === 'fuel') fuelReady += 1;
      }
    }
    return { incomeReady, expenseReady, fuelReady, issues, transfers, skipped };
  }, [rows]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (filter === 'issues') return r.status === 'needs_review' || r.status === 'error';
      if (filter === 'income') return r.targetKind === 'income';
      if (filter === 'expense') return r.targetKind === 'expense';
      if (filter === 'fuel') return r.targetKind === 'fuel';
      if (filter === 'transfer') return r.status === 'transfer';
      return true;
    });
  }, [rows, filter]);

  const switchGranularity = (mode: 'aggregated' | 'raw') => {
    if (!result) return;
    setGranularity(mode);
    const nextRows = mode === 'aggregated' ? result.aggregatedTransactions : result.transactions;
    setRows(nextRows);
    const hasIssues = nextRows.some((r) => r.status === 'needs_review' || r.status === 'error');
    setFilter(hasIssues ? 'issues' : 'all');
  };

  const importSelectedAccounts = async (): Promise<number> => {
    if (!result) return 0;
    const existingNames = new Set(savingsProducts.map((p) => p.name.trim().toLowerCase()));
    const toAdd = result.accounts.filter(
      (a) => selectedAccountIds.has(a.id) && !existingNames.has(a.name.trim().toLowerCase()),
    );
    for (const acc of toAdd) {
      await addSavingsProduct({
        name: acc.name,
        institution: acc.name,
        productType: acc.suggestedType,
        initialBalance: acc.balanceEur,
        currentBalance: acc.balanceEur,
        expectedReturnRate:
          acc.suggestedType === 'belegging'
            ? 6.5
            : acc.suggestedType === 'pensioensparen'
              ? 5.0
              : 2.0,
        isMarketTracked: false,
        tickerSymbol: '',
        sharesCount: 0,
        lastQuotePrice: 0,
        lastQuoteCurrency: 'EUR',
        lastQuoteDate: '',
        active: !acc.closed,
        notes: `Geïmporteerd uit Actual Budget (${result.budgetName})`,
      });
    }
    return toAdd.length;
  };

  const handleImportAccountsOnly = async () => {
    setImportingAccounts(true);
    setImportError(null);
    try {
      const added = await importSelectedAccounts();
      showToast(
        added > 0
          ? `${added} rekening(en) toegevoegd aan Spaarproducten.`
          : 'Alle geselecteerde rekeningen bestaan al.',
      );
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Kon rekeningen niet toevoegen aan Spaarproducten.',
      );
    } finally {
      setImportingAccounts(false);
    }
  };

  const approveAllNeedsReview = () => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.status === 'needs_review' && DATE_RE.test(r.date) && r.amount > 0) {
          return { ...r, status: 'ready', issueMessage: null };
        }
        return r;
      }),
    );
  };

  const handleImportAll = async () => {
    if (!result) return;
    setImportError(null);
    setImportSummary(null);

    const incomesToImport = rows
      .filter((r) => r.targetKind === 'income' && DATE_RE.test(r.date) && r.amount > 0)
      .map((r) => ({
        propertyId: '',
        personId: '',
        category: (r.mappedCategory in INCOME_CATEGORY_LABELS
          ? r.mappedCategory
          : 'diverse') as IncomeCategory,
        sourceId: '',
        sourceName: r.payeeName.slice(0, 120) || 'Actual Budget',
        amount: r.amount,
        date: r.date,
        notes: [r.accountName, r.originalCategory, r.notes].filter(Boolean).join(' • ').slice(0, 300),
      }));

    const expensesToImport = rows
      .filter((r) => r.targetKind === 'expense' && DATE_RE.test(r.date) && r.amount > 0)
      .map((r) => ({
        definitionId: '',
        propertyId: '',
        vehicleId: '',
        category: (r.mappedCategory in EXPENSE_CATEGORY_LABELS
          ? r.mappedCategory
          : 'overig') as ExpenseCategory,
        name: r.payeeName.slice(0, 120) || 'Actual Budget',
        amount: r.amount,
        date: r.date,
        notes: [r.accountName, r.originalCategory, r.notes].filter(Boolean).join(' • ').slice(0, 300),
      }));

    const fuelRows = rows.filter((r) => r.targetKind === 'fuel' && DATE_RE.test(r.date) && r.amount > 0);

    setImporting(true);
    try {
      const addedAccounts = await importSelectedAccounts();

      // Create selected recurring IncomeSources & ExpenseDefinitions
      let addedSources = 0;
      let addedDefs = 0;
      const existingSourceNames = new Set(incomeSources.map((s) => s.name.trim().toLowerCase()));
      const existingDefNames = new Set(expenseDefinitions.map((d) => d.name.trim().toLowerCase()));

      for (const rec of result.recurringCandidates) {
        if (!selectedRecurringIds.has(rec.id)) continue;
        const lower = rec.name.trim().toLowerCase();
        if (rec.kind === 'income_source' && !existingSourceNames.has(lower)) {
          await addIncomeSource({
            propertyId: '',
            personId: '',
            name: rec.name,
            category: (rec.category in INCOME_CATEGORY_LABELS
              ? rec.category
              : 'diverse') as IncomeCategory,
            defaultAmount: rec.amount,
            frequency: rec.frequency,
            active: true,
            notes: 'Herhaaldelijk patroon uit Actual Budget',
          });
          existingSourceNames.add(lower);
          addedSources += 1;
        } else if (rec.kind === 'expense_definition' && !existingDefNames.has(lower)) {
          await addExpenseDefinition({
            propertyId: '',
            vehicleId: '',
            name: rec.name,
            category: (rec.category in EXPENSE_CATEGORY_LABELS
              ? rec.category
              : 'overig') as ExpenseCategory,
            defaultAmount: rec.amount,
            frequency: rec.frequency,
            active: true,
            notes: 'Herhaaldelijk patroon uit Actual Budget',
          });
          existingDefNames.add(lower);
          addedDefs += 1;
        }
      }

      if (incomesToImport.length > 0) {
        await importIncomeEntries(incomesToImport);
      }
      if (expensesToImport.length > 0) {
        await importExpenseEntries(expensesToImport);
      }

      let importedFuel = 0;
      if (fuelRows.length > 0) {
        let targetVehicle = vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0];
        if (!targetVehicle) {
          await addVehicle({
            name: 'Hoofdwagen',
            licensePlate: '',
            fuelType: 'benzine',
            currentOdometer: 0,
            notes: 'Automatisch aangemaakt bij Actual Budget-import',
          });
        }
        const vehicleIdToUse = targetVehicle?.id || '';
        const vehicleNameToUse = targetVehicle?.name || 'Hoofdwagen';
        if (vehicleIdToUse) {
          await importFuelLogs(
            fuelRows.map((r) => ({
              vehicleId: vehicleIdToUse,
              vehicleName: vehicleNameToUse,
              date: r.date,
              odometer: 0,
              liters: 0,
              totalCost: r.amount,
              notes: [r.payeeName, r.notes].filter(Boolean).join(' • ').slice(0, 300),
            })),
          );
          importedFuel = fuelRows.length;
        }
      }

      const parts = [
        addedAccounts > 0 ? `${addedAccounts} spaarproduct(en)` : null,
        addedSources > 0 ? `${addedSources} inkomstenbron(nen)` : null,
        addedDefs > 0 ? `${addedDefs} vaste uitgave(n)` : null,
        incomesToImport.length > 0 ? `${incomesToImport.length} inkomsten` : null,
        expensesToImport.length > 0 ? `${expensesToImport.length} uitgaven` : null,
        importedFuel > 0 ? `${importedFuel} tankbeurten` : null,
      ].filter(Boolean);

      const msg =
        parts.length > 0
          ? `Geïmporteerd uit Actual Budget: ${parts.join(', ')}.`
          : 'Geen nieuwe items om te importeren.';
      setImportSummary(msg);
      showToast(msg);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Er trad een fout op tijdens het opslaan van de Actual Budget-gegevens.',
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Archive className="w-5 h-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Actual Budget ZIP-export importeren
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Herkent automatisch rekeningen (zoals Santander, Pensioensparen, DEGIRO), loon (bv.
            Materialise NV), vaste uitgaven (huur, energie) en brandstof/tankbeurten.
          </p>
        </div>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
          >
            {parsing ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            {parsing ? 'ZIP verwerken...' : 'Kies Actual Budget .zip'}
          </button>
        </div>
      </div>

      {parseError && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Fout bij inlezen van Actual Budget-export</p>
            <p className="mt-0.5">{parseError}</p>
          </div>
        </div>
      )}

      {importError && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Importeren mislukt</p>
            <p className="mt-0.5">{importError}</p>
          </div>
        </div>
      )}

      {importSummary && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="font-medium">{importSummary}</span>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {/* Manual AI Import Assistant */}
          {authMode === 'standalone' && (
            <div className="p-3.5 rounded-lg bg-indigo-50 border border-indigo-200 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-950">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  <span>AI Import-Assistent (optioneel)</span>
                </div>
                <button
                  type="button"
                  disabled={aiInterpreting}
                  onClick={() => void runAiInterpretation(result, granularity)}
                  className="px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-white border border-indigo-200 rounded-md hover:bg-indigo-100 disabled:opacity-50"
                >
                  {aiInterpreting
                    ? 'AI interpreteert...'
                    : aiSummary
                      ? 'Opnieuw interpreteren met AI'
                      : 'Laat AI interpreteren'}
                </button>
              </div>
              {aiInterpreting && (
                <p className="text-xs text-indigo-800 animate-pulse">
                  AI analyseert rekeningen, categoriegroepen en transacties uit Actual Budget...
                </p>
              )}
              {aiSummary && <p className="text-xs text-indigo-950 leading-relaxed">{aiSummary}</p>}
              {aiNote && <p className="text-[11px] text-amber-800">{aiNote}</p>}
              {aiDisclaimer && <p className="text-[11px] text-indigo-700/80">{aiDisclaimer}</p>}
            </div>
          )}

          {/* Summary Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] text-slate-500">Budget</div>
              <div className="text-sm font-semibold text-slate-900 truncate">{result.budgetName}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {result.accounts.length} rekeningen
              </div>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
              <div className="text-[11px] text-emerald-700">Inkomsten</div>
              <div className="text-lg font-bold text-emerald-900">{counts.incomeReady}</div>
            </div>
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
              <div className="text-[11px] text-blue-700">Vaste uitgaven</div>
              <div className="text-lg font-bold text-blue-900">{counts.expenseReady}</div>
            </div>
            <div className="p-3 rounded-lg bg-purple-50 border border-purple-200">
              <div className="text-[11px] text-purple-700">Tankbeurten</div>
              <div className="text-lg font-bold text-purple-900">{counts.fuelReady}</div>
            </div>
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-[11px] text-amber-700">Controle nodig</div>
              <div className="text-lg font-bold text-amber-900">{counts.issues}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] text-slate-500">Overgeslagen</div>
              <div className="text-lg font-bold text-slate-700">{counts.skipped}</div>
            </div>
          </div>

          {/* Accounts -> Spaarproducten */}
          {result.accounts.length > 0 && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800">
                  1. Rekeningen → Spaarproducten & Beleggingen
                </div>
                <button
                  type="button"
                  disabled={importingAccounts || selectedAccountIds.size === 0}
                  onClick={handleImportAccountsOnly}
                  className="px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50 disabled:opacity-50"
                >
                  {importingAccounts
                    ? 'Opslaan...'
                    : `Alleen ${selectedAccountIds.size} rekening(en) opslaan`}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {result.accounts.map((acc) => {
                  const checked = selectedAccountIds.has(acc.id);
                  return (
                    <label
                      key={acc.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                        checked
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-950'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedAccountIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(acc.id);
                            else next.delete(acc.id);
                            return next;
                          });
                        }}
                        className="rounded border-slate-300"
                      />
                      <span className="font-medium">{acc.name}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                        {SAVINGS_TYPE_LABELS[acc.suggestedType]}
                      </span>
                      <span className="text-slate-500">({formatEUR(acc.balanceEur)})</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Detected Recurring Sources & Fixed Expenses */}
          {result.recurringCandidates.length > 0 && (
            <div className="p-3.5 rounded-lg bg-emerald-50/50 border border-emerald-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-950">
                  <Repeat className="w-4 h-4 text-emerald-600" />
                  <span>
                    2. Vaste inkomstenbronnen & vaste uitgaven (uit schema&apos;s &amp; patronen)
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedRecurringIds(new Set(result.recurringCandidates.map((r) => r.id)))
                    }
                    className="px-2 py-1 text-[11px] font-medium text-emerald-800 bg-white border border-emerald-200 rounded hover:bg-emerald-100"
                  >
                    Alles selecteren
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedRecurringIds(new Set())}
                    className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100"
                  >
                    Niets selecteren
                  </button>
                </div>
              </div>

              {(
                [
                  {
                    kind: 'income_source' as const,
                    title: 'Inkomstenbronnen',
                  },
                  {
                    kind: 'expense_definition' as const,
                    title: 'Vaste uitgaven',
                  },
                ] as const
              ).map((group) => {
                const items = result.recurringCandidates.filter((r) => r.kind === group.kind);
                if (items.length === 0) return null;
                return (
                  <div key={group.kind} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-700">
                      {group.title} ({items.length})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {items.map((rec) => {
                        const checked = selectedRecurringIds.has(rec.id);
                        return (
                          <label
                            key={rec.id}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                              checked
                                ? 'bg-white border-emerald-400 text-slate-900'
                                : 'bg-white/60 border-slate-200 text-slate-500'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedRecurringIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(rec.id);
                                  else next.delete(rec.id);
                                  return next;
                                });
                              }}
                              className="rounded border-slate-300"
                            />
                            <span className="font-medium">{rec.name}</span>
                            {rec.fromSchedule && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-700">
                                Uit Actual-schema
                              </span>
                            )}
                            <span className="text-slate-600">
                              {formatEUR(rec.amount)} /{' '}
                              {rec.frequency === 'jaarlijks'
                                ? 'jr'
                                : rec.frequency === 'driemaandelijks'
                                  ? 'kw'
                                  : 'mnd'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Vehicle Selector for Fuel Logs */}
          {counts.fuelReady > 0 && (
            <div className="p-3 rounded-lg bg-purple-50 border border-purple-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-purple-950 font-medium">
                <Car className="w-4 h-4 text-purple-600" />
                <span>{counts.fuelReady} tankbeurten koppelen aan voertuig:</span>
              </div>
              {vehicles.length > 0 ? (
                <select
                  value={selectedVehicleId || vehicles[0].id}
                  onChange={(e) => setSelectedVehicleId(e.target.value)}
                  className="px-2.5 py-1 rounded-md border border-purple-300 bg-white text-xs"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-purple-800">
                  Er wordt automatisch een voertuig ("Hoofdwagen") aangemaakt bij import.
                </span>
              )}
            </div>
          )}

          {/* Granularity Switch */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="text-xs text-slate-800">
              <span className="font-semibold">3. Transacties:</span>{' '}
              {granularity === 'aggregated'
                ? `Slimme samenvatting (${result.stats.aggregatedRows} groepen uit ${result.stats.totalRows} transacties)`
                : `Alle losse transacties (${result.stats.totalRows} rijen)`}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => switchGranularity('aggregated')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border ${
                  granularity === 'aggregated'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                Slimme samenvatting ({result.stats.aggregatedRows})
              </button>
              <button
                type="button"
                onClick={() => switchGranularity('raw')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border ${
                  granularity === 'raw'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                Losse transacties ({result.stats.totalRows})
              </button>
            </div>
          </div>

          {/* Filter & Import Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: `Alles (${rows.length})` },
                  { id: 'issues', label: `Te controleren (${counts.issues})` },
                  { id: 'income', label: `Inkomsten (${counts.incomeReady})` },
                  { id: 'expense', label: `Vaste uitgaven (${counts.expenseReady})` },
                  { id: 'fuel', label: `Tankbeurten (${counts.fuelReady})` },
                  { id: 'transfer', label: `Overboekingen (${counts.transfers})` },
                ] as { id: FilterMode; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border ${
                    filter === tab.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {counts.issues > 0 && (
                <button
                  type="button"
                  onClick={approveAllNeedsReview}
                  className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-100 rounded-lg hover:bg-amber-200"
                >
                  Keur voorgestelde categorieën goed
                </button>
              )}
              <button
                type="button"
                disabled={importing}
                onClick={handleImportAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {importing ? 'Bezig met importeren...' : 'Importeer alles logisch'}
              </button>
            </div>
          </div>

          {/* Review & Resolution Table */}
          <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-96">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="py-2 px-2.5 font-medium">Status</th>
                  <th className="py-2 px-2.5 font-medium">Datum</th>
                  <th className="py-2 px-2.5 font-medium">Omschrijving / Begunstigde</th>
                  <th className="py-2 px-2.5 font-medium">Bedrag (€)</th>
                  <th className="py-2 px-2.5 font-medium">Doel</th>
                  <th className="py-2 px-2.5 font-medium">Categorie</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.slice(0, 250).map((row) => (
                  <tr
                    key={row.id}
                    className={
                      row.status === 'error'
                        ? 'bg-red-50/50'
                        : row.status === 'needs_review'
                          ? 'bg-amber-50/50'
                          : 'hover:bg-slate-50'
                    }
                  >
                    <td className="py-2 px-2.5 align-top whitespace-nowrap">
                      {row.status === 'error' ? (
                        <span
                          title={row.issueMessage || ''}
                          className="inline-flex items-center gap-1 text-red-700 font-medium"
                        >
                          <FileWarning className="w-3.5 h-3.5" />
                          Fout
                        </span>
                      ) : row.status === 'needs_review' ? (
                        <span
                          title={row.issueMessage || ''}
                          className="inline-flex items-center gap-1 text-amber-700 font-medium"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Controle
                        </span>
                      ) : row.targetKind === 'skip' ? (
                        <span className="text-slate-400">Overgeslagen</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Klaar
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <input
                        type="text"
                        value={row.date}
                        onChange={(e) => updateRow(row.id, { date: e.target.value })}
                        placeholder="JJJJ-MM-DD"
                        className="w-24 px-1.5 py-1 border border-slate-200 rounded bg-white text-xs"
                      />
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <input
                        type="text"
                        value={row.payeeName}
                        onChange={(e) => updateRow(row.id, { payeeName: e.target.value })}
                        className="w-44 px-1.5 py-1 border border-slate-200 rounded bg-white text-xs"
                      />
                      {row.issueMessage && (
                        <div className="text-[11px] text-amber-700 mt-0.5">{row.issueMessage}</div>
                      )}
                      {!row.issueMessage && (row.originalCategory || row.categoryGroupName) && (
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {row.accountName}
                          {row.categoryGroupName ? ` • ${row.categoryGroupName}` : ''}
                          {row.originalCategory ? ` • ${row.originalCategory}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <NumericInput
                        step="0.01"
                        min={0}
                        value={row.amount}
                        onValueChange={(val) => updateRow(row.id, { amount: val })}
                        className="w-24 px-1.5 py-1 border border-slate-200 rounded bg-white text-xs"
                      />
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <select
                        value={row.targetKind}
                        onChange={(e) => {
                          const nextKind = e.target.value as ActualTargetKind;
                          const defaultCat =
                            nextKind === 'income'
                              ? 'diverse'
                              : nextKind === 'expense'
                                ? 'overig'
                                : nextKind === 'fuel'
                                  ? 'brandstof'
                                  : row.mappedCategory;
                          updateRow(row.id, {
                            targetKind: nextKind,
                            mappedCategory: defaultCat,
                          });
                        }}
                        className="px-1.5 py-1 border border-slate-200 rounded bg-white text-xs"
                      >
                        <option value="income">Inkomst</option>
                        <option value="expense">Vaste uitgave</option>
                        <option value="fuel">Tankbeurt</option>
                        <option value="skip">Overslaan</option>
                      </select>
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      {row.targetKind === 'income' ? (
                        <select
                          value={row.mappedCategory}
                          onChange={(e) => updateRow(row.id, { mappedCategory: e.target.value })}
                          className="px-1.5 py-1 border border-slate-200 rounded bg-white text-xs"
                        >
                          {Object.entries(INCOME_CATEGORY_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>
                      ) : row.targetKind === 'expense' ? (
                        <select
                          value={row.mappedCategory}
                          onChange={(e) => updateRow(row.id, { mappedCategory: e.target.value })}
                          className="px-1.5 py-1 border border-slate-200 rounded bg-white text-xs"
                        >
                          {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>
                      ) : row.targetKind === 'fuel' ? (
                        <span className="text-purple-700 font-medium">Brandstof</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredRows.length > 250 && (
              <div className="p-2.5 text-center text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200">
                Toont de eerste 250 van {filteredRows.length} rijen in deze filter (alle
                geselecteerde rijen worden wel geïmporteerd).
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

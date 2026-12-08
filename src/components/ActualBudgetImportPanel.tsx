import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileWarning,
  RefreshCw,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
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
} from '../types/finance';

type FilterMode = 'all' | 'issues' | 'income' | 'expense' | 'transfer';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function ActualBudgetImportPanel() {
  const {
    authMode,
    parseActualBudgetZip,
    importIncomeEntries,
    importExpenseEntries,
    addSavingsProduct,
    savingsProducts,
    showToast,
  } = useFinance();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<ActualBudgetParseResult | null>(null);
  const [granularity, setGranularity] = useState<'aggregated' | 'raw'>('aggregated');
  const [rows, setRows] = useState<ActualParsedTransaction[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<Set<string>>(new Set());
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
              return m ? m.include : !a.closed && Math.abs(a.balanceEur) > 0;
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
          ? `Automatische AI-koppeling overgeslagen: ${err.message}`
          : 'Automatische AI-koppeling overgeslagen.',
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
        new Set(
          parsed.accounts
            .filter((a) => !a.closed && Math.abs(a.balanceEur) > 0)
            .map((a) => a.id),
        ),
      );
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
        // Re-evaluate row validity after user edit
        if (next.targetKind === 'skip') {
          return { ...next, status: row.status === 'transfer' ? 'transfer' : 'ready', issueMessage: null };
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
      }
    }
    return { incomeReady, expenseReady, issues, transfers, skipped };
  }, [rows]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (filter === 'issues') return r.status === 'needs_review' || r.status === 'error';
      if (filter === 'income') return r.targetKind === 'income';
      if (filter === 'expense') return r.targetKind === 'expense';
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

  const handleImportAccounts = async () => {
    if (!result) return;
    const existingNames = new Set(savingsProducts.map((p) => p.name.trim().toLowerCase()));
    const toAdd = result.accounts.filter(
      (a) => selectedAccountIds.has(a.id) && !existingNames.has(a.name.trim().toLowerCase()),
    );
    if (toAdd.length === 0) {
      showToast('Alle geselecteerde rekeningen bestaan al in uw spaarproducten.');
      return;
    }
    setImportingAccounts(true);
    try {
      for (const acc of toAdd) {
        await addSavingsProduct({
          name: acc.name,
          institution: 'Actual Budget',
          productType: acc.suggestedType,
          initialBalance: acc.balanceEur,
          currentBalance: acc.balanceEur,
          expectedReturnRate: acc.suggestedType === 'belegging' ? 6.5 : 1.5,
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
      showToast(`${toAdd.length} rekening(en) toegevoegd aan Spaarproducten.`);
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

  const handleImport = async () => {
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

    if (incomesToImport.length === 0 && expensesToImport.length === 0) {
      setImportError('Er zijn geen geldige transacties geselecteerd om te importeren.');
      return;
    }

    setImporting(true);
    try {
      if (incomesToImport.length > 0) {
        await importIncomeEntries(incomesToImport);
      }
      if (expensesToImport.length > 0) {
        await importExpenseEntries(expensesToImport);
      }
      const msg = `${incomesToImport.length} inkomsten en ${expensesToImport.length} uitgaven geïmporteerd uit Actual Budget.`;
      setImportSummary(msg);
      showToast(msg);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Er trad een fout op tijdens het opslaan van de Actual Budget-transacties.',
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
            Laad een volledige Actual Budget-export (.zip met <code className="text-slate-700">db.sqlite</code>).
            Onbekende categorieën, overboekingen en fouten kan u hieronder eerst nakijken en aanpassen.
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
          {/* AI Import Assistant Banner */}
          {authMode === 'standalone' && (
            <div className="p-3.5 rounded-lg bg-indigo-50 border border-indigo-200 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-950">
                  <Sparkles className="w-4 h-4 text-indigo-600" />
                  <span>AI Import-Assistent</span>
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
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] text-slate-500">Budget</div>
              <div className="text-sm font-semibold text-slate-900 truncate">{result.budgetName}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {result.accounts.length} rekeningen
              </div>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
              <div className="text-[11px] text-emerald-700">Inkomsten klaar</div>
              <div className="text-lg font-bold text-emerald-900">{counts.incomeReady}</div>
            </div>
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
              <div className="text-[11px] text-blue-700">Uitgaven klaar</div>
              <div className="text-lg font-bold text-blue-900">{counts.expenseReady}</div>
            </div>
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-[11px] text-amber-700">Actie / controle nodig</div>
              <div className="text-lg font-bold text-amber-900">{counts.issues}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] text-slate-500">Overgeslagen</div>
              <div className="text-lg font-bold text-slate-700">{counts.skipped}</div>
            </div>
          </div>

          {/* Granularity Switch (Smart Aggregation vs Raw) */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-indigo-50/70 border border-indigo-200">
            <div className="text-xs text-indigo-950">
              <span className="font-semibold">Weergavemodus:</span>{' '}
              {granularity === 'aggregated'
                ? `Slimme maandelijkse samenvatting (${result.stats.aggregatedRows} groepen uit ${result.stats.totalRows} transacties)`
                : `Alle losse transacties (${result.stats.totalRows} rijen)`}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => switchGranularity('aggregated')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border ${granularity === 'aggregated'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-indigo-800 border-indigo-200'
                  }`}
              >
                Slimme samenvatting ({result.stats.aggregatedRows})
              </button>
              <button
                type="button"
                onClick={() => switchGranularity('raw')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border ${granularity === 'raw'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-indigo-800 border-indigo-200'
                  }`}
              >
                Losse transacties ({result.stats.totalRows})
              </button>
            </div>
          </div>

          {/* Filter & Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: `Alles (${rows.length})` },
                  { id: 'issues', label: `Te controleren (${counts.issues})` },
                  { id: 'income', label: `Inkomsten (${counts.incomeReady})` },
                  { id: 'expense', label: `Uitgaven (${counts.expenseReady})` },
                  { id: 'transfer', label: `Overboekingen (${counts.transfers})` },
                ] as { id: FilterMode; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border ${filter === tab.id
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
                disabled={importing || counts.incomeReady + counts.expenseReady === 0}
                onClick={handleImport}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {importing
                  ? 'Bezig met importeren...'
                  : `Importeer ${counts.incomeReady + counts.expenseReady} transacties`}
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
                      {!row.issueMessage && row.originalCategory && (
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {row.accountName} • {row.originalCategory}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2.5 align-top">
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={row.amount}
                        onChange={(e) =>
                          updateRow(row.id, { amount: Math.max(0, Number(e.target.value) || 0) })
                        }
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
                                : row.mappedCategory;
                          updateRow(row.id, {
                            targetKind: nextKind,
                            mappedCategory: defaultCat,
                          });
                        }}
                        className="px-1.5 py-1 border border-slate-200 rounded bg-white text-xs"
                      >
                        <option value="income">Inkomst</option>
                        <option value="expense">Uitgave</option>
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
                Toont de eerste 250 van {filteredRows.length} rijen in deze filter (alle geselecteerde
                rijen worden wel geïmporteerd). Gebruik de filterknoppen om specifieke problemen te bekijken.
              </div>
            )}
          </div>

          {result.accounts.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-700">
                  Rekeningen in Actual Budget-export (importeer als Spaarproduct):
                </div>
                <button
                  type="button"
                  disabled={importingAccounts || selectedAccountIds.size === 0}
                  onClick={handleImportAccounts}
                  className="px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 disabled:opacity-50"
                >
                  {importingAccounts
                    ? 'Rekeningen opslaan...'
                    : `Importeer ${selectedAccountIds.size} geselecteerde rekening(en)`}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {result.accounts.map((acc) => {
                  const checked = selectedAccountIds.has(acc.id);
                  return (
                    <label
                      key={acc.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${checked
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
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
                      <span className="text-slate-500">({formatEUR(acc.balanceEur)})</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

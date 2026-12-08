export interface ActualAccountSummary {
  id: string;
  name: string;
  offbudget: boolean;
  closed: boolean;
  balanceEur: number;
  suggestedType: 'spaarboekje' | 'termijnrekening' | 'pensioensparen' | 'belegging' | 'overig';
  recommendedInclude: boolean;
}

export type ActualImportStatus = 'ready' | 'needs_review' | 'transfer' | 'error';
export type ActualTargetKind = 'income' | 'expense' | 'fuel' | 'skip';

export interface ActualRecurringCandidate {
  id: string;
  kind: 'income_source' | 'expense_definition';
  name: string;
  category: string;
  amount: number;
  frequency: 'maandelijks' | 'driemaandelijks' | 'jaarlijks';
  monthsSeen: number;
  fromSchedule?: boolean;
}

export interface ActualParsedTransaction {
  id: string;
  date: string;
  accountName: string;
  payeeName: string;
  originalCategory: string;
  categoryGroupName?: string;
  amount: number;
  rawCents: number;
  notes: string;
  targetKind: ActualTargetKind;
  mappedCategory: string;
  status: ActualImportStatus;
  issueMessage: string | null;
  sourceCount?: number;
}

export interface ActualBudgetParseResult {
  budgetName: string;
  accounts: ActualAccountSummary[];
  recurringCandidates: ActualRecurringCandidate[];
  transactions: ActualParsedTransaction[];
  aggregatedTransactions: ActualParsedTransaction[];
  stats: {
    totalRows: number;
    aggregatedRows: number;
    skippedSplitParents: number;
    readyCount: number;
    needsReviewCount: number;
    transferCount: number;
    errorCount: number;
    fuelCount: number;
  };
}

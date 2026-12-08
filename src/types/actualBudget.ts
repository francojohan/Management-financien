export interface ActualAccountSummary {
  id: string;
  name: string;
  offbudget: boolean;
  closed: boolean;
  balanceEur: number;
  suggestedType: 'spaarboekje' | 'termijnrekening' | 'pensioensparen' | 'belegging' | 'overig';
}

export type ActualImportStatus = 'ready' | 'needs_review' | 'transfer' | 'error';
export type ActualTargetKind = 'income' | 'expense' | 'skip';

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
  };
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';

const MAX_UNCOMPRESSED_SIZE = 50 * 1024 * 1024; // 50 MB zip-bomb guard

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
  amount: number; // positive EUR amount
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

/**
 * Extracts named entries from a standard ZIP buffer without external dependencies.
 * Supports method 0 (STORE) and method 8 (DEFLATE).
 */
function extractZipEntries(buf: Buffer, targetNames: Set<string>): Map<string, Buffer> {
  const result = new Map<string, Buffer>();

  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Ongeldig ZIP-bestand: geen geldige ZIP-structuur gevonden.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Ongeldig ZIP-bestand: beschadigde centrale directory.');
    }

    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const entryName = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    const baseName = path.posix.basename(entryName);

    cursor += 46 + nameLen + extraLen + commentLen;

    if (!targetNames.has(entryName) && !targetNames.has(baseName)) {
      continue;
    }
    if (uncompressedSize > MAX_UNCOMPRESSED_SIZE) {
      throw new Error(`Bestand "${baseName}" in ZIP overschrijdt de maximale grootte van 50 MB.`);
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Beschadigde ZIP-header voor "${baseName}".`);
    }

    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`Onvolledige gegevens voor "${baseName}" in ZIP.`);
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(compressedSlice);
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressedSlice, { maxOutputLength: MAX_UNCOMPRESSED_SIZE });
    } else {
      throw new Error(`Niet-ondersteunde ZIP-compressiemethode (${method}) voor "${baseName}".`);
    }

    result.set(baseName, content);
  }

  return result;
}

function formatActualDate(rawDate: unknown): string | null {
  if (typeof rawDate === 'number' && Number.isInteger(rawDate)) {
    const s = String(rawDate);
    if (/^\d{8}$/.test(s)) {
      return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    }
  }
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{8}$/.test(trimmed)) {
      return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
    }
  }
  return null;
}

function isFuelTransaction(catName: string, groupName: string, payeeName: string): boolean {
  const combined = `${catName} ${groupName} ${payeeName}`.toLowerCase();
  return /\b(brandstof|tanken|tankbeurt|benzine|diesel|fuel|gasoline|petrol|lpg|cng|shell|q8|totalenergies|total\b|esso|texaco|lukoil|dats\s*24|octa\+|gabriel|maes)\b/.test(
    combined,
  );
}

function mapIncomeCategory(
  catName: string,
  groupName: string,
  payeeName: string,
): { category: string; confident: boolean } {
  const combined = `${catName} ${groupName} ${payeeName}`.toLowerCase();
  if (/loon|salaris|salary|wage|wedde|materialise|\bnv\b|\bbv\b|werkgever|employer/.test(combined)) {
    return { category: 'loon', confident: true };
  }
  if (/pensioen|pension/.test(combined)) return { category: 'pensioen', confident: true };
  if (/huur|rent/.test(combined)) return { category: 'huur', confident: true };
  if (/dividend|rente|interest|santander|spaar|degiro/.test(combined)) {
    return { category: 'dividend_rente', confident: true };
  }
  if (/kinderbijslag|groeipakket|uitkering|benefit/.test(combined)) {
    return { category: 'uitkering_kinderbijslag', confident: true };
  }
  if (/onderhoudsgeld|alimentatie/.test(combined)) return { category: 'onderhoudsgeld', confident: true };
  if (/subsidie|premie|terugbetaling|maaltijdcheque/.test(combined)) {
    return { category: 'subsidie_premie', confident: true };
  }
  if (/starting balance|beginsaldo/.test(combined)) {
    return { category: 'diverse', confident: true };
  }
  if (/diverse|overig|income|inkomst/.test(combined)) {
    return { category: 'diverse', confident: true };
  }
  return { category: 'diverse', confident: false };
}

function mapExpenseCategory(
  catName: string,
  groupName: string,
  payeeName: string,
): { category: string; confident: boolean } {
  const combined = `${catName} ${groupName} ${payeeName}`.toLowerCase();
  if (/\bgas\b|verwarming|heating/.test(combined)) return { category: 'gas', confident: true };
  if (/elektr|stroom|power|electricity|engie|luminus|eneco|mega/.test(combined)) {
    return { category: 'elektriciteit', confident: true };
  }
  if (/water|pidpa|de watergroep|farys/.test(combined)) return { category: 'water', confident: true };
  if (/internet|telecom|gsm|mobiel|telenet|proximus|orange|mobile vikings|scarlet|phone/.test(combined)) {
    return { category: 'internet_telecom', confident: true };
  }
  if (/verzeker|insurance|ethias|axa|ag\b|kbc verzek|baloise|mutualiteit|cm\b/.test(combined)) {
    return { category: 'verzekering', confident: true };
  }
  if (/rijbelasting|verkeersbelasting|car tax|road tax/.test(combined)) {
    return { category: 'rijbelasting', confident: true };
  }
  if (/onderhoud|maintenance|keuring|garage/.test(combined)) {
    return { category: 'onderhoud', confident: true };
  }
  if (/herstell|repair|car repair/.test(combined)) return { category: 'herstelling', confident: true };
  if (/belasting|onroerend|ki\b|tax|gemeentebelasting/.test(combined)) {
    return { category: 'belasting_ki', confident: true };
  }
  if (
    /huur|rent|huishuur|shared expenses|shared costs|hypotheek|lening|krediet|afbetaling|wonen|housing|syndic/.test(
      combined,
    )
  ) {
    return { category: 'huur', confident: true };
  }
  if (
    /abonnement|subscription|fitness|basic-fit|\bgym\b|netflix|spotify|disney|icloud|apple|google one|microsoft|adobe|krant|tijdschrift/.test(
      combined,
    )
  ) {
    return { category: 'abonnement', confident: true };
  }
  if (/vaste kosten|\bvast\b|fixed|pension|pensioen/.test(combined)) {
    return { category: 'overig', confident: true };
  }
  return { category: 'overig', confident: false };
}

function classifyAccount(name: string, offbudget: boolean, closed: boolean, balanceEur: number): {
  suggestedType: ActualAccountSummary['suggestedType'];
  recommendedInclude: boolean;
} {
  const lower = name.toLowerCase();
  if (/pensioen|pension/.test(lower)) {
    return { suggestedType: 'pensioensparen', recommendedInclude: !closed };
  }
  if (/degiro|bolero|saxo|ibkr|interactive|lynx|bux|mexem|beleg|invest|etf|aandeel|stock|broker|trezor|crypto|ledger|bitcoin/.test(lower)) {
    return { suggestedType: 'belegging', recommendedInclude: !closed };
  }
  if (/termijn/.test(lower)) {
    return { suggestedType: 'termijnrekening', recommendedInclude: !closed };
  }
  if (/santander|spaar|saving|livret|medirect|nibc|keytrade|trade republic|argenta/.test(lower)) {
    return { suggestedType: 'spaarboekje', recommendedInclude: !closed };
  }
  if (offbudget) {
    return { suggestedType: 'belegging', recommendedInclude: !closed && Math.abs(balanceEur) > 0 };
  }
  return {
    suggestedType: 'overig',
    recommendedInclude: !closed && Math.abs(balanceEur) > 0,
  };
}

export function parseActualBudgetZip(zipBuffer: Buffer): ActualBudgetParseResult {
  const entries = extractZipEntries(zipBuffer, new Set(['db.sqlite', 'metadata.json']));
  const sqliteBuf = entries.get('db.sqlite');
  if (!sqliteBuf) {
    throw new Error(
      'Geen "db.sqlite" gevonden in het ZIP-bestand. Gebruik een volledige Actual Budget-export (.zip).',
    );
  }

  let budgetName = 'Actual Budget';
  const metaBuf = entries.get('metadata.json');
  if (metaBuf) {
    try {
      const meta = JSON.parse(metaBuf.toString('utf8')) as { budgetName?: string };
      if (typeof meta.budgetName === 'string' && meta.budgetName.trim()) {
        budgetName = meta.budgetName.trim();
      }
    } catch {
      // ignore invalid metadata.json
    }
  }

  const tmpPath = path.join(os.tmpdir(), `actual_${crypto.randomBytes(8).toString('hex')}.sqlite`);
  fs.writeFileSync(tmpPath, sqliteBuf);

  try {
    const db = new DatabaseSync(tmpPath, { readOnly: true });
    try {
      const tables = new Set(
        (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(
          (r) => r.name,
        ),
      );
      if (!tables.has('transactions')) {
        throw new Error('De SQLite-database bevat geen "transactions"-tabel.');
      }

      const accountMap = new Map<string, { name: string; offbudget: boolean; closed: boolean }>();
      if (tables.has('accounts')) {
        const acctRows = db
          .prepare('SELECT id, name, offbudget, closed FROM accounts WHERE COALESCE(tombstone, 0) = 0')
          .all() as { id: string; name: string; offbudget?: number; closed?: number }[];
        for (const a of acctRows) {
          accountMap.set(a.id, {
            name: a.name || 'Onbekende rekening',
            offbudget: Boolean(a.offbudget),
            closed: Boolean(a.closed),
          });
        }
      }

      const categoryGroupMap = new Map<string, string>();
      if (tables.has('category_groups')) {
        const grpRows = db
          .prepare('SELECT id, name FROM category_groups WHERE COALESCE(tombstone, 0) = 0')
          .all() as { id: string; name: string }[];
        for (const g of grpRows) {
          categoryGroupMap.set(g.id, g.name || '');
        }
      }

      const categoryMap = new Map<
        string,
        { name: string; isIncome: boolean; groupName: string }
      >();
      if (tables.has('categories')) {
        const catRows = db
          .prepare(
            'SELECT id, name, is_income, cat_group FROM categories WHERE COALESCE(tombstone, 0) = 0',
          )
          .all() as { id: string; name: string; is_income?: number; cat_group?: string }[];
        for (const c of catRows) {
          categoryMap.set(c.id, {
            name: c.name || '',
            isIncome: Boolean(c.is_income),
            groupName: (c.cat_group && categoryGroupMap.get(c.cat_group)) || '',
          });
        }
      }

      const payeeMap = new Map<string, string>();
      if (tables.has('payees')) {
        const payeeRows = db
          .prepare('SELECT id, name FROM payees WHERE COALESCE(tombstone, 0) = 0')
          .all() as { id: string; name: string }[];
        for (const p of payeeRows) {
          payeeMap.set(p.id, p.name || '');
        }
      }

      const balanceByAcct = new Map<string, number>();
      const txRows = db
        .prepare(
          `SELECT id, acct, category, amount, description, notes, date,
                  COALESCE(isParent, 0) AS isParent,
                  transferred_id
           FROM transactions
           WHERE COALESCE(tombstone, 0) = 0
           ORDER BY date DESC`,
        )
        .all() as {
        id: string;
        acct: string | null;
        category: string | null;
        amount: number | null;
        description: string | null;
        notes: string | null;
        date: number | string | null;
        isParent: number;
        transferred_id: string | null;
      }[];

      const transactions: ActualParsedTransaction[] = [];
      let skippedSplitParents = 0;
      let readyCount = 0;
      let needsReviewCount = 0;
      let transferCount = 0;
      let errorCount = 0;
      let fuelCount = 0;

      for (const row of txRows) {
        if (row.isParent) {
          skippedSplitParents += 1;
          continue;
        }

        const rawCents = typeof row.amount === 'number' && Number.isFinite(row.amount) ? row.amount : 0;
        if (row.acct) {
          balanceByAcct.set(row.acct, (balanceByAcct.get(row.acct) ?? 0) + rawCents);
        }

        const acctInfo = row.acct ? accountMap.get(row.acct) : undefined;
        const accountName = acctInfo?.name || 'Onbekende rekening';
        const payeeName = (row.description && payeeMap.get(row.description)) || row.description || '';
        const catInfo = row.category ? categoryMap.get(row.category) : undefined;
        const originalCategory = catInfo?.name || '';
        const categoryGroupName = catInfo?.groupName || '';
        const formattedDate = formatActualDate(row.date);
        const absEur = Math.round(Math.abs(rawCents)) / 100;

        let targetKind: ActualTargetKind = rawCents >= 0 ? 'income' : 'expense';
        let mappedCategory = rawCents >= 0 ? 'diverse' : 'overig';
        let status: ActualImportStatus = 'ready';
        let issueMessage: string | null = null;

        if (!formattedDate || rawCents === 0) {
          status = 'error';
          targetKind = 'skip';
          issueMessage = !formattedDate
            ? 'Ongeldige of ontbrekende datum in Actual Budget.'
            : 'Bedrag is €0,00 en kan niet automatisch geïmporteerd worden.';
          errorCount += 1;
        } else if (row.transferred_id) {
          status = 'transfer';
          targetKind = 'skip';
          issueMessage = 'Interne overboeking tussen rekeningen (standaard overgeslagen).';
          transferCount += 1;
        } else if (acctInfo?.offbudget) {
          status = 'transfer';
          targetKind = 'skip';
          issueMessage = 'Off-budget spaar-/beleggingsrekening (saldo al meegenomen bij Spaarproducten).';
          transferCount += 1;
        } else if (/^(starting balances?|beginsaldo)$/i.test(originalCategory.trim())) {
          status = 'transfer';
          targetKind = 'skip';
          issueMessage = 'Beginsaldo van rekening (geen maandelijkse inkomst).';
          transferCount += 1;
        } else if (/^(investment|savings|investment\s*&\s*saving)$/i.test(originalCategory.trim())) {
          status = 'transfer';
          targetKind = 'skip';
          issueMessage = 'Overdracht naar sparen/beleggen (geen vaste uitgave).';
          transferCount += 1;
        } else if (rawCents < 0 && isFuelTransaction(originalCategory, categoryGroupName, payeeName)) {
          targetKind = 'fuel';
          mappedCategory = 'brandstof';
          status = 'ready';
          readyCount += 1;
          fuelCount += 1;
        } else if (rawCents > 0 || catInfo?.isIncome) {
          targetKind = 'income';
          const mapped = mapIncomeCategory(originalCategory, categoryGroupName, payeeName);
          mappedCategory = mapped.category;
          if (!mapped.confident && !originalCategory && !payeeName) {
            status = 'needs_review';
            issueMessage = 'Geen categorie of begunstigde — controleer de inkomstencategorie.';
            needsReviewCount += 1;
          } else if (!mapped.confident) {
            status = 'needs_review';
            issueMessage = `Inkomst "${payeeName || originalCategory}" — bevestig de categorie.`;
            needsReviewCount += 1;
          } else {
            readyCount += 1;
          }
        } else {
          const mapped = mapExpenseCategory(originalCategory, categoryGroupName, payeeName);
          mappedCategory = mapped.category;
          if (!mapped.confident) {
            // Loose / variable spending (groceries, dining, shopping, etc.) is NOT a "vaste uitgave"
            targetKind = 'skip';
            status = 'ready';
            issueMessage = 'Variabele / losse uitgave (geen vaste uitgave) — standaard overgeslagen.';
          } else {
            targetKind = 'expense';
            status = 'ready';
            readyCount += 1;
          }
        }

        transactions.push({
          id: row.id,
          date: formattedDate || '',
          accountName,
          payeeName: payeeName || originalCategory || 'Actual Budget transactie',
          originalCategory,
          categoryGroupName,
          amount: absEur,
          rawCents,
          notes: row.notes || '',
          targetKind,
          mappedCategory,
          status,
          issueMessage,
        });
      }

      const accounts: ActualAccountSummary[] = Array.from(accountMap.entries()).map(([id, info]) => {
        const balanceEur = Math.round(balanceByAcct.get(id) ?? 0) / 100;
        const { suggestedType, recommendedInclude } = classifyAccount(
          info.name,
          info.offbudget,
          info.closed,
          balanceEur,
        );
        return {
          id,
          name: info.name,
          offbudget: info.offbudget,
          closed: info.closed,
          balanceEur,
          suggestedType,
          recommendedInclude,
        };
      });

      // Smart aggregation:
      // - For incomes and recurring payees (e.g. Materialise NV, Huur), preserve payeeName in the key
      // - For fuel, group monthly or keep individual fuel entries ready for FuelLog import
      // - For general expenses, aggregate by (month, mappedCategory, originalCategory)
      const aggMap = new Map<string, ActualParsedTransaction>();
      const recurringTracker = new Map<
        string,
        {
          kind: 'income_source' | 'expense_definition';
          name: string;
          category: string;
          months: Set<string>;
          totalAmount: number;
          count: number;
        }
      >();

      for (const tx of transactions) {
        if (tx.status === 'transfer') continue;
        if (tx.status === 'error') {
          aggMap.set(`err_${tx.id}`, tx);
          continue;
        }
        const month = tx.date.slice(0, 7);

        // Track recurring income sources & fixed expense definitions (e.g. Materialise NV, Huur)
        if (tx.targetKind === 'income' || tx.targetKind === 'expense') {
          const recName =
            tx.targetKind === 'income'
              ? tx.payeeName || tx.originalCategory
              : tx.originalCategory || tx.payeeName;
          if (recName && !/starting balance|beginsaldo/i.test(recName)) {
            const recKey = `${tx.targetKind}__${recName.toLowerCase()}__${tx.mappedCategory}`;
            const rec = recurringTracker.get(recKey);
            if (!rec) {
              recurringTracker.set(recKey, {
                kind: tx.targetKind === 'income' ? 'income_source' : 'expense_definition',
                name: recName,
                category: tx.mappedCategory,
                months: new Set([month]),
                totalAmount: tx.amount,
                count: 1,
              });
            } else {
              rec.months.add(month);
              rec.totalAmount += tx.amount;
              rec.count += 1;
            }
          }
        }

        const groupIdentity =
          tx.targetKind === 'income'
            ? tx.payeeName || tx.originalCategory || tx.mappedCategory
            : tx.originalCategory || tx.mappedCategory;
        const key = `${month}__${tx.targetKind}__${tx.mappedCategory}__${groupIdentity.toLowerCase()}`;
        const existing = aggMap.get(key);
        if (!existing) {
          aggMap.set(key, {
            ...tx,
            id: `agg_${key}`,
            date: tx.targetKind === 'fuel' ? tx.date : `${month}-01`,
            payeeName:
              tx.targetKind === 'income'
                ? tx.payeeName || `${groupIdentity} (${month})`
                : groupIdentity
                  ? `${groupIdentity} (${month})`
                  : tx.payeeName,
            sourceCount: 1,
            notes: `Geaggregeerd uit 1 transactie (${tx.accountName})`,
          });
        } else {
          const nextCount = (existing.sourceCount ?? 1) + 1;
          existing.amount = Math.round((existing.amount + tx.amount) * 100) / 100;
          existing.rawCents += tx.rawCents;
          existing.sourceCount = nextCount;
          existing.notes = `Geaggregeerd uit ${nextCount} transacties (${month})`;
          if (tx.status === 'needs_review') {
            existing.status = 'needs_review';
            existing.issueMessage = tx.issueMessage;
          }
        }
      }

      const aggregatedTransactions = Array.from(aggMap.values()).sort((a, b) =>
        b.date.localeCompare(a.date),
      );

      // Parse Actual Budget schedules + rules for exact monthly/yearly recurring amounts (e.g. rent, salary)
      const scheduleCandidates: ActualRecurringCandidate[] = [];
      if (tables.has('schedules') && tables.has('rules')) {
        try {
          const schedRows = db
            .prepare(
              `SELECT s.id, s.name, s.rule, s.completed, r.conditions, r.actions
               FROM schedules s
               JOIN rules r ON s.rule = r.id
               WHERE COALESCE(s.tombstone, 0) = 0
                 AND COALESCE(s.completed, 0) = 0
                 AND COALESCE(r.tombstone, 0) = 0`,
            )
            .all() as {
            id: string;
            name: string | null;
            rule: string;
            completed: number;
            conditions: string | null;
            actions: string | null;
          }[];

          for (const sr of schedRows) {
            let conditions: Array<{ field?: string; op?: string; value?: unknown }> = [];
            let actions: Array<{ op?: string; field?: string; value?: unknown }> = [];
            try {
              if (sr.conditions) conditions = JSON.parse(sr.conditions);
              if (sr.actions) actions = JSON.parse(sr.actions);
            } catch {
              continue;
            }

            let rawAmountCents: number | null = null;
            let payeeId = '';
            let catId = '';
            let freq: 'maandelijks' | 'driemaandelijks' | 'jaarlijks' = 'maandelijks';

            for (const c of conditions) {
              if (c.field === 'amount') {
                if (typeof c.value === 'number' && Number.isFinite(c.value)) {
                  rawAmountCents = c.value;
                } else if (
                  c.value &&
                  typeof c.value === 'object' &&
                  'num1' in c.value &&
                  typeof (c.value as { num1?: unknown }).num1 === 'number'
                ) {
                  const v = c.value as { num1: number; num2?: number };
                  rawAmountCents =
                    typeof v.num2 === 'number' ? Math.round((v.num1 + v.num2) / 2) : v.num1;
                }
              } else if (
                (c.field === 'description' || c.field === 'payee') &&
                typeof c.value === 'string'
              ) {
                payeeId = c.value;
              } else if (c.field === 'category' && typeof c.value === 'string') {
                catId = c.value;
              } else if (c.field === 'date' && c.value && typeof c.value === 'object') {
                const dv = c.value as { frequency?: string; interval?: number };
                const interval = typeof dv.interval === 'number' ? dv.interval : 1;
                if (dv.frequency === 'yearly') {
                  freq = 'jaarlijks';
                } else if (dv.frequency === 'monthly' && interval === 3) {
                  freq = 'driemaandelijks';
                } else {
                  freq = 'maandelijks';
                }
              }
            }

            for (const a of actions) {
              if (a.op === 'set' && a.field === 'category' && typeof a.value === 'string') {
                catId = a.value;
              } else if (
                a.op === 'set' &&
                (a.field === 'payee' || a.field === 'description') &&
                typeof a.value === 'string'
              ) {
                payeeId = a.value;
              } else if (
                a.op === 'set' &&
                a.field === 'amount' &&
                typeof a.value === 'number' &&
                Number.isFinite(a.value)
              ) {
                rawAmountCents = a.value;
              }
            }

            if (rawAmountCents === null || rawAmountCents === 0) continue;

            const payeeName = (payeeId && payeeMap.get(payeeId)) || '';
            const catInfo = catId ? categoryMap.get(catId) : undefined;
            const catName = catInfo?.name || '';
            const grpName = catInfo?.groupName || '';
            const isIncome = rawAmountCents > 0 || Boolean(catInfo?.isIncome);
            const absEur = Math.round(Math.abs(rawAmountCents)) / 100;
            const displayName = (sr.name || payeeName || catName || 'Gepland schema').trim();
            if (!isIncome && isFuelTransaction(catName, grpName, displayName)) {
              continue; // Fuel is tracked under Tankbeurten, not Vaste uitgaven
            }

            const mappedCategory = isIncome
              ? mapIncomeCategory(catName, grpName, payeeName || displayName).category
              : mapExpenseCategory(catName, grpName, payeeName || displayName).category;

            scheduleCandidates.push({
              id: `sched_${crypto.createHash('sha256').update(sr.id).digest('hex').slice(0, 16)}`,
              kind: isIncome ? 'income_source' : 'expense_definition',
              name: displayName.slice(0, 120),
              category: mappedCategory,
              amount: absEur,
              frequency: freq,
              monthsSeen: 12,
              fromSchedule: true,
            });
          }
        } catch {
          // ignore schedule parsing failures
        }
      }

      const detectedCandidates: ActualRecurringCandidate[] = Array.from(
        recurringTracker.entries(),
      )
        .filter(([, r]) => {
          if (r.months.size < 2) return false;
          if (/^(splitwise|cadeau)$/i.test(r.name.trim()) && r.months.size < 4) return false;
          return true;
        })
        .map(([key, r]) => {
          const sortedMonths = Array.from(r.months).sort();
          const [minY, minM] = sortedMonths[0].split('-').map(Number);
          const [maxY, maxM] = sortedMonths[sortedMonths.length - 1].split('-').map(Number);
          const spanMonths =
            Number.isFinite(minY) && Number.isFinite(maxY)
              ? Math.max(1, (maxY - minY) * 12 + (maxM - minM) + 1)
              : r.months.size;
          const avgGap = spanMonths / r.months.size;

          let inferredFreq: 'maandelijks' | 'driemaandelijks' | 'jaarlijks' = 'maandelijks';
          if (
            (r.category === 'rijbelasting' || r.category === 'belasting_ki') &&
            r.months.size <= 3
          ) {
            inferredFreq = 'jaarlijks';
          } else if (avgGap >= 7) {
            inferredFreq = 'jaarlijks';
          } else if (avgGap >= 2.4) {
            inferredFreq = 'driemaandelijks';
          }

          return {
            id: `rec_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 16)}`,
            kind: r.kind,
            name: r.name.slice(0, 120),
            category: r.category,
            amount: Math.round((r.totalAmount / r.count) * 100) / 100,
            frequency: inferredFreq,
            monthsSeen: r.months.size,
            fromSchedule: false,
          };
        })
        .sort((a, b) => b.monthsSeen - a.monthsSeen || b.amount - a.amount)
        .slice(0, 30);

      // Merge schedules first, then detected candidates that don't duplicate schedule names
      const seenCandidateKeys = new Set(
        scheduleCandidates.map((s) => `${s.kind}__${s.name.toLowerCase()}`),
      );
      const recurringCandidates: ActualRecurringCandidate[] = [
        ...scheduleCandidates,
        ...detectedCandidates.filter(
          (d) => !seenCandidateKeys.has(`${d.kind}__${d.name.toLowerCase()}`),
        ),
      ].slice(0, 40);

      return {
        budgetName,
        accounts,
        recurringCandidates,
        transactions,
        aggregatedTransactions,
        stats: {
          totalRows: transactions.length,
          aggregatedRows: aggregatedTransactions.length,
          skippedSplitParents,
          readyCount,
          needsReviewCount,
          transferCount,
          errorCount,
          fuelCount,
        },
      };
    } finally {
      db.close();
    }
  } finally {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup errors
    }
  }
}

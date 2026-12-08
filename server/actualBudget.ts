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

/**
 * Extracts named entries from a standard ZIP buffer without external dependencies.
 * Supports method 0 (STORE) and method 8 (DEFLATE).
 */
function extractZipEntries(buf: Buffer, targetNames: Set<string>): Map<string, Buffer> {
  const result = new Map<string, Buffer>();

  // Locate End of Central Directory signature (0x06054b50) from the end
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

function mapIncomeCategory(catName: string): { category: string; confident: boolean } {
  const lower = catName.toLowerCase();
  if (/loon|salaris|salary|wage|wedde|inkomen/.test(lower)) return { category: 'loon', confident: true };
  if (/pensioen|pension/.test(lower)) return { category: 'pensioen', confident: true };
  if (/huur|rent/.test(lower)) return { category: 'huur', confident: true };
  if (/dividend|rente|interest/.test(lower)) return { category: 'dividend_rente', confident: true };
  if (/kinderbijslag|groeipakket|uitkering|benefit/.test(lower)) {
    return { category: 'uitkering_kinderbijslag', confident: true };
  }
  if (/onderhoudsgeld|alimentatie/.test(lower)) return { category: 'onderhoudsgeld', confident: true };
  if (/subsidie|premie/.test(lower)) return { category: 'subsidie_premie', confident: true };
  if (/diverse|overig|income|inkomsten/.test(lower)) return { category: 'diverse', confident: true };
  return { category: 'diverse', confident: false };
}

function mapExpenseCategory(catName: string): { category: string; confident: boolean } {
  const lower = catName.toLowerCase();
  if (/\bgas\b|verwarming|heating/.test(lower)) return { category: 'gas', confident: true };
  if (/elektr|stroom|power|electricity/.test(lower)) {
    return { category: 'elektriciteit', confident: true };
  }
  if (/water/.test(lower)) return { category: 'water', confident: true };
  if (/internet|telecom|gsm|mobiel|telenet|proximus|phone/.test(lower)) {
    return { category: 'internet_telecom', confident: true };
  }
  if (/verzeker|insurance/.test(lower)) return { category: 'verzekering', confident: true };
  if (/rijbelasting|verkeersbelasting|road tax/.test(lower)) {
    return { category: 'rijbelasting', confident: true };
  }
  if (/onderhoud|maintenance/.test(lower)) return { category: 'onderhoud', confident: true };
  if (/herstell|repair/.test(lower)) return { category: 'herstelling', confident: true };
  if (/belasting|onroerend|ki\b|tax/.test(lower)) {
    return { category: 'belasting_ki', confident: true };
  }
  return { category: 'overig', confident: false };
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

      // Compute account balances from all non-deleted non-parent transactions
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
        } else if (rawCents > 0 || catInfo?.isIncome) {
          targetKind = 'income';
          if (!originalCategory) {
            status = 'needs_review';
            mappedCategory = 'diverse';
            issueMessage = 'Geen categorie in Actual Budget — controleer de inkomstencategorie.';
            needsReviewCount += 1;
          } else {
            const mapped = mapIncomeCategory(originalCategory);
            mappedCategory = mapped.category;
            if (!mapped.confident) {
              status = 'needs_review';
              issueMessage = `Categorie "${originalCategory}" niet automatisch herkend — kies een categorie.`;
              needsReviewCount += 1;
            } else {
              readyCount += 1;
            }
          }
        } else {
          targetKind = 'expense';
          if (!originalCategory) {
            status = 'needs_review';
            mappedCategory = 'overig';
            issueMessage = 'Geen categorie in Actual Budget — controleer de uitgavencategorie.';
            needsReviewCount += 1;
          } else {
            const mapped = mapExpenseCategory(originalCategory);
            mappedCategory = mapped.category;
            if (!mapped.confident) {
              status = 'needs_review';
              issueMessage = `Categorie "${originalCategory}" niet automatisch herkend — kies een categorie.`;
              needsReviewCount += 1;
            } else {
              readyCount += 1;
            }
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
        const lower = info.name.toLowerCase();
        let suggestedType: ActualAccountSummary['suggestedType'] = 'overig';
        if (/spaar|saving|livret/.test(lower)) suggestedType = 'spaarboekje';
        else if (/termijn/.test(lower)) suggestedType = 'termijnrekening';
        else if (/pensioen|pension/.test(lower)) suggestedType = 'pensioensparen';
        else if (/beleg|invest|etf|aandeel|broker|degiro|bolero|saxo/.test(lower) || info.offbudget) {
          suggestedType = 'belegging';
        }
        return {
          id,
          name: info.name,
          offbudget: info.offbudget,
          closed: info.closed,
          balanceEur: Math.round(balanceByAcct.get(id) ?? 0) / 100,
          suggestedType,
        };
      });

      // Smart aggregation: group thousands of raw transactions into monthly summaries per
      // (month, targetKind, mappedCategory, originalCategory) while keeping error rows visible
      const aggMap = new Map<string, ActualParsedTransaction>();
      for (const tx of transactions) {
        if (tx.status === 'transfer') continue;
        if (tx.status === 'error') {
          aggMap.set(`err_${tx.id}`, tx);
          continue;
        }
        const month = tx.date.slice(0, 7); // YYYY-MM
        const catLabel = tx.originalCategory || tx.mappedCategory;
        const key = `${month}__${tx.targetKind}__${tx.mappedCategory}__${catLabel.toLowerCase()}`;
        const existing = aggMap.get(key);
        if (!existing) {
          aggMap.set(key, {
            ...tx,
            id: `agg_${key}`,
            date: `${month}-01`,
            payeeName: catLabel ? `${catLabel} (${month})` : tx.payeeName,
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

      return {
        budgetName,
        accounts,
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

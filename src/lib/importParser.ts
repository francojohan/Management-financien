import * as XLSX from 'xlsx';
import {
  EXPENSE_CATEGORY_LABELS,
  INCOME_CATEGORY_LABELS,
  type ExpenseCategory,
  type IncomeCategory,
  type Person,
  type Property,
  type SavingsProduct,
  type SavingsReturnType,
  type Vehicle,
} from '../types/finance';
import type {
  ExpenseEntryInput,
  FuelLogInput,
  IncomeEntryInput,
  SavingsReturnInput,
} from '../context/FinanceContext';

export type ImportTargetType = 'income' | 'savings' | 'expenses' | 'fuel';

export interface ParsedSpreadsheet {
  fileName: string;
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  rows: Record<string, unknown>[];
  rowNumbers: number[];
}

export interface ColumnFieldSpec {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

export const IMPORT_FIELD_SPECS: Record<ImportTargetType, ColumnFieldSpec[]> = {
  income: [
    {
      key: 'date',
      label: 'Datum',
      required: true,
      aliases: ['datum', 'date', 'boekdatum', 'betaaldatum', 'transactiedatum', 'valutadatum', 'dag'],
    },
    {
      key: 'person',
      label: 'Persoon (optioneel)',
      aliases: ['persoon', 'gezinslid', 'lid', 'wie', 'person', 'naam persoon'],
    },
    {
      key: 'category',
      label: 'Aard / Categorie (optioneel)',
      aliases: ['aard', 'categorie', 'category', 'soort', 'type'],
    },
    {
      key: 'sourceName',
      label: 'Omschrijving / Bron (optioneel)',
      aliases: ['omschrijving', 'bron', 'naam', 'beschrijving', 'source', 'description', 'titel'],
    },
    {
      key: 'amount',
      label: 'Bedrag (€)',
      required: true,
      aliases: ['bedrag', 'amount', 'inkomst', 'euro', 'eur', 'som', 'totaal'],
    },
    { key: 'property', label: 'Vastgoed (optioneel)', aliases: ['vastgoed', 'woning', 'pand', 'property', 'huis'] },
    { key: 'notes', label: 'Notitie (optioneel)', aliases: ['notitie', 'opmerking', 'notes', 'commentaar', 'memo'] },
  ],
  savings: [
    {
      key: 'date',
      label: 'Datum',
      required: true,
      aliases: ['datum', 'date', 'boekdatum', 'valutadatum'],
    },
    {
      key: 'entryType',
      label: 'Type (kwartaal / jaar / storting / opname)',
      aliases: ['type', 'soort', 'boekingstype', 'categorie'],
    },
    {
      key: 'amount',
      label: 'Rendement / Bedrag (€)',
      required: true,
      aliases: ['bedrag', 'rendement', 'amount', 'interest', 'rente', 'mutatie'],
    },
    {
      key: 'balanceAfter',
      label: 'Saldo na boeking (€, optioneel)',
      aliases: ['saldo', 'balance', 'nieuw saldo', 'eindsaldo', 'totaal'],
    },
    { key: 'quarter', label: 'Kwartaal (1-4, optioneel)', aliases: ['kwartaal', 'quarter', 'q'] },
    { key: 'year', label: 'Jaar (optioneel)', aliases: ['jaar', 'year', 'boekjaar'] },
    { key: 'product', label: 'Spaarproduct (optioneel)', aliases: ['product', 'spaarproduct', 'rekening', 'account', 'bank'] },
    { key: 'notes', label: 'Notitie (optioneel)', aliases: ['notitie', 'opmerking', 'notes', 'omschrijving'] },
  ],
  expenses: [
    {
      key: 'date',
      label: 'Datum',
      required: true,
      aliases: ['datum', 'date', 'factuurdatum', 'boekdatum', 'betaaldatum', 'vervaldatum', 'transactiedatum'],
    },
    {
      key: 'name',
      label: 'Omschrijving (optioneel)',
      aliases: ['omschrijving', 'naam', 'beschrijving', 'uitgave', 'kost', 'description'],
    },
    { key: 'category', label: 'Categorie (optioneel)', aliases: ['categorie', 'category', 'type', 'soort'] },
    {
      key: 'amount',
      label: 'Bedrag (€)',
      required: true,
      aliases: ['bedrag', 'amount', 'kostprijs', 'prijs', 'euro', 'eur', 'totaal'],
    },
    { key: 'property', label: 'Vastgoed (optioneel)', aliases: ['vastgoed', 'woning', 'pand', 'property'] },
    { key: 'vehicle', label: 'Auto (optioneel)', aliases: ['auto', 'voertuig', 'wagen', 'vehicle', 'car'] },
    { key: 'notes', label: 'Notitie (optioneel)', aliases: ['notitie', 'opmerking', 'notes', 'memo'] },
  ],
  fuel: [
    {
      key: 'date',
      label: 'Datum',
      required: true,
      aliases: ['datum', 'date', 'tankdatum', 'boekdatum'],
    },
    {
      key: 'odometer',
      label: 'Kilometerstand (km, optioneel)',
      aliases: ['kilometerstand', 'km', 'km-stand', 'kmstand', 'odometer', 'kilometers', 'tellerstand'],
    },
    {
      key: 'amount',
      label: 'Tankbedrag (€)',
      required: true,
      aliases: ['bedrag', 'amount', 'prijs', 'kost', 'totaal', 'euro'],
    },
    { key: 'liters', label: 'Liters / kWh (optioneel)', aliases: ['liters', 'liter', 'l', 'kwh', 'hoeveelheid', 'volume'] },
    { key: 'vehicle', label: 'Auto (optioneel)', aliases: ['auto', 'voertuig', 'wagen', 'vehicle', 'car', 'nummerplaat'] },
    { key: 'notes', label: 'Notitie (optioneel)', aliases: ['notitie', 'opmerking', 'notes', 'station', 'brandstof'] },
  ],
};

/**
 * Returns true when a spreadsheet cell is blank, whitespace-only, invisible characters,
 * or a standalone placeholder dash (common in Excel accounting formats like "€ -").
 */
export function isEmptyCell(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'string') {
    const stripped = raw.replace(/[\s\u00A0\u200B-\u200D\uFEFF]/g, '');
    return (
      stripped === '' ||
      stripped === '-' ||
      stripped === '—' ||
      stripped === '–' ||
      stripped === '€-' ||
      stripped === '€'
    );
  }
  return false;
}

const GENERIC_AMOUNT_HEADERS = new Set([
  'bedrag',
  'amount',
  'euro',
  'eur',
  'som',
  'totaal',
  'prijs',
  'kost',
  'kostprijs',
  'inkomst',
  'uitgave',
  'rendement',
  'mutatie',
]);

function isSpecificColumnHeader(header: string | undefined): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (!trimmed || /^kolom\s+\d+$/i.test(trimmed)) return false;
  const norm = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  return norm.length > 0 && !GENERIC_AMOUNT_HEADERS.has(norm);
}

/**
 * Parses an Excel (.xlsx, .xls) or CSV (.csv) File into rows + headers.
 * Automatically handles UTF-8 BOM, semicolon-separated European CSV files,
 * leading/trailing blank rows, and trailing empty columns.
 */
export async function parseUploadedFile(
  file: File,
  preferredSheet?: string,
): Promise<ParsedSpreadsheet> {
  const lower = file.name.toLowerCase();
  let workbook: XLSX.WorkBook;

  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    const cleaned = text.replace(/^\uFEFF/, '');
    // Detect delimiter (; vs , vs \t) on first non-empty line
    const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
    const semiCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    const tabCount = (firstLine.match(/\t/g) || []).length;

    let fs = ',';
    if (semiCount > commaCount && semiCount >= tabCount) fs = ';';
    else if (tabCount > commaCount && tabCount > semiCount) fs = '\t';

    workbook = XLSX.read(cleaned, { type: 'string', FS: fs, raw: true, cellDates: false });
  } else {
    const buf = await file.arrayBuffer();
    workbook = XLSX.read(buf, { type: 'array', cellDates: false });
  }

  const sheetNames = workbook.SheetNames;
  const activeSheet =
    preferredSheet && sheetNames.includes(preferredSheet) ? preferredSheet : sheetNames[0] || '';
  const sheet = workbook.Sheets[activeSheet];
  if (!sheet) {
    return { fileName: file.name, sheetNames, activeSheet, headers: [], rows: [], rowNumbers: [] };
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: true,
  });

  const headerRowIdx = matrix.findIndex((line) => Array.isArray(line) && !line.every(isEmptyCell));
  if (headerRowIdx === -1) {
    return { fileName: file.name, sheetNames, activeSheet, headers: [], rows: [], rowNumbers: [] };
  }

  const headerLine = matrix[headerRowIdx] || [];
  let maxColCount = headerLine.length;
  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    const line = matrix[i];
    if (Array.isArray(line) && line.length > maxColCount) {
      maxColCount = line.length;
    }
  }

  // Keep only columns that have either a non-empty header or at least one non-empty data cell
  const activeColIndices: number[] = [];
  for (let col = 0; col < maxColCount; col++) {
    const hasHeader = !isEmptyCell(headerLine[col]);
    let hasData = false;
    if (!hasHeader) {
      for (let r = headerRowIdx + 1; r < matrix.length; r++) {
        if (!isEmptyCell(matrix[r]?.[col])) {
          hasData = true;
          break;
        }
      }
    }
    if (hasHeader || hasData) {
      activeColIndices.push(col);
    }
  }

  const rawHeaders = activeColIndices.map((colIdx, pos) => {
    const s = String(headerLine[colIdx] ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    return s || `Kolom ${pos + 1}`;
  });

  // Deduplicate header names if spreadsheet has duplicate column titles
  const seen = new Map<string, number>();
  const headers = rawHeaders.map((h) => {
    const count = seen.get(h) || 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h} (${count + 1})`;
  });

  const rows: Record<string, unknown>[] = [];
  const rowNumbers: number[] = [];
  for (let i = headerRowIdx + 1; i < matrix.length; i++) {
    const line = matrix[i];
    if (!Array.isArray(line) || activeColIndices.every((colIdx) => isEmptyCell(line[colIdx]))) {
      continue;
    }
    const obj: Record<string, unknown> = {};
    headers.forEach((h, pos) => {
      const val = line[activeColIndices[pos]];
      obj[h] = isEmptyCell(val) ? '' : val;
    });
    rows.push(obj);
    rowNumbers.push(i + 1);
  }

  return {
    fileName: file.name,
    sheetNames,
    activeSheet,
    headers,
    rows,
    rowNumbers,
  };
}

/**
 * Auto-detects column mapping based on Dutch and English aliases.
 */
export function autoMapColumns(
  headers: string[],
  target: ImportTargetType,
): Record<string, string> {
  const specs = IMPORT_FIELD_SPECS[target];
  const mapping: Record<string, string> = {};
  const normalizedHeaders = headers.map((h) => ({
    original: h,
    norm: h.toLowerCase().replace(/[^a-z0-9]/g, ''),
  }));

  const usedHeaders = new Set<string>();

  for (const spec of specs) {
    let matched = '';
    // Exact normalized match first
    for (const alias of spec.aliases) {
      const normAlias = alias.toLowerCase().replace(/[^a-z0-9]/g, '');
      const exact = normalizedHeaders.find(
        (h) => !usedHeaders.has(h.original) && h.norm === normAlias,
      );
      if (exact) {
        matched = exact.original;
        break;
      }
    }
    // Partial contains match fallback
    if (!matched) {
      for (const alias of spec.aliases) {
        const normAlias = alias.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normAlias.length < 3) continue;
        const partial = normalizedHeaders.find(
          (h) => !usedHeaders.has(h.original) && h.norm.includes(normAlias),
        );
        if (partial) {
          matched = partial.original;
          break;
        }
      }
    }
    if (matched) {
      mapping[spec.key] = matched;
      usedHeaders.add(matched);
    } else {
      mapping[spec.key] = '';
    }
  }

  return mapping;
}

/**
 * Parses European/Belgian and US numbers:
 * "€ 1.250,50" -> 1250.5, "1250,50" -> 1250.5, "45.200" (when km) -> 45200, "1250.50" -> 1250.5
 */
export function parseFlexibleNumber(raw: unknown, isIntegerKm = false): number | null {
  if (isEmptyCell(raw)) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  let str = String(raw ?? '')
    .trim()
    .replace(/[€$£\s\u00A0\u200B-\u200D\uFEFF]/g, '')
    .replace(/km$/i, '')
    .replace(/kwh$/i, '')
    .replace(/l$/i, '');

  if (!str) return null;

  // Accounting negative format: (125,50) -> -125,50
  if (/^\([^()]+\)$/.test(str)) {
    str = '-' + str.slice(1, -1);
  }

  // Handle integer kilometer readings like "45.200" or "45,200"
  if (isIntegerKm && /^\d{1,3}([.,]\d{3})+$/.test(str)) {
    const cleaned = str.replace(/[.,]/g, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }

  const lastComma = str.lastIndexOf(',');
  const lastDot = str.lastIndexOf('.');

  let normalized = str;
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // European: 1.234,56
      normalized = str.replace(/\./g, '').replace(',', '.');
    } else {
      // US: 1,234.56
      normalized = str.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    // Only comma: e.g. 1250,50
    normalized = str.replace(',', '.');
  } else if (lastDot !== -1) {
    // Only dot: check if thousands separator like 1.250 (3 digits after dot and no other decimal)
    if (/^-?\d{1,3}(\.\d{3})+$/.test(str)) {
      normalized = str.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parses YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, and Excel numeric serial dates.
 */
export function parseFlexibleDate(raw: unknown): string | null {
  if (isEmptyCell(raw)) return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // Excel serial date number (e.g. 45321)
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }

  const str = String(raw ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!str) return null;

  // Numeric string Excel serial date
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const serial = Number(str);
    if (serial > 20000 && serial < 80000) {
      const parsed = XLSX.SSF.parse_date_code(serial);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // European DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const euMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (euMatch) {
    const d = Number(euMatch[1]);
    const m = Number(euMatch[2]);
    let y = Number(euMatch[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

export function matchIncomeCategory(raw: unknown, fallback: IncomeCategory = 'diverse'): IncomeCategory {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (s.includes('loon') || s.includes('salaris') || s.includes('wedde') || s.includes('vakantiegeld')) return 'loon';
  if (s.includes('pensioen')) return 'pensioen';
  if (s.includes('onderhoud') || s.includes('alimentat')) return 'onderhoudsgeld';
  if (s.includes('kinder') || s.includes('groeipakket') || s.includes('uitker')) return 'uitkering_kinderbijslag';
  if (s.includes('dividend') || s.includes('rente') || s.includes('coupon')) return 'dividend_rente';
  if (s.includes('seizoen') || s.includes('vakantieverhuur')) return 'seizoensverhuur';
  if (s.includes('huur')) return 'huur';
  if (s.includes('zonnepan') || s.includes('energie') || s.includes('injectie')) return 'energie';
  if (s.includes('garage') || s.includes('parking')) return 'parking_garage';
  if (s.includes('premie') || s.includes('subsidie') || s.includes('terugbetal')) return 'subsidie_premie';
  if (s.includes('divers')) return 'diverse';
  return fallback;
}

export function matchExpenseCategory(raw: unknown, fallback: ExpenseCategory = 'overig'): ExpenseCategory {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (s.includes('gas') || s.includes('aardgas') || s.includes('mazout')) return 'gas';
  if (s.includes('elektr') || s.includes('stroom') || s.includes('energie')) return 'elektriciteit';
  if (s.includes('water')) return 'water';
  if (s.includes('internet') || s.includes('telecom') || s.includes('gsm') || s.includes('tv')) {
    return 'internet_telecom';
  }
  if (s.includes('verzeker') || s.includes('polis') || s.includes('omnium') || s.includes('ba')) {
    return 'verzekering';
  }
  if (s.includes('rijbelast') || s.includes('verkeersbelast') || s.includes('wegentaks') || s.includes('biv')) {
    return 'rijbelasting';
  }
  if (s.includes('onderhoud') || s.includes('keuring') || s.includes('banden')) return 'onderhoud';
  if (s.includes('herstel') || s.includes('reparat') || s.includes('schade') || s.includes('garage')) {
    return 'herstelling';
  }
  if (s.includes('voorheffing') || s.includes('ki') || s.includes('belasting') || s.includes('taks')) {
    return 'belasting_ki';
  }
  return fallback;
}

export function matchSavingsReturnType(
  raw: unknown,
  fallback: SavingsReturnType = 'kwartaalrendement',
): SavingsReturnType {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (s.includes('jaar') || s.includes('afreken') || s.includes('annual')) return 'jaarafrekening';
  if (s.includes('stort') || s.includes('inleg') || s.includes('deposit')) return 'storting';
  if (s.includes('opnam') || s.includes('afhal') || s.includes('withdraw')) return 'opname';
  if (s.includes('kwart') || s.includes('q1') || s.includes('q2') || s.includes('q3') || s.includes('q4') || s.includes('rend')) {
    return 'kwartaalrendement';
  }
  return fallback;
}

function findEntityByName<T extends { id: string; name: string }>(
  list: T[],
  raw: unknown,
  extraMatcher?: (item: T, q: string) => boolean,
): T | undefined {
  if (isEmptyCell(raw)) return undefined;
  const q = String(raw ?? '').trim().toLowerCase();
  if (!q) return undefined;
  return (
    list.find((item) => item.name.toLowerCase() === q) ||
    list.find((item) => item.name.toLowerCase().includes(q) || q.includes(item.name.toLowerCase())) ||
    (extraMatcher ? list.find((item) => extraMatcher(item, q)) : undefined)
  );
}

export type ValidatedRowStatus = 'valid' | 'empty' | 'invalid';

export interface ValidatedRow<T> {
  rowNumber: number;
  valid: boolean;
  status: ValidatedRowStatus;
  error?: string;
  data?: T;
  summary: string;
}

export interface ValidationContext {
  persons: Person[];
  properties: Property[];
  savingsProducts: SavingsProduct[];
  vehicles: Vehicle[];
  defaultPersonId: string;
  defaultIncomeCategory: IncomeCategory;
  defaultPropertyId: string;
  defaultSavingsProductId: string;
  defaultVehicleId: string;
  defaultExpenseCategory: ExpenseCategory;
  defaultReturnType: SavingsReturnType;
}

export function validateIncomeRows(
  rows: Record<string, unknown>[],
  mapping: Record<string, string>,
  ctx: ValidationContext,
  rowNumbers?: number[],
): ValidatedRow<IncomeEntryInput>[] {
  return rows.map((row, idx) => {
    const rowNumber = rowNumbers?.[idx] ?? idx + 2;
    const rawDate = mapping.date ? row[mapping.date] : '';
    const rawAmount = mapping.amount ? row[mapping.amount] : '';

    // Empty datum or bedrag cell is skipped neutrally, never flagged as invalid
    if (isEmptyCell(rawDate) || isEmptyCell(rawAmount)) {
      return { rowNumber, valid: false, status: 'empty', summary: 'Lege cel overgeslagen' };
    }

    const date = parseFlexibleDate(rawDate);
    const amount = parseFlexibleNumber(rawAmount);
    const rawSourceName = mapping.sourceName ? row[mapping.sourceName] : '';
    const trimmedSourceName = isEmptyCell(rawSourceName) ? '' : String(rawSourceName).trim();
    const rawNotes = mapping.notes ? row[mapping.notes] : '';
    const notes = isEmptyCell(rawNotes) ? '' : String(rawNotes).trim();

    const propRaw = mapping.property ? row[mapping.property] : '';
    const matchedProp = findEntityByName(ctx.properties, propRaw);
    const propertyId = matchedProp?.id || ctx.defaultPropertyId || '';

    const persRaw = mapping.person ? row[mapping.person] : '';
    const matchedPers = findEntityByName(ctx.persons, persRaw);
    const personId = matchedPers?.id || ctx.defaultPersonId || '';

    const rawCat = mapping.category ? row[mapping.category] : '';
    const catHint = !isEmptyCell(rawCat)
      ? rawCat
      : trimmedSourceName || (isSpecificColumnHeader(mapping.amount) ? mapping.amount : '');
    const category = matchIncomeCategory(
      catHint,
      propertyId ? 'huur' : ctx.defaultIncomeCategory,
    );

    const sourceName =
      trimmedSourceName ||
      (isSpecificColumnHeader(mapping.amount)
        ? mapping.amount.trim()
        : INCOME_CATEGORY_LABELS[category]);

    if (amount === 0) {
      return { rowNumber, valid: false, status: 'empty', summary: 'Bedrag € 0,00 overgeslagen' };
    }
    if (!date) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldige datum',
        summary: sourceName || String(rawDate),
      };
    }
    if (amount === null) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldig bedrag',
        summary: `${date} · ${sourceName}`,
      };
    }
    if (amount < 0) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Bedrag moet groter zijn dan 0',
        summary: `${date} · ${sourceName}`,
      };
    }

    const persName = personId
      ? ctx.persons.find((p) => p.id === personId)?.name || personId
      : 'Gezin';
    const propName = propertyId
      ? ctx.properties.find((p) => p.id === propertyId)?.name || propertyId
      : '';
    return {
      rowNumber,
      valid: true,
      status: 'valid',
      summary: `${date} · ${persName}${propName ? ` · ${propName}` : ''} · ${sourceName}`,
      data: {
        propertyId,
        personId,
        category,
        sourceId: '',
        sourceName,
        amount: Math.round(amount * 100) / 100,
        date,
        notes,
      },
    };
  });
}

export function validateSavingsRows(
  rows: Record<string, unknown>[],
  mapping: Record<string, string>,
  ctx: ValidationContext,
  rowNumbers?: number[],
): ValidatedRow<SavingsReturnInput>[] {
  // Track running balance per product when balanceAfter column is omitted
  const runningBalance = new Map<string, number>();
  ctx.savingsProducts.forEach((p) => runningBalance.set(p.id, p.initialBalance));

  // Pre-parse to sort chronologically when computing running balances
  const indexed = rows.map((row, idx) => ({
    row,
    rowNumber: rowNumbers?.[idx] ?? idx + 2,
    rawDate: mapping.date ? row[mapping.date] : '',
    date: parseFlexibleDate(mapping.date ? row[mapping.date] : ''),
  }));

  const sortedForCalc = [...indexed].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const resultByRowNum = new Map<number, ValidatedRow<SavingsReturnInput>>();

  for (const item of sortedForCalc) {
    const { row, rowNumber, rawDate, date } = item;
    const rawAmountCell = mapping.amount ? row[mapping.amount] : '';

    // Empty datum or bedrag cell is skipped neutrally, never flagged as invalid
    if (isEmptyCell(rawDate) || isEmptyCell(rawAmountCell)) {
      resultByRowNum.set(rowNumber, {
        rowNumber,
        valid: false,
        status: 'empty',
        summary: 'Lege cel overgeslagen',
      });
      continue;
    }

    const rawAmount = parseFlexibleNumber(rawAmountCell);
    const rawBalance = parseFlexibleNumber(mapping.balanceAfter ? row[mapping.balanceAfter] : '');
    const entryType = matchSavingsReturnType(
      mapping.entryType ? row[mapping.entryType] : '',
      ctx.defaultReturnType,
    );
    const rawNotes = mapping.notes ? row[mapping.notes] : '';
    const notes = isEmptyCell(rawNotes) ? '' : String(rawNotes).trim();
    const prodRaw = mapping.product ? row[mapping.product] : '';
    const matchedProd = findEntityByName(ctx.savingsProducts, prodRaw);
    const productId = matchedProd?.id || ctx.defaultSavingsProductId;

    if (!date) {
      resultByRowNum.set(rowNumber, {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldige datum',
        summary: String(rawDate),
      });
      continue;
    }
    if (rawAmount === null) {
      resultByRowNum.set(rowNumber, {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldig bedrag',
        summary: date,
      });
      continue;
    }
    if (!productId) {
      resultByRowNum.set(rowNumber, {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Geen spaarproduct gevonden (kies een standaard product)',
        summary: date,
      });
      continue;
    }

    const signedAmount =
      entryType === 'opname' ? -Math.abs(rawAmount) : Math.round(rawAmount * 100) / 100;

    const prevBal = runningBalance.get(productId) ?? 0;
    const balanceAfter =
      rawBalance !== null && rawBalance >= 0
        ? Math.round(rawBalance * 100) / 100
        : Math.max(0, Math.round((prevBal + signedAmount) * 100) / 100);
    runningBalance.set(productId, balanceAfter);

    const parsedYear = parseFlexibleNumber(mapping.year ? row[mapping.year] : '');
    const year =
      parsedYear && parsedYear >= 2000 && parsedYear <= 2100
        ? Math.round(parsedYear)
        : Number(date.slice(0, 4));

    let quarter = 0;
    if (entryType === 'kwartaalrendement') {
      const qRaw = String(mapping.quarter ? row[mapping.quarter] ?? '' : '').replace(/[^1-4]/g, '');
      quarter = qRaw ? Number(qRaw) : Math.ceil(Number(date.slice(5, 7)) / 3);
    }

    const prodName = ctx.savingsProducts.find((p) => p.id === productId)?.name || productId;
    resultByRowNum.set(rowNumber, {
      rowNumber,
      valid: true,
      status: 'valid',
      summary: `${date} · ${prodName} · ${entryType}`,
      data: {
        productId,
        entryType,
        year,
        quarter,
        date,
        amount: signedAmount,
        balanceAfter,
        notes,
      },
    });
  }

  return indexed.map((i) => resultByRowNum.get(i.rowNumber)!);
}

export function validateExpenseRows(
  rows: Record<string, unknown>[],
  mapping: Record<string, string>,
  ctx: ValidationContext,
  rowNumbers?: number[],
): ValidatedRow<ExpenseEntryInput>[] {
  return rows.map((row, idx) => {
    const rowNumber = rowNumbers?.[idx] ?? idx + 2;
    const rawDate = mapping.date ? row[mapping.date] : '';
    const rawAmount = mapping.amount ? row[mapping.amount] : '';

    // Empty datum or bedrag cell is skipped neutrally, never flagged as invalid
    if (isEmptyCell(rawDate) || isEmptyCell(rawAmount)) {
      return { rowNumber, valid: false, status: 'empty', summary: 'Lege cel overgeslagen' };
    }

    const date = parseFlexibleDate(rawDate);
    const amount = parseFlexibleNumber(rawAmount);
    const rawName = mapping.name ? row[mapping.name] : '';
    const trimmedName = isEmptyCell(rawName) ? '' : String(rawName).trim();
    const rawNotes = mapping.notes ? row[mapping.notes] : '';
    const notes = isEmptyCell(rawNotes) ? '' : String(rawNotes).trim();

    const rawCat = mapping.category ? row[mapping.category] : '';
    const catHint = !isEmptyCell(rawCat)
      ? rawCat
      : trimmedName || (isSpecificColumnHeader(mapping.amount) ? mapping.amount : '');
    const category = matchExpenseCategory(catHint, ctx.defaultExpenseCategory);

    const name =
      trimmedName ||
      (isSpecificColumnHeader(mapping.amount)
        ? mapping.amount.trim()
        : EXPENSE_CATEGORY_LABELS[category]);

    const propRaw = mapping.property ? row[mapping.property] : '';
    const matchedProp = findEntityByName(ctx.properties, propRaw);
    const propertyId = matchedProp?.id || ctx.defaultPropertyId;

    const vehRaw = mapping.vehicle ? row[mapping.vehicle] : '';
    const matchedVeh = findEntityByName(
      ctx.vehicles,
      vehRaw,
      (v, q) => v.licensePlate.toLowerCase() === q,
    );
    const vehicleId = matchedVeh?.id || ctx.defaultVehicleId;

    if (amount === 0) {
      return { rowNumber, valid: false, status: 'empty', summary: 'Bedrag € 0,00 overgeslagen' };
    }
    if (!date) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldige datum',
        summary: name || String(rawDate),
      };
    }
    if (amount === null) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldig bedrag',
        summary: `${date} · ${name}`,
      };
    }

    return {
      rowNumber,
      valid: true,
      status: 'valid',
      summary: `${date} · ${name} (${EXPENSE_CATEGORY_LABELS[category]})`,
      data: {
        definitionId: '',
        name,
        category,
        amount: Math.round(amount * 100) / 100,
        date,
        propertyId,
        vehicleId,
        notes,
      },
    };
  });
}

export function validateFuelRows(
  rows: Record<string, unknown>[],
  mapping: Record<string, string>,
  ctx: ValidationContext,
  rowNumbers?: number[],
): ValidatedRow<FuelLogInput>[] {
  return rows.map((row, idx) => {
    const rowNumber = rowNumbers?.[idx] ?? idx + 2;
    const rawDate = mapping.date ? row[mapping.date] : '';
    const rawAmount = mapping.amount ? row[mapping.amount] : '';
    const rawOdometer = mapping.odometer ? row[mapping.odometer] : '';

    // Empty datum or tankbedrag cell is skipped neutrally, never flagged as invalid
    if (isEmptyCell(rawDate) || isEmptyCell(rawAmount)) {
      return { rowNumber, valid: false, status: 'empty', summary: 'Lege cel overgeslagen' };
    }

    const date = parseFlexibleDate(rawDate);
    const odometerEmpty = isEmptyCell(rawOdometer);
    const odometerParsed = odometerEmpty ? 0 : parseFlexibleNumber(rawOdometer, true);
    const amountRaw = parseFlexibleNumber(rawAmount);
    const amount = amountRaw !== null ? Math.abs(amountRaw) : null;
    const liters = parseFlexibleNumber(mapping.liters ? row[mapping.liters] : '') ?? 0;
    const rawNotes = mapping.notes ? row[mapping.notes] : '';
    const notes = isEmptyCell(rawNotes) ? '' : String(rawNotes).trim();

    const vehRaw = mapping.vehicle ? row[mapping.vehicle] : '';
    const matchedVeh = findEntityByName(
      ctx.vehicles,
      vehRaw,
      (v, q) => v.licensePlate.toLowerCase() === q,
    );
    const vehicleId = matchedVeh?.id || ctx.defaultVehicleId;

    if (amount === 0) {
      return { rowNumber, valid: false, status: 'empty', summary: 'Bedrag € 0,00 overgeslagen' };
    }
    if (!date) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldige datum',
        summary: String(rawDate),
      };
    }
    if (odometerParsed === null || odometerParsed < 0) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldige kilometerstand',
        summary: date,
      };
    }
    if (amount === null || amount <= 0) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Ongeldig tankbedrag',
        summary: date,
      };
    }
    if (!vehicleId) {
      return {
        rowNumber,
        valid: false,
        status: 'invalid',
        error: 'Geen auto gevonden (kies een standaard auto)',
        summary: `${date}${odometerParsed > 0 ? ` · ${odometerParsed} km` : ''}`,
      };
    }

    const vehName = ctx.vehicles.find((v) => v.id === vehicleId)?.name || vehicleId;
    return {
      rowNumber,
      valid: true,
      status: 'valid',
      summary: `${date} · ${vehName}${odometerParsed > 0 ? ` · ${Math.round(odometerParsed)} km` : ''}`,
      data: {
        vehicleId,
        date,
        odometer: Math.round(odometerParsed),
        amount: Math.round(amount * 100) / 100,
        liters: Math.max(0, Math.round(liters * 100) / 100),
        notes,
      },
    };
  });
}

/**
 * Generates and downloads a ready-to-use Excel (.xlsx) or CSV (.csv) template
 * with realistic Dutch examples for any of the 4 historical data types.
 */
export function downloadImportTemplate(
  target: ImportTargetType,
  format: 'xlsx' | 'csv',
): void {
  const templates: Record<ImportTargetType, { filename: string; rows: Record<string, string | number>[] }> = {
    income: {
      filename: 'sjabloon_inkomsten',
      rows: [
        {
          Datum: '2025-01-28',
          Persoon: 'Persoon 1',
          Categorie: 'loon',
          Omschrijving: 'Nettoloon januari',
          Bedrag: 2850,
          Vastgoed: '',
          Notitie: 'Maandloon',
        },
        {
          Datum: '2025-01-28',
          Persoon: 'Persoon 2',
          Categorie: 'pensioen',
          Omschrijving: 'Maandelijks pensioen',
          Bedrag: 1950,
          Vastgoed: '',
          Notitie: '',
        },
        {
          Datum: '2025-02-01',
          Persoon: '',
          Categorie: 'huur',
          Omschrijving: 'Maandelijkse huur februari',
          Bedrag: 980,
          Vastgoed: 'Verhuurde woning',
          Notitie: 'Geïndexeerde huur',
        },
      ],
    },
    savings: {
      filename: 'sjabloon_spaarrendementen',
      rows: [
        {
          Datum: '2025-03-31',
          Spaarproduct: 'Gereglementeerd Spaarboekje',
          Type: 'kwartaalrendement',
          Jaar: 2025,
          Kwartaal: 1,
          Bedrag: 145.5,
          Saldo: 25145.5,
          Notitie: 'Kwartaalrente Q1',
        },
        {
          Datum: '2025-12-31',
          Spaarproduct: 'Gereglementeerd Spaarboekje',
          Type: 'jaarafrekening',
          Jaar: 2025,
          Kwartaal: 0,
          Bedrag: 410.0,
          Saldo: 25555.5,
          Notitie: 'Jaarafrekening + getrouwheidspremie',
        },
      ],
    },
    expenses: {
      filename: 'sjabloon_vaste_uitgaven',
      rows: [
        {
          Datum: '2025-01-15',
          Omschrijving: 'Gas & Elektriciteit voorschot',
          Categorie: 'elektriciteit',
          Bedrag: 195.0,
          Vastgoed: 'Hoofdwoning',
          Auto: '',
          Notitie: 'Maandelijks voorschot',
        },
        {
          Datum: '2025-03-10',
          Omschrijving: 'Jaarlijkse autoverzekering',
          Categorie: 'verzekering',
          Bedrag: 685.0,
          Vastgoed: '',
          Auto: 'Gezinswagen',
          Notitie: 'BA + kleine omnium',
        },
      ],
    },
    fuel: {
      filename: 'sjabloon_tankbeurten',
      rows: [
        {
          Datum: '2025-01-12',
          Auto: 'Gezinswagen',
          Kilometerstand: 42650,
          Bedrag: 78.4,
          Liters: 44.2,
          Notitie: 'Euro 95 volle tank',
        },
        {
          Datum: '2025-02-03',
          Auto: 'Gezinswagen',
          Kilometerstand: 43310,
          Bedrag: 81.1,
          Liters: 45.8,
          Notitie: 'Euro 95 volle tank',
        },
      ],
    },
  };

  const tpl = templates[target];
  const ws = XLSX.utils.json_to_sheet(tpl.rows);

  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws, { FS: ';' });
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${tpl.filename}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Historiek');
    XLSX.writeFile(wb, `${tpl.filename}.xlsx`);
  }
}

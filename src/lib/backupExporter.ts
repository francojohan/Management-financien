import * as XLSX from 'xlsx';
import {
  ASSET_CLASS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_FREQUENCY_LABELS,
  FREQUENCY_LABELS,
  FUEL_TYPE_LABELS,
  INCOME_CATEGORY_LABELS,
  PROPERTY_TYPE_LABELS,
  SAVINGS_RETURN_LABELS,
  SAVINGS_TYPE_LABELS,
  type ExpenseDefinition,
  type ExpenseEntry,
  type FuelLog,
  type IncomeCategory,
  type IncomeEntry,
  type IncomeSource,
  type Person,
  type Property,
  type SavingsProduct,
  type SavingsReturn,
  type Vehicle,
} from '../types/finance';

export interface BackupSnapshotData {
  persons: Person[];
  properties: Property[];
  incomeSources: IncomeSource[];
  incomeEntries: IncomeEntry[];
  savingsProducts: SavingsProduct[];
  savingsReturns: SavingsReturn[];
  expenseDefinitions: ExpenseDefinition[];
  expenseEntries: ExpenseEntry[];
  vehicles: Vehicle[];
  fuelLogs: FuelLog[];
}

function getLocalDateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function countBackupRecords(data: BackupSnapshotData): number {
  return (
    data.persons.length +
    data.properties.length +
    data.incomeSources.length +
    data.incomeEntries.length +
    data.savingsProducts.length +
    data.savingsReturns.length +
    data.expenseDefinitions.length +
    data.expenseEntries.length +
    data.vehicles.length +
    data.fuelLogs.length
  );
}

function buildSheetWithHeaders(
  headers: string[],
  rows: Record<string, string | number>[],
  colWidths: number[],
): XLSX.WorkSheet {
  const ws =
    rows.length > 0
      ? XLSX.utils.json_to_sheet(rows, { header: headers })
      : XLSX.utils.aoa_to_sheet([headers]);
  ws['!cols'] = colWidths.map((wch) => ({ wch }));
  return ws;
}

/**
 * Exports all workspace data in one click to a structured JSON backup file.
 */
export function exportBackupToJSON(
  data: BackupSnapshotData,
  accountEmail?: string | null,
): number {
  const totalRecords = countBackupRecords(data);
  const payload = {
    app: 'VermogenBeheer',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    account: accountEmail || '',
    currency: 'EUR',
    counts: {
      persons: data.persons.length,
      properties: data.properties.length,
      incomeSources: data.incomeSources.length,
      incomeEntries: data.incomeEntries.length,
      savingsProducts: data.savingsProducts.length,
      savingsReturns: data.savingsReturns.length,
      expenseDefinitions: data.expenseDefinitions.length,
      expenseEntries: data.expenseEntries.length,
      vehicles: data.vehicles.length,
      fuelLogs: data.fuelLogs.length,
      total: totalRecords,
    },
    data: {
      persons: data.persons,
      properties: data.properties,
      incomeSources: data.incomeSources,
      incomeEntries: data.incomeEntries,
      savingsProducts: data.savingsProducts,
      savingsReturns: data.savingsReturns,
      expenseDefinitions: data.expenseDefinitions,
      expenseEntries: data.expenseEntries,
      vehicles: data.vehicles,
      fuelLogs: data.fuelLogs,
    },
  };

  const jsonString = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `VermogenBeheer_Backup_${getLocalDateStamp()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return totalRecords;
}

/**
 * Exports all workspace data in one click to a multi-sheet Excel (.xlsx) workbook.
 */
export function exportBackupToExcel(data: BackupSnapshotData): number {
  const totalRecords = countBackupRecords(data);
  const dateStamp = getLocalDateStamp();

  const personNameById = new Map(data.persons.map((p) => [p.id, p.name]));
  const propertyNameById = new Map(data.properties.map((p) => [p.id, p.name]));
  const sourceById = new Map(data.incomeSources.map((s) => [s.id, s]));
  const savingsNameById = new Map(data.savingsProducts.map((p) => [p.id, p.name]));
  const vehicleNameById = new Map(data.vehicles.map((v) => [v.id, v.name]));

  const resolveIncomeCategory = (entry: IncomeEntry): IncomeCategory => {
    if (entry.category) return entry.category;
    const src = entry.sourceId ? sourceById.get(entry.sourceId) : undefined;
    if (src?.category) return src.category;
    return entry.propertyId ? 'huur' : 'diverse';
  };

  const totalPropertyValue = data.properties.reduce((s, p) => s + p.estimatedValue, 0);
  const totalSavingsBalance = data.savingsProducts.reduce((s, p) => s + p.currentBalance, 0);
  const totalIncomeAmount = data.incomeEntries.reduce((s, e) => s + e.amount, 0);
  const totalExpenseAmount = data.expenseEntries.reduce((s, e) => s + e.amount, 0);
  const totalFuelAmount = data.fuelLogs.reduce((s, f) => s + f.amount, 0);

  const wb = XLSX.utils.book_new();

  // 1. Overzicht
  const overviewHeaders = ['Onderdeel', 'Aantal rijen', 'Totaalbedrag (€)'];
  const overviewRows: Record<string, string | number>[] = [
    { Onderdeel: 'Back-up datum', 'Aantal rijen': dateStamp, 'Totaalbedrag (€)': '' },
    { Onderdeel: 'Gezinsleden', 'Aantal rijen': data.persons.length, 'Totaalbedrag (€)': '' },
    {
      Onderdeel: 'Vastgoed (geschatte waarde)',
      'Aantal rijen': data.properties.length,
      'Totaalbedrag (€)': Math.round(totalPropertyValue * 100) / 100,
    },
    {
      Onderdeel: 'Spaarproducten (huidig saldo)',
      'Aantal rijen': data.savingsProducts.length,
      'Totaalbedrag (€)': Math.round(totalSavingsBalance * 100) / 100,
    },
    {
      Onderdeel: 'Geboekte inkomsten',
      'Aantal rijen': data.incomeEntries.length,
      'Totaalbedrag (€)': Math.round(totalIncomeAmount * 100) / 100,
    },
    {
      Onderdeel: 'Terugkerende inkomstenbronnen',
      'Aantal rijen': data.incomeSources.length,
      'Totaalbedrag (€)': '',
    },
    {
      Onderdeel: 'Spaarrendementen & transacties',
      'Aantal rijen': data.savingsReturns.length,
      'Totaalbedrag (€)': '',
    },
    {
      Onderdeel: 'Geboekte vaste uitgaven',
      'Aantal rijen': data.expenseEntries.length,
      'Totaalbedrag (€)': Math.round(totalExpenseAmount * 100) / 100,
    },
    {
      Onderdeel: 'Vaste uitgavenprofielen',
      'Aantal rijen': data.expenseDefinitions.length,
      'Totaalbedrag (€)': '',
    },
    { Onderdeel: "Auto's", 'Aantal rijen': data.vehicles.length, 'Totaalbedrag (€)': '' },
    {
      Onderdeel: 'Tankbeurten',
      'Aantal rijen': data.fuelLogs.length,
      'Totaalbedrag (€)': Math.round(totalFuelAmount * 100) / 100,
    },
    { Onderdeel: 'Totaal aantal records', 'Aantal rijen': totalRecords, 'Totaalbedrag (€)': '' },
  ];
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(overviewHeaders, overviewRows, [34, 16, 20]),
    'Overzicht',
  );

  // 2. Gezinsleden
  const personHeaders = ['Naam', 'Rol', 'Notitie'];
  const personRows = data.persons.map((p) => ({
    Naam: p.name,
    Rol: p.role,
    Notitie: p.notes,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(personHeaders, personRows, [24, 22, 36]),
    'Gezinsleden',
  );

  // 3. Inkomsten
  const incomeHeaders = [
    'Datum',
    'Persoon',
    'Categorie',
    'Omschrijving',
    'Bedrag',
    'Vastgoed',
    'Notitie',
  ];
  const incomeRows = [...data.incomeEntries]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((e) => {
      const cat = resolveIncomeCategory(e);
      return {
        Datum: e.date,
        Persoon: e.personId ? personNameById.get(e.personId) || '' : 'Gezin',
        Categorie: INCOME_CATEGORY_LABELS[cat] || cat,
        Omschrijving: e.sourceName,
        Bedrag: e.amount,
        Vastgoed: e.propertyId ? propertyNameById.get(e.propertyId) || '' : '',
        Notitie: e.notes,
      };
    });
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(incomeHeaders, incomeRows, [14, 18, 24, 30, 14, 24, 32]),
    'Inkomsten',
  );

  // 4. Inkomstenbronnen
  const sourceHeaders = [
    'Naam',
    'Persoon',
    'Categorie',
    'Standaardbedrag',
    'Frequentie',
    'Vastgoed',
    'Actief',
    'Notitie',
  ];
  const sourceRows = data.incomeSources.map((s) => ({
    Naam: s.name,
    Persoon: s.personId ? personNameById.get(s.personId) || '' : 'Gezin',
    Categorie: INCOME_CATEGORY_LABELS[s.category] || s.category,
    Standaardbedrag: s.defaultAmount,
    Frequentie: FREQUENCY_LABELS[s.frequency] || s.frequency,
    Vastgoed: s.propertyId ? propertyNameById.get(s.propertyId) || '' : '',
    Actief: s.active ? 'Ja' : 'Nee',
    Notitie: s.notes,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(sourceHeaders, sourceRows, [28, 18, 24, 16, 16, 24, 10, 32]),
    'Inkomstenbronnen',
  );

  // 5. Vastgoed
  const propHeaders = [
    'Naam',
    'Type',
    'Adres',
    'Geschatte waarde',
    'Financieel regime',
    'Maandelijkse lening',
    'Notitie',
  ];
  const propRows = data.properties.map((p) => ({
    Naam: p.name,
    Type: PROPERTY_TYPE_LABELS[p.propertyType] || p.propertyType,
    Adres: p.address,
    'Geschatte waarde': p.estimatedValue,
    'Financieel regime': p.financialRegime,
    'Maandelijkse lening': p.monthlyMortgage,
    Notitie: p.notes,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(propHeaders, propRows, [24, 28, 30, 18, 28, 18, 34]),
    'Vastgoed',
  );

  // 6. Spaarproducten & Beleggingen
  const savProdHeaders = [
    'Naam',
    'Instelling',
    'Type',
    'Activaklasse',
    'ISIN',
    'Ticker',
    'Aantal stuks',
    'Aankoopwaarde (GAK)',
    'CAGR (%)',
    'Volatiliteit (%)',
    'TER (%)',
    'Startdatum',
    'Beginsaldo',
    'Huidig saldo',
    'Notitie',
  ];
  const savProdRows = data.savingsProducts.map((p) => ({
    Naam: p.name,
    Instelling: p.institution,
    Type: SAVINGS_TYPE_LABELS[p.productType] || p.productType,
    Activaklasse:
      p.productType === 'belegging' && p.assetClass
        ? ASSET_CLASS_LABELS[p.assetClass] || p.assetClass
        : '',
    ISIN: p.productType === 'belegging' ? p.isin || '' : '',
    Ticker: p.productType === 'belegging' ? p.ticker || '' : '',
    'Aantal stuks': p.productType === 'belegging' && p.shares ? p.shares : '',
    'Aankoopwaarde (GAK)': p.productType === 'belegging' && p.costBasis ? p.costBasis : '',
    'CAGR (%)': p.productType === 'belegging' && p.expectedReturnPct ? p.expectedReturnPct : '',
    'Volatiliteit (%)': p.productType === 'belegging' && p.volatilityPct ? p.volatilityPct : '',
    'TER (%)': p.productType === 'belegging' && p.terPct ? p.terPct : '',
    Startdatum: p.startDate,
    Beginsaldo: p.initialBalance,
    'Huidig saldo': p.currentBalance,
    Notitie: p.notes,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(savProdHeaders, savProdRows, [
      28, 22, 18, 16, 16, 14, 14, 18, 12, 14, 10, 14, 15, 15, 32,
    ]),
    'Spaarproducten',
  );

  // 7. Spaarrendementen
  const savRetHeaders = [
    'Datum',
    'Spaarproduct',
    'Type',
    'Jaar',
    'Kwartaal',
    'Bedrag',
    'Saldo',
    'Notitie',
  ];
  const savRetRows = [...data.savingsReturns]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((r) => ({
      Datum: r.date,
      Spaarproduct: savingsNameById.get(r.productId) || '',
      Type: SAVINGS_RETURN_LABELS[r.entryType] || r.entryType,
      Jaar: r.year,
      Kwartaal: r.quarter,
      Bedrag: r.amount,
      Saldo: r.balanceAfter,
      Notitie: r.notes,
    }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(savRetHeaders, savRetRows, [14, 28, 20, 10, 10, 14, 15, 32]),
    'Spaarrendementen',
  );

  // 8. Vaste uitgaven
  const expHeaders = [
    'Datum',
    'Omschrijving',
    'Categorie',
    'Bedrag',
    'Vastgoed',
    'Auto',
    'Notitie',
  ];
  const expRows = [...data.expenseEntries]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((e) => ({
      Datum: e.date,
      Omschrijving: e.name,
      Categorie: EXPENSE_CATEGORY_LABELS[e.category] || e.category,
      Bedrag: e.amount,
      Vastgoed: e.propertyId ? propertyNameById.get(e.propertyId) || '' : '',
      Auto: e.vehicleId ? vehicleNameById.get(e.vehicleId) || '' : '',
      Notitie: e.notes,
    }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(expHeaders, expRows, [14, 30, 24, 14, 24, 22, 32]),
    'Vaste uitgaven',
  );

  // 9. Uitgavenprofielen
  const expDefHeaders = [
    'Naam',
    'Categorie',
    'Richtbedrag',
    'Frequentie',
    'Vastgoed',
    'Auto',
    'Actief',
    'Notitie',
  ];
  const expDefRows = data.expenseDefinitions.map((d) => ({
    Naam: d.name,
    Categorie: EXPENSE_CATEGORY_LABELS[d.category] || d.category,
    Richtbedrag: d.defaultAmount,
    Frequentie: EXPENSE_FREQUENCY_LABELS[d.frequency] || d.frequency,
    Vastgoed: d.propertyId ? propertyNameById.get(d.propertyId) || '' : '',
    Auto: d.vehicleId ? vehicleNameById.get(d.vehicleId) || '' : '',
    Actief: d.active ? 'Ja' : 'Nee',
    Notitie: d.notes,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(expDefHeaders, expDefRows, [28, 24, 14, 20, 24, 22, 10, 32]),
    'Uitgavenprofielen',
  );

  // 10. Auto's
  const vehHeaders = [
    'Naam',
    'Nummerplaat',
    'Brandstof',
    'Startkilometerstand',
    'Aankoopjaar',
    'Notitie',
  ];
  const vehRows = data.vehicles.map((v) => ({
    Naam: v.name,
    Nummerplaat: v.licensePlate,
    Brandstof: FUEL_TYPE_LABELS[v.fuelType] || v.fuelType,
    Startkilometerstand: v.initialOdometer,
    Aankoopjaar: v.purchaseYear,
    Notitie: v.notes,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(vehHeaders, vehRows, [24, 16, 16, 20, 14, 32]),
    "Auto's",
  );

  // 11. Tankbeurten
  const fuelHeaders = ['Datum', 'Auto', 'Kilometerstand', 'Bedrag', 'Liters', 'Notitie'];
  const fuelRows = [...data.fuelLogs]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((f) => ({
      Datum: f.date,
      Auto: vehicleNameById.get(f.vehicleId) || '',
      Kilometerstand: f.odometer,
      Bedrag: f.amount,
      Liters: f.liters,
      Notitie: f.notes,
    }));
  XLSX.utils.book_append_sheet(
    wb,
    buildSheetWithHeaders(fuelHeaders, fuelRows, [14, 24, 16, 14, 12, 32]),
    'Tankbeurten',
  );

  XLSX.writeFile(wb, `VermogenBeheer_Backup_${dateStamp}.xlsx`);
  return totalRecords;
}

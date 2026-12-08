import { createContext, useContext } from 'react';
import type { ActualBudgetParseResult } from '../types/actualBudget';
import type {
  ExpenseCategory,
  ExpenseDefinition,
  ExpenseEntry,
  ExpenseFrequency,
  Frequency,
  FuelLog,
  FuelType,
  IncomeCategory,
  IncomeEntry,
  IncomeSource,
  Person,
  Property,
  PropertyType,
  SavingsProduct,
  SavingsProductType,
  SavingsReturn,
  SavingsReturnType,
  UserProfile,
  Vehicle,
} from '../types/finance';

export type AuthMode = 'firebase' | 'standalone';

export interface AppUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  username?: string;
}

export interface PersonInput {
  name: string;
  role: string;
  notes: string;
}

export interface PropertyInput {
  name: string;
  propertyType: PropertyType;
  address: string;
  estimatedValue: number;
  financialRegime: string;
  monthlyMortgage: number;
  mySharePct?: number;
  notes: string;
}

export interface IncomeSourceInput {
  propertyId: string;
  personId?: string;
  name: string;
  category: IncomeCategory;
  defaultAmount: number;
  frequency: Frequency;
  active: boolean;
  notes: string;
}

export interface IncomeEntryInput {
  propertyId: string;
  personId?: string;
  category?: IncomeCategory;
  sourceId: string;
  sourceName: string;
  amount: number;
  date: string;
  notes: string;
}

export interface SavingsProductInput {
  name: string;
  institution: string;
  productType: SavingsProductType;
  initialBalance: number;
  currentBalance: number;
  startDate: string;
  notes: string;
  ticker?: string;
  shares?: number;
  lastPrice?: number;
  priceCurrency?: string;
  lastPriceUpdatedAt?: string;
}

export interface SavingsReturnInput {
  productId: string;
  entryType: SavingsReturnType;
  year: number;
  quarter: number;
  date: string;
  amount: number;
  balanceAfter: number;
  notes: string;
  updateProductBalance?: boolean;
}

export interface ExpenseDefinitionInput {
  name: string;
  category: ExpenseCategory;
  defaultAmount: number;
  frequency: ExpenseFrequency;
  propertyId: string;
  vehicleId: string;
  active: boolean;
  mySharePct?: number;
  notes: string;
}

export interface ExpenseEntryInput {
  definitionId: string;
  name: string;
  category: ExpenseCategory;
  amount: number;
  date: string;
  propertyId: string;
  vehicleId: string;
  notes: string;
}

export interface VehicleInput {
  name: string;
  licensePlate: string;
  fuelType: FuelType;
  initialOdometer: number;
  purchaseYear: number;
  notes: string;
}

export interface FuelLogInput {
  vehicleId: string;
  date: string;
  odometer: number;
  amount: number;
  liters: number;
  notes: string;
}

export interface FinanceContextValue {
  authMode: AuthMode;
  isStandaloneOnly: boolean;
  setAuthMode: (mode: AuthMode) => void;
  standaloneHasAccounts: boolean | null;
  user: AppUser | null;
  authReady: boolean;
  dataLoading: boolean;
  profile: UserProfile | null;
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
  toastMessage: string | null;
  showToast: (msg: string) => void;
  signInWithGoogle: () => Promise<void>;
  loginWithPassword: (username: string, password: string) => Promise<void>;
  registerAccount: (username: string, displayName: string, password: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  signOut: () => Promise<void>;
  initializeWorkspace: (mode: 'three_properties' | 'with_templates' | 'empty') => Promise<void>;
  restoreBackupFromJSON: (backup: unknown, mode?: 'replace' | 'merge') => Promise<number>;
  // Persons
  addPerson: (input: PersonInput) => Promise<void>;
  updatePerson: (id: string, input: PersonInput) => Promise<void>;
  deletePerson: (id: string) => Promise<void>;
  // Properties
  addProperty: (input: PropertyInput) => Promise<void>;
  updateProperty: (id: string, input: PropertyInput) => Promise<void>;
  deleteProperty: (id: string) => Promise<void>;
  // Income Sources & Entries
  addIncomeSource: (input: IncomeSourceInput) => Promise<void>;
  updateIncomeSource: (id: string, input: IncomeSourceInput) => Promise<void>;
  deleteIncomeSource: (id: string) => Promise<void>;
  addIncomeEntry: (input: IncomeEntryInput) => Promise<void>;
  updateIncomeEntry: (id: string, input: IncomeEntryInput) => Promise<void>;
  bookMultipleIncomeEntries: (entries: IncomeEntryInput[]) => Promise<void>;
  deleteIncomeEntry: (id: string) => Promise<void>;
  // Savings Products & Returns
  addSavingsProduct: (input: SavingsProductInput) => Promise<void>;
  updateSavingsProduct: (id: string, input: SavingsProductInput) => Promise<void>;
  deleteSavingsProduct: (id: string) => Promise<void>;
  addSavingsReturn: (input: SavingsReturnInput) => Promise<void>;
  updateSavingsReturn: (id: string, input: SavingsReturnInput) => Promise<void>;
  deleteSavingsReturn: (id: string) => Promise<void>;
  // Expense Definitions & Entries
  addExpenseDefinition: (input: ExpenseDefinitionInput) => Promise<void>;
  updateExpenseDefinition: (id: string, input: ExpenseDefinitionInput) => Promise<void>;
  deleteExpenseDefinition: (id: string) => Promise<void>;
  addExpenseEntry: (input: ExpenseEntryInput) => Promise<void>;
  updateExpenseEntry: (id: string, input: ExpenseEntryInput) => Promise<void>;
  deleteExpenseEntry: (id: string) => Promise<void>;
  // Vehicles & Fuel Logs
  addVehicle: (input: VehicleInput) => Promise<void>;
  updateVehicle: (id: string, input: VehicleInput) => Promise<void>;
  deleteVehicle: (id: string) => Promise<void>;
  addFuelLog: (input: FuelLogInput) => Promise<void>;
  updateFuelLog: (id: string, input: FuelLogInput) => Promise<void>;
  deleteFuelLog: (id: string) => Promise<void>;
  // Bulk Historical Import (Excel / CSV)
  importIncomeEntries: (entries: IncomeEntryInput[]) => Promise<void>;
  importSavingsReturns: (entries: SavingsReturnInput[], updateBalances: boolean) => Promise<void>;
  importExpenseEntries: (entries: ExpenseEntryInput[]) => Promise<void>;
  importFuelLogs: (entries: FuelLogInput[]) => Promise<void>;
  parseActualBudgetZip: (file: File) => Promise<ActualBudgetParseResult>;
  resetWorkspace: () => Promise<void>;
  refreshWorkspace?: () => Promise<void>;
  setHousingMode?: (mode: 'renting' | 'owning' | 'both') => Promise<void>;
  setPartnerMode?: (enabled: boolean) => Promise<void>;
}

export const FinanceContext = createContext<FinanceContextValue | null>(null);

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) {
    throw new Error('useFinance moet gebruikt worden binnen FinanceProvider');
  }
  return ctx;
}

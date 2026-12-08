import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ActualBudgetParseResult } from '../types/actualBudget';
import type {
  ExpenseDefinition,
  ExpenseEntry,
  FuelLog,
  IncomeEntry,
  IncomeSource,
  Person,
  Property,
  SavingsProduct,
  SavingsReturn,
  UserProfile,
  Vehicle,
} from '../types/finance';
import {
  FinanceContext,
  type AppUser,
  type AuthMode,
  type ExpenseDefinitionInput,
  type ExpenseEntryInput,
  type FinanceContextValue,
  type FuelLogInput,
  type IncomeEntryInput,
  type IncomeSourceInput,
  type PersonInput,
  type PropertyInput,
  type SavingsProductInput,
  type SavingsReturnInput,
  type VehicleInput,
} from './FinanceTypes';

interface WorkspaceResponse {
  profile: UserProfile;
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

interface StandaloneProviderProps {
  children: React.ReactNode;
  isStandaloneOnly: boolean;
  setAuthMode: (mode: AuthMode) => void;
}

export function StandaloneFinanceProvider({
  children,
  isStandaloneOnly,
  setAuthMode,
}: StandaloneProviderProps) {
  // Bearer session token lives strictly in React memory (never localStorage/sessionStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [user, setUser] = useState<AppUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [standaloneHasAccounts, setStandaloneHasAccounts] = useState<boolean | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [persons, setPersons] = useState<Person[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [incomeSources, setIncomeSources] = useState<IncomeSource[]>([]);
  const [incomeEntries, setIncomeEntries] = useState<IncomeEntry[]>([]);
  const [savingsProducts, setSavingsProducts] = useState<SavingsProduct[]>([]);
  const [savingsReturns, setSavingsReturns] = useState<SavingsReturn[]>([]);
  const [expenseDefinitions, setExpenseDefinitions] = useState<ExpenseDefinition[]>([]);
  const [expenseEntries, setExpenseEntries] = useState<ExpenseEntry[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [fuelLogs, setFuelLogs] = useState<FuelLog[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 3400);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const clearWorkspaceState = useCallback(() => {
    setProfile(null);
    setPersons([]);
    setProperties([]);
    setIncomeSources([]);
    setIncomeEntries([]);
    setSavingsProducts([]);
    setSavingsReturns([]);
    setExpenseDefinitions([]);
    setExpenseEntries([]);
    setVehicles([]);
    setFuelLogs([]);
  }, []);

  const applyWorkspace = useCallback((ws: WorkspaceResponse) => {
    setProfile(ws.profile);
    setPersons(ws.persons);
    setProperties(ws.properties);
    setIncomeSources(ws.incomeSources);
    setIncomeEntries(ws.incomeEntries);
    setSavingsProducts(ws.savingsProducts);
    setSavingsReturns(ws.savingsReturns);
    setExpenseDefinitions(ws.expenseDefinitions);
    setExpenseEntries(ws.expenseEntries);
    setVehicles(ws.vehicles);
    setFuelLogs(ws.fuelLogs);
  }, []);

  const apiRequest = useCallback(
    async <T,>(url: string, options: RequestInit = {}, tokenOverride?: string): Promise<T> => {
      const token = tokenOverride ?? sessionToken;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(options.headers as Record<string, string> | undefined),
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(url, { ...options, headers, credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setSessionToken(null);
        setUser(null);
        clearWorkspaceState();
      }
      if (!res.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : 'Serverfout opgetreden.');
      }
      return data as T;
    },
    [sessionToken, clearWorkspaceState],
  );

  const loadWorkspace = useCallback(
    async (token?: string) => {
      setDataLoading(true);
      try {
        const ws = await apiRequest<WorkspaceResponse>('/api/workspace', { method: 'GET' }, token);
        applyWorkspace(ws);
      } finally {
        setDataLoading(false);
      }
    },
    [apiRequest, applyWorkspace],
  );

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
      if (res.ok) {
        const data = (await res.json()) as { hasAccounts: boolean };
        const hasAccounts = Boolean(data.hasAccounts);
        setStandaloneHasAccounts(hasAccounts);
        if (hasAccounts) {
          const meRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
          if (meRes.ok) {
            const meData = (await meRes.json()) as {
              account: { id: string; username: string; displayName: string };
            };
            setUser({
              uid: meData.account.id,
              email: `${meData.account.username}@lokaal`,
              displayName: meData.account.displayName,
              username: meData.account.username,
            });
            await loadWorkspace();
          }
        }
      } else {
        setStandaloneHasAccounts(false);
      }
    } catch {
      setStandaloneHasAccounts(false);
    } finally {
      setAuthReady(true);
    }
  }, [loadWorkspace]);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const loginWithPassword = useCallback(
    async (username: string, password: string) => {
      const res = await apiRequest<{
        token: string;
        account: { id: string; username: string; displayName: string };
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setSessionToken(res.token);
      setUser({
        uid: res.account.id,
        displayName: res.account.displayName,
        email: `@${res.account.username}`,
        username: res.account.username,
      });
      setStandaloneHasAccounts(true);
      await loadWorkspace(res.token);
      showToast(`Aangemeld als ${res.account.displayName}`);
    },
    [apiRequest, loadWorkspace, showToast],
  );

  const registerAccount = useCallback(
    async (username: string, displayName: string, password: string) => {
      const res = await apiRequest<{
        token: string;
        account: { id: string; username: string; displayName: string };
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ username, displayName, password }),
      });
      setSessionToken(res.token);
      setUser({
        uid: res.account.id,
        displayName: res.account.displayName,
        email: `@${res.account.username}`,
        username: res.account.username,
      });
      setStandaloneHasAccounts(true);
      await loadWorkspace(res.token);
      showToast(`Account "${res.account.displayName}" aangemaakt met eigen database`);
    },
    [apiRequest, loadWorkspace, showToast],
  );

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const res = await apiRequest<{ token: string; ok: boolean }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setSessionToken(res.token);
      showToast('Wachtwoord succesvol gewijzigd');
    },
    [apiRequest, showToast],
  );

  const signOut = useCallback(async () => {
    try {
      if (sessionToken) {
        await apiRequest('/api/auth/logout', { method: 'POST' });
      }
    } catch {
      // Ignore network errors on sign out
    } finally {
      setSessionToken(null);
      setUser(null);
      clearWorkspaceState();
      void refreshAuthStatus();
    }
  }, [sessionToken, apiRequest, clearWorkspaceState, refreshAuthStatus]);

  const signInWithGoogle = useCallback(async () => {
    throw new Error('Google-aanmelding is uitgeschakeld in standalone modus.');
  }, []);

  const initializeWorkspace = useCallback(
    async (mode: 'three_properties' | 'with_templates' | 'empty') => {
      const ws = await apiRequest<WorkspaceResponse>('/api/workspace/initialize', {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      applyWorkspace(ws);
      showToast('Werkruimte geïnitialiseerd');
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const restoreBackupFromJSON = useCallback(
    async (backup: unknown, mode: 'replace' | 'merge' = 'replace'): Promise<number> => {
      const res = await apiRequest<{ importedCount: number; workspace: WorkspaceResponse }>(
        '/api/workspace/restore-json',
        {
          method: 'POST',
          body: JSON.stringify({ backup, mode }),
        },
      );
      applyWorkspace(res.workspace);
      showToast(`JSON back-up hersteld (${res.importedCount} gegevens)`);
      return res.importedCount;
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const resetWorkspace = useCallback(async () => {
    const ws = await apiRequest<WorkspaceResponse>('/api/workspace/reset', {
      method: 'POST',
    });
    applyWorkspace(ws);
    showToast('Alle financiële gegevens in dit account zijn gewist.');
  }, [apiRequest, applyWorkspace, showToast]);

  const setHousingMode = useCallback(
    async (mode: 'renting' | 'owning' | 'both') => {
      const ws = await apiRequest<WorkspaceResponse>('/api/workspace/profile', {
        method: 'PUT',
        body: JSON.stringify({ housingMode: mode }),
      });
      applyWorkspace(ws);
      showToast(
        mode === 'renting'
          ? 'Woonmodus ingesteld op: Huurder'
          : mode === 'owning'
            ? 'Woonmodus ingesteld op: Eigenaar'
            : 'Woonmodus ingesteld op: Huur & Eigendom',
      );
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const setPartnerMode = useCallback(
    async (enabled: boolean) => {
      const ws = await apiRequest<WorkspaceResponse>('/api/workspace/profile', {
        method: 'PUT',
        body: JSON.stringify({ partnerMode: enabled }),
      });
      applyWorkspace(ws);
      showToast(
        enabled ? 'Huishouden: Met partner' : 'Huishouden: Alleen',
      );
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const mutateAdd = useCallback(
    async (collection: string, body: unknown, toast: string) => {
      const ws = await apiRequest<WorkspaceResponse>(`/api/workspace/items/${collection}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      applyWorkspace(ws);
      showToast(toast);
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const mutateUpdate = useCallback(
    async (collection: string, id: string, body: unknown, toast: string) => {
      const ws = await apiRequest<WorkspaceResponse>(
        `/api/workspace/items/${collection}/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      );
      applyWorkspace(ws);
      showToast(toast);
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const mutateDelete = useCallback(
    async (collection: string, id: string, toast: string) => {
      const ws = await apiRequest<WorkspaceResponse>(
        `/api/workspace/items/${collection}/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
      applyWorkspace(ws);
      showToast(toast);
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const mutateBulk = useCallback(
    async (collection: string, entries: unknown[], toast: string, updateBalances = false) => {
      const ws = await apiRequest<WorkspaceResponse>(`/api/workspace/bulk/${collection}`, {
        method: 'POST',
        body: JSON.stringify({ entries, updateBalances }),
      });
      applyWorkspace(ws);
      showToast(toast);
    },
    [apiRequest, applyWorkspace, showToast],
  );

  const value: FinanceContextValue = useMemo(
    () => ({
      authMode: 'standalone',
      isStandaloneOnly,
      setAuthMode,
      standaloneHasAccounts,
      user,
      authReady,
      dataLoading,
      profile,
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
      toastMessage,
      showToast,
      signInWithGoogle,
      loginWithPassword,
      registerAccount,
      changePassword,
      signOut,
      initializeWorkspace,
      restoreBackupFromJSON,
      resetWorkspace,
      refreshWorkspace: () => loadWorkspace(),
      setHousingMode,
      setPartnerMode,
      // Persons
      addPerson: (input: PersonInput) => mutateAdd('persons', input, 'Persoon toegevoegd'),
      updatePerson: (id: string, input: PersonInput) =>
        mutateUpdate('persons', id, input, 'Persoon bijgewerkt'),
      deletePerson: (id: string) => mutateDelete('persons', id, 'Persoon verwijderd'),
      // Properties
      addProperty: (input: PropertyInput) => mutateAdd('properties', input, 'Vastgoed toegevoegd'),
      updateProperty: (id: string, input: PropertyInput) =>
        mutateUpdate('properties', id, input, 'Vastgoed bijgewerkt'),
      deleteProperty: (id: string) => mutateDelete('properties', id, 'Vastgoed verwijderd'),
      // Income Sources & Entries
      addIncomeSource: (input: IncomeSourceInput) =>
        mutateAdd('incomeSources', input, 'Inkomstenbron toegevoegd'),
      updateIncomeSource: (id: string, input: IncomeSourceInput) =>
        mutateUpdate('incomeSources', id, input, 'Inkomstenbron bijgewerkt'),
      deleteIncomeSource: (id: string) =>
        mutateDelete('incomeSources', id, 'Inkomstenbron verwijderd'),
      addIncomeEntry: (input: IncomeEntryInput) =>
        mutateAdd('incomeEntries', input, 'Inkomst geboekt'),
      updateIncomeEntry: (id: string, input: IncomeEntryInput) =>
        mutateUpdate('incomeEntries', id, input, 'Inkomst bijgewerkt'),
      bookMultipleIncomeEntries: (entries: IncomeEntryInput[]) =>
        mutateBulk('incomeEntries', entries, `${entries.length} inkomsten geboekt`),
      deleteIncomeEntry: (id: string) => mutateDelete('incomeEntries', id, 'Inkomst verwijderd'),
      // Savings
      addSavingsProduct: (input: SavingsProductInput) =>
        mutateAdd('savingsProducts', input, 'Spaarproduct toegevoegd'),
      updateSavingsProduct: (id: string, input: SavingsProductInput) =>
        mutateUpdate('savingsProducts', id, input, 'Spaarproduct bijgewerkt'),
      deleteSavingsProduct: (id: string) =>
        mutateDelete('savingsProducts', id, 'Spaarproduct verwijderd'),
      addSavingsReturn: (input: SavingsReturnInput) =>
        mutateAdd('savingsReturns', input, 'Spaarboeking opgeslagen'),
      updateSavingsReturn: (id: string, input: SavingsReturnInput) =>
        mutateUpdate('savingsReturns', id, input, 'Spaarboeking bijgewerkt'),
      deleteSavingsReturn: (id: string) =>
        mutateDelete('savingsReturns', id, 'Spaarboeking verwijderd'),
      // Expenses
      addExpenseDefinition: (input: ExpenseDefinitionInput) =>
        mutateAdd('expenseDefinitions', input, 'Vaste uitgave-profiel toegevoegd'),
      updateExpenseDefinition: (id: string, input: ExpenseDefinitionInput) =>
        mutateUpdate('expenseDefinitions', id, input, 'Uitgave-profiel bijgewerkt'),
      deleteExpenseDefinition: (id: string) =>
        mutateDelete('expenseDefinitions', id, 'Uitgave-profiel verwijderd'),
      addExpenseEntry: (input: ExpenseEntryInput) =>
        mutateAdd('expenseEntries', input, 'Uitgave geboekt'),
      updateExpenseEntry: (id: string, input: ExpenseEntryInput) =>
        mutateUpdate('expenseEntries', id, input, 'Uitgave bijgewerkt'),
      deleteExpenseEntry: (id: string) => mutateDelete('expenseEntries', id, 'Uitgave verwijderd'),
      // Vehicles & Fuel
      addVehicle: (input: VehicleInput) => mutateAdd('vehicles', input, 'Auto toegevoegd'),
      updateVehicle: (id: string, input: VehicleInput) =>
        mutateUpdate('vehicles', id, input, 'Auto bijgewerkt'),
      deleteVehicle: (id: string) => mutateDelete('vehicles', id, 'Auto verwijderd'),
      addFuelLog: (input: FuelLogInput) => mutateAdd('fuelLogs', input, 'Tankbeurt geboekt'),
      updateFuelLog: (id: string, input: FuelLogInput) =>
        mutateUpdate('fuelLogs', id, input, 'Tankbeurt bijgewerkt'),
      deleteFuelLog: (id: string) => mutateDelete('fuelLogs', id, 'Tankbeurt verwijderd'),
      // Bulk Import
      importIncomeEntries: (entries: IncomeEntryInput[]) =>
        mutateBulk('incomeEntries', entries, `${entries.length} inkomsten geïmporteerd`),
      importSavingsReturns: (entries: SavingsReturnInput[], updateBalances: boolean) =>
        mutateBulk(
          'savingsReturns',
          entries,
          `${entries.length} spaarboekingen geïmporteerd`,
          updateBalances,
        ),
      importExpenseEntries: (entries: ExpenseEntryInput[]) =>
        mutateBulk('expenseEntries', entries, `${entries.length} uitgaven geïmporteerd`),
      importFuelLogs: (entries: FuelLogInput[]) =>
        mutateBulk('fuelLogs', entries, `${entries.length} tankbeurten geïmporteerd`),
      parseActualBudgetZip: async (file: File) => {
        const buffer = await file.arrayBuffer();
        return apiRequest<ActualBudgetParseResult>('/api/import/actual-budget', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: buffer,
        });
      },
    }),
    [
      isStandaloneOnly,
      setAuthMode,
      standaloneHasAccounts,
      user,
      authReady,
      dataLoading,
      profile,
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
      toastMessage,
      showToast,
      signInWithGoogle,
      loginWithPassword,
      registerAccount,
      changePassword,
      signOut,
      initializeWorkspace,
      restoreBackupFromJSON,
      resetWorkspace,
      loadWorkspace,
      setHousingMode,
      setPartnerMode,
      mutateAdd,
      mutateUpdate,
      mutateDelete,
      mutateBulk,
      apiRequest,
    ],
  );

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
}

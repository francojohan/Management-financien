import React, { useState } from 'react';
import {
  Activity,
  Building2,
  Car,
  FileJson,
  FileSpreadsheet,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Wallet,
  X,
} from 'lucide-react';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import { AiContextInsightCard } from './components/AiContextInsightCard';
import { AnalysisView } from './components/AnalysisView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExpensesView } from './components/ExpensesView';
import { ImportView } from './components/ImportView';
import { IncomesView } from './components/IncomesView';
import { LoginScreen } from './components/LoginScreen';
import { Modal } from './components/Modal';
import { PropertiesView } from './components/PropertiesView';
import { SavingsView } from './components/SavingsView';
import { VehiclesView } from './components/VehiclesView';
import { FinanceProvider, useFinance } from './context/FinanceContext';
import { exportBackupToExcel, exportBackupToJSON } from './lib/backupExporter';
import type { AppSection, HousingMode } from './types/finance';

interface NavGroup {
  title: string;
  items: { id: AppSection; label: string; icon: React.ComponentType<{ className?: string }> }[];
}

function getNavGroups(housingMode: HousingMode): NavGroup[] {
  const housingLabel =
    housingMode === 'renting'
      ? 'Huurwoning'
      : housingMode === 'owning'
        ? 'Vastgoed'
        : 'Wonen & Vastgoed';
  return [
    {
      title: 'Overzicht',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'analyse', label: 'Analyse & Prognose', icon: Activity },
      ],
    },
    {
      title: 'Geldstroom & Bezit',
      items: [
        { id: 'inkomsten', label: 'Inkomsten', icon: Wallet },
        { id: 'sparen', label: 'Spaarproducten', icon: Landmark },
        { id: 'uitgaven', label: 'Vaste uitgaven', icon: Receipt },
        { id: 'vastgoed', label: housingLabel, icon: Building2 },
        { id: 'autos', label: "Auto's", icon: Car },
      ],
    },
    {
      title: 'Beheer',
      items: [{ id: 'import', label: 'Import & Back-up', icon: FileSpreadsheet }],
    },
  ];
}

function WorkspaceShell() {
  const {
    authMode,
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
    changePassword,
    signOut,
    setHousingMode,
    setPartnerMode,
  } = useFinance();
  const housingMode: HousingMode = profile?.housingMode ?? 'both';
  const partnerMode = Boolean(profile?.partnerMode);
  const navGroups = getNavGroups(housingMode);
  const [section, setSection] = useState<AppSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiFollowUpPrompt, setAiFollowUpPrompt] = useState<string | null>(null);

  // Password change modal (standalone local accounts)
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);

  const openPasswordModal = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPwdError(null);
    setPwdModalOpen(true);
    setMobileMenuOpen(false);
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    if (newPassword.length < 8) {
      setPwdError('Het nieuwe wachtwoord moet minstens 8 tekens bevatten.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwdError('De nieuwe wachtwoorden komen niet overeen.');
      return;
    }
    setPwdSaving(true);
    try {
      await changePassword(currentPassword, newPassword);
      setPwdModalOpen(false);
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'Wachtwoord wijzigen mislukt.');
    } finally {
      setPwdSaving(false);
    }
  };

  const handleBackupExcel = () => {
    const count = exportBackupToExcel({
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
    });
    showToast(`Excel back-up gedownload (${count} gegevens)`);
  };

  const handleBackupJSON = () => {
    const count = exportBackupToJSON(
      {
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
      },
      user?.email,
    );
    showToast(`JSON back-up gedownload (${count} gegevens)`);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm text-slate-500">Gegevens worden geladen...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  const allNavItems = navGroups.flatMap((g) => g.items);
  const currentNav = allNavItems.find((n) => n.id === section) || allNavItems[0];

  const handleSelectSection = (next: AppSection) => {
    setSection(next);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span className="text-lg font-bold tracking-tight text-slate-900 font-[var(--font-display)] whitespace-nowrap shrink-0">
            VermogenBeheer
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-4 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSection(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          {setHousingMode && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Woonmodus
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'renting', label: 'Huurder' },
                    { id: 'owning', label: 'Eigenaar' },
                    { id: 'both', label: 'Beide' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void setHousingMode(m.id)}
                    className={`py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                      housingMode === m.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {setPartnerMode && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Huishouden
              </div>
              <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 rounded-lg">
                {(
                  [
                    { enabled: false, label: 'Alleen' },
                    { enabled: true, label: 'Met partner' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => void setPartnerMode(opt.enabled)}
                    className={`py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                      partnerMode === opt.enabled
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <p className="text-xs font-medium text-slate-900 truncate">
              {user.displayName || 'Gebruiker'}
            </p>
            <p className="text-xs text-slate-500 truncate mt-0.5">{user.email}</p>
          </div>
          {authMode === 'standalone' && (
            <button
              type="button"
              onClick={openPasswordModal}
              className="mt-3 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Wachtwoord wijzigen
            </button>
          )}
          <button
            type="button"
            onClick={signOut}
            className="mt-2 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Afmelden
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-slate-950/40"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-64 h-full bg-white border-r border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-bold text-slate-900 font-[var(--font-display)]">
                VermogenBeheer
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Menu sluiten"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-4 overflow-y-auto">
              {navGroups.map((group) => (
                <div key={group.title} className="space-y-1">
                  <div className="px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {group.title}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectSection(item.id)}
                        className={`w-full flex items-center gap-3 px-3.5 py-2 text-sm font-medium rounded-lg transition-colors ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <p className="text-xs font-medium text-slate-900 truncate">
                {user.displayName || user.email}
              </p>
              {authMode === 'standalone' && (
                <button
                  type="button"
                  onClick={openPasswordModal}
                  className="mt-2.5 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Wachtwoord wijzigen
                </button>
              )}
              <button
                type="button"
                onClick={signOut}
                className="mt-2 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                <LogOut className="w-3.5 h-3.5" />
                Afmelden
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigatie"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline">VermogenBeheer</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 truncate">{currentNav.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={dataLoading}
              onClick={handleBackupExcel}
              title="Download volledige back-up als Excel-bestand (.xlsx)"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Back-up Excel</span>
              <span className="sm:hidden">Excel</span>
            </button>
            <button
              type="button"
              disabled={dataLoading}
              onClick={handleBackupJSON}
              title="Download volledige back-up als JSON-bestand (.json)"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Back-up JSON</span>
              <span className="sm:hidden">JSON</span>
            </button>
            {section !== 'dashboard' && (
              <button
                type="button"
                onClick={() => setSection('dashboard')}
                className="hidden md:inline-flex px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Naar dashboard
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 lg:py-8 max-w-[1360px] w-full mx-auto">
          {dataLoading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse"
                  />
                ))}
              </div>
              <div className="h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
            </div>
          ) : (
            <>
              <AiContextInsightCard
                activeSection={section}
                onAskFollowUp={(prompt) => {
                  setAiFollowUpPrompt(prompt);
                  setAiDrawerOpen(true);
                }}
              />
              {section === 'dashboard' && <DashboardView onNavigate={setSection} />}
              {section === 'inkomsten' && <IncomesView />}
              {section === 'vastgoed' && <PropertiesView />}
              {section === 'sparen' && <SavingsView />}
              {section === 'uitgaven' && <ExpensesView />}
              {section === 'autos' && <VehiclesView />}
              {section === 'analyse' && <AnalysisView />}
              {section === 'import' && <ImportView />}
            </>
          )}
        </main>
      </div>

      <AiAssistantDrawer
        activeSection={section}
        onNavigate={setSection}
        externalOpen={aiDrawerOpen}
        onExternalOpenChange={setAiDrawerOpen}
        externalPrompt={aiFollowUpPrompt}
        onExternalPromptHandled={() => setAiFollowUpPrompt(null)}
      />

      {/* Change Password Modal (Standalone accounts) */}
      <Modal
        open={pwdModalOpen}
        onClose={() => setPwdModalOpen(false)}
        title="Wachtwoord wijzigen"
      >
        <form onSubmit={handleChangePasswordSubmit} className="space-y-4">
          {pwdError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {pwdError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Huidig wachtwoord
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nieuw wachtwoord (minstens 8 tekens)
            </label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Bevestig nieuw wachtwoord
            </label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPwdModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={pwdSaving}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {pwdSaving ? 'Opslaan...' : 'Wachtwoord opslaan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Transient Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FinanceProvider>
        <WorkspaceShell />
      </FinanceProvider>
    </ErrorBoundary>
  );
}

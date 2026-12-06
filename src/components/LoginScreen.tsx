import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Car,
  Database,
  Landmark,
  Lock,
  Receipt,
  UserPlus,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';

export function LoginScreen() {
  const {
    authMode,
    isStandaloneOnly,
    setAuthMode,
    standaloneHasAccounts,
    signInWithGoogle,
    loginWithPassword,
    registerAccount,
  } = useFinance();

  const [standaloneTab, setStandaloneTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // On first launch with no local accounts yet, pre-suggest the initial "Johan" account
  useEffect(() => {
    if (authMode === 'standalone' && standaloneHasAccounts === false) {
      setStandaloneTab('register');
      setUsername((prev) => prev || 'johan');
      setDisplayName((prev) => prev || 'Johan');
    } else if (authMode === 'standalone' && standaloneHasAccounts === true) {
      setStandaloneTab('login');
    }
  }, [authMode, standaloneHasAccounts]);

  const handleGoogleLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Aanmelden mislukt. Controleer of pop-ups zijn toegestaan.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleStandaloneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (standaloneTab === 'register') {
      if (password.length < 8) {
        setError('Kies een wachtwoord van minstens 8 tekens.');
        return;
      }
      if (password !== confirmPassword) {
        setError('De ingevoerde wachtwoorden komen niet overeen.');
        return;
      }
    }

    setLoading(true);
    try {
      if (standaloneTab === 'login') {
        await loginWithPassword(username, password);
      } else {
        await registerAccount(username, displayName.trim() || username.trim(), password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Aanmelden mislukt.');
    } finally {
      setLoading(false);
    }
  };

  const switchStandaloneTab = (next: 'login' | 'register') => {
    setStandaloneTab(next);
    setError(null);
    setPassword('');
    setConfirmPassword('');
    if (next === 'register' && standaloneHasAccounts === true) {
      setUsername('');
      setDisplayName('');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <header className="px-6 lg:px-12 py-6 border-b border-slate-200 bg-white flex items-center justify-between gap-4">
        <span className="text-lg font-bold tracking-tight text-slate-900 font-[var(--font-display)]">
          VermogenBeheer
        </span>
        {isStandaloneOnly && (
          <span className="text-xs font-medium text-slate-500">
            Standalone NAS · Lokale databases
          </span>
        )}
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight">
              Eén helder overzicht voor vastgoed, sparen, vaste kosten en uw wagenpark.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Beheer uw woningen, gezinsinkomsten, spaarproducten, vaste kosten en autokosten in
              alle privacy.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="flex items-start gap-3">
                <Building2 className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Vastgoed & inkomsten</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Aparte financiële regeling per woning en inkomsten per persoon.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Landmark className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Sparen & vermogensgroei</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Kwartaalrendement, jaarafrekening en vermogensgrafiek over periodes.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Receipt className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Vaste uitgaven</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Gas, elektriciteit, verzekering, maandelijkse reservering en teruggaves.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Car className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Autokosten per km & jaar</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tankbeurten met kilometerstand gecombineerd met vaste autokosten.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white border border-slate-200 rounded-xl p-7 sm:p-8 space-y-5">
              {/* Mode selector only shown when running inside Google AI Studio (hidden in standalone NAS Docker) */}
              {!isStandaloneOnly && (
                <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-lg gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setAuthMode('firebase');
                    }}
                    className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      authMode === 'firebase'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Google / Firebase
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setAuthMode('standalone');
                    }}
                    className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      authMode === 'standalone'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Lokale accounts (NAS)
                  </button>
                </div>
              )}

              {authMode === 'firebase' && !isStandaloneOnly ? (
                <div>
                  <h2 className="text-xl font-semibold text-slate-900">
                    Aanmelden met Google
                  </h2>
                  <p className="text-sm text-slate-500 mt-2 leading-relaxed">
                    Originele Google AI Studio & Firebase-versie met uw bestaande opgeslagen
                    gegevens.
                  </p>

                  {error && (
                    <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                      {error}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={loading}
                    className="mt-6 w-full inline-flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <span>{loading ? 'Bezig met aanmelden...' : 'Doorgaan met Google'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <p className="text-xs text-slate-400 mt-5 leading-relaxed">
                    Alleen u heeft toegang tot uw ingevoerde woningen, rekeningen en uitgaven.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-slate-900">
                        {standaloneTab === 'login'
                          ? 'Aanmelden op uw account'
                          : standaloneHasAccounts === false
                            ? 'Eerste account aanmaken'
                            : 'Nieuw account aanmaken'}
                      </h2>
                      <p className="text-xs text-slate-500 mt-1">
                        {standaloneTab === 'login'
                          ? 'Elk account opent uitsluitend zijn eigen beveiligde database.'
                          : standaloneHasAccounts === false
                            ? 'Stel uw eerste account (Johan) in met een zelfgekozen wachtwoord.'
                            : 'Maak een afzonderlijk account aan met eigen wachtwoord en aparte database.'}
                      </p>
                    </div>
                  </div>

                  {/* Login vs Register tabs */}
                  <div className="flex border-b border-slate-200 gap-4">
                    <button
                      type="button"
                      onClick={() => switchStandaloneTab('login')}
                      className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                        standaloneTab === 'login'
                          ? 'border-slate-900 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Aanmelden
                    </button>
                    <button
                      type="button"
                      onClick={() => switchStandaloneTab('register')}
                      className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                        standaloneTab === 'register'
                          ? 'border-slate-900 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Nieuw account
                    </button>
                  </div>

                  {error && (
                    <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                      {error}
                    </div>
                  )}

                  <form onSubmit={handleStandaloneSubmit} className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Gebruikersnaam
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="bijv. johan"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                    </div>

                    {standaloneTab === 'register' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Naam van het account
                        </label>
                        <input
                          type="text"
                          required
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="bijv. Johan"
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Wachtwoord {standaloneTab === 'register' ? '(minstens 8 tekens)' : ''}
                      </label>
                      <input
                        type="password"
                        required
                        minLength={standaloneTab === 'register' ? 8 : 1}
                        autoComplete={
                          standaloneTab === 'login' ? 'current-password' : 'new-password'
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                      />
                    </div>

                    {standaloneTab === 'register' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Bevestig wachtwoord
                        </label>
                        <input
                          type="password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <span>
                        {loading
                          ? 'Bezig...'
                          : standaloneTab === 'login'
                            ? 'Aanmelden'
                            : 'Account met eigen database aanmaken'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>

                  <div className="flex items-start gap-2.5 pt-2 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                    <Database className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <span>
                      Volledige scheiding: ieder account krijgt een eigen afzonderlijk
                      SQLite-databasebestand en heeft geen toegang tot gegevens van andere
                      accounts.
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      <footer className="px-6 lg:px-12 py-4 border-t border-slate-200 bg-white text-xs text-slate-500">
        VermogenBeheer · Persoonlijk financieel overzicht
      </footer>
    </div>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Link2,
  RefreshCw,
  Settings,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { formatEUR } from '../lib/formatters';

interface LubePreview {
  preview: {
    vehicles: Array<{
      lubeId: number;
      name: string;
      licensePlate: string;
      fuelType: string;
      currentOdometer: number;
    }>;
    fuelLogs: Array<{ lubeVehicleId: number; totalCost: number }>;
    carExpenses: Array<{ lubeVehicleId: number; amount: number; category: string }>;
  };
  counts: {
    vehicles: number;
    fuelLogs: number;
    carExpenses: number;
  };
}

export function LubeLoggerSyncCard() {
  const { authMode, refreshWorkspace, showToast } = useFinance();
  const [expanded, setExpanded] = useState(false);
  const [showSettings, setShowSettings] = useState(true);
  const [baseUrl, setBaseUrl] = useState('');
  const [savedUrl, setSavedUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);

  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LubePreview | null>(null);
  const [selectedVehicleIds, setSelectedVehicleIds] = useState<Set<number>>(new Set());
  const [syncResult, setSyncResult] = useState<string | null>(null);

  useEffect(() => {
    if (authMode !== 'standalone') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/lubelogger/settings', { credentials: 'same-origin' });
        if (!res.ok) return;
        const data = (await res.json()) as { baseUrl?: string; hasApiKey?: boolean };
        if (cancelled) return;
        if (data.baseUrl) {
          setBaseUrl(data.baseUrl);
          setSavedUrl(data.baseUrl);
          setShowSettings(false);
        }
        setHasApiKey(Boolean(data.hasApiKey));
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authMode]);

  const fetchPreview = useCallback(async () => {
    setError(null);
    setSyncResult(null);
    setLoading(true);
    try {
      const prevRes = await fetch('/api/lubelogger/sync', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'preview' }),
      });
      const prevData = (await prevRes.json().catch(() => ({}))) as LubePreview & { error?: string };
      if (!prevRes.ok) {
        throw new Error(prevData.error || 'Kon geen gegevens ophalen uit LubeLogger.');
      }
      setPreview(prevData);
      setSelectedVehicleIds(new Set(prevData.preview.vehicles.map((v) => v.lubeId)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verbinding met LubeLogger mislukt.');
    } finally {
      setLoading(false);
    }
  }, []);

  if (authMode !== 'standalone') {
    return null;
  }

  const saveAndPreview = async (e: React.FormEvent, clearApiKey = false) => {
    e.preventDefault();
    setError(null);
    setSyncResult(null);
    setLoading(true);
    try {
      const saveRes = await fetch('/api/lubelogger/settings', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl, apiKey, clearApiKey }),
      });
      const saveData = (await saveRes.json().catch(() => ({}))) as {
        baseUrl?: string;
        hasApiKey?: boolean;
        error?: string;
      };
      if (!saveRes.ok) {
        throw new Error(saveData.error || 'Kon LubeLogger-instellingen niet opslaan.');
      }
      setSavedUrl(saveData.baseUrl || '');
      setHasApiKey(Boolean(saveData.hasApiKey));
      setApiKey('');
      setShowSettings(false);
      showToast('LubeLogger-instellingen opgeslagen');

      if (saveData.baseUrl && !clearApiKey) {
        await fetchPreview();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verbinding met LubeLogger mislukt.');
      setLoading(false);
    }
  };

  const handleImportSync = async () => {
    if (selectedVehicleIds.size === 0) {
      setError('Selecteer minstens één voertuig om te synchroniseren.');
      return;
    }
    setError(null);
    setSyncResult(null);
    setSyncing(true);
    try {
      const res = await fetch('/api/lubelogger/sync', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'import',
          vehicleIds: Array.from(selectedVehicleIds),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        addedVehicles?: number;
        addedFuelLogs?: number;
        addedExpenses?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Synchronisatie met LubeLogger mislukt.');
      }
      await refreshWorkspace?.();
      const msg = `LubeLogger gesynchroniseerd: ${data.addedVehicles ?? 0} nieuwe voertuigen, ${data.addedFuelLogs ?? 0} nieuwe tankbeurten en ${data.addedExpenses ?? 0} nieuwe autokosten (onderhoud, herstelling, rijbelasting).`;
      setSyncResult(msg);
      showToast('LubeLogger-gegevens geïmporteerd');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Synchronisatie mislukt.');
    } finally {
      setSyncing(false);
    }
  };

  const selectedFuelLogs =
    preview?.preview.fuelLogs.filter((f) => selectedVehicleIds.has(f.lubeVehicleId)) ?? [];
  const selectedCarExpenses =
    preview?.preview.carExpenses.filter((c) => selectedVehicleIds.has(c.lubeVehicleId)) ?? [];

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Wrench className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">LubeLogger-koppeling</span>
              {savedUrl && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium">
                  Opgeslagen{hasApiKey ? ' • API-sleutel actief' : ''}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500">
              Importeer voertuigen, tankbeurten, onderhoud, herstellingen en rijbelasting rechtstreeks
              via de LubeLogger API.
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
        >
          <Link2 className="w-3.5 h-3.5" />
          <span>{expanded ? 'Verbergen' : savedUrl ? 'Synchroniseren' : 'Koppelen'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {expanded && (
        <div className="pt-3 border-t border-slate-100 space-y-3">
          {savedUrl && !showSettings && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <div className="text-slate-700">
                Verbonden met <strong className="text-slate-900">{savedUrl}</strong>{' '}
                {hasApiKey && <span className="text-slate-500">(API-sleutel opgeslagen)</span>}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                >
                  <Settings className="w-3 h-3" />
                  Instellingen wijzigen
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void fetchPreview()}
                  className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                  {loading ? 'Ophalen...' : 'Haal gegevens op'}
                </button>
              </div>
            </div>
          )}

          {showSettings && (
            <form onSubmit={(e) => void saveAndPreview(e, false)} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  LubeLogger URL
                </label>
                <input
                  type="url"
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="http://192.168.1.50:8080"
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    API-sleutel (X-Api-Key)
                  </label>
                  {hasApiKey && (
                    <button
                      type="button"
                      onClick={(e) => void saveAndPreview(e, true)}
                      className="text-[10px] text-red-600 hover:underline"
                    >
                      Sleutel wissen
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={hasApiKey ? '•••••• (opgeslagen — leeg laten om te behouden)' : 'Optioneel'}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex gap-2">
                {savedUrl && (
                  <button
                    type="button"
                    onClick={() => setShowSettings(false)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Annuleren
                  </button>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  {loading ? 'Ophalen...' : 'Opslaan & voorbeeld ophalen'}
                </button>
              </div>
            </form>
          )}

          {error && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {syncResult && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{syncResult}</span>
            </div>
          )}

          {preview && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-700">
                  Geselecteerd: <strong>{selectedVehicleIds.size}</strong> van{' '}
                  {preview.counts.vehicles} voertuig(en) •{' '}
                  <strong>{selectedFuelLogs.length}</strong> tankbeurten (
                  {formatEUR(
                    selectedFuelLogs.reduce((s, f) => s + f.totalCost, 0),
                    0,
                  )}
                  ) • <strong>{selectedCarExpenses.length}</strong> autokosten (
                  {formatEUR(
                    selectedCarExpenses.reduce((s, c) => s + c.amount, 0),
                    0,
                  )}
                  ).
                </div>
                <button
                  type="button"
                  disabled={syncing || selectedVehicleIds.size === 0}
                  onClick={() => void handleImportSync()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {syncing ? 'Synchroniseren...' : 'Synchroniseer geselecteerde'}
                </button>
              </div>
              {preview.preview.vehicles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {preview.preview.vehicles.map((v) => {
                    const checked = selectedVehicleIds.has(v.lubeId);
                    const fuelCount = preview.preview.fuelLogs.filter(
                      (f) => f.lubeVehicleId === v.lubeId,
                    ).length;
                    const expCount = preview.preview.carExpenses.filter(
                      (c) => c.lubeVehicleId === v.lubeId,
                    ).length;
                    return (
                      <label
                        key={v.lubeId}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] cursor-pointer ${
                          checked
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-950'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedVehicleIds((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(v.lubeId);
                              else next.delete(v.lubeId);
                              return next;
                            });
                          }}
                          className="rounded border-slate-300"
                        />
                        <strong>{v.name}</strong>
                        {v.licensePlate ? ` (${v.licensePlate})` : ''} • {v.currentOdometer} km •{' '}
                        {fuelCount} tank / {expCount} kosten
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

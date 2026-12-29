import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  UserX,
  Users,
  Wrench,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { Modal } from './Modal';

type AdminTab = 'overview' | 'backups' | 'users' | 'maintenance';

interface AdminOverview {
  version: string;
  nodeVersion: string;
  uptimeSeconds: number;
  db: {
    ok: boolean;
    accountsDbVersion: number;
    expectedAccountsDbVersion: number;
    expectedAccountDbVersion: number;
    accountCount: number;
    accountDbFiles: number;
    outdatedAccountDbs: number;
  };
  activeSessions: number;
  backupCount: number;
  dataDirSizeBytes: number;
  backupsDirSizeBytes: number;
  settings: {
    allowRegistration: boolean;
    allowRegistrationSource: 'database' | 'env' | 'default';
    aiRequireAuth: boolean;
    cookieSecure: string;
    sessionTtlHours: number;
  };
}

interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  isAdmin: boolean;
  disabled: boolean;
  lastLoginAt: string;
  createdAt: string;
  dbExists: boolean;
  dbSizeBytes: number;
}

interface AdminBackup {
  name: string;
  totalSizeBytes: number;
  manifest: {
    app: string;
    appVersion: string;
    reason: string;
    createdAt: string;
    files: Array<{ relativePath: string; sizeBytes: number; schemaVersion: number }>;
  };
}

interface AuditLogEntry {
  id: number;
  actorUsername: string;
  action: string;
  target: string;
  details: string;
  createdAt: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}u ${m}m`;
  if (h > 0) return `${h}u ${m}m`;
  return `${m}m ${s % 60}s`;
}

function formatDateTime(iso: string): string {
  if (!iso) return 'Nog nooit';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('nl-BE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function adminFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> | undefined),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : 'Beheeractie mislukt.');
  }
  return data as T;
}

export function AdminView() {
  const { user, showToast, refreshWorkspace } = useFinance();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [backups, setBackups] = useState<AdminBackup[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);

  const [backupReason, setBackupReason] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [integrityReport, setIntegrityReport] = useState<{
    ok: boolean;
    results: Array<{ file: string; ok: boolean; detail: string; schemaVersion: number }>;
  } | null>(null);

  // Restore modal
  const [restoreTarget, setRestoreTarget] = useState<AdminBackup | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // Create user modal
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserIsAdmin, setNewUserIsAdmin] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | null>(null);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);

  // Delete user modal
  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null);
  const [deleteAdminPassword, setDeleteAdminPassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, us, bk, lg] = await Promise.all([
        adminFetch<AdminOverview>('/api/admin/overview'),
        adminFetch<{ users: AdminUser[] }>('/api/admin/users'),
        adminFetch<{ backups: AdminBackup[] }>('/api/admin/backups'),
        adminFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-log?limit=80'),
      ]);
      setOverview(ov);
      setUsers(us.users);
      setBackups(bk.backups);
      setLogs(lg.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kon beheergegevens niet laden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleRegistration = async () => {
    if (!overview) return;
    const next = !overview.settings.allowRegistration;
    setBusyAction('reg');
    try {
      await adminFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ allowRegistration: next }),
      });
      showToast(next ? 'Registraties ingeschakeld' : 'Registraties uitgeschakeld');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Instelling wijzigen mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBackup = async () => {
    setBusyAction('backup');
    try {
      const res = await adminFetch<{ name: string }>('/api/admin/backups', {
        method: 'POST',
        body: JSON.stringify({ reason: backupReason.trim() || 'admin-ui' }),
      });
      setBackupReason('');
      showToast(`Back-up aangemaakt: ${res.name}`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Back-up maken mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyBackup = async (name: string) => {
    setBusyAction(`verify:${name}`);
    try {
      const res = await adminFetch<{ ok: boolean; errors: string[] }>('/api/admin/backups/verify', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      showToast(res.ok ? `Back-up "${name}" is geldig en intact` : `Verificatie fout: ${res.errors.join(', ')}`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Verificatie mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteBackup = async (name: string) => {
    setBusyAction(`delbk:${name}`);
    try {
      await adminFetch(`/api/admin/backups/${encodeURIComponent(name)}`, { method: 'DELETE' });
      showToast(`Back-up "${name}" verwijderd`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Verwijderen mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreTarget) return;
    setRestoreError(null);
    setBusyAction('restore');
    try {
      const res = await adminFetch<{ restoredCount: number; safetyBackup: string | null }>(
        '/api/admin/backups/restore',
        {
          method: 'POST',
          body: JSON.stringify({
            name: restoreTarget.name,
            confirmText: restoreConfirmText.trim(),
            adminPassword: restorePassword,
          }),
        },
      );
      setRestoreTarget(null);
      setRestoreConfirmText('');
      setRestorePassword('');
      showToast(`Herstel voltooid (${res.restoredCount} bestanden). Rollback-kopie opgeslagen.`);
      await loadAll();
      await refreshWorkspace();
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Herstellen mislukt.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateUserError(null);
    setBusyAction('create-user');
    try {
      await adminFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName,
          password: newUserPassword,
          isAdmin: newUserIsAdmin,
        }),
      });
      setCreateUserOpen(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewUserPassword('');
      setNewUserIsAdmin(false);
      showToast('Nieuw account aangemaakt');
      await loadAll();
    } catch (err) {
      setCreateUserError(err instanceof Error ? err.message : 'Account aanmaken mislukt.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleUserAdmin = async (u: AdminUser) => {
    setBusyAction(`role:${u.id}`);
    try {
      await adminFetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isAdmin: !u.isAdmin }),
      });
      showToast(`${u.username} is nu ${!u.isAdmin ? 'beheerder' : 'standaardgebruiker'}`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Rol wijzigen mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleUserDisabled = async (u: AdminUser) => {
    setBusyAction(`disable:${u.id}`);
    try {
      await adminFetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ disabled: !u.disabled }),
      });
      showToast(`${u.username} is ${!u.disabled ? 'uitgeschakeld' : 'weer geactiveerd'}`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Status wijzigen mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeUserSessions = async (u: AdminUser) => {
    setBusyAction(`revoke:${u.id}`);
    try {
      const res = await adminFetch<{ revokedCount: number }>(
        `/api/admin/users/${encodeURIComponent(u.id)}/revoke-sessions`,
        { method: 'POST' },
      );
      showToast(`${res.revokedCount} sessie(s) ingetrokken voor ${u.username}`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sessies intrekken mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError(null);
    setBusyAction('reset-pw');
    try {
      await adminFetch(`/api/admin/users/${encodeURIComponent(resetTarget.id)}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPasswordValue }),
      });
      showToast(`Wachtwoord gereset voor ${resetTarget.username}`);
      setResetTarget(null);
      setResetPasswordValue('');
      await loadAll();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Wachtwoord resetten mislukt.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setDeleteError(null);
    setBusyAction('delete-user');
    try {
      await adminFetch(`/api/admin/users/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ adminPassword: deleteAdminPassword }),
      });
      showToast(`Account "${deleteTarget.username}" verwijderd (veiligheidskopie opgeslagen)`);
      setDeleteTarget(null);
      setDeleteAdminPassword('');
      await loadAll();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Verwijderen mislukt.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMaintenance = async (kind: 'migrate' | 'checkpoint' | 'integrity') => {
    setBusyAction(kind);
    try {
      if (kind === 'integrity') {
        const report = await adminFetch<{
          ok: boolean;
          results: Array<{ file: string; ok: boolean; detail: string; schemaVersion: number }>;
        }>('/api/admin/maintenance/integrity', { method: 'POST' });
        setIntegrityReport(report);
        showToast(report.ok ? 'Alle databases zijn intact (OK)' : 'Integriteitsprobleem gevonden!');
      } else if (kind === 'migrate') {
        await adminFetch('/api/admin/maintenance/migrate', { method: 'POST' });
        showToast('Databasemigraties gecontroleerd / uitgevoerd');
      } else {
        await adminFetch('/api/admin/maintenance/checkpoint', { method: 'POST' });
        showToast('WAL checkpoints succesvol uitgevoerd');
      }
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Onderhoudsactie mislukt');
    } finally {
      setBusyAction(null);
    }
  };

  const tabs: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'overview', label: 'Overzicht', icon: Activity },
    { id: 'backups', label: 'Back-ups & Herstel', icon: HardDrive },
    { id: 'users', label: 'Gebruikers', icon: Users },
    { id: 'maintenance', label: 'Onderhoud & Logboek', icon: Wrench },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Shield className="w-5 h-5 text-slate-800" />
            Beheer &amp; Herstelconsole
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Beheer systeemstatus, geverifieerde back-ups, accounts en onderhoud zonder SSH.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Vernieuwen
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 bg-white border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Overview Tab */}
      {tab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Systeemstatus</p>
              <p
                className={`text-lg font-bold mt-1 flex items-center gap-1.5 ${
                  overview.db.ok ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                {overview.db.ok ? 'Gezond (OK)' : 'Aandacht vereist'}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                v{overview.version} · Node {overview.nodeVersion}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Schema &amp; Databases</p>
              <p className="text-lg font-bold text-slate-900 mt-1">
                accounts v{overview.db.accountsDbVersion}/{overview.db.expectedAccountsDbVersion}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {overview.db.accountDbFiles} account-DB&apos;s (verwacht schema v{overview.db.expectedAccountDbVersion})
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Actieve sessies &amp; Uptime</p>
              <p className="text-lg font-bold text-slate-900 mt-1">
                {overview.activeSessions} sessie{overview.activeSessions === 1 ? '' : 's'}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Uptime: {formatUptime(overview.uptimeSeconds)} · TTL {overview.settings.sessionTtlHours}u
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Opslag &amp; Back-ups</p>
              <p className="text-lg font-bold text-slate-900 mt-1">
                {formatBytes(overview.dataDirSizeBytes)}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {overview.backupCount} back-ups ({formatBytes(overview.backupsDirSizeBytes)})
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Toegangs- &amp; beveiligingsinstellingen</h3>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 py-2 border-b border-slate-100">
              <div>
                <p className="text-sm font-medium text-slate-800">Nieuwe accountregistraties toestaan</p>
                <p className="text-xs text-slate-500">
                  Bron: <span className="font-mono">{overview.settings.allowRegistrationSource}</span>. Schakel uit zodra alle gezinsaccounts zijn aangemaakt.
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction === 'reg'}
                onClick={handleToggleRegistration}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer transition-colors ${
                  overview.settings.allowRegistration
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {overview.settings.allowRegistration ? (
                  <>
                    <Unlock className="w-3.5 h-3.5" /> Open (klik om te sluiten)
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" /> Gesloten (klik om te openen)
                  </>
                )}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="font-semibold text-slate-800">AI authenticatie vereist:</span>{' '}
                {overview.settings.aiRequireAuth ? 'Ja (beveiligd)' : 'Nee (AI Studio modus)'}
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="font-semibold text-slate-800">Cookie Secure-modus:</span>{' '}
                <span className="font-mono">{overview.settings.cookieSecure}</span> (HttpOnly, SameSite=Lax)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Backups Tab */}
      {tab === 'backups' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3 sm:items-center">
            <input
              type="text"
              placeholder="Optioneel label (bv. pre-upgrade)"
              value={backupReason}
              onChange={(e) => setBackupReason(e.target.value)}
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="button"
              disabled={busyAction === 'backup'}
              onClick={handleCreateBackup}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              {busyAction === 'backup' ? 'Bezig...' : 'Nu back-up maken'}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {backups.length === 0 ? (
              <p className="p-6 text-sm text-slate-500 text-center">
                Nog geen omgevingsback-ups gevonden.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Snapshot</th>
                      <th className="py-3 px-4 font-semibold">Datum</th>
                      <th className="py-3 px-4 font-semibold">Versie</th>
                      <th className="py-3 px-4 font-semibold">Bestanden</th>
                      <th className="py-3 px-4 font-semibold text-right">Acties</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {backups.map((b) => (
                      <tr key={b.name} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-slate-900">{b.name}</td>
                        <td className="py-3 px-4 text-slate-600">{formatDateTime(b.manifest.createdAt)}</td>
                        <td className="py-3 px-4 text-slate-600">v{b.manifest.appVersion}</td>
                        <td className="py-3 px-4 text-slate-600">
                          {b.manifest.files.length} ({formatBytes(b.totalSizeBytes)})
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            disabled={busyAction === `verify:${b.name}`}
                            onClick={() => handleVerifyBackup(b.name)}
                            className="px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                          >
                            Verifieer
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRestoreTarget(b);
                              setRestoreConfirmText('');
                              setRestorePassword('');
                              setRestoreError(null);
                            }}
                            className="px-2.5 py-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3 inline mr-1" />
                            Herstel
                          </button>
                          <button
                            type="button"
                            disabled={busyAction === `delbk:${b.name}`}
                            onClick={() => handleDeleteBackup(b.name)}
                            className="px-2 py-1.5 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                            title="Verwijder back-up"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Users Tab */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setCreateUserError(null);
                setCreateUserOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Nieuw account
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Account</th>
                    <th className="py-3 px-4 font-semibold">Rol &amp; status</th>
                    <th className="py-3 px-4 font-semibold">Database</th>
                    <th className="py-3 px-4 font-semibold">Laatste login</th>
                    <th className="py-3 px-4 font-semibold text-right">Acties</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">
                          {u.displayName}{' '}
                          {u.id === user?.uid && (
                            <span className="text-[10px] text-slate-400 font-normal">(u)</span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">@{u.username}</p>
                      </td>
                      <td className="py-3 px-4 space-x-1">
                        {u.isAdmin ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-900 text-white">
                            <ShieldCheck className="w-3 h-3" /> Beheerder
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-700">
                            Gebruiker
                          </span>
                        )}
                        {u.disabled && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-100 text-red-700">
                            <ShieldAlert className="w-3 h-3" /> Uitgeschakeld
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {u.dbExists ? formatBytes(u.dbSizeBytes) : 'Ontbreekt'}
                      </td>
                      <td className="py-3 px-4 text-slate-600">{formatDateTime(u.lastLoginAt)}</td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          disabled={busyAction === `role:${u.id}`}
                          onClick={() => handleToggleUserAdmin(u)}
                          className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                          title={u.isAdmin ? 'Admin intrekken' : 'Maak admin'}
                        >
                          {u.isAdmin ? 'Geen admin' : 'Maak admin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setResetPasswordValue('');
                            setResetError(null);
                          }}
                          className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                          title="Wachtwoord resetten"
                        >
                          <KeyRound className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `revoke:${u.id}`}
                          onClick={() => handleRevokeUserSessions(u)}
                          className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                          title="Sessies intrekken"
                        >
                          Afmelden
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `disable:${u.id}`}
                          onClick={() => handleToggleUserDisabled(u)}
                          className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer"
                          title={u.disabled ? 'Account activeren' : 'Account uitschakelen'}
                        >
                          {u.disabled ? <UserCheck className="w-3 h-3" /> : <UserX className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTarget(u);
                            setDeleteAdminPassword('');
                            setDeleteError(null);
                          }}
                          className="px-2 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100 cursor-pointer"
                          title="Account verwijderen"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Maintenance & Audit Log Tab */}
      {tab === 'maintenance' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              type="button"
              disabled={busyAction === 'integrity'}
              onClick={() => handleMaintenance('integrity')}
              className="p-4 text-left bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              <p className="text-sm font-semibold text-slate-900">Integriteitscontrole</p>
              <p className="text-xs text-slate-500 mt-1">
                Voert SQLite PRAGMA integrity_check uit op alle databases.
              </p>
            </button>
            <button
              type="button"
              disabled={busyAction === 'migrate'}
              onClick={() => handleMaintenance('migrate')}
              className="p-4 text-left bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              <p className="text-sm font-semibold text-slate-900">Migraties uitvoeren</p>
              <p className="text-xs text-slate-500 mt-1">
                Controleert en past eventuele openstaande schemamigraties veilig toe.
              </p>
            </button>
            <button
              type="button"
              disabled={busyAction === 'checkpoint'}
              onClick={() => handleMaintenance('checkpoint')}
              className="p-4 text-left bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              <p className="text-sm font-semibold text-slate-900">WAL checkpoint</p>
              <p className="text-xs text-slate-500 mt-1">
                Flusht alle openstaande WAL-bestanden terug naar de hoofdbestanden.
              </p>
            </button>
          </div>

          {integrityReport && (
            <div
              className={`p-4 rounded-xl border text-xs ${
                integrityReport.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              <p className="font-semibold mb-2">
                Resultaat integriteitscontrole: {integrityReport.ok ? 'ALLE DATABASES OK' : 'FOUTEN GEVONDEN'}
              </p>
              <ul className="space-y-1 font-mono">
                {integrityReport.results.map((r) => (
                  <li key={r.file}>
                    {r.ok ? 'OK' : 'FOUT'} · {r.file} (v{r.schemaVersion}) — {r.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h3 className="text-xs font-semibold text-slate-700">Recente beheer- &amp; beveiligingslog</h3>
            </div>
            {logs.length === 0 ? (
              <p className="p-5 text-xs text-slate-500 text-center">Geen logitems gevonden.</p>
            ) : (
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 px-4">Tijdstip</th>
                      <th className="py-2 px-4">Door</th>
                      <th className="py-2 px-4">Actie</th>
                      <th className="py-2 px-4">Doel</th>
                      <th className="py-2 px-4">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                        <td className="py-2 px-4 font-mono text-slate-700">{l.actorUsername}</td>
                        <td className="py-2 px-4 font-mono text-slate-900">{l.action}</td>
                        <td className="py-2 px-4 text-slate-600">{l.target}</td>
                        <td className="py-2 px-4 text-slate-500">{l.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Restore Confirmation Modal */}
      <Modal
        open={Boolean(restoreTarget)}
        onClose={() => setRestoreTarget(null)}
        title="Omgevingsback-up herstellen"
      >
        <form onSubmit={handleConfirmRestore} className="space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            U staat op het punt de volledige omgeving te herstellen naar{' '}
            <span className="font-mono font-semibold">{restoreTarget?.name}</span>. Er wordt eerst
            automatisch een rollback-kopie van de huidige staat gemaakt.
          </div>
          {restoreError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {restoreError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Typ <span className="font-mono font-bold">RESTORE</span> ter bevestiging
            </label>
            <input
              type="text"
              required
              value={restoreConfirmText}
              onChange={(e) => setRestoreConfirmText(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Uw beheerderswachtwoord
            </label>
            <input
              type="password"
              required
              value={restorePassword}
              onChange={(e) => setRestorePassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRestoreTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={busyAction === 'restore'}
              className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
            >
              {busyAction === 'restore' ? 'Bezig met herstellen...' : 'Nu herstellen'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create User Modal */}
      <Modal
        open={createUserOpen}
        onClose={() => setCreateUserOpen(false)}
        title="Nieuw account aanmaken"
      >
        <form onSubmit={handleCreateUser} className="space-y-4">
          {createUserError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {createUserError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Gebruikersnaam</label>
            <input
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Weergavenaam</label>
            <input
              type="text"
              required
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Wachtwoord (minstens 8 tekens)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newUserPassword}
              onChange={(e) => setNewUserPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={newUserIsAdmin}
              onChange={(e) => setNewUserIsAdmin(e.target.checked)}
            />
            Beheerdersrechten toekennen
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateUserOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={busyAction === 'create-user'}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              Aanmaken
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={`Wachtwoord resetten: ${resetTarget?.username || ''}`}
      >
        <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
          {resetError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {resetError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nieuw wachtwoord (minstens 8 tekens)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={resetPasswordValue}
              onChange={(e) => setResetPasswordValue(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={busyAction === 'reset-pw'}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              Resetten
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete User Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={`Account verwijderen: ${deleteTarget?.username || ''}`}
      >
        <form onSubmit={handleDeleteUserSubmit} className="space-y-4">
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            Er wordt eerst een veiligheidskopie van de accountdatabase opgeslagen in{' '}
            <span className="font-mono">data/backups/account-snapshots/</span>.
          </div>
          {deleteError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {deleteError}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Bevestig met uw eigen beheerderswachtwoord
            </label>
            <input
              type="password"
              required
              value={deleteAdminPassword}
              onChange={(e) => setDeleteAdminPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
            >
              Annuleren
            </button>
            <button
              type="submit"
              disabled={busyAction === 'delete-user'}
              className="px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50 cursor-pointer"
            >
              Verwijderen
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

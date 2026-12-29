import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ACCOUNTS_MIGRATIONS,
  ACCOUNT_MIGRATIONS,
  LATEST_ACCOUNTS_SCHEMA_VERSION,
  LATEST_ACCOUNT_SCHEMA_VERSION,
  getAppliedSchemaVersion,
  runMigrations,
  verifyDatabaseIntegrity,
  type MigrationResult,
} from './migrations.ts';

function getDataPaths() {
  const dataRoot = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
  return {
    dataRoot,
    accountsDbPath: path.join(dataRoot, 'accounts.db'),
    accountsDir: path.resolve(dataRoot, 'accounts'),
    preMigrationBackupDir: path.join(dataRoot, 'backups', 'pre-migration'),
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_SESSION_TTL_HOURS = 24 * 7; // 7 days
const BUSY_TIMEOUT_MS = 5000;

export function getSessionTtlMs(): number {
  const raw = Number(process.env.SESSION_TTL_HOURS);
  const hours = Number.isFinite(raw) && raw >= 1 && raw <= 24 * 90 ? raw : DEFAULT_SESSION_TTL_HOURS;
  return hours * 60 * 60 * 1000;
}

export interface AccountRecord {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  isAdmin: boolean;
  disabled: boolean;
  lastLoginAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicAccount {
  id: string;
  username: string;
  displayName: string;
  isAdmin: boolean;
  disabled: boolean;
  lastLoginAt: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: number;
  actorAccountId: string;
  actorUsername: string;
  action: string;
  target: string;
  details: string;
  createdAt: string;
}

export interface DatabaseHealth {
  ok: boolean;
  accountsDbVersion: number;
  expectedAccountsDbVersion: number;
  expectedAccountDbVersion: number;
  accountCount: number;
  accountDbFiles: number;
  outdatedAccountDbs: number;
}

function ensureStorageDirs(): ReturnType<typeof getDataPaths> {
  const paths = getDataPaths();
  fs.mkdirSync(paths.dataRoot, { recursive: true });
  fs.mkdirSync(paths.accountsDir, { recursive: true });
  return paths;
}

function configureConnection(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};
  `);
}

function openAccountsDb(): DatabaseSync {
  const paths = ensureStorageDirs();
  const db = new DatabaseSync(paths.accountsDbPath);
  configureConnection(db);
  return db;
}

function withAccountsDb<T>(fn: (db: DatabaseSync) => T): T {
  const db = openAccountsDb();
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/**
 * Resolves and confines an account's dedicated SQLite database file strictly inside accountsDir.
 * Guarantees physical 1-file-per-account isolation and blocks path traversal.
 */
function resolveAccountDbPath(accountId: string): string {
  if (!UUID_REGEX.test(accountId)) {
    throw new Error('Ongeldig account-ID.');
  }
  const paths = ensureStorageDirs();
  const resolved = path.resolve(paths.accountsDir, `${accountId}.db`);
  if (!resolved.startsWith(paths.accountsDir + path.sep)) {
    throw new Error('Ongeldig databasepad.');
  }
  return resolved;
}

/**
 * Executes a callback strictly against a single account's isolated SQLite database file.
 * Migrations are run once during startup (initializeAllDatabases) and on account creation.
 */
export function withAccountDb<T>(accountId: string, fn: (db: DatabaseSync) => T): T {
  const dbPath = resolveAccountDbPath(accountId);
  const paths = ensureStorageDirs();
  const db = new DatabaseSync(dbPath);
  try {
    configureConnection(db);
    // Safety net: only runs migrations if a newly dropped-in DB file hasn't been migrated yet
    if (getAppliedSchemaVersion(db) < LATEST_ACCOUNT_SCHEMA_VERSION) {
      runMigrations(db, dbPath, ACCOUNT_MIGRATIONS, {
        backupDir: paths.preMigrationBackupDir,
        label: `account-${accountId}`,
      });
    }
    return fn(db);
  } finally {
    db.close();
  }
}

/**
 * Runs pending migrations on accounts.db and every existing per-account database file.
 * Safe and idempotent to call on server startup or from CLI (`npm run migrate`).
 * Automatically creates WAL-consistent pre-migration backups before altering existing DBs.
 */
export function initializeAllDatabases(): {
  accountsDb: MigrationResult;
  accountDbs: MigrationResult[];
} {
  const paths = ensureStorageDirs();

  const accountsDbHandle = new DatabaseSync(paths.accountsDbPath);
  let accountsResult: MigrationResult;
  try {
    configureConnection(accountsDbHandle);
    accountsResult = runMigrations(accountsDbHandle, paths.accountsDbPath, ACCOUNTS_MIGRATIONS, {
      backupDir: paths.preMigrationBackupDir,
      label: 'accounts',
    });
    const integrity = verifyDatabaseIntegrity(accountsDbHandle);
    if (!integrity.ok) {
      throw new Error(`Integriteitscontrole accounts.db mislukt: ${integrity.detail}`);
    }
  } finally {
    accountsDbHandle.close();
  }

  const accountResults: MigrationResult[] = [];
  const dbFiles = fs
    .readdirSync(paths.accountsDir)
    .filter((name) => name.endsWith('.db'))
    .sort();

  for (const fileName of dbFiles) {
    const dbPath = path.join(paths.accountsDir, fileName);
    const db = new DatabaseSync(dbPath);
    try {
      configureConnection(db);
      const res = runMigrations(db, dbPath, ACCOUNT_MIGRATIONS, {
        backupDir: paths.preMigrationBackupDir,
        label: `account-${path.basename(fileName, '.db')}`,
      });
      const integrity = verifyDatabaseIntegrity(db);
      if (!integrity.ok) {
        throw new Error(`Integriteitscontrole ${fileName} mislukt: ${integrity.detail}`);
      }
      accountResults.push(res);
    } finally {
      db.close();
    }
  }

  return { accountsDb: accountsResult, accountDbs: accountResults };
}

/**
 * Flushes and truncates WAL files across accounts.db and all per-account DBs.
 * Called during graceful shutdown (SIGTERM/SIGINT) for clean container restarts.
 */
export function checkpointAllDatabases(): void {
  const paths = getDataPaths();
  if (fs.existsSync(paths.accountsDbPath)) {
    const db = new DatabaseSync(paths.accountsDbPath);
    try {
      db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA wal_checkpoint(TRUNCATE);`);
    } finally {
      db.close();
    }
  }

  if (fs.existsSync(paths.accountsDir)) {
    for (const fileName of fs.readdirSync(paths.accountsDir)) {
      if (!fileName.endsWith('.db')) continue;
      const db = new DatabaseSync(path.join(paths.accountsDir, fileName));
      try {
        db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA wal_checkpoint(TRUNCATE);`);
      } finally {
        db.close();
      }
    }
  }
}

export function getDatabaseHealth(): DatabaseHealth {
  const paths = ensureStorageDirs();
  let accountsDbVersion = 0;
  let accountCount = 0;

  const db = new DatabaseSync(paths.accountsDbPath, { readOnly: true });
  try {
    accountsDbVersion = getAppliedSchemaVersion(db);
    const row = db.prepare('SELECT COUNT(*) as cnt FROM accounts').get() as { cnt: number };
    accountCount = Number(row?.cnt || 0);
  } finally {
    db.close();
  }

  const dbFiles = fs.existsSync(paths.accountsDir)
    ? fs.readdirSync(paths.accountsDir).filter((n) => n.endsWith('.db'))
    : [];

  let outdatedAccountDbs = 0;
  for (const fileName of dbFiles) {
    const accDb = new DatabaseSync(path.join(paths.accountsDir, fileName), { readOnly: true });
    try {
      if (getAppliedSchemaVersion(accDb) < LATEST_ACCOUNT_SCHEMA_VERSION) {
        outdatedAccountDbs += 1;
      }
    } finally {
      accDb.close();
    }
  }

  return {
    ok:
      accountsDbVersion === LATEST_ACCOUNTS_SCHEMA_VERSION &&
      outdatedAccountDbs === 0,
    accountsDbVersion,
    expectedAccountsDbVersion: LATEST_ACCOUNTS_SCHEMA_VERSION,
    expectedAccountDbVersion: LATEST_ACCOUNT_SCHEMA_VERSION,
    accountCount,
    accountDbFiles: dbFiles.length,
    outdatedAccountDbs,
  };
}

export function getAuthStatus(): { hasAccounts: boolean } {
  return withAccountsDb((db) => {
    const row = db.prepare('SELECT COUNT(*) as cnt FROM accounts').get() as { cnt: number };
    return { hasAccounts: Number(row?.cnt || 0) > 0 };
  });
}

export function findAccountByUsername(username: string): AccountRecord | null {
  return withAccountsDb((db) => {
    const row = db
      .prepare(
        `SELECT id, username, display_name, password_hash, is_admin, disabled, last_login_at, created_at, updated_at
         FROM accounts WHERE username = ?`,
      )
      .get(username) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
          is_admin: number;
          disabled: number;
          last_login_at: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      passwordHash: row.password_hash,
      isAdmin: Boolean(row.is_admin),
      disabled: Boolean(row.disabled),
      lastLoginAt: row.last_login_at || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export function findAccountById(accountId: string): AccountRecord | null {
  return withAccountsDb((db) => {
    const row = db
      .prepare(
        `SELECT id, username, display_name, password_hash, is_admin, disabled, last_login_at, created_at, updated_at
         FROM accounts WHERE id = ?`,
      )
      .get(accountId) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
          is_admin: number;
          disabled: number;
          last_login_at: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      passwordHash: row.password_hash,
      isAdmin: Boolean(row.is_admin),
      disabled: Boolean(row.disabled),
      lastLoginAt: row.last_login_at || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export function createAccount(
  username: string,
  displayName: string,
  passwordHash: string,
  options?: { isAdmin?: boolean },
): PublicAccount {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  let isAdmin = Boolean(options?.isAdmin);

  withAccountsDb((db) => {
    // Automatically make the very first account an admin
    if (options?.isAdmin === undefined) {
      const countRow = db.prepare('SELECT COUNT(*) as cnt FROM accounts').get() as { cnt: number };
      isAdmin = Number(countRow?.cnt || 0) === 0;
    }
    db.prepare(
      `INSERT INTO accounts (id, username, display_name, password_hash, is_admin, disabled, last_login_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    ).run(id, username, displayName, passwordHash, isAdmin ? 1 : 0, '', now, now);
  });

  // Immediately provision this account's physically separate SQLite database file
  withAccountDb(id, (db) => {
    db.prepare(
      'INSERT OR IGNORE INTO profile (id, initialized_defaults, initialized_persons, currency, updated_at) VALUES (?, 0, 0, ?, ?)',
    ).run('main', 'EUR', now);

    // If the account is named Johan (the initial household account), pre-seed Sylvia, Johan, Jasper
    if (username === 'johan' || displayName.trim().toLowerCase() === 'johan') {
      const insertPerson = db.prepare(
        'INSERT OR IGNORE INTO persons (id, name, role, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      );
      insertPerson.run('pers_sylvia', 'Sylvia', 'Gezinslid', '', now, now);
      insertPerson.run('pers_johan', 'Johan', 'Gezinslid', '', now, now);
      insertPerson.run('pers_jasper', 'Jasper', 'Gezinslid', '', now, now);
      db.prepare('UPDATE profile SET initialized_persons = 1, updated_at = ? WHERE id = ?').run(
        now,
        'main',
      );
    } else {
      // Seed the new account holder as their first person entry
      db.prepare(
        'INSERT OR IGNORE INTO persons (id, name, role, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(`pers_${id.slice(0, 8)}`, displayName, 'Accounteigenaar', '', now, now);
      db.prepare('UPDATE profile SET initialized_persons = 1, updated_at = ? WHERE id = ?').run(
        now,
        'main',
      );
    }
  });

  return {
    id,
    username,
    displayName,
    isAdmin,
    disabled: false,
    lastLoginAt: '',
    createdAt: now,
  };
}

export function recordAccountLogin(accountId: string): string {
  const now = new Date().toISOString();
  withAccountsDb((db) => {
    db.prepare('UPDATE accounts SET last_login_at = ?, updated_at = ? WHERE id = ?').run(
      now,
      now,
      accountId,
    );
  });
  return now;
}

export function updateAccountPassword(accountId: string, newPasswordHash: string): void {
  const now = new Date().toISOString();
  withAccountsDb((db) => {
    db.prepare('UPDATE accounts SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      newPasswordHash,
      now,
      accountId,
    );
    // Revoke all old sessions for this account on password change
    db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
  });
}

export function createSession(accountId: string, tokenHash: string): number {
  const now = Date.now();
  const expiresAt = now + getSessionTtlMs();
  withAccountsDb((db) => {
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare(
      'INSERT INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).run(tokenHash, accountId, expiresAt, now);
  });
  return expiresAt;
}

export function findAccountBySessionTokenHash(tokenHash: string): PublicAccount | null {
  const now = Date.now();
  const ttlMs = getSessionTtlMs();
  return withAccountsDb((db) => {
    const row = db
      .prepare(
        `SELECT a.id, a.username, a.display_name, a.is_admin, a.disabled, a.last_login_at, a.created_at, s.expires_at
         FROM sessions s
         INNER JOIN accounts a ON a.id = s.account_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as
      | {
          id: string;
          username: string;
          display_name: string;
          is_admin: number;
          disabled: number;
          last_login_at: string;
          created_at: string;
          expires_at: number;
        }
      | undefined;

    if (!row) return null;
    if (row.expires_at < now || row.disabled) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }

    // Sliding session renewal: extend expiry when less than half of TTL remains
    if (row.expires_at - now < ttlMs / 2) {
      db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
        now + ttlMs,
        tokenHash,
      );
    }

    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      isAdmin: Boolean(row.is_admin),
      disabled: Boolean(row.disabled),
      lastLoginAt: row.last_login_at || '',
      createdAt: row.created_at,
    };
  });
}

export function deleteSession(tokenHash: string): void {
  withAccountsDb((db) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  });
}

export function listAllAccounts(): PublicAccount[] {
  return withAccountsDb((db) => {
    const rows = db
      .prepare(
        `SELECT id, username, display_name, is_admin, disabled, last_login_at, created_at
         FROM accounts ORDER BY created_at ASC`,
      )
      .all() as Array<{
      id: string;
      username: string;
      display_name: string;
      is_admin: number;
      disabled: number;
      last_login_at: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      isAdmin: Boolean(r.is_admin),
      disabled: Boolean(r.disabled),
      lastLoginAt: r.last_login_at || '',
      createdAt: r.created_at,
    }));
  });
}

function countActiveAdminsInDb(db: DatabaseSync): number {
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM accounts WHERE is_admin = 1 AND disabled = 0')
    .get() as { cnt: number };
  return Number(row?.cnt || 0);
}

export function setAccountAdmin(accountId: string, isAdmin: boolean): PublicAccount {
  const now = new Date().toISOString();
  return withAccountsDb((db) => {
    const target = db
      .prepare(
        'SELECT id, username, display_name, is_admin, disabled, last_login_at, created_at FROM accounts WHERE id = ?',
      )
      .get(accountId) as
      | {
          id: string;
          username: string;
          display_name: string;
          is_admin: number;
          disabled: number;
          last_login_at: string;
          created_at: string;
        }
      | undefined;
    if (!target) throw new Error('Account niet gevonden.');

    if (!isAdmin && target.is_admin && !target.disabled && countActiveAdminsInDb(db) <= 1) {
      throw new Error('Kan de laatste actieve beheerder niet degraderen.');
    }

    db.prepare('UPDATE accounts SET is_admin = ?, updated_at = ? WHERE id = ?').run(
      isAdmin ? 1 : 0,
      now,
      accountId,
    );

    return {
      id: target.id,
      username: target.username,
      displayName: target.display_name,
      isAdmin,
      disabled: Boolean(target.disabled),
      lastLoginAt: target.last_login_at || '',
      createdAt: target.created_at,
    };
  });
}

export function setAccountDisabled(accountId: string, disabled: boolean): PublicAccount {
  const now = new Date().toISOString();
  return withAccountsDb((db) => {
    const target = db
      .prepare(
        'SELECT id, username, display_name, is_admin, disabled, last_login_at, created_at FROM accounts WHERE id = ?',
      )
      .get(accountId) as
      | {
          id: string;
          username: string;
          display_name: string;
          is_admin: number;
          disabled: number;
          last_login_at: string;
          created_at: string;
        }
      | undefined;
    if (!target) throw new Error('Account niet gevonden.');

    if (disabled && target.is_admin && !target.disabled && countActiveAdminsInDb(db) <= 1) {
      throw new Error('Kan de laatste actieve beheerder niet uitschakelen.');
    }

    db.prepare('UPDATE accounts SET disabled = ?, updated_at = ? WHERE id = ?').run(
      disabled ? 1 : 0,
      now,
      accountId,
    );

    if (disabled) {
      db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
    }

    return {
      id: target.id,
      username: target.username,
      displayName: target.display_name,
      isAdmin: Boolean(target.is_admin),
      disabled,
      lastLoginAt: target.last_login_at || '',
      createdAt: target.created_at,
    };
  });
}

export function countActiveSessions(): number {
  const now = Date.now();
  return withAccountsDb((db) => {
    const row = db
      .prepare('SELECT COUNT(*) as cnt FROM sessions WHERE expires_at >= ?')
      .get(now) as { cnt: number };
    return Number(row?.cnt || 0);
  });
}

export function recordAuditLog(entry: {
  actorAccountId?: string;
  actorUsername?: string;
  action: string;
  target?: string;
  details?: string;
}): void {
  const now = new Date().toISOString();
  try {
    withAccountsDb((db) => {
      db.prepare(
        `INSERT INTO audit_log (actor_account_id, actor_username, action, target, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        entry.actorAccountId || '',
        (entry.actorUsername || 'system').slice(0, 60),
        entry.action.slice(0, 80),
        (entry.target || '').slice(0, 120),
        (entry.details || '').slice(0, 400),
        now,
      );
    });
  } catch (err) {
    console.error('[AUDIT] Kon audit log niet wegschrijven:', err);
  }
}

export function getAuditLogs(limit = 100): AuditLogEntry[] {
  const safeLimit = Math.min(250, Math.max(1, Math.round(limit)));
  return withAccountsDb((db) => {
    const rows = db
      .prepare(
        `SELECT id, actor_account_id, actor_username, action, target, details, created_at
         FROM audit_log ORDER BY id DESC LIMIT ?`,
      )
      .all(safeLimit) as Array<{
      id: number;
      actor_account_id: string;
      actor_username: string;
      action: string;
      target: string;
      details: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: Number(r.id),
      actorAccountId: r.actor_account_id,
      actorUsername: r.actor_username,
      action: r.action,
      target: r.target,
      details: r.details,
      createdAt: r.created_at,
    }));
  });
}

export function getAppSetting(key: string): string | null {
  return withAccountsDb((db) => {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  });
}

export function setAppSetting(key: string, value: string): void {
  const now = new Date().toISOString();
  withAccountsDb((db) => {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(key, value, now);
  });
}

export function isRegistrationAllowed(): { allowed: boolean; source: 'database' | 'env' | 'default' } {
  const dbVal = getAppSetting('allow_registration');
  if (dbVal === 'true') return { allowed: true, source: 'database' };
  if (dbVal === 'false') return { allowed: false, source: 'database' };
  const envVal = process.env.ALLOW_REGISTRATION?.trim().toLowerCase();
  if (envVal === 'false') return { allowed: false, source: 'env' };
  if (envVal === 'true') return { allowed: true, source: 'env' };
  return { allowed: true, source: 'default' };
}

export function runFullIntegrityCheck(): {
  ok: boolean;
  results: Array<{ file: string; ok: boolean; detail: string; schemaVersion: number }>;
} {
  const paths = ensureStorageDirs();
  const results: Array<{ file: string; ok: boolean; detail: string; schemaVersion: number }> = [];

  if (fs.existsSync(paths.accountsDbPath)) {
    const db = new DatabaseSync(paths.accountsDbPath, { readOnly: true });
    try {
      const check = verifyDatabaseIntegrity(db);
      results.push({
        file: 'accounts.db',
        ok: check.ok,
        detail: check.detail,
        schemaVersion: getAppliedSchemaVersion(db),
      });
    } finally {
      db.close();
    }
  }

  if (fs.existsSync(paths.accountsDir)) {
    for (const fileName of fs.readdirSync(paths.accountsDir).filter((n) => n.endsWith('.db')).sort()) {
      const db = new DatabaseSync(path.join(paths.accountsDir, fileName), { readOnly: true });
      try {
        const check = verifyDatabaseIntegrity(db);
        results.push({
          file: `accounts/${fileName}`,
          ok: check.ok,
          detail: check.detail,
          schemaVersion: getAppliedSchemaVersion(db),
        });
      } finally {
        db.close();
      }
    }
  }

  return { ok: results.every((r) => r.ok), results };
}

export function revokeSessions(accountId?: string): number {
  return withAccountsDb((db) => {
    if (accountId) {
      const res = db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
      return Number(res.changes || 0);
    }
    const res = db.prepare('DELETE FROM sessions').run();
    return Number(res.changes || 0);
  });
}

export function deleteAccountRecord(accountId: string): void {
  if (!UUID_REGEX.test(accountId)) {
    throw new Error('Ongeldig account-ID.');
  }
  withAccountsDb((db) => {
    const target = db
      .prepare('SELECT id, is_admin, disabled FROM accounts WHERE id = ?')
      .get(accountId) as { id: string; is_admin: number; disabled: number } | undefined;
    if (!target) throw new Error('Account niet gevonden.');
    if (target.is_admin && !target.disabled && countActiveAdminsInDb(db) <= 1) {
      throw new Error('Kan de laatste actieve beheerder niet verwijderen.');
    }
    db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
  });
  const paths = getDataPaths();
  const dbPath = path.resolve(paths.accountsDir, `${accountId}.db`);
  if (dbPath.startsWith(paths.accountsDir + path.sep)) {
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${dbPath}${suffix}`;
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    }
  }
}

export function getDataDirectoryInfo(): { dataRoot: string; accountsDir: string } {
  const paths = getDataPaths();
  return { dataRoot: paths.dataRoot, accountsDir: paths.accountsDir };
}

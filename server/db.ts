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
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const BUSY_TIMEOUT_MS = 5000;

export interface AccountRecord {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicAccount {
  id: string;
  username: string;
  displayName: string;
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
        'SELECT id, username, display_name, password_hash, created_at, updated_at FROM accounts WHERE username = ?',
      )
      .get(username) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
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
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export function findAccountById(accountId: string): AccountRecord | null {
  return withAccountsDb((db) => {
    const row = db
      .prepare(
        'SELECT id, username, display_name, password_hash, created_at, updated_at FROM accounts WHERE id = ?',
      )
      .get(accountId) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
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
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export function createAccount(
  username: string,
  displayName: string,
  passwordHash: string,
): PublicAccount {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  withAccountsDb((db) => {
    db.prepare(
      'INSERT INTO accounts (id, username, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, username, displayName, passwordHash, now, now);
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

  return { id, username, displayName, createdAt: now };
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

export function createSession(accountId: string, tokenHash: string): void {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  withAccountsDb((db) => {
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    db.prepare(
      'INSERT INTO sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).run(tokenHash, accountId, expiresAt, now);
  });
}

export function findAccountBySessionTokenHash(tokenHash: string): PublicAccount | null {
  const now = Date.now();
  return withAccountsDb((db) => {
    const row = db
      .prepare(
        `SELECT a.id, a.username, a.display_name, a.created_at, s.expires_at
         FROM sessions s
         INNER JOIN accounts a ON a.id = s.account_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as
      | {
          id: string;
          username: string;
          display_name: string;
          created_at: string;
          expires_at: number;
        }
      | undefined;

    if (!row) return null;
    if (row.expires_at < now) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }

    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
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
      .prepare('SELECT id, username, display_name, created_at FROM accounts ORDER BY created_at ASC')
      .all() as Array<{
      id: string;
      username: string;
      display_name: string;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      createdAt: r.created_at,
    }));
  });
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

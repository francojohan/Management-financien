import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_ROOT = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const ACCOUNTS_DB_PATH = path.join(DATA_ROOT, 'accounts.db');
const ACCOUNT_DBS_DIR = path.resolve(DATA_ROOT, 'accounts');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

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

function ensureStorageDirs(): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.mkdirSync(ACCOUNT_DBS_DIR, { recursive: true });
}

function withAccountsDb<T>(fn: (db: DatabaseSync) => T): T {
  ensureStorageDirs();
  const db = new DatabaseSync(ACCOUNTS_DB_PATH);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
      );
    `);
    return fn(db);
  } finally {
    db.close();
  }
}

/**
 * Resolves and confines an account's dedicated SQLite database file strictly inside ACCOUNT_DBS_DIR.
 * Guarantees physical 1-file-per-account isolation and blocks path traversal.
 */
function resolveAccountDbPath(accountId: string): string {
  if (!UUID_REGEX.test(accountId)) {
    throw new Error('Ongeldig account-ID.');
  }
  ensureStorageDirs();
  const resolved = path.resolve(ACCOUNT_DBS_DIR, `${accountId}.db`);
  if (!resolved.startsWith(ACCOUNT_DBS_DIR + path.sep)) {
    throw new Error('Ongeldig databasepad.');
  }
  return resolved;
}

function initAccountSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS profile (
      id TEXT PRIMARY KEY,
      initialized_defaults INTEGER NOT NULL DEFAULT 0,
      initialized_persons INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'EUR',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS persons (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      property_type TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      estimated_value REAL NOT NULL DEFAULT 0,
      financial_regime TEXT NOT NULL DEFAULT '',
      monthly_mortgage REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS income_sources (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL DEFAULT '',
      person_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      default_amount REAL NOT NULL DEFAULT 0,
      frequency TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS income_entries (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL DEFAULT '',
      person_id TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'diverse',
      source_id TEXT NOT NULL DEFAULT '',
      source_name TEXT NOT NULL,
      amount REAL NOT NULL,
      date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS savings_products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      institution TEXT NOT NULL DEFAULT '',
      product_type TEXT NOT NULL,
      initial_balance REAL NOT NULL DEFAULT 0,
      current_balance REAL NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      ticker TEXT NOT NULL DEFAULT '',
      shares REAL NOT NULL DEFAULT 0,
      last_price REAL NOT NULL DEFAULT 0,
      price_currency TEXT NOT NULL DEFAULT '',
      last_price_updated_at TEXT NOT NULL DEFAULT '',
      isin TEXT NOT NULL DEFAULT '',
      cost_basis REAL NOT NULL DEFAULT 0,
      expected_return_pct REAL NOT NULL DEFAULT 0,
      volatility_pct REAL NOT NULL DEFAULT 0,
      dividend_yield_pct REAL NOT NULL DEFAULT 0,
      ter_pct REAL NOT NULL DEFAULT 0,
      asset_class TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS savings_returns (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      year INTEGER NOT NULL,
      quarter INTEGER NOT NULL DEFAULT 0,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      balance_after REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expense_definitions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      default_amount REAL NOT NULL DEFAULT 0,
      frequency TEXT NOT NULL,
      property_id TEXT NOT NULL DEFAULT '',
      vehicle_id TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expense_entries (
      id TEXT PRIMARY KEY,
      definition_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      date TEXT NOT NULL,
      property_id TEXT NOT NULL DEFAULT '',
      vehicle_id TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      license_plate TEXT NOT NULL DEFAULT '',
      fuel_type TEXT NOT NULL,
      initial_odometer REAL NOT NULL DEFAULT 0,
      purchase_year INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fuel_logs (
      id TEXT PRIMARY KEY,
      vehicle_id TEXT NOT NULL,
      date TEXT NOT NULL,
      odometer REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL,
      liters REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe idempotent migration for pre-existing standalone account databases
  const spCols = new Set(
    (db.prepare('PRAGMA table_info(savings_products)').all() as { name: string }[]).map((c) => c.name),
  );
  if (!spCols.has('ticker')) {
    db.exec("ALTER TABLE savings_products ADD COLUMN ticker TEXT NOT NULL DEFAULT ''");
  }
  if (!spCols.has('shares')) {
    db.exec('ALTER TABLE savings_products ADD COLUMN shares REAL NOT NULL DEFAULT 0');
  }
  if (!spCols.has('last_price')) {
    db.exec('ALTER TABLE savings_products ADD COLUMN last_price REAL NOT NULL DEFAULT 0');
  }
  if (!spCols.has('price_currency')) {
    db.exec("ALTER TABLE savings_products ADD COLUMN price_currency TEXT NOT NULL DEFAULT ''");
  }
  if (!spCols.has('last_price_updated_at')) {
    db.exec("ALTER TABLE savings_products ADD COLUMN last_price_updated_at TEXT NOT NULL DEFAULT ''");
  }
  if (!spCols.has('isin')) {
    db.exec("ALTER TABLE savings_products ADD COLUMN isin TEXT NOT NULL DEFAULT ''");
  }
  if (!spCols.has('cost_basis')) {
    db.exec('ALTER TABLE savings_products ADD COLUMN cost_basis REAL NOT NULL DEFAULT 0');
  }
  if (!spCols.has('expected_return_pct')) {
    db.exec('ALTER TABLE savings_products ADD COLUMN expected_return_pct REAL NOT NULL DEFAULT 0');
  }
  if (!spCols.has('volatility_pct')) {
    db.exec('ALTER TABLE savings_products ADD COLUMN volatility_pct REAL NOT NULL DEFAULT 0');
  }
  if (!spCols.has('dividend_yield_pct')) {
    db.exec('ALTER TABLE savings_products ADD COLUMN dividend_yield_pct REAL NOT NULL DEFAULT 0');
  }
  if (!spCols.has('ter_pct')) {
    db.exec('ALTER TABLE savings_products ADD COLUMN ter_pct REAL NOT NULL DEFAULT 0');
  }
  if (!spCols.has('asset_class')) {
    db.exec("ALTER TABLE savings_products ADD COLUMN asset_class TEXT NOT NULL DEFAULT ''");
  }
}

/**
 * Executes a callback strictly against a single account's isolated SQLite database file.
 */
export function withAccountDb<T>(accountId: string, fn: (db: DatabaseSync) => T): T {
  const dbPath = resolveAccountDbPath(accountId);
  const db = new DatabaseSync(dbPath);
  try {
    initAccountSchema(db);
    return fn(db);
  } finally {
    db.close();
  }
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

export function getDataDirectoryInfo(): { dataRoot: string; accountsDir: string } {
  return { dataRoot: DATA_ROOT, accountsDir: ACCOUNT_DBS_DIR };
}

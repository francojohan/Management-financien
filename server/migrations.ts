import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface Migration {
  version: number;
  name: string;
  up: (db: DatabaseSync) => void;
}

export interface MigrationResult {
  dbPath: string;
  previousVersion: number;
  currentVersion: number;
  appliedVersions: number[];
  backupCreated?: string;
}

const MIGRATIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`;

function migrationChecksum(migration: Migration): string {
  return crypto
    .createHash('sha256')
    .update(`${migration.version}:${migration.name}:${migration.up.toString()}`)
    .digest('hex')
    .slice(0, 16);
}

function getColumnNames(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = getColumnNames(db, table);
  if (!cols.has(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Ordered, idempotent migrations for accounts.db (authentication & sessions).
 * Never edit or remove an already-released migration; always append a new version.
 */
export const ACCOUNTS_MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'baseline_accounts_and_sessions',
    up: (db) => {
      db.exec(`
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

        CREATE INDEX IF NOT EXISTS idx_sessions_account_id ON sessions(account_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
      `);
    },
  },
  {
    version: 2,
    name: 'admin_roles_audit_log_and_settings',
    up: (db) => {
      ensureColumn(db, 'accounts', 'is_admin', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn(db, 'accounts', 'disabled', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn(db, 'accounts', 'last_login_at', "TEXT NOT NULL DEFAULT ''");

      // Promote oldest existing account to admin if none exists yet (safe upgrade for existing installs)
      const adminCount = db
        .prepare('SELECT COUNT(*) as cnt FROM accounts WHERE is_admin = 1')
        .get() as { cnt: number };
      if (Number(adminCount?.cnt || 0) === 0) {
        const oldest = db
          .prepare('SELECT id FROM accounts ORDER BY created_at ASC LIMIT 1')
          .get() as { id: string } | undefined;
        if (oldest) {
          db.prepare('UPDATE accounts SET is_admin = 1 WHERE id = ?').run(oldest.id);
        }
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          actor_account_id TEXT NOT NULL DEFAULT '',
          actor_username TEXT NOT NULL DEFAULT 'system',
          action TEXT NOT NULL,
          target TEXT NOT NULL DEFAULT '',
          details TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at DESC);

        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
];

/**
 * Ordered, idempotent migrations for each isolated per-account database (<uuid>.db).
 * Never edit or remove an already-released migration; always append a new version.
 */
export const ACCOUNT_MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'baseline_account_workspace',
    up: (db) => {
      db.exec(`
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
    },
  },
  {
    version: 2,
    name: 'ensure_investment_columns_and_indexes',
    up: (db) => {
      // Idempotently bring pre-migration standalone account DBs up to date
      ensureColumn(db, 'savings_products', 'ticker', "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, 'savings_products', 'shares', 'REAL NOT NULL DEFAULT 0');
      ensureColumn(db, 'savings_products', 'last_price', 'REAL NOT NULL DEFAULT 0');
      ensureColumn(db, 'savings_products', 'price_currency', "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, 'savings_products', 'last_price_updated_at', "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, 'savings_products', 'isin', "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, 'savings_products', 'cost_basis', 'REAL NOT NULL DEFAULT 0');
      ensureColumn(db, 'savings_products', 'expected_return_pct', 'REAL NOT NULL DEFAULT 0');
      ensureColumn(db, 'savings_products', 'volatility_pct', 'REAL NOT NULL DEFAULT 0');
      ensureColumn(db, 'savings_products', 'dividend_yield_pct', 'REAL NOT NULL DEFAULT 0');
      ensureColumn(db, 'savings_products', 'ter_pct', 'REAL NOT NULL DEFAULT 0');
      ensureColumn(db, 'savings_products', 'asset_class', "TEXT NOT NULL DEFAULT ''");

      // Performance indexes for common queries and cascade deletes
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_income_entries_date ON income_entries(date DESC);
        CREATE INDEX IF NOT EXISTS idx_income_entries_property_id ON income_entries(property_id);
        CREATE INDEX IF NOT EXISTS idx_income_entries_person_id ON income_entries(person_id);
        CREATE INDEX IF NOT EXISTS idx_income_sources_property_id ON income_sources(property_id);
        CREATE INDEX IF NOT EXISTS idx_savings_returns_product_id ON savings_returns(product_id);
        CREATE INDEX IF NOT EXISTS idx_savings_returns_date ON savings_returns(date DESC);
        CREATE INDEX IF NOT EXISTS idx_expense_entries_date ON expense_entries(date DESC);
        CREATE INDEX IF NOT EXISTS idx_expense_entries_property_id ON expense_entries(property_id);
        CREATE INDEX IF NOT EXISTS idx_expense_entries_vehicle_id ON expense_entries(vehicle_id);
        CREATE INDEX IF NOT EXISTS idx_fuel_logs_vehicle_id ON fuel_logs(vehicle_id);
        CREATE INDEX IF NOT EXISTS idx_fuel_logs_date ON fuel_logs(date DESC);
      `);
    },
  },
];

export const LATEST_ACCOUNTS_SCHEMA_VERSION =
  ACCOUNTS_MIGRATIONS[ACCOUNTS_MIGRATIONS.length - 1].version;
export const LATEST_ACCOUNT_SCHEMA_VERSION =
  ACCOUNT_MIGRATIONS[ACCOUNT_MIGRATIONS.length - 1].version;

export function getAppliedSchemaVersion(db: DatabaseSync): number {
  const tableRow = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get() as { name: string } | undefined;
  if (!tableRow) return 0;

  const row = db
    .prepare('SELECT MAX(version) as max_version FROM schema_migrations')
    .get() as { max_version: number | null } | undefined;
  return Number(row?.max_version ?? 0);
}

export function getPendingMigrations(db: DatabaseSync, migrations: Migration[]): Migration[] {
  const applied = new Set<number>();
  const tableRow = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get() as { name: string } | undefined;

  if (tableRow) {
    const rows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
    for (const r of rows) {
      applied.add(Number(r.version));
    }
  }

  return migrations.filter((m) => !applied.has(m.version)).sort((a, b) => a.version - b.version);
}

/**
 * Checks if the SQLite database already contains at least one user table (non-empty DB).
 */
function hasExistingUserTables(db: DatabaseSync): boolean {
  const row = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'",
    )
    .get() as { cnt: number };
  return Number(row?.cnt || 0) > 0;
}

/**
 * Creates a safe, WAL-consistent single-file backup using SQLite VACUUM INTO.
 */
export function snapshotDatabaseToFile(db: DatabaseSync, targetPath: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  const escaped = targetPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
}

/**
 * Runs pending migrations transactionally on the provided SQLite handle.
 * If the database already contains user data and has pending migrations, an automatic
 * pre-migration backup snapshot is created first (when backupDir is provided).
 */
export function runMigrations(
  db: DatabaseSync,
  dbPath: string,
  migrations: Migration[],
  options?: { backupDir?: string; label?: string },
): MigrationResult {
  const pending = getPendingMigrations(db, migrations);
  const previousVersion = getAppliedSchemaVersion(db);

  if (pending.length === 0) {
    return {
      dbPath,
      previousVersion,
      currentVersion: previousVersion,
      appliedVersions: [],
    };
  }

  let backupCreated: string | undefined;
  if (options?.backupDir && hasExistingUserTables(db)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeLabel = (options.label || path.basename(dbPath, '.db')).replace(/[^a-zA-Z0-9._-]/g, '_');
    const backupFile = path.join(options.backupDir, `${safeLabel}.v${previousVersion}.${stamp}.db`);
    snapshotDatabaseToFile(db, backupFile);
    backupCreated = backupFile;
  }

  db.exec(MIGRATIONS_TABLE_SQL);
  const appliedVersions: number[] = [];
  const recordStmt = db.prepare(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
  );

  for (const migration of pending) {
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      recordStmt.run(migration.version, migration.name, migrationChecksum(migration), now);
      db.exec('COMMIT');
      appliedVersions.push(migration.version);
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if transaction already aborted
      }
      throw new Error(
        `Migratie v${migration.version} (${migration.name}) mislukt op ${path.basename(dbPath)}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    dbPath,
    previousVersion,
    currentVersion: getAppliedSchemaVersion(db),
    appliedVersions,
    backupCreated,
  };
}

export function verifyDatabaseIntegrity(db: DatabaseSync): { ok: boolean; detail: string } {
  const row = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
  const result = row?.integrity_check ?? 'unknown';
  return { ok: result === 'ok', detail: result };
}

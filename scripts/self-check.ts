import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../server/auth.ts';
import {
  createEnvironmentBackup,
  restoreEnvironmentBackup,
  verifyBackupDirectory,
} from '../server/backup.ts';
import {
  LATEST_ACCOUNTS_SCHEMA_VERSION,
  LATEST_ACCOUNT_SCHEMA_VERSION,
} from '../server/migrations.ts';

/**
 * Automated pre-build / pre-deploy self-check suite.
 * Runs entirely in an isolated temporary DATA_DIR and never touches live user data.
 */
async function runSelfCheck(): Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vermogenbeheer-selfcheck-'));
  process.env.DATA_DIR = tmpRoot;

  try {
    // Dynamically import db.ts after DATA_DIR is configured
    const dbMod = await import('../server/db.ts');
    const {
      checkpointAllDatabases,
      createAccount,
      createSession,
      findAccountBySessionTokenHash,
      getAuditLogs,
      getDatabaseHealth,
      initializeAllDatabases,
      recordAuditLog,
      setAccountAdmin,
      setAccountDisabled,
      withAccountDb,
    } = dbMod;

    // 1. Fresh initialization & migration version check
    console.log('[CHECK 1/6] Verse database-initialisatie en migraties...');
    const initRes = initializeAllDatabases();
    assert.equal(
      initRes.accountsDb.currentVersion,
      LATEST_ACCOUNTS_SCHEMA_VERSION,
      'accounts.db bereikte niet de nieuwste schemaversie',
    );
    let health = getDatabaseHealth();
    assert.equal(health.ok, true, 'Database health check faalde na initialisatie');

    // 2. Auth primitives (scrypt + session token hash)
    console.log('[CHECK 2/6] Wachtwoordhashing en sessietokens...');
    const pwHash = await hashPassword('SterkWachtwoord!2026');
    assert.equal(await verifyPassword('SterkWachtwoord!2026', pwHash), true, 'Geldig wachtwoord geweigerd');
    assert.equal(await verifyPassword('FoutWachtwoord', pwHash), false, 'Ongeldig wachtwoord geaccepteerd');

    const account = createAccount('selfcheck', 'Self Check', pwHash);
    assert.equal(account.isAdmin, true, 'Eerste account moet automatisch beheerder zijn');
    const secondAccount = createAccount('member', 'Gezinslid', pwHash);
    assert.equal(secondAccount.isAdmin, false, 'Tweede account mag niet automatisch beheerder zijn');

    // Last-admin protection & disabled-user blocking
    assert.throws(
      () => setAccountAdmin(account.id, false),
      'Laatste actieve beheerder mag niet worden gedegradeerd',
    );
    assert.throws(
      () => setAccountDisabled(account.id, true),
      'Laatste actieve beheerder mag niet worden uitgeschakeld',
    );

    const { rawToken: memberToken, tokenHash: memberTokenHash } = generateSessionToken();
    createSession(secondAccount.id, memberTokenHash);
    assert.equal(findAccountBySessionTokenHash(memberTokenHash)?.id, secondAccount.id, 'Lid-sessie moet werken');
    setAccountDisabled(secondAccount.id, true);
    assert.equal(findAccountBySessionTokenHash(memberTokenHash), null, 'Uitgeschakelde gebruiker mag geen actieve sessie houden');
    setAccountDisabled(secondAccount.id, false);
    recordAuditLog({
      actorAccountId: account.id,
      actorUsername: account.username,
      action: 'selfcheck.audit',
      target: secondAccount.username,
      details: 'ok',
    });
    assert.ok(getAuditLogs(10).length >= 1, 'Audit log moet aangemaakte entry bevatten');
    void memberToken;

    const { rawToken, tokenHash } = generateSessionToken();
    assert.equal(hashSessionToken(rawToken), tokenHash, 'Sessietoken hash komt niet overeen');
    createSession(account.id, tokenHash);
    const resolvedAccount = findAccountBySessionTokenHash(tokenHash);
    assert.equal(resolvedAccount?.id, account.id, 'Sessie lookup mislukt');

    // 3. Seed representative financial data & test migration idempotency
    console.log('[CHECK 3/6] Migratie-idempotentie en gegevensopslag...');
    const now = new Date().toISOString();
    withAccountDb(account.id, (db) => {
      db.prepare(
        'INSERT INTO properties (id, name, property_type, address, estimated_value, financial_regime, monthly_mortgage, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run('prop_test', 'Testwoning', 'hoofdwoning', 'Kerkstraat 1', 350000, 'Eigen', 1100, '', now, now);
      db.prepare(
        'INSERT INTO savings_products (id, name, institution, product_type, initial_balance, current_balance, start_date, notes, ticker, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run('sav_test', 'Wereld ETF', 'DEGIRO', 'belegging', 10000, 12500, '2024-01-01', '', 'IWDA.AS', now, now);
    });

    const secondRun = initializeAllDatabases();
    assert.equal(
      secondRun.accountsDb.appliedVersions.length,
      0,
      'Tweede migratierun mag geen nieuwe migraties toepassen op accounts.db',
    );
    assert.equal(
      secondRun.accountDbs.every((r) => r.appliedVersions.length === 0),
      true,
      'Tweede migratierun mag geen nieuwe migraties toepassen op account-DBs',
    );

    // 4. Legacy pre-migration account DB upgrade simulation
    console.log('[CHECK 4/6] Upgrade van legacy database (zonder schema_migrations)...');
    const legacyId = '11111111-1111-4111-8111-111111111111';
    const legacyPath = path.join(tmpRoot, 'accounts', `${legacyId}.db`);
    const legacyDb = new DatabaseSync(legacyPath);
    legacyDb.exec(`
      CREATE TABLE savings_products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        institution TEXT NOT NULL DEFAULT '',
        product_type TEXT NOT NULL,
        initial_balance REAL NOT NULL DEFAULT 0,
        current_balance REAL NOT NULL DEFAULT 0,
        start_date TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    legacyDb
      .prepare(
        'INSERT INTO savings_products (id, name, institution, product_type, initial_balance, current_balance, start_date, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('legacy_sav', 'Oud Spaarboekje', 'KBC', 'spaarboekje', 5000, 5200, '2022-01-01', 'legacy', now, now);
    legacyDb.close();

    const upgradeRes = initializeAllDatabases();
    const upgradedEntry = upgradeRes.accountDbs.find((r) => r.dbPath === legacyPath);
    assert.ok(upgradedEntry, 'Legacy account DB werd niet opgepikt door migraties');
    assert.equal(upgradedEntry.currentVersion, LATEST_ACCOUNT_SCHEMA_VERSION, 'Legacy DB niet op laatste versie');
    assert.ok(upgradedEntry.backupCreated && fs.existsSync(upgradedEntry.backupCreated), 'Pre-migratie back-up ontbreekt');

    const verifyLegacy = new DatabaseSync(legacyPath, { readOnly: true });
    const legacyRow = verifyLegacy
      .prepare('SELECT id, name, current_balance, ticker, isin FROM savings_products WHERE id = ?')
      .get('legacy_sav') as { id: string; name: string; current_balance: number; ticker: string; isin: string };
    verifyLegacy.close();
    assert.equal(legacyRow.current_balance, 5200, 'Bestaande data ging verloren tijdens migratie');
    assert.equal(legacyRow.ticker, '', 'Nieuwe kolom ticker werd niet toegevoegd');
    assert.equal(legacyRow.isin, '', 'Nieuwe kolom isin werd niet toegevoegd');

    // 5. Full environment backup + checksum/integrity verification
    console.log('[CHECK 5/6] Volledige omgevingsback-up en checksum-verificatie...');
    const { backupDir } = createEnvironmentBackup('self-check', { dataRoot: tmpRoot, retentionCount: 5 });
    const verify = verifyBackupDirectory(backupDir);
    assert.equal(verify.ok, true, `Back-up verificatie faalde: ${verify.errors.join('; ')}`);
    assert.ok(verify.manifest.files.length >= 4, 'Verwachtte accounts.db + minstens 3 account-DBs in back-up');

    // 6. Simulate catastrophic data wipe & restore from backup
    console.log('[CHECK 6/6] Rampenherstel (restore na dataverlies)...');
    withAccountDb(account.id, (db) => {
      db.exec('DELETE FROM properties; DELETE FROM savings_products;');
    });
    const afterWipe = withAccountDb(account.id, (db) => {
      const c = db.prepare('SELECT COUNT(*) as cnt FROM properties').get() as { cnt: number };
      return Number(c.cnt);
    });
    assert.equal(afterWipe, 0, 'Test-wipe had properties moeten verwijderen');

    const restoreRes = restoreEnvironmentBackup(backupDir, { dataRoot: tmpRoot });
    assert.ok(restoreRes.safetyBackupDir && fs.existsSync(restoreRes.safetyBackupDir), 'Pre-restore veiligheidskopie ontbreekt');

    const restoredCount = withAccountDb(account.id, (db) => {
      const c = db.prepare('SELECT COUNT(*) as cnt FROM properties').get() as { cnt: number };
      return Number(c.cnt);
    });
    assert.equal(restoredCount, 1, 'Property werd niet hersteld uit back-up');

    checkpointAllDatabases();
    health = getDatabaseHealth();
    assert.equal(health.ok, true, 'Database health check faalde na herstel');

    console.log('[SELF-CHECK] ALLE 6 CONTROLES GESLAAGD.');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runSelfCheck().catch((err) => {
  console.error('[SELF-CHECK] MISLUKT:', err);
  process.exit(1);
});

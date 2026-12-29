import { getDatabaseHealth, initializeAllDatabases } from '../server/db.ts';

function main(): void {
  console.log('[MIGRATE] Starten van databasemigraties...');
  const result = initializeAllDatabases();

  console.log(
    `[MIGRATE] accounts.db: v${result.accountsDb.previousVersion} -> v${result.accountsDb.currentVersion} (${
      result.accountsDb.appliedVersions.length > 0
        ? `toegepast: ${result.accountsDb.appliedVersions.join(', ')}`
        : 'reeds up-to-date'
    })`,
  );
  if (result.accountsDb.backupCreated) {
    console.log(`[MIGRATE] Veiligheidskopie: ${result.accountsDb.backupCreated}`);
  }

  let upgraded = 0;
  for (const r of result.accountDbs) {
    if (r.appliedVersions.length > 0) {
      upgraded += 1;
      console.log(
        `[MIGRATE] ${r.dbPath}: v${r.previousVersion} -> v${r.currentVersion} (toegepast: ${r.appliedVersions.join(', ')})`,
      );
      if (r.backupCreated) {
        console.log(`[MIGRATE] Veiligheidskopie: ${r.backupCreated}`);
      }
    }
  }

  const health = getDatabaseHealth();
  console.log(
    `[MIGRATE] Klaar. Accounts: ${health.accountCount}, account-DB's: ${health.accountDbFiles}, bijgewerkt: ${upgraded}, status: ${health.ok ? 'OK' : 'DEGRADED'}.`,
  );

  if (!health.ok) {
    process.exit(1);
  }
}

try {
  main();
} catch (err) {
  console.error('[MIGRATE] Fout:', err instanceof Error ? err.message : err);
  process.exit(1);
}

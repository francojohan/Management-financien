import { listBackups, restoreEnvironmentBackup } from '../server/backup.ts';
import { initializeAllDatabases } from '../server/db.ts';

function main(): void {
  const target = process.argv[2]?.trim();

  if (!target || target === '--list') {
    const backups = listBackups();
    if (backups.length === 0) {
      console.log('[RESTORE] Geen back-ups gevonden in DATA_DIR/backups.');
      return;
    }
    console.log('[RESTORE] Beschikbare back-ups:');
    for (const b of backups) {
      console.log(
        `  - ${b.name} (${b.manifest.createdAt}, reden: ${b.manifest.reason}, bestanden: ${b.manifest.files.length}, app v${b.manifest.appVersion})`,
      );
    }
    console.log('\nGebruik: npm run restore -- <back-up-naam-of-pad>');
    return;
  }

  console.log(`[RESTORE] Verifiëren en herstellen van: ${target}`);
  console.log('[RESTORE] Let op: zorg dat de server/container eerst gestopt is voordat u herstelt.');

  const result = restoreEnvironmentBackup(target);
  console.log(`[RESTORE] Hersteld: ${result.restoredFiles.length} bestand(en)`);
  if (result.safetyBackupDir) {
    console.log(`[RESTORE] Rollback-kopie van vorige staat: ${result.safetyBackupDir}`);
  }

  // Ensure restored DBs are migrated to the current app version if restoring an older snapshot
  const mig = initializeAllDatabases();
  console.log(
    `[RESTORE] Schema-status na herstel: accounts.db v${mig.accountsDb.currentVersion}, ${mig.accountDbs.length} account-DB('s) gecontroleerd.`,
  );
  console.log('[RESTORE] Herstel voltooid.');
}

try {
  main();
} catch (err) {
  console.error('[RESTORE] Fout:', err instanceof Error ? err.message : err);
  process.exit(1);
}

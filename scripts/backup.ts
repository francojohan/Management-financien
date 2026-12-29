import { createEnvironmentBackup } from '../server/backup.ts';

function main(): void {
  const reason = process.argv[2]?.trim() || 'manual';
  console.log(`[BACKUP] Volledige omgevingsback-up starten (reden: ${reason})...`);
  const { backupDir, manifest } = createEnvironmentBackup(reason);
  console.log(`[BACKUP] Geslaagd: ${backupDir}`);
  console.log(`[BACKUP] Aantal bestanden: ${manifest.files.length} (app v${manifest.appVersion})`);
  for (const file of manifest.files) {
    console.log(
      `  - ${file.relativePath} (schema v${file.schemaVersion}, ${file.sizeBytes} bytes, sha256=${file.sha256.slice(0, 12)}...)`,
    );
  }
}

try {
  main();
} catch (err) {
  console.error('[BACKUP] Fout:', err instanceof Error ? err.message : err);
  process.exit(1);
}

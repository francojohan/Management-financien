import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getAppliedSchemaVersion, snapshotDatabaseToFile, verifyDatabaseIntegrity } from './migrations.ts';

export interface BackupFileEntry {
  relativePath: string;
  sha256: string;
  sizeBytes: number;
  schemaVersion: number;
}

export interface BackupManifest {
  app: string;
  appVersion: string;
  reason: string;
  createdAt: string;
  files: BackupFileEntry[];
}

export interface BackupPaths {
  dataRoot: string;
  accountsDbPath: string;
  accountsDir: string;
  backupsDir: string;
}

const DEFAULT_RETENTION = 10;

export function getAppVersion(): string {
  try {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return parsed.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function getBackupPaths(dataRootOverride?: string): BackupPaths {
  const dataRoot = path.resolve(
    dataRootOverride || process.env.DATA_DIR || path.join(process.cwd(), 'data'),
  );
  return {
    dataRoot,
    accountsDbPath: path.join(dataRoot, 'accounts.db'),
    accountsDir: path.join(dataRoot, 'accounts'),
    backupsDir: path.join(dataRoot, 'backups'),
  };
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function formatStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sanitizeReason(reason: string): string {
  return reason.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'manual';
}

function removeStaleWalFiles(dbPath: string): void {
  for (const suffix of ['-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
}

/**
 * Safely snapshots a single SQLite database file using VACUUM INTO (WAL-safe)
 * and verifies its integrity before returning.
 */
function backupSqliteFile(sourcePath: string, destPath: string): BackupFileEntry | null {
  if (!fs.existsSync(sourcePath)) return null;

  const srcDb = new DatabaseSync(sourcePath);
  try {
    srcDb.exec('PRAGMA busy_timeout = 5000;');
    snapshotDatabaseToFile(srcDb, destPath);
  } finally {
    srcDb.close();
  }

  const verifyDb = new DatabaseSync(destPath, { readOnly: true });
  let schemaVersion = 0;
  try {
    const integrity = verifyDatabaseIntegrity(verifyDb);
    if (!integrity.ok) {
      throw new Error(`Back-up integriteitscontrole mislukt voor ${path.basename(destPath)}: ${integrity.detail}`);
    }
    schemaVersion = getAppliedSchemaVersion(verifyDb);
  } finally {
    verifyDb.close();
  }

  const stat = fs.statSync(destPath);
  return {
    relativePath: path.basename(destPath),
    sha256: sha256File(destPath),
    sizeBytes: stat.size,
    schemaVersion,
  };
}

/**
 * Creates a full, verified snapshot of accounts.db and every per-account database.
 */
export function createEnvironmentBackup(
  reason = 'manual',
  options?: { dataRoot?: string; retentionCount?: number },
): { backupDir: string; manifest: BackupManifest } {
  const paths = getBackupPaths(options?.dataRoot);
  fs.mkdirSync(paths.backupsDir, { recursive: true });

  const folderName = `${sanitizeReason(reason)}-${formatStamp()}`;
  const backupDir = path.join(paths.backupsDir, folderName);
  const backupAccountsDir = path.join(backupDir, 'accounts');
  fs.mkdirSync(backupAccountsDir, { recursive: true });

  const files: BackupFileEntry[] = [];

  const mainEntry = backupSqliteFile(paths.accountsDbPath, path.join(backupDir, 'accounts.db'));
  if (mainEntry) {
    files.push({ ...mainEntry, relativePath: 'accounts.db' });
  }

  if (fs.existsSync(paths.accountsDir)) {
    const dbNames = fs
      .readdirSync(paths.accountsDir)
      .filter((name) => name.endsWith('.db'))
      .sort();

    for (const dbName of dbNames) {
      const entry = backupSqliteFile(
        path.join(paths.accountsDir, dbName),
        path.join(backupAccountsDir, dbName),
      );
      if (entry) {
        files.push({ ...entry, relativePath: path.posix.join('accounts', dbName) });
      }
    }
  }

  const manifest: BackupManifest = {
    app: 'VermogenBeheer',
    appVersion: getAppVersion(),
    reason,
    createdAt: new Date().toISOString(),
    files,
  };

  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const retention = options?.retentionCount ?? (Number(process.env.BACKUP_RETENTION_COUNT) || DEFAULT_RETENTION);
  if (retention > 0) {
    pruneOldBackups(paths.backupsDir, retention);
  }

  return { backupDir, manifest };
}

/**
 * Creates a safety snapshot of a single account DB (e.g., before destructive JSON replace restore).
 */
export function backupSingleAccountDb(
  accountId: string,
  reason = 'pre-json-restore',
  options?: { dataRoot?: string; retentionCount?: number },
): string | null {
  const paths = getBackupPaths(options?.dataRoot);
  const sourcePath = path.join(paths.accountsDir, `${accountId}.db`);
  if (!fs.existsSync(sourcePath)) return null;

  const accountBackupsDir = path.join(paths.backupsDir, 'account-snapshots');
  fs.mkdirSync(accountBackupsDir, { recursive: true });
  const destPath = path.join(accountBackupsDir, `${accountId}.${sanitizeReason(reason)}.${formatStamp()}.db`);

  backupSqliteFile(sourcePath, destPath);

  const retention = options?.retentionCount ?? (Number(process.env.BACKUP_RETENTION_COUNT) || DEFAULT_RETENTION);
  if (retention > 0) {
    const existing = fs
      .readdirSync(accountBackupsDir)
      .filter((n) => n.startsWith(`${accountId}.`) && n.endsWith('.db'))
      .sort()
      .reverse();
    for (const stale of existing.slice(retention)) {
      try {
        fs.unlinkSync(path.join(accountBackupsDir, stale));
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  return destPath;
}

/**
 * Verifies a backup directory's manifest, SHA-256 checksums, and SQLite integrity
 * without modifying any live database files.
 */
export function verifyBackupDirectory(backupDir: string): {
  ok: boolean;
  manifest: BackupManifest;
  errors: string[];
} {
  const manifestPath = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`manifest.json ontbreekt in ${backupDir}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
  if (!Array.isArray(manifest.files)) {
    throw new Error('Ongeldig manifestformaat: files array ontbreekt.');
  }

  const errors: string[] = [];
  for (const file of manifest.files) {
    const resolved = path.resolve(backupDir, file.relativePath);
    if (!resolved.startsWith(path.resolve(backupDir) + path.sep)) {
      errors.push(`Ongeldig pad in manifest: ${file.relativePath}`);
      continue;
    }
    if (!fs.existsSync(resolved)) {
      errors.push(`Bestand ontbreekt in back-up: ${file.relativePath}`);
      continue;
    }
    const actualHash = sha256File(resolved);
    if (actualHash !== file.sha256) {
      errors.push(`Checksum komt niet overeen voor ${file.relativePath}`);
      continue;
    }

    const db = new DatabaseSync(resolved, { readOnly: true });
    try {
      const check = verifyDatabaseIntegrity(db);
      if (!check.ok) {
        errors.push(`SQLite integriteitsfout in ${file.relativePath}: ${check.detail}`);
      }
    } finally {
      db.close();
    }
  }

  return { ok: errors.length === 0, manifest, errors };
}

/**
 * Restores a verified environment backup into DATA_DIR.
 * Always creates a pre-restore rollback snapshot of the current live environment first.
 */
export function restoreEnvironmentBackup(
  backupDirOrName: string,
  options?: { dataRoot?: string; skipSafetyBackup?: boolean },
): {
  restoredFiles: string[];
  safetyBackupDir?: string;
  manifest: BackupManifest;
} {
  const paths = getBackupPaths(options?.dataRoot);
  const resolvedBackupDir = path.isAbsolute(backupDirOrName)
    ? backupDirOrName
    : path.resolve(paths.backupsDir, backupDirOrName);

  const verification = verifyBackupDirectory(resolvedBackupDir);
  if (!verification.ok) {
    throw new Error(`Back-up verificatie mislukt:\n- ${verification.errors.join('\n- ')}`);
  }

  let safetyBackupDir: string | undefined;
  const hasLiveData =
    fs.existsSync(paths.accountsDbPath) ||
    (fs.existsSync(paths.accountsDir) &&
      fs.readdirSync(paths.accountsDir).some((n) => n.endsWith('.db')));

  if (!options?.skipSafetyBackup && hasLiveData) {
    const safety = createEnvironmentBackup('pre-restore-rollback', {
      dataRoot: paths.dataRoot,
      retentionCount: 0,
    });
    safetyBackupDir = safety.backupDir;
  }

  fs.mkdirSync(paths.dataRoot, { recursive: true });
  fs.mkdirSync(paths.accountsDir, { recursive: true });

  // Remove any stale account DBs not present in the restored snapshot
  const restoredAccountFiles = new Set(
    verification.manifest.files
      .filter((f) => f.relativePath.startsWith('accounts/'))
      .map((f) => path.basename(f.relativePath)),
  );
  if (fs.existsSync(paths.accountsDir)) {
    for (const entry of fs.readdirSync(paths.accountsDir)) {
      if (entry.endsWith('.db') && !restoredAccountFiles.has(entry)) {
        const target = path.join(paths.accountsDir, entry);
        fs.unlinkSync(target);
        removeStaleWalFiles(target);
      }
    }
  }

  const restoredFiles: string[] = [];
  for (const file of verification.manifest.files) {
    const src = path.resolve(resolvedBackupDir, file.relativePath);
    const dest = path.resolve(paths.dataRoot, file.relativePath);
    if (!dest.startsWith(paths.dataRoot + path.sep)) {
      throw new Error(`Onveilig herstelpad geblokkeerd: ${file.relativePath}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    removeStaleWalFiles(dest);

    const tmpDest = `${dest}.restoring.${process.pid}`;
    fs.copyFileSync(src, tmpDest);
    fs.renameSync(tmpDest, dest);
    removeStaleWalFiles(dest);
    restoredFiles.push(file.relativePath);
  }

  // Final post-restore integrity verification on live files
  for (const rel of restoredFiles) {
    const livePath = path.resolve(paths.dataRoot, rel);
    const db = new DatabaseSync(livePath, { readOnly: true });
    try {
      const check = verifyDatabaseIntegrity(db);
      if (!check.ok) {
        throw new Error(
          `Herstelde database ${rel} faalde integriteitscontrole (${check.detail}). Veiligheidskopie staat in ${safetyBackupDir ?? 'niet aangemaakt'}.`,
        );
      }
    } finally {
      db.close();
    }
  }

  return {
    restoredFiles,
    safetyBackupDir,
    manifest: verification.manifest,
  };
}

export function listBackups(dataRootOverride?: string): Array<{
  name: string;
  dir: string;
  totalSizeBytes: number;
  manifest: BackupManifest;
}> {
  const paths = getBackupPaths(dataRootOverride);
  if (!fs.existsSync(paths.backupsDir)) return [];

  const entries: Array<{
    name: string;
    dir: string;
    totalSizeBytes: number;
    manifest: BackupManifest;
  }> = [];
  for (const name of fs.readdirSync(paths.backupsDir)) {
    if (name === 'account-snapshots' || name === 'pre-migration') continue;
    const dir = path.join(paths.backupsDir, name);
    const manifestPath = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
      const totalSizeBytes = Array.isArray(manifest.files)
        ? manifest.files.reduce((sum, f) => sum + (Number(f.sizeBytes) || 0), 0)
        : 0;
      entries.push({ name, dir, totalSizeBytes, manifest });
    } catch {
      // Skip malformed backup directories
    }
  }

  return entries.sort((a, b) => b.manifest.createdAt.localeCompare(a.manifest.createdAt));
}

export function deleteBackupDirectory(
  backupName: string,
  dataRootOverride?: string,
): boolean {
  const paths = getBackupPaths(dataRootOverride);
  if (!backupName || backupName.includes('/') || backupName.includes('\\') || backupName.includes('..')) {
    throw new Error('Ongeldige back-upnaam.');
  }
  const resolved = path.resolve(paths.backupsDir, backupName);
  if (!resolved.startsWith(paths.backupsDir + path.sep)) {
    throw new Error('Onveilig back-uppad.');
  }
  if (!fs.existsSync(resolved) || !fs.existsSync(path.join(resolved, 'manifest.json'))) {
    return false;
  }
  fs.rmSync(resolved, { recursive: true, force: true });
  return true;
}

export function getDirectorySizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirectorySizeBytes(full);
    } else if (entry.isFile()) {
      try {
        total += fs.statSync(full).size;
      } catch {
        // Ignore transient WAL/SHM files
      }
    }
  }
  return total;
}

function pruneOldBackups(backupsDir: string, keepCount: number): void {
  const dirs = fs
    .readdirSync(backupsDir)
    .filter((name) => {
      if (name === 'account-snapshots' || name === 'pre-migration') return false;
      const full = path.join(backupsDir, name);
      return fs.statSync(full).isDirectory() && fs.existsSync(path.join(full, 'manifest.json'));
    })
    .map((name) => ({
      name,
      full: path.join(backupsDir, name),
      mtime: fs.statSync(path.join(backupsDir, name)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  for (const stale of dirs.slice(keepCount)) {
    try {
      fs.rmSync(stale.full, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

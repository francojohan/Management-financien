import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, validatePassword, validateUsername } from '../server/auth.ts';
import {
  backupSingleAccountDb,
  createEnvironmentBackup,
  getBackupPaths,
  listBackups,
  restoreEnvironmentBackup,
  verifyBackupDirectory,
} from '../server/backup.ts';
import {
  checkpointAllDatabases,
  createAccount,
  deleteAccountRecord,
  findAccountByUsername,
  getDatabaseHealth,
  initializeAllDatabases,
  listAllAccounts,
  revokeSessions,
  setAccountAdmin,
  setAccountDisabled,
  updateAccountPassword,
} from '../server/db.ts';
import { getAppliedSchemaVersion, verifyDatabaseIntegrity } from '../server/migrations.ts';

function printHelp(): void {
  console.log(`VermogenBeheer Beheer-CLI (herstel & onderhoud zonder webinterface)

Gebruik:
  npm run admin -- <commando> [argumenten]

Commando's:
  status                                  Volledige DB-, schema-, integriteits- en back-upstatus
  list-users                              Alle accounts tonen (incl. databasegrootte en schemaversie)
  create-user <gebruiker> <naam> <ww>     Nieuw account aanmaken (werkt ook als ALLOW_REGISTRATION=false)
  set-admin <gebruiker> <true|false>      Beheerdersrol toekennen of intrekken
  enable-user <gebruiker>                 Uitgeschakeld account weer activeren
  disable-user <gebruiker>                Account uitschakelen en alle sessies intrekken
  reset-password <gebruiker> <nieuw-ww>   Wachtwoord resetten en oude sessies intrekken
  revoke-sessions [gebruiker]             Alle sessies intrekken (voor één gebruiker of iedereen)
  delete-user <gebruiker> --confirm       Maakt eerst een back-up van de account-DB en verwijdert daarna het account
  backup [reden]                          Maakt een volledige geverifieerde omgevingsback-up
  list-backups                            Toont alle beschikbare omgevingsback-ups
  verify-backup <naam-of-pad>             Controleert manifest, SHA-256 en SQLite-integriteit zonder te herstellen
  restore <naam-of-pad>                   Verifieert en herstelt een back-up (met rollback-kopie)
  migrate                                 Voert openstaande databasemigraties uit
  checkpoint                              Flusht en truncate WAL-bestanden van alle databases
`);
}

function cmdStatus(): void {
  const paths = getBackupPaths();
  const health = getDatabaseHealth();
  const backups = listBackups();

  console.log('=== VermogenBeheer Systeemstatus ===');
  console.log(`Data-map:           ${paths.dataRoot}`);
  console.log(`Health status:      ${health.ok ? 'OK' : 'DEGRADED'}`);
  console.log(
    `accounts.db schema: v${health.accountsDbVersion} (verwacht: v${health.expectedAccountsDbVersion})`,
  );
  console.log(
    `Account-DB's:       ${health.accountDbFiles} bestanden / ${health.accountCount} accounts (verouderd: ${health.outdatedAccountDbs})`,
  );
  console.log(`Omgevingsback-ups:  ${backups.length}`);

  let failed = 0;
  if (fs.existsSync(paths.accountsDbPath)) {
    const db = new DatabaseSync(paths.accountsDbPath, { readOnly: true });
    try {
      const check = verifyDatabaseIntegrity(db);
      console.log(`Integriteit accounts.db: ${check.ok ? 'OK' : `FOUT (${check.detail})`}`);
      if (!check.ok) failed++;
    } finally {
      db.close();
    }
  }

  if (fs.existsSync(paths.accountsDir)) {
    for (const file of fs.readdirSync(paths.accountsDir).filter((n) => n.endsWith('.db')).sort()) {
      const full = path.join(paths.accountsDir, file);
      const db = new DatabaseSync(full, { readOnly: true });
      try {
        const check = verifyDatabaseIntegrity(db);
        const ver = getAppliedSchemaVersion(db);
        console.log(
          `Integriteit ${file}: v${ver} — ${check.ok ? 'OK' : `FOUT (${check.detail})`}`,
        );
        if (!check.ok) failed++;
      } finally {
        db.close();
      }
    }
  }

  if (failed > 0 || !health.ok) {
    process.exit(1);
  }
}

function cmdListUsers(): void {
  const paths = getBackupPaths();
  const accounts = listAllAccounts();
  if (accounts.length === 0) {
    console.log('Geen accounts gevonden.');
    return;
  }
  console.log(`Gevonden accounts (${accounts.length}):`);
  for (const acc of accounts) {
    const dbPath = path.join(paths.accountsDir, `${acc.id}.db`);
    let info = 'DB ONTBREEKT';
    if (fs.existsSync(dbPath)) {
      const sizeKb = Math.round((fs.statSync(dbPath).size / 1024) * 10) / 10;
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const ver = getAppliedSchemaVersion(db);
        info = `v${ver}, ${sizeKb} KB`;
      } finally {
        db.close();
      }
    }
    const flags = [
      acc.isAdmin ? '[ADMIN]' : '',
      acc.disabled ? '[DISABLED]' : '',
    ]
      .filter(Boolean)
      .join(' ');
    console.log(
      `  - ${acc.username} (${acc.displayName})${flags ? ` ${flags}` : ''} | id=${acc.id} | ${info} | aangemaakt=${acc.createdAt}`,
    );
  }
}

async function cmdCreateUser(args: string[]): Promise<void> {
  const [rawUser, rawDisplay, rawPass] = args;
  const userCheck = validateUsername(rawUser);
  if (!userCheck.ok) throw new Error(userCheck.error);
  const passCheck = validatePassword(rawPass);
  if (!passCheck.ok) throw new Error(passCheck.error);
  if (!rawDisplay || !rawDisplay.trim()) {
    throw new Error('Weergavenaam is verplicht. Gebruik: create-user <gebruiker> <naam> <wachtwoord>');
  }

  if (findAccountByUsername(userCheck.username)) {
    throw new Error(`Gebruikersnaam "${userCheck.username}" bestaat al.`);
  }

  const hash = await hashPassword(passCheck.password);
  const account = createAccount(userCheck.username, rawDisplay.trim().slice(0, 80), hash);
  console.log(`[ADMIN] Account aangemaakt: ${account.username} (${account.displayName}) id=${account.id}`);
}

async function cmdResetPassword(args: string[]): Promise<void> {
  const [rawUser, rawPass] = args;
  const userCheck = validateUsername(rawUser);
  if (!userCheck.ok) throw new Error(userCheck.error);
  const passCheck = validatePassword(rawPass);
  if (!passCheck.ok) throw new Error(passCheck.error);

  const account = findAccountByUsername(userCheck.username);
  if (!account) {
    throw new Error(`Account "${userCheck.username}" niet gevonden.`);
  }

  const hash = await hashPassword(passCheck.password);
  updateAccountPassword(account.id, hash);
  console.log(`[ADMIN] Wachtwoord gereset voor "${account.username}". Alle oude sessies zijn ingetrokken.`);
}

function cmdRevokeSessions(args: string[]): void {
  const [rawUser] = args;
  if (!rawUser) {
    const count = revokeSessions();
    console.log(`[ADMIN] Alle actieve sessies ingetrokken (${count} sessie(s)).`);
    return;
  }
  const userCheck = validateUsername(rawUser);
  if (!userCheck.ok) throw new Error(userCheck.error);
  const account = findAccountByUsername(userCheck.username);
  if (!account) throw new Error(`Account "${userCheck.username}" niet gevonden.`);
  const count = revokeSessions(account.id);
  console.log(`[ADMIN] Sessies ingetrokken voor "${account.username}" (${count} sessie(s)).`);
}

function cmdDeleteUser(args: string[]): void {
  const [rawUser, flag] = args;
  const userCheck = validateUsername(rawUser);
  if (!userCheck.ok) throw new Error(userCheck.error);
  if (flag !== '--confirm') {
    throw new Error(
      `Bevestiging vereist. Gebruik: npm run admin -- delete-user ${userCheck.username} --confirm`,
    );
  }
  const account = findAccountByUsername(userCheck.username);
  if (!account) throw new Error(`Account "${userCheck.username}" niet gevonden.`);

  const snapshot = backupSingleAccountDb(account.id, 'pre-delete-user');
  if (snapshot) {
    console.log(`[ADMIN] Veiligheidskopie opgeslagen: ${snapshot}`);
  }
  deleteAccountRecord(account.id);
  console.log(`[ADMIN] Account "${account.username}" (${account.id}) verwijderd.`);
}

function cmdVerifyBackup(args: string[]): void {
  const target = args[0]?.trim();
  if (!target) throw new Error('Geef een back-upnaam of pad op.');
  const paths = getBackupPaths();
  const resolved = path.isAbsolute(target) ? target : path.resolve(paths.backupsDir, target);
  const result = verifyBackupDirectory(resolved);
  if (!result.ok) {
    console.error('[ADMIN] Back-up verificatie MISLUKT:');
    for (const err of result.errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log(
    `[ADMIN] Back-up OK: ${resolved} (${result.manifest.files.length} bestanden, app v${result.manifest.appVersion}, ${result.manifest.createdAt})`,
  );
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  switch (command) {
    case 'status':
      cmdStatus();
      break;
    case 'list-users':
      cmdListUsers();
      break;
    case 'create-user':
      await cmdCreateUser(args);
      break;
    case 'set-admin': {
      const [rawUser, rawFlag] = args;
      const userCheck = validateUsername(rawUser);
      if (!userCheck.ok) throw new Error(userCheck.error);
      if (rawFlag !== 'true' && rawFlag !== 'false') {
        throw new Error('Gebruik: npm run admin -- set-admin <gebruiker> <true|false>');
      }
      const account = findAccountByUsername(userCheck.username);
      if (!account) throw new Error(`Account "${userCheck.username}" niet gevonden.`);
      const updated = setAccountAdmin(account.id, rawFlag === 'true');
      console.log(
        `[ADMIN] ${updated.username} is nu ${updated.isAdmin ? 'beheerder' : 'standaardgebruiker'}.`,
      );
      break;
    }
    case 'enable-user':
    case 'disable-user': {
      const userCheck = validateUsername(args[0]);
      if (!userCheck.ok) throw new Error(userCheck.error);
      const account = findAccountByUsername(userCheck.username);
      if (!account) throw new Error(`Account "${userCheck.username}" niet gevonden.`);
      const disabled = command === 'disable-user';
      const updated = setAccountDisabled(account.id, disabled);
      console.log(
        `[ADMIN] Account "${updated.username}" is nu ${updated.disabled ? 'uitgeschakeld' : 'geactiveerd'}.`,
      );
      break;
    }
    case 'reset-password':
      await cmdResetPassword(args);
      break;
    case 'revoke-sessions':
      cmdRevokeSessions(args);
      break;
    case 'delete-user':
      cmdDeleteUser(args);
      break;
    case 'backup': {
      const { backupDir, manifest } = createEnvironmentBackup(args[0] || 'cli-manual');
      console.log(`[ADMIN] Back-up aangemaakt: ${backupDir} (${manifest.files.length} bestanden)`);
      break;
    }
    case 'list-backups': {
      const backups = listBackups();
      if (backups.length === 0) {
        console.log('Geen omgevingsback-ups gevonden.');
      } else {
        for (const b of backups) {
          console.log(`  - ${b.name} (${b.manifest.createdAt}, reden: ${b.manifest.reason}, bestanden: ${b.manifest.files.length})`);
        }
      }
      break;
    }
    case 'verify-backup':
      cmdVerifyBackup(args);
      break;
    case 'restore': {
      const target = args[0]?.trim();
      if (!target) throw new Error('Geef een back-upnaam of pad op.');
      const res = restoreEnvironmentBackup(target);
      initializeAllDatabases();
      console.log(`[ADMIN] Hersteld: ${res.restoredFiles.length} bestand(en).`);
      if (res.safetyBackupDir) {
        console.log(`[ADMIN] Rollback-kopie: ${res.safetyBackupDir}`);
      }
      break;
    }
    case 'migrate': {
      const res = initializeAllDatabases();
      console.log(
        `[ADMIN] Migraties klaar. accounts.db v${res.accountsDb.currentVersion}, ${res.accountDbs.length} account-DB('s) gecontroleerd.`,
      );
      break;
    }
    case 'checkpoint':
      checkpointAllDatabases();
      console.log('[ADMIN] WAL checkpoints uitgevoerd op alle databases.');
      break;
    default:
      console.error(`Onbekend commando: ${command}\n`);
      printHelp();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('[ADMIN] Fout:', err instanceof Error ? err.message : err);
  process.exit(1);
});

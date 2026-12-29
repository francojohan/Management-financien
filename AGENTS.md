# AGENTS.md — Engineering & Production Reliability Philosophy

This repository (**VermogenBeheer**) stores sensitive personal financial data across isolated per-account SQLite databases (`data/accounts.db` + `data/accounts/<uuid>.db`). Every change—especially to the database schema, server, authentication, dependencies, or Docker pipeline—must follow the principles below.

## Core Philosophy

### 0. Dual-Mode Architecture (Always Keep Both Working)
This repository intentionally supports **two environments side by side**:
- **Google AI Studio / Firebase (Sandbox & Testing):** Used to test, iterate, and experiment with changes safely.
- **Docker / Standalone SQLite (Production):** Used on the NAS to host real household financial data offline/privately.

Rules:
- **Never** remove `firebase`, `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`, `FirebaseFinanceProvider.tsx`, or `@firebase/eslint-plugin-security-rules`.
- Keep `npm run dev` and `npm run build` working with Firebase intact; standalone-only stripping applies **only** when `VITE_STANDALONE_ONLY=true` (`npm run build:standalone` and `Dockerfile`).
- Keep `AI_REQUIRE_AUTH` environment-driven: `true` in Docker production (`Dockerfile` / `docker-compose.yml`), unset/optional in AI Studio so Firebase snapshot mode continues to work.
- Any new data field, collection, or validation rule must be kept in sync across **both** SQLite (`server/migrations.ts`, `server.ts`) and Firebase (`firestore.rules`, `FirebaseFinanceProvider.tsx`, `src/types/finance.ts`).

### 1. Prove It Works Before Building or Deploying
No Docker image may be built, pushed, or deployed until the system verifies itself automatically. The CI pipeline (`.github/workflows/docker-publish.yml`) enforces three mandatory gates before publishing:
1. **Static & build verification:** `npm run lint` (`tsc --noEmit`) and `npm run build:standalone`.
2. **Automated self-check:** `npm run self-check` (`scripts/self-check.ts`), which runs in an isolated temporary `DATA_DIR` and verifies:
   - Fresh database initialization and latest migration version.
   - Password hashing (`scrypt`) and session token verification.
   - Migration idempotency (re-running applies 0 duplicate migrations).
   - Upgrade path from a legacy pre-migration database with existing data preserved and a pre-migration backup created.
   - Full environment backup with `manifest.json`, SHA-256 checksums, and SQLite `PRAGMA integrity_check`.
   - Disaster recovery restore after simulated catastrophic data wipe (including automatic `pre-restore-rollback` safety snapshot).
3. **Container smoke test:** Build the image, start it with a temporary volume, confirm `GET /api/health` returns `"status":"ok"`, run `npm run self-check` and `npm run backup` **inside the built container**, and only then publish multi-arch images.

### 2. Every Database Change Must Be Safely Upgradable
- **Never** modify, delete, or reorder an already-released migration in `server/migrations.ts`. Always append a new migration with the next sequential `version`.
- **Never** put ad-hoc `ALTER TABLE` statements inside request handlers or `withAccountDb` queries.
- All schema changes must run **transactionally** (`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`), be recorded in `schema_migrations`, and pass `PRAGMA integrity_check`.
- Always preserve backward compatibility with existing user data and legacy databases missing newer columns or `schema_migrations`.
- Migrations run **once on startup** via `initializeAllDatabases()` (and via `npm run migrate`).

### 3. Always Take a Verified Safety Net Before Destructive Operations
- Before applying any pending migration to an existing database containing user tables, the migration runner automatically writes a WAL-consistent `VACUUM INTO` snapshot to `data/backups/pre-migration/`.
- Before `POST /api/workspace/restore-json` with `mode === 'replace'`, the server automatically creates a verified single-account snapshot via `backupSingleAccountDb()`. If the snapshot fails, the restore is aborted.
- Before `restoreEnvironmentBackup()` overwrites live files, it verifies `manifest.json`, SHA-256 checksums, and `PRAGMA integrity_check`, then creates a `pre-restore-rollback` snapshot of the current environment.
- Never instruct users to copy live SQLite files while the server is running; always use `npm run backup` (`VACUUM INTO`) or stop the container first.

### 4. Production Hygiene & Security
- Keep `node:24.24-slim` (or newer pinned Node 24 LTS patch) in `Dockerfile` and CI to satisfy `@firebase/*` (`>=24.12.0`).
- Keep `AI_REQUIRE_AUTH=true` in Docker so unauthenticated callers cannot consume server AI credentials.
- Use `ALLOW_REGISTRATION=false` once all household accounts exist.
- Never swallow exceptions silently in server routes; log contextual errors to `stderr`.
- Always reuse shared cascade helpers (`deleteWorkspaceItem`) so API and AI deletions never leave orphaned records.
- Handle `SIGTERM` / `SIGINT` gracefully by closing the HTTP server and running `checkpointAllDatabases()`.

### 5. Versioning & Release Strategy
`package.json` (`"version"`) is the **single source of truth** for the app version. It is automatically surfaced in:
- The web interface sidebar footer (`vX.Y.Z · NAS` / `vX.Y.Z · Cloud`) via Vite's `__APP_VERSION__` define.
- `GET /api/health` (`"version"` field).
- Every environment backup's `manifest.json` (`"appVersion"` field).
- Server startup logs.

Follow **Semantic Versioning (`MAJOR.MINOR.PATCH`)**:
- **PATCH (`1.0.x`)**: Bug fixes, security patches, dependency bumps, UI tweaks, or CI/doc fixes that do not alter the database schema or break existing backups.
- **MINOR (`1.x.0`)**: Backward-compatible new features, new endpoints, CLI commands, or **additive** DB migrations (e.g., new tables/columns/indexes).
- **MAJOR (`x.0.0`)**: Breaking changes to backup format, API contracts, auth model, or destructive/irreversible DB migrations.

Release workflow:
1. Bump `"version"` in `package.json` (and keep `package-lock.json` in sync via `npm install` when possible).
2. Confirm `npm run lint`, `npm run build:standalone`, and `npm run self-check` pass.
3. Push to a branch/PR and wait for both CI gates (`verify` + `smoke-test`) to pass.
4. Tag the release commit with the matching Git tag: `git tag vX.Y.Z && git push origin vX.Y.Z`. GitHub Actions publishes immutable `vX.Y.Z` and `X.Y` tags to GHCR.
5. **Production NAS updates should pin the `vX.Y.Z` tag** in `docker-compose.yml` so rollbacks simply restore a pre-upgrade backup and revert to the previous `vX.Y.Z` tag.
6. Database schema versions (`schema_migrations`) are **independent** of the app version and increment monotonically (`1, 2, 3...`). Never reset them on a release bump.

### 6. Checklist When Making Changes
- [ ] If you changed `server/migrations.ts`, did you append a new versioned migration and keep `npm run self-check` passing (including the legacy upgrade test)?
- [ ] If you added or updated a dependency, did you check for known CVEs (note: `xlsx` uses the patched SheetJS CDN tarball, not npm `0.18.5`) and regenerate `package-lock.json`?
- [ ] If you added a new data collection or relation, did you update `deleteWorkspaceItem`, `backupExporter.ts`, `restore-json`, and `self-check.ts`?
- [ ] Does `npm run lint`, `npm run build:standalone`, and `npm run self-check` pass locally before pushing?

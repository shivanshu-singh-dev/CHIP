# CHIP — Native Windows PostgreSQL Setup & Recovery Guide (`docs/DATABASE_SETUP.md`)

> **Platform Scope Notice:** CHIP uses a **native PostgreSQL 17 installation** (no Docker or containers). All commands and service checks in this guide were verified directly on **Windows 10/11** (`postgresql-x64-17`). Linux/macOS environments follow equivalent PostgreSQL 17 role/database provisioning steps, though Linux commands have not been directly verified in this assessment.

---

## 1. Install Native PostgreSQL 17 on Windows

Installing PostgreSQL as a Windows service requires **Administrator** approval.

### Option A — Windows Package Manager (`winget`, Official Package)
Run in an **Administrator PowerShell** terminal:

```powershell
winget install --id PostgreSQL.PostgreSQL.17 --source winget
```

- **Publisher:** PostgreSQL Global Development Group (`https://www.postgresql.org/download/windows/`)
- Keep port **`5432`** (default) and store your local `postgres` superuser password securely (never place real passwords into repository files or logs).

### Option B — Official EDB Windows Graphical Installer
1. Download the PostgreSQL 17 Windows x86-64 installer from https://www.postgresql.org/download/windows/.
2. Install PostgreSQL Server, pgAdmin 4, and Command Line Tools (`psql`) on default port `5432`.
3. Add `C:\Program Files\PostgreSQL\17\bin` to `PATH` if `psql` is not recognized.

---

## 2. Verify Windows Service Status

```powershell
Get-Service | Where-Object { $_.Name -match 'postgres' -or $_.DisplayName -match 'postgres' }
```

If stopped, start it from an Administrator PowerShell:

```powershell
Start-Service postgresql-x64-17
```

---

## 3. Create CHIP Database Role and Database

Run [`backend/db/bootstrap.sql`](../backend/db/bootstrap.sql) using `psql` (keeping PowerShell single quotes around `'chip_password=...'` so special characters are not expanded):

```powershell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -v 'chip_password=YOUR_LOCAL_CHIP_APP_PASSWORD' -f backend/db/bootstrap.sql
```

Alternatively, execute the equivalent role and database creation SQL in **pgAdmin 4** using your own local password for `chip_app`.

---

## 4. Configure `.env` and Run Migrations (`001`–`008`)

1. Copy `.env.example` to `.env`:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Edit `.env` and replace `CHANGE_ME_LOCAL_DB_PASSWORD` in `DATABASE_URL` with your local `chip_app` password:

   ```env
   DATABASE_URL=postgres://chip_app:<YOUR_LOCAL_CHIP_APP_PASSWORD>@localhost:5432/chip
   ```

3. Apply all `8` migrations (`001`–`008`) and verify all `26` tables:

   ```powershell
   npm run migrate
   npm run db:check
   ```

4. Optionally seed synthetic demonstration records (non-destructive, idempotent):

   ```powershell
   npm run seed:demo
   ```

5. Start the backend (`npm run dev:backend`) and verify `http://localhost:4000/api/health/db` returns `{"status":"connected"}`.

---

## 5. Recovery & Troubleshooting

- **`psql` not recognized:** Open a new terminal or add `C:\Program Files\PostgreSQL\17\bin` to your Windows `PATH`.
- **Connection refused (`ECONNREFUSED`) on port `5432`:** Confirm `postgresql-x64-17` service state is `Running`.
- **Password authentication failed (`28P01`):** Verify the `chip_app` password in PostgreSQL matches `DATABASE_URL` in `.env` (URL-encode special characters like `@`, `:`, `/`, `#` if used).
- **Schema reset (local dev only — destroys local test data):** Drop and recreate the local `chip` database as `postgres`, re-run `backend/db/bootstrap.sql`, and re-run `npm run migrate`.

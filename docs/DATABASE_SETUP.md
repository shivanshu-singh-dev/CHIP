# CHIP — Native Windows PostgreSQL Setup & Recovery Guide

CHIP uses a **native Windows PostgreSQL installation** (no Docker or containers). Follow these steps once on the local Windows workstation to install PostgreSQL, provision the `chip` database, and verify connectivity from the Node.js backend.

---

## 1. Install Native PostgreSQL on Windows

Verified environment check on this host confirmed no existing PostgreSQL Windows service or installation (`C:\Program Files\PostgreSQL`). Installing PostgreSQL as a Windows service requires **Administrator (UAC) approval**.

Choose either official option:

### Option A — Official Windows Package Manager (`winget`, Official PostgreSQL Package)
Run in an **Administrator PowerShell** terminal:

```powershell
winget install --id PostgreSQL.PostgreSQL.17 --source winget
```

- **Publisher:** PostgreSQL Global Development Group (`https://www.postgresql.org/download/windows/`)
- **Installer source:** `https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64.exe`
- **SHA256:** `b783e094354ddabacad02b4dc9eb89ca7ef901a05c53e430ebef8ac8324a96e9`

During setup (or interactive installer):
- Keep port **`5432`** (default).
- Choose and store a strong `postgres` superuser password locally in a password manager (never paste it into repo files or logs).

### Option B — Official EDB Windows Graphical Installer
1. Download the Windows x86-64 installer from https://www.postgresql.org/download/windows/ (EnterpriseDB link).
2. Run as Administrator, install PostgreSQL Server, pgAdmin 4, and Command Line Tools (`psql`).
3. Leave port `5432` and locale defaults unless another service already uses `5432`.

Add PostgreSQL `bin` to `PATH` if `psql` is not recognized after installation (typically `C:\Program Files\PostgreSQL\17\bin`).

---

## 2. Verify Windows Service Status

Check that the PostgreSQL service is running:

```powershell
Get-Service | Where-Object { $_.Name -match 'postgres' -or $_.DisplayName -match 'postgres' }
```

If stopped, start it from an Administrator PowerShell:

```powershell
Start-Service postgresql-x64-17
```

---

## 3. Create CHIP Database Role and Database

Using `psql` (run from `S:\CHIP`, entering your `postgres` superuser password when prompted and supplying a separate strong local password for `chip_app`; keep PowerShell single quotes around `'chip_password=...'` so special characters are not expanded):

```powershell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -v 'chip_password=YOUR_LOCAL_CHIP_APP_PASSWORD' -f backend/db/bootstrap.sql
```

Or run the equivalent `CREATE ROLE` / `CREATE DATABASE` SQL statements inside **pgAdmin 4** Query Tool, supplying your own local password for `chip_app`.

---

## 4. Configure `.env` and Run Migrations

1. Copy `.env.example` to `.env`:

   ```powershell
   Copy-Item .env.example .env
   ```

2. Edit `.env` and set `DATABASE_URL` with your local `chip_app` password:

   ```env
   DATABASE_URL=postgres://chip_app:<YOUR_LOCAL_CHIP_APP_PASSWORD>@localhost:5432/chip
   ```

3. Verify PostgreSQL connectivity and run the initial M1 schema migration:

   ```powershell
   npm run migrate
   npm run db:check
   ```

4. Start the backend and check live DB health:

   ```powershell
   npm --workspace=backend start
   # Check http://localhost:4000/api/health/db
   ```

---

## 5. Recovery & Troubleshooting

- **`psql` not recognized:** Open a new terminal or add `C:\Program Files\PostgreSQL\17\bin` to the Windows user/system `PATH`.
- **Connection refused (`ECONNREFUSED`) on port `5432`:** Verify the `postgresql-x64-17` service is `Running` via `services.msc` or `Get-Service *postgres*`.
- **Password authentication failed (`28P01`):** Verify the `chip_app` password in PostgreSQL matches `DATABASE_URL` in `.env` (URL-encode special characters such as `@`, `:`, `/`, `#` if used in the password).
- **Schema reset (local development only):** Drop and recreate the `chip` database as `postgres` (`DROP DATABASE chip;`), re-run `backend/db/bootstrap.sql`, and re-run `npm run migrate`.

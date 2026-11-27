-- CHIP PostgreSQL Local Bootstrap Script (Windows Native)
-- Run as PostgreSQL superuser (postgres) after installing PostgreSQL.
-- Example in PowerShell (single quotes prevent variable expansion):
--   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -v 'chip_password=YOUR_LOCAL_PASSWORD' -f backend/db/bootstrap.sql
-- Never commit real passwords into any file.

SELECT 'Creating role chip_app if missing...' AS status;
SELECT format('CREATE ROLE chip_app WITH LOGIN PASSWORD %L', :'chip_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chip_app')\gexec

SELECT 'Creating database chip if missing...' AS status;
SELECT 'CREATE DATABASE chip OWNER chip_app ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'chip')\gexec

ALTER DATABASE chip OWNER TO chip_app;
\connect chip
GRANT ALL ON SCHEMA public TO chip_app;

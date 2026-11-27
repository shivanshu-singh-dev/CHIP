-- CHIP PostgreSQL Local Bootstrap Script (Windows Native)
-- Run as PostgreSQL superuser (postgres) after installing PostgreSQL.
-- IMPORTANT: Set a strong password via psql -v chip_password="'YOUR_LOCAL_PASSWORD'"
-- or replace the placeholder manually in your local session before executing.
-- Never commit real passwords into any file.

SELECT 'Creating role chip_app if missing...' AS status;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chip_app') THEN
    EXECUTE format('CREATE ROLE chip_app WITH LOGIN PASSWORD %L', :'chip_password');
  END IF;
END
$$;

SELECT 'Creating database chip if missing...' AS status;
SELECT 'CREATE DATABASE chip OWNER chip_app ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'chip')\gexec

ALTER DATABASE chip OWNER TO chip_app;
\connect chip
GRANT ALL ON SCHEMA public TO chip_app;

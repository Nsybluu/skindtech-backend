import 'dotenv/config';
import { Pool, type PoolClient } from 'pg';

import { readRequiredPostgresUrl } from '../config/database-url.js';

const migratorRole = 'skindtech_migrator';
const applicationRole = 'skindtech_app';

function readSecret(name: string): string {
  const value = process.env[name];
  if (!value || Buffer.byteLength(value, 'utf8') < 16) {
    throw new Error(`${name} must contain at least 16 bytes`);
  }
  return value;
}

async function executeFormatted(
  client: PoolClient,
  template: string,
  values: readonly string[],
): Promise<void> {
  const result = await client.query<{ command: string }>(
    'SELECT format($1::text, VARIADIC $2::text[]) AS command',
    [template, values],
  );
  const command = result.rows[0]?.command;
  if (!command) throw new Error('PostgreSQL did not produce a provisioning command');
  await client.query(command);
}

async function ensureRoles(client: PoolClient, migratorPassword: string, appPassword: string) {
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${migratorRole}') THEN
        CREATE ROLE ${migratorRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${applicationRole}') THEN
        CREATE ROLE ${applicationRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      END IF;
    END
    $$
  `);

  await executeFormatted(
    client,
    'ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION',
    [migratorRole, migratorPassword],
  );
  await executeFormatted(
    client,
    'ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION',
    [applicationRole, appPassword],
  );
}

async function transferExistingObjects(client: PoolClient): Promise<void> {
  await client.query(`
    DO $$
    DECLARE item record;
    BEGIN
      FOR item IN
        SELECT CASE c.relkind
          WHEN 'S' THEN format('ALTER SEQUENCE %I.%I OWNER TO ${migratorRole}', n.nspname, c.relname)
          WHEN 'v' THEN format('ALTER VIEW %I.%I OWNER TO ${migratorRole}', n.nspname, c.relname)
          WHEN 'm' THEN format('ALTER MATERIALIZED VIEW %I.%I OWNER TO ${migratorRole}', n.nspname, c.relname)
          WHEN 'f' THEN format('ALTER FOREIGN TABLE %I.%I OWNER TO ${migratorRole}', n.nspname, c.relname)
          ELSE format('ALTER TABLE %I.%I OWNER TO ${migratorRole}', n.nspname, c.relname)
        END AS command
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'S', 'v', 'm', 'f')
      LOOP
        EXECUTE item.command;
      END LOOP;
    END
    $$
  `);
}

async function grantLeastPrivilegeAccess(client: PoolClient): Promise<void> {
  const database = await client.query<{ database: string }>('SELECT current_database() AS database');
  const databaseName = database.rows[0]?.database;
  if (!databaseName) throw new Error('Could not determine the current database');
  await executeFormatted(
    client,
    `GRANT CONNECT, CREATE ON DATABASE %I TO ${migratorRole}`,
    [databaseName],
  );
  await executeFormatted(client, `GRANT CONNECT ON DATABASE %I TO ${applicationRole}`, [databaseName]);

  await client.query(`
    ALTER SCHEMA public OWNER TO ${migratorRole};
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CREATE ON SCHEMA public FROM ${applicationRole};
    GRANT USAGE ON SCHEMA public TO ${applicationRole};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${applicationRole};
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${applicationRole};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${migratorRole} IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${applicationRole};
    ALTER DEFAULT PRIVILEGES FOR ROLE ${migratorRole} IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO ${applicationRole};

    DO $$
    BEGIN
      IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        REVOKE ALL PRIVILEGES ON TABLE schema_migrations FROM ${applicationRole};
      END IF;
    END
    $$;
  `);
}

async function main(): Promise<void> {
  const pool = new Pool({
    connectionString: readRequiredPostgresUrl('DATABASE_ADMIN_URL'),
    max: 1,
    application_name: 'skindtech-role-provisioner',
  });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await ensureRoles(
      client,
      readSecret('SKINDTECH_MIGRATOR_PASSWORD'),
      readSecret('SKINDTECH_APP_PASSWORD'),
    );
    await transferExistingObjects(client);
    await grantLeastPrivilegeAccess(client);
    await client.query('COMMIT');
    console.log('Database roles and least-privilege grants are ready');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Role provisioning failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

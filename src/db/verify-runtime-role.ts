import 'dotenv/config';
import { Pool } from 'pg';

import { readRequiredPostgresUrl } from '../config/database-url.js';

type RoleState = {
  role: string;
  rolsuper: boolean;
  rolcreatedb: boolean;
  rolcreaterole: boolean;
};

async function main(): Promise<void> {
  const pool = new Pool({
    connectionString: readRequiredPostgresUrl('DATABASE_URL'),
    max: 1,
    application_name: 'skindtech-runtime-role-verifier',
  });
  const client = await pool.connect();

  try {
    const roleResult = await client.query<RoleState>(`
      SELECT current_user AS role, rolsuper, rolcreatedb, rolcreaterole
      FROM pg_roles
      WHERE rolname = current_user
    `);
    const role = roleResult.rows[0];
    if (!role) throw new Error('Could not inspect the runtime database role');
    if (role.role !== 'skindtech_app' || role.rolsuper || role.rolcreatedb || role.rolcreaterole) {
      throw new Error('DATABASE_URL is not using the least-privilege skindtech_app role');
    }

    await client.query('SELECT id FROM users LIMIT 0');

    let ddlWasBlocked = false;
    await client.query('BEGIN');
    try {
      await client.query('CREATE TABLE public.__skindtech_runtime_ddl_probe (id integer)');
    } catch (error) {
      ddlWasBlocked = (error as { code?: string }).code === '42501';
    } finally {
      await client.query('ROLLBACK');
    }
    if (!ddlWasBlocked) {
      throw new Error('Runtime role unexpectedly has permission to create public tables');
    }

    console.log('Runtime database role is least-privilege and can read application tables');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Runtime role verification failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import 'dotenv/config';
import { Pool, type PoolClient } from 'pg';

import { readRequiredPostgresUrl } from '../config/database-url.js';

type Migration = {
  version: string;
  name: string;
  checksum: string;
  sql: string;
};

type AppliedMigration = {
  version: string;
  name: string;
  checksum: string;
  applied_at: Date;
};

const migrationDirectory = fileURLToPath(new URL('../../migrations/', import.meta.url));
const migrationFilenamePattern = /^(\d{3,})_([a-z0-9_]+)\.sql$/;
const migrationLockId = 83_110_421;

const baselineColumns: Record<string, readonly string[]> = {
  users: [
    'id',
    'email',
    'password_hash',
    'display_name',
    'avatar_url',
    'preferred_language',
    'created_at',
    'updated_at',
  ],
  auth_accounts: ['id', 'user_id', 'provider', 'provider_user_id', 'created_at'],
  skin_profiles: [
    'id',
    'user_id',
    'skin_type',
    'sensitivity',
    'main_concerns',
    'ingredients_to_avoid',
    'created_at',
    'updated_at',
  ],
  user_consents: ['id', 'user_id', 'consent_type', 'granted', 'policy_version', 'created_at'],
  scans: [
    'id',
    'user_id',
    'status',
    'acne_count',
    'amount_level',
    'severity',
    'model_name',
    'model_version',
    'skin_profile_snapshot',
    'started_at',
    'completed_at',
    'created_at',
  ],
  scan_detections: [
    'id',
    'scan_id',
    'acne_type',
    'confidence',
    'x',
    'y',
    'width',
    'height',
    'created_at',
  ],
  scan_images: [
    'id',
    'scan_id',
    'image_type',
    'storage_key',
    'mime_type',
    'width',
    'height',
    'created_at',
  ],
  recommendations: [
    'id',
    'scan_id',
    'user_id',
    'source',
    'content',
    'llm_provider',
    'model_name',
    'prompt_version',
    'created_at',
  ],
  chat_conversations: [
    'id',
    'user_id',
    'related_scan_id',
    'title',
    'created_at',
    'updated_at',
  ],
  chat_messages: [
    'id',
    'conversation_id',
    'role',
    'content',
    'model_name',
    'context_snapshot',
    'created_at',
  ],
};

function checksum(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function loadMigrations(): Promise<Migration[]> {
  const filenames = (await readdir(migrationDirectory))
    .filter((filename) => migrationFilenamePattern.test(filename))
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }));

  if (filenames.length === 0) {
    throw new Error(`No migration files found in ${migrationDirectory}`);
  }

  const migrations = await Promise.all(
    filenames.map(async (filename): Promise<Migration> => {
      const match = migrationFilenamePattern.exec(filename);
      if (!match?.[1] || !match[2]) {
        throw new Error(`Invalid migration filename: ${filename}`);
      }

      const sql = await readFile(new URL(`../../migrations/${filename}`, import.meta.url), 'utf8');
      if (!sql.trim()) {
        throw new Error(`Migration is empty: ${filename}`);
      }

      return {
        version: match[1],
        name: match[2],
        checksum: checksum(sql),
        sql,
      };
    }),
  );

  const duplicateVersion = migrations.find(
    (migration, index) => migrations.findIndex((item) => item.version === migration.version) !== index,
  );
  if (duplicateVersion) {
    throw new Error(`Duplicate migration version: ${duplicateVersion.version}`);
  }

  return migrations;
}

async function ensureMigrationTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version varchar(20) PRIMARY KEY,
      name text NOT NULL,
      checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
    REVOKE ALL PRIVILEGES ON TABLE schema_migrations FROM skindtech_app
  `);
}

async function readAppliedMigrations(client: PoolClient): Promise<Map<string, AppliedMigration>> {
  const result = await client.query<AppliedMigration>(`
    SELECT version, name, checksum, applied_at
    FROM schema_migrations
    ORDER BY version
  `);
  return new Map(result.rows.map((migration) => [migration.version, migration]));
}

function verifyAppliedMigrations(
  migrations: Migration[],
  appliedMigrations: Map<string, AppliedMigration>,
): void {
  const migrationByVersion = new Map(migrations.map((migration) => [migration.version, migration]));

  for (const applied of appliedMigrations.values()) {
    const file = migrationByVersion.get(applied.version);
    if (!file) {
      throw new Error(`Applied migration ${applied.version}_${applied.name} has no local SQL file`);
    }
    if (file.name !== applied.name || file.checksum !== applied.checksum.trim()) {
      throw new Error(
        `Applied migration ${applied.version}_${applied.name} differs from its local SQL file`,
      );
    }
  }
}

async function inspectLegacySchema(client: PoolClient): Promise<'empty' | 'complete'> {
  const expectedTables = Object.keys(baselineColumns);
  const result = await client.query<{ table_name: string; column_name: string }>(
    `
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY($1::text[])
    `,
    [expectedTables],
  );

  if (result.rows.length === 0) return 'empty';

  const actualColumns = new Map<string, Set<string>>();
  for (const row of result.rows) {
    const columns = actualColumns.get(row.table_name) ?? new Set<string>();
    columns.add(row.column_name);
    actualColumns.set(row.table_name, columns);
  }

  const missing: string[] = [];
  for (const [table, columns] of Object.entries(baselineColumns)) {
    const actual = actualColumns.get(table);
    if (!actual) {
      missing.push(`table ${table}`);
      continue;
    }
    for (const column of columns) {
      if (!actual.has(column)) missing.push(`${table}.${column}`);
    }
  }

  if (missing.length > 0) {
    throw new Error(`Existing database is not compatible with migration 001; missing: ${missing.join(', ')}`);
  }

  return 'complete';
}

async function recordMigration(client: PoolClient, migration: Migration): Promise<void> {
  await client.query(
    `INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)`,
    [migration.version, migration.name, migration.checksum],
  );
}

async function baselineLegacySchema(
  client: PoolClient,
  migrations: Migration[],
  appliedMigrations: Map<string, AppliedMigration>,
): Promise<void> {
  const initialMigration = migrations.find((migration) => migration.version === '001');
  if (!initialMigration || appliedMigrations.has(initialMigration.version)) return;

  const schemaState = await inspectLegacySchema(client);
  if (schemaState === 'empty') return;

  await client.query('BEGIN');
  try {
    await recordMigration(client, initialMigration);
    await client.query('COMMIT');
    console.log(`Baselined ${initialMigration.version}_${initialMigration.name} (existing schema verified)`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }

  appliedMigrations.set(initialMigration.version, {
    version: initialMigration.version,
    name: initialMigration.name,
    checksum: initialMigration.checksum,
    applied_at: new Date(),
  });
}

async function applyMigration(client: PoolClient, migration: Migration): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(migration.sql);
    await recordMigration(client, migration);
    await client.query('COMMIT');
    console.log(`Applied ${migration.version}_${migration.name}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

function printStatus(migrations: Migration[], appliedMigrations: Map<string, AppliedMigration>): void {
  console.table(
    migrations.map((migration) => {
      const applied = appliedMigrations.get(migration.version);
      return {
        version: migration.version,
        name: migration.name,
        status: applied ? 'applied' : 'pending',
        appliedAt: applied?.applied_at.toISOString() ?? '-',
      };
    }),
  );
}

async function main(): Promise<void> {
  const migrations = await loadMigrations();
  const pool = new Pool({
    connectionString: readRequiredPostgresUrl('DATABASE_MIGRATION_URL'),
    max: 1,
    application_name: 'skindtech-migrator',
  });

  try {
    const client = await pool.connect();
    let locked = false;

    try {
      await client.query('SELECT pg_advisory_lock($1)', [migrationLockId]);
      locked = true;
      await ensureMigrationTable(client);

      const appliedMigrations = await readAppliedMigrations(client);
      verifyAppliedMigrations(migrations, appliedMigrations);

      if (process.argv.includes('--status')) {
        printStatus(migrations, appliedMigrations);
        return;
      }

      await baselineLegacySchema(client, migrations, appliedMigrations);

      let appliedCount = 0;
      for (const migration of migrations) {
        if (appliedMigrations.has(migration.version)) continue;
        await applyMigration(client, migration);
        appliedMigrations.set(migration.version, {
          version: migration.version,
          name: migration.name,
          checksum: migration.checksum,
          applied_at: new Date(),
        });
        appliedCount += 1;
      }

      if (appliedCount === 0) console.log('Database is already up to date');
    } finally {
      if (locked) await client.query('SELECT pg_advisory_unlock($1)', [migrationLockId]);
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

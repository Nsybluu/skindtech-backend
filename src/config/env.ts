import 'dotenv/config';

function readInteger(name: string, fallback: number, minimum = 1): number {
  const rawValue = process.env[name]?.trim();
  if (!rawValue) return fallback;

  const value = Number(rawValue);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`${name} must be an integer greater than or equal to ${minimum}`);
  }
  return value;
}

function readDatabaseUrl(): string {
  const value = process.env.DATABASE_URL?.trim();
  if (!value) {
    throw new Error('DATABASE_URL is required');
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL must use the postgresql:// or postgres:// protocol');
  }
  return value;
}

function readOrigins(): string[] {
  return (process.env.CLIENT_ORIGINS ?? 'http://localhost:8081,http://localhost:19006')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV?.trim() || 'development',
  port: readInteger('PORT', 3000),
  databaseUrl: readDatabaseUrl(),
  databasePoolMax: readInteger('DATABASE_POOL_MAX', 10),
  databaseIdleTimeoutMs: readInteger('DATABASE_IDLE_TIMEOUT_MS', 30_000),
  databaseConnectionTimeoutMs: readInteger('DATABASE_CONNECTION_TIMEOUT_MS', 5_000),
  aiServiceUrl: process.env.AI_SERVICE_URL?.trim() || 'http://localhost:8000',
  aiTimeoutMs: readInteger('AI_TIMEOUT_MS', 30_000),
  maxUploadBytes: readInteger('MAX_UPLOAD_BYTES', 10 * 1024 * 1024),
  clientOrigins: readOrigins(),
});

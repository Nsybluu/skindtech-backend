import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import 'dotenv/config';

import { readRequiredPostgresUrl } from './database-url.js';

function readInteger(name: string, fallback: number, minimum = 1): number {
  const rawValue = process.env[name]?.trim();
  if (!rawValue) return fallback;

  const value = Number(rawValue);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`${name} must be an integer greater than or equal to ${minimum}`);
  }
  return value;
}

function readOrigins(): string[] {
  return (process.env.CLIENT_ORIGINS ?? 'http://localhost:8081,http://localhost:19006')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function readStringList(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

function readLlmProvider(): 'off' | 'ollama' {
  const value = process.env.LLM_PROVIDER?.trim().toLowerCase() || 'off';
  if (value !== 'off' && value !== 'ollama') {
    throw new Error('LLM_PROVIDER must be off or ollama');
  }
  return value;
}

function readMailProvider(nodeEnv: string): 'off' | 'console' | 'resend' {
  const value = process.env.MAIL_PROVIDER?.trim().toLowerCase() || 'off';
  if (value !== 'off' && value !== 'console' && value !== 'resend') {
    throw new Error('MAIL_PROVIDER must be off, console or resend');
  }
  if (value === 'console' && nodeEnv === 'production') {
    throw new Error('MAIL_PROVIDER=console prints codes to the log and is not allowed in production');
  }
  if (value === 'resend' && (!process.env.RESEND_API_KEY?.trim() || !process.env.MAIL_FROM?.trim())) {
    throw new Error('MAIL_PROVIDER=resend needs RESEND_API_KEY and MAIL_FROM');
  }
  return value;
}

function readHttpUrl(name: string, fallback: string): string {
  const value = process.env[name]?.trim() || fallback;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`${name} must use http:// or https://`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${name} must not contain credentials`);
  }
  return parsed.toString().replace(/\/$/, '');
}

function readR2Config(): {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  trainingBucket: string;
} | null {
  const values = {
    accountId: process.env.R2_ACCOUNT_ID?.trim() || '',
    accessKeyId: process.env.R2_ACCESS_KEY_ID?.trim() || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY?.trim() || '',
    trainingBucket: process.env.R2_TRAINING_BUCKET?.trim() || '',
  };
  const configuredCount = Object.values(values).filter(Boolean).length;
  if (configuredCount === 0) return null;
  if (configuredCount !== Object.keys(values).length) {
    throw new Error(
      'R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_TRAINING_BUCKET must be set together',
    );
  }
  return values;
}

function readJwtAccessSecret(nodeEnv: string): string {
  const directValue = process.env.JWT_ACCESS_SECRET?.trim();
  if (directValue) {
    if (Buffer.byteLength(directValue, 'utf8') < 32) {
      throw new Error('JWT_ACCESS_SECRET must contain at least 32 bytes');
    }
    return directValue;
  }

  const configuredFile = process.env.JWT_ACCESS_SECRET_FILE?.trim();
  const secretFile = configuredFile || (nodeEnv === 'production' ? '' : '.jwt-access-secret');
  if (!secretFile) {
    throw new Error('JWT_ACCESS_SECRET or JWT_ACCESS_SECRET_FILE is required');
  }

  let fileValue: string;
  try {
    fileValue = readFileSync(resolve(process.cwd(), secretFile), 'utf8').trim();
  } catch {
    throw new Error(`Could not read JWT access secret file: ${secretFile}`);
  }

  if (Buffer.byteLength(fileValue, 'utf8') < 32) {
    throw new Error('JWT access secret file must contain at least 32 bytes');
  }
  return fileValue;
}

const nodeEnv = process.env.NODE_ENV?.trim() || 'development';

export const env = Object.freeze({
  nodeEnv,
  port: readInteger('PORT', 3000),
  databaseUrl: readRequiredPostgresUrl('DATABASE_URL'),
  databasePoolMax: readInteger('DATABASE_POOL_MAX', 10),
  databaseIdleTimeoutMs: readInteger('DATABASE_IDLE_TIMEOUT_MS', 30_000),
  databaseConnectionTimeoutMs: readInteger('DATABASE_CONNECTION_TIMEOUT_MS', 5_000),
  jwtAccessSecret: readJwtAccessSecret(nodeEnv),
  jwtAccessTokenTtlSeconds: readInteger('JWT_ACCESS_TOKEN_TTL_SECONDS', 15 * 60),
  refreshTokenTtlDays: readInteger('REFRESH_TOKEN_TTL_DAYS', 30),
  refreshReuseGraceSeconds: readInteger('REFRESH_REUSE_GRACE_SECONDS', 15, 0),
  accessRotationGraceSeconds: readInteger('ACCESS_ROTATION_GRACE_SECONDS', 60, 0),
  sessionPurgeIntervalMs: readInteger('SESSION_PURGE_INTERVAL_MS', 24 * 60 * 60 * 1_000, 60_000),
  jwtIssuer: process.env.JWT_ISSUER?.trim() || 'skindtech-backend',
  jwtAudience: process.env.JWT_AUDIENCE?.trim() || 'skindtech-app',
  googleOauthClientIds: readStringList('GOOGLE_OAUTH_CLIENT_IDS'),
  aiServiceUrl: process.env.AI_SERVICE_URL?.trim() || 'http://localhost:8000',
  aiServiceToken: process.env.AI_SERVICE_TOKEN?.trim() || null,
  aiTimeoutMs: readInteger('AI_TIMEOUT_MS', 30_000),
  llmProvider: readLlmProvider(),
  ollamaBaseUrl: readHttpUrl('OLLAMA_BASE_URL', 'http://127.0.0.1:11434'),
  ollamaRecommendationModel:
    process.env.OLLAMA_RECOMMENDATION_MODEL?.trim() || 'qwen3:14b',
  ollamaContextLength: readInteger('OLLAMA_CONTEXT_LENGTH', 4_096),
  llmTimeoutMs: readInteger('LLM_TIMEOUT_MS', 20_000),
  mailProvider: readMailProvider(nodeEnv),
  mailFrom: process.env.MAIL_FROM?.trim() || null,
  resendApiKey: process.env.RESEND_API_KEY?.trim() || null,
  healthDetailsToken: process.env.HEALTH_DETAILS_TOKEN?.trim() || null,
  trustProxyHops: readInteger('TRUST_PROXY_HOPS', 0, 0),
  maxUploadBytes: readInteger('MAX_UPLOAD_BYTES', 10 * 1024 * 1024),
  r2: readR2Config(),
  clientOrigins: readOrigins(),
});

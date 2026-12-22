import { app } from './app.js';
import { env } from './config/env.js';
import { closeDatabase } from './db/pool.js';
import { retryWithdrawnTrainingImageDeletions } from './services/privacy.service.js';
import { purgeExpiredSessions } from './services/session-maintenance.service.js';

const server = app.listen(env.port, '0.0.0.0', () => {
  console.log(`SKINDTECH backend listening on http://localhost:${env.port}`);
  console.log(`SKINDTECH AI service: ${env.aiServiceUrl}`);
});

async function runSessionPurge(): Promise<void> {
  try {
    const deleted = await purgeExpiredSessions();
    if (deleted > 0) console.log(`Purged ${deleted} expired auth sessions`);
  } catch (error) {
    console.error('Expired session purge failed:', error instanceof Error ? error.message : error);
  }
}

async function runWithdrawnImageRetry(): Promise<void> {
  try {
    const deleted = await retryWithdrawnTrainingImageDeletions();
    if (deleted > 0) console.log(`Deleted ${deleted} training images after withdrawn consent`);
  } catch (error) {
    console.error('Withdrawn image retry failed:', error instanceof Error ? error.message : error);
  }
}

async function runMaintenance(): Promise<void> {
  await runSessionPurge();
  await runWithdrawnImageRetry();
}

void runMaintenance();
const sessionPurgeTimer = setInterval(runMaintenance, env.sessionPurgeIntervalMs);
sessionPurgeTimer.unref();

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) return;
  isShuttingDown = true;
  clearInterval(sessionPurgeTimer);
  console.log(`${signal} received; shutting down SKINDTECH backend`);

  const forceExitTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(async (error) => {
    try {
      await closeDatabase();
    } catch (databaseError) {
      console.error('Failed to close PostgreSQL pool:', databaseError);
      process.exitCode = 1;
    } finally {
      clearTimeout(forceExitTimer);
    }

    if (error) {
      console.error('HTTP server shutdown failed:', error);
      process.exitCode = 1;
    }
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

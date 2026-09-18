import { app } from './app.js';
import { env } from './config/env.js';
import { closeDatabase } from './db/pool.js';

const server = app.listen(env.port, '0.0.0.0', () => {
  console.log(`SKINDTECH backend listening on http://localhost:${env.port}`);
  console.log(`SKINDTECH AI service: ${env.aiServiceUrl}`);
});

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) return;
  isShuttingDown = true;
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

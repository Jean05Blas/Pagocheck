import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';

async function main() {
  const config = loadConfig();

  if (config.autoMigrate && config.storageDriver === 'postgres') {
    console.log('Running automatic database migrations (with advisory lock)...');
    await runMigrations({
      databaseUrl: config.databaseUrl,
      pgSsl: config.pgSsl,
      logger: { info: (msg) => console.log(msg) }
    });
  }

  const { app } = await buildApp({ config });
  await app.listen({ port: config.port, host: config.host });
  app.log.info(`PagoAlert Backend listening on http://${config.host}:${config.port}`);

  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, closing server...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});

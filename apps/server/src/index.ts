import { buildApp } from './app.ts';
import { config } from './config.ts';
import { preferredLanAddress } from './network.ts';
import { recoverJobs, shutdownJobs } from './jobs.ts';

async function main() {
  const app = await buildApp({ logger: process.env.DRYLAUNCH_LOG !== '0' });
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (e: any) {
    app.log.error(e);
    process.exit(1);
  }
  // Resume queue work after a restart (stale running jobs are marked interrupted, queued jobs continue).
  // In DRYLAUNCH_ROLE=api mode this is a no-op; a separate worker process drains the queue.
  const runner = process.env.DRYLAUNCH_ROLE !== 'api';
  if (runner) recoverJobs();
  const lan = preferredLanAddress();
  app.log.info(`DryLaunch listening on http://localhost:${config.port} (data: ${config.dataDir})`);
  if (lan) app.log.info(`Dashboard: http://${lan}:${config.port}`);
  app.log.info(`AI agents: run "drylaunch up" and read skill.md (http://localhost:${config.port}/skill.md)`);
  if (!runner) app.log.info('Job runner disabled (DRYLAUNCH_ROLE=api). Start a worker with "npm run worker" against the same data directory.');

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return; closing = true;
    app.log.info(`Received ${signal}; shutting down gracefully…`);
    shutdownJobs();
    try { await app.close(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
}

main().catch(e => { console.error(e); process.exit(1); });

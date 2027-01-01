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
  recoverJobs();
  const lan = preferredLanAddress();
  app.log.info(`DryLaunch listening on http://localhost:${config.port} (data: ${config.dataDir})`);
  if (lan) {
    app.log.info(`Dashboard: http://${lan}:${config.port}`);
    app.log.info(`MCP endpoint: http://${lan}:${config.port}/mcp  (streamable HTTP; OAuth or Bearer token)`);
  } else {
    app.log.info(`MCP endpoint: http://localhost:${config.port}/mcp  (streamable HTTP; OAuth or Bearer token)`);
  }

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

/**
 * DryLaunch worker process — drains the shared persistent job queue without serving HTTP.
 *
 * Run the API with DRYLAUNCH_ROLE=api and this worker against the same DRYLAUNCH_DATA_DIR /
 * DRYLAUNCH_DB_PATH:
 *   DRYLAUNCH_ROLE=api npm start
 *   npm run worker
 *
 * The default single-process mode (DRYLAUNCH_ROLE unset or "all") runs both the API and the
 * job runner in one process, so the worker is optional.
 */
import { config } from './config.ts';
import { initDb } from './db.ts';
import { bootstrapRoutes } from './ai.ts';
import { registerReviewHandlers } from './engines/review/index.ts';
import { registerGhostHandlers } from './engines/ghost/index.ts';
import { registerSecurityHandlers } from './engines/security/index.ts';
import { registerCommunityEngine } from './engines/community/index.ts';
import { isRunnerEnabled, startWorkerLoop, shutdownJobs } from './jobs.ts';

if (!isRunnerEnabled()) {
  console.error('DryLaunch worker cannot start with DRYLAUNCH_ROLE=api. Unset it or use DRYLAUNCH_ROLE=worker.');
  process.exit(1);
}

initDb();
bootstrapRoutes();
registerReviewHandlers();
registerGhostHandlers();
registerSecurityHandlers();
registerCommunityEngine();
startWorkerLoop();

const log = (msg: string) => { if (process.env.DRYLAUNCH_LOG !== '0') console.log(msg); };
log(`DryLaunch worker started (data: ${config.dbPath}, concurrency: ${config.workerConcurrency}, poll: ${process.env.DRYLAUNCH_WORKER_POLL_MS || 1000}ms)`);

let closing = false;
const shutdown = (signal: string) => {
  if (closing) return; closing = true;
  log(`Worker received ${signal}; shutting down gracefully…`);
  shutdownJobs();
  // In-flight handlers are aborted; give them a brief moment to unwind before exiting.
  setTimeout(() => process.exit(0), 250);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Repo root: independent of whether the server is launched from the repo root or an npm workspace cwd.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const root = path.resolve(process.env.DRYLAUNCH_HOME || repoRoot);
const dataDir = path.resolve(process.env.DRYLAUNCH_DATA_DIR || path.join(root, 'data'));

export const config = {
  root,
  dataDir,
  evidenceDir: path.join(dataDir, 'evidence'),
  uploadDir: path.join(dataDir, 'uploads'),
  videoDir: path.join(dataDir, 'videos'),
  dbPath: process.env.DRYLAUNCH_DB_PATH || path.join(dataDir, 'drylaunch.db'),
  webDist: process.env.DRYLAUNCH_WEB_DIST || path.join(root, 'apps/web/dist'),
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 8787),
  secret: process.env.DRYLAUNCH_SECRET || 'drylaunch-development-secret-change-me',
  publicUrl: process.env.DRYLAUNCH_PUBLIC_URL || 'http://localhost:8787',
  workerConcurrency: Number(process.env.DRYLAUNCH_CONCURRENCY || 3),
  maxCommunityMs: 30 * 60 * 1000,
};

for (const dir of [dataDir, config.evidenceDir, config.uploadDir, config.videoDir]) fs.mkdirSync(dir, { recursive: true });

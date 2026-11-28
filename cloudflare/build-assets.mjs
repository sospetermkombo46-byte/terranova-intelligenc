/**
 * TerraNova Intelligence™ — Cloudflare Pre-Deploy Static Asset Builder
 * Invoked automatically by Wrangler (`wrangler.jsonc` -> `build.command`).
 * Ensures dependencies are installed and `./dist` is built even when
 * Cloudflare Workers Builds executes `npx wrangler deploy` directly.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function run(cmd) {
  console.log(`[TerraNova Cloudflare Build] Running: ${cmd}`);
  execSync(cmd, {
    cwd: projectRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'production',
    },
  });
}

const distIndex = path.resolve(projectRoot, 'dist', 'index.html');
const hasFreshDist =
  fs.existsSync(distIndex) && Date.now() - fs.statSync(distIndex).mtimeMs < 5 * 60 * 1000;

if (hasFreshDist) {
  console.log('[TerraNova Cloudflare Build] Reusing freshly built ./dist/index.html');
} else {
  const viteBin = path.resolve(projectRoot, 'node_modules', 'vite');
  if (!fs.existsSync(viteBin)) {
    run('npm install --include=dev --no-audit --no-fund');
  }
  run('npm run build');
}

if (!fs.existsSync(distIndex)) {
  throw new Error('Expected dist/index.html after Vite build, but it was not found.');
}

console.log('[TerraNova Cloudflare Build] Static assets ready in ./dist');

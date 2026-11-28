/**
 * TerraNova Intelligence™ — Standalone Local Server Bundler
 * Compiles server.ts + serverOfficialLayers.ts into a single self-contained
 * CommonJS bundle (dist-desktop/server.cjs) so the installed Windows PC app
 * runs with ZERO external hosting, ZERO Node.js installation, and ZERO Vite runtime.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const outDir = path.resolve(projectRoot, 'dist-desktop');
const outFile = path.resolve(outDir, 'server.cjs');

fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.resolve(projectRoot, 'server.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  minify: false,
  // Vite is only imported when NODE_ENV !== 'production'; desktop runs strictly in production mode.
  external: ['vite', 'esbuild', 'fsevents'],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  logLevel: 'info',
});

const stats = fs.statSync(outFile);
console.log(
  `[TerraNova Desktop] Bundled standalone zero-host server -> dist-desktop/server.cjs (${(
    stats.size /
    (1024 * 1024)
  ).toFixed(2)} MB)`
);

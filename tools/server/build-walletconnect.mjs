/** Rebuild the committed same-origin lazy bundle after npm ci --prefix server. No CDN scripts. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../../server/node_modules/esbuild/lib/main.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(directory, 'walletconnect-entry.mjs')],
  outfile: path.join(directory, '../../server/vendor/walletconnect.js'),
  bundle: true, minify: true, format: 'iife', platform: 'browser', target: ['es2022'],
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'external', charset: 'utf8', logLevel: 'warning',
});

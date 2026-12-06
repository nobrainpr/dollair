/** Read-only reproducible check: vulnerable Zod/CDP code must not enter the shipped wallet bundle. */
import { build } from '../../server/node_modules/esbuild/lib/main.js';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const result = await build({
  entryPoints: [path.join(root, 'tools/server/walletconnect-entry.mjs')],
  outfile: path.join(root, 'server/vendor/walletconnect.js'),
  bundle: true, minify: true, format: 'iife', platform: 'browser', target: ['es2022'],
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'external', charset: 'utf8', logLevel: 'warning',
  write: false, metafile: true,
});
const included = Object.values(result.metafile.outputs).flatMap(output =>
  Object.entries(output.inputs).filter(([name, info]) =>
    /node_modules\/(zod|@coinbase\/cdp-sdk)\//.test(name) && info.bytesInOutput > 0
  ).map(([name, info]) => ({ name, bytes: info.bytesInOutput }))
);
if (included.length) throw new Error(`Review wallet dependency reachability: ${JSON.stringify(included)}`);
for (const file of result.outputFiles) {
  if (!Buffer.from(file.contents).equals(await readFile(file.path))) {
    throw new Error(`Committed wallet artifact differs from inspected build: ${path.basename(file.path)}`);
  }
  console.log(`${path.basename(file.path)} sha256=${createHash('sha256').update(file.contents).digest('hex')}`);
}
console.log('PASS: Zod/CDP contribute zero bytes; committed artifacts match inspected build. Not a live-server check.');

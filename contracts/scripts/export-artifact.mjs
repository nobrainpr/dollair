/** Writes the committed build/<Contract>.json (ABI + bytecode) used by the browser deploy page and the game server. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'build'), { recursive: true });
for (const name of ['DollairStore']) {
  const a = JSON.parse(readFileSync(path.join(root, `artifacts/src/${name}.sol/${name}.json`), 'utf8'));
  const dbg = JSON.parse(readFileSync(path.join(root, `artifacts/src/${name}.sol/${name}.dbg.json`), 'utf8'));
  const build = JSON.parse(readFileSync(path.join(root, 'artifacts', dbg.buildInfo.replace(/^(\.\.\/)+/, '')), 'utf8'));
  writeFileSync(path.join(root, `build/${name}.json`), JSON.stringify({ contractName: a.contractName, solc: build.solcLongVersion, settings: build.input.settings, abi: a.abi, bytecode: a.bytecode }, null, 1) + '\n');
  console.log(`build/${name}.json`, a.bytecode.length / 2 - 1, 'bytes');
}

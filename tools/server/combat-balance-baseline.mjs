#!/usr/bin/env node
/** Run today's audit scenarios against the combat engines/catalogue from a saved commit, without changing checkout.
 * node tools/server/combat-balance-baseline.mjs 218e971 --json */
import {execFileSync} from 'node:child_process';
import {registerHooks} from 'node:module';
const ref=process.argv[2];
if(!/^[a-f0-9]{7,40}$/.test(ref??''))throw Error('Pass a commit hash (7–40 hex digits)');
const sources=new Map(['catalog','chess','breach'].map(name=>[
  new URL('../../src/dollair-lab/'+name+'.js',import.meta.url).href,
  execFileSync('git',['show',ref+':src/dollair-lab/'+name+'.js'],{encoding:'utf8',cwd:new URL('../..',import.meta.url)})]));
registerHooks({load(url,context,next){const r=next(url,context);return sources.has(url)?{...r,source:sources.get(url)}:r;}});
const {chessReport,raidReport,lobbyReport}=await import('./combat-balance.mjs');
console.log(JSON.stringify({chess:chessReport(),raids:raidReport(),lobby:lobbyReport()},null,process.argv.includes('--json')?2:0));

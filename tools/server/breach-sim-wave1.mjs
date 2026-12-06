#!/usr/bin/env node
/** Wave 1 robots balance (24.10.2026: the labs and the four attacks of breach-sim.mjs plus
 * attacks built around the solderer, the hacker, the sapper and the printer, on the game's engine. Every attack has the
 * same army places.
 * Targets [A]: a wave-1 attack lands in the band of the old ones (equal farm 1–2★, no attack more than +0.5★ over the
 * best old one), paid L50 power/cooling stays below 1.5★, the hard bot below 1.5★.
 *   node tools/server/breach-sim-wave1.mjs            text report
 *   node tools/server/breach-sim-wave1.mjs --json     the same as JSON */
import { simulate } from './progression-sim.mjs';
import { createBreach, breachAdvance, breachDeploy, breachEmp, deployable, botField, robotLevel } from '../../src/dollair-lab/breach.js';
import { raidField, aiLevel, aiProgress, catalogue as C } from '../../src/dollair-lab/domain.js';

const B = C.breach, U = B.units, WAVE1 = Object.fromEntries(['solder', 'hacker', 'sapper', 'printer'].map(k => [k, U[k]]));
const centre = o => [o.i + (o.k === 'holo' ? 1 : .5), o.j + (o.k === 'holo' ? 1 : .5)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
// landing cells nearest the goal machines and the best EMP cell, as in breach-sim.mjs
function front(m, goal) {
  const pool = m.ms.filter(o => goal === 'rack' ? o.k === 'rack' : goal === 'defence' ? ['cool', 'power', 'term'].includes(o.k) : true), cells = [];
  for (let j = 0; j < m.D; j++) for (let i = 0; i < m.W; i++) if (deployable(m, i, j)) cells.push([i, j]);
  const near = c => Math.min(...(pool.length ? pool : m.ms).map(o => dist([c[0] + .5, c[1] + .5], centre(o))));
  return cells.sort((a, b) => near(a) - near(b) || a[0] - b[0] || a[1] - b[1]);
}
function emp(m, goal) {
  const d = m.ms.filter(o => o.dmg !== undefined), g = m.ms.filter(o => goal === 'rack' ? o.k === 'rack' : true);
  let best = [Math.floor(m.W / 2), Math.floor(m.D / 2)], score = -1;
  for (let j = 0; j < m.D; j++) for (let i = 0; i < m.W; i++) {
    const p = [i + .5, j + .5], s = d.filter(o => dist(p, centre(o)) <= B.emp.r).length * 10 - Math.min(...g.map(o => dist(p, centre(o))));
    if (s > score) { score = s; best = [i, j]; }
  }
  return best;
}
const fill = (out, m, c, t0) => { for (let n = 0; n < 30; n++) out.push([t0 + n * .7, m => breachDeploy(m, 'scrap', ...c[n % 3], Math.min(5, m.army.left))]); return out; };
const places = (m, share, k) => Math.floor(m.army.max * share / U[k].n);
const OLD = {
  swarm: m => { const c = front(m, 'rack'); return fill([[1, m => breachEmp(m, ...emp(m, 'rack'))]], m, c, 1); },
  tanks: m => { const c = front(m, 'any'), out = [[6, m => breachEmp(m, ...emp(m, 'any'))]];
    for (let n = 0; n < places(m, .5, 'loader'); n++) out.push([1 + n * .3, m => breachDeploy(m, 'loader', ...c[n % 2])]); return fill(out, m, c, 4); },
  drones: m => { const c = front(m, 'defence'), out = [[2, m => breachEmp(m, ...emp(m, 'defence'))]];
    for (let n = 0; n < places(m, .45, 'drone'); n++) out.push([1 + n * .25, m => breachDeploy(m, 'drone', ...c[n % 2])]); return fill(out, m, front(m, 'rack'), 8); },
  radio: m => { const c = front(m, 'any'), out = [[1, m => breachDeploy(m, 'loader', ...c[0])], [1.3, m => breachDeploy(m, 'loader', ...c[1])], [5, m => breachEmp(m, ...emp(m, 'any'))]];
    for (let n = 0; n < places(m, .4, 'radio'); n++) out.push([2.5 + n * .3, m => breachDeploy(m, 'radio', ...c[n % 3])]); return fill(out, m, c, 7); }
};
const NEW = {
  // two bulldozers in front, solderers mending them, scrapbots behind
  heal: m => { const c = front(m, 'any'), out = [[1, m => breachDeploy(m, 'loader', ...c[0])], [1.3, m => breachDeploy(m, 'loader', ...c[1])], [6, m => breachEmp(m, ...emp(m, 'any'))]];
    for (let n = 0; n < places(m, .25, 'solder'); n++) out.push([2.5 + n * .4, m => breachDeploy(m, 'solder', ...c[n % 2])]); return fill(out, m, c, 4); },
  // hackers at the defences first, radio operators behind them, scrapbots last; the EMP on the racks
  hack: m => { const c = front(m, 'defence'), out = [[9, m => breachEmp(m, ...emp(m, 'rack'))]];
    for (let n = 0; n < places(m, .3, 'hacker'); n++) out.push([1 + n * .3, m => breachDeploy(m, 'hacker', ...c[n % 2])]);
    for (let n = 0; n < places(m, .3, 'radio'); n++) out.push([3 + n * .3, m => breachDeploy(m, 'radio', ...c[n % 3])]); return fill(out, m, front(m, 'rack'), 6); },
  // sappers blow the defences open, then the scrapbot swarm
  sapper: m => { const c = front(m, 'defence'), out = [[2, m => breachEmp(m, ...emp(m, 'defence'))]];
    for (let n = 0; n < places(m, .35, 'sapper'); n++) out.push([1 + n * .35, m => breachDeploy(m, 'sapper', ...c[n % 3])]); return fill(out, m, front(m, 'rack'), 5); },
  // a bulldozer in front, printers behind it, radio operators and scrapbots
  printer: m => { const c = front(m, 'any'), out = [[1, m => breachDeploy(m, 'loader', ...c[0])], [6, m => breachEmp(m, ...emp(m, 'any'))]];
    for (let n = 0; n < places(m, .3, 'printer'); n++) out.push([2 + n * .5, m => breachDeploy(m, 'printer', ...c[n % 2])]);
    for (let n = 0; n < places(m, .25, 'radio'); n++) out.push([3 + n * .3, m => breachDeploy(m, 'radio', ...c[n % 3])]); return fill(out, m, c, 6); },
  // the whole wave at once: bulldozer, a solderer, hackers, sappers and scrapbots
  mixed: m => { const c = front(m, 'defence'), out = [[1, m => breachDeploy(m, 'loader', ...c[0])], [2, m => breachDeploy(m, 'solder', ...c[0])], [8, m => breachEmp(m, ...emp(m, 'rack'))]];
    for (let n = 0; n < places(m, .15, 'hacker'); n++) out.push([1.5 + n * .3, m => breachDeploy(m, 'hacker', ...c[n % 2])]);
    for (let n = 0; n < places(m, .15, 'sapper'); n++) out.push([2.5 + n * .35, m => breachDeploy(m, 'sapper', ...c[n % 3])]); return fill(out, m, front(m, 'rack'), 5); }
};
const PLANS = { ...OLD, ...NEW };
function play(field, me, op, luck, plan, lv = 1) {
  const m = createBreach({ id: 'sim', offer: 'raid-sim', seed: 1, now: 0, field, me, op, luck, raid: { plan: 100, revenge: false } });
  if (lv > 1) m.lvm = Object.fromEntries(Object.keys(U).map(k => [k, robotLevel(lv)]));
  for (const [t, act] of PLANS[plan](m).sort((a, b) => a[0] - b[0])) { breachAdvance(m, t * 1000); if (m.done) break; try { act(m); } catch (e) { if (!e.code) throw e; } }
  breachAdvance(m, 1e9); return { ...m.res, lost: m.lost };
}

export function report() {
  const marks = simulate({ minutes: 1500, checkpoints: [30, 60, 240, 1500], states: true }).marks, labs = [];
  for (const mk of marks) {
    const s = mk.state, me = { lvl: aiLevel(s), prog: Math.min(1, Math.max(0, aiProgress(s))) }, field = raidField(s);
    labs.push({ group: 'equal', lab: `free ${mk.min} min`, field, me, luck: 1 });
    labs.push({ group: 'levelled', lab: `levelled vs ${mk.min} min`, field, me, luck: 1, lv: Math.min(C.army.lvMax, 3 + me.lvl) });
    const f = structuredClone(field); for (const o of f.objs) if (o.k === 'power' || o.k === 'cool') o.L = Math.max(o.L, 50);
    labs.push({ group: 'paid50', lab: `paid ${mk.min} min, L50`, field: f, me, luck: 1 });
    C.raidBots.forEach((b, n) => labs.push({ group: 'bot ' + b.id, lab: `bot ${b.id} vs ${mk.min} min`, field: botField(n, s, me), me, luck: b.ratio }));
  }
  const runs = labs.map(l => ({ group: l.group, lab: l.lab, by: Object.fromEntries(Object.keys(PLANS).map(p => [p, play(l.field, l.me, l.me, l.luck, p, l.lv)])) }));
  const groups = [...new Set(runs.map(r => r.group))];
  const table = Object.fromEntries(groups.map(g => [g, Object.fromEntries(Object.keys(PLANS).map(p => { const r = runs.filter(x => x.group === g).map(x => x.by[p]);
    return [p, { stars: mean(r.map(x => x.stars)), pct: mean(r.map(x => x.pct)), share: mean(r.map(x => x.share)) }]; }))]));
  return { units: WAVE1, plans: { old: Object.keys(OLD), new: Object.keys(NEW) }, table, runs };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = report();
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, (k, v) => typeof v === 'number' ? Math.round(v * 100) / 100 : v, 1));
  else {
    const plans = Object.keys(PLANS);
    console.log('★ avg (% avg) by attack' + '\n' + 'labs'.padEnd(12) + plans.map(p => p.padStart(13)).join(''));
    for (const [g, row] of Object.entries(r.table)) console.log(g.padEnd(12) + plans.map(p => (row[p].stars.toFixed(2) + ' (' + Math.round(row[p].pct) + '%)').padStart(13)).join(''));
  }
}

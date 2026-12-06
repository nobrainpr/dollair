#!/usr/bin/env node
/** M7.1 balance: typical attacks on player-like labs and on the bot labs, with the battle engine the game runs
 * (src/dollair-lab/breach.js). Labs: a free player's lab from tools/server/progression-sim.mjs at AI levels 2–5, the
 * same labs with paid power/cooling levels 20/35/50, and the three bot labs. The raider is as strong as the defender.
 * Targets [A]: an equal farm 1–2★ on average, every bot 2–3★ (simple random labs since 25.10.2026).
 *   node tools/server/breach-sim.mjs            text report
 *   node tools/server/breach-sim.mjs --json     the same as JSON */
import { simulate } from './progression-sim.mjs';
import { createBreach, breachAdvance, breachDeploy, breachEmp, breachFpv, deployable, botField, robotLevel } from '../../src/dollair-lab/breach.js';
import { raidField, aiLevel, aiProgress, catalogue as C } from '../../src/dollair-lab/domain.js';

const B = C.breach, U = B.units;
const centre = o => [o.i + (o.k === 'holo' ? 1 : .5), o.j + (o.k === 'holo' ? 1 : .5)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;

/** Typical attacks. Each gets the raid at its start and returns timed commands [seconds, fn(m)]. */
const PLANS = {
  // all scrapbots in fives from the cells nearest the racks, the EMP on the defences by the racks
  swarm: m => { const c = front(m, 'rack'), out = [[1, m => breachEmp(m, ...emp(m, 'rack'))]];
    for (let n = 0, t = 1; n * 5 < m.army.max; n++, t += .8) out.push([t, m => breachDeploy(m, 'scrap', ...c[n % 3], Math.min(5, m.army.left))]); return out; },
  // half the places in loaders in front, scrapbots behind them, the EMP when they reach the defences
  tanks: m => { const c = front(m, 'any'), tanks = Math.floor(m.army.max / 2 / U.loader.n), out = [];
    for (let n = 0; n < tanks; n++) out.push([1 + n * .3, m => breachDeploy(m, 'loader', ...c[n % 2])]);
    out.push([6, m => breachEmp(m, ...emp(m, 'any'))]);
    for (let n = 0; n < 12; n++) out.push([4 + n * .7, m => breachDeploy(m, 'scrap', ...c[n % 3], Math.min(5, m.army.left))]); return out; },
  // drones at the defences first, then scrapbots for the racks
  drones: m => { const c = front(m, 'defence'), d = Math.floor(m.army.max * .45 / U.drone.n), out = [[2, m => breachEmp(m, ...emp(m, 'defence'))]];
    for (let n = 0; n < d; n++) out.push([1 + n * .25, m => breachDeploy(m, 'drone', ...c[n % 2])]);
    const r = front(m, 'rack'); for (let n = 0; n < 12; n++) out.push([8 + n * .7, m => breachDeploy(m, 'scrap', ...r[n % 3], Math.min(5, m.army.left))]); return out; },
  // M7.2: two bulldozers in front, radio operators behind them shooting over a cell, the EMP on the defences, scrapbots last
  radio: m => { const c = front(m, 'any'), out = [[1, m => breachDeploy(m, 'loader', ...c[0])], [1.3, m => breachDeploy(m, 'loader', ...c[1])], [5, m => breachEmp(m, ...emp(m, 'any'))]];
    const radios = Math.floor(m.army.max * .4 / U.radio.n); for (let n = 0; n < radios; n++) out.push([2.5 + n * .3, m => breachDeploy(m, 'radio', ...c[n % 3])]);
    for (let n = 0; n < 12; n++) out.push([7 + n * .7, m => breachDeploy(m, 'scrap', ...c[n % 3], Math.min(5, m.army.left))]); return out; }
};
// landing cells nearest the goal machines
function front(m, goal) {
  const pool = m.ms.filter(o => goal === 'rack' ? o.k === 'rack' : goal === 'defence' ? ['cool', 'power', 'term'].includes(o.k) : true), cells = [];
  for (let j = 0; j < m.D; j++) for (let i = 0; i < m.W; i++) if (deployable(m, i, j)) cells.push([i, j]);
  const near = c => Math.min(...(pool.length ? pool : m.ms).map(o => dist([c[0] + .5, c[1] + .5], centre(o))));
  return cells.sort((a, b) => near(a) - near(b) || a[0] - b[0] || a[1] - b[1]);
}
// the cell where the EMP silences the most defences near the goal
function emp(m, goal) {
  const d = m.ms.filter(o => o.dmg !== undefined), g = m.ms.filter(o => goal === 'rack' ? o.k === 'rack' : true);
  let best = [Math.floor(m.W / 2), Math.floor(m.D / 2)], score = -1;
  for (let j = 0; j < m.D; j++) for (let i = 0; i < m.W; i++) {
    const p = [i + .5, j + .5], s = d.filter(o => dist(p, centre(o)) <= B.emp.r).length * 10 - Math.min(...g.map(o => dist(p, centre(o))));
    if (s > score) { score = s; best = [i, j]; }
  }
  return best;
}
function play(field, me, op, luck, plan, lv = 1) {
  const m = createBreach({ id: 'sim', offer: 'raid-sim', seed: 1, now: 0, field, me, op, luck, raid: { plan: 100, revenge: false } });
  // M7.2 robot levels bought for CC: every robot at level lv
  if (lv > 1) m.lvm = Object.fromEntries(Object.keys(U).map(k => [k, robotLevel(lv)]));
  // The second support slot is now a free FPV: typical attacks remove a cryo cannon before it slows the army.
  const commands=[...PLANS[plan](m),[3,m=>{const target=m.ms.find(o=>o.k==='cool'&&o.down===null)??m.ms.find(o=>o.k==='holo'&&o.down===null);if(target)breachFpv(m,target.i,target.j);}]];
  for (const [t, act] of commands.sort((a, b) => a[0] - b[0])) { breachAdvance(m, t * 1000); if (m.done) break; try { act(m); } catch (e) { if (!e.code) throw e; } }
  breachAdvance(m, 1e9); return m.res;
}
/** Every plan against one lab: average and best stars, percent and loot share. */
function attack(field, me, op, luck, lv) {
  const runs = Object.keys(PLANS).map(plan => ({ plan, ...play(field, me, op, luck, plan, lv) }));
  return { stars: mean(runs.map(r => r.stars)), best: Math.max(...runs.map(r => r.stars)), pct: mean(runs.map(r => r.pct)), share: mean(runs.map(r => r.share)), runs };
}

export function report() {
  const marks = simulate({ minutes: 1500, checkpoints: [30, 60, 240, 1500], states: true }).marks, rows = [];
  for (const mk of marks) {
    const s = mk.state, me = { lvl: aiLevel(s), prog: Math.min(1, Math.max(0, aiProgress(s))) }, field = raidField(s);
    const counts = ['rack', 'power', 'cool'].map(k => s.objs.filter(o => o.k === k).length).join('/');
    rows.push({ lab: `free ${mk.min} min`, ai: me.lvl, dc: s.dc, machines: counts, ...attack(field, me, me, 1) });
    // the same lab against robots levelled to the cap the raider's AI allows (3 + AI level)
    rows.push({ lab: `levelled vs ${mk.min} min`, ai: me.lvl, dc: s.dc, machines: counts, ...attack(field, me, me, 1, Math.min(C.army.lvMax, 3 + me.lvl)) });
    // the same lab after paid level steps of power and cooling
    for (const L of [20, 35, 50]) { const f = structuredClone(field); for (const o of f.objs) if (o.k === 'power' || o.k === 'cool') o.L = Math.max(o.L, L);
      rows.push({ lab: `paid ${mk.min} min, L${L}`, ai: me.lvl, dc: s.dc, machines: counts, ...attack(f, me, me, 1) }); }
    C.raidBots.forEach((b, n) => { const f = botField(n, s, me); rows.push({ lab: `bot ${b.id} vs ${mk.min} min`, ai: me.lvl, dc: f.dc, machines: ['rack', 'power', 'cool'].map(k => f.objs.filter(o => o.k === k).length).join('/'), ...attack(f, me, me, b.ratio) }); });
  }
  const group = re => { const r = rows.filter(x => re.test(x.lab)); return { stars: mean(r.map(x => x.stars)), pct: mean(r.map(x => x.pct)) }; };
  return { rows, equal: group(/^free/), levelled: group(/^levelled/), paid: group(/^paid/), easy: group(/^bot rust/), even: group(/^bot garage/), hard: group(/^bot tower/),
    targets: { equal: [1, 2], easy: [2, 3], hard: [2, 3] } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = report();
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, (k, v) => typeof v === 'number' ? Math.round(v * 100) / 100 : v, 1));
  else {
    const f = x => x.toFixed(2);
    console.log('lab                          AI dc racks/pow/cool  ★avg ★best  %avg  share  by plan (★ %)');
    for (const x of r.rows) console.log(x.lab.padEnd(28), String(x.ai).padStart(2), String(x.dc).padStart(2), x.machines.padStart(14), f(x.stars).padStart(5), String(x.best).padStart(5), f(x.pct).padStart(6), f(x.share).padStart(6), ' ', x.runs.map(y => y.plan + ' ' + y.stars + '★ ' + y.pct + '%').join(' · '));
    console.log(`\nequal farm ${f(r.equal.stars)}★ (target 1–2) · levelled robots ${f(r.levelled.stars)}★ · paid steps ${f(r.paid.stars)}★ · easy bot ${f(r.easy.stars)}★ (2–3) · even bot ${f(r.even.stars)}★ · hard bot ${f(r.hard.stars)}★ (2–3)`);
  }
}

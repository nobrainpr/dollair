#!/usr/bin/env node
/** Lab defence balance (24.10.2026: the raid engine without the defence and with the robots of
 * the wave 1 rules ("now") against the game's engine with containment panels, the honeypot, the uplink mast and the SOC
 * beam and with robots and buildings opening by AI level (catalogue.army.ai, catalogue.defence). Labs: a free player from progression-sim at AI 2–6,
 * the same labs after paid power/cooling L50, the three bot farms. Every plan the raider's open robots allow is played;
 * the table shows the average and the best plan.
 * Targets [A]: an equal farm 1–1.5★ on average; both sides levelled to the cap ≤2★;
 * levelled robots against an unlevelled defence above that (levels must pay); paid L50 ≤0.75★; easy bot ≥2.5★, hard bot ≤1★.
 *   node tools/server/breach-sim-defence.mjs            text report
 *   node tools/server/breach-sim-defence.mjs --json     the same as JSON */
import { simulate } from './progression-sim.mjs';
import * as NOW from '../../src/dollair-lab/breach.js';
import { raidField, aiLevel, aiProgress, catalogue as C } from '../../src/dollair-lab/domain.js';

const B = C.breach, U = B.units;
const NEW = NOW, DF = C.defence, fortify = NOW.fortify;
/** The ladder as shipped (decided by the user 24.10.2026). "now" is the game before it: the first four robots with the
 * raids, the wave 1 robots at AI 2/3/4/5, no defence buildings. */
export const LADDER = { robots: C.army.ai, defence: DF.ai, count: DF.count, bots: DF.bots };
const WAVE1 = { sapper: 2, hacker: 3, solder: 4, printer: 5 };
const NOW_OPEN = k => WAVE1[k] ?? 2;
const centre = o => [o.i + (o.k === 'holo' ? 1 : .5), o.j + (o.k === 'holo' ? 1 : .5)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;

/** Where a sensible defender puts the new buildings: the SOC and the masts by the racks and the core, honeypots on the
 * racks' outer side, panels round the racks and the core from the outside in. */
// plans: the attacks of breach-sim-wave1.mjs, each needs its robots open
function plans(E) {
  const front = (m, goal) => {
    const pool = m.ms.filter(o => !o.wall && (goal === 'rack' ? o.k === 'rack' : goal === 'defence' ? ['cool', 'power', 'term', 'mast', 'soc'].includes(o.k) : true)), cells = [];
    for (let j = 0; j < m.D; j++) for (let i = 0; i < m.W; i++) if (E.deployable(m, i, j)) cells.push([i, j]);
    const near = c => Math.min(...(pool.length ? pool : m.ms).map(o => dist([c[0] + .5, c[1] + .5], centre(o))));
    return cells.sort((a, b) => near(a) - near(b) || a[0] - b[0] || a[1] - b[1]);
  };
  const emp = (m, goal) => {
    const d = m.ms.filter(o => o.dmg !== undefined), g = m.ms.filter(o => goal === 'rack' ? o.k === 'rack' : !o.wall);
    let best = [Math.floor(m.W / 2), Math.floor(m.D / 2)], score = -1;
    for (let j = 0; j < m.D; j++) for (let i = 0; i < m.W; i++) {
      const p = [i + .5, j + .5], s = d.filter(o => dist(p, centre(o)) <= B.emp.r).length * 10 - Math.min(...g.map(o => dist(p, centre(o))));
      if (s > score) { score = s; best = [i, j]; }
    }
    return best;
  };
  const fill = (out, m, c, t0) => { for (let n = 0; n < 30; n++) out.push([t0 + n * .7, m => E.breachDeploy(m, 'scrap', ...c[n % 3], Math.min(5, m.army.left))]); return out; };
  const places = (m, share, k) => Math.floor(m.army.max * share / U[k].n);
  const dep = (k, c) => m => E.breachDeploy(m, k, ...c);
  return {
    swarm: { need: ['scrap'], go: m => fill([[1, m => E.breachEmp(m, ...emp(m, 'rack'))]], m, front(m, 'rack'), 1) },
    tanks: { need: ['loader', 'scrap'], go: m => { const c = front(m, 'any'), out = [[6, m => E.breachEmp(m, ...emp(m, 'any'))]];
      for (let n = 0; n < places(m, .5, 'loader'); n++) out.push([1 + n * .3, dep('loader', c[n % 2])]); return fill(out, m, c, 4); } },
    radio: { need: ['loader', 'radio', 'scrap'], go: m => { const c = front(m, 'any'), out = [[1, dep('loader', c[0])], [1.3, dep('loader', c[1])], [5, m => E.breachEmp(m, ...emp(m, 'any'))]];
      for (let n = 0; n < places(m, .4, 'radio'); n++) out.push([2.5 + n * .3, dep('radio', c[n % 3])]); return fill(out, m, c, 7); } },
    sapper: { need: ['sapper', 'scrap'], go: m => { const c = front(m, 'defence'), out = [[2, m => E.breachEmp(m, ...emp(m, 'defence'))]];
      for (let n = 0; n < places(m, .35, 'sapper'); n++) out.push([1 + n * .35, dep('sapper', c[n % 3])]); return fill(out, m, front(m, 'rack'), 5); } },
    // sappers first open the panels for bulldozers and radio operators
    breach: { need: ['sapper', 'loader', 'radio', 'scrap'], go: m => { const c = front(m, 'any'), out = [[1, dep('loader', c[0])], [6, m => E.breachEmp(m, ...emp(m, 'any'))]];
      for (let n = 0; n < places(m, .2, 'sapper'); n++) out.push([1.5 + n * .3, dep('sapper', c[n % 2])]);
      for (let n = 0; n < places(m, .3, 'radio'); n++) out.push([3 + n * .3, dep('radio', c[n % 3])]); return fill(out, m, c, 7); } },
    drones: { need: ['drone', 'scrap'], go: m => { const c = front(m, 'defence'), out = [[2, m => E.breachEmp(m, ...emp(m, 'defence'))]];
      for (let n = 0; n < places(m, .45, 'drone'); n++) out.push([1 + n * .25, dep('drone', c[n % 2])]); return fill(out, m, front(m, 'rack'), 8); } },
    hack: { need: ['hacker', 'radio', 'scrap'], go: m => { const c = front(m, 'defence'), out = [[9, m => E.breachEmp(m, ...emp(m, 'rack'))]];
      for (let n = 0; n < places(m, .3, 'hacker'); n++) out.push([1 + n * .3, dep('hacker', c[n % 2])]);
      for (let n = 0; n < places(m, .3, 'radio'); n++) out.push([3 + n * .3, dep('radio', c[n % 3])]); return fill(out, m, front(m, 'rack'), 6); } },
    heal: { need: ['loader', 'solder', 'scrap'], go: m => { const c = front(m, 'any'), out = [[1, dep('loader', c[0])], [1.3, dep('loader', c[1])], [6, m => E.breachEmp(m, ...emp(m, 'any'))]];
      for (let n = 0; n < places(m, .25, 'solder'); n++) out.push([2.5 + n * .4, dep('solder', c[n % 2])]); return fill(out, m, c, 4); } },
    printer: { need: ['loader', 'printer', 'radio', 'scrap'], go: m => { const c = front(m, 'any'), out = [[1, dep('loader', c[0])], [6, m => E.breachEmp(m, ...emp(m, 'any'))]];
      for (let n = 0; n < places(m, .3, 'printer'); n++) out.push([2 + n * .5, dep('printer', c[n % 2])]);
      for (let n = 0; n < places(m, .25, 'radio'); n++) out.push([3 + n * .3, dep('radio', c[n % 3])]); return fill(out, m, c, 6); } },
    mixed: { need: ['loader', 'solder', 'hacker', 'sapper', 'scrap'], go: m => { const c = front(m, 'defence'), out = [[1, dep('loader', c[0])], [2, dep('solder', c[0])], [8, m => E.breachEmp(m, ...emp(m, 'rack'))]];
      for (let n = 0; n < places(m, .15, 'hacker'); n++) out.push([1.5 + n * .3, dep('hacker', c[n % 2])]);
      for (let n = 0; n < places(m, .15, 'sapper'); n++) out.push([2.5 + n * .35, dep('sapper', c[n % 3])]); return fill(out, m, front(m, 'rack'), 5); } }
  };
}
const PLANS = { now: plans(NOW), new: plans(NEW) };

function play(E, P, field, me, luck, plan, lv) {
  const m = E.createBreach({ id: 'sim', offer: 'raid-sim', seed: 1, now: 0, field, me, op: me, luck, raid: { plan: 100, revenge: false } });
  if (lv > 1) m.lvm = Object.fromEntries(Object.keys(U).map(k => [k, E.robotLevel(lv)]));
  for (const [t, act] of P[plan].go(m).sort((a, b) => a[0] - b[0])) { E.breachAdvance(m, t * 1000); if (m.done) break; try { act(m); } catch (e) { if (!e.code) throw e; } }
  E.breachAdvance(m, 1e9); return m.res;
}
/** Every plan the open robots allow against one lab: the average and the best. */
function attack(engine, field, me, luck, lv = 1) {
  // 'ladder' is the game's engine with the robots opening by LADDER: what the ladder alone changes
  const E = engine === 'new' ? NEW : NOW, P = PLANS[engine === 'new' ? 'new' : 'now'], open = k => me.lvl >= (engine === 'now' ? NOW_OPEN(k) : LADDER.robots[k]);
  const runs = Object.keys(P).filter(p => P[p].need.every(open)).map(plan => ({ plan, ...play(E, P, field, me, luck, plan, lv) }));
  return { stars: mean(runs.map(r => r.stars)), best: Math.max(...runs.map(r => r.stars)), pct: mean(runs.map(r => r.pct)), share: mean(runs.map(r => r.share)), runs };
}

export function report({ minutes = [30, 60, 240, 1500, 6000] } = {}) {
  const marks = simulate({ minutes: Math.max(...minutes), checkpoints: minutes, states: true }).marks, rows = [];
  for (const mk of marks) {
    const s = mk.state, me = { lvl: aiLevel(s), prog: Math.min(1, Math.max(0, aiProgress(s))) }, field = raidField(s), cap = Math.min(C.army.lvMax, 3 + me.lvl);
    const row = (group, now, next, ladder) => rows.push({ group, lab: `${mk.min} min · AI ${me.lvl} · ${C.dc[s.dc].name}`, now, next, ...(ladder ? { ladder } : {}) });
    row('equal', attack('now', field, me, 1), attack('new', fortify(field, me.lvl), me, 1), attack('ladder', field, me, 1));
    row('levelled both', attack('now', field, me, 1, cap), attack('new', fortify(field, me.lvl, cap), me, 1, cap));
    row('levelled robots only', attack('now', field, me, 1, cap), attack('new', fortify(field, me.lvl), me, 1, cap));
    const paid = structuredClone(field); for (const o of paid.objs) if (o.k === 'power' || o.k === 'cool') o.L = Math.max(o.L, 50);
    row('paid L50', attack('now', paid, me, 1), attack('new', fortify(paid, me.lvl), me, 1));
    C.raidBots.forEach((b, n) => { const f = NOW.botField(n, s, me); row('bot ' + b.id, attack('now', NOW.botField(n, s, me, false), me, b.ratio), attack('new', f, me, b.ratio)); });
  }
  const groups = [...new Set(rows.map(r => r.group))];
  const sum = (g, side) => { const r = rows.filter(x => x.group === g).map(x => x[side]); return { stars: mean(r.map(x => x.stars)), best: mean(r.map(x => x.best)), pct: mean(r.map(x => x.pct)), share: mean(r.map(x => x.share)) }; };
  return { ladder: LADDER, def: DF, rows, table: Object.fromEntries(groups.map(g => [g, { now: sum(g, 'now'), next: sum(g, 'next'), ...(g === 'equal' ? { ladder: sum(g, 'ladder') } : {}) }])) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = report();
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, (k, v) => typeof v === 'number' ? Math.round(v * 100) / 100 : v, 1));
  else {
    const f = x => x.toFixed(2), cell = x => `${f(x.stars)} / ${f(x.best)} (${Math.round(x.pct)}%)`;
    console.log('group / lab'.padEnd(46) + 'now ★avg / ★best (%)'.padEnd(26) + 'defence ★avg / ★best (%)');
    for (const x of r.rows) console.log((x.group + ' · ' + x.lab).padEnd(46) + cell(x.now).padEnd(26) + cell(x.next) + '   ' + x.next.runs.map(y => y.plan + ' ' + y.stars).join(' '));
    console.log('\nsummary'.padEnd(47) + 'now'.padEnd(26) + 'defence');
    for (const [g, x] of Object.entries(r.table)) console.log(g.padEnd(46) + cell(x.now).padEnd(26) + cell(x.next) + (x.ladder ? '   robots by AI only: ' + cell(x.ladder) : ''));
  }
}

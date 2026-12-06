#!/usr/bin/env node
/** M2: when does a free player reach the round levels and the building counts?
 *
 * A greedy free player (never pays USDG) runs on the real game engine (src/dollair-lab/domain.js):
 * every few real seconds it buys whatever pays back fastest in CC, adding the power and cooling an
 * upgrade needs, restarts shifts at once, fixes overheats and expands the lab when that pays.
 * Without rules the player meets the paid progression as shipped (levels 10/20/…, building limits);
 * with rules every paid step is open and only the given what-if gates and limits apply ({} = the game
 * before paid progression). The report says when the player first wanted to cross a gate or a limit.
 *
 *   node tools/server/progression-sim.mjs                  text report: before, as shipped, what-if from 20
 *   node tools/server/progression-sim.mjs --json           the same as JSON */
import { createState, execute, advance, quote, metrics, purchasePrices, canPlace, onShift, shiftLength,
  aiLevel, rackBase, tierKw, sleds, capacity, powerCapacity, levelCap, buildLimit, catalogue as C, RULES as K } from '../../src/dollair-lab/domain.js';

const T0 = Date.UTC(2026, 9, 21), TICK = 5;
const KINDS = ['gpu', 'rack', 'power', 'cool'];
const objs = (s, k) => s.objs.filter(o => o.k === k);
const levels = (s, k) => k === 'gpu' ? objs(s, 'rack').flatMap(o => o.gpus.map(g => g.L)) : objs(s, k).map(o => o.L);
const maxLevel = (s, k) => Math.max(0, ...levels(s, k));

/** rules: null — the game as shipped; or { gate: {gpu:20,...} first level that needs USDG, limit: {rack:[per room]...} } */
export function simulate({ rules = null, minutes = 600, sessions = null, checkpoints = [10, 30, 60, 120, 240, 480, 600], states = false } = {}) {
  const gate = rules?.gate ?? {}, limit = rules?.limit ?? {};
  let s = createState(T0), now = T0, active = 0;
  if (rules) { s.lv = { ...C.progress.kinds }; s.slots = { rack: 99, power: 99, cool: 99 }; }
  const firsts = {}, blocked = {}, marks = [];
  const mark = (key, value = Math.round(active / 60 * 10) / 10) => { if (!(key in firsts)) firsts[key] = value; };
  const run = (type, payload) => { const r = execute(s, { type, payload }, { now, active: true }); s = r.state; return r.result; };
  const cell = kind => { const [W, D] = C.grid[s.dc]; for (let j = D - 1; j >= 0; j--) for (let i = 0; i < W; i++) if (canPlace(s, i, j, kind)) return { i, j }; return null; };
  const gateOk = (k, L) => rules ? !(gate[k] && L >= gate[k]) : L <= levelCap(s, k);
  const limitOk = k => rules ? !limit[k] || objs(s, k).length < limit[k][s.dc] : objs(s, k).length < buildLimit(s, k);
  const note = (why, k) => { blocked[why + ':' + k] ??= Math.round(active / 60 * 10) / 10; };

  // Cheapest way to add capacity for power or cooling, as CC per kW and the command that does it.
  function capacityOption(k) {
    const unit = k === 'power' ? powerCapacity : capacity, opts = [];
    const pos = limitOk(k) ? cell(k) : null;
    if (pos) opts.push({ cost: purchasePrices(s)[k], kw: unit(1), cmd: ['object.place', { kind: k, ...pos }] });
    const low = objs(s, k).sort((a, b) => a.L - b.L)[0];
    if (low && gateOk(k, low.L + 1)) { const q = quote(s, 'object.upgrade', { id: low.id }); opts.push({ cost: q.cost ?? Infinity, kw: unit(low.L + 1) - unit(low.L), cmd: ['object.upgrade', { id: low.id }] }); }
    else if (low) note('gate', k);
    if (!pos && limitOk(k) === false) note('limit', k);
    return opts.sort((a, b) => a.cost / a.kw - b.cost / b.kw)[0] ?? null;
  }
  const perKw = k => { const o = capacityOption(k); return o ? o.cost / o.kw : Infinity; };
  function ensure(k, need) {
    for (let n = 0; n < 60; n++) {
      const m = metrics(s, { shift: true }), free = k === 'power' ? m.pc - m.nominalKw : m.cl - m.nominalKw;
      if (free >= need - 1e-9) return true;
      const o = capacityOption(k); if (!o || o.cost > s.cc) return false; run(...o.cmd);
    }
    return false;
  }

  function candidates() {
    const m = metrics(s, { shift: true }), boost = Math.pow(1.1, s.cpPacks), out = [];
    const pk = perKw('power'), ck = perKw('cool'), ele = m.pue * 2.1 * C.tariff[s.tar].mult;
    const value = (dcp, dkw) => dcp * K.ccPerCP * (1 - s.train) - dkw * ele;
    const extra = dkw => Math.max(0, dkw - (m.pc - m.nominalKw)) * pk + Math.max(0, dkw - (m.cl - m.nominalKw)) * ck;
    const add = (cost, dcp, dkw, cmd, kind) => { const v = value(dcp, dkw), c = cost + extra(dkw); if (v > 0 && Number.isFinite(c)) out.push({ pay: c / v, cost: c, dkw, cmd, kind }); };
    const racks = objs(s, 'rack'), cap = C.dc[s.dc].cap;
    for (const o of racks) o.gpus.forEach((g, index) => {
      if (g.L + 1 > cap) return; if (!gateOk('gpu', g.L + 1)) return note('gate', 'gpu');
      const cost = C.gpu[g.t].c0 * 2 * Math.pow(1.07, g.L) * (1.07 - 1) / .07;
      add(cost, C.gpu[g.t].cp * (1 + .02 * o.L) * boost, tierKw(g.t, g.L + 1) - tierKw(g.t, g.L), ['gpu.upgrade', { rackId: o.id, index, n: 1 }], 'gpu');
    });
    // Every unlocked GPU tier: into a free sled, into a new rack, or in place of the weakest GPU.
    const open = racks.find(o => o.gpus.length < sleds(o.L)), pos = !open && limitOk('rack') ? cell('rack') : null;
    if (!open && !limitOk('rack')) note('limit', 'rack');
    const weak = racks.flatMap(o => o.gpus.map((g, index) => ({ o, g, index }))).sort((a, b) => a.g.L * C.gpu[a.g.t].cp - b.g.L * C.gpu[b.g.t].cp)[0];
    let t = 0, gpuCost = 0, L1 = 1;
    for (t = 0; t <= Math.min(s.dc, C.gpu.length - 1); t++) {
      ({ cost: gpuCost, L: L1 } = purchasePrices(s).gpu[t]);
      if (open) add(gpuCost, L1 * C.gpu[t].cp * (1 + .02 * open.L) * boost, tierKw(t, L1), ['gpu.install', { rackId: open.id, t }], 'gpu');
      else if (pos) add(purchasePrices(s).rack + gpuCost, L1 * C.gpu[t].cp * boost, tierKw(t, L1), ['object.place', { kind: 'rack', ...pos }], 'rack');
      if (!open && weak) add(gpuCost, (L1 * C.gpu[t].cp - weak.g.L * C.gpu[weak.g.t].cp) * (1 + .02 * weak.o.L) * boost, tierKw(t, L1) - tierKw(weak.g.t, weak.g.L),
        ['swap', { rackId: weak.o.id, index: weak.index, t }], 'gpu');
    }
    t = Math.min(s.dc, C.gpu.length - 1); ({ cost: gpuCost, L: L1 } = purchasePrices(s).gpu[t]);
    for (const o of racks) {
      if (o.L >= 25) continue; if (!gateOk('rack', o.L + 1)) { note('gate', 'rack'); continue; }
      const cost = 150 * Math.pow(1.42, o.L - 1), dcp = .02 * o.gpus.reduce((n, g) => n + g.L * C.gpu[g.t].cp, 0) * boost;
      const sled = sleds(o.L + 1) > sleds(o.L) && !open ? L1 * C.gpu[t].cp * boost : 0;
      add(cost + (sled ? gpuCost : 0), dcp + sled, sled ? tierKw(t, L1) : 0, ['object.upgrade', { id: o.id }], 'rack');
    }
    for (const [type, rows, cur, field] of [['cooling.buy', C.cool, s.ctech, 'pue'], ['tariff.buy', C.tariff, s.tar, 'mult']]) {
      const next = rows[cur + 1]; if (!next || s.dc < next.minDC) continue;
      const save = m.elec * (1 - next[field] / rows[cur][field]); if (save > 0) out.push({ pay: next.cost / save, cost: next.cost, dkw: 0, cmd: [type, { index: cur + 1 }], kind: 'tech' });
    }
    return out.sort((a, b) => a.pay - b.pay);
  }

  function shop() {
    for (let n = 0; n < 40; n++) {
      const list = candidates(), best = list[0], m = metrics(s, { shift: true });
      // Expand when it costs no more than 8 game hours of income or than the best purchase's payback; save up for it.
      if (s.dc < 5) { const cost = C.dc[s.dc + 1].cost, hours = cost / Math.max(m.net, 1e-9);
        if (hours <= Math.max(8, best?.pay ?? Infinity)) { if (s.cc >= cost) { run('room.expand', {}); continue; } if (!best || best.cost > .05 * cost) return; } }
      if (!best || best.cost > s.cc) return;
      if (best.dkw > 0 && !(ensure('power', best.dkw))) return;
      if (best.cmd[0] === 'swap') { const { rackId, index, t } = best.cmd[1]; run('gpu.extract', { rackId, index }); run('gpu.install', { rackId, t }); ensure('cool', 0); continue; }
      const q = quote(s, ...best.cmd); if (!q.available) return;
      run(...best.cmd);
      ensure('cool', 0);
    }
  }

  function maintain() {
    if (!onShift(s)) { s.shiftUntil = s.gameH + shiftLength(s); s.flags.shift = true; }
    for (const o of objs(s, 'rack')) {
      const per = Math.max(.13 * rackBase(s, o), .01);
      if (o.alarm && s.cc >= per) { s.cc -= per; o.alarm = false; s.flags.fixed = true; }
      if (!o.alarm && o.cond < 60 && s.cc >= per * (100 - o.cond)) { s.cc -= per * (100 - o.cond); o.cond = 100; }
    }
  }

  function record() {
    for (const k of KINDS) { const L = maxLevel(s, k); for (const g of [10, 20, 30, 40, 50]) if (L >= g) mark(k + ' L' + g); }
    for (const k of ['rack', 'power', 'cool']) { const n = objs(s, k).length; for (const g of [3, 5, 8, 10, 15, 20]) if (n >= g) mark(k + ' ×' + g); }
    for (let d = 1; d <= s.dc; d++) mark('room ' + d);
    for (let a = 1; a <= aiLevel(s); a++) mark('AI ' + a);
  }
  const snapshot = () => { const m = metrics(s, { shift: true }); return { min: Math.round(active / 60), dc: s.dc, ai: aiLevel(s), net: Math.round(m.net), cp: Math.round(m.cp),
    counts: Object.fromEntries(['rack', 'power', 'cool'].map(k => [k, objs(s, k).length])), max: Object.fromEntries(KINDS.map(k => [k, maxLevel(s, k)])),
    ...(states ? { state: structuredClone(s) } : {}) }; }; // states: the lab itself, for tools/server/breach-sim.mjs

  // Starter setup: the first rack and its GPU, as the tutorial asks.
  const pos = cell('rack'); run('object.place', { kind: 'rack', ...pos }); run('gpu.install', { rackId: objs(s, 'rack')[0].id, t: 0 });
  const plan = sessions ? sessions : [{ minutes, gapH: 0 }];
  let cp = 0;
  for (const part of plan) {
    for (let t = 0; t < part.minutes * 60; t += TICK) {
      now += TICK * 1000; active += TICK; s = advance(s, { now, active: true }).state; maintain(); shop(); record();
      while (cp < checkpoints.length && active >= checkpoints[cp] * 60) { marks.push(snapshot()); cp++; }
    }
    if (part.gapH) { now += part.gapH * 3600e3; s = advance(s, { now, active: false }).state; }
  }
  return { firsts, blocked, marks, end: snapshot() };
}

const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
if (import.meta.url === `file://${process.argv[1]}`) {
  const json = process.argv.includes('--json');
  const P = C.progress, scenarios = {
    before: {},
    shipped: null,
    'from 20 (what-if)': { gate: { gpu: 20, rack: 20, power: 20, cool: 20 }, limit: P.free },
  };
  const out = {};
  for (const [name, rules] of Object.entries(scenarios)) out[name] = simulate({ rules, minutes: 600 });
  if (json) { process.stdout.write(JSON.stringify(out, null, 2) + '\n'); process.exit(0); }
  for (const [name, r] of Object.entries(out)) {
    console.log(`\n== ${name}: active minutes when first reached`);
    console.log(Object.entries(r.firsts).map(([k, v]) => `${k}: ${Math.round(v)}`).join(' · '));
    if (Object.keys(r.blocked).length) console.log('first blocked (min): ' + Object.entries(r.blocked).map(([k, v]) => `${k} ${Math.round(v)}`).join(' · '));
    for (const m of r.marks) console.log(`${String(m.min).padStart(4)} min  room ${m.dc} AI ${m.ai}  net ${fmt(m.net)}/h  racks ${m.counts.rack} power ${m.counts.power} cool ${m.counts.cool}  max L gpu ${m.max.gpu} rack ${m.max.rack} power ${m.max.power} cool ${m.max.cool}`);
  }
}

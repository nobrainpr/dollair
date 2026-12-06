/** The fortune wheel tab (29.10.2026): it shows the server's state and odds, sells spins through the shop and lands the
 * disc on the sector the server chose. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import * as DL from '../../src/dollair-lab/domain.js';
import {catalogue as C} from '../../src/dollair-lab/catalog.js';

const html = await readFile(new URL('../../web/DOLLAIR Game.dc.html', import.meta.url), 'utf8');
const source = html.slice(html.indexOf('class Component extends DCLogic'), html.lastIndexOf('</script>'));
const consts = ['ZOOMS', 'KIND', 'WHEEL_TINT', 'WHEEL_ICON'].map(name => html.match(new RegExp('const ' + name + ' = [\\[{][\\s\\S]*?[\\]}];\\n'))[0]).join('\n');
const clock = sec => { const s = Math.max(0, Math.round(sec)); return [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(v => String(v).padStart(2, '0')).join(':'); };
const T0 = Date.parse('2026-10-29T10:00:00Z');
function setup(s = DL.createState(T0)) {
  class Logic { setState(p, done) { this.state = {...this.state, ...(typeof p === 'function' ? p(this.state) : p)}; done?.(); } }
  const Component = vm.runInNewContext(consts + '\n' + source + '\nComponent', {DCLogic: Logic, React: {createRef: () => ({current: null})}, localStorage: {getItem: () => null},
    window: {location: {search: ''}, matchMedia: () => ({matches: false})}, W0: 1440, H0: 900, MOVE_KEYS: {}, cc: n => String(n), usd: n => Number(n).toFixed(2), halt: fn => fn, clock, setTimeout: fn => fn()});
  const g = new Component(); g.DL = {...DL, catalogue: C}; g.tr = a => a; g.nm = n => n; g.view = s; g.d = DL.describe(s); g.now = () => s.lastAt; g.rm = false;
  g.state = {tab: {daily: 'wheel'}}; g.qb = (type, payload, label) => ({type, payload, label}); g.toasts = []; g.toast = (...a) => g.toasts.push(a); g.feel = () => {}; g.sfx = () => {};
  g.tab = (name, value) => { g.state.tab = {...g.state.tab, [name]: value}; };
  return g;
}
const flat = panel => JSON.stringify(panel.b);

test('the free wheel shows its spin, every sector and the odds the server would use', () => {
  const g = setup(), p = g.pDaily(), wheel = p.b.find(x => x.k === 'wheel');
  assert.equal(wheel.slots.length, DL.WHEEL.free.length); assert.match(wheel.disc, /conic-gradient/);
  assert.match(flat(p), /Spin for free/);
  const odds = p.b.filter(x => x.k === 'rows').at(-1).items; assert.equal(odds.length, DL.WHEEL.free.length);
  assert.match(flat(p), /size on the wheel is not its chance/);
  const spun = DL.execute(g.view, {type: 'wheel.spin', payload: {wheel: 'free', entropy: 1}}, {now: T0, active: true}).state;
  const later = setup(spun); assert.match(flat(later.pDaily()), /Next free spin in 14:00:00/);
});

test('the premium wheel sells the first spin, then ×1 and ×10 through the shop and spins bought credits', () => {
  let g = setup(); g.state.tab.wheelKind = 'paid'; let b = g.pDaily().b;
  assert.ok(b.some(x => x.k === 'btn' && x.payload?.id === 'wheel-first'), 'first spin offer');
  const buys = Array.from(b.find(x => x.k === 'rows').items, r => r.btn.payload.id); assert.deepEqual(buys, ['wheel-1', 'wheel-10']);
  assert.equal(b.find(x => x.k === 'rows' && x.items.length > 15).items[0].tag, '0.1%', 'Genesis on top of the odds');
  let s = DL.execute(g.view, {type: 'purchase.grant', payload: {type: 'shop.upgrade', id: 'wheel-10', order: '0x' + '1'.repeat(64)}}, {now: T0, internal: true}).state;
  g = setup(s); g.state.tab.wheelKind = 'paid'; b = g.pDaily().b;
  assert.match(flat({b}), /Spin ×1/); assert.match(flat({b}), /Spin ×10/); assert.match(flat({b}), /Spins: 10/);
});

test('a spin lands the disc on the sector the server chose and names the prize', async () => {
  const s = DL.execute(DL.createState(T0), {type: 'purchase.grant', payload: {type: 'shop.upgrade', id: 'wheel-first', order: '0x' + '2'.repeat(64)}}, {now: T0, internal: true}).state;
  const g = setup(s); g.state.tab.wheelKind = 'paid';
  g.run = async (type, payload) => { const r = DL.execute(g.view, {type, payload: {...payload, entropy: 9}}, {now: T0, active: true}); g.view = r.state; g.d = DL.describe(r.state); return {ok: true, value: {result: r.result}}; };
  await g.wheelSpin('paid', 1);
  const rows = DL.WHEEL.paid, step = 360 / rows.length, i = rows.findIndex(x => x.id === 'slot-rack'), a = g.state.wheelAnim.angle;
  const at = ((a % 360) + 360) % 360, centre = ((360 - (i + .5) * step) % 360 + 360) % 360;
  assert.ok(Math.abs(at - centre) <= step * .3 + 1e-9, at + ' vs ' + centre);
  assert.equal(g.toasts[0][1], '+1 rack slot');
  assert.match(flat(g.pDaily()), /You won/);
});

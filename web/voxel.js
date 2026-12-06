/* DOLLAIR pixel-voxel engine: iso scenes, chibi sprites, pixel icons. */
(function () {
  const DV = (window.DV = window.DV || {});
  const OUT = '#1e2233';
  function hash(x, y, z) { let h = (x * 73856093) ^ (y * 19349663) ^ (z * 83492791); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967295; }
  DV.hash = hash;
  const pc = {};
  function parse(c) { if (pc[c]) return pc[c]; let s = c.replace('#', ''); if (s.length === 3) s = s.split('').map(q => q + q).join(''); const n = parseInt(s, 16); return (pc[c] = [n >> 16 & 255, n >> 8 & 255, n & 255]); }
  function rgb(a, f) { return 'rgb(' + Math.min(255, a[0] * f | 0) + ',' + Math.min(255, a[1] * f | 0) + ',' + Math.min(255, a[2] * f | 0) + ')'; }

  const C = DV.C = {
    grass: '#8cc46e', grass2: '#7db863', dirt: '#9b7653', sand: '#efdcaa', path: '#e0d3b6', path2: '#d2c4a4',
    stone: '#bdb5a8', cream: '#f5ebd6', teal: '#2f8a83', tealD: '#22665f', mint: '#8ff0d6', amber: '#f6b549',
    amberL: '#ffd98a', coral: '#ec6a5a', coralD: '#c4554a', lilac: '#9a8cf2', lilacL: '#c3b9ff', navy: '#22314a',
    slate: '#6f8cab', slateL: '#83a0bd', wood: '#bb8b57', woodD: '#94683d', trunk: '#7a5236', grey: '#c6ccd1',
    greyD: '#8d969e', dark: '#2a3142', rack: '#2b313c', leaf: ['#62b05b', '#55a257', '#71bd61', '#4a9553']
  };

  class Scene {
    constructor() { this.v = new Map(); this.meta = {}; this.prismId = 0; }
    k(x, y, z) { return x + ',' + y + ',' + z; }
    set(x, y, z, c, e) { this.v.set(this.k(x, y, z), { x, y, z, c, e: !!e }); this.artOrder = null; return this; }
    has(x, y, z) { return this.v.has(this.k(x, y, z)); }
    del(x, y, z) { this.v.delete(this.k(x, y, z)); this.artOrder = null; }
    // Fine art details do not occupy floor-grid cells. Native set/has stay unchanged.
    cuboid(x, y, z, w, d, h, c, e = false, profile = null) {
      if (![x, y, z, w, d, h].every(Number.isFinite) || w <= 0 || d <= 0 || h <= 0) throw new RangeError('Invalid art cuboid');
      const rise = profile?.rise ?? 0;
      if (!Number.isFinite(rise) || rise < 0 || rise >= h) throw new RangeError('Invalid sloped art prism');
      this.v.set('cuboid:' + this.prismId++, { x, y, z, w, d, h, c, e: !!e, cuboid: true, ...(rise ? {rise} : {}) });
      this.artOrder = null;
      return this;
    }
    box(x, y, z, w, d, h, c, e) {
      for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) for (let k = 0; k < h; k++) {
        let col = typeof c === 'function' && c.length > 2 ? c(x + i, y + j, z + k, i, j, k) : c;
        if (!col) continue;
        if (Array.isArray(col)) this.set(x + i, y + j, z + k, col[0], col[1]); else this.set(x + i, y + j, z + k, col, e);
      }
      return this;
    }
    // A display's floor footprint blocks walking without filling its open legs
    // or recessed shelves with a visible extra row of cubes.
    block(x, y, z, w, d) {
      for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
        this.set(x + i, y + j, z, C.navy);
        this.v.get(this.k(x + i, y + j, z)).collisionOnly = true;
      }
      return this;
    }
  }
  DV.Scene = Scene;

  // A wide tabletop cannot be ordered by its origin alone: its chips and
  // screen must come after it. Order overlapping art prisms by separating
  // axes, preserving the original voxel ordering wherever unconstrained.
  function sortArt(list) {
    const vox = list.slice().sort((p, q) => (p.x + p.y + p.z) - (q.x + q.y + q.z) || p.z - q.z);
    const rows = vox.map((v, i) => {
      const w = v.w ?? 1, d = v.d ?? 1, h = v.h ?? 1;
      return { v, i, w, d, h, l: v.x - v.y - d, r: v.x + w - v.y,
        t: (v.x + v.y) / 2 - v.z - h, b: (v.x + v.y + w + d) / 2 - v.z, after: [], n: 0 };
    });
    for (const p of rows.filter(r => r.v.cuboid)) for (const q of rows) {
      // Visit only art × geometry, once per pair. Large tiled rooms never
      // pay a floor/wall × floor/wall comparison cost.
      if (p === q || (q.v.cuboid && q.i < p.i) || p.l >= q.r - .001 || q.l >= p.r - .001 || p.t >= q.b - .001 || q.t >= p.b - .001) continue;
      // Parallel inclined chips sit above their PCB even when their axis-
      // aligned bounding boxes overlap. Separate along the actual plane
      // normal (0, rise/depth, 1), so both display boards retain their chip.
      if (p.v.rise && q.v.rise && Math.abs(p.v.rise / p.d - q.v.rise / q.d) < .00001) {
        const slope = p.v.rise / p.d;
        const pLow = p.v.z + p.v.rise + slope * p.v.y, pHigh = p.v.z + p.h + slope * p.v.y;
        const qLow = q.v.z + q.v.rise + slope * q.v.y, qHigh = q.v.z + q.h + slope * q.v.y;
        const below = pHigh <= qLow + .001, above = qHigh <= pLow + .001;
        if (below !== above) {
          const a = below ? p : q, b = below ? q : p;
          a.after.push(b); b.n++; continue;
        }
      }
      const behind = p.v.x + p.w <= q.v.x + .001 || p.v.y + p.d <= q.v.y + .001 || p.v.z + p.h <= q.v.z + .001;
      const ahead = q.v.x + q.w <= p.v.x + .001 || q.v.y + q.d <= p.v.y + .001 || q.v.z + q.h <= p.v.z + .001;
      if (behind === ahead) continue;
      const a = behind ? p : q, b = behind ? q : p;
      a.after.push(b); b.n++;
    }
    const result = [], ready = rows.filter(p => !p.n), emitted = new Set();
    while (ready.length) {
      let at = 0; for (let i = 1; i < ready.length; i++) if (ready[i].i < ready[at].i) at = i;
      const p = ready.splice(at, 1)[0]; result.push(p.v); emitted.add(p.i);
      for (const q of p.after) if (!--q.n) ready.push(q);
    }
    // Intersecting decorative pieces can form an ambiguous painter cycle;
    // keep deterministic incumbent order for that small residual group.
    for (const p of rows) if (!emitted.has(p.i)) result.push(p.v);
    return result;
  }
  DV.sortArt = sortArt;

  // The painter order DV.render draws in (cached on the Scene for art prisms).
  function drawOrder(scene, vox = [...scene.v.values()].filter(v => !v.collisionOnly)) {
    vox.sort((p, q) => (p.x + p.y + p.z) - (q.x + q.y + q.z) || p.z - q.z);
    if (!vox.some(v => v.cuboid)) return vox;
    // Cache per Scene; animated colours never change geometry or ordering.
    // Large scenes (lab, campus) may precompute this order group by group.
    if (!scene.artOrder || scene.artOrder.size !== scene.v.size) scene.artOrder = { size: scene.v.size, values: sortArt(vox) };
    return scene.artOrder.values;
  }
  // A prism's screen outline as six (u, w) corners, u = x − y and w = x + y − 2z:
  // top-back, top-right, bottom-right, bottom-front, bottom-left, top-left.
  function shape(v) {
    const { x, y, z } = v, w = v.w ?? 1, d = v.d ?? 1, h = v.h ?? 1;
    return [x - y, x + y - 2 * z - 2 * h, x + w - y, x + w + y - 2 * z - 2 * h, x + w - y, x + w + y - 2 * z,
      x + w - y - d, x + w + y + d - 2 * z, x - y - d, x + y + d - 2 * z, x - y - d, x + y + d - 2 * z - 2 * h];
  }
  // Wall light and colours that are off right now (water glints) neither hide nor catch anything.
  const visible = (v, t) => !v.wallGlow && !!(typeof v.c === 'function' ? v.c(t, v) : v.c);
  function inside(s, u, w) {
    if (u < s[8] || u > s[2] || w < s[1] || w > s[7]) return false;
    for (let n = 0; n < 12; n += 2) {
      const ax = s[n], ay = s[n + 1], bx = s[(n + 2) % 12], by = s[(n + 3) % 12];
      if ((bx - ax) * (w - ay) - (by - ay) * (u - ax) < -1e-9) return false;
    }
    return true;
  }
  // Prisms tagged with the same `pick` form one clickable object (a machine, a building, a door).
  function groups(scene, order) {
    if (scene.pickGroups && scene.pickGroups.order === order) return scene.pickGroups.map;
    const map = new Map();
    for (const v of order) if (v.pick != null) { if (!map.has(v.pick)) map.set(v.pick, []); map.get(v.pick).push(v); }
    scene.pickGroups = { order, map };
    return map;
  }
  // The front-most drawn prism under the point decides: an object hidden behind
  // another one is only picked where it actually shows.
  function pickAt(scene, u, w, t) {
    const order = drawOrder(scene);
    for (let n = order.length - 1; n >= 0; n--) {
      const v = order[n];
      if (visible(v, t) && inside(shape(v), u, w)) return v.pick ?? null;
    }
    return null;
  }

  DV.render = function (canvas, scene, o = {}) {
    const a = o.a || 4, scale = o.scale || 2, pad = o.pad ?? 6, t = o.t || 0, noise = o.noise ?? scene.meta.noise ?? 0.07;
    // res: device px per CSS px of the canvas (DPR × any ancestor scale); sx/sy: sub-pixel content shift in device px
    const res = o.res || window.devicePixelRatio || 1, sx = o.sx || 0, sy = o.sy || 0;
    const vox = [...scene.v.values()].filter(v => !v.collisionOnly);
    const P = (x, y, z) => [(x - y) * 2 * a, (x + y) * a - z * 2 * a];
    // a prism's screen box before the shift: left, right, top, bottom
    const vbox = v => { const w = v.w ?? 1, d = v.d ?? 1, h = v.h ?? 1; return [(v.x - v.y - d) * 2 * a, (v.x + w - v.y) * 2 * a, (v.x + v.y) * a - (v.z + h) * 2 * a, (v.x + v.y + w + d) * a - v.z * 2 * a]; };
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const v of vox) {
      const [l, r, tp, bt] = vbox(v);
      if (l < minX) minX = l; if (r > maxX) maxX = r; if (tp < minY) minY = tp; if (bt > maxY) maxY = bt;
    }
    const W = Math.ceil(maxX - minX) + pad * 2, H = Math.ceil(maxY - minY) + pad * 2;
    const ox = pad - minX, oy = pad - minY;
    const info = {
      width: W * scale, height: H * scale, scale, frame: [minX, minY, W, H, scale, a].join(','),
      project: (x, y, z) => { const p = P(x, y, z); return { x: (p[0] + ox) * scale, y: (p[1] + oy) * scale }; },
      unproject: (px, py, z = 0) => { const X = px / scale - ox, Y = py / scale - oy, u = X / (2 * a), w = (Y + 2 * a * z) / a; return { x: (u + w) / 2, y: (w - u) / 2 }; },
      // the `pick` of whatever is drawn on top at this canvas point (null: floor, wall, nothing)
      pick: (px, py) => pickAt(scene, (px / scale - ox) / (2 * a), (py / scale - oy) / a, t)
    };
    if (o.measure) return info;
    // backing store at full device resolution: vector faces are rasterised 1:1 with screen pixels, no upscaling blur
    const k = scale * res, BW = Math.ceil(W * k + sx), BH = Math.ceil(H * k + sy);
    // o.redraw {picks, prev, frame}: only the objects in picks changed since `prev` was drawn on this canvas in the same
    // frame; repaint just the box they cover in either scene (a raid's machine falling, 26.10.2026: the whole lab took
    // 40-90 ms to paint on every hit). Anything else falls back to a full paint.
    const R = o.redraw, part = R && R.frame === info.frame && !o.atmosphere && canvas.width === BW && canvas.height === BH ? [1e9, -1e9, 1e9, -1e9] : null;
    if (part) {
      const grow = v => { if (!R.picks.has(v.pick)) return; const b = vbox(v); part[0] = Math.min(part[0], b[0]); part[1] = Math.max(part[1], b[1]); part[2] = Math.min(part[2], b[2]); part[3] = Math.max(part[3], b[3]); };
      vox.forEach(grow); R.prev.v.forEach(grow);
      if (part[0] > part[1]) return info;
      // a voxel of margin for rims and seams, then whole device pixels
      part[0] -= 2 * a; part[1] += 2 * a; part[2] -= 2 * a; part[3] += 2 * a;
    }
    if (!part) {
      if (canvas.width !== BW) canvas.width = BW;
      if (canvas.height !== BH) canvas.height = BH;
      canvas.style.width = BW / res + 'px'; canvas.style.height = BH / res + 'px'; canvas.style.imageRendering = 'auto';
    }
    const ctx = canvas.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (part) { const x0 = Math.max(0, Math.floor((part[0] + ox) * k + sx)), y0 = Math.max(0, Math.floor((part[2] + oy) * k + sy)), x1 = Math.min(BW, Math.ceil((part[1] + ox) * k + sx)), y1 = Math.min(BH, Math.ceil((part[3] + oy) * k + sy));
      ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip(); ctx.clearRect(x0, y0, x1 - x0, y1 - y0); }
    else ctx.clearRect(0, 0, BW, BH);
    ctx.setTransform(k, 0, 0, k, ox * k + sx, oy * k + sy);
    const order = drawOrder(scene, vox);
    const atmosphere = o.atmosphere && DV.GameAtmosphere?.prepare(scene, order);
    const dusk = scene.meta.atmosphere?.dusk;
    ctx.lineWidth = Math.min(0.6, 1.25 / k); ctx.lineJoin = 'round';
    const poly = (p0, p1, p2, p3, f) => { ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.closePath(); ctx.fillStyle = f; ctx.strokeStyle = f; ctx.fill(); ctx.stroke(); };
    const has = (x, y, z) => scene.v.has(x + ',' + y + ',' + z);
    // Object contours: just before an object's first prism, stroke the outline
    // of all its prisms; its own faces then cover the inner half, so only a rim
    // shows against what lies behind it, and anything in front still covers it.
    const rims = (o.outline || o.hi != null) && groups(scene, order), ringed = new Set();
    const rim = (list, color, px) => {
      ctx.save(); ctx.beginPath();
      for (const p of list) { const s = shape(p); ctx.moveTo(s[0] * 2 * a, s[1] * a); for (let n = 2; n < 12; n += 2) ctx.lineTo(s[n] * 2 * a, s[n + 1] * a); ctx.closePath(); }
      // px is the rim outside the object in CSS pixels; half of the stroke falls inside
      ctx.lineWidth = 2 * px / scale; ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.stroke(); ctx.restore();
    };
    for (const v of order) {
      // The ocean is now viewport scenery; keep its old prism for measurements and picking.
      if(atmosphere?.openWater?.has(v))continue;
      if (rims && v.pick != null && !ringed.has(v.pick) && (o.outline || v.pick === o.hi)) {
        ringed.add(v.pick); const list = rims.get(v.pick).filter(p => visible(p, t));
        if (v.pick === o.hi) { rim(list, 'rgba(30,34,51,.9)', 4.2); rim(list, o.hiColor || '#ffd36b', 2.6); }
        else rim(list, 'rgba(30,34,51,.55)', 1.15);
      }
      // a prism just outside the box still bleeds its antialiased edge and stroke a pixel or two into it
      if (part) { const b = vbox(v), e = 3 / k; if (b[1] + e < part[0] || b[0] - e > part[1] || b[3] + e < part[2] || b[2] - e > part[3]) continue; }
      const c = typeof v.c === 'function' ? v.c(t, v) : v.c; if (!c) continue;
      const raw = parse(c), b = !v.e && (dusk || atmosphere) ? DV.GameAtmosphere?.shade(raw, scene.meta.atmosphere.kind, dusk) ?? raw : raw, j = v.e ? 1 : 1 + (hash(v.x, v.y, v.z) - 0.5) * noise * 2;
      const { x, y, z } = v, w = v.w ?? 1, d = v.d ?? 1, h = v.h ?? 1;
      if (v.wallGlow) {
        // Soft architectural light is drawn in the wall's own 2D plane, below
        // its lamp/props in the same painter order. No screen-space bloom.
        const alongY = v.wallGlow.axis === 'y', p = alongY ? P(x + w, y, z) : P(x, y + d, z), alpha = v.wallGlow.strength, span = alongY ? d : w;
        ctx.save(); ctx.transform(alongY ? -2 * a : 2 * a, a, 0, -2 * a, p[0], p[1]);
        const light = ctx.createRadialGradient(span / 2, h - 1.4, .02, span / 2, h - 1.4, span / 2);
        const color = opacity => 'rgba(' + b.join(',') + ',' + opacity + ')';
        light.addColorStop(0, color(alpha)); light.addColorStop(.5, color(alpha * .4)); light.addColorStop(1, color(0));
        ctx.fillStyle = light; ctx.fillRect(0, 0, span, h); ctx.restore(); continue;
      }
      if (v.cuboid) {
        const rise = v.rise || 0;
        // One flat inclined PCB, not dozens of contrasting staircase strips.
        // The same projection and three flat-colour faces serve all other props.
        poly(P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h - rise), P(x, y + d, z + h - rise), rgb(b, j * (v.e ? 1.04 : 1)));
        poly(P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h - rise), P(x, y + d, z + h - rise), rgb(b, j * (v.faceShade?.y ?? (v.e ? .96 : atmosphere ? .83 : .85))));
        poly(P(x + w, y, z + rise), P(x + w, y + d, z), P(x + w, y + d, z + h - rise), P(x + w, y, z + h), rgb(b, j * (v.faceShade?.x ?? (v.e ? .9 : atmosphere ? .64 : .7))));
        if (v.sign) {
          // Draw the letters in the plane of the storefront's visible wall.
          const onX = v.sign.face === 'x', span = onX ? d : w;
          const p = P(x + (onX ? w : 0), y + d, z + h);
          ctx.save(); ctx.transform(2 * a, onX ? -a : a, 0, 2 * a, p[0], p[1]); ctx.scale(1 / 32, 1 / 32);
          ctx.font = '800 ' + (h * 32 * .6).toFixed(1) + 'px Onest,system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          const tw = ctx.measureText(v.sign.text).width; ctx.translate(span * 16, h * 16.5); if (tw > span * 32 * .88) ctx.scale(span * 32 * .88 / tw, 1);
          ctx.fillStyle = v.sign.color; ctx.fillText(v.sign.text, 0, 0); ctx.restore();
        }
        continue;
      }
      if (!has(x, y, z + 1)) {
        const ao = !v.e && (has(x - 1, y, z + 1) || has(x, y - 1, z + 1) || has(x - 1, y - 1, z + 1)) ? 0.84 : 1;
        poly(P(x, y, z + 1), P(x + 1, y, z + 1), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1), rgb(b, j * ao * (v.e ? 1.04 : 1)));
      }
      if (!has(x, y + 1, z)) poly(P(x, y + 1, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x, y + 1, z + 1), rgb(b, j * (v.e ? 0.96 : 0.85)));
      if (!has(x + 1, y, z)) poly(P(x + 1, y, z), P(x + 1, y + 1, z), P(x + 1, y + 1, z + 1), P(x + 1, y, z + 1), rgb(b, j * (v.e ? 0.9 : 0.7)));
    }
    if (atmosphere) DV.GameAtmosphere.compositeGround(canvas, ctx, P, atmosphere, {BW,BH,k,ox,oy,sx,sy});
    if (part) ctx.restore();
    return info;
  };

  DV.scenes = {};
  /* ---------------- CAMPUS ---------------- */
  // The original voxel island stays the authority for walking (z1 ground, z2 obstacles)
  // and for where everything stands; DV.campusArt draws it in the shop technique.
  // M7.2 (the user: "the map needs to grow", 22.10.2026): an industrial islet east of the campus, reached over a
  // wooden bridge, holds the android factory and the camp where the raid army waits; the arena stays for magic chess.
  // 24.10.2026 the user merged the two into one island; the land between them keeps an empty lot for the
  // permafrost base (tapping it offers the base, then opens it).
  // 26.10.2026 the user: a rounder island, the arena on its own islet over a bridge to the south and the permafrost
  // base on a glacier to the north. The campus is laid out in its old coordinates (the glacier at negative y);
  // the finished island is moved OY cells south so every coordinate it hands out is ≥ 0.
  // 26.10.2026 the user's layout: the fountain in the middle, the camp by the arena bridge with the factory next to
  // it, the solar field on the east edge (4 o'clock on screen) and straight roads.
  const OY = 18, ARENA = { x: 28, y: 48 }, GLACIER = { x: 28, y: -10 };
  // The market is just west of the avenue to the arena bridge. These coordinates include OY.
  const MARKET_LOT = { x: 23, y: 48, w: 4, d: 5, door: [27.45, 50.57] };
  // where each building moved: [dx, dy] from the coordinates its voxels and art are drawn at
  const SHIFT = { lab: [4, 1], shop: [5, -2], fountain: [5, -2], mailbox: [4, -1], board: [-4, -3], warehouse: [2, -3],
    solar: [11, 3], factory: [-18, 8], camp: [-23, 4] };
  function campusVoxels(market = false) {
    const s0 = new Scene(), W = 57, D = 75, cx = 22, cy = 19, ex = 60, ey = 18, trees = [], lamps = [];
    const used = new Set(), path = new Set();
    const U = (x, y) => used.add((x + (off?.[0] || 0)) + ',' + (y + (off?.[1] || 0))), isU = (x, y) => used.has(x + ',' + y);
    const P = (x, y) => path.add(x + ',' + y), isP = (x, y) => path.has(x + ',' + y);
    const s = s0, { x: ax, y: ay } = ARENA, { x: gx, y: gy } = GLACIER, dock = { x: 15, y0: 33, y1: 42 }, boat = { x: 17, y: 37 };
        // a building's section draws at its old coordinates; set, U and P move them by off
    let off = [0, 0]; const set0 = s.set.bind(s); s.set = (x, y, z, c, e) => set0(x + off[0], y + off[1], z, c, e);
    // the shore wobbles: a few slow waves round the oval give it capes and bays instead of a clean outline
    const main = (x, y) => { const dx = (x - 28) / 27, dy = (y - 19) / 18, th = Math.atan2(dy, dx);
      const wob = 1 + 0.07 * Math.sin(3 * th + 0.8) + 0.05 * Math.sin(5 * th + 2.3) + 0.035 * Math.sin(8 * th + 0.4);
      return (Math.abs(dx) ** 2.6 + Math.abs(dy) ** 2.6) ** (1 / 2.6) / wob; };
    const lumpy = (r, th, k) => r / (1 + 0.08 * Math.sin(3 * th + k) + 0.05 * Math.sin(5 * th + 2 * k));
    const isle = (x, y) => lumpy(Math.hypot(x - ax, y - ay) / 7.5, Math.atan2(y - ay, x - ax), 1.7), berg = (x, y) => lumpy(Math.hypot(x - gx, (y - gy) * 1.1) / 7.5, Math.atan2(y - gy, x - gx), 0.3);
    const ice = (x, y) => berg(x, y) < main(x, y);
    // one rounded oval for the campus, a round islet for the arena and a glacier for the permafrost base
    const land = (x, y) => { const noise = (hash(x >> 1, y >> 1, 3) - 0.5) * 0.06 + Math.sin(x * 0.42 + y * 0.2) * 0.025;
      // two sand cays out at sea (never walkable ground, land stays > 0.9): the lighthouse's and the palm's
      const cay = Math.min(Math.hypot(x - 47, y + 9) / 2.4, Math.hypot(x - 50, y - 51) / 2);
      return Math.min(main(x, y), isle(x, y), berg(x, y), 0.92 + cay * 0.08) + noise; };
    // the bridges, two planks wide: the campus road to the arena's north gate and to the glacier's south edge
    const bridge = (x, y) => land(x, y) > 0.9 && ((x === ax - 1 || x === ax) && y > 30 && y < ay - 5 || (x === gx - 1 || x === gx) && y > gy + 2 && y < 6);
    const H = (x0, x1, y) => { for (let x = x0; x <= x1; x++) { P(x, y); P(x, y + 1); } };
    const V = (x, y0, y1) => { for (let y = y0; y <= y1; y++) { P(x, y); P(x + 1, y); } };
    for (let x = 23; x <= 32; x++) for (let y = 14; y <= 23; y++) P(x, y); // the plaza round the fountain
    V(ax - 1, 1, 13); V(ax - 1, 24, 37);     // the avenue: glacier bridge, plaza, arena bridge
    H(8, 22, 18); V(14, 16, 17);             // west road and the lab
    H(33, 37, 14); V(36, 13, 13);            // shop: along the plaza's north edge
    H(18, 26, 25); H(29, 46, 25);            // the cross street under the plaza: warehouse, factory, camp, solar
    V(38, 24, 24); V(35, 27, 27);            // factory door, camp gate
    V(46, 17, 24);                           // solar field
    V(ax - 1, ay - 9, ay - 6);               // arena islet
    V(gx - 1, gy + 3, gy + 3);               // the permafrost lot's gate
    for (let x = 0; x < W; x++) for (let y = -OY; y < D - OY; y++) {
      const L = land(x, y);
      if (bridge(x, y)) { s.set(x, y, 1, y < 10 ? (y % 2 ? '#cfe6ee' : '#b9dceb') : y % 2 ? C.wood : C.woodD); U(x, y); P(x, y); }
      else if (L > 1) {
        s.set(x, y, -1, t => { const w = Math.sin(x * 0.8 + y * 0.5 + t * 1.7) + Math.cos(y * 0.9 - t * 1.2 + x * 0.3); return w > 1.35 ? '#86cbe4' : w < -1.25 ? '#3f93ba' : '#4fa8cc'; }, true);
      } else if (L > 0.9) { s.set(x, y, 0, ice(x, y) ? '#cfe6ee' : C.sand); }
      else if (ice(x, y)) { s.set(x, y, 0, '#b9dceb'); s.set(x, y, 1, hash(x, y, 1) > 0.5 ? '#eef5f8' : '#dbe9ef'); }
      else {
        s.set(x, y, 0, C.dirt);
        const p = isP(x, y);
        s.set(x, y, 1, p ? ((x + y) % 3 === 0 ? C.path2 : C.path) : (hash(x, y, 1) > 0.5 ? C.grass : C.grass2));
      }
    }
    // LAB
    off = SHIFT.lab;
    s.box(5, 5, 2, 12, 10, 7, (x, y, z, i, j, k) => {
      const fx = i === 11, fy = j === 9, corner = (i === 0 || i === 11) && (j === 0 || j === 9);
      if (k === 0) return C.tealD;
      if (corner) return C.teal;
      if (fy && (i === 5 || i === 6) && k <= 3) return '#26303f';
      if (fy && i >= 4 && i <= 7 && k === 5) return [C.navy, true];
      if ((fx || fy) && (k === 2 || k === 3 || k === 5)) { const col = fx ? j : i; if (col % 3 !== 0) return [hash(i, j, k) > 0.72 ? C.amberL : C.mint, true]; }
      return k === 6 ? '#e4d8bf' : C.cream;
    });
    s.box(5, 5, 9, 12, 10, 1, C.teal);
    s.box(6, 6, 9, 10, 8, 1, null);
    s.box(6, 6, 9, 10, 8, 1, '#3d9b93');
    [[7, 7], [10, 7], [13, 7]].forEach(([x, y]) => { s.box(x, y, 10, 2, 2, 1, C.grey); s.set(x, y, 10, C.greyD); });
    s.box(12, 10, 10, 2, 2, 2, '#d7dde2'); s.set(12, 10, 12, C.mint, true); s.set(13, 11, 11, C.mint, true);
    for (let x = 5; x < 17; x++) for (let y = 5; y < 15; y++) U(x, y);
    // SHOP
    off = SHIFT.shop;
    s.box(28, 6, 2, 8, 7, 4, (x, y, z, i, j, k) => {
      if (k === 0) return C.coralD;
      if (j === 6 && (i === 3 || i === 4) && k <= 2) return '#6b4a33';
      if (j === 6 && (i === 1 || i === 2 || i === 5 || i === 6) && k <= 2) return [C.amberL, true];
      if (i === 7 && j >= 1 && j <= 5 && k <= 2 && j !== 3) return [C.amberL, true];
      return '#f8eedc';
    });
    for (let x = 28; x < 36; x++) { const st = x % 2 ? C.coral : '#fbf3e6'; s.set(x, 13, 5, st); s.set(x, 14, 4, st); }
    for (let y = 6; y < 13; y++) { const st = y % 2 ? C.coral : '#fbf3e6'; s.set(36, y, 5, st); }
    s.box(28, 6, 6, 8, 7, 1, C.coralD); s.box(28, 7, 7, 8, 5, 1, '#d4604f'); s.box(28, 8, 8, 8, 3, 1, C.coralD); s.box(28, 9, 9, 8, 1, 1, '#b84c42');
    s.box(30, 12, 6, 4, 1, 2, (x, y, z, i, j, k) => [k === 1 && (i === 1 || i === 2) ? C.amber : C.navy, true]);
    for (let x = 28; x < 37; x++) for (let y = 6; y < 15; y++) U(x, y);
    // ARENA
    off = [0, 0];
    for (let x = ax - 6; x <= ax + 6; x++) for (let y = ay - 6; y <= ay + 6; y++) {
      const d = Math.hypot(x - ax, y - ay);
      if (d > 5.6) continue; U(x, y);
      if (d > 4.5) { if (y <= ay - 4 && Math.abs(x - ax + 0.5) <= 1.2) continue; s.box(x, y, 2, 1, 1, 3, C.lilac); if ((x + y) % 2 === 0) s.set(x, y, 5, C.lilacL); }
      else if (d > 2 && d < 2.9) s.set(x, y, 2, t => (Math.sin(t * 2.4 + Math.atan2(y - ay, x - ax) * 2) > 0 ? C.lilacL : '#8e7ff0'), true);
      else s.set(x, y, 2, (x + y) % 2 ? '#3b3566' : '#433d72');
    }
    [[ax - 5, ay], [ax + 5, ay], [ax, ay + 5]].forEach(([x, y]) => { s.box(x, y, 5, 1, 1, 3, C.grey); s.set(x + 1, y, 7, C.amber); s.set(x + 1, y, 6, C.amber); s.set(x + 2, y, 7, C.amber); });
    // WAREHOUSE
    off = SHIFT.warehouse;
    s.box(7, 25, 2, 8, 7, 4, (x, y, z, i, j, k) => {
      if (i === 7 && j >= 2 && j <= 4 && k <= 2) return k % 2 ? '#c9ced4' : '#aeb5bd';
      if (j === 6 && (i === 2 || i === 5) && k === 2) return [C.mint, true];
      return i % 2 ? C.slate : C.slateL;
    });
    s.box(7, 25, 6, 8, 7, 1, '#9aa6b2'); s.box(7, 26, 7, 8, 5, 1, '#a7b2bd'); s.box(7, 27, 8, 8, 3, 1, '#9aa6b2');
    [[15, 30, 1], [16, 30, 2], [15, 31, 1]].forEach(([x, y, h]) => s.box(x, y, 2, 1, 1, h, C.wood));
    for (let x = 7; x < 17; x++) for (let y = 25; y < 32; y++) U(x, y);
    // SOLAR
    off = SHIFT.solar;
    for (let x = 37; x <= 41; x++) for (let y = 13; y <= 18; y++) { s.set(x, y, 2, y % 2 ? '#2c4f8f' : '#3a63a8'); U(x, y); }
    // PLAZA fountain, mailbox, board
    off = SHIFT.fountain;
    s.box(20, 18, 2, 6, 6, 1, (x, y, z, i, j) => (i === 0 || i === 5 || j === 0 || j === 5) ? C.stone : [t => (Math.sin(t * 3 + i + j) > 0 ? '#9fe6f0' : '#6fcfe0'), true]);
    s.set(22, 20, 3, C.stone); s.set(22, 20, 4, ['#bff3fa'][0], true);
    off = SHIFT.mailbox; U(18, 16);
    s.box(18, 16, 2, 1, 1, 1, C.greyD); s.box(18, 16, 3, 1, 1, 2, C.coral); s.set(18, 16, 5, C.coralD);
    off = SHIFT.board; for (let x = 25; x < 29; x++) U(x, 15);
    s.box(25, 15, 2, 1, 1, 2, C.woodD); s.box(28, 15, 2, 1, 1, 2, C.woodD); s.box(25, 15, 4, 4, 1, 2, '#f3e6c8'); s.set(26, 15, 5, C.coral); s.set(27, 15, 4, C.amber);
    off = [0, 0];
    for (let x = 23; x <= 32; x++) for (let y = 14; y <= 23; y++) U(x, y);
    // DOCK & BOAT
    for (let y = dock.y0; y < dock.y1; y++) for (let x = dock.x; x <= dock.x + 1; x++) { if (land(x, y) > 0.9) { s.set(x, y, 0, y % 2 ? C.wood : C.woodD); U(x, y); } }
    const bx = boat.x, by = boat.y;
    s.box(bx, by, 0, 3, 5, 1, (x, y, z, i, j) => (j === 0 || j === 4) && i !== 1 ? null : '#fbf6ec');
    s.box(bx, by + 1, 1, 3, 3, 1, (x, y, z, i, j) => (i === 1 && j === 1) ? null : C.teal);
    s.box(bx + 1, by + 2, 1, 1, 1, 4, C.woodD); s.box(bx + 1, by + 1, 3, 1, 1, 2, '#fbf6ec');
    // FACTORY and CAMP by the arena bridge
    off = SHIFT.factory;
    for (let x = 52; x < 62; x++) for (let y = 8; y < 16; y++) { s.set(x, y, 2, '#7a4a38'); U(x, y); }
    off = SHIFT.camp;
    for (let x = 53; x < 64; x++) for (let y = 24; y < 31; y++) { if (x === 53 || x === 63 || y === 30 || y === 24 && (x < 57 || x > 59)) s.set(x, y, 2, '#c9874f'); U(x, y); }
    off = [0, 0];
    // PERMAFROST LOT on the glacier: the base stands here once bought (DV.campusArt); the whole lot blocks walking
    for (let x = gx - 4; x < gx + 4; x++) for (let y = gy - 3; y < gy + 3; y++) { s.set(x, y, 2, '#dcecf6'); U(x, y); }
    // LAMPS
    [[22, 21], [33, 22], [26, 12], [29, 28], [45, 23], [10, 17], [21, 28], [38, 12]].forEach(([x, y]) => { if (isU(x, y)) return; s.box(x, y, 2, 1, 1, 2, '#6a7383'); s.set(x, y, 4, C.amberL, true); U(x, y); lamps.push([x, y]); });
    // TREES
    for (let x = 1; x < W - 1; x++) for (let y = 1; y < D - 1; y++) {
      if (main(x, y) > 0.8 || hash(x, y, 9) > 0.14) continue;
      if (market && x >= MARKET_LOT.x && x < MARKET_LOT.x + MARKET_LOT.w && y + OY >= MARKET_LOT.y && y + OY < MARKET_LOT.y + MARKET_LOT.d) continue;
      let ok = true; for (let i = -2; i <= 2 && ok; i++) for (let j = -2; j <= 2; j++) if (isU(x + i, y + j) || isP(x + i, y + j)) { ok = false; break; }
      if (!ok) continue;
      const lc = C.leaf[(hash(x, y, 2) * 4) | 0], big = hash(x, y, 4) > 0.5;
      s.box(x, y, 2, 1, 1, big ? 3 : 2, C.trunk);
      const z0 = big ? 4 : 3;
      s.box(x - 1, y - 1, z0, 3, 3, 2, (X, Y, Z, i, j, k) => (i !== 1 && j !== 1 && k === 1) ? null : lc);
      s.set(x, y, z0 + 2, lc);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) U(x + i, y + j);
      trees.push({ x, y, big, lc });
    }
    if (market) s.box(MARKET_LOT.x, MARKET_LOT.y - OY, 2, MARKET_LOT.w, MARKET_LOT.d, 1, C.tealD);
    const moved = (k, m) => { const [dx, dy] = SHIFT[k] || [0, 0]; return { ...m, x: m.x + dx, y: m.y + dy, door: [m.door[0] + dx, m.door[1] + dy] }; };
    s.meta = {
      W, D, spots: {
        lab: { x: 11, y: 10, z: 10.5, door: [11, 16] }, shop: { x: 32, y: 9.5, z: 11, door: [32, 15] },
        arena: { x: ax, y: ay, z: 8, door: [ax, ay - 6] }, warehouse: { x: 11, y: 28, z: 10, door: [16, 28.5] },
        mailbox: { x: 18.5, y: 16.5, z: 6, door: [19, 18] }, board: { x: 27, y: 15.5, z: 7, door: [27, 17.5] },
        ...(market ? { market: { x: MARKET_LOT.x + 2.2, y: MARKET_LOT.y + 2.55 - OY, z: 6.7,
          door: [MARKET_LOT.door[0], MARKET_LOT.door[1] - OY], box: [23.4, 48.25, 2, 3.85, 4.75, 4.25] } } : {}),
        frost: { x: gx, y: gy, z: 5, door: [gx, gy + 3.5] }, solar: { x: 39, y: 15.5, z: 3, door: [36, 16] },
        factory: { x: 57, y: 12, z: 10, door: [56.5, 17] }, camp: { x: 58, y: 27, z: 5, door: [58.5, 23] }
      }, start: [23, 23]
    };
    // move the finished island OY cells south
    const out = new Scene(), Y = f => (x, y) => f(x, y - OY);
    for (const v of s.v.values()) out.set(v.x, v.y + OY, v.z, v.c, v.e);
    const spots = Object.fromEntries(Object.entries(s.meta.spots).map(([k, m]) => [k, moved(k, m)]).map(([k, m]) => [k, { ...m, y: m.y + OY, door: [m.door[0], m.door[1] + OY] }]));
    out.meta = { ...s.meta, spots, start: [28, 26 + OY] };
    out.terrain = { W, D, land: Y(land), isP: Y(isP), bridge: Y(bridge), ice: Y(ice), dock: { ...dock, y0: dock.y0 + OY, y1: dock.y1 + OY },
      boat: { ...boat, y: boat.y + OY }, trees: trees.map(t => ({ ...t, y: t.y + OY })), lamps: lamps.map(([x, y]) => [x, y + OY]) };
    return out;
  }
  DV.campusVoxels = campusVoxels;
  // The island never changes during play: build its art (and painter order) once.
  // tier: the player's room (DV.ROOMS index) the lab building shows; sign: the name on it
  const campusArt = new Map(), campusBases = new Map();
  // frost: the permafrost base on its lot (DV.campusArt.build), null before the purchase
  DV.scenes.campus = function (tier = 0, sign = '', frost = null, plaque = '', lights = false, market = false) {
    const key = JSON.stringify([tier, sign, frost, plaque, lights, market]);
    if (!campusArt.has(key)) {
      if (!campusBases.has(market)) campusBases.set(market, campusVoxels(market));
      campusArt.set(key, DV.campusArt.build(campusBases.get(market), Scene, tier, sign, frost, plaque, lights));
    }
    return campusArt.get(key);
  };

  /* ---------------- ROOMS (half-tile voxels) ---------------- */
  DV.ROOMS = [
    { name: 'Garage', grid: [9, 7], racks: 1, cool: 'Air' },
    { name: 'Basement', grid: [11, 8], racks: 2, cool: 'Aisles' },
    { name: 'Warehouse', grid: [13, 10], racks: 4, cool: 'Liquid' },
    { name: 'Micro DC', grid: [15, 11], racks: 6, cool: 'Direct-to-chip' },
    { name: 'Data Centre', grid: [18, 13], racks: 10, cool: 'Direct-to-chip' },
    { name: 'Hyperscale', grid: [21, 15], racks: 14, cool: 'Immersion' }
  ];
  const THEMES = [
    { floor: (x, y) => hash(x >> 1, y >> 1, 5) > 0.85 ? '#8d887f' : '#a19c92', wall: (u, z) => z % 3 === 0 ? '#cdbda4' : ((u + ((z / 3) | 0) * 2) % 4 === 0 ? '#cdbda4' : (hash(u, z, 1) > 0.5 ? '#b5654e' : '#a95c47')), trim: '#7a4a38' },
    { floor: (x, y) => ((x >> 1) + (y >> 1)) % 2 ? '#5f6774' : '#68707d', wall: (u, z) => (z % 4 === 0 || (u + (z >> 2) * 2) % 5 === 0) ? '#6a6458' : '#857c6c', trim: '#c9874f' },
    { floor: (x, y) => (y % 7 === 6 || x % 9 === 8) ? '#e8c34a' : '#bcb8ab', wall: (u, z) => u % 2 ? '#7f95a8' : '#91a6b8', trim: '#5e7184' },
    { floor: (x, y) => (x % 2 === 0 || y % 2 === 0) ? '#c4cad0' : '#d6dbe0', wall: (u, z) => z === 3 ? '#2f8a83' : '#e9ecef', trim: '#2f8a83' },
    { floor: (x, y) => (x % 4 === 0 || y % 4 === 0) ? '#3b4352' : '#2f3542', wall: (u, z) => z === 8 ? [C.mint, true] : (u % 4 === 0 ? '#323a48' : '#3a4352'), trim: '#232a36' },
    { floor: (x, y) => (x % 3 === 0 && y % 3 === 0) ? '#2a3350' : '#1f2638', wall: (u, z) => z === 8 ? [C.lilac, true] : (u % 3 === 0 ? '#242c40' : '#2b344b'), trim: '#171d2b' }
  ];
  function rack(s, x, y, o) {
    const led = o.alert ? (t => (Math.sin(t * 7) > 0 ? C.coral : '#7a2f2a')) : o.tierColor || C.mint;
    s.box(x, y, 1, 2, 2, 7, (X, Y, Z, i, j, k) => {
      if (k === 6) return '#3a4352';
      if (j === 1 && k >= 1 && k <= 5) {
        if (k % 2 === 0) return '#1b2029';
        const seed = hash(X, Y, Z);
        return [typeof led === 'function' ? led : (t => (Math.sin(t * (2 + seed * 4) + seed * 9) > -0.3 ? led : '#2a5c55')), true];
      }
      return C.rack;
    });
  }
  DV.THEMES = THEMES; DV.rackVox = rack;
  DV.scenes.room = function (level = 0, o = {}) {
    const R = DV.ROOMS[level], T = THEMES[level], s = new Scene();
    const FW = R.grid[0] * 2, FD = R.grid[1] * 2, WH = 10, objs = [];
    for (let x = 0; x < FW; x++) for (let y = 0; y < FD; y++) s.set(x, y, 0, T.floor(x, y));
    for (let y = -1; y < FD; y++) for (let z = 0; z <= WH; z++) { const c = z === WH ? T.trim : T.wall(y + 1, z); if (Array.isArray(c)) s.set(-1, y, z, c[0], c[1]); else s.set(-1, y, z, c); }
    for (let x = 0; x < FW; x++) for (let z = 0; z <= WH; z++) { const c = z === WH ? T.trim : T.wall(x, z); if (Array.isArray(c)) s.set(x, -1, z, c[0], c[1]); else s.set(x, -1, z, c); }
    // door on back-right wall
    const dx = FW - 5;
    s.box(dx, -1, 1, 3, 1, 5, (X, Y, Z, i, j, k) => k === 4 ? T.trim : '#26303f');
    s.set(dx + 1, -1, 6, C.mint, true);
    objs.push({ id: 'door', kind: 'door', label: 'Exit to campus', x: dx + 1.5, y: 0.5, z: 7, stand: [dx + 1.5, 2] });
    // terminal on left wall
    const ty = FD - 6;
    s.box(0, ty, 1, 2, 3, 2, C.woodD); s.box(0, ty, 3, 2, 3, 1, C.wood);
    s.box(0, ty, 4, 1, 3, 2, (X, Y, Z, i, j, k) => (j === 1) ? [C.mint, true] : C.dark);
    objs.push({ id: 'terminal', kind: 'terminal', label: 'Shift terminal', x: 1, y: ty + 1.5, z: 7, stand: [3.5, ty + 1.5] });
    // power + cooling on back wall left
    s.box(1, 0, 1, 2, 2, 4, (X, Y, Z, i, j, k) => k === 2 ? [C.amber, true] : '#5e6672');
    objs.push({ id: 'power', kind: 'power', label: 'Power unit', x: 2, y: 1, z: 6, stand: [2, 3.5] });
    s.box(4, 0, 1, 3, 2, 3, (X, Y, Z, i, j, k) => k === 2 && (i + j) % 2 ? '#4a5563' : '#dfe6ec');
    objs.push({ id: 'cooling', kind: 'cooling', label: 'Cooling · ' + R.cool, x: 5.5, y: 1, z: 5, stand: [5.5, 3.5] });
    // core
    const cxo = Math.floor(FW / 2) - 2, cyo = FD - 8;
    s.box(cxo, cyo, 1, 4, 4, 1, '#7d8592');
    [[0, 0], [3, 0], [0, 3], [3, 3]].forEach(([i, j]) => s.box(cxo + i, cyo + j, 2, 1, 1, 2, '#3a4150'));
    s.box(cxo + 1, cyo + 1, 4, 2, 2, 2, [t => (Math.sin(t * 2.2) > 0 ? C.amber : C.amberL), true][0], true);
    s.set(cxo + 1, cyo + 1, 2, C.lilac, true); s.set(cxo + 2, cyo + 2, 2, C.lilac, true);
    objs.push({ id: 'core', kind: 'core', label: 'AI core', x: cxo + 2, y: cyo + 2, z: 8, stand: [cxo + 2, cyo + 5.5] });
    // racks
    let n = 0;
    for (let y = 4; y + 2 <= cyo - 2 && n < R.racks; y += 5) for (let x = 9; x + 2 <= FW - 2 && n < R.racks; x += 3) {
      rack(s, x, y, { alert: o.incident === n, tierColor: level >= 4 ? (n % 3 ? C.mint : C.lilacL) : C.mint });
      objs.push({ id: 'rack-' + n, kind: 'rack', label: 'Rack ' + String.fromCharCode(65 + n), x: x + 1, y: y + 1, z: 9.5, stand: [x + 1, y + 3.6], alert: o.incident === n });
      n++;
    }
    // theme dressing
    if (level === 0) { s.box(FW - 3, 2, 1, 2, 4, 2, C.wood); s.box(FW - 3, 2, 3, 2, 4, 1, C.woodD); s.box(0, 2, 1, 1, 2, 1, '#2b2b2b'); s.box(0, 2, 2, 1, 2, 1, '#3a3a3a'); }
    if (level === 1) { for (let x = 0; x < FW; x++) s.set(x, 0, 8, '#c9874f'); s.set(Math.floor(FW / 2), 0, 7, C.amberL, true); s.box(FW - 3, FD - 3, 1, 2, 2, 2, C.wood); s.box(FW - 3, FD - 5, 1, 2, 2, 1, C.woodD); }
    if (level === 2) { for (let y = 2; y < FD - 8; y += 3) { s.box(0, y, 1, 1, 2, 5, (X, Y, Z, i, j, k) => k % 2 ? C.woodD : (hash(X, Y, Z) > 0.4 ? C.wood : C.amber)); } }
    if (level === 5) { s.box(FW - 6, FD - 6, 1, 4, 4, 3, (X, Y, Z, i, j, k) => (k === 2 && i > 0 && i < 3 && j > 0 && j < 3) ? ['#59c8f0', true] : '#58627a'); }
    s.meta = { FW, FD, objs, level, name: R.name };
    return s;
  };

  /* BEGIN GENERATED SHOP MODELS */
  // Source: tools/pixel-readability/models/bench.js
  /* Reference 03 / 03A–03E shop sheets, authored as Canvas2D art prisms.
   * Each named part is independently drawable; +y is its display/front face. */
  (function () {
    const A = DV.shopModels || (DV.shopModels = { stations: {}, parts: {} });
    const P = {
      navy: '#2a3142', panel: '#30394c', inset: '#202a3d', cream: '#f5ebd6',
      amber: '#e8aa36', amberTop: '#ffc95e', tealBack: '#116969', teal: '#169e98',
      tealPins: '#1bb5aa', lilac: '#9a8cf2', lilacTop: '#b5a1f0', lilacDark: '#685da4',
      white: '#f5f2eb'
    };
    const register = (id, width, depth, height, reference, draw) => {
      A.parts[id] = { width, depth, height, reference, draw };
    };
    // Merge equal consecutive rows, keeping an actual stepped silhouette.
    const steppedDisc = (b, insets, grid, unit, y, depth, color, z = 0) => {
      for (let row = 0; row < insets.length;) {
        const inset = insets[row];
        if (inset == null) { row++; continue; }
        let end = row + 1;
        while (end < insets.length && insets[end] === inset) end++;
        b(inset * unit, y, z + row * unit, (grid - inset * 2) * unit, depth, (end - row) * unit, color);
        row = end;
      }
    };
    // Only the sign is a pixel motif: one continuous diagonal open-ended wrench.
    const relief = (b, rows, x, y, z, unit, depth, color) => rows.forEach((row, k) => {
      for (let i = 0; i < row.length;) {
        if (row[i] !== '1') { i++; continue; }
        const begin = i; while (row[i] === '1') i++;
        b(x + begin * unit, y, z + (rows.length - 1 - k) * unit, (i - begin) * unit, depth, unit, color);
      }
    });

    register('amber-pad', 1.45, 1.04, .23, '03a-amber-pad.png', b => {
      b(0, 0, 0, 1.45, 1.04, .19, P.amber);
      b(.12, .11, .19, 1.21, .82, .04, P.amberTop);
    });

    register('chip-module', 2.10, .43, 2.10, '03b-chip-module.png', b => {
      // Square carrier, three pins on every edge, inset cream square frame.
      b(.16, 0, .16, 1.78, .29, 1.78, P.tealBack);
      b(.20, .29, .20, 1.70, .08, 1.70, P.teal);
      for (let n = 0; n < 3; n++) {
        const p = .42 + .50 * n;
        b(p, .08, 0, .25, .27, .20, P.tealPins);
        b(p, .08, 1.90, .25, .27, .20, P.tealPins);
        b(0, .08, p, .20, .27, .25, P.tealPins);
        b(1.90, .08, p, .20, .27, .25, P.tealPins);
      }
      b(.44, .37, .44, 1.22, .06, .17, P.cream);
      b(.44, .37, 1.49, 1.22, .06, .17, P.cream);
      b(.44, .37, .61, .17, .06, .88, P.cream);
      b(1.49, .37, .61, .17, .06, .88, P.cream);
      b(.61, .37, .61, .88, .035, .88, P.teal);
    });

    register('clock-module', 2.04, .43, 2.04, '03c-clock-module.png', b => {
      const unit = 2.04 / 15;
      steppedDisc(b, [5, 3, 2, 1, 1, 0, 0, 0, 0, 0, 1, 1, 2, 3, 5], 15, unit, 0, .31, P.panel);
      steppedDisc(b, [null, 5, 3, 2, 2, 1, 1, 1, 1, 1, 2, 2, 3, 5, null], 15, unit, .31, .07, P.white);
      // Upright minute hand and rightward hour hand: the sheet's clear L.
      b(.94, .38, .85, .16, .05, .78, P.navy);
      b(1.10, .38, .85, .52, .05, .16, P.navy);
    });

    register('bot-dock', 1.35, .81, 2.05, '03d-bot-dock.png', b => {
      // Squat square head; the antenna is an addition, not a stretched face.
      b(0, 0, 0, 1.35, .72, 1.25, P.lilac);
      b(.34, .20, 1.25, .67, .36, .20, P.lilacTop);
      b(.56, .26, 1.45, .23, .24, .60, P.lilac);
      for (const x of [.15, .81]) {
        b(x, .72, .58, .39, .07, .40, P.cream);
        b(x + .105, .79, .675, .18, .02, .205, P.inset);
      }
      b(.17, .72, .18, .26, .07, .22, P.cream);
      b(.43, .72, .18, .49, .07, .22, P.lilacDark);
      b(.92, .72, .18, .26, .07, .22, P.cream);
    });

    register('wrench-sign', 2.10, .36, 1.80, '03e-wrench-sign.png', b => {
      b(.93, .05, 0, .24, .24, .37, P.navy);
      b(0, 0, .25, 2.10, .30, 1.55, P.cream);
      const wrench = [
        '..........1111..',
        '.........111....',
        '.........111....',
        '.........111..11',
        '........1111.111',
        '.......111111111',
        '......111111111.',
        '.....11111111...',
        '....111111......',
        '...111111.......',
        '..111111........',
        '.111111.........',
        '.110011.........',
        '.110011.........',
        '..1111..........',
        '...11...........'
      ];
      relief(b, wrench, .36, .30, .39, .08, .06, P.inset);
    });

    register('bench-base', 8, 3, 2.40, '03-upgrades.png', b => {
      // Two deep navy end piers and an open front; not a solid counter block.
      b(.10, .12, 0, .53, 2.75, 1.95, P.navy);
      b(7.37, .12, 0, .53, 2.75, 1.95, P.navy);
      b(.63, .16, .34, 6.74, .36, 1.44, P.panel);
      b(0, 0, 1.95, 8, 3, .45, P.cream);
    });

    register('display-panel', 7.60, .35, 2.60, '03-upgrades.png', b => {
      b(0, 0, 0, 7.60, .35, 2.60, P.navy);
      b(0, .005, 2.43, 7.60, .345, .17, P.panel);
    });

    A.stations.upgrades = {
      width: 8, depth: 3, height: 6.80, reference: '03-upgrades.png',
      draw(b) {
        const put = (id, x, y, z) => A.parts[id].draw((px, py, pz, w, d, h, c, e = false) => b(x + px, y + py, z + pz, w, d, h, c, e));
        put('bench-base', 0, 0, 0);
        put('display-panel', .20, .10, 2.40);
        put('amber-pad', .48, 1.82, 2.40);
        put('chip-module', .85, .47, 2.61);
        put('clock-module', 3.30, .48, 2.61);
        put('bot-dock', 5.87, .48, 2.61);
        put('wrench-sign', 4.03, .08, 5.00);
      }
    };
  })();

  // Source: tools/pixel-readability/models/stations.js
  /* Shop object models. Local axes: width +x, depth +y, front +y, floor z0.
     These callbacks emit the native Canvas2D art prisms; no external 3D assets. */
  (function () {
    const A = DV.shopModels || (DV.shopModels = { stations: {}, parts: {} });
    const P = {
      cream: '#f5ebd6', creamShade: '#d9ceb8', navy: '#263447', charcoal: '#364151',
      teal: '#247a76', tealDark: '#194f50', lilac: '#b7a2f2', lilacShade: '#947bd6',
      mirror: '#cbd4df', silver: '#8e9ba8', amber: '#ffc754', green: '#458c56',
      greenLight: '#579c64', greenDark: '#2e6945'
    };
    const refs = 'assets/concepts/pixel-readability/object-maps/';
    function part(id, name, width, depth, height, draw, reference) {
      A.parts[id] = { name, width, depth, height, draw, reference: refs + reference };
    }
    function at(id, x, y, z, b) {
      A.parts[id].draw((X, Y, Z, w, d, h, c, e = false, profile) => b(x + X, y + Y, z + Z, w, d, h, c, e, profile));
    }
    function pixels(b, rows, x, y, z, cell, color = P.navy) {
      rows.forEach((row, j) => [...row].forEach((v, i) => {
        if (v !== '.') b(x + i * cell, y, z + (rows.length - j - 1) * cell, cell, .035, cell, color);
      }));
    }
    function sign(id, name, rows, width, height, reference) {
      part(id, name, width, .23, height, b => {
        b(0, 0, 0, width, .18, height, P.cream);
        const cell = Math.min((width - .32) / Math.max(...rows.map(r => r.length)), (height - .3) / rows.length);
        pixels(b, rows, (width - Math.max(...rows.map(r => r.length)) * cell) / 2, .19, (height - rows.length * cell) / 2, cell);
      }, reference);
    }

    // 01 — the four presents are square in front view and remain separate parts.
    part('packs-frame', 'Cream shelf frame and recessed back', 8, 2, 6.6, b => {
      b(0, 0, 0, 8, 2, .43, P.navy);
      b(.32, .05, .43, 7.36, .18, 5.8, P.tealDark);
      b(0, 0, .43, .35, 2, 6.17, P.cream);
      b(7.65, 0, .43, .35, 2, 6.17, P.cream);
      b(0, 0, 6.22, 8, 2, .38, P.cream);
    }, '01-packs.png');
    part('packs-shelf', 'Thin teal shelf', 7.3, 1.76, .18, b => {
      b(0, 0, 0, 7.3, 1.76, .18, P.teal);
      b(0, 1.7, 0, 7.3, .06, .1, P.tealDark);
    }, '01-packs.png');
    for (const [id, name, color, lid] of [
      ['gift-red', 'Red gift box', '#ca4a48', '#e15e58'],
      ['gift-lavender', 'Lavender gift box', '#9b7cdd', '#b79af0'],
      ['gift-mint', 'Mint gift box', '#42babb', '#63d2cf'],
      ['gift-amber', 'Amber gift box', '#e8a629', '#ffc34b']
    ]) part(id, name, 2.4, 1.08, 2.44, b => {
      b(0, .02, 0, 2.4, 1, 2.4, color);
      b(0, 0, 2.08, 2.4, 1.04, .32, lid);
      // Both crossed ribbons cover the front; the vertical ribbon continues over the lid.
      b(1.04, 1.045, 0, .32, .035, 2.4, P.cream);
      b(0, 1.045, 1.02, 2.4, .035, .31, P.cream);
      b(1.04, 0, 2.4, .32, 1.04, .04, P.cream);
    }, '01-packs.png');
    sign('gift-sign', 'Gift shelf sign', ['.xx.xx.', '.xx.xx.', '..xxx..', 'xxxxxxx', 'xxx.xxx', 'xxx.xxx', 'xxx.xxx'], 1.9, 1.4, '01-packs.png');
    A.stations.packs = { name: 'Starter packs shelf', width: 8, depth: 2, height: 8, reference: refs + '01-packs.png', draw(b) {
      at('packs-frame', 0, 0, 0, b);
      at('packs-shelf', .35, .22, .43, b); at('packs-shelf', .35, .22, 3.25, b);
      at('gift-mint', .83, .48, .61, b); at('gift-amber', 4.77, .48, .61, b);
      at('gift-red', .83, .48, 3.43, b); at('gift-lavender', 4.77, .48, 3.43, b);
      at('gift-sign', 3.05, .63, 6.6, b);
    } };

    // 02 — a recognisable checkout and two broad boards on inclined supports.
    part('counter-base', 'Cream counter with teal fascia', 10, 3, 2.85, b => {
      b(.08, .08, 0, 9.84, 2.84, .45, P.navy);
      b(.18, .15, .45, 9.64, 2.7, 2, P.cream);
      b(.72, 2.85, .54, 8.56, .08, 1.83, P.teal);
      b(0, 0, 2.45, 10, 3, .4, P.cream);
    }, '02-gpu-counter.png');
    part('checkout-terminal', 'Checkout terminal', 1.6, 1.32, 1.5, b => {
      b(.07, .05, 0, 1.46, 1.23, .16, P.navy);
      b(.13, .13, .16, 1.34, .58, 1.34, P.navy);
      b(.23, .72, .37, 1.14, .035, .97, '#344359');
      b(.12, .72, .16, 1.36, .12, .19, P.silver);
      b(.2, .87, .16, 1.2, .39, .08, '#b1bac1');
    }, '02-gpu-counter.png');
    part('gpu-display-support', 'Inclined charcoal GPU support', 2.5, 1.8, 1.75, b => {
      b(0, 0, 0, 2.5, 1.8, .14, P.charcoal);
      // Two continuous side rails meet the board underside at both ends.
      // Station places the board .15 above this support's origin.
      for (const x of [.07, 2.25]) b(x, 0, .14, .18, 1.6, 1.61, P.navy, false, { rise: 1.6 });
      b(.08, 1.66, .14, 2.34, .14, .15, P.charcoal);
    }, '02-gpu-counter.png');
    part('gpu-board-tilted', 'Broad GPU at 45 degrees', 2.5, 1.82, 1.8, b => {
      // Whole flat inclined surfaces: no stair strips or corrugated chip centre.
      b(0, 0, 0, 2.5, 1.6, 1.75, P.green, false, { rise: 1.6 });
      b(.78, .4, .55, .94, .8, .92, P.cream, false, { rise: .8 });
      b(.96, .5, .77, .58, .6, .71, '#858b70', false, { rise: .6 });
      for (const x of [.22, 2.02]) for (const y of [.2, 1.1]) {
        b(x, y, 1.6 - (y + .15) + .15, .26, .15, .24, P.greenDark, false, { rise: .15 });
      }
      for (let i = 0; i < 6; i++) b(.16 + i * .37, 1.65, .025, .2, .17, .13, P.charcoal);
      b(2.47, .6, .59, .03, .48, .6, P.amber, false, { rise: .48 });
    }, '02-gpu-counter.png');
    part('counter-sign-post', 'GPU sign post', .15, .15, 1.6, b => b(0, 0, 0, .15, .15, 1.6, P.navy), '02-gpu-counter.png');
    sign('counter-sign', 'GPU chip sign', ['.x.x.x.', 'xxxxxxx', '.xxxxx.', 'xxxxxxx', '.xxxxx.', 'xxxxxxx', '.x.x.x.'], 1.9, 1.65, '02-gpu-counter.png');
    A.stations.counter = { name: 'Mira GPU counter', width: 10, depth: 3, height: 6, reference: refs + '02-gpu-counter.png', draw(b) {
      at('counter-base', 0, 0, 0, b); at('checkout-terminal', .7, .85, 2.85, b);
      for (const x of [3.95, 6.85]) {
        at('gpu-display-support', x, .72, 2.85, b);
        at('gpu-board-tilted', x, .72, 3.0, b);
      }
      at('counter-sign-post', 6.25, .28, 2.85, b); at('counter-sign', 5.38, .26, 4.35, b);
    } };

    // 04-v2 — the shirt is OUTSIDE the right side, front parallel to the mirror.
    part('wardrobe-body', 'Cream fitting booth body', 3.85, 2, 6.6, b => {
      b(0, 0, 0, 3.85, 2, .43, P.navy);
      b(.28, 0, .43, 3.29, .22, 5.77, P.creamShade);
      b(0, 0, .43, .32, 2, 6.17, P.cream);
      b(3.52, 0, .43, .33, 2, 6.17, P.cream);
      b(0, 0, 6.22, 3.85, 2, .38, P.cream);
      b(1.67, .25, .43, .25, 1.75, 5.79, P.cream);
      b(1.92, .25, .43, 1.6, 1.5, 5.79, P.cream);
    }, '04-wardrobe-v2.png');
    part('wardrobe-curtain', 'Pleated lavender curtain', 1.35, .32, 5.66, b => {
      for (let i = 0; i < 5; i++) b(i * .27, i % 2 ? .1 : 0, .05 + (i % 2 ? 0 : .06), .27, .22, 5.55, i % 2 ? P.lilacShade : P.lilac);
    }, '04-wardrobe-v2.png');
    part('wardrobe-mirror', 'Light grey framed mirror', 1.31, .16, 5.2, b => {
      b(0, 0, 0, 1.31, .12, 5.2, P.silver);
      b(.11, .12, .13, 1.09, .04, 4.94, P.mirror);
    }, '04-wardrobe-v2.png');
    part('wardrobe-rail', 'Exterior dark clothing rail', 1.64, .32, .42, b => {
      b(0, 0, 0, .24, .32, .42, P.navy);
      b(.2, .1, .16, 1.44, .18, .2, P.navy);
      b(1.43, .04, 0, .18, .28, .36, P.navy);
    }, '04-wardrobe-v2.png');
    part('wardrobe-hanger', 'Amber hanger under the rail', .48, .24, .52, b => {
      b(.18, .05, .24, .12, .13, .28, P.navy);
      b(0, 0, 0, .48, .24, .27, P.amber);
    }, '04-wardrobe-v2.png');
    part('wardrobe-shirt', 'Exterior teal shirt', 1.25, .25, 2.48, b => {
      b(.27, 0, 0, .71, .25, 2.3, P.teal);
      b(0, 0, 1.43, .33, .25, .87, P.teal);
      b(.92, 0, 1.43, .33, .25, .87, '#2e8b86');
      b(.42, .02, 2.3, .41, .21, .18, P.amber);
    }, '04-wardrobe-v2.png');
    sign('wardrobe-sign', 'Hanger sign', ['..xx...', '...x...', '..x....', '.x.x...', 'x...x..', 'xxxxxxx'], 1.55, 1.4, '04-wardrobe-v2.png');
    A.stations.skins = { name: 'Wardrobe and exterior shirt', width: 5.5, depth: 2.1, height: 8, reference: refs + '04-wardrobe-v2.png', draw(b) {
      at('wardrobe-body', 0, 0, 0, b); at('wardrobe-curtain', .32, 1.68, .43, b);
      at('wardrobe-mirror', 2.03, 1.86, .68, b);
      at('wardrobe-rail', 3.67, 1.6, 5.4, b);
      at('wardrobe-hanger', 4.54, 1.73, 5.02, b);
      at('wardrobe-shirt', 4.15, 1.8, 2.55, b);
      at('wardrobe-sign', 1.15, .66, 6.6, b);
    } };

    // 05 — a broad square board within a thin, open, cubic lilac frame.
    part('case-plinth', 'Navy pedestal with amber belt', 4, 4, 1.8, b => {
      b(0, 0, 0, 4, 4, 1.36, P.navy);
      b(0, 0, 1.36, 4, 4, .44, P.amber);
    }, '05-featured-case.png');
    part('case-deck', 'Dark display deck', 3.6, 3.6, .19, b => b(0, 0, 0, 3.6, 3.6, .19, P.charcoal), '05-featured-case.png');
    part('case-frame', 'Open lavender display frame', 3.8, 3.8, 3.4, b => {
      const t = .15;
      for (const x of [0, 3.8 - t]) for (const y of [0, 3.8 - t]) b(x, y, 0, t, t, 3.4, P.lilac);
      for (const z of [0, 3.4 - t]) {
        for (const y of [0, 3.8 - t]) b(0, y, z, 3.8, t, t, P.lilac);
        for (const x of [0, 3.8 - t]) b(x, 0, z, t, 3.8, t, P.lilac);
      }
    }, '05-featured-case.png');
    part('case-gpu', 'Square featured GPU', 2.5, .4, 2.45, b => {
      b(0, 0, .05, 2.34, .26, 2.34, P.green);
      b(.17, .27, .22, 2, .055, 2, P.greenLight);
      b(.69, .33, .73, .97, .04, .96, P.cream);
      b(.89, .37, .93, .57, .03, .56, '#668b59');
      for (const x of [.24, 1.83]) for (const z of [.28, 1.87]) b(x, .33, z, .25, .04, .25, P.greenDark);
      for (let i = 0; i < 5; i++) b(2.34, .04, .27 + i * .41, .16, .22, .17, i % 2 ? P.amber : P.silver);
    }, '05-featured-case.png');
    part('case-gpu-support', 'Two display feet', 1.6, .6, .35, b => {
      b(0, 0, 0, .25, .6, .35, P.navy); b(1.35, 0, 0, .25, .6, .35, P.navy);
    }, '05-featured-case.png');
    part('case-sign-post', 'Featured sign stem', .1, .1, .42, b => b(0, 0, 0, .1, .1, .42, P.cream), '05-featured-case.png');
    sign('case-star-sign', 'Featured star sign', ['...x...', '..xxx..', 'xxxxxxx', '.xxxxx.', '..xxx..', '.xx.xx.', '.x...x.'], 1.65, 1.4, '05-featured-case.png');
    A.stations.premium = { name: 'Featured GPU display case', width: 4, depth: 4, height: 7, reference: refs + '05-featured-case.png', draw(b) {
      at('case-plinth', 0, 0, 0, b); at('case-deck', .2, .2, 1.8, b);
      at('case-frame', .1, .1, 1.8, b);
      at('case-gpu-support', 1.12, 1.85, 1.99, b); at('case-gpu', .75, 1.95, 2.32, b);
      at('case-sign-post', 1.95, .72, 5.2, b); at('case-star-sign', 1.18, .66, 5.6, b);
    } };
  })();

  // Source: tools/pixel-readability/models/room-warm.js
  /* Q66 A, geometry revision: joined equal-height walls, real exit opening,
   * matching pilasters and warm fixtures. Native Canvas2D art; floor top Z=1. */
  (function () {
    const A = DV.shopModels;
    A.room = {
      id: 'warm-retro-A', reference: 'assets/concepts/shop-room-2026-10-16/A-warm-retro-shop.png',
      draw(s, {FW, FD, WH}) {
        const b = (...args) => s.cuboid(...args);
        const P = {cream: '#f5ebd6', ivory: '#fff1d9', panel: '#f8eedb',
          teal: '#247a76', tealDark: '#205f5d', graphite: '#293344',
          woodEdge: '#b78956', amber: '#ffc761', light: '#fff8cf'};
        const architecture = [], floor = [], lamps = [], pillars = [], walls = [];
        const mark = (target, role, draw) => {
          const first = s.prismId; draw();
          const keys = [];
          for (let n = first; n < s.prismId; n++) {
            const key = 'cuboid:' + n, v = s.v.get(key);
            v.roomPart = role;
            if (role.startsWith('wall-') || role.startsWith('pilaster-')) v.faceShade = {x: .82, y: .94};
            keys.push(key);
          }
          target.push({role, keys});
        };
        mark(floor, 'floor-foundation', () => b(0, 0, 0, FW, FD, .76, P.woodEdge));
        const oak = ['#c99b63', '#d0a16a', '#c4965e', '#d4a66f'];
        for (let x = 0, row = 0; x < FW; x += 2, row++) {
          for (let start = -(row % 2) * 3, index = 0; start < FD; start += 6, index++) {
            const y = Math.max(0, start), end = Math.min(FD, start + 6);
            if (end <= y) continue;
            mark(floor, 'oak-board', () => b(x + .014, y + .014, .76, Math.min(2, FW - x) - .028, end - y - .028, .24, oak[(row + index * 3) % oak.length]));
          }
        }
        mark(floor, 'cream-floor-inlay', () => {
          b(1, 1, 1.001, FW - 2, .24, .025, P.cream);
          b(1, FD - 1.24, 1.001, FW - 2, .24, .025, P.cream);
          b(1, 1.24, 1.001, .24, FD - 2.48, .025, P.cream);
          b(FW - 1.24, 1.24, 1.001, .24, FD - 2.48, .025, P.cream);
        });
        mark(floor, 'coral-ivory-mat', () => {
          for (let x = 10; x <= 17; x++) for (let y = 12; y <= 17; y++)
            b(x, y, 1.029, 1, 1, .028, (x + y) % 4 < 2 ? '#ec6a5a' : P.ivory);
        });

        // Both wall runs share exactly the same floor, panel and cornice heights.
        // Stop each run at a pilaster: intersecting full-length walls used to hide
        // the door and slice through the centre column in the painter renderer.
        const wallTop = WH + .5, start = 1, wallEndX = FW - .4, wallEndY = FD - .4;
        const opening = {from: 15.6, to: 18.8, bottom: 1, top: 7.2};
        const run = (axis, from, to, low = 1) => {
          if (to <= from) return;
          const slab = (z, h, color, depth = .3) => {
            const base = Math.max(z, low), end = Math.min(z + h, wallTop);
            if (end <= base) return;
            if (axis === 'x') b(from, -depth, base, to - from, depth, end - base, color);
            else b(-depth, from, base, depth, to - from, end - base, color);
          };
          mark(architecture, 'wall-' + axis, () => {
            slab(1, .65, P.graphite); slab(1.65, 1.9, P.tealDark);
            slab(3.55, .2, P.teal); slab(3.75, WH - 3.75, P.panel);
            slab(WH, .5, P.tealDark, .4);
            for (let u = 7; u < to; u += 7) {
              if (u <= from) continue;
              const z = Math.max(3.75, low);
              if (WH <= z) continue;
              if (axis === 'x') b(u, .002, z, .075, .016, WH - z, P.tealDark);
              else b(.002, u, z, .016, .075, WH - z, P.tealDark);
            }
          });
          walls.push({axis, from, to, low, top: wallTop});
        };
        run('x', start, wallEndX);
        run('y', start, opening.from);
        run('y', opening.from, opening.to, opening.top + .34);
        run('y', opening.to, wallEndY);

        // Identical columns with their caps at the wall top, sitting on the same
        // floor baseline. Shafts abut the wall ends and never consume floor cells.
        for (const [name, x, y] of [['corner', -.2, -.2], ['left', -.2, wallEndY], ['right', wallEndX, -.2]]) {
          mark(architecture, 'pilaster-' + name, () => {
            b(x, y, 0, 1.2, 1.2, 2.95, P.graphite);
            b(x, y, 2.95, 1.2, 1.2, WH - 2.95, P.cream);
            b(x - .1, y - .1, 2.95, 1.4, 1.4, .28, P.cream);
            b(x - .12, y - .12, WH, 1.44, 1.44, .5, P.ivory);
          });
          pillars.push({name, origin: [x, y, 0], width: 1.2, top: wallTop});
        }
        s.block(0, 0, 1, 1, 1);
        s.block(0, FD - 1, 1, 1, 1); s.block(FW - 1, 0, 1, 1, 1);

        // A real hole in the left wall with a recessed door, pale jambs and a
        // small brass handle. All are visible +X faces, never behind a wall slab.
        mark(architecture, 'exit-door', () => {
          b(-.68, opening.from, 1, .5, opening.to - opening.from, opening.top - 1, '#172836');
          b(-.17, opening.from + .22, 1.14, .09, opening.to - opening.from - .44, opening.top - 1.38, '#294651');
          b(-.065, opening.from + .49, 4.6, .04, 1.9, .9, '#376675');
          b(-.02, opening.from + 2.42, 3.28, .17, .25, .26, '#ffc761');
          b(-.82, opening.from - .22, 1, 1.06, .22, opening.top - 1, P.cream);
          b(-.82, opening.to, 1, 1.06, .22, opening.top - 1, P.cream);
          b(-.82, opening.from - .22, opening.top, 1.06, opening.to - opening.from + .44, .34, P.ivory);
          b(-.12, opening.from - .06, 1.002, .82, opening.to - opening.from + .12, .07, '#d9c49b');
        });
        const door = {opening, stand: [1.5, 17.25], anchor: [.24, 17.2, 8.1], box: [-.82, opening.from - .22, 1, 1.06, opening.to - opening.from + .44, opening.top - .66]};

        for (const x of [5.1, 18.2]) mark(lamps, 'amber-wall-lamp', () => {
          // This thin native plane receives a soft amber Canvas2D light wash.
          // It is sorted behind the housing and furniture, with no solid plaque.
          const key = 'cuboid:' + s.prismId;
          b(x - .8, .025, 6.15, 4.3, .012, 3.95, '#ffd07b', true);
          s.v.get(key).wallGlow = {strength: .78};
          b(x, .1, 8.9, 2.7, .44, 1.16, P.cream);
          b(x + .17, .55, 9.08, 2.36, .055, .78, '#efa72f', true);
          b(x + .31, .611, 9.21, 2.08, .025, .51, P.light, true);
          b(x - .06, .07, 10.04, 2.82, .54, .14, P.ivory);
        });
        return {id: this.id, reference: this.reference, architecture, floor, lamps, pillars, walls, door,
          dimensions: {width: FW, depth: FD, floorZ: 1, wallTop}, floorZ: 1,
          palette: P, noise: .012, collision: 'Furniture grid blockers and one inner corner cell'};
      }
    };
  })();

  // Source: tools/pixel-readability/models/lab.js
  /* Lab rooms and machines in the Q66-A shop technique: flat cuboid parts, joined
   * walls with pilasters and soft wall light. Every room size keeps its own palette.
   * View coordinates: floor top Z=1, far walls at x<0 and y<0. Machines: local
   * width +x, depth +y, front +y, floor z0; put() turns them to face any side. */
  (function () {
    const A = DV.labArt = {};
    const C = DV.C;
    const col = c => Array.isArray(c) ? c[0] : c, lit = c => Array.isArray(c) && !!c[1];

    // Garage → Hyperscale. Each keeps the identity of the former voxel theme.
    A.themes = [
      { id: 'garage', plinth: '#3a2f2c', skirt: '#7a3b2e', stripe: '#c46a4f', panel: '#ecd9bd', seam: '#c9a586', cornice: '#7a4a38', cap: '#f4e6cf',
        base: '#7d776d', tiles: ['#a6a097', '#9d978d', '#aaa49b'], line: '#e2bd63', glow: '#ffd07b', lamp: '#ffc761', strength: .72, every: 4 },
      { id: 'basement', plinth: '#2b2f36', skirt: '#4f5a3e', stripe: '#c9874f', panel: '#a39a86', seam: '#8b8270', cornice: '#a86f3e', cap: '#d8cdb6',
        base: '#454b56', tiles: ['#5f6774', '#69717e'], checker: true, line: '#c9874f', glow: '#ffcf86', lamp: '#ffc761', strength: .74, every: 5, pipe: '#b87a45' },
      { id: 'warehouse', plinth: '#2d3846', skirt: '#4f6275', stripe: '#e8c34a', panel: '#a5b7c7', seam: '#8499ac', cornice: '#4f6275', cap: '#dfe6ec',
        base: '#8e8a7f', tiles: ['#c2beb1', '#bab6a9'], line: '#e8c34a', glow: '#fff3cf', lamp: '#fff1c4', strength: .62, every: 1.5 },
      { id: 'micro', plinth: '#293344', skirt: '#205f5d', stripe: '#2f8a83', panel: '#eef1f3', seam: '#d3dae0', cornice: '#247a76', cap: '#ffffff',
        base: '#aab2ba', tiles: ['#dde2e6', '#d4dadf'], line: '#2f8a83', glow: '#c8f1ff', lamp: '#d9f6ff', strength: .58, every: 4 },
      { id: 'datacentre', plinth: '#151a22', skirt: '#232a36', stripe: [C.mint, true], panel: '#3d4757', seam: '#333c4a', cornice: '#1d232e', cap: '#4b5668',
        base: '#20252f', tiles: ['#343b48', '#2e3442'], line: [C.mint, true], glow: '#8ff0d6', lamp: C.mint, strength: .42, every: 4 },
      { id: 'hyperscale', plinth: '#0f1320', skirt: '#171d2b', stripe: [C.lilac, true], panel: '#2b344b', seam: '#252d42', cornice: '#141a28', cap: '#39435e',
        base: '#151a28', tiles: ['#232b40', '#1e2538'], line: [C.lilacL, true], glow: '#c3b9ff', lamp: C.lilacL, strength: .48, every: 3 }
    ];

    // Emit through b and keep every created prism of one layer together.
    function layer(s, list, draw) {
      const first = s.prismId; draw();
      for (let n = first; n < s.prismId; n++) list.push(s.v.get('cuboid:' + n));
    }
    // Axis-aware wall prism: `along` runs with the wall, `across` goes into the room.
    function wall(b, axis, along, across, z, len, thick, h, c, e) {
      if (axis === 'x') b(along, across, z, len, thick, h, c, e); else b(across, along, z, thick, len, h, c, e);
    }

    /* Room shell in view space. door: {axis, from, to} cut into a far wall, or
     * {floor: [x0, y0, x1, y1]} — a threshold when the doorway faces the viewer.
     * A one-unit floor border runs along both far walls: the three equal columns
     * stand on it or past the open ends, never on a cell a machine can take. */
    const M = 1, K = .86;
    A.margin = M;
    const hex = c => '#' + c.map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
    const mix = (p, q, k) => { const a = [1, 3, 5].map(i => parseInt(p.slice(i, i + 2), 16)), b = [1, 3, 5].map(i => parseInt(q.slice(i, i + 2), 16)); return hex(a.map((n, i) => n + (b[i] - n) * k)); };
    A.room = function (s, { w, d, WH, theme: T, door }) {
      const b = (...a) => s.cuboid(...a), walls = [], floor = [], decor = [], pillars = [], doorParts = [], top = WH + .5;
      // A doorway in the last cell slides .3 along the wall, clear of the end
      // column's ring; it still opens onto the reserved cell.
      if (door && door.axis && door.to > (door.axis === 'x' ? w : d) - .01) door = { ...door, from: door.from - .3, to: door.to - .3 };
      layer(s, floor, () => {
        b(-M, -M, 0, w + M, d + M, .76, T.base);
        for (let x = 0; x < w; x += 2) for (let y = 0; y < d; y += 2) {
          const i = x / 2, j = y / 2, c = T.checker ? T.tiles[(i + j) % 2] : T.tiles[(DV.hash(i, j, 7) * T.tiles.length) | 0];
          b(x + .035, y + .035, .76, Math.min(2, w - x) - .07, Math.min(2, d - y) - .07, .24, c);
        }
        // the border: one solid band in a tone between the tiles and their grout
        const edge = mix(T.tiles[0], T.base, .45);
        b(-M + .035, -M + .035, .76, M - .07, d + M - .07, .24, edge);
        b(.035, -M + .035, .76, w - .07, M - .07, .24, edge);
        // one accent line a cell inside the walls, as the shop's cream inlay
        const ln = col(T.line), le = lit(T.line);
        if (w > 4 && d > 4) {
          b(1, 1, 1.001, w - 2, .16, .02, ln, le); b(1, d - 1.16, 1.001, w - 2, .16, .02, ln, le);
          b(1, 1.16, 1.001, .16, d - 2.32, .02, ln, le); b(w - 1.16, 1.16, 1.001, .16, d - 2.32, .02, ln, le);
        }
      });

      // `across` is measured from the inner wall face (the back of the border) into the room.
      const W = (axis, along, across, z, len, thick, h, c, e) => wall(b, axis, along, across - M, z, len, thick, h, c, e);
      const run = (axis, from, to, low = 1) => {
        if (to <= from) return;
        const slab = (z, h, c, thick = .3) => {
          const base = Math.max(z, low), end = Math.min(z + h, top);
          if (end > base) W(axis, from, -thick, base, to - from, thick, end - base, col(c), lit(c));
        };
        layer(s, walls, () => {
          slab(1, .65, T.plinth); slab(1.65, 1.5, T.skirt); slab(3.15, .2, T.stripe); slab(3.35, WH - 3.35, T.panel);
          slab(WH, .5, T.cornice, .4);
        });
        layer(s, decor, () => {
          // vertical panel seams between the columns; corrugated walls get a tight rhythm
          const last = (axis === 'x' ? w : d) - .3;
          for (let u = Math.ceil(from / T.every) * T.every; u < Math.min(to - .2, last); u += T.every) {
            // no seam over a doorway: the lintel already marks it
            const z = Math.max(3.35, low); if (low > 1 || WH <= z || u <= from + .2 || u < .3) continue;
            W(axis, u, .002, z, .075, .016, WH - z, T.seam);
          }
        });
      };
      const opTop = 7.2;
      const runs = (axis, end) => {
        // the x wall also closes the corner behind the corner column
        const start = axis === 'x' ? -M - .3 : -M;
        if (door && door.axis === axis) {
          run(axis, start, door.from); run(axis, door.from, door.to, opTop + .34); run(axis, door.to, end);
        } else run(axis, start, end);
      };
      runs('x', w + K); runs('y', d + K);

      // Three equal columns, caps at the cornice top: the inner corner stands on
      // the border; at the open ends a column wraps the wall end past the floor
      // and stands out only .3, so a doorway in the last cell stays in view.
      layer(s, pillars, () => {
        const end = -M - K + .3;
        for (const [x, y, z0] of [[-M, -M, 1], [end, d, 0], [w, end, 0]]) {
          b(x, y, z0, K, K, 2.95 - z0, T.plinth);
          b(x, y, 2.95, K, K, WH - 2.95, T.cap);
          b(x - .08, y - .08, 2.95, K + .16, K + .16, .26, T.cap);
          b(x - .1, y - .1, WH, K + .2, K + .2, .5, T.cap);
        }
      });

      let exit = null;
      // The doorway is the reserved cell itself: jambs stand inside it, so the
      // frame never reaches a column or the neighbouring cell.
      if (door && door.axis) layer(s, doorParts, () => {
        const { axis, from, to } = door, f = from + .22, t = to - .22, span = t - f, B = (al, ac, z, len, th, h, c, e) => W(axis, al, ac, z, len, th, h, c, e);
        B(f, -.68, 1, span, .5, opTop - 1, '#172836');
        B(f + .12, -.17, 1.14, span - .24, .09, opTop - 1.38, '#294651');
        B(f + span * .2, -.065, 4.4, span * .6, .04, .9, '#376675');
        B(f + span * .72, -.02, 3.28, .22, .17, .26, '#ffc761');
        B(from, -.82, 1, .22, 1.06, opTop - 1, T.cap);
        B(t, -.82, 1, .22, 1.06, opTop - 1, T.cap);
        B(from, -.82, opTop, to - from, 1.06, .34, T.cap);
        B((from + to) / 2 - .45, .005, opTop + .42, .9, .05, .32, C.mint, true);
        B(f - .06, -.12, 1.002, span + .12, .82, .07, '#d9c49b');
        exit = { axis, from, to };
      });
      else if (door && door.floor) layer(s, doorParts, () => {
        const [x0, y0, x1, y1] = door.floor;
        b(x0 + .1, y0 + .1, 1.003, x1 - x0 - .2, y1 - y0 - .2, .05, '#d9c49b');
        b(x0 + .3, y0 + .3, 1.053, x1 - x0 - .6, y1 - y0 - .6, .03, C.mint, true);
      });
      for (const p of doorParts) { p.pick = 'door'; decor.push(p); }

      // Warm (or cool) wall fixtures with a soft light wash on the panel plane.
      layer(s, decor, () => {
        for (const axis of ['x', 'y']) {
          const len = axis === 'x' ? w : d;
          for (let u = 3.5; u + 3 < len - .4; u += 9) {
            if (exit && exit.axis === axis && u + 3.2 > exit.from - .6 && u - .9 < exit.to + .6) continue;
            const glow = s.prismId;
            W(axis, u - .8, .025, WH - 4.85, 4.3, .012, 3.95, T.glow, true);
            s.v.get('cuboid:' + glow).wallGlow = { strength: T.strength, axis };
            W(axis, u, .1, WH - 2.1, 2.7, .44, 1.0, T.cap);
            W(axis, u + .17, .55, WH - 1.95, 2.36, .055, .7, T.lamp, true);
            W(axis, u - .06, .07, WH - 1.1, 2.82, .54, .14, T.cap);
          }
        }
        if (T.pipe) W('x', .4, .15, WH - .6, w - .9, .22, .22, T.pipe);
      });
      return { walls, floor, decor, pillars, exit, noise: .012 };
    };

    // Place a machine drawn in a local S×S footprint (front +y) facing dir:
    // 0 → +y, 1 → +x, 2 → −y, 3 → −x. Returns the created prisms.
    A.put = function (s, S, ox, oy, oz, dir, draw) {
      const parts = [];
      layer(s, parts, () => draw((x, y, z, w, d, h, c, e) => {
        let X = x, Y = y, Wd = w, Dp = d;
        if (dir === 1) { X = y; Y = S - x - w; Wd = d; Dp = w; }
        else if (dir === 2) { X = S - x - w; Y = S - y - d; }
        else if (dir === 3) { X = S - y - d; Y = x; Wd = d; Dp = w; }
        s.cuboid(ox + X, oy + Y, oz + z, Wd, Dp, h, c, e);
      }));
      return parts;
    };

    // Rack stages follow the sled count: 3 (L1–5), 5, 6, 7, 8 (L25).
    const STAGE = [
      { body: '#3a4352', frame: '#2c3442', cap: '#4a5568' },
      { body: '#3a4352', frame: '#2c3442', cap: '#247a76', trim: '#2f8a83' },
      { body: '#465267', frame: '#323c4d', cap: '#f5ebd6', trim: '#2f8a83', crown: '#56637a' },
      { body: '#2f3d52', frame: '#253042', cap: '#f5ebd6', trim: '#3fb7a6', crown: '#f5ebd6', glow: C.mint, beacon: C.amber },
      { body: '#2a3448', frame: '#1f2838', cap: '#ffc761', trim: '#e8a629', crown: '#fff1d9', glow: '#ffd36b', beacon: '#ffd36b', gold: '#ffc761' }
    ];
    A.rackStage = sleds => Math.max(0, [3, 5, 6, 7, 8].indexOf(sleds));
    A.height = { rack: 7.4, power: 4.4, cool: 3.7, holo: 4.9, term: 3.9 };
    // M7.2 raid damage: a machine at half strength or less is scorched and cracked; a broken one is a pile of scrap
    A.scar = function (b, o) {
      const S = o.S || 2, k = S / 2, h = o.h;
      b(.3 * k, .3 * k, h - .02, .8 * k, .55 * k, .07, '#1f232b'); b(1.05 * k, 1.0 * k, h - .02, .55 * k, .6 * k, .06, '#2a2f3a');
      b(.25 * k, 1.92 * k, h * .45, .9 * k, .03, .1, '#1f232b'); b(.9 * k, 1.92 * k, h * .3, .08 * k, .03, h * .3, '#1f232b');
      b(1.92 * k, .4 * k, h * .55, .03, .7 * k, .09, '#1f232b'); b(.55 * k, .62 * k, h + .03, .16 * k, .16 * k, .05, C.amber, true);
    };
    A.ruin = function (b, o) {
      const S = o.S || 2, k = S / 2, c = o.c || '#6b7480';
      b(.08 * k, .08 * k, 0, 1.84 * k, 1.84 * k, .16, '#262b35');
      b(.22 * k, .28 * k, .16, .72 * k, .62 * k, .38, '#4a5260'); b(1.02 * k, .2 * k, .16, .62 * k, .52 * k, .62, '#5c6573');
      b(.3 * k, 1.04 * k, .16, .6 * k, .62 * k, .5, c); b(1.04 * k, 1.02 * k, .16, .7 * k, .7 * k, .26, '#3a4352');
      b(.62 * k, .7 * k, .52, .56 * k, .14 * k, .12, c); b(1.2 * k, .5 * k, .78, .2 * k, .2 * k, .08, '#2b2b33');
      b(.72 * k, .78 * k, .66, .14 * k, .14 * k, .06, C.amber, true); b(1.35 * k, 1.3 * k, .44, .12 * k, .12 * k, .05, C.coral, true);
    };
    // o: {sleds, gpus: [gpu…], led(gpu, i), dot(gpu, i), beacon}
    A.rack = function (b, o) {
      const k = A.rackStage(o.sleds), P = STAGE[k];
      b(.05, .05, 0, 1.9, 1.9, .3, '#1b2029');
      b(.14, .14, .3, 1.72, 1.72, 6.25, P.body);
      if (P.trim) { b(1.86, .3, .55, .03, .16, 5.75, P.trim); b(1.86, 1.54, .55, .03, .16, 5.75, P.trim); }
      if (k >= 2) for (let z = 1.2; z < 6; z += 1.1) b(1.86, .62, z, .025, .76, .12, '#232a36');
      b(.2, 1.86, .45, 1.6, .03, 5.95, P.frame);
      const n = o.sleds, z0 = .7, bh = 5.5 / n, lh = Math.min(.2, bh * .3);
      for (let i = 0; i < n; i++) {
        const z = z0 + i * bh, g = o.gpus[i];
        b(.3, 1.89, z + .05, 1.4, .02, bh - .12, '#141922');
        if (g) { b(.4, 1.91, z + bh * .38, .95, .02, lh, o.led(g, i), true); b(1.45, 1.91, z + bh * .38, .16, .02, lh, o.dot(g, i), true); }
      }
      if (P.glow) b(.14, 1.9, .32, 1.72, .02, .1, P.glow, true);
      b(.08, .08, 6.55, 1.84, 1.84, .28, P.cap);
      if (P.gold) { b(.08, 1.92, 6.55, 1.84, .025, .28, '#e8a629'); b(1.92, .08, 6.55, .025, 1.84, .28, '#e8a629'); }
      if (P.crown) b(.45, .45, 6.83, 1.1, 1.1, .22, P.crown);
      if (P.beacon) {
        if (P.gold) { b(.4, .85, 7.05, .3, .3, .3, o.beacon || P.beacon, true); b(1.3, .85, 7.05, .3, .3, .3, o.beacon || P.beacon, true); }
        else b(.85, .85, 7.05, .3, .3, .3, o.beacon || P.beacon, true);
      } else b(1.55, 1.55, 6.83, .2, .2, .12, o.beacon || (o.gpus.length ? C.mint : '#3a4352'), true);
    };
    // Power and cooling grow in five steps of their level: 1, 5, 10, 20, 35.
    A.unitStage = L => [1, 5, 10, 20, 35].filter(n => (L || 1) >= n).length - 1;
    A.power = function (b, o) {
      const k = A.unitStage(o.L), gold = k >= 4, body = k >= 3 ? '#3a4352' : '#d8d1c2';
      b(.05, .05, 0, 1.9, 1.9, .3, '#1b2029');
      b(.15, .15, .3, 1.7, 1.7, 3.2, body);
      b(.3, 1.85, .6, 1.4, .04, 2.5, '#2d3542');
      // one amber gauge per step, lowest first
      for (let i = 0; i <= Math.min(k, 3); i++) b(.45, 1.89, 2.25 - i * .52, 1.1, .02, .3, i === 3 ? C.amberL : C.amber, true);
      for (let z = .8; z < 2.25 - Math.min(k, 3) * .52 - .1; z += .22) b(.5, 1.89, z, 1.0, .02, .08, '#454e5d');
      if (k >= 1) b(1.86, .25, .5, .03, .18, 2.9, '#2f8a83');
      if (k >= 3) b(1.86, .7, .9, .03, .6, 2.2, C.amber, true);
      else b(1.85, .55, .9, .03, .9, 1.8, k >= 1 ? '#cbc3b2' : '#c4bcab');
      b(.08, .08, 3.5, 1.84, 1.84, .22, gold ? '#ffc761' : k >= 2 ? '#f5ebd6' : '#4a5260');
      if (gold) { b(.08, 1.92, 3.5, 1.84, .025, .22, '#e8a629'); b(1.92, .08, 3.5, .025, 1.84, .22, '#e8a629'); }
      // terminals become coils that glow on the top steps
      const coil = k >= 3 ? C.amberL : '#c9874f', h = k >= 2 ? .45 : .25, lit = k >= 3;
      b(.4, .4, 3.72, .4, .4, h, coil, lit); b(1.2, 1.2, 3.72, .4, .4, h, coil, lit);
      if (k >= 2) { b(.4, 1.2, 3.72, .4, .4, h, coil, lit); b(1.2, .4, 3.72, .4, .4, h, coil, lit); }
      if (gold) b(.8, .8, 3.72, .4, .4, .7, '#ffd36b', true);
    };
    A.cool = function (b, o = {}) {
      const k = A.unitStage(o.L), top = k >= 3 ? 2.95 : 2.55;
      b(.05, .05, 0, 1.9, 1.9, .3, '#1b2029');
      b(.1, .1, .3, 1.8, 1.8, top - .3, '#e6ebef');
      if (k >= 1) b(.1, 1.9, .3, 1.8, .02, .2, '#2f8a83');
      b(.3, 1.9, .6, 1.4, .02, .9, '#c9d1d8');
      for (let z = .7; z < 1.45; z += .18) b(.35, 1.92, z, 1.3, .02, .07, '#9aa6b2');
      b(.3, 1.92, 1.7, 1.4, .02, .3, '#9ad8f5', true);
      if (k >= 1) b(.3, 1.92, 2.1, 1.4, .02, .22, '#9ad8f5', true);
      // radiator fins on the side from the third step
      if (k >= 2) for (let y = .3; y < 1.7; y += .26) b(1.9, y, .6, .06, .1, top - 1, '#b9c4cd');
      else b(1.9, .3, .6, .02, 1.4, 1.5, '#d3dae0');
      b(.25, .25, top, 1.5, 1.5, .08, '#4a5563');
      const fan = (x, y, sz) => { b(x + sz / 2 - .05, y, top + .08, .1, sz, .05, '#dfe6ec'); b(x, y + sz / 2 - .05, top + .08, sz, .1, .05, '#dfe6ec'); b(x + sz / 2 - .15, y + sz / 2 - .15, top + .08, .3, .3, .08, '#9ad8f5', true); };
      if (k >= 2) { fan(.3, .3, .65); fan(1.05, 1.05, .65); } else fan(.3, .3, 1.4);
      // a coolant tank, then glowing pipes and gold trim on the top steps
      if (k >= 3) { b(1.15, .3, top + .08, .55, .55, .6, '#59c8f0', true); b(1.1, .25, top + .68, .65, .65, .1, '#f5ebd6'); }
      if (k >= 4) { b(.1, 1.93, .5, .14, .02, top - .7, '#8ff0ff', true); b(1.76, 1.93, .5, .14, .02, top - .7, '#8ff0ff', true); b(.1, .1, top - .12, 1.8, 1.8, .12, '#ffc761'); }
    };
    A.superHeight = { power: 6.32, cool: 5.32 };
    A.superUnit = function (b, kind) {
      const ice = kind === 'cool', rim = ice ? '#e6ebef' : C.amber;
      const frame = ice ? '#3f5863' : '#354255', cap = ice ? '#c9dfe2' : '#665143';
      const signal = ice ? '#8ee9eb' : C.amberL, lid = A.superHeight[kind] - .57;

      b(.05, .05, 0, 1.9, 1.9, .31, '#1b2029');
      b(.12, .12, .31, 1.76, 1.76, .48, frame);
      b(.12, .12, .79, 1.76, 1.76, .10, rim);
      for (const [x, y] of [[.15,.15], [1.63,.15], [.15,1.63], [1.63,1.63]]) {
        b(x, y, .89, .22, .22, lid - .83, frame);
        b(x - .035, y - .035, lid - .2, .29, .29, .22, rim);
      }
      b(.24, .24, lid, 1.52, 1.52, .32, cap);
      b(.29, .29, .9, 1.42, .33, lid - .9, frame);
      b(.31, 1.69, .37, 1.38, .2, .32, '#222b38');
      for (let x = .55; x < 1.57; x += .23) b(x, 1.89, .47, .11, .025, .11, signal, true);

      if (ice) {
        b(.42, .44, 1.06, .88, .94, lid - 1.06, '#2f8a83');
        b(.53, 1.38, 1.19, .63, .025, lid - 1.39, '#66c5c7');
        for (const z of [1.48, 2.24, 3, 3.76]) {
          b(.36, 1.37, z, 1.02, .18, .21, signal, true);
          b(1.30, .65, z, .13, .74, .21, signal, true);
        }
        for (let y = .49; y < 1.6; y += .2) b(1.58, y, 1.25, .2, .09, lid - 1.49, '#a1bdc3');
        for (let x = .43; x < 1.65; x += .21) b(x, .5, lid + .32, .075, 1, .08, frame);
        b(.82, .78, lid + .40, .36, .45, .17, signal, true);
      } else {
        b(.62, .65, 1.2, .76, .76, lid - 1.2, '#474454');
        for (const z of [1.92, 2.58, 3.24, 3.9]) {
          b(.39, .54, z, 1.22, .94, .29, '#a86a42');
          b(.52, 1.48, z + .07, .96, .19, .14, signal, true);
          b(1.61, .67, z + .07, .13, .72, .14, C.amber, true);
        }
        for (const x of [.45, .88, 1.31]) {
          b(x, .55, lid + .32, .24, .76, .16, '#b87946');
          b(x, 1.18, lid + .32, .24, .29, .25, rim);
        }
      }
    };
    // o: {core: colour or fn, ring: colour or fn}
    A.holo = function (b, o) {
      b(.1, .1, 0, 3.8, 3.8, .35, '#293344');
      b(.2, .2, .35, 3.6, 3.6, .3, '#8e98a6');
      b(.35, .35, .65, 3.3, 3.3, .04, '#f5ebd6');
      b(.9, .9, .69, 2.2, 2.2, .03, o.ring, true);
      for (const [x, y] of [[.3, .3], [3.3, .3], [.3, 3.3], [3.3, 3.3]]) { b(x, y, .65, .4, .4, 2.2, '#3a4150'); b(x - .05, y - .05, 2.85, .5, .5, .18, '#f5ebd6'); }
      b(1.25, 1.25, 2.9, 1.5, 1.5, 1.5, o.core, true);
      b(1.5, 1.5, 4.4, 1.0, 1.0, .25, o.ring, true);
    };
    // o: {screen: colour}
    A.term = function (b, o) {
      b(.1, .1, 0, 1.8, 1.8, 1.85, '#94683d');
      b(.25, 1.9, .25, 1.5, .02, 1.4, '#a8784a');
      b(.85, 1.92, 1.1, .3, .02, .1, '#ffc761');
      b(0, 0, 1.85, 2, 2, .2, '#bb8b57');
      b(.85, .3, 2.05, .3, .3, .45, '#2a3142');
      b(.15, .15, 2.5, 1.7, .4, 1.3, '#2a3142');
      b(.27, .55, 2.62, 1.46, .02, 1.06, o.screen, true);
      b(.4, 1.05, 2.05, 1.2, .55, .08, '#f5ebd6');
    };
    /* Lab defence, look A «Equipment» (the user's choice 24.10.2026, assets/concepts/defence-2026-10-24/): glass
     * containment panels, a decoy server (the honeypot), a lattice uplink mast with a dish and a SOC desk with monitors and
     * an emitter. The look grows in three steps of the kind's level (1, 5, 9): teal trim, then gold and more light. */
    A.defStage = L => (L || 1) >= 9 ? 2 : (L || 1) >= 5 ? 1 : 0;
    A.height.wall = 2.9; A.height.honey = 2.5; A.height.mast = 6.7; A.height.soc = 3.4;
    A.defColor = { wall: '#9ad8f5', honey: '#ffc23d', mast: '#6fd8bd', soc: '#ec6a5a' };
    const DTRIM = [null, '#2f8a83', '#e8a629'], DCAP = ['#4a5260', '#f5ebd6', '#ffc761'], DC = A.defColor;
    const blink = (on, off, speed = 3, ph = 0) => t => (Math.sin(t * speed + ph) > 0 ? on : off);
    const pulse = (a, b, speed = 2, ph = 0) => t => mix(a, b, (Math.sin(t * speed + ph) + 1) / 2);
    // a box along a local axis: from–len along it, centred across the cell with thickness th
    const along = (b, ax, from, len, th, z, h, c, e) => ax === 'x' ? b(from, 1 - th / 2, z, len, th, h, c, e) : b(1 - th / 2, from, z, th, len, h, c, e);
    // o: {L, n: {xp, xm, yp, ym}} — the panels next to it in the drawn frame; a lone panel runs along x
    A.wall = function (b, o = {}) {
      const k = A.defStage(o.L), n = o.n || {}, arm = (ax, from, len) => {
        along(b, ax, from, len, .34, 0, .32, '#3a4352'); if (k >= 1) along(b, ax, from, len, .36, .18, .06, DTRIM[k]);
        along(b, ax, from, len, .12, .32, 2.1, '#9ad8f5'); along(b, ax, from + len * .2, len * .12, .13, .5, 1.7, '#d4f1fc');
        along(b, ax, from, len, .2, 2.42, .16, k >= 2 ? '#ffc761' : '#f5ebd6'); };
      if (!(n.xp || n.xm || n.yp || n.ym)) arm('x', 0, 2);
      if (n.xm) arm('x', 0, 1); if (n.xp) arm('x', 1, 1); if (n.ym) arm('y', 0, 1); if (n.yp) arm('y', 1, 1);
      b(.78, .78, 0, .44, .44, 2.7, '#3a4352'); b(.72, .72, 2.7, .56, .56, .16, DCAP[k]);
      if (k >= 1) b(.84, 1.2, 1.4, .32, .02, .14, DC.wall, true);
    };
    A.honey = function (b, o = {}) {
      const k = A.defStage(o.L);
      b(.3, .3, 0, 1.4, 1.4, .22, '#1b2029'); b(.42, .42, .22, 1.16, 1.16, 1.95, '#f5ebd6');
      b(.52, 1.58, .45, .96, .02, 1.5, '#2a3142');
      for (let i = 0; i < 4; i++) { b(.62, 1.6, .58 + i * .34, .5, .02, .1, blink(DC.honey, '#6b4e1a', 2 + i, i * 1.7), true); b(1.2, 1.6, .58 + i * .34, .12, .02, .1, i % 2 ? C.mint : '#2a5c55', true); }
      if (k >= 1) { b(1.58, .55, .4, .03, .16, 1.6, DTRIM[k]); b(1.58, 1.3, .4, .03, .16, 1.6, DTRIM[k]); }
      b(.36, .36, 2.17, 1.28, 1.28, .16, DCAP[k]); b(.75, .75, 2.33, .5, .5, .1, DC.honey, true);
      if (k >= 2) b(.88, .88, 2.43, .24, .24, .2, pulse('#ffc23d', '#fff1b8'), true);
    };
    A.mast = function (b, o = {}) {
      const k = A.defStage(o.L), leg = '#4a5563';
      b(.15, .15, 0, 1.7, 1.7, .3, '#3a4352'); if (k >= 1) b(.12, .12, .1, 1.76, 1.76, .08, DTRIM[k]);
      for (let s = 0; s < 3; s++) { const z = .3 + s * 1.75, i = .3 + s * .16, w = 2 - 2 * i;
        for (const [x, y] of [[i, i], [2 - i - .14, i], [i, 2 - i - .14], [2 - i - .14, 2 - i - .14]]) b(x, y, z, .14, .14, 1.75, leg);
        b(i, i, z + 1.62, w, .08, .1, '#6b7480'); b(i, 2 - i - .08, z + 1.62, w, .08, .1, '#6b7480'); b(i, i, z + 1.62, .08, w, .1, '#6b7480'); b(2 - i - .08, i, z + 1.62, .08, w, .1, '#6b7480'); }
      b(.55, .55, 5.55, .9, .9, .18, DCAP[k]); b(.92, .92, 5.73, .16, .16, .7, leg);
      b(.45, 1.3, 5.75, 1.1, .1, 1.1, '#dfe6ec'); b(.6, 1.4, 5.9, .8, .03, .8, '#c4ced9'); b(.95, 1.43, 6.25, .1, .3, .1, '#4a5563');
      if (k >= 1) { b(1.3, .45, 5.85, .1, .9, .9, '#dfe6ec'); b(1.4, .6, 6.0, .03, .6, .6, '#c4ced9'); }
      b(.88, .88, 6.43, .24, .24, .24, blink(DC.mast, '#2f5c55', 4), true);
      if (k >= 2) { b(.5, .5, 3.95, 1, 1, .08, DC.mast, true); b(.55, .55, 5.5, .9, .05, .05, '#e8a629'); }
    };
    A.soc = function (b, o = {}) {
      const k = A.defStage(o.L);
      b(.12, .45, 0, 1.76, 1.3, 1.1, '#3a4352'); if (k >= 1) b(.12, 1.74, .3, 1.76, .02, .1, DTRIM[k]);
      b(.06, .38, 1.1, 1.88, 1.44, .14, k >= 2 ? '#ffc761' : '#f5ebd6'); b(.4, 1.3, 1.24, 1.2, .34, .05, '#2a3142');
      for (let i = 0; i < 3; i++) { b(.16 + i * .58, .5, 1.24, .54, .12, .74, '#2a3142');
        b(.21 + i * .58, .625, 1.31, .44, .02, .58, i === 1 ? pulse('#ec6a5a', '#ffb3a8', 3) : blink(C.mint, '#59c8f0', 1.3, i), true); }
      b(.9, .55, 1.98, .2, .2, .95, '#4a5563');
      b(.72, .45, 2.93, .56, .56, .42, '#2a3142'); b(.82, 1.01, 3.0, .36, .02, .28, pulse('#ec6a5a', '#ffd1c9', 4), true);
      if (k >= 2) { b(.7, .43, 3.35, .6, .6, .07, '#e8a629'); b(.28, .5, 1.98, .14, .14, .5, '#4a5563'); b(.22, .45, 2.48, .26, .26, .2, DC.soc, true); }
    };
  })();

  // Source: tools/pixel-readability/models/campus.js
  /* Campus island in the Q66-A shop technique. The voxel island (DV.campusVoxels)
   * stays the authority for walking and placement: its z1 ground and z2 obstacles
   * become invisible blockers, while these flat prisms are what the player sees. */
  (function () {
    const C = DV.C;
    const P = {
      water: '#4fa8cc', shallow: '#6fc0dc', glint: '#74c2df', sand: '#efdcaa', sandSide: '#e2c98f',
      dirt: '#9b7653', grass: ['#8cc46e', '#84bd67'], path: '#e9ddc2', pathEdge: '#d5c6a6',
      cream: '#f5ebd6', ivory: '#fff1d9', teal: '#2f8a83', tealDark: '#22665f', graphite: '#293344',
      coral: C.coral, coralDark: C.coralD, lilac: C.lilac, wood: C.wood, woodDark: C.woodD, carton: '#c99a62', tape: '#e6cf9f'
    };
    function group(s, list, draw) { const first = s.prismId; draw(); for (let n = first; n < s.prismId; n++) list.push(s.v.get('cuboid:' + n)); return list; }
    // contiguous runs of cells in one row that satisfy test(x, y)
    function runs(x0, x1, y, test, emit) {
      for (let x = x0; x <= x1; x++) {
        if (!test(x, y)) continue;
        let e = x; while (e + 1 <= x1 && test(e + 1, y)) e++;
        emit(x, e - x + 1); x = e;
      }
    }

    /* The lab building grows with the player's room (DV.ROOMS: Garage → Hyperscale) on
     * the 12×10 lot (x 5–17, y 5–15) the island blocks for walking. Every tier keeps its
     * entrance near x 11 on the front (y 15) face, where the path and the door spot are.
     * Each tier returns its outline box and the point its badge floats over. */
    const glass = '#9fd3e0';
    // a box with its lid tape over the top and down the front, and a paper label
    function cartonBox(b, x, y, z, w, d, h) {
      b(x, y, z, w, d, h, P.carton);
      b(x + w / 2 - .09, y, z + h, .18, d, .015, P.tape);
      b(x + w / 2 - .09, y + d, z + h - .3, .18, .015, .3, P.tape);
      b(x + w, y + .16, z + h * .3, .015, .32, .24, P.ivory);
    }
    // the tier's name, painted by DV.render on the front face of a plate
    function sign(b, text, x, y, z, w, h, bg, fg, face = 'y') { const s = b(x, y, z, w, .06, h, bg); s.v.get('cuboid:' + (s.prismId - 1)).sign = { text, color: fg, face }; }
    // a low picket fence round the garden lot, open where the drive meets the path
    function fence(b) {
      const rail = (x, y, w, d) => { b(x, y, 2.35, w, d, .09, '#d9b98a'); b(x, y, 2.68, w, d, .09, '#d9b98a'); };
      rail(5.24, 5.24, 11.52, .08); rail(5.24, 5.24, .08, 9.52); rail(16.68, 5.24, .08, 9.52); rail(5.24, 14.68, 1.8, .08);
      const post = (x, y) => b(x, y, 2, .16, .16, .9, P.woodDark);
      for (let x = 5.2; x < 16.8; x += 1.16) post(x, 5.2);
      for (let y = 6.36; y < 14.8; y += 1.16) { post(5.2, y); post(16.64, y); }
      post(6.36, 14.64); post(7, 14.64); post(16.64, 14.64); post(16.64, 5.2);
      for (const [x, y] of [[5.7, 5.7], [14.9, 5.8]]) { b(x, y, 2, 1.3, 1.3, .8, '#62b05b'); b(x + .25, y + .25, 2.8, .8, .8, .4, '#77c26c'); }
    }
    function wheels(b, x0, x1, ys, h) { for (const y of ys) { b(x0, y, 2.05, .18, .6, h, C.dark); b(x1, y, 2.05, .18, .6, h, C.dark); } }
    function chiller(b, x, y, z, w, d) { b(x, y, z, w, d, .7, C.grey); b(x + .2, y + .2, z + .7, w - .4, d - .4, .04, C.greyD); b(x + w / 2 - .2, y + d / 2 - .2, z + .74, .4, .4, .04, '#5c646e'); }
    function pad(b, c) { b(5, 5, 2, 12, 10, .06, c); }

    const tiers = [
      function garage(b, name) {
        fence(b);
        b(7.4, 14.6, 2, 5.2, .3, .05, '#d5ccbb'); b(13.1, 11.2, 2, 2.3, 3.7, .05, '#d5ccbb');
        // brick courses, cream corners and a stepped gable roof
        b(7.5, 9.5, 2, 5, 5.1, .4, '#5a3a30');
        for (let n = 0; n < 5; n++) b(7.5, 9.5, 2.4 + n * .5, 5, 5.1, .5, n % 2 ? '#a95c47' : '#b5654e');
        b(12.5, 14.6, 2.4, .1, .1, 2.5, P.cream); b(7.4, 14.6, 2.4, .1, .1, 2.5, P.cream); b(12.5, 9.5, 2.4, .1, .1, 2.5, P.cream);
        [[7.3, 5.4], [7.9, 4.2], [8.6, 2.8], [9.35, 1.3]].forEach(([x, w], n) => b(x, 9.3, 4.9 + n * .32, w, 5.5, .32, n % 2 ? '#8c5541' : '#7a4a38'));
        // roll-up door with slats, a lit side window
        b(8.15, 14.6, 4.4, 3.7, .08, .14, P.cream);
        b(8.3, 14.6, 2, 3.4, .06, 2.4, '#e4d6bd');
        for (let z = 2.3; z < 4.3; z += .4) b(8.3, 14.66, z, 3.4, .02, .05, '#c9b89c');
        b(12.5, 10.6, 3, .06, 1.4, 1.1, P.cream); b(12.56, 10.75, 3.12, .04, 1.1, .86, C.amberL, true);
        sign(b, name, 8.5, 14.82, 5, 3, .75, C.navy, C.amberL);
        // the founders' hatchback on the drive
        const car = '#e9b949';
        wheels(b, 13.27, 14.85, [11.9, 13.65], .42);
        b(13.45, 11.6, 2.25, 1.4, 2.9, .55, car);
        b(13.55, 12, 2.8, 1.2, 1.7, .55, '#f2c95c'); b(13.5, 11.95, 3.35, 1.3, 1.8, .08, '#c9962f');
        b(13.62, 13.7, 2.86, 1.06, .04, .44, glass); b(14.75, 12.1, 2.86, .04, 1.5, .44, glass);
        b(13.42, 14.5, 2.27, 1.46, .1, .12, C.greyD);
        b(13.55, 14.5, 2.5, .3, .04, .16, C.amberL, true); b(14.45, 14.5, 2.5, .3, .04, .16, C.amberL, true);
        cartonBox(b, 6, 13.3, 2, .8, .76, .7); cartonBox(b, 6.1, 12.3, 2, .72, .74, .58);
        return { box: [7.3, 9.3, 2, 8, 5.6, 4.2], at: [10.5, 12, 7] };
      },
      function basement(b, name) {
        fence(b);
        // a half-sunken stone floor with lit server windows, a workshop above
        b(6.8, 8.2, 2, 6.8, 6.4, 1, '#4f5a3e');
        for (const x of [7.2, 8.6, 12.2]) { b(x, 14.6, 2.25, 1, .04, .5, '#2b2f36'); b(x + .08, 14.64, 2.3, .84, .03, .4, '#ffcf86', true); }
        for (const y of [9, 10.6, 12.2]) { b(13.6, y, 2.25, .04, 1, .5, '#2b2f36'); b(13.64, y + .08, 2.3, .03, .84, .4, '#ffcf86', true); }
        b(6.8, 8.2, 3, 6.8, 6.4, 2.8, '#a39a86');
        for (let x = 6.9; x < 13.6; x += 1.7) b(x, 14.6, 3, .06, .04, 2.8, '#8b8270');
        for (let y = 8.3; y < 14.6; y += 1.7) b(13.6, y, 3, .04, .06, 2.8, '#8b8270');
        for (const x of [7.3, 12.2]) { b(x, 14.64, 3.6, 1, .06, 1.2, P.ivory); b(x + .12, 14.7, 3.72, .76, .03, .96, x > 10 ? '#ffcf86' : '#7f9fae', x > 10); }
        for (const y of [9, 11, 13]) { b(13.64, y, 3.6, .06, 1, 1.2, P.ivory); b(13.7, y + .12, 3.72, .03, .76, .96, y === 11 ? '#7f9fae' : '#ffcf86', y !== 11); }
        // steps up to the door, a copper awning, the name on the wall
        b(10.1, 14.6, 2, 1.8, .45, .5, C.stone); b(10.1, 14.6, 2.5, 1.8, .25, .5, C.stone);
        b(10.3, 14.6, 3, 1.4, .06, 1.7, '#5a3a30'); b(10.55, 14.66, 3.9, .9, .03, .6, '#ffcf86', true);
        b(10, 14.6, 4.75, 2, .7, .12, '#c9874f');
        sign(b, name, 8.9, 14.66, 5, 3.6, .7, '#2b2f36', '#ffcf86');
        b(6.65, 8.05, 5.8, 7.1, 6.7, .3, '#a86f3e'); b(6.9, 8.3, 6.1, 6.6, 6.2, .08, '#d8cdb6');
        b(8, 9.4, 6.18, .3, .3, .9, '#b87a45'); b(7.92, 9.32, 7.08, .46, .46, .12, '#8c5541');
        chiller(b, 10.8, 9.4, 6.18, 1.6, 1.3);
        // the delivery van that brings the hardware
        wheels(b, 14.32, 16.1, [11.2, 13.4], .45);
        b(14.5, 10.8, 2.25, 1.6, 3.6, 1.35, '#f5ebd6');
        b(14.6, 14.4, 2.95, 1.4, .04, .5, glass); b(16.1, 13.3, 2.95, .04, .9, .5, glass);
        b(16.1, 10.9, 2.75, .03, 2.3, .22, P.teal);
        b(14.47, 14.4, 2.25, 1.66, .1, .14, C.greyD);
        b(14.6, 14.4, 2.45, .3, .04, .15, C.amberL, true); b(15.7, 14.4, 2.45, .3, .04, .15, C.amberL, true);
        return { box: [6.65, 8.05, 2, 9.6, 7, 5.2], at: [10.5, 11.4, 7.9] };
      },
      function warehouse(b, name) {
        pad(b, '#a6a097');
        b(15.62, 5.4, 2.06, .08, 9.2, .01, '#e8c34a');
        // corrugated shed: dark plinth, a safety stripe, ribs between the doors
        b(5.8, 6.6, 2.06, 9.6, 8, .44, '#2d3846');
        b(5.8, 6.6, 2.5, 9.6, 8, 3.7, '#a5b7c7');
        b(5.8, 14.6, 2.5, 9.6, .04, .25, '#e8c34a'); b(15.4, 6.6, 2.5, .04, 8, .25, '#e8c34a');
        for (let x = 6; x < 15.3; x += .6) if (x + .2 < 6.3 || x > 9.5 && (x + .2 < 10.3 || x > 11.7)) b(x, 14.64, 2.75, .2, .05, 3.45, '#8499ac');
        for (let y = 6.8; y < 14.5; y += .6) if (y + .2 < 7.5 || y > 10.1) b(15.44, y, 2.75, .05, .2, 3.45, '#8499ac');
        const roll = (x, y, w, alongY) => {
          b(x - .12, y, 2.06, alongY ? .06 : w + .24, alongY ? w + .24 : .06, 3.1, '#4f6275');
          if (alongY) { b(x + .06, y + .12, 2.06, .06, w, 2.94, '#dfe6ec'); for (let z = 2.3; z < 4.9; z += .35) b(x + .12, y + .12, z, .02, w, .05, '#c4ccd4'); }
          else { b(x, y + .06, 2.06, w, .06, 2.94, '#dfe6ec'); for (let z = 2.3; z < 4.9; z += .35) b(x, y + .12, z, w, .02, .05, '#c4ccd4'); }
        };
        roll(6.4, 14.6, 3, false); roll(15.4, 7.6, 2.4, true);
        b(10.4, 14.6, 2.06, 1.2, .08, 2.1, '#4f6275'); b(10.65, 14.68, 3.3, .7, .03, .6, '#fff3cf', true);
        b(10.1, 14.6, 4.35, 1.8, .7, .12, '#4f6275');
        b(12.2, 14.69, 5.05, 2.9, .04, .55, '#c8f1ff'); b(15.49, 11, 5.05, .04, 3.2, .55, '#c8f1ff');
        sign(b, name, 6.2, 14.69, 5.2, 3.4, .8, '#2d3846', '#e8c34a');
        b(5.7, 6.5, 6.2, 9.8, 8.2, .3, '#4f6275'); b(5.9, 6.7, 6.5, 9.4, 7.8, .08, '#dfe6ec');
        b(6.2, 9.8, 6.58, 8.8, 1.6, .2, '#c9d3dc');
        for (const x of [7, 9.4, 11.8]) b(x, 7.6, 6.58, 1.2, 1.2, .14, '#c8f1ff', true);
        chiller(b, 12.4, 11.6, 6.58, 1.4, 1.2);
        // pallets of boxes by the side door
        for (const y of [11, 12.9]) { b(15.75, y, 2.06, 1.1, 1.1, .14, P.wood); cartonBox(b, 15.8, y + .1, 2.2, .9, .88, .7); }
        cartonBox(b, 15.9, 13.05, 2.9, .7, .7, .5);
        return { box: [5.7, 6.5, 2, 11.2, 9.1, 5.2], at: [10.6, 10.6, 8.2] };
      },
      function micro(b, name) {
        pad(b, '#c9c4b8');
        // white panels on a teal plinth, ribbon windows lit by racks inside
        b(5.6, 6, 2.06, 10.2, 8.6, .54, '#205f5d');
        b(5.6, 6, 2.6, 10.2, 8.6, 4, '#eef1f3');
        b(5.6, 14.6, 6.6, 10.2, .04, .4, P.teal); b(15.8, 6, 6.6, .04, 8.6, .4, P.teal);
        for (let x = 7.3; x < 15.8; x += 1.7) b(x, 14.6, 2.6, .05, .03, 4, '#d3dae0');
        for (let y = 7.7; y < 14.6; y += 1.7) b(15.8, y, 2.6, .03, .05, 4, '#d3dae0');
        const band = (x, y, n, alongY) => {
          b(x, y, 3.4, alongY ? .05 : n, alongY ? n : .05, 2.2, '#376675');
          for (let u = .3; u < n - .1; u += .5) alongY ? b(x + .05, y + u, 3.7, .02, .08, 1.6, C.mint, true) : b(x + u, y + .05, 3.7, .08, .02, 1.6, C.mint, true);
        };
        band(6.2, 14.63, 3.4, false); band(12.6, 14.63, 2.6, false); band(15.83, 6.8, 7, true);
        b(10, 14.6, 2.06, 2, .08, 3.1, '#247a76'); b(10.2, 14.68, 2.06, 1.6, .04, 2.8, '#7fd6d0', true);
        b(9.7, 14.6, 5.2, 2.6, 1, .16, P.teal);
        sign(b, name, 9.2, 14.64, 5.6, 3.6, .85, C.navy, C.mint);
        b(5.5, 5.9, 7, 10.4, 8.8, .3, '#247a76'); b(5.7, 6.1, 7.3, 10, 8.4, .08, '#ffffff');
        chiller(b, 7, 7.5, 7.38, 1.6, 1.4); chiller(b, 9.2, 7.5, 7.38, 1.6, 1.4);
        b(14.5, 8, 7.38, .2, .2, 1.4, '#d7dde2'); b(14.4, 7.9, 8.78, .4, .4, .3, C.mint, true);
        // standby generator on the side
        b(16, 8, 2.06, .9, 3.6, 1.3, '#d7dde2'); for (let y = 8.3; y < 11.5; y += .45) b(16.9, y, 2.4, .03, .25, .7, C.greyD);
        return { box: [5.5, 5.9, 2, 11.4, 9.7, 7.1], at: [10.7, 10.3, 9.8] };
      },
      function datacentre(b, name) {
        pad(b, '#9aa0a8');
        // graphite hall with mint light lines, louvres and a glass lobby
        b(5.3, 5.5, 2.06, 11.1, 8.9, .54, '#151a22');
        b(5.3, 5.5, 2.6, 11.1, 8.9, 5.4, '#3d4757');
        for (let x = 6.7; x < 16.4; x += 1.4) if (x < 8.7 || x > 13.3) b(x, 14.4, 2.6, .06, .03, 5.4, '#333c4a');
        for (const z of [4.2, 6.4]) { b(5.3, 14.43, z, 3.7, .04, .1, C.mint, true); b(13, 14.43, z, 3.4, .04, .1, C.mint, true); b(16.43, 5.5, z, .04, 8.9, .1, C.mint, true); }
        b(9, 14.43, 6.4, 4, .04, .1, C.mint, true);
        for (const x of [6, 7.4, 13.8, 15.1]) { b(x, 14.43, 2.8, .5, .04, 1.2, '#2c4f5f'); b(x, 14.43, 4.5, .5, .04, 1.7, '#2c4f5f'); }
        for (const y of [6.2, 9.1, 12]) { b(16.4, y, 4.45, .06, 1.8, 1.8, '#2b313c'); for (let z = 4.6; z < 6.2; z += .3) b(16.46, y, z, .03, 1.8, .07, '#5f6b7d'); }
        b(9.1, 14.4, 2.06, 3.8, .95, 2.8, '#2c4f5f');
        for (const x of [9.1, 10.3, 11.6, 12.82]) b(x, 15.35, 2.06, .08, .05, 2.8, '#1d232e');
        b(10.4, 15.35, 2.06, 1.2, .04, 2.1, C.mint, true);
        b(8.9, 14.3, 4.86, 4.2, 1.2, .2, '#1d232e');
        sign(b, name, 8.8, 14.43, 5.4, 4.4, .9, '#151a22', C.mint);
        b(5.2, 5.4, 8, 11.3, 9.1, .3, '#1d232e'); b(5.4, 5.6, 8.3, 10.9, 8.7, .06, '#4b5668');
        for (const x of [6.4, 9, 11.6]) chiller(b, x, 11.4, 8.36, 1.8, 1.8);
        b(15, 6.5, 8.36, .16, .16, 2.2, '#d7dde2'); b(14.93, 6.43, 10.56, .3, .3, .24, t => (Math.sin(t * 2) > 0 ? C.mint : '#3f8f7c'), true);
        return { box: [5.2, 5.4, 2, 11.3, 10.15, 8.8], at: [10.8, 10, 11.4] };
      },
      function hyperscale(b, name) {
        // a dark campus hall with pulsing lilac fins and a glass tower on top
        b(5.1, 5.1, 2, 11.8, 9.3, .6, '#0f1320');
        b(5.1, 5.1, 2.6, 11.8, 9.3, 4.2, '#2b344b');
        b(5.1, 14.4, 3, 3.7, .04, 3.6, '#36406a'); b(13.2, 14.4, 3, 3.7, .04, 3.6, '#36406a'); b(8.8, 14.4, 5.45, 4.4, .04, 1.15, '#36406a');
        b(16.9, 5.1, 3, .04, 9.3, 3.6, '#36406a');
        const fin = (x, y, alongY) => b(x, y, 2.8, alongY ? .08 : .12, alongY ? .12 : .08, 4, t => (Math.sin(t * 1.6 - (x + y) * .5) > -.2 ? C.lilacL : C.lilac), true);
        for (let x = 5.5; x < 16.8; x += 1.2) if (x < 8.4 || x > 13.5) fin(x, 14.44, false);
        for (let y = 5.5; y < 14.4; y += 1.2) fin(16.94, y, true);
        b(5, 5, 6.8, 12, 9.5, .2, '#141a28'); b(5.2, 5.2, 7, 11.6, 9.1, .06, '#39435e');
        b(8.8, 14.4, 2, 4.4, 1, 3.2, '#3a4a6e');
        for (const x of [8.8, 10.3, 11.7, 13.12]) b(x, 15.4, 2, .08, .05, 3.2, '#141a28');
        b(10.4, 15.4, 2, 1.2, .04, 2.2, C.lilacL, true);
        b(8.6, 14.3, 5.2, 4.8, 1.25, .2, C.lilacL, true);
        // the tower: lit floor lines, the name across its front, a glowing crown
        b(6.4, 5.8, 7.06, 9, 7, 3.14, '#39435e');
        for (const z of [7.5, 8.5, 9.5]) { if (z !== 8.5) b(6.4, 12.8, z, 9, .04, .06, C.lilacL, true); b(15.4, 5.8, z, .04, 7, .06, C.lilacL, true); }
        sign(b, name, 7.2, 12.84, 8.1, 7.4, 1, '#0f1320', C.lilacL);
        b(6.3, 5.7, 10.2, 9.2, 7.2, .16, C.lilacL, true); b(6.5, 5.9, 10.36, 8.8, 6.8, .06, '#232b40');
        for (const x of [6, 8.2, 10.4, 12.6]) chiller(b, x, 13.05, 7.06, 1.8, 1.2);
        for (const y of [6.4, 8.6, 10.8]) chiller(b, 15.6, y, 7.06, 1.2, 1.8);
        return { box: [5, 5, 2, 12, 10.55, 8.42], at: [10.9, 9.3, 11.2] };
      }
    ];
    function lab(b, tier, name) { return tiers[Math.max(0, Math.min(tiers.length - 1, tier | 0))](b, name); }
    function shop(b) {
      b(28, 6, 2, 8, 7, .6, P.coralDark);
      b(28.1, 6.1, 2.6, 7.8, 6.8, 3.4, '#f8eedc');
      for (const x of [28.4, 33.3]) { b(x, 12.95, 3, 2.3, .08, 2.3, P.ivory); b(x + .15, 13.03, 3.15, 2.0, .03, 2.0, C.amberL, true); }
      b(31.1, 12.95, 2.6, 1.8, .1, 2.7, '#6b4a33'); b(31.4, 13.05, 3.7, 1.2, .03, 1.2, C.amberL, true); b(32.6, 13.06, 3.2, .18, .04, .18, C.amber);
      b(35.95, 7, 3, .08, 4.8, 2.3, P.ivory); b(36.03, 7.2, 3.15, .03, 2.0, 2.0, C.amberL, true); b(36.03, 9.6, 3.15, .03, 2.0, 2.0, C.amberL, true);
      // striped awnings over both shop windows
      for (let x = 28; x < 36; x++) b(x, 13, 5.3, 1, 1.3, .3, x % 2 ? P.coral : '#fbf3e6');
      for (let y = 6; y < 13; y++) b(36, y, 5.3, 1.3, 1, .3, y % 2 ? P.coral : '#fbf3e6');
      b(27.9, 5.9, 6, 8.2, 7.2, .5, P.coralDark);
      b(28.2, 6.6, 6.5, 7.6, 5.8, .45, '#d4604f');
      b(28.4, 7.6, 6.95, 7.2, 3.8, .4, P.coralDark);
      b(28.6, 8.6, 7.35, 6.8, 1.8, .35, '#b84c42');
      b(30, 12.6, 6.0, 4, .25, 1.2, C.navy); b(30.4, 12.87, 6.35, 3.2, .02, .45, C.amber, true);
    }
    function arena(b, t) {
      const { x: ax, y: ay } = ARENA, gap = (x, y) => y <= ay - 4 && Math.abs(x - ax + .5) <= 1.2;
      const d = (x, y) => Math.hypot(x - ax, y - ay);
      for (let y = ay - 6; y <= ay + 6; y++) {
        runs(ax - 6, ax + 6, y, (x, Y) => d(x, Y) <= 4.5, (x, n) => b(x, y, 2, n, 1, .25, (y % 2) ? '#3b3566' : '#433d72'));
        runs(ax - 6, ax + 6, y, (x, Y) => d(x, Y) > 2 && d(x, Y) < 2.9, (x, n) => b(x, y, 2.25, n, 1, .05, t => (Math.sin(t * 2.4 + y) > 0 ? C.lilacL : '#8e7ff0'), true));
        runs(ax - 6, ax + 6, y, (x, Y) => d(x, Y) > 4.5 && d(x, Y) <= 5.6 && !gap(x, Y), (x, n) => { b(x, y, 2, n, 1, 2.5, P.lilac); b(x, y, 4.5, n, 1, .3, P.cream); });
      }
      b(ax - .6, ay - .6, 2.25, 1.2, 1.2, .1, C.amber, true);
      // M7.2 magic chess: robot pieces of both sides stand on the board, a glowing sigil under each
      for (const [x, y, c, e] of [[ax - 2.6, ay - 1.6, '#c47a46', '#ffd36b'], [ax - 1.6, ay + 1.4, '#c9d1d9', '#7fe0d0'], [ax + 1.4, ay - 2.6, '#f2c14e', '#7fe0d0'], [ax + 2.4, ay + .4, '#3b3f4d', '#c3b9ff']]) {
        b(x - .1, y - .1, 2.26, 1, 1, .04, t => (Math.sin(t * 2 + x) > 0 ? C.lilacL : '#8e7ff0'), true);
        b(x + .15, y + .15, 2.3, .7, .7, .3, '#2b2b33'); b(x + .2, y + .2, 2.6, .6, .6, .8, c); b(x + .25, y + .25, 3.4, .5, .5, .5, c);
        b(x + .3, y + .74, 3.55, .4, .02, .18, '#2b2b33'); b(x + .36, y + .755, 3.6, .1, .01, .08, e, true); b(x + .54, y + .755, 3.6, .1, .01, .08, e, true);
        b(x + .45, y + .45, 3.9, .1, .1, .3, '#7d8691'); b(x + .42, y + .42, 4.2, .16, .16, .12, C.coral, true);
      }
      for (const [x, y] of [[ax - 5, ay], [ax + 5, ay], [ax, ay + 5]]) {
        b(x + .3, y + .3, 4.8, .4, .4, 2.8, C.grey);
        b(x + .05, y + .05, 7.6, .9, .9, .25, P.cream);
        b(x + .15, y + .15, 7.85, .7, .7, .35, C.amber, true);
      }
    }
    function warehouse(b) {
      b(7, 25, 2, 8, 7, .5, '#4f6275');
      b(7.1, 25.1, 2.5, 7.8, 6.8, 3.5, '#83a0bd');
      for (let x = 7.3; x < 14.8; x += .5) b(x, 31.9, 2.6, .22, .06, 3.3, '#6f8cab');
      for (let y = 25.3; y < 27; y += .5) b(14.9, y, 2.6, .06, .22, 3.3, '#6f8cab');
      for (let y = 30.2; y < 31.8; y += .5) b(14.9, y, 2.6, .06, .22, 3.3, '#6f8cab');
      b(14.95, 27.1, 2.5, .08, 2.8, 2.7, '#c9ced4');
      for (let z = 2.7; z < 5.1; z += .4) b(15.03, 27.2, z, .03, 2.6, .12, '#aeb5bd');
      for (const x of [9, 12]) b(x + .3, 31.97, 4.1, .4, .05, .3, C.mint, true);
      b(6.9, 24.9, 6, 8.2, 7.2, .35, '#9aa6b2'); b(7, 25.8, 6.35, 8, 5.4, .35, '#a7b2bd'); b(7, 26.8, 6.7, 8, 3.4, .3, '#9aa6b2');
      // cardboard by the loading door: a stack of two and two singles
      const carton = (...a) => cartonBox(b, ...a);
      carton(15.1, 30.12, 2, .8, .76, .7);
      carton(16.06, 30.06, 2, .88, .88, .82); carton(16.17, 30.15, 2.82, .66, .66, .58);
      carton(15.14, 31.1, 2, .72, .74, .58);
    }
    function market(paint) {
      // Width runs along world Y, the same axis as the avenue. The front faces world +X.
      const b = (u, v, z, w, d, h, color, glow) => paint(MARKET_LOT.x + .6 + v * 1.14, MARKET_LOT.y + .3 + u * .8, z, d * 1.14, w * .8, h, color, glow);
      const front = 2.82, width = 5.7, trim = '#205f5d';
      b(0, 0, 2, width, 2.9, .34, trim);
      b(.1, .1, 2.34, width - .2, 2.71, 2.67, '#f5e7c9');
      for (const u of [.12, 1.62, 3.96, width - .28]) b(u, front, 2.35, .16, .13, 2.61, '#e3c999');
      for (const u of [.4, 4.15]) {
        b(u, front, 2.85, 1.13, .17, 1.23, trim);
        b(u + .12, front + .17, 2.98, .89, .026, .96, '#f4cb79', true);
        b(u + .54, front + .199, 2.94, .07, .042, 1, trim);
        b(u - .1, front + .13, 2.69, 1.33, .28, .15, '#2f8a83');
      }
      b(2.22, front, 2.33, 1.25, .2, 1.89, '#233948');
      b(2.35, front + .2, 2.48, .99, .07, 1.6, '#3b7773');
      b(2.52, front + .28, 3.18, .64, .018, .64, '#84c7b7', true);
      b(3.18, front + .3, 2.93, .092, .07, .06, '#e1b16c', true);
      b(2.12, 3.02, 2.01, 1.46, .48, .1, '#d8ccad');
      b(5.59, .52, 2.81, .135, 1.56, 1.4, trim);
      b(5.725, .67, 2.97, .03, 1.25, 1.06, '#ecc77d', true);
      b(5.758, 1.26, 2.95, .04, .07, 1.08, trim);
      b(5.72, .39, 2.65, .21, 1.82, .18, '#2f8a83');
      b(-.05, -.14, 4.95, width + .16, 3.24, .31, '#22665f');
      b(.08, .09, 5.26, width - .1, 2.77, .31, '#2f8a83');
      b(.21, .45, 5.57, width - .36, 2.03, .36, '#2c7a73');
      b(.35, .84, 5.93, width - .64, 1.23, .32, '#246c65');
      sign(b, 'P2P MARKET', .28, 2.965, 4.12, 5.13, .82, C.navy, '#fff0c8', 'x');
    }
    function solar(b, cells) {
      for (const [x, y] of cells) {
        b(x + .42, y + .42, 2, .16, .16, .25, '#6a7383');
        b(x + .04, y + .04, 2.25, .92, .92, .1, '#c6ccd1');
        b(x + .1, y + .1, 2.35, .8, .8, .04, y % 2 ? '#2c4f8f' : '#3a63a8');
        b(x + .48, y + .1, 2.39, .04, .8, .01, '#7ea1d6');
      }
    }
    // 26.10.2026 the user: a grander fountain in the middle of the island — an eight-sided basin with lights under
    // the water, two tiers with water sheeting off the middle bowl, a jet on top and four arcs from the basin's corners
    function fountain(b, dusk) {
      const cx = 23, cy = 21;
      const [stone, dark, cap] = dusk ? ['#e8ad35', '#9c601d', '#ffe184'] : ['#d8cdb6', '#bfb197', '#efe6d2'];
      const wave = (k, a = '#8fdeee', c = '#62c6de') => t => (Math.sin(t * 2.6 + k) > 0 ? a : c);
      const flick = (k, a, c = null) => t => (Math.sin(t * 6 + k) > -.25 ? a : c);
      b(20.6, 18, 2, 4.8, 6, .45, dark); b(20, 18.6, 2, 6, 4.8, .45, dark);
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) if (!((i === 0 || i === 4) && (j === 0 || j === 4)))
        b(20.5 + i, 18.5 + j, 2.45, 1, 1, .12, wave(i * .9 + j * .7), true);
      for (const [x, y] of [[21.2, 19.2], [24.55, 19.2], [21.2, 22.55], [24.55, 22.55]]) b(x, y, 2.5, .25, .25, .08, t => (Math.sin(t * 1.5 + x) > 0 ? '#fff3c4' : '#ffd98a'), true);
      b(20.6, 18, 2.45, 4.8, .4, .38, stone); b(20.6, 23.6, 2.45, 4.8, .4, .38, stone); b(20, 18.6, 2.45, .4, 4.8, .38, stone); b(25.6, 18.6, 2.45, .4, 4.8, .38, stone);
      b(20.55, 17.95, 2.83, 4.9, .5, .1, cap); b(20.55, 23.55, 2.83, 4.9, .5, .1, cap); b(19.95, 18.55, 2.83, .5, 4.9, .1, cap); b(25.55, 18.55, 2.83, .5, 4.9, .1, cap);
      for (const [x, y] of [[20.15, 18.15], [25.25, 18.15], [20.15, 23.25], [25.25, 23.25]]) { b(x, y, 2, .6, .6, 1.05, stone); b(x - .05, y - .05, 3.05, .7, .7, .12, cap); b(x + .2, y + .2, 3.17, .2, .2, .12, '#ffd98a', true); }
      // the lower tier: a pedestal, a wide bowl and water sheeting off its four sides
      b(cx - .6, cy - .6, 2.45, 1.2, 1.2, 1.4, stone); b(cx - .75, cy - .75, 2.45, 1.5, 1.5, .25, dark);
      b(cx - 1.5, cy - 1.5, 3.85, 3, 3, .3, stone); b(cx - 1.55, cy - 1.55, 4.15, 3.1, 3.1, .08, cap);
      b(cx - 1.3, cy - 1.3, 4.18, 2.6, 2.6, .06, wave(1.3), true);
      for (const [x, y, w, d] of [[cx - 1.62, cy - 1.1, .06, 2.2], [cx + 1.56, cy - 1.1, .06, 2.2], [cx - 1.1, cy - 1.62, 2.2, .06], [cx - 1.1, cy + 1.56, 2.2, .06]])
        b(x, y, 2.57, w, d, 1.28, t => (Math.sin(t * 5 + x + y) > 0 ? '#c9f4fb' : '#98e1ee'), true);
      // the upper tier and its jet
      b(cx - .3, cy - .3, 4.24, .6, .6, .85, cap); b(cx - .85, cy - .85, 5.05, 1.7, 1.7, .22, stone);
      b(cx - .7, cy - .7, 5.27, 1.4, 1.4, .05, wave(2.1), true);
      b(cx - .11, cy - .11, 5.32, .22, .22, 1.25, t => (Math.sin(t * 7) > 0 ? '#eafcff' : '#bff3fa'), true);
      for (const [dx, dy] of [[-.35, 0], [.25, 0], [0, -.35], [0, .25]]) b(cx + dx - .05, cy + dy - .05, 6.45 + Math.abs(dx + dy) * .3, .14, .14, .14, flick(dx * 9 + dy * 5, '#eafcff'), true);
      // four arcs from the corner posts into the lower bowl
      for (const [x0, y0] of [[20.45, 18.45], [25.55, 18.45], [20.45, 23.55], [25.55, 23.55]]) for (let k = 1; k <= 5; k++) {
        const f = k / 6, x = x0 + (cx - x0) * f * .7, y = y0 + (cy - y0) * f * .7, z = 3.2 + Math.sin(f * Math.PI) * 1.6;
        b(x - .07, y - .07, z, .14, .14, .14, flick(k * 1.3 + x0, '#dff8fd'), true);
      }
    }
    function mailbox(b) {
      b(18.35, 16.35, 2, .3, .3, 1, C.greyD); b(18.05, 16.1, 3, .9, .8, 1.4, P.coral); b(18, 16.05, 4.4, 1, .9, .3, P.coralDark); b(18.25, 16.92, 3.95, .5, .02, .1, C.navy);
    }
    // Two posts frame the panel (never pass through it); one straight beam caps both.
    function board(b) {
      b(25.15, 15.25, 2, .3, .3, 4.15, P.woodDark); b(28.55, 15.25, 2, .3, .3, 4.15, P.woodDark);
      b(25.45, 15.28, 3.95, 3.1, .24, 2, P.wood);
      b(25.6, 15.52, 4.1, 2.8, .03, 1.7, '#f3e6c8');
      b(25.8, 15.55, 4.75, .6, .02, .7, P.coral); b(26.75, 15.55, 4.5, .7, .02, .6, C.amber); b(27.75, 15.55, 4.85, .5, .02, .55, C.mint);
      b(24.95, 15.1, 6.15, 4.1, .6, .2, P.woodDark);
    }
    /* M7.2 the east islet: the android factory (a brick works with a saw-tooth roof, a chimney and a robot on the
     * gantry over its door) and the camp (a fenced yard with tents where the built robots wait in rows). */
    function factory(b) {
      b(52, 8, 2, 10, 8, .5, '#4a3a33');
      b(52.1, 8.1, 2.5, 9.8, 7.8, 4.2, '#a95c47');
      for (let z = 2.9; z < 6.6; z += .7) { b(52.1, 15.92, z, 9.8, .04, .08, '#8c4a3a'); b(61.92, 8.1, z, .04, 7.8, .08, '#8c4a3a'); }
      for (const x of [53, 59.6]) { b(x, 15.93, 3.4, 1.6, .04, 1.4, '#3a4352'); b(x + .1, 15.96, 3.5, 1.4, .02, 1.2, C.amberL, true); }
      for (const y of [9.2, 12.4]) { b(61.93, y, 3.4, .04, 2, 1.4, '#3a4352'); b(61.96, y + .1, 3.5, .02, 1.8, 1.2, C.amberL, true); }
      // the roll-up door and a gantry with a robot hanging off it, blinking
      b(55.4, 15.92, 2.5, 2.4, .1, 2.8, '#5c6573'); for (let z = 2.7; z < 5.2; z += .35) b(55.45, 16.02, z, 2.3, .03, .1, '#454e5d');
      b(55.1, 15.9, 5.3, 3, .5, .25, C.amber); b(56.3, 16.2, 4.6, .6, .5, .7, '#c47a46'); b(56.4, 16.7, 5.0, .4, .02, .2, '#2b2b33'); b(56.45, 16.72, 5.05, .1, .01, .1, '#ffd36b', true); b(56.75, 16.72, 5.05, .1, .01, .1, '#ffd36b', true);
      // the saw-tooth roof with glass on its steep faces
      for (let y = 8; y < 16; y += 2) { b(52, y, 6.7, 10, 2, .3, '#5c4038'); b(52, y + 1.6, 7, 10, .4, .9, '#9fd3e0'); b(52, y, 7, 10, 1.6, .5, '#6b4a3e'); }
      b(52.6, 8.5, 6.9, 1.2, 1.2, 4.4, '#7a4a38'); b(52.5, 8.4, 11.3, 1.4, 1.4, .3, '#3a2f2c'); b(52.8, 8.7, 11.6, .8, .8, .2, t => (Math.sin(t * 2) > 0 ? '#9aa5b1' : '#c9d1d9'), true);
      b(57, 12, 7.7, 3, 2, .9, '#3a4352'); b(57.2, 13.98, 7.9, 2.6, .04, .5, C.mint, true);
    }
    function camp(b, t) {
      // low fence with the gate on the road side, sand floor, two tents, a flag and robots standing in rows
      b(53.1, 24.1, 2, 9.8, 6.8, .06, '#e2c98f');
      const rail = (x, y, w, d) => { b(x, y, 2.4, w, d, .1, '#c9874f'); b(x, y, 2.75, w, d, .1, '#c9874f'); };
      rail(53, 24, 4, .12); rail(60, 24, 4, .12); rail(53, 30.88, 11, .12); rail(53, 24, .12, 7); rail(63.88, 24, .12, 7);
      for (let x = 53; x <= 64; x += 1.1) { b(x, 24, 2, .16, .16, 1, '#7a4a38'); b(x, 30.84, 2, .16, .16, 1, '#7a4a38'); }
      for (let y = 25.1; y < 31; y += 1.1) { b(53, y, 2, .16, .16, 1, '#7a4a38'); b(63.84, y, 2, .16, .16, 1, '#7a4a38'); }
      for (const [x, c] of [[54, '#c4554a'], [60.6, '#2f8a83']]) { b(x, 25, 2.06, 2.6, 2.2, .9, c); b(x + .3, 25.2, 2.96, 2, 1.8, .6, c); b(x + .7, 25.4, 3.56, 1.2, 1.4, .4, c); b(x + 1, 27.18, 2.06, .6, .04, .8, '#2b2b33'); }
      b(58.4, 25.2, 2, .14, .14, 4, '#7d8691'); b(58.54, 25.2, 5.3, 1.1, .06, .65, t => (Math.sin(t * 3) > 0 ? C.coral : '#d4604f'));
      // the army: rows of little robots in the colours of their levels
      const bot = (x, y, c, e) => { b(x, y, 2.06, .5, .44, .5, c); b(x - .04, y - .04, 2.56, .58, .52, .44, c); b(x + .06, y + .44, 2.66, .38, .02, .2, '#2b2b33'); b(x + .1, y + .46, 2.7, .08, .01, .08, e, true); b(x + .3, y + .46, 2.7, .08, .01, .08, e, true); b(x + .22, y + .18, 3, .06, .06, .22, '#7d8691'); };
      const tints = [['#c47a46', '#ffd36b'], ['#c9d1d9', '#7fe0d0'], ['#f2c14e', '#7fe0d0'], ['#3b3f4d', '#c3b9ff']];
      for (let r = 0; r < 3; r++) for (let k = 0; k < 6; k++) { const [c, e] = tints[(r + k) % 7 === 0 ? 3 : (r * 6 + k) % 9 === 4 ? 2 : (r + k) % 4 === 1 ? 1 : 0]; bot(54.4 + k * 1.4, 28 + r * .9, c, e); }
    }
    /* The permafrost base lot before the purchase: a snowed-over pad behind survey stakes, a few ice blocks and its
     * name board. */
    function frostLot(b) {
      b(42.1, 25.1, 2, 7.8, 5.8, .08, '#e8f3f7');
      for (const [x, y, w, d] of [[43, 27, 2.4, 1.6], [46.2, 26.2, 1.8, 1.2], [47, 28.6, 2, 1.5], [43.6, 29.2, 1.4, .9]]) b(x, y, 2.08, w, d, .04, '#cfe6ee');
      for (const [x, y, h] of [[44.2, 28.4, .5], [44.75, 28.5, .35], [48.3, 27.1, .45]]) { b(x, y, 2.08, .5, .5, h, '#b9dceb'); b(x + .06, y + .06, 2.08 + h, .38, .38, .03, '#eef8fb'); }
      for (const [x, y] of [[42.05, 25.05], [49.75, 25.05], [42.05, 30.75], [49.75, 30.75]]) { b(x, y, 2, .2, .2, 1.3, '#7a4a38'); b(x + .2, y, 2.95, .55, .04, .32, '#e8a33d'); }
      for (const x of [42.25, 49.95]) b(x - .2, 25.1, 2.6, .05, 5.8, .04, '#e8a33d');
      for (const y of [25.1, 30.85]) b(42.25, y, 2.6, 7.5, .04, .04, '#e8a33d');
      b(43.4, 25.3, 2, .16, .16, 1.9, '#5c6573'); b(48.44, 25.3, 2, .16, .16, 1.9, '#5c6573');
      sign(b, 'PERMAFROST BASE', 43.2, 25.46, 3.1, 5.6, .8, '#3f7fa8', '#eef8fb');
    }
    /* M13 · the three permafrost base looks the user chose on 24.10.2026 (assets/concepts/frost-base-2026-10-24): the
     * polar station, the snow island and the ice bunker, each with turning wind turbines; racks: one flag per built
     * rack (true: it has GPUs and blinks bright), drawn in the order they were built. */
    const snow = '#eef5f8', snowS = '#dbe9ef';
    const frostBlink = (seed, a, b2, p = .55) => t => (Math.sin(t * (2 + seed % 3) + seed * 1.7) > -p ? a : b2);

    // the snowed pad on the 8×6 lot every look stands on
    function frostPad(b, drifts) {
      b(42.1, 25.1, 2, 7.8, 5.8, .1, snow);
      for (const [x, y, w, d, h] of drifts) { b(x, y, 2.1, w, d, h, snowS); b(x + .12, y + .1, 2.1 + h, w - .24, d - .2, .05, snow); }
    }
    // a wind turbine: the tower, the nacelle and three blades turning in the plane facing the camera (four frames of 30°)
    function frostTurbine(b, x, y, z0, H) {
      b(x, y, z0, .22, .22, H, '#e9eef2'); b(x + .04, y + .04, z0, .14, .14, .3, '#b6c0ca');
      const hz = z0 + H; b(x - .12, y - .3, hz - .12, .46, .66, .34, '#f7f9fb'); b(x + .03, y + .36, hz - .02, .16, .08, .16, '#c9d1d9');
      const cx = x + .11, cz = hz + .06, yy = y + .44;
      for (let f = 0; f < 4; f++) for (let k = 0; k < 3; k++) {
        const ang = f * Math.PI / 6 + k * 2 * Math.PI / 3;
        for (let r = .2; r < 1.6; r += .1) { const s = r > 1.25 ? .13 : .19; b(cx + Math.cos(ang) * r - s / 2, yy, cz + Math.sin(ang) * r - s / 2, s, .05, s, t => (Math.floor(t * 6) % 4 === f ? '#fbfdff' : null)); }
      }
    }
    // a rack seen from the front: case, three LED rows that flicker (brighter with GPUs)
    function frostRack(b, x, y, z, body, led, k, on) {
      b(x, y, z, .62, .5, 1, body); b(x - .02, y - .02, z + 1, .66, .54, .06, '#2b3240');
      for (let r = 0; r < 3; r++) b(x + .08, y + .5, z + .2 + r * .27, .46, .03, .08, on ? frostBlink(k * 3 + r, led, '#3a4f5c') : frostBlink(k * 3 + r, '#56707c', '#3a4f5c', -.6), true);
    }

    function frostStation(b, racks) {
      frostPad(b, [[42.3, 30.2, 2.4, .7, .15], [47.8, 30.1, 2, .8, .2]]);
      const O = '#e46b3a';
      const mod = (x, y, w, d, h, wins) => {
        for (const [px, py] of [[x + .2, y + .2], [x + w - .4, y + .2], [x + .2, y + d - .4], [x + w - .4, y + d - .4]]) b(px, py, 2.1, .2, .2, .7, '#5c6573');
        b(x, y, 2.8, w, d, h, '#f4f1ea');
        b(x, y + d - .01, 2.8 + h - .5, w, .03, .24, O); b(x + w - .01, y, 2.8 + h - .5, .03, d, .24, O);
        b(x - .06, y - .06, 2.8 + h, w + .12, d + .12, .14, '#dfe5ea'); b(x + .2, y + .2, 2.94 + h, w - .4, d - .4, .1, snow);
        for (let i = 0; i < wins; i++) { b(x + .35 + i * .95, y + d, 3.15, .55, .03, .45, '#3a4a5c'); b(x + .4 + i * .95, y + d + .01, 3.2, .45, .03, .35, frostBlink(i + x, '#ffd36b', '#f2c14e', .9), true); }
        b(x + w, y + .4, 3.15, .03, .5, .45, '#3a4a5c');
      };
      mod(42.6, 25.4, 3.7, 2.4, 1.6, 3); mod(47.0, 25.7, 2.5, 2, 1.4, 2);
      b(46.3, 26.3, 3.25, .7, .7, .6, '#c9d1d9'); b(46.3, 27, 3.4, .7, .02, .3, '#aab4be');
      b(44.3, 27.8, 2.1, .7, .9, .7, '#8a96a3'); for (let k = 0; k < 4; k++) b(44.3, 27.8 + k * .22, 2.1 + k * .17, .7, .22, .06, '#5c6573');
      // the radio mast with its red light
      const mx = 49.1, my = 28.6; for (const [dx, dy] of [[0, 0], [.4, 0], [0, .4], [.4, .4]]) b(mx + dx, my + dy, 2.1, .08, .08, 5.4, '#3a4a5c');
      for (let z = 2.6; z < 7.4; z += .8) { b(mx, my + .4, z, .48, .04, .05, '#3a4a5c'); b(mx + .4, my, z, .04, .48, .05, '#3a4a5c'); }
      b(mx + .1, my + .45, 6.4, .3, .1, .5, '#e9eef2'); b(mx + .14, my + .14, 7.5, .2, .2, .2, t => (Math.sin(t * 3) > 0 ? '#ff5a4a' : '#7a2a24'), true);
      frostTurbine(b, 42.35, 25.15, 2.1, 5.4); frostTurbine(b, 49.55, 25.2, 2.1, 5);
      // the deck in front with one row of racks
      b(42.5, 29.25, 2.1, 6.4, 1.1, .1, '#8a96a3');
      racks.forEach((on, i) => frostRack(b, 42.62 + i * .8, 29.35, 2.2, '#3a4352', '#8ff0d6', i, on));
      b(43.0, 27.8, 3.75, 2.6, .06, .1, '#3a4a5c'); sign(b, 'POLAR STATION', 43.1, 27.86, 3.62, 2.4, .3, '#3a4a5c', '#fff8ee');
    }

    function frostFir(b, x, y, s) {
      b(x + .35, y + .35, 2.1, .3, .3, .5, '#6b4a3e');
      for (let k = 0; k < 3; k++) { const w = (1.5 - k * .42) * s, c = x + .5 - w / 2, d = y + .5 - w / 2, z = 2.5 + k * .55 * s;
        b(c, d, z, w, w, .5 * s, k % 2 ? '#2a6355' : '#2f6f5e'); b(c + .08, d + .08, z + .5 * s, w - .16, w - .16, .07, '#f4f8fa'); }
    }
    function frostIsland(b, racks) {
      frostPad(b, [[42.2, 25.2, 1.8, 1.6, .35], [48.2, 29.9, 1.6, .9, .2], [45.4, 25.15, 1.4, .6, .2]]);
      const W = '#8a5a3b', WD = '#6e4630', x = 44.3, y = 25.7, w = 3.9, d = 2.5, z0 = 3.9;
      b(x, y, 2.1, w, d, 1.8, W);
      for (let z = 2.3; z < 3.9; z += .3) { b(x, y + d, z, w, .03, .05, WD); b(x + w, y, z, .03, d, .05, WD); }
      for (const [cx, cy] of [[x, y + d], [x + w - .2, y + d]]) b(cx - .05, cy - .2, 2.1, .25, .25, 1.85, WD);
      b(x + 1.7, y + d, 2.1, .6, .04, 1.2, '#5a3a28'); b(x + 2.15, y + d + .02, 2.7, .08, .02, .08, '#ffd36b', true);
      for (const wx of [x + .4, x + 2.7]) { b(wx, y + d, 2.75, .7, .03, .6, WD); b(wx + .07, y + d + .01, 2.82, .56, .03, .46, frostBlink(wx * 3, '#ffd36b', '#ffc23d', .95), true); b(wx + .33, y + d + .02, 2.82, .04, .02, .46, WD); }
      b(x + w, y + .7, 2.75, .03, .7, .6, WD); b(x + w + .01, y + .77, 2.82, .03, .56, .46, '#ffd36b', true);
      // a stepped gable of snow along the ridge, the eaves in wood
      b(x - .2, y - .2, z0, w + .4, d + .4, .1, WD);
      for (let k = 0; k < 4; k++) b(x - .2, y - .2 + k * .32, z0 + .1 + k * .26, w + .4, d + .4 - k * .64, .26, k % 2 ? snow : '#f4f8fa');
      b(x + 3, y + .4, z0, .4, .4, 1.5, '#7d8691'); b(x + 2.96, y + .36, z0 + 1.5, .48, .48, .1, '#5c6573');
      for (let k = 0; k < 3; k++) b(x + 3.05 - k * .1, y + .45, z0 + 1.75 + k * .45, .3 + k * .1, .3 + k * .1, .3, t => (Math.floor(t * 2.5 + k) % 3 !== 2 ? '#e4e9ee' : null));
      frostFir(b, 42.25, 25.2, 1.05); frostFir(b, 48.55, 26.75, 1.15); frostFir(b, 42.4, 27.3, .8);
      frostTurbine(b, 49.45, 25.25, 2.1, 4.6);
      // the lean-to with the racks under it
      for (const px of [42.6, 49.2]) b(px, 29.75, 2.1, .14, .14, 1.55, WD);
      b(42.4, 28.9, 3.65, 7.1, 1.0, .1, W); b(42.5, 28.95, 3.75, 6.9, .9, .08, snow);
      racks.forEach((on, i) => frostRack(b, 42.85 + i * .8, 29.3, 2.2, '#4a3a33', '#ffd36b', i, on));
      b(43.4, 28.2, 2.1, .1, .1, 1.05, WD); sign(b, 'DATA HUT', 42.95, 28.25, 2.85, 1.1, .32, '#fbf3e3', WD);
    }

    function frostBunker(b, racks) {
      frostPad(b, [[42.2, 30.1, 1.6, .8, .15], [48.4, 30.2, 1.4, .7, .15]]);
      const ice = ['#cfe8f2', '#b9dceb', '#a6d2e6', '#c3e2ef'], fy = 28.1;
      // the cliff: columns of ice of uneven height with snow on top, a front step lower than the back
      const cols = [4.2, 4.6, 3.9, 4.4, 4.8, 4.1, 4.5, 4.0];
      cols.forEach((h, i) => { b(42.1 + i * .975, 25.1, 2.1, .975, 1.6, h + .6, ice[(i + 1) % 4]); b(42.1 + i * .975, 25.1, 2.7 + h, .975, 1.6, .12, snow);
        b(42.1 + i * .975, 26.7, 2.1, .975, fy - 26.7, h - .9 + (i % 3) * .25, ice[i % 4]); b(42.15 + i * .975, 26.75, 1.2 + h + (i % 3) * .25, .9, fy - 26.8, .1, snow); });
      // the blast door, its frame, hazard stripes and a cyan lamp
      b(45.15, fy, 2.1, 1.8, .14, 2.05, '#2d3846'); b(45.32, fy + .1, 2.1, 1.46, .08, 1.75, '#4a5566');
      b(46.03, fy + .17, 2.15, .04, .02, 1.65, '#2d3846');
      for (let k = 0; k < 6; k++) b(45.32 + k * .245, fy + .19, 2.12, .12, .02, .2, '#ffc23d');
      b(45.32, fy + .19, 3.62, 1.46, .02, .1, '#ffc23d');
      b(45.85, fy + .14, 4.2, .3, .1, .14, t => (Math.sin(t * 2) > -.4 ? '#7fe0ff' : '#4c86a8'), true);
      b(45.2, fy + .14, 2.1, 1.7, 1.2, .03, '#e6f4fa');
      // racks frozen into the face: two columns either side of the door, two rows high
      const slots = [[42.45, 2.25], [43.55, 2.25], [47.45, 2.25], [48.55, 2.25], [42.45, 3.45], [43.55, 3.45], [47.45, 3.45], [48.55, 3.45]];
      slots.forEach(([x, z], i) => { b(x - .1, fy, z - .08, 1, .05, 1.14, '#e6f6fc');
        if (i >= racks.length) { b(x, fy + .02, z, .8, .05, .98, '#9ccbe0'); return; }
        b(x, fy + .02, z, .8, .08, .98, '#22303e');
        for (let r = 0; r < 3; r++) b(x + .1, fy + .1, z + .18 + r * .27, .6, .02, .08, racks[i] ? frostBlink(i * 3 + r, '#7fe0ff', '#2f5f78') : frostBlink(i * 3 + r, '#4f8aa3', '#2f5f78', -.6), true);
        if (z < 3) b(x, fy + .1, 2.11, .8, .45, .02, '#bfeefa', true); });
      for (const [x, y, h] of [[43.2, 29.6, .6], [48.7, 29.3, .45], [44.4, 30.2, .35]]) { b(x, y, 2.1, .35, .35, h, '#a6d2e6'); b(x + .05, y + .05, 2.1 + h, .25, .25, h * .6, '#cfe8f2'); }
      frostTurbine(b, 42.5, 25.3, 7.3, 3.4); frostTurbine(b, 49.2, 25.35, 7.5, 3.2);
      sign(b, 'ICE BUNKER', 45.0, fy + .15, 4.55, 2.1, .34, '#4c86a8', '#eef8fb');
    }

    const FROST_LOOK = { station: { h: 8.2, draw: frostStation }, island: { h: 6.3, draw: frostIsland }, bunker: { h: 11, draw: frostBunker } };
    function boat(b, { x, y }) {
      b(x + .1, y + .3, 0, 2.8, 4.4, .9, '#fbf6ec'); b(x + .05, y + .25, .55, 2.9, 4.5, .18, P.teal);
      b(x + .4, y + .7, .9, 2.2, 3.6, .12, P.wood);
      b(x + .6, y + 1.4, 1.02, 1.8, 1.6, 1, '#fbf6ec'); b(x + .5, y + 1.3, 2.02, 2, 1.8, .15, P.teal); b(x + .9, y + 3.0, 1.4, 1.2, .02, .4, '#376675');
      b(x + 1.35, y + 3.3, 1.02, .3, .3, 3.8, P.woodDark); b(x + 1.65, y + 3.35, 4.2, .9, .05, .6, P.coral);
    }
    function lamp(b, x, y, lights) {
      b(x + .38, y + .38, 2, .24, .24, 2.4, '#4a5260');
      b(x + .22, y + .22, 4.4, .56, .56, .5, lights ? t => Math.sin(t + x + y) > 0 ? C.mint : C.lilacL : C.amberL, true);
      b(x + .15, y + .15, 4.9, .7, .7, .14, C.navy);
    }
    function tree(b, x, y, big, lc) {
      const z0 = big ? 3.9 : 3.3, cw = big ? 2.5 : 2, cx = x + .5, cy = y + .5, light = { '#62b05b': '#77c26c', '#55a257': '#69b66a', '#71bd61': '#86cc73', '#4a9553': '#5ea866' }[lc] || lc;
      // the trunk ends at the crown, which sits high enough to show it
      b(x + .3, y + .3, 2, .4, .4, z0 - 2, C.trunk);
      b(cx - cw / 2, cy - cw / 2, z0, cw, cw, 1.2, lc);
      b(cx - cw * .37, cy - cw * .37, z0 + 1.2, cw * .74, cw * .74, .85, light);
      b(cx - cw * .23, cy - cw * .23, z0 + 2.05, cw * .46, cw * .46, .5, lc);
    }

    DV.campusArt = {
      palette: P,
      // tier: the player's room (DV.ROOMS index) the lab building shows; name: the name on its sign;
      // frost: null (the empty lot before the purchase) or { look: station | island | bunker, racks: [has GPUs, …] }
      build(old, Scene, tier = 0, name = '', frost = null, plaque = '', lights = false) {
        const s = new Scene(), T = old.terrain, { W, D, land, isP, bridge, ice, dock: K } = T, b = (...a) => s.cuboid(...a);
        // walking stays exactly the voxel island's: z1 ground, z2 obstacles
        for (const v of old.v.values()) if (v.z === 1 || v.z === 2) { s.set(v.x, v.y, v.z, C.navy); s.v.get(s.k(v.x, v.y, v.z)).collisionOnly = true; }
        const ground = (x, y) => x >= 0 && y >= 0 && x < W && y < D && land(x, y) <= .9, sand = (x, y) => x >= 0 && y >= 0 && x < W && y < D && land(x, y) > .9 && land(x, y) <= 1;
        const dock = (x, y) => (x === K.x || x === K.x + 1) && y >= K.y0 && y < K.y1 && land(x, y) > .9;
        const terrain = group(s, [], () => {
          b(-1, -1, -1, W + 2, D + 2, .96, P.water);
          for (let y = 0; y < D; y++) runs(0, W - 1, y, (x, Y) => !sand(x, Y) && !ground(x, Y) && land(x, Y) < 1.09, (x, n) => b(x, y, -.04, n, 1, .02, P.shallow));
          // surf: foam that comes and goes on the shallows along every beach
          for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) if (!sand(x, y) && !ground(x, y) && land(x, y) < 1.06 && DV.hash(x, y, 12) > .45)
            b(x + .1, y + .1, -.03, .8, .8, .01, t => (Math.sin(t * 1.4 + x * .7 + y * .45) > .55 ? '#e3f7fb' : null), true);
          for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) if (land(x, y) > 1.12 && DV.hash(x, y, 11) > .955)
            b(x + .2, y + .3, -.03, .6, .4, .01, t => (Math.sin(t * 1.7 + x * .8 + y * .5) > .4 ? P.glint : null), true);
          for (let y = 0; y < D; y++) runs(0, W - 1, y, (x, Y) => sand(x, Y) && !dock(x, Y) && !bridge(x, Y), (x, n) => b(x, y, 0, n, 1, 1, ice(x, y) ? '#cfe6ee' : P.sand));
          for (let y = 0; y < D; y++) {
            runs(0, W - 1, y, ground, (x, n) => b(x, y, 0, n, 1, .55, P.dirt));
            // broad two-tone lawn patches instead of per-cube noise
            runs(0, W - 1, y, (x, Y) => ground(x, Y) && ice(x, Y) && !isP(x, Y), (x, n) => b(x, y, .55, n, 1, 1.45, (x + y) % 3 ? '#eef5f8' : '#e3eff4'));
            runs(0, W - 1, y, (x, Y) => ground(x, Y) && !ice(x, Y) && !isP(x, Y), (x, n) => {
              for (let a = x; a < x + n;) { const tone = DV.hash(a >> 2, y >> 2, 4) > .5 ? 1 : 0; let e = a; while (e + 1 < x + n && (DV.hash((e + 1) >> 2, y >> 2, 4) > .5 ? 1 : 0) === tone) e++; b(a, y, .55, e - a + 1, 1, 1.45, P.grass[tone]); a = e + 1; }
            });
            runs(0, W - 1, y, (x, Y) => ground(x, Y) && isP(x, Y), (x, n) => { b(x, y, .55, n, 1, 1.45, P.pathEdge); b(x, y + .06, 2, n, .88, .04, P.path); });
          }
          for (let y = K.y0; y < K.y1; y++) for (let x = K.x; x <= K.x + 1; x++) if (dock(x, y)) b(x, y + .04, .55, 1, .92, .3, y % 2 ? P.wood : P.woodDark);
          b(K.x + .1, K.y1 - .4, -1, .3, .3, 1.9, P.woodDark); b(K.x + 1.6, K.y1 - .4, -1, .3, .3, 1.9, P.woodDark);
          // the bridges: a plank deck level with the lawn, rails on posts standing in the water
          // the glacier's is ice: pale blocks, frosted rails and clear ice pillars
          for (const [bx, ys, deck, rail] of [[ARENA.x, [OY + 10, D], [P.wood, P.woodDark], P.woodDark], [GLACIER.x, [0, OY + 10], ['#dff0f6', '#c4e3ee'], '#9fd0e3']]) {
            const span = []; for (let y = ys[0]; y < ys[1]; y++) if (bridge(bx, y)) span.push(y);
            if (!span.length) continue;
            const y0 = span[0], n = span.length, x0 = bx - 1;
            for (const y of span) b(x0, y + .04, 1.5, 2, .92, .5, deck[y % 2]);
            for (const rx of [x0 - .08, x0 + 1.94]) {
              b(rx, y0, 2.6, .14, n, .12, rail);
              for (let y = y0; y <= y0 + n; y += 2) b(rx, Math.min(y, y0 + n - .14), -1, .14, .14, 3.6, rail);
            }
          }
        });
        const items = [];
        // pick: the campus spot a click on any of the item's prisms opens
        // o: the [dx, dy] a building's art is moved by on top of OY; null for art already in island coordinates
        const item = (box, draw, pick, o = [0, 0]) => {
          const dx = o ? o[0] : 0, dy = o ? o[1] + OY : 0, sb = dx || dy ? (x, y, ...a) => b(x + dx, y + dy, ...a) : b;
          const parts = group(s, [], () => draw(sb)); if (pick) for (const p of parts) p.pick = pick; items.push({ ...box, x: box.x + dx, y: box.y + dy, cuboid: true, parts });
        };
        // the invisible tower bounds keep the island's frame the same size for every tier
        let lab0 = null;
        item({ x: 4.9, y: 4.9, z: 2, w: 12.2, d: 11.1, h: 9 }, b => { lab0 = lab(b, tier, name); b(6.3, 5.7, 2, 9.2, 7.2, 8.42, null); }, 'lab', SHIFT.lab);
        if (plaque) item({ x: 5.8, y: 16.2, z: 2, w: 2.4, d: .22, h: 1.5 }, b => {
          b(6.02, 16.2, 2, .18, .18, 1.24, C.navy);
          b(7.8, 16.2, 2, .18, .18, 1.24, C.navy);
          sign(b, plaque, 5.8, 16.38, 2.94, 2.4, .56, C.navy, C.amberL);
        }, null, SHIFT.lab);
        item({ x: 27.9, y: 5.9, z: 2, w: 9.4, d: 8.4, h: 5.8 }, shop, 'shop', SHIFT.shop);
        item({ x: ARENA.x - 6, y: ARENA.y - 6, z: 2, w: 13, d: 13, h: 6.3 }, arena, 'arena');
        item({ x: 6.9, y: 24.9, z: 2, w: 10, d: 7.2, h: 5 }, warehouse, 'warehouse', SHIFT.warehouse);
        if (old.meta.spots.market) {
          const [x, y, z, w, d, h] = old.meta.spots.market.box;
          item({ x, y, z, w, d, h }, market, 'market', null);
        }
        const panels = []; for (const v of old.v.values()) if (v.z === 2 && v.x >= 48 && v.x <= 52 && v.y - OY >= 16 && v.y - OY <= 21) panels.push([v.x - 11, v.y - OY - 3]);
        item({ x: 37, y: 13, z: 2, w: 5, d: 6, h: .5 }, b => solar(b, panels), 'solar', SHIFT.solar);
        item({ x: 19.95, y: 17.95, z: 2, w: 6.1, d: 6.1, h: 4.8 }, b => fountain(b, lights), undefined, SHIFT.fountain);
        item({ x: 18, y: 16, z: 2, w: 1, d: 1, h: 2.7 }, mailbox, 'mailbox', SHIFT.mailbox);
        item({ x: 24.95, y: 15.1, z: 2, w: 4.1, d: .6, h: 4.35 }, board, 'board', SHIFT.board);
        item({ x: T.boat.x, y: T.boat.y, z: 0, w: 3, d: 5, h: 5 }, b => boat(b, T.boat), null, null);
        const F = frost && FROST_LOOK[frost.look];
        item({ x: 42, y: 25, z: 2, w: 8, d: 6, h: F ? F.h : 2 }, F ? b => F.draw(b, (frost.racks || []).slice(0, 8)) : frostLot, 'frost', [GLACIER.x - 46, GLACIER.y - 28]);
        item({ x: 52, y: 8, z: 2, w: 10, d: 8.7, h: 9.9 }, factory, 'factory', SHIFT.factory); item({ x: 53, y: 24, z: 2, w: 11, d: 7, h: 3.3 }, camp, 'camp', SHIFT.camp);
        for (const [x, y] of T.lamps) item({ x, y, z: 2, w: 1, d: 1, h: 3 }, b => lamp(b, x, y, lights), null, null);
        for (const t of T.trees) item({ x: t.x - .9, y: t.y - .9, z: 2, w: 2.8, d: 2.8, h: (t.big ? 4 : 3) + .3 }, b => tree(b, t.x, t.y, t.big, t.lc), null, null);
        // 26.10.2026 decor: rocks on the beaches, flower beds and bushes on the free lawn, firs and ice crystals on the
        // glacier, benches at the plaza's corners and banners at the arena gate; art only, walking is unchanged
        const busy = (x, y) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (old.v.has(old.k(x + i, y + j, 2)) || isP(x + i, y + j) || bridge(x + i, y + j)) return true; return false; };
        const bloom = ['#f2c14e', '#ec6a5a', '#c3b9ff', '#fbf6ec'];
        for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) {
          const h = DV.hash(x, y, 43);
          if (sand(x, y) && !dock(x, y) && !bridge(x, y)) {
            if (DV.hash(x, y, 41) > .9) item({ x, y, z: 1, w: 1, d: 1, h: .6 }, b => { b(x + .15, y + .25, 1, .7, .5, .35, '#a39e94'); b(x + .3, y + .35, 1.35, .4, .3, .2, '#bdb8ad'); }, null, null);
          } else if (!ground(x, y) || busy(x, y)) continue;
          else if (ice(x, y)) {
            if (h > .82) item({ x: x - .3, y: y - .3, z: 2, w: 1.6, d: 1.6, h: 2.2 }, b => frostFir(b, x, y, .8), null, null);
            else if (h > .68) item({ x, y, z: 2, w: 1, d: 1, h: 1.3 }, b => { b(x + .35, y + .35, 2, .3, .3, .9, '#bfe6f3', true); b(x + .42, y + .42, 2.9, .16, .16, .3, '#e6fbff', true); b(x + .15, y + .5, 2, .2, .2, .45, '#cfeef8', true); }, null, null);
          } else if (h > .93) item({ x, y, z: 2, w: 1, d: 1, h: .3 }, b => {
            b(x + .2, y + .2, 2, .6, .6, .12, '#5a9a4c');
            for (let k = 0; k < 3; k++) b(x + .25 + DV.hash(x, y, k) * .4, y + .25 + DV.hash(y, x, k) * .4, 2.12, .16, .16, .16, bloom[(DV.hash(x, y, 50 + k) * 4) | 0]);
          }, null, null);
          else if (h > .87) item({ x, y, z: 2, w: 1, d: 1, h: .7 }, b => { b(x + .15, y + .15, 2, .7, .7, .45, '#4f9b52'); b(x + .28, y + .28, 2.45, .44, .44, .25, '#62b05b'); }, null, null);
        }
        const bench = (x, y, back) => item({ x, y, z: 2, w: 1.6, d: .55, h: .8 }, b => {
          for (const lx of [x + .1, x + 1.38]) b(lx, y + .15, 2, .12, .3, .3, '#4a5260');
          b(x, y + .1, 2.3, 1.6, .45, .1, '#bb8b57'); b(x, back ? y + .45 : y, 2.4, 1.6, .1, .35, '#94683d');
        }, null, null);
        for (const x of [23.2, 30.2]) { bench(x, 32.1, false); bench(x, 41.35, true); }
        for (const x of [ARENA.x - 3.5, ARENA.x + 2.5]) { const y = ARENA.y + OY - 6.5; item({ x, y, z: 2, w: 1.1, d: .2, h: 3 }, b => {
          b(x, y, 2, .12, .12, 3, '#7d8691'); b(x + .12, y, 4.3, .9, .05, .6, t => (Math.sin(t * 3 + x) > 0 ? '#9a8cf2' : '#c3b9ff')); b(x + .3, y - .01, 4.5, .3, .02, .2, '#ffd36b', true);
        }, null, null); }
        // 26.10.2026 more decor, each piece only on free lawn/sand/ice (skipped otherwise): a vegetable garden with a
        // scarecrow, a picnic table, a windmill with beehives, a duck pond, crates and barrels, a signpost at the
        // crossroads, beach umbrellas and a sandcastle, a snowman on the glacier; grass tufts, shells, starfish and kelp
        const free = (x, y, w, d, kind = ground) => { for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) { const X = x + i, Y = y + j;
          if (!kind(X, Y) || isP(X, Y) || old.v.has(old.k(X, Y, 2)) || bridge(X, Y)) return false; } return true; };
        const put = (x, y, w, d, h, draw, kind) => { if (free(Math.floor(x), Math.floor(y), Math.ceil(w), Math.ceil(d), kind)) item({ x, y, z: kind === sand ? 1 : 2, w, d, h }, draw, null, null); };
        for (const gx of [6, 9, 12]) put(gx, 47, 2, 3, .5, b => {
          b(gx + .1, 47.1, 2, 1.8, 2.8, .18, '#7a5236'); b(gx, 47, 2, 2, .1, .3, '#94683d'); b(gx, 49.9, 2, 2, .1, .3, '#94683d');
          for (let r = 0; r < 4; r++) for (const cx of [gx + .35, gx + 1.2]) { const y = 47.35 + r * .65; b(cx, y, 2.18, .45, .35, .2, '#62b05b'); if ((gx + r) % 3 === 0) b(cx + .15, y + .1, 2.38, .14, .14, .1, '#e8873a'); }
        });
        put(15, 48, 1, 1, 2.6, b => { b(15.45, 48.45, 2, .1, .1, 2.2, '#94683d'); b(15.05, 48.45, 3.4, .9, .1, .1, '#94683d'); b(15.3, 48.4, 3, .4, .2, .7, '#3f7fa8');
          b(15.32, 48.38, 3.7, .36, .24, .36, '#efdcaa'); b(15.22, 48.3, 4.05, .56, .44, .1, '#c9874f'); b(15.35, 48.4, 4.15, .3, .24, .2, '#c9874f'); });
        put(19.5, 47.5, 2, 2, 3, b => { b(19.7, 48.1, 2.55, 1.6, .8, .1, '#bb8b57'); for (const [x, y] of [[19.8, 48.2], [21.1, 48.2], [19.8, 48.7], [21.1, 48.7]]) b(x, y, 2, .12, .12, .55, '#94683d');
          b(19.7, 47.65, 2.3, 1.6, .3, .08, '#bb8b57'); b(19.7, 49.05, 2.3, 1.6, .3, .08, '#bb8b57'); b(20.45, 48.45, 2.65, .1, .1, 1.9, '#d8cdb6');
          b(19.6, 47.8, 4.55, 1.8, 1.4, .12, '#ec6a5a'); b(20, 48.1, 4.67, 1, .8, .1, '#fbf6ec'); b(20.1, 48.3, 2.65, .3, .25, .2, '#ec6a5a'); });
        put(46, 29, 2, 2, 6, b => {
          b(46.2, 26.2, 2, 1.6, 1.6, 2.6, '#f5ebd6'); b(46.35, 26.35, 4.6, 1.3, 1.3, .9, '#f5ebd6'); b(46.1, 26.1, 5.5, 1.8, 1.8, .25, '#c4554a'); b(46.4, 26.4, 5.75, 1.2, 1.2, .3, '#c4554a');
          b(46.8, 27.78, 2, .45, .04, .8, '#6b4a33'); b(46.85, 27.78, 3.6, .3, .03, .3, '#ffd98a', true); b(46.9, 27.8, 4.95, .2, .2, .2, '#4a5260');
          // the sails: a + and an × take turns, which reads as turning at this size
          const A = c => t => (Math.floor(t * 2.2) % 2 ? null : c), B = c => t => (Math.floor(t * 2.2) % 2 ? c : null);
          for (const [c, w] of [['#8a5a3a', .22], ['#f5ebd6', .12]]) { const o = (.22 - w) / 2, y = c === '#8a5a3a' ? 28.3 : 28.25;
            b(45.1, y, 4.9 + o, 3.8, .05, w, A(c)); b(46.89 + o, y, 3.1, w, .05, 3.8, A(c));
            for (let k = -9; k <= 9; k++) if (k) { const q = k * .14; b(46.89 + q + o, y, 4.9 + q + o, w + .06, .05, w + .06, B(c)); b(46.89 + q + o, y, 4.9 - q + o, w + .06, .05, w + .06, B(c)); } }
          b(46.85, 28.2, 4.85, .3, .2, .3, '#4a5260');
        });
        for (const [x, y] of [[42, 30], [43.4, 30]]) put(x, y, 1, 1, 1.1, b => { b(x + .15, y + .15, 2, .7, .7, .15, '#94683d'); b(x + .2, y + .2, 2.15, .6, .6, .7, '#f2c14e'); b(x + .2, y + .2, 2.4, .6, .6, .06, '#c99a2e'); b(x + .1, y + .1, 2.85, .8, .8, .12, '#bb8b57'); b(x + .38, y + .79, 2.25, .24, .02, .1, '#4a3a33'); });
        put(48, 40, 4, 3, .6, b => { b(48.15, 40.15, 2, 3.7, 2.7, .06, '#9ad49a'); b(48.4, 40.4, 2.02, 3.2, 2.2, .06, '#5fb6cf'); b(48.7, 40.65, 2.04, 2.6, 1.7, .03, t => (Math.sin(t * 2) > 0 ? '#78c6dc' : '#6abfd6'), true);
          for (const [x, y] of [[48.2, 40.2], [48.3, 42.5], [51.5, 40.3], [51.6, 42.4]]) { b(x, y, 2, .12, .12, .6, '#5a8a3c'); b(x + .2, y + .1, 2, .1, .1, .45, '#6a9a44'); }
          for (const [x, y] of [[49.2, 41], [50.4, 41.6]]) { b(x, y, 2.05, .45, .3, .2, '#fbf6ec'); b(x + .3, y + .05, 2.2, .2, .2, .2, '#fbf6ec'); b(x + .48, y + .1, 2.27, .1, .1, .05, '#e8aa36'); } });
        for (const [x, y, k] of [[42, 46, 0], [43.2, 46.1, 1], [42.5, 46.9, 2], [13, 51, 1], [14, 51.3, 2]]) put(x, y, 1, 1, 1, b => k === 2
          ? (b(x + .2, y + .2, 2, .6, .6, .75, '#94683d'), b(x + .2, y + .2, 2.2, .6, .6, .06, '#4a5260'), b(x + .2, y + .2, 2.55, .6, .6, .06, '#4a5260'))
          : (b(x + .1, y + .1, 2, .8, .8, .7, k ? '#c9a46a' : '#bb8b57'), b(x + .1, y + .45, 2.32, .8, .06, .06, '#94683d'))) ;
        put(25, 42, 1, 1, 2.6, b => { b(25.45, 42.45, 2, .1, .1, 2.4, '#94683d'); b(25.5, 42.3, 3.8, 1.1, .05, .3, '#f3e6c8'); b(24.4, 42.6, 3.4, 1.1, .05, .3, '#f3e6c8'); b(25.5, 42.3, 3.1, .05, 1, .28, '#f3e6c8'); });
        for (const [x, y, c] of [[10, 53, '#ec6a5a'], [19, 53, '#169e98']]) put(x, y, 2, 1, 2.2, b => { b(x + .95, y + .45, 1, .1, .1, 1.8, '#d8cdb6'); b(x + .2, y - .2, 2.7, 1.6, 1.4, .1, c); b(x + .6, y + .1, 2.8, .8, .8, .08, '#fbf6ec');
          b(x + .1, y + .2, 1, .7, .9, .03, c); b(x + 1.15, y + .25, 1, .7, .9, .03, '#f2c14e'); }, sand);
        put(23, 53, 1, 1, .9, b => { b(23.1, 53.1, 1, .8, .8, .3, '#e3cf98'); b(23.25, 53.25, 1.3, .5, .5, .3, '#e3cf98'); b(23.35, 53.35, 1.6, .3, .3, .2, '#e3cf98'); b(23.45, 53.45, 1.8, .06, .06, .3, '#94683d'); b(23.51, 53.45, 2, .18, .02, .1, '#ec6a5a'); }, sand);
        for (const [x, y] of [[23, 12], [33, 11], [34, 8]]) put(x, y, 1, 1, 1.6, b => { b(x + .15, y + .15, 2, .7, .7, .6, '#f4f8fa'); b(x + .25, y + .25, 2.6, .5, .5, .45, '#f4f8fa'); b(x + .32, y + .32, 3.05, .36, .36, .3, '#f4f8fa');
          b(x + .42, y + .66, 3.2, .1, .1, .06, '#e8873a'); b(x + .27, y + .3, 3.35, .46, .4, .08, '#2a3142'); b(x + .34, y + .34, 3.43, .32, .3, .15, '#2a3142'); b(x + .25, y + .66, 2.5, .5, .06, .08, '#c4554a'); }, (X, Y) => ground(X, Y) && ice(X, Y));
        for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) { const h = DV.hash(x, y, 61);
          if (h < .9) continue;
          if (ground(x, y) && !ice(x, y) && free(x, y, 1, 1)) item({ x, y, z: 2, w: 1, d: 1, h: .3 }, b => { for (let k = 0; k < 3; k++) b(x + .2 + k * .22, y + .3 + DV.hash(x, k, y) * .3, 2, .08, .08, .2 + k % 2 * .1, k % 2 ? '#5a9a4c' : '#6aaa58'); }, null, null);
          else if (sand(x, y) && !dock(x, y) && !bridge(x, y) && h > .95) item({ x, y, z: 1, w: 1, d: 1, h: .1 }, b => h > .975 ? (b(x + .4, y + .35, 1, .3, .1, .04, '#e8873a'), b(x + .5, y + .25, 1, .1, .3, .04, '#e8873a')) : b(x + .3, y + .4, 1, .3, .25, .08, '#fbeee0'), null, null);
          else if (!sand(x, y) && !ground(x, y) && land(x, y) < 1.12 && h > .94) item({ x, y, z: -.04, w: 1, d: 1, h: .02 }, b => { b(x + .2, y + .3, -.035, .5, .12, .01, '#3f8a6a'); b(x + .45, y + .5, -.035, .12, .4, .01, '#4a9a72'); }, null, null);
        }
        // 26.10.2026 the sea round the island. The sea itself is a screen layer under the world, so the decor keeps to
        // the terrain's own shallows: a lighthouse and a palm on two sand cays, rocks in the surf, boats by the dock,
        // buoys marking the arena channel and ice floes by the glacier. Nothing goes below the surface (Z); art only.
        const Z = -.04, foam = k => t => (Math.sin(t * 1.8 + k) > -.4 ? '#e3f7fb' : '#c4ebf4');
        const sea = (x, y) => land(x | 0, y | 0) > 1.02;
        // the water an object floats in: a soft (cross-shaped) patch of shallows and a foam line round its hull
        const wet = (b, x, y, w, d) => {
          b(x - .5, y - .2, Z - .012, w + 1, d + .4, .006, P.shallow); b(x - .2, y - .5, Z - .011, w + .4, d + 1, .006, P.shallow);
          b(x - .1, y - .1, Z - .002, w + .2, d + .2, .004, foam(x + y));
        };
        item({ x: 46, y: 7.6, z: Z, w: 2.6, d: 2.6, h: 7.4 }, b => {
          b(46.2, 7.9, Z, 2.2, 2, .55, '#8d8a83'); b(46.5, 8.2, Z + .55, 1.7, 1.5, .4, '#a39e94'); b(45.9, 9.3, Z, .8, .6, .35, '#9a958c');
          for (let k = 0; k < 5; k++) { const w = 1.2 - k * .09, o = (1.2 - w) / 2; b(46.75 + o, 8.4 + o, Z + .95 + k, w, w, 1, k % 2 ? '#fbf6ec' : '#ec6a5a'); }
          b(46.8, 8.45, Z + 5.95, 1.1, 1.1, .15, '#2a3142');
          b(46.95, 8.6, Z + 6.1, .8, .8, .7, t => (Math.sin(t * 2.5) > 0 ? '#fff3c4' : '#ffd98a'), true);
          b(46.8, 8.45, Z + 6.8, 1.1, 1.1, .2, '#c4554a'); b(47.15, 8.8, Z + 7, .4, .4, .35, '#2a3142');
        }, null, null);
        item({ x: 49.2, y: 68.4, z: 1, w: 2.4, d: 2, h: 2.8 }, b => {
          for (let k = 0; k < 5; k++) b(50.1 + k * .09, 69.3, 1 + k * .45, .22, .22, .45, '#94683d');
          b(49.7, 69.25, 3.25, 1.6, .35, .12, '#55a257'); b(50.35, 68.55, 3.27, .35, 1.6, .12, '#62b05b'); b(50.4, 69.35, 3.1, .2, .2, .2, '#7a5236');
          b(49.3, 70.1, 1, .5, .4, .25, '#a39e94');
        }, null, null);
        // rocks in the surf just off every beach
        for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) { const L = land(x, y);
          if (L > 1.01 && L < 1.07 && !bridge(x, y) && !dock(x, y) && DV.hash(x, y, 47) > .93) item({ x, y, z: Z, w: 1, d: 1, h: .5 }, b => {
            b(x + .15, y + .2, Z, .7, .55, .32, '#8d8a83'); b(x + .3, y + .3, Z + .32, .4, .3, .16, '#a39e94'); b(x + .05, y + .1, Z - .002, .9, .75, .004, foam(x * y));
          }, null, null); }
        for (const [x, y, w, d] of [[15, 5, 1.8, 1.3], [17.5, 11, 1.3, 1], [37.5, 3, 1.6, 1.2], [38.5, 9, 1.1, .9], [13.5, 14, 1, .8]]) if (sea(x, y))
          item({ x, y, z: Z, w, d, h: .25 }, b => { wet(b, x, y, w, d); b(x, y + .2, Z, w, d - .2, .2, '#eef5f8'); b(x + .3, y, Z, w - .5, .3, .18, '#e6f1f5'); b(x + .2, y + .3, Z + .2, w - .4, d - .5, .04, '#dbe9ef'); }, null, null);
        const sail = (x, y, c) => { if (sea(x, y)) item({ x, y, z: Z, w: 2.2, d: 1, h: 3 }, b => {
          wet(b, x, y + .1, 2.2, .8);
          b(x + 2.3, y + .3, Z - .001, 1.3, .4, .004, foam(x)); b(x + 3.7, y + .35, Z - .001, .9, .3, .004, '#c4ebf4');
          b(x, y + .1, Z, 2.2, .8, .38, '#fbf6ec'); b(x + .2, y + .2, Z + .38, 1.8, .6, .05, '#bb8b57'); b(x, y + .09, Z + .12, 2.2, .02, .1, c);
          b(x + 1.05, y + .45, Z + .38, .1, .1, 2.5, '#94683d'); b(x + .35, y + .48, Z + .6, .65, .04, 1.9, '#fbf6ec'); b(x + .15, y + .48, Z + .6, .2, .04, .9, '#fbf6ec');
          b(x + 1.15, y + .48, Z + 2.68, .45, .03, .2, t => (Math.sin(t * 4 + x) > 0 ? c : '#fbf6ec'));
        }, null, null); };
        sail(10.5, 57.5, '#169e98'); sail(41, 4.5, '#ec6a5a');
        for (const [x, y] of [[24.6, 53.5], [30.6, 53.5], [24.6, 57.5], [30.6, 57.5]]) if (sea(x, y)) item({ x, y, z: Z, w: .4, d: .4, h: .85 }, b => {
          wet(b, x, y, .4, .4);
          b(x, y, Z, .4, .4, .45, '#ec6a5a'); b(x + .05, y + .05, Z + .45, .3, .3, .22, '#fbf6ec');
          b(x + .12, y + .12, Z + .67, .16, .16, .14, t => (Math.sin(t * 3 + y) > .3 ? '#ffd36b' : '#b07a2a'), true);
        }, null, null);
        s.artOrder = { size: s.v.size, values: [...DV.sortArt(terrain), ...DV.sortArt(items).flatMap(it => DV.sortArt(it.parts))] };
        const lamps = T.lamps.map(([x,y]) => ({
          x:x+.5, y:y+.5, sourceZ:4.7, r:lights ? 4.7 : 3.2,
          ...(lights ? { color:Math.sin(1.2+x+y) > 0 ? [101,247,208] : [190,151,255], halo:14, strength:.60 } : {}),
        }));
        if (lights) lamps.push({x:23+SHIFT.fountain[0],y:21+SHIFT.fountain[1]+OY,sourceZ:4.2,r:5.7,halo:15,color:[255,195,78],strength:.63});
        s.meta = { ...old.meta, noise: .012, spots: { ...old.meta.spots, lab: { ...old.meta.spots.lab, x: lab0.at[0] + SHIFT.lab[0], y: lab0.at[1] + SHIFT.lab[1] + OY, z: lab0.at[2], box: [lab0.box[0] + SHIFT.lab[0], lab0.box[1] + SHIFT.lab[1] + OY, ...lab0.box.slice(2)] } }, atmosphere: {
          ocean:terrain.find(p=>p.x===-1&&p.y===-1&&p.z===-1),oceanGlints:terrain.filter(p=>p.z<0&&p.e),
          kind: 'campus', dusk: lights, z: 2, floor: terrain.filter(p => p.z + p.h >= 1.95),
          casters: items.map(({x,y,z,w,d,h}) => ({x,y,z,w,d,h})),
          lights: lamps,
          glints: Array.from({length:W*D}, (_,i) => [i%W,Math.floor(i/W)]).filter(([x,y]) => land(x,y)>.98 && land(x,y)<1.12 && DV.hash(x,y,33)>.7).map(([x,y]) => ({x:x+.5,y:y+.5,w:.6+DV.hash(x,y,1)*.6,phase:DV.hash(x,y,3)*8}))
        } };
        return s;
      }
    };
  })();
  /* END GENERATED SHOP MODELS */

  /* ---------------- SHOP INTERIOR ---------------- */
  DV.scenes.shop = function () {
    const s = new Scene(), FW = 28, FD = 20, WH = 11, objs = [], props = {};
    const room = DV.shopModels.room.draw(s, {FW, FD, WH});
    // Separately authored object-map models, compiled above into this script.
    // Keep broad native floor blockers separate from the detailed visible art.
    const models = DV.shopModels.stations;
    const place = (id, ox, oy, w, d, stand, icon, label, turn = false) => {
      const model = models[id], before = new Set(s.v.keys());
      if (!model) throw Error('Missing shop model: ' + id);
      s.block(ox, oy, 1, w, d);
      model.draw((x, y, z, W, D, H, color, e = false, profile = null) => {
        if (turn) s.cuboid(ox + y, oy + model.width - x - W, 1 + z, D, W, H, color, e);
        else s.cuboid(ox + x, oy + y, 1 + z, W, D, H, color, e, profile);
      });
      const keys = [...s.v.keys()].filter(k => !before.has(k));
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const key of keys) {
        const v = s.v.get(key); v.prop = id; v.pick = id;
        const p = [v.x, v.y, v.z], size = [v.w ?? 1, v.d ?? 1, v.h ?? 1];
        p.forEach((n, axis) => { lo[axis] = Math.min(lo[axis], n); hi[axis] = Math.max(hi[axis], n + size[axis]); });
      }
      props[id] = {keys, bounds: [...lo, ...hi.map((n, axis) => n - lo[axis])],
        model: id, origin: [ox, oy, 1], turn, reference: model.reference};
      objs.push({id, kind: id, icon, label, x: turn ? ox + model.depth / 2 : ox + model.width / 2,
        y: turn ? oy + model.width / 2 : oy + model.depth / 2, z: hi[2] + .9, stand, box: props[id].bounds});
    };
    place('packs', 0, 3, 2, 8, [3, 7], 'gift', 'Starter packs', true);
    place('counter', 9, 3, 10, 3, [14, 7.5], 'chip', 'Mira · GPU counter');
    place('upgrades', 4, 13, 8, 3, [8, 17.6], 'wrench', 'Lab upgrades');
    place('skins', 21, 0, 5, 2, [23.5, 4], 'star', 'Wardrobe · Skins');
    place('premium', 20, 12, 4, 4, [19, 17], 'trophy', 'Featured case');
    const door = room.door;
    for (const part of room.architecture) if (part.role === 'exit-door') for (const key of part.keys) s.v.get(key).pick = 'door';
    objs.push({id: 'door', kind: 'door', label: 'Exit to campus', x: door.anchor[0],
      y: door.anchor[1], z: door.anchor[2], stand: door.stand, box: door.box});
    s.meta = { FW, FD, objs, props, room, noise: room.noise, atmosphere: {
      kind:'shop',z:1,floor:room.floor.flatMap(part=>part.keys.map(key=>s.v.get(key))),
      casters:Object.values(props).map(p=>{const[x,y,z,w,d,h]=p.bounds;return{x,y,z,w,d,h};}),
      lights:room.lamps.flatMap(part=>part.keys.map(key=>s.v.get(key))).filter(p=>p.wallGlow).map(p=>({x:p.x+p.w/2,y:2.1,sourceX:p.x+p.w/2,sourceY:.63,sourceZ:9.4,r:4}))
    } };
    return s;
  };

  /* ---------------- SPRITES ---------------- */
  const PAL = {
    base: { k: '#262a3a', w: '#ffffff', s: '#f6cfae', c: '#f29a8c', M: '#a64a4a', h: '#6b4130', a: '#e9a53c', A: '#7fe0d0', L: '#e2fffa', j: '#2f8a83', z: '#f3e9d4', B: '#f6b549', p: '#33415c', f: '#5b3a2a', d: '#9ad8f5' },
    skins: {
      standard: {},
      graphite: { j: '#4b5160', z: '#a5adb7', a: '#8d96a3', p: '#262b36', B: '#9aa3ad' },
      amber: { j: '#e9a53c', z: '#fff1cf', a: '#c66b2c', p: '#5a3d2b', h: '#3b2a22', B: '#fff1cf' },
      aurora: { j: '#5fb8c9', z: '#d9d0ff', A: '#c7b8ff', a: '#9a8cf2', p: '#2f3e66', h: '#e8e2ff', B: '#c7b8ff' },
      legend: { j: '#2c2547', z: '#ffd36b', a: '#ffd36b', B: '#ffd36b', p: '#1d1a2e', h: '#d39a33', A: '#ffe9a8' },
      founder: { j: '#f3e9d4', z: '#22314a', a: '#22314a', p: '#22314a', B: '#2f8a83', h: '#2a2a2a' },
      // M12 Genesis Lab: an icy draft until the outfit art is chosen
      genesis: { j: '#dff3ff', z: '#2f5f80', a: '#7fc8e8', p: '#1f3a52', B: '#9fe3ff', h: '#e6f6ff', A: '#bff0ff' }
    }
  };
  DV.SKINS = PAL.skins;
  const EYES = { neutral: ['wkk', 'kkk', 'kkk'], happy: ['sks', 'ksk', 'sss'], surprised: ['kkk', 'kwk', 'kkk'], sleepy: ['sss', 'sss', 'kkk'], focused: ['sss', 'kkk', 'kwk'], sad: ['sss', 'wkk', 'kkk'] };
  function mirror(half) { return half.map(r => r + r.split('').reverse().join('')); }
  function setPx(rows, x, y, ch) { const r = rows[y].split(''); r[x] = ch; rows[y] = r.join(''); }
  function techRows(o) {
    const back = o.view === 'back', mira = o.name === 'mira';
    const half = [
      mira ? '......hh' : '....hhhh', '..hhhhhh', '.hhhhhhh', 'hhhhhhhh',
      mira ? 'hhhhhhhh' : 'hhaaaahh', mira ? 'hhhhhhhh' : (back ? 'aaaaaaaa' : 'hhaLAaaa'), mira ? 'hhhhhhhh' : 'hhaaaahh',
      back ? 'hhhhhhhh' : 'hsssssss', back ? 'hhhhhhhh' : 'hsseeess', back ? 'hhhhhhhh' : 'hsseeess', back ? 'hhhhhhhh' : 'hsceeess',
      back ? 'hhhhhhhh' : 'hsssssss', back ? '.hhhhhhh' : '.hssssss', '..ssssss',
      back ? '...jjjjj' : '...jjjjz', back ? '..jjjjjj' : '..jjjjjz', back ? '.jjjjjjj' : '.jjjjjjz', back ? '.sjjjjjj' : '.sjjjjjz', back ? '..jjjjjj' : '..jjjjjz', '...BBBBB'
    ];
    if (mira && !back) { half[14] = '...jjjjj'; half[15] = '..jjjzzz'; half[16] = '.jjjzzzz'; half[17] = '.sjjzzzz'; half[18] = '..jjzzzz'; }
    if (mira && back) { half[0] = '......hh'; half[13] = '..hhhhhh'; }
    let rows = mirror(half);
    if (!back) {
      const e = o.blink ? EYES.sleepy : EYES[o.emotion] || EYES.neutral;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { setPx(rows, 3 + c, 8 + r, e[r][c]); setPx(rows, 12 - c, 8 + r, e[r][c]); }
      const em = o.emotion || 'neutral';
      if (em === 'happy') { setPx(rows, 6, 11, 'M'); setPx(rows, 9, 11, 'M'); setPx(rows, 7, 12, 'M'); setPx(rows, 8, 12, 'M'); }
      else if (em === 'surprised') { setPx(rows, 7, 11, 'M'); setPx(rows, 8, 11, 'M'); setPx(rows, 7, 12, 'M'); setPx(rows, 8, 12, 'M'); }
      else if (em === 'sad') { setPx(rows, 7, 11, 'M'); setPx(rows, 8, 11, 'M'); setPx(rows, 6, 12, 'M'); setPx(rows, 9, 12, 'M'); }
      else { setPx(rows, 7, 11, 'M'); setPx(rows, 8, 11, 'M'); }
      if (em === 'focused') { setPx(rows, 14, 6, 'd'); setPx(rows, 14, 7, 'd'); }
    }
    const legs = [['...ppp....ppp...', '...ppp....ppp...', '..fff......fff..'], ['...ppp....ppp...', '..fff.....ppp...', '...........fff..'], ['...ppp....ppp...', '...ppp.....fff..', '..fff...........']][o.frame || 0];
    return rows.concat(legs);
  }
  function catRows(o) {
    const half = ['.f....', '.ff...', '.fPfff', '.fffff', 'ffwkff', 'ffkkff', 'fcfffn', '.fffff', '..fzzz', '..fzzz', '..ff.f'];
    if (o.emotion === 'sleepy') { half[4] = 'ffffff'; half[5] = 'ffkkff'; }
    if (o.emotion === 'happy') { half[4] = 'fffkff'; half[5] = 'ffkfkf'.slice(0, 6); }
    if (o.blink) { half[4] = 'ffffff'; half[5] = 'ffkkff'; }
    let rows = mirror(half).map(r => r + '..');
    if (o.tail) { setPx(rows,12,9,'f');setPx(rows,13,9,'f');setPx(rows,13,8,'f');setPx(rows,12,7,'f'); }
    else { setPx(rows, 12, 8, 'f'); setPx(rows, 13, 7, 'f'); setPx(rows, 13, 6, 'f'); setPx(rows, 12, 9, 'f'); }
    return rows;
  }
  const CATPAL = { f: '#f0a55a', P: '#f7b7b0', w: '#ffffff', k: '#262a3a', c: '#f29a8c', n: '#e07a7a', z: '#fff3df' };
  // Beep, the helper robot: screen face, antenna, two wheels. Frames 1/2 roll the wheels and blink the antenna.
  function botRows(o) {
    const half = ['......a', '......k', '...bbbb', '..bbbbb', '.bbSSSS', '.bSSSSS', '.bSSSSS', '.bSSSSS', '.bbSSSS', '..bbbbb', '....BBB', '..tbbbb', '.ttbbbb', '..tbbBB', '...BBBB', '..ww...'];
    const rows = mirror(half), em = o.emotion || 'neutral', fr = o.frame || 0, eye = (x, y) => { setPx(rows, x, y, 'e'); setPx(rows, 13 - x, y, 'e'); };
    if (em === 'happy') { eye(2, 6); eye(3, 5); eye(4, 6); setPx(rows, 6, 8, 'e'); setPx(rows, 7, 8, 'e'); setPx(rows, 2, 7, 'c'); setPx(rows, 11, 7, 'c'); }
    else if (em === 'sleepy') { eye(2, 6); eye(3, 6); eye(4, 6); }
    else { eye(3, 5); eye(3, 6); if (em === 'focused') { eye(2, 4); eye(4, 4); } }
    if (fr === 1 || em === 'focused') { setPx(rows, 6, 0, 'A'); setPx(rows, 7, 0, 'A'); }
    if (fr === 1) rows[15] = '...ww....ww...'; else if (fr === 2) rows[15] = '.ww........ww.';
    return rows;
  }
  const BOTPAL = { a: '#f2a93b', A: '#7fe0d0', k: '#262a3a', b: '#eef2f6', B: '#b9c4cf', S: '#1e2a3a', e: '#7fe0d0', c: '#f29a8c', t: '#2f8a83', w: '#4a5563' };
  // M7.2 raid robots (the user, 22.10.2026): more human and cute, rusty at first, then silver, gold and black by level —
  // the mini-bot, the radio operator with headphones and a transmitter, the pot-bellied bulldozer in a hard hat pushing
  // its blade (facing left) and the drone with a propeller cap. Two frames each: steps, treads, the rotor.
  // O outline, b/B/h body, r rust, k visor, e eyes, c cheeks, m metal, a accent, l legs, t treads, w rotor, f flame.
  const ROBOTIER = [
    { O: '#5a3424', b: '#c47a46', B: '#9a5634', h: '#e8a86e', r: '#7e4024', e: '#ffd36b', m: '#7d8691' },
    { O: '#4a5563', b: '#c9d1d9', B: '#9aa5b1', h: '#f4f7fa', r: '#9aa5b1', e: '#7fe0d0', m: '#6b7480' },
    { O: '#7a5210', b: '#f2c14e', B: '#c9932a', h: '#fff0b0', r: '#c9932a', e: '#7fe0d0', m: '#9a7b3a' },
    { O: '#0b0c10', b: '#3b3f4d', B: '#272a33', h: '#5f6578', r: '#272a33', e: '#c3b9ff', m: '#505563' }];
  const ROBOBASE = { k: '#2b2b33', c: '#f29a8c', l: '#4a5563', t: '#2b2b33', w: '#c9d1d9', f: '#ffd36b' };
  const ROBOACCENT = { scrap: '#ec6a5a', radio: '#f2a93b', loader: '#f6c35a', drone: '#ec6a5a', emp: '#e8a629' };
  DV.ROBOT_TIERS = ROBOTIER.map(t => t.b);
  DV.ROBOT_FRAMES = {
scrap:[[
".....a.....",
".....m.....",
"..OOOOOOO..",
".ObbbhbbbO.",
"ObkkkkkkkbO",
"ObkeekeekbO",
"ObkeekeekbO",
"ObkkkkkkkbO",
".ObcbbbcbO.",
"..OBBBBBO..",
"..mObbbOm..",
".m.ObrbO.m.",
"...OBBBO...",
"...l...l...",
"..ll...ll.."],[
".....a.....",
".....m.....",
"..OOOOOOO..",
".ObbbhbbbO.",
"ObkkkkkkkbO",
"ObkeekeekbO",
"ObkeekeekbO",
"ObkkkkkkkbO",
".ObcbbbcbO.",
"..OBBBBBO..",
".m.ObbbO.m.",
"..mObrbOm..",
"...OBBBO...",
"....l.l....",
"...ll.ll..."]],
radio:[[
".......a.......",
".......m.......",
"....OOOOOOO....",
"...ObbbhbbbO...",
"..mObkkkkkbOm..",
".mmObkekekbOmm.",
".mmObkkkkkbOmm.",
"..mObcbbbcbOm..",
"...OOBBBBBOO...",
"....ObbbbbO....",
"..aaObrbbbOm...",
".aaaObbbbbO.m..",
"..a.OBBBBBO....",
".....l...l.....",
"....ll...ll...."],[
".......a.......",
".......m.......",
"....OOOOOOO....",
"...ObbbhbbbO...",
"..mObkkkkkbOm..",
".mmObkekekbOmm.",
".mmObkkkkkbOmm.",
"..mObcbbbcbOm..",
"...OOBBBBBOO...",
"....ObbbbbO....",
"..aaObrbbbOm...",
".aaaObbbbbO.m..",
"..a.OBBBBBO....",
"......l.l......",
".....ll.ll....."]],
loader:[[
"..........aaaa......",
".........aaaaaa.....",
"........aaaaaaaa....",
".........OkkkkO.....",
".........OkekeO.....",
".........ObccbO.....",
"........OOOOOOOO....",
".......ObbbbbbbbO...",
"mm....ObbhhbbbbbbO..",
"mmm.mmObhbbbbbbbbbO.",
"mmm..ObbbbbrbbbbbbO.",
"mmm..ObbbbbbbbbbbbO.",
"mm....OBBBBBBBBBBO..",
"m......OOOOOOOOOO...",
"......tttttttttttt..",
".....ttwtttwtttwttt.",
"......tttttttttttt.."],[
"..........aaaa......",
".........aaaaaa.....",
"........aaaaaaaa....",
".........OkkkkO.....",
".........OkekeO.....",
".........ObccbO.....",
"........OOOOOOOO....",
".......ObbbbbbbbO...",
"mm....ObbhhbbbbbbO..",
"mmm.mmObhbbbbbbbbbO.",
"mmm..ObbbbbrbbbbbbO.",
"mmm..ObbbbbbbbbbbbO.",
"mm....OBBBBBBBBBBO..",
"m......OOOOOOOOOO...",
"......tttttttttttt..",
".....tttwtttwtttwtt.",
"......tttttttttttt.."]],
drone:[[
"..www.....www..",
".....wwmww.....",
".......m.......",
".....OOOOO.....",
"....ObbhbbO....",
"...ObkkkkkbO...",
"...ObkekekbO...",
"..mObkkkkkbOm..",
".m.ObcbbbcbO.m.",
"....OBBBBBO....",
".....OaaaO.....",
"......f.f......"],[
"....ww...ww....",
"..www.wmw.www..",
".......m.......",
".....OOOOO.....",
"....ObbhbbO....",
"...ObkkkkkbO...",
"...ObkekekbO...",
"..mObkkkkkbOm..",
".m.ObcbbbcbO.m.",
"....OBBBBBO....",
".....OaaaO.....",
".......f......."]]};
  DV.ROBOT_FRAMES.emp = [['...DDDD...', '..DggggD..', '.DbbbbbbD.', '.DbbhbbbD.', '.DbhhbbbD.', '.DbbhhhbD.', '.DbbbhbbD.', '.DbbhbbbD.', '.DBBBBBBD.', '..DDDDDD..']];
  DV.ROBOTS = Object.fromEntries(Object.entries(DV.ROBOT_FRAMES).map(([k, f]) => [k, f[0]]));
  const ROBOPAL = { D: '#5a3424', b: '#c47a46', B: '#9a5634', k: '#2b2b33', f: '#6b7480', w: '#c9d1d9', e: '#ffd36b', g: '#e8a629', l: '#4a5563', m: '#7d8691', h: '#f2a93b', t: '#2b2b33', r: '#c9d1d9' };
  const robotPal = (name, tier = 0) => name === 'emp' ? ROBOPAL : { ...ROBOBASE, ...ROBOTIER[Math.max(0, Math.min(3, tier))], a: ROBOACCENT[name] };
  /** A raid robot as a 1-px-per-pixel canvas with the outline (draw it scaled with smoothing off); tint recolours it (frost). */
  DV.robotCanvas = function (name, tint, tier = 0, frame = 0) { const c = document.createElement('canvas'), base = robotPal(name, tier), pal = tint ? Object.fromEntries(Object.entries(base).map(([k, v]) => [k, k === 'e' ? v : tint(v)])) : base;
    const frames = DV.ROBOT_FRAMES[name]; DV.drawPixels(c, frames[frame % frames.length], pal, 1); return c; };
  /* ---------------- VOXEL MECHS (23.10.2026, the user's choice A) ----------------
   * Raid and chess robots built from the same flat-shaded prisms as the lab: real volume, any facing,
   * stepping legs, punching arms, running treads, spinning rotors. Every point goes through proj(x, y, z)
   * in cells (z up, the floor at 0); k is the screen size of one cell, for line widths and glows. */
  const MECH_T = [
    { body: '#d47e4a', dark: '#93502f', lite: '#f6c39a', eye: '#ffd36b' },
    { body: '#c4ced9', dark: '#7c8999', lite: '#f6f9fc', eye: '#62e3d0' },
    { body: '#f0bd45', dark: '#b07e1f', lite: '#fff1b8', eye: '#62e3d0' },
    { body: '#3d4252', dark: '#22252f', lite: '#6d7490', eye: '#c3b9ff' }];
  const MECH_ACC = { scrap: '#ec6a5a', radio: '#f2a93b', loader: '#f6c35a', drone: '#6fd8bd', emp: '#c3b9ff', solder: '#8fe36f', hacker: '#5aa9ff', sapper: '#ff7a2e', printer: '#e98bd8', pilot: '#6fd8bd', fpv: '#f2a93b' };
  const MJ = '#4a5563', MV = '#171c29', MS = 1.4, MZ = 1.15;
  DV.MECH_TIERS = MECH_T; DV.MECH_ACC = MECH_ACC;
  /** How tall each mech stands, in cells (for health bars and hit points). */
  DV.MECH_TOP = { scrap: 1.35, radio: 1.3, loader: .85, drone: .3, emp: .85, solder: .9, hacker: 1.4, sapper: 1.3, printer: 1.4, pilot: 1.3, fpv: .3 };
  const mhex = c => { const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mcol = (c, f, w, ice) => { const a = mhex(c); return 'rgb(' + a.map((v, i) => { v *= f; if (ice) v = v * .45 + [134, 203, 228][i] * .55 * f; v += (255 - v) * w; return Math.max(0, Math.min(255, v | 0)); }).join(',') + ')'; };
  DV.mechGlow = function (ctx, x, y, r, c, a = .6) { if (!(r > 0)) return; const h = mhex(c), g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(' + h + ',' + a + ')'); g.addColorStop(1, 'rgba(' + h + ',0)');
    const op = ctx.globalCompositeOperation; ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.globalCompositeOperation = op; };
  /** One shaded prism turned by yaw: top brightest, the lit left face, the right face in shade (the lab's light). */
  DV.mechCube = function (ctx, proj, k, cx, cy, cz, w, d, h, yaw, c, o = {}) {
    const co = Math.cos(yaw), si = Math.sin(yaw), hw = w / 2, hd = d / 2, wf = o.white || 0, ice = o.ice;
    const pt = (lx, ly, lz) => proj(cx + lx * co - ly * si, cy + lx * si + ly * co, cz + lz);
    const v = [pt(-hw, -hd, 0), pt(hw, -hd, 0), pt(hw, hd, 0), pt(-hw, hd, 0), pt(-hw, -hd, h), pt(hw, -hd, h), pt(hw, hd, h), pt(-hw, hd, h)];
    const F = [[[1, 2, 6, 5], co, si], [[3, 0, 4, 7], -co, -si], [[2, 3, 7, 6], -si, co], [[0, 1, 5, 4], si, -co]];
    const face = (ix, fill) => { ctx.beginPath(); ix.forEach((i, n) => n ? ctx.lineTo(v[i].x, v[i].y) : ctx.moveTo(v[i].x, v[i].y)); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); if (lw) ctx.stroke(); };
    const lw = o.line === undefined ? Math.max(.7, k / 46) : o.line; ctx.lineJoin = 'round'; ctx.lineWidth = lw; ctx.strokeStyle = o.ol || 'rgba(30,34,51,.55)';
    for (const [ix, nx, ny] of F) if (nx + ny > .001) face(ix, mcol(c, o.emit ? .9 : .58 + .42 * Math.max(0, (nx * .27 + ny * .578) / .771), wf, ice));
    face([4, 5, 6, 7], mcol(c, 1, wf, ice));
  };
  const mAtk = (u, T) => { const a = T - (u.atkT ?? -9); return a < 0 ? 0 : a < .07 ? a / .07 : Math.max(0, 1 - (a - .07) / .22); };
  const mBlink = (u, T) => ((T + (u.id || 0) * 1.37) % 3.4) < .11;
  /** The prisms of a mech in its own frame (+x is its front), in cells before the MS scale. */
  DV.mechParts = function (u, T) {
    const R = [], tr = MECH_T[Math.max(0, Math.min(3, u.tier || 0))], ac = MECH_ACC[u.type], mv = u.mv || 0, ph = u.ph || 0, atk = mAtk(u, T), bl = mBlink(u, T);
    const add = (x, y, z, w, d, h, c, e, yaw) => R.push({ x, y, z, w, d, h, c, e, yaw: yaw || 0 });
    const step = Math.sin(ph), bob = Math.abs(Math.cos(ph)) * .028 * mv;
    if (u.type === 'fpv') {
      // Fixed-wing plane: fuselage, swept wings, tail and a rear propeller; +x is the nose.
      add(0, 0, .03, .7, .12, .11, tr.body); add(.27, 0, .055, .2, .09, .07, tr.lite);
      add(.12, 0, .15, .14, .08, .045, MV); add(.2, 0, .08, .025, .085, .035, ac, true);
      for (const s of [-1, 1]) {add(-.035, s * .22, .06, .28, .42, .025, tr.lite, false, s * -.28);add(-.29, s * .1, .1, .14, .2, .02, ac);}
      add(-.28, 0, .12, .12, .025, .14, tr.dark); add(-.4, 0, .085, .025, .29, .02, MJ, false, T * 30);
    } else if (u.type === 'scrap' || u.type === 'radio' || u.type === 'pilot') {
      const R2 = u.type === 'radio' || u.type === 'pilot', bh = R2 ? .3 : .2;
      for (const s of [-1, 1]) { const lift = Math.max(0, s * step) * .07 * mv, fwd = s * step * .06 * mv;
        add(fwd, s * .085, lift + .03, .08, .08, .11, MJ); add(fwd + .02, s * .085, lift, .13, .1, .04, tr.dark); }
      const z0 = .13 + bob, lean = .03 * mv + atk * .05;
      add(0, 0, z0, .3, R2 ? .3 : .28, bh, tr.body); add(.152, 0, z0 + bh * .35, .02, R2 ? .22 : .14, .07, ac);
      for (const s of [-1, 1]) { const sw = -s * step * .07 * mv + (s === 1 ? atk * .15 : 0);
        add(sw, s * .19, z0 + bh - .17, .08, .07, .15, tr.dark); add(sw + .01, s * .19, z0 + bh - .21, .09, .09, .05, MJ); }
      if (R2) { add(-.2, 0, z0 + .05, .12, .24, .24, tr.dark); add(-.22, .07, z0 + .29, .025, .025, .3, MJ); add(-.22, .07, z0 + .59, .055, .055, .055, ac, atk > .1); add(-.19, -.09, z0 + .26, .035, .16, .13, tr.lite); }
      const z1 = z0 + bh, hw = R2 ? .23 : .28, hd = R2 ? .25 : .27;
      add(lean, 0, z1, hw, hd, R2 ? .15 : .17, tr.body); add(lean, 0, z1 + (R2 ? .15 : .17), hw - .07, hd - .07, .03, tr.lite);
      add(lean + hw / 2 + .005, 0, z1 + .035, .02, R2 ? .2 : .22, .1, MV);
      for (const s of [-1, 1]) add(lean + hw / 2 + .017, s * (R2 ? .05 : .056), z1 + .06, .016, .055, bl ? .012 : .045, tr.eye, true);
      if (!R2) { add(lean - .04, 0, z1 + .2, .025, .025, .1, MJ); add(lean - .04, 0, z1 + .3, .05, .05, .05, ac, ((T + (u.id || 0)) % 1.2) < .6); }
      if (u.type === 'pilot') {add(.2, 0, z0 + .12, .16, .3, .06, MJ);add(.2, 0, z0 + .18, .12, .23, .025, ac, true);add(lean + hw / 2 + .035, 0, z1 + .055, .045, .23, .075, MV);}
    } else if (u.type === 'loader') {
      const rum = Math.sin(T * 38 + (u.id || 0)) * .004 * mv, push = atk * .1;
      for (const s of [-1, 1]) { add(0, s * .2, 0, .62, .13, .14, '#2b2f3a');
        for (let i = 0; i < 5; i++) { const px = (((i / 5 - ph * .05) % 1) + 1) % 1 - .5; add(px * .56, s * .2, .14, .045, .135, .014, '#566173'); } }
      add(-.02, 0, .12 + rum, .5, .34, .15, tr.body); add(-.02, 0, .2 + rum, .505, .345, .03, ac);
      add(-.12, 0, .27 + rum, .24, .28, .2, tr.body); add(.005, 0, .33 + rum, .02, .22, .09, MV);
      for (const s of [-1, 1]) add(.017, s * .055, .35 + rum, .012, .05, bl ? .01 : .04, tr.eye, true);
      add(-.12, 0, .47 + rum, .28, .31, .03, tr.lite); add(-.27, .1, .27, .045, .045, .17, MJ);
      for (const s of [-1, 1]) add(.27 + push / 2, s * .13, .12, .14 + push, .04, .04, MJ);
      add(.37 + push, 0, .04 + atk * .03, .05, .52, .18, ac); add(.38 + push, 0, .22 + atk * .03, .07, .52, .025, tr.lite);
    } else if (u.type === 'drone') {
      add(0, 0, 0, .24, .24, .11, tr.body); add(0, 0, .11, .14, .14, .05, tr.lite); add(.1, 0, -.045, .1, .045, .045, MJ);
      for (const a of [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4]) { add(Math.cos(a) * .16, Math.sin(a) * .16, .05, .2, .035, .03, MJ, false, a);
        add(Math.cos(a) * .27, Math.sin(a) * .27, .04, .06, .06, .06, tr.dark); R.push({ disc: true, x: Math.cos(a) * .27, y: Math.sin(a) * .27, z: .12, r: .1 }); }
      add(.121, 0, .015, .02, .1, .06, MV); add(.133, 0, .03, .01, .06, bl ? .01 : .028, tr.eye, true);
    } else if (u.type === 'solder' || u.type === 'hacker' || u.type === 'sapper' || u.type === 'printer') {
      /* wave 1 (24.10.2026), the user's style B «Crew»: the mini-bot's chassis with the gear of the trade */
      const id = u.id || 0, hover = Math.sin(T * 3 + id) * .025;
      const spark = (x, y, z, sz = .05) => { if (((T * 7 + id) % 1) < .6) add(x, y, z, sz, sz, sz, '#ffe08a', true); };
      const crew = (o = {}) => { const bw = o.bw || .3, bh = o.bh || .22, hw = o.hw || .26, hd = o.hd || .26, hh = o.hh || .16, z0 = (o.z || 0) + .13 + bob, lean = .03 * mv + atk * .05;
        if (!o.noLegs) for (const s of [-1, 1]) { const lift = Math.max(0, s * step) * .07 * mv, fwd = s * step * .06 * mv; add(fwd, s * .085, lift + .03, .08, .08, .11, MJ); add(fwd + .02, s * .085, lift, .13, .1, .04, tr.dark); }
        add(0, 0, z0, bw, bw, bh, tr.body); add(bw / 2 + .002, 0, z0 + bh * .35, .02, bw * .55, .07, ac);
        for (const s of [-1, 1]) { const sw = -s * step * .07 * mv + (s === 1 ? atk * .15 : 0); add(sw, s * (bw / 2 + .04), z0 + bh - .17, .08, .07, .15, tr.dark); add(sw + .01, s * (bw / 2 + .04), z0 + bh - .21, .09, .09, .05, MJ); }
        const z1 = z0 + bh; add(lean, 0, z1, hw, hd, hh, tr.body); add(lean, 0, z1 + hh, hw - .07, hd - .07, .03, tr.lite);
        if (o.visor) add(lean + hw / 2 + .005, 0, z1 + .04, .025, hd - .04, .07, o.visor, true);
        else { add(lean + hw / 2 + .005, 0, z1 + .035, .02, hd - .05, .1, MV); for (const s of [-1, 1]) add(lean + hw / 2 + .017, s * .055, z1 + .06, .016, .055, bl ? .012 : .045, tr.eye, true); }
        return { z0, z1, top: z1 + hh + .03, lean }; };
      if (u.type === 'solder') { // a jet pack, the soldering iron in hand and a cross on the head; it flies
        const c = crew({ z: .2 + hover, noLegs: true });
        for (const s of [-1, 1]) { add(-.2, s * .08, c.z0 + .02, .1, .09, .22, MJ); add(-.2, s * .08, c.z0 - .05, .06, .06, .07, '#ffd36b', true); add(s * .02, 0, c.z0 - .06, .07, .07, .06, MJ); }
        add(.22, .19, c.z0 + .02, .16, .03, .03, MJ); add(.31, .19, c.z0 + .02, .04, .025, .025, ac, true); if (atk > .1) spark(.34, .19, c.z0, .035);
        add(c.lean, 0, c.top, .14, .04, .025, ac, true); add(c.lean, 0, c.top, .04, .14, .025, ac, true);
      } else if (u.type === 'hacker') { // a hood with glowing goggles, a dish on the back and a tablet
        const c = crew({ visor: ac, hh: .17 }); add(c.lean - .03, 0, c.z1 + .02, .24, .3, .2, tr.dark);
        add(-.2, 0, c.z0 + .04, .1, .2, .2, tr.dark); add(-.22, .06, c.z0 + .24, .025, .025, .18, MJ);
        add(-.22, .06, c.z0 + .44, .14, .14, .02, tr.lite, false, T * .8 + id); add(-.22, .06, c.z0 + .46, .03, .03, .03, ac, true);
        add(.2, -.17, c.z0 + .06, .05, .12, .09, MV); add(.226, -.17, c.z0 + .075, .005, .1, .06, ac, true);
      } else if (u.type === 'sapper') { // a helmet and a big bomb on the back with a lit fuse
        const c = crew({ hh: .15 }); add(c.lean, 0, c.top - .02, .3, .3, .05, tr.lite); add(c.lean + .16, 0, c.top - .02, .04, .2, .03, tr.lite);
        add(-.22, 0, c.z0 - .02, .24, .26, .3, '#2b2f3a'); add(-.22, 0, c.z0 + .12, .26, .28, .05, ac); add(-.22, 0, c.z0 + .28, .12, .12, .04, MJ);
        add(-.22, 0, c.z0 + .32, .022, .022, .1, '#3a3226'); spark(-.22, 0, c.z0 + .44, .05);
      } else { // a wide crew carrying a printer, a mini-bot coming out of it
        const c = crew({ bw: .36, bh: .24, hw: .28, hd: .3 }); add(-.27, 0, c.z0 - .02, .22, .38, .36, tr.dark); add(-.16, 0, c.z0 + .2, .01, .3, .04, ac, true);
        const g = (T * .4 + id * .13) % 1; add(-.27, 0, c.z0 + .34 + g * .1, .12, .12, .09, MECH_ACC.scrap); add(-.21, 0, c.z0 + .37 + g * .1, .01, .08, .03, '#ffd36b', true);
        add(-.27, 0, c.z0 + .34, .26, .42, .02, MJ);
      }
    } else {
      const pulse = .5 + .5 * Math.sin(T * 6);
      add(0, 0, 0, .3, .3, .06, MJ); add(0, 0, .06, .24, .24, .34, '#3d4252'); add(0, 0, .4, .3, .3, .06, MJ);
      for (const z of [.12, .26]) add(0, 0, z, .25, .25, .04, '#f2a93b');
      add(.121, 0, .16, .01, .1, .14, pulse > .5 ? '#e8e2ff' : ac, true); add(0, 0, .46, .06, .06, .08, ac, true);
    }
    return R;
  };
  /** Draws a mech. u: {type, tier, x, y, z, yaw, mv (0 still…1 walking), ph (step phase), atkT, flash (s), ice, drop, land, id}. */
  DV.drawMech = function (ctx, proj, k, u, T, o = {}) {
    const co = Math.cos(u.yaw || 0), si = Math.sin(u.yaw || 0), parts = DV.mechParts(u, T), wf = u.flash > 0 ? Math.min(1, u.flash / .14) * .85 : 0;
    const sq = u.land > 0 ? 1 - Math.sin(Math.min(1, u.land / .22) * Math.PI) * .18 : 1, bz = (u.z || 0) + (u.drop || 0), S = MS * (o.scale || 1);
    if (o.shadow !== false) { const c = proj(u.x, u.y, 0), r = S * (u.type === 'loader' ? .38 : u.type === 'drone' ? .2 : .24); const e = proj(u.x + r, u.y, 0), rx = Math.hypot(e.x - c.x, e.y - c.y) * 1.3;
      ctx.fillStyle = 'rgba(8,10,18,' + (u.type === 'drone' ? .2 : .32) * (o.alpha ?? 1) + ')'; ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, rx / 2, 0, 0, Math.PI * 2); ctx.fill(); }
    const items = parts.map(p => { const wx = u.x + (p.x * co - p.y * si) * S, wy = u.y + (p.x * si + p.y * co) * S; return { p, wx, wy, key: wx + wy + (p.z + (p.h || 0) / 2) * S * .9 }; }).sort((a, b) => a.key - b.key);
    for (const { p, wx, wy } of items) {
      if (p.disc) { const c = proj(wx, wy, bz + p.z * sq * S * MZ), e = proj(wx + p.r * S, wy - p.r * S, bz + p.z * sq * S * MZ), rx = Math.abs(e.x - c.x);
        ctx.fillStyle = 'rgba(220,230,240,.22)'; ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, rx / 2, 0, 0, Math.PI * 2); ctx.fill();
        const a = T * 40 + (u.id || 0); ctx.strokeStyle = 'rgba(240,246,252,.75)'; ctx.lineWidth = Math.max(1, k / 34); ctx.beginPath(); ctx.moveTo(c.x - Math.cos(a) * rx, c.y - Math.sin(a) * rx / 2); ctx.lineTo(c.x + Math.cos(a) * rx, c.y + Math.sin(a) * rx / 2); ctx.stroke(); continue; }
      DV.mechCube(ctx, proj, k, wx, wy, bz + p.z * sq * S * MZ, p.w * S, p.d * S, p.h * sq * S * MZ, (u.yaw || 0) + p.yaw, p.c, { emit: p.e, white: p.e ? 0 : wf, ice: u.ice && !p.e });
      if (p.e && o.glow !== false) { const g = proj(wx, wy, bz + (p.z + p.h / 2) * S * MZ); DV.mechGlow(ctx, g.x, g.y, k * .16 * S, p.c, .55); }
    }
  };
  /** The colours a broken mech scatters as cubes. */
  DV.mechDebris = (type, tier = 0) => { const t = MECH_T[Math.max(0, Math.min(3, tier))]; return [t.body, t.dark, MECH_ACC[type] || t.lite, MJ, t.lite]; };
  /** A still 3/4 portrait of a mech on a canvas of size×size CSS px (cards, icons, the factory). */
  DV.mechPortrait = function (canvas, type, tier = 0, size = 48, o = {}) {
    const res = o.res || window.devicePixelRatio || 1, W = Math.round(size * res); canvas.width = W; canvas.height = W; canvas.style.width = size + 'px'; canvas.style.height = size + 'px'; canvas.style.imageRendering = 'auto';
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, W, W);
    const u = { type, tier, x: 0, y: 0, z: 0, yaw: o.yaw ?? .95, mv: 0, ph: 0, id: 1 }, nil = new Proxy({}, { get: () => () => {}, set: () => true });
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const iso = (x, y, z) => ({ x: x - y, y: (x + y) / 2 - z });
    DV.drawMech(nil, (x, y, z) => { const q = iso(x, y, z); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); return q; }, 1, u, 0, { shadow: false, glow: false });
    y1 = Math.max(y1, .2); const pad = W * .08, kk = Math.min((W - pad * 2) / (x1 - x0), (W - pad * 2) / (y1 - y0)), ox = W / 2 - (x0 + x1) / 2 * kk, oy = W / 2 - (y0 + y1) / 2 * kk;
    DV.drawMech(ctx, (x, y, z) => { const q = iso(x, y, z); return { x: ox + q.x * kk, y: oy + q.y * kk }; }, kk, u, o.t || 0, { shadow: o.shadow !== false, glow: o.glow });
    return canvas;
  };
  DV.spriteRows = function (o) { return o.name === 'cat' ? catRows(o) : o.name === 'bot' ? botRows(o) : techRows(o); };
  DV.drawPixels = function (canvas, rows, pal, scale = 4, outline = OUT) {
    const h = rows.length, w = Math.max(...rows.map(r => r.length));
    canvas.width = w + 2; canvas.height = h + 2;
    canvas.style.width = (w + 2) * scale + 'px'; canvas.style.height = (h + 2) * scale + 'px'; canvas.style.imageRendering = 'pixelated';
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, w + 2, h + 2);
    const at = (x, y) => (y >= 0 && y < h && x >= 0 && x < rows[y].length && rows[y][x] !== '.' && rows[y][x] !== ' ');
    if (outline) {
      ctx.fillStyle = outline;
      for (let y = -1; y <= h; y++) for (let x = -1; x <= w; x++) if (!at(x, y) && (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1))) ctx.fillRect(x + 1, y + 1, 1, 1);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < rows[y].length; x++) { const ch = rows[y][x]; if (ch === '.' || ch === ' ') continue; ctx.fillStyle = pal[ch] || '#f0f'; ctx.fillRect(x + 1, y + 1, 1, 1); }
  };
  DV.drawSprite = function (canvas, o = {}) {
    const rows = DV.spriteRows(o);
    let pal;
    if (o.name === 'cat') pal = CATPAL;
    else if (o.name === 'bot') pal = BOTPAL;
    else if (o.name === 'mira') pal = Object.assign({}, PAL.base, { h: '#e2706a', j: '#f6b549', z: '#fff6e6', B: '#c4554a', p: '#3b4a6b' });
    else pal = Object.assign({}, PAL.base, PAL.skins[o.skin] || {});
    DV.drawPixels(canvas, rows, pal, o.scale || 4);
  };

  /* ---------------- ICONS ---------------- */
  DV.ICONS = {
    coin: { r: ['..aaaaa..', '.aAAAAAa.', 'aAAaaaAAa', 'aAaAAAAAa', 'aAaAAAAAa', 'aAaAAAAAa', 'aAAaaaAAa', '.aAAAAAa.', '..aaaaa..'], p: { a: '#c9832a', A: '#f6c35a' } },
    bolt: { r: ['....yyy', '...yyy.', '..yyy..', '.yyyyyy', '...yyy.', '..yyy..', '.yy....'], p: { y: '#f6c35a' } },
    heat: { r: ['...r...', '..rr...', '..rrr..', '.rrorr.', '.roorr.', 'rrooorr', 'rroyorr', '.rrrrr.'], p: { r: '#ec6a5a', o: '#f6a04d', y: '#ffe08a' } },
    chip: { r: ['.p.p.p.', 'ppppppp', '.pGGGp.', 'ppGgGpp', '.pGGGp.', 'ppppppp', '.p.p.p.'], p: { p: '#6b7a8a', G: '#6fd8bd', g: '#e2fffa' } },
    ai: { r: ['...l...', '...l...', '..lLl..', 'lLLwLLl', '..lLl..', '...l...', '...l...'], p: { l: '#9a8cf2', L: '#c3b9ff', w: '#ffffff' } },
    // $DOLLAIR: the emblem (dark octagon, cream diamond and cross, coral core) at coin size
    dollair: { r: ['.kkkkkkk.', 'kkkkwkkkk', 'kkkwwwkkk', 'kkwkokwkk', 'kwwooowwk', 'kkwkokwkk', 'kkkwwwkkk', 'kkkkwkkkk', '.kkkkkkk.'], p: { k: '#4a5364', w: '#f3ecdc', o: '#fa6336' } },
    usdg: { r: ['..ggggg..', '.gGGGGGg.', 'gGGwwwGGg', 'gGwGGGGGg', 'gGGwwwGGg', 'gGGGGGwGg', 'gGGwwwGGg', '.gGGGGGg.', '..ggggg..'], p: { g: '#1f8a5b', G: '#3fc98a', w: '#ffffff' } },
    bot: { r: ['...a...', '.bbbbb.', 'bSeSeSb', 'bSSSSSb', '.bbbbb.', '.tbbbt.', '.w...w.'], p: { a: '#f2a93b', b: '#eef2f6', S: '#1e2a3a', e: '#7fe0d0', t: '#2f8a83', w: '#4a5563' } },
    eth: { r: ['...e...', '..eEe..', '.eEEEe.', 'eEEEEEe', '.eEEEe.', '..eEe..', '...e...'], p: { e: '#7465cc', E: '#b3a8ff' } },
    daily: { r: ['.k...k.', 'rrrrrrr', 'rrrrrrr', 'zzzzzzz', 'zkzkzkz', 'zzzzzzz', 'zkzkzaz', 'zzzzzzz'], p: { k: '#262a3a', r: '#ec6a5a', z: '#fbf3e6', a: '#f6b549' } },
    pass: { r: ['ttttttt', 't..y..t', 't.yyy.t', 'tyyyyyt', 't.y.y.t', 't.....t', 'ttttttt'], p: { t: '#2f8a83', y: '#f6c35a', '.': null } },
    gift: { r: ['..r.r..', '...r...', 'rrrrrrr', 'yyyryyy', 'yyyryyy', 'yyyryyy', 'yyyryyy'], p: { r: '#ec6a5a', y: '#f6c35a' } },
    album: { r: ['bbbbbb.', 'bzzzzbb', 'bzGGzbb', 'bzGGzbb', 'bzzzzbb', 'bzzzzbb', 'bbbbbb.'], p: { b: '#2f8a83', z: '#fbf3e6', G: '#f6b549' } },
    wrench: { r: ['.g...g.', '.gg.gg.', '..ggg..', '...g...', '...g...', '...g...', '...gg..'], p: { g: '#aeb7c0' } },
    gear: { r: ['..g.g..', '.ggggg.', 'gggkggg', '.gkkkg.', 'gggkggg', '.ggggg.', '..g.g..'], p: { g: '#aeb7c0', k: '#4a5563' } },
    home: { r: ['...h...', '..hhh..', '.hhhhh.', 'hhhhhhh', '.wwdww.', '.wwdww.', '.wwdww.'], p: { h: '#ec6a5a', w: '#fbf3e6', d: '#6b4a33' } },
    bag: { r: ['..kkk..', '.k...k.', 'aaaaaaa', 'aAAAAAa', 'aAAAAAa', 'aAAAAAa', '.aaaaa.'], p: { k: '#6b4a33', a: '#c9832a', A: '#f6c35a' } },
    trophy: { r: ['yyyyyyy', 'yYYYYYy', '.yYYYy.', '..yYy..', '...y...', '..yyy..', '.yyyyy.'], p: { y: '#c9832a', Y: '#f6c35a' } },
    check: { r: ['......g', '.....gg', 'g...gg.', 'gg.gg..', '.ggg...', '..g....'], p: { g: '#6fd8bd' } },
    lock: { r: ['..kkk..', '.k...k.', '.k...k.', 'aaaaaaa', 'aaakaaa', 'aaakaaa', 'aaaaaaa'], p: { k: '#aeb7c0', a: '#f6c35a' } },
    cool: { r: ['...c...', '.c.c.c.', '..ccc..', 'ccccccc', '..ccc..', '.c.c.c.', '...c...'], p: { c: '#86cbe4' } },
    arrow: { r: ['..yyy..', '..yyy..', '..yyy..', 'yyyyyyy', '.yyyyy.', '..yyy..', '...y...'], p: { y: '#f6c35a' } },
    paw: { r: ['.f...f.', '.f.f.f.', '...f...', '.......', '..fff..', '.fffff.', '.fffff.'], p: { f: '#f0a55a' } },
    star: { r: ['...y...', '..yyy..', 'yyyyyyy', '.yyyyy.', '.yy.yy.', 'yy...yy'], p: { y: '#f6c35a' } },
    play: { r: ['g......', 'ggg....', 'ggggg..', 'ggggggg', 'ggggg..', 'ggg....', 'g......'], p: { g: '#6fd8bd' } },
    shift: { r: ['..kkk..', '.kwwwk.', 'kwwkwwk', 'kwwkwwk', 'kwwwkwk', '.kwwwk.', '..kkk..'], p: { k: '#2f8a83', w: '#fbf3e6' } }
  };
  // the raid robots double as icons for the army bar
  for (const k in DV.ROBOTS) { DV.ICONS['robot-' + k] = { r: DV.ROBOTS[k], p: robotPal(k, 0) }; if (k !== 'emp') for (let t = 1; t < 4; t++) DV.ICONS['robot-' + k + '-' + t] = { r: DV.ROBOTS[k], p: robotPal(k, t) }; }
  DV.drawIcon = function (canvas, name, size = 24, outline = true) {
    // the raid robots are voxel mechs now: their icons are 3/4 portraits
    const mech = /^robot-(scrap|radio|loader|drone|emp|solder|hacker|sapper|printer|pilot|fpv)(?:-(\d))?$/.exec(name || '');
    if (mech) { DV.mechPortrait(canvas, mech[1], +(mech[2] || 0), size); return; }
    const ic = DV.ICONS[name]; if (!ic) return;
    const w = Math.max(...ic.r.map(r => r.length)) + 2, h = ic.r.length + 2, sc = Math.max(1, Math.round(size / Math.max(w, h)));
    const pal = Object.assign({}, ic.p); for (const k in pal) if (pal[k] === null) delete pal[k];
    const rows = ic.r.map(r => r.split('').map(ch => pal[ch] ? ch : '.').join(''));
    DV.drawPixels(canvas, rows, pal, sc, outline ? OUT : null);
  };

  /* ---------------- CUSTOM ELEMENTS ---------------- */
  class PxIcon extends HTMLElement {
    static get observedAttributes() { return ['name', 'size', 'flat']; }
    connectedCallback() { this.style.display = 'inline-block'; this.style.lineHeight = '0'; this.style.flex = 'none'; if (!this.c) { this.c = document.createElement('canvas'); this.appendChild(this.c); } this.draw(); }
    attributeChangedCallback() { if (this.c) this.draw(); }
    draw() { DV.drawIcon(this.c, this.getAttribute('name'), +(this.getAttribute('size') || 24), !this.hasAttribute('flat')); }
  }
  class PxSprite extends HTMLElement {
    static get observedAttributes() { return ['name', 'emotion', 'skin', 'frame', 'view', 'scale', 'walk']; }
    connectedCallback() { this.style.display = 'inline-block'; this.style.lineHeight = '0'; if (!this.c) { this.c = document.createElement('canvas'); this.appendChild(this.c); } this.draw(); this.sync(); }
    disconnectedCallback() { clearInterval(this.iv); this.iv = null; }
    attributeChangedCallback() { if (this.c) { this.draw(); this.sync(); } }
    sync() { const w = this.hasAttribute('walk'); if (w && !this.iv) { this.f = 0; this.iv = setInterval(() => { this.f = (this.f + 1) % 4; this.draw(); }, 140); } if (!w && this.iv) { clearInterval(this.iv); this.iv = null; this.f = 0; this.draw(); } }
    draw() {
      const fr = this.iv ? [0, 1, 0, 2][this.f || 0] : +(this.getAttribute('frame') || 0);
      DV.drawSprite(this.c, { name: this.getAttribute('name') || 'tech', emotion: this.getAttribute('emotion') || 'neutral', skin: this.getAttribute('skin') || 'standard', frame: fr, view: this.getAttribute('view') || 'front', scale: +(this.getAttribute('scale') || 4), blink:!this.hasAttribute('walk')&&this.ambientPose?.blink, tail:this.ambientPose?.tail });
    }
  }
  class IsoScene extends HTMLElement {
    static get observedAttributes() { return ['scene', 'level', 'scale', 'incident']; }
    connectedCallback() { this.style.display = 'inline-block'; this.style.lineHeight = '0'; if (!this.c) { this.c = document.createElement('canvas'); this.appendChild(this.c); } this.build(); }
    disconnectedCallback() { clearInterval(this.iv); this.iv = null; }
    attributeChangedCallback() { if (this.c) this.build(); }
    build() {
      const sc = this.getAttribute('scene') || 'campus', lv = +(this.getAttribute('level') || 0), inc = this.getAttribute('incident');
      this.s = sc === 'room' ? DV.scenes.room(lv, { incident: inc == null ? undefined : +inc }) : DV.scenes[sc]();
      this.t = 0; this.paint();
      clearInterval(this.iv); if (this.hasAttribute('animate')) this.iv = setInterval(() => { this.t += 0.35; this.paint(); }, 350);
    }
    paint() { this.info = DV.render(this.c, this.s, { scale: +(this.getAttribute('scale') || 2), t: this.t }); if (this.hasAttribute('fit')) { this.style.display = 'block'; this.c.style.width = '100%'; this.c.style.height = 'auto'; this.c.style.display = 'block'; } }
  }
  if (!customElements.get('px-icon')) customElements.define('px-icon', PxIcon);
  if (!customElements.get('px-sprite')) customElements.define('px-sprite', PxSprite);
  if (!customElements.get('iso-scene')) customElements.define('iso-scene', IsoScene);
  DV.ready = true;
})();

/* DOLLAIR public site shell: landing + papers, shared navigation,
 * copy buttons and the pool emission chart. Pool numbers follow src/dollair-lab/pool.js. */
(() => {
  // Suppress mouse context menus without blocking editing, copying selected text or keyboard menus.
  document.addEventListener('contextmenu', e => {
    if (e.button !== 2 || e.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])') || window.getSelection()?.toString().trim()) return;
    e.preventDefault();
  });
  const root = document.documentElement;
  const referral = () => {
    let value = new URL(location.href).searchParams.get('ref') || '';
    try { value = value || localStorage.getItem('dl-ref') || ''; } catch {}
    value = value.toUpperCase();
    if (!/^[A-Z2-9]{8}$/.test(value)) return '';
    try { localStorage.setItem('dl-ref', value); } catch {}
    return value;
  };
  function apply() {
    const t = root.dataset.titleEn; if (t) document.title = t;
    const d = root.dataset.descEn, meta = document.querySelector('meta[name="description"]'); if (d && meta) meta.content = d;
    for (const [property, content] of [['og:title', t], ['og:description', d], ['og:type', document.body.classList.contains('landing') ? 'website' : 'article']]) {
      const tag = document.querySelector('meta[property="' + property + '"]'); if (tag && content) tag.content = content;
    }
    const ref = referral();
    if (ref) document.querySelectorAll('a[data-play]').forEach(a => {
      const u = new URL(a.getAttribute('href'), location.href);
      if (u.origin !== location.origin) return;
      u.searchParams.set('ref', ref);
      a.href = u.pathname + u.search + u.hash;
    });
    toc(); charts();
  }

  /* contents from the visible article's numbered sections; the section being read is highlighted */
  let heads = [], links = [], queued = false;
  function toc() {
    heads = []; links = [];
    const list = document.querySelector('.toc ol'); if (!list) return;
    const article = document.querySelector('article'); if (!article) return;
    heads = [...article.querySelectorAll('h2[id]')];
    links = heads.map(h => { const a = document.createElement('a'); a.href = '#' + h.id; a.textContent = h.dataset.toc || h.textContent; return a; });
    list.replaceChildren(...links.map(a => { const li = document.createElement('li'); li.append(a); return li; }));
    mark();
  }
  function mark() {
    queued = false; let on = -1;
    heads.forEach((h, i) => { if (h.getBoundingClientRect().top < 140) on = i; });
    links.forEach((a, i) => a.classList.toggle('on', i === on));
  }
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });


  /* Keep the header alive between Home and all three documents. Real links still
   * work without JS, for new tabs, and as a fallback if a fetch fails. */
  const paperPaths = new Set(['/', '/index.html', '/whitepaper', '/terms', '/privacy']), pages = new Map();
  let shownPath = location.pathname, navigation = 0, pending = null;
  const scrollState = () => ({ x: scrollX, y: scrollY });
  function rememberPosition() {
    history.replaceState({ ...history.state, paperScroll: scrollState() }, '', location.href);
  }
  function restorePosition(url, position) {
    const anchor = url.hash && document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (anchor && !position) anchor.scrollIntoView({ behavior: 'instant', block: 'start' });
    else window.scrollTo({ left: position?.x || 0, top: position?.y || 0, behavior: 'instant' });
  }
  async function openPaper(url, { pop = false, position = null } = {}) {
    const turn = ++navigation;
    pending?.abort(); window.DollairSiteMotion?.cancel();
    const request = new AbortController(); pending = request;
    document.querySelector('#site-content')?.setAttribute('aria-busy', 'true');
    try {
      let html = pages.get(url.pathname);
      if (!html) {
        const response = await fetch(url.pathname, { signal: request.signal, headers: { Accept: 'text/html' } });
        if (!response.ok || new URL(response.url).origin !== location.origin) throw new Error('Document unavailable');
        html = await response.text();
      }
      if (turn !== navigation) return;
      const next = new DOMParser().parseFromString(html, 'text/html');
      const content = next.querySelector('#site-content'), landing = next.body.hasAttribute('data-dollair-landing');
      if (!content?.querySelector(landing ? 'main.landing-main' : 'main.paper article[data-l="en"]') || !content.querySelector('.foot') ||
          !next.documentElement.dataset.titleEn || !next.documentElement.dataset.titleRu) throw new Error('Invalid document');
      // Fetch and validate before dimming the current view. New clicks cancel a
      // previous exit immediately; a stale response can never replace the page.
      await window.DollairSiteMotion?.leave();
      if (turn !== navigation) return;
      pages.set(url.pathname, html);
      if (!pop) {
        rememberPosition();
        history.pushState({ paperScroll: { x: 0, y: 0 } }, '', url.pathname + url.search + url.hash);
      }
      document.querySelector('#site-content').replaceWith(document.importNode(content, true));
      document.body.classList.toggle('landing', landing);
      document.body.toggleAttribute('data-dollair-landing', landing);
      for (const key of ['titleEn', 'titleRu', 'descEn', 'descRu']) root.dataset[key] = next.documentElement.dataset[key] || '';
      shownPath = url.pathname;
      document.querySelectorAll('.nav a').forEach(a => {
        if (new URL(a.href).pathname.replace(/^\/index\.html$/, '/') === shownPath.replace(/^\/index\.html$/, '/')) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      });
      apply();
      fold();
      const heading = document.querySelector('#site-content h1');
      heading?.setAttribute('tabindex', '-1'); heading?.focus({ preventScroll: true });
      restorePosition(url, position);
      window.DollairSiteMotion?.enter({ initial: false, position });
    } catch (error) {
      if (turn !== navigation || error.name === 'AbortError') return;
      if (pop) location.reload(); else location.assign(url.href);
    } finally {
      if (turn === navigation) { pending = null; document.querySelector('#site-content')?.removeAttribute('aria-busy'); }
    }
  }
  addEventListener('popstate', e => {
    const url = new URL(location.href);
    if (!paperPaths.has(url.pathname)) return;
    if (url.pathname !== shownPath) openPaper(url, { pop: true, position: e.state?.paperScroll || null });
    else {
      navigation++; pending?.abort(); pending = null; window.DollairSiteMotion?.cancel();
      document.querySelector('#site-content')?.removeAttribute('aria-busy');
      apply();
    }
  });

  document.addEventListener('click', e => {
    const paperLink = e.target.closest('a[href]');
    if (paperLink && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey &&
        !paperLink.hasAttribute('download') && (!paperLink.target || paperLink.target === '_self')) {
      const url = new URL(paperLink.href, location.href);
      if (url.origin === location.origin && paperPaths.has(url.pathname) && (url.pathname !== shownPath || !url.hash)) {
        e.preventDefault();
        if (url.pathname !== shownPath) openPaper(url);
        else {
          // Re-selecting the current page cancels a pending switch and returns to
          // its top. Keep in-page hash links native, including the mobile TOC.
          navigation++; pending?.abort(); pending = null; window.DollairSiteMotion?.cancel();
          document.querySelector('#site-content')?.removeAttribute('aria-busy');
          history.replaceState(history.state, '', url.pathname + url.search);
          apply(); restorePosition(url, null);
        }
        return;
      }
    }

    const copy = e.target.closest('[data-copy]');
    if (copy) {
      const done = () => { const was = copy.textContent; copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = was; }, 1400); };
      if (navigator.clipboard) navigator.clipboard.writeText(copy.dataset.copy).then(done, () => {}); return;
    }
    if (e.target.closest('[data-print]')) { window.print(); return; }
    // the contents stay open beside the paper on a wide screen; on a phone they fold away after a jump
    if (e.target.closest('.toc > summary') && !narrow.matches) { e.preventDefault(); return; }
    const jump = e.target.closest('.toc a'); if (jump && narrow.matches) jump.closest('details')?.removeAttribute('open');
  });
  const narrow = matchMedia('(max-width: 900px)'), fold = () => document.querySelector('.toc')?.toggleAttribute('open', !narrow.matches);
  fold(); narrow.addEventListener?.('change', fold);

  /* ---------- pool emission: share of the pool released if every block is fully claimed ---------- */
  const POOL = 100e6, HALF = 120, CAP = .2, LAMBDA = Math.LN2 / (HALF * 86400);
  const released = d => 1 - Math.pow(2, -d / HALF), stream = d => POOL * Math.pow(2, -d / HALF) * LAMBDA;
  const T = { tip: (d, r, s) => [`Day ${d}`, `${(r * 100).toFixed(1)}% released`, `stream ${s.toFixed(2)}/s · account cap ${(s * CAP).toFixed(2)}/s`], m120: '120 days · 50%', m365: '1 year · 88%' };
  const NS = 'http://www.w3.org/2000/svg', el = (n, a = {}, kids = []) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); e.append(...kids); return e; };
  // drawn at the plot's own width so the labels stay readable on a phone
  function chart(fig) {
    const plot = fig.querySelector('.plot'); if (!plot.clientWidth) return;
    const W = Math.round(Math.max(300, Math.min(640, plot.clientWidth))), small = W < 480;
    const L = T, H = small ? 220 : 260, m = { l: 40, r: small ? 12 : 16, t: 14, b: 30 }, X0 = 0, X1 = 730;
    const x = d => m.l + (d - X0) / (X1 - X0) * (W - m.l - m.r), y = v => m.t + (1 - v) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': fig.querySelector('figcaption')?.textContent || '' });
    const grid = el('g', { class: 'grid' }), axis = el('g', { class: 'axis' });
    for (const v of [0, .25, .5, .75, 1]) { grid.append(el('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) })); axis.append(el('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, [String(v * 100) + '%'])); }
    for (const d of small ? [0, 120, 365, 730] : [0, 120, 240, 365, 480, 600, 730]) axis.append(el('text', { x: x(d), y: H - 8, 'text-anchor': d === 0 ? 'start' : d === 730 ? 'end' : 'middle' }, [String(d)]));
    let line = '', area = `M${x(0)},${y(0)}`;
    for (let d = 0; d <= X1; d += 5) { const p = `${x(d).toFixed(1)},${y(released(d)).toFixed(1)}`; line += (d ? 'L' : 'M') + p; area += 'L' + p; }
    area += `L${x(X1)},${y(0)}Z`;
    svg.append(grid, el('path', { d: area, fill: 'var(--chart)', opacity: '.12' }), el('path', { d: line, fill: 'none', stroke: 'var(--chart)', 'stroke-width': 2, 'stroke-linejoin': 'round' }), axis);
    // two direct labels only: the half-life and one year
    for (const [d, label, dx, anchor] of [[120, L.m120, 10, 'start'], [365, L.m365, 10, 'start']]) {
      const cx = x(d), cy = y(released(d));
      svg.append(el('circle', { cx, cy, r: 5, fill: 'var(--chart)', stroke: 'var(--paper-2)', 'stroke-width': 2 }));
      svg.append(el('text', { x: cx + dx, y: cy + 16, 'text-anchor': anchor, fill: 'var(--ink)', 'font-size': 12, 'font-weight': 700, 'font-family': 'Onest, system-ui, sans-serif' }, [label]));
    }
    // hover: crosshair + tooltip
    const cross = el('line', { y1: m.t, y2: H - m.b, stroke: 'var(--ink-2)', 'stroke-width': 1, 'stroke-dasharray': '3 3', visibility: 'hidden' });
    const dot = el('circle', { r: 5, fill: 'var(--chart)', stroke: 'var(--paper-2)', 'stroke-width': 2, visibility: 'hidden' });
    const tip = el('g', { class: 'tip', visibility: 'hidden' }), box = el('rect', { rx: 8, width: 190, height: 62 }), lines = [0, 1, 2].map(i => el('text', { x: 10, y: 19 + i * 17 }));
    tip.append(box, ...lines); svg.append(cross, dot, tip);
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }); svg.append(hit);
    const move = ev => {
      const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W;
      const d = Math.round(Math.max(X0, Math.min(X1, (px - m.l) / (W - m.l - m.r) * (X1 - X0) + X0)));
      const cx = x(d), cy = y(released(d)), text = L.tip(d, released(d), stream(d));
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); dot.setAttribute('cx', cx); dot.setAttribute('cy', cy);
      lines.forEach((t, i) => { t.textContent = text[i]; t.setAttribute('font-weight', i ? 500 : 700); });
      const bw = Math.ceil(Math.max(...lines.map(t => t.getComputedTextLength()))) + 20; box.setAttribute('width', bw);
      const tx = cx + 10 + bw > W ? Math.max(2, cx - 10 - bw) : cx + 10, ty = Math.max(m.t, Math.min(H - m.b - 62, cy - 70));
      tip.setAttribute('transform', `translate(${tx},${ty})`);
      [cross, dot, tip].forEach(n => n.setAttribute('visibility', 'visible'));
    };
    hit.addEventListener('pointermove', move); hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', () => [cross, dot, tip].forEach(n => n.setAttribute('visibility', 'hidden')));
    plot.replaceChildren(svg);
  }
  const charts = () => document.querySelectorAll('figure[data-chart="emission"]').forEach(chart);
  let resized = 0; addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(charts, 150); });

  apply();
  window.DollairSiteMotion?.enter({ initial: true });
})();

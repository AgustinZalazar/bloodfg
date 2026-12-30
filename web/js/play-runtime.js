// Runs inside the page that is played or downloaded (server/src/play.mjs), never in the editor.
// A plain script: it gets everything from the attributes of the page.
(() => {
  'use strict';
  const EASE = { linear: 'linear', ease: 'ease', in: 'cubic-bezier(.4,0,1,1)', out: 'cubic-bezier(.2,0,0,1)', 'in-out': 'cubic-bezier(.45,0,.55,1)', spring: 'cubic-bezier(.34,1.56,.64,1)' };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const all = (q, from = document) => [...from.querySelectorAll(q)];
  const byKey = key => document.querySelector(`[data-key="${key}"]`);
  const rules = el => JSON.parse(el.dataset.do || '[]');
  const time = (r, more = {}) => ({ duration: calm ? 0 : r.ms, easing: EASE[r.ease], delay: calm ? 0 : r.wait, fill: 'backwards', ...more });

  // ---- screens
  const past = [];
  let now = document.querySelector('.screen:not([hidden])'), moving = null;
  const fit = () => all('.screen,.layer>.sheet').forEach(s => { s.style.zoom = Math.min(1, document.documentElement.clientWidth / Number(s.dataset.w)); });
  addEventListener('resize', fit);

  /** Where a screen comes from, or goes to when it leaves. */
  const away = (way, out) => ({
    fade: { opacity: 0 }, zoom: { opacity: 0, transform: `scale(${out ? 1.04 : 0.94})` },
    left: { transform: `translateX(${out ? -30 : 100}%)` }, right: { transform: `translateX(${out ? 30 : -100}%)` },
    up: { transform: `translateY(${out ? -15 : 100}%)` }, down: { transform: `translateY(${out ? 15 : -100}%)` },
  }[way] || {});

  function go(key, r, back) {
    const target = byKey(key);
    if (!target) return;
    const screen = target.closest('.screen'), smooth = calm || r.way === 'none' ? 'auto' : 'smooth';
    if (!screen || screen === now) return target.scrollIntoView({ behavior: smooth, block: 'start' });
    closeLayers();
    moving?.finish();
    const old = now, top = scrollY, height = innerHeight;
    if (!back) past.push({ key: old.dataset.key, top, way: r.way, ms: r.ms, ease: r.ease });
    screen.hidden = false;
    now = screen;
    document.body.style.background = screen.dataset.back;
    const way = r.way || 'fade';
    if (calm || way === 'none' || !r.ms) old.hidden = true;
    else {
      // The one that leaves stays where it was on the window while the other one arrives.
      const cover = document.createElement('div');
      cover.className = 'leaving';
      cover.style.height = `${height}px`;
      cover.style.background = old.dataset.back;
      old.before(cover);
      cover.append(old);
      old.style.marginTop = `${-top / (parseFloat(old.style.zoom) || 1)}px`;
      const o = { duration: r.ms, easing: EASE[r.ease], fill: 'both' };
      cover.animate([{}, way === 'fade' ? {} : away(way, true)], o);
      const arrival = screen.animate([away(way, false), {}], { ...o, fill: 'backwards' });
      const end = () => { old.hidden = true; old.style.marginTop = ''; cover.replaceWith(old); if (moving === arrival) moving = null; };
      moving = arrival;
      arrival.onfinish = end; arrival.oncancel = end;
    }
    if (target !== screen) target.scrollIntoView({ block: 'start' }); else scrollTo({ top: back ?? 0, behavior: 'instant' });
    enter(screen);
  }

  // ---- layers above the screen: menus, dialogs
  const layers = [];
  function open(key, r, from) {
    const sheet = byKey(key);
    if (!sheet || layers.some(l => l.sheet === sheet)) return;
    const layer = sheet.parentElement;
    layer.hidden = false;
    layers.push({ layer, sheet, r, from });
    fit();
    const wide = sheet.offsetWidth >= now.offsetWidth * 0.9;
    layer.classList.toggle('wide', wide);
    layer.style.paddingTop = wide && sheet.dataset.down ? `${sheet.dataset.down * (parseFloat(sheet.style.zoom) || 1)}px` : '';
    const near = { up: { opacity: 0, transform: 'translateY(24px)' }, down: { opacity: 0, transform: 'translateY(-24px)' }, left: { opacity: 0, transform: 'translateX(24px)' }, right: { opacity: 0, transform: 'translateX(-24px)' } };
    layer.animate([{ background: 'transparent' }, {}], time(r));
    if (r.way !== 'none') sheet.animate([near[r.way] || away(r.way || 'fade', false), {}], time(r));
    sheet.tabIndex = -1;
    sheet.focus({ preventScroll: true });
    enter(sheet);
  }
  function close() {
    const l = layers.pop();
    if (!l) return false;
    l.layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: calm ? 0 : Math.min(200, l.r.ms) }).onfinish = () => { l.layer.hidden = true; };
    l.from?.focus?.({ preventScroll: true });
    return true;
  }
  const closeLayers = () => { while (close()); };
  all('.layer').forEach(l => l.addEventListener('click', e => { if (e.target === l) close(); }));
  addEventListener('keydown', e => { if (e.key === 'Escape' && !close() && parent !== window) parent.postMessage({ bloodfg: 'close' }, '*'); });

  // ---- states
  function toggle(el, on, r) {
    if (el.classList.contains('on') === on) return;
    const size = () => [el.offsetWidth, el.offsetHeight], before = size();
    if (!calm) {
      // The size of the new state is measured without its transitions, and then they start from here.
      el.classList.add('still'); el.classList.toggle('on', on);
      const after = size();
      el.classList.toggle('on', !on); void el.offsetWidth;
      el.classList.remove('still'); void el.offsetWidth;
      if (Math.abs(after[1] - before[1]) > 1) el.animate([{ height: `${before[1]}px`, overflow: 'clip' }, { height: `${after[1]}px`, overflow: 'clip' }], { duration: r.ms, easing: EASE[r.ease] });
    }
    el.classList.toggle('on', on);
    if (el.hasAttribute('aria-expanded')) el.setAttribute('aria-expanded', String(on !== el.hasAttribute('data-active')));
  }
  function state(el, r) {
    const group = el.dataset.one ? all(`[data-one="${el.dataset.one}"]`, el.closest('.screen,.sheet') || document) : [el];
    if (!el.dataset.one) return toggle(el, !el.classList.contains('on'), r);
    const chosen = x => x.classList.contains('on') !== x.hasAttribute('data-active');
    if (chosen(el)) return el.hasAttribute('data-shuts') ? toggle(el, !el.classList.contains('on'), r) : undefined;
    for (const x of group) if (chosen(x) !== (x === el)) toggle(x, !x.classList.contains('on'), r);
  }
  function show(key, r) {
    const el = byKey(key);
    if (!el || !el.classList.contains('off')) return;
    for (const x of el.parentElement.children) if (x.hasAttribute('data-panel')) x.classList.toggle('off', x !== el);
    if (r.way !== 'none') el.animate([way2(r.way || 'fade', 16), {}], time(r));
    enter(el);
  }

  // ---- carousels: the track moves by one of its children
  function slide(key, r, step) {
    const track = byKey(key);
    if (!track) return;
    const kids = [...track.children].filter(k => k.offsetWidth), down = getComputedStyle(track).flexDirection === 'column';
    if (kids.length < 2) return;
    const start = k => (down ? k.offsetTop : k.offsetLeft), room = down ? track.parentElement.clientHeight : track.parentElement.clientWidth;
    const last = kids.at(-1), total = start(last) + (down ? last.offsetHeight : last.offsetWidth) - start(kids[0]);
    const at = Number(track.dataset.at || 0), most = Math.max(0, total - (room - 2 * Math.max(0, down ? track.offsetTop : track.offsetLeft)));
    const far = i => Math.min(most, start(kids[i]) - start(kids[0]));
    let i = Math.min(kids.length - 1, Math.max(0, at + step));
    if (step > 0 && far(at) >= most) i = 0; // from the end, back to the beginning
    while (i > 0 && far(i - 1) >= most) i -= 1;
    track.dataset.at = String(i);
    track.style.transition = calm ? 'none' : `transform ${r.ms}ms ${EASE[r.ease]}`;
    track.style.transform = down ? `translateY(${-far(i)}px)` : `translateX(${-far(i)}px)`;
  }

  // ---- appearing, counting, loops
  const way2 = (what, d) => ({
    fade: { opacity: 0 }, zoom: { opacity: 0, transform: 'scale(.94)' },
    up: { opacity: 0, transform: `translateY(${d}px)` }, down: { opacity: 0, transform: `translateY(${-d}px)` },
    left: { opacity: 0, transform: `translateX(${d}px)` }, right: { opacity: 0, transform: `translateX(${-d}px)` },
  }[what] || {});
  function appear(el, r) {
    if (r.what === 'count') return count(el, r);
    el.animate([way2(r.what, 24), {}], time(r));
  }
  /** Counts up to the first number of a text, written as it is: "1.284.930", "99,98 %", "$ 1.850". */
  function count(el, r) {
    const text = el.dataset.text ??= el.textContent, m = text.match(/\d[\d.,]*\d|\d/);
    if (!m || calm) return;
    const groups = /^\d{1,3}([.,]\d{3})+(?!\d)/.exec(m[0]), mark = groups?.[1][0] ?? '', rest = groups ? m[0].slice(groups[0].length) : (/[.,]\d+$/.exec(m[0])?.[0] ?? '');
    const decimals = Math.max(0, rest.length - 1), end = Number((mark ? m[0].split(mark).join('') : m[0]).replace(',', '.'));
    if (!Number.isFinite(end)) return;
    const write = v => {
      const [whole, part] = v.toFixed(decimals).split('.');
      el.textContent = text.slice(0, m.index) + (mark ? whole.replace(/\B(?=(\d{3})+$)/g, mark) : whole) + (part ? rest[0] + part : '') + text.slice(m.index + m[0].length);
    };
    const run = el.counting = {}, begin = performance.now() + r.wait;
    write(0);
    (function step(t) {
      if (el.counting !== run) return;
      const k = Math.min(1, Math.max(0, (t - begin) / r.ms));
      if (k >= 1) { el.textContent = text; return; }
      write(end * (1 - (1 - k) ** 4));
      requestAnimationFrame(step);
    })(performance.now());
  }
  function loop(el, r) {
    if (calm || el.dataset.loops) return;
    el.dataset.loops = '1';
    const o = { duration: r.ms, easing: EASE[r.ease], delay: r.wait, iterations: Infinity };
    if (r.what === 'spin') return void el.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], o);
    if (r.what === 'float') return void el.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-10px)' }, { transform: 'translateY(0)' }], o);
    if (r.what === 'pulse') return void el.animate([{}, { opacity: 0.45 }, {}], o);
    // A band without end: what it holds, repeated until it fills the box, moves by one repetition.
    const kids = [...el.children], css = getComputedStyle(el), free = css.display !== 'flex', gap = parseFloat(css.columnGap) || 0;
    if (!kids.length) return;
    const last = kids.at(-1), width = free ? el.offsetWidth : last.offsetLeft + last.offsetWidth - kids[0].offsetLeft + gap;
    const height = el.offsetHeight;
    if (width < 1) return;
    kids.forEach(k => { k.style.width = `${k.offsetWidth}px`; k.style.height = `${k.offsetHeight}px`; });
    const band = document.createElement('div'), one = document.createElement('div');
    band.className = 'band';
    one.style.cssText = free ? `position:relative;flex:none;width:${width}px;height:${height}px` : `display:flex;flex:none;align-items:${css.alignItems};gap:${gap}px;width:${width}px;height:100%`;
    one.append(...kids);
    band.append(one);
    for (let i = Math.ceil((el.parentElement.offsetWidth + el.offsetWidth) / width); i > 0; i--) {
      const copy = one.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true'); copy.inert = true;
      band.append(copy);
    }
    el.style.width = `${el.offsetWidth}px`; el.style.height = `${height}px`;
    el.append(band);
    const path = [{ transform: 'translateX(0)' }, { transform: `translateX(${-width}px)` }];
    band.animate(r.what === 'left' ? path : path.reverse(), o);
  }

  const seen = new WeakSet();
  const eye = new IntersectionObserver(list => {
    for (const e of list) {
      if (!e.isIntersecting || seen.has(e.target)) continue;
      if (e.intersectionRatio < 0.15 && e.intersectionRect.height < innerHeight * 0.3) continue;
      seen.add(e.target);
      eye.unobserve(e.target);
      e.target.classList.remove('unseen');
      rules(e.target).filter(r => r.when === 'view').forEach(r => appear(e.target, r));
    }
  }, { threshold: [0, 0.05, 0.15, 0.3] });

  /** A screen, a layer or a panel is on view: what starts by itself starts. */
  function enter(root) {
    for (const el of [root, ...all('[data-do]', root)]) {
      for (const r of rules(el)) {
        if (r.when === 'load' && el.offsetParent !== null) appear(el, r);
        if (r.when === 'loop' && el.offsetParent !== null) loop(el, r);
        if (r.when === 'view' && !calm && !seen.has(el)) { if (r.what !== 'count') el.classList.add('unseen'); eye.observe(el); }
      }
    }
  }

  // ---- clicks
  const does = {
    go: (el, r) => go(r.key, r), open: (el, r) => open(r.key, r, el), close: () => close(), show: (el, r) => show(r.key, r), state,
    next: (el, r) => slide(r.key, r, 1), prev: (el, r) => slide(r.key, r, -1),
    back() { const p = past.pop(), other = { left: 'right', right: 'left', up: 'down', down: 'up' }; if (p) go(p.key, { ...p, way: other[p.way] ?? p.way, wait: 0 }, p.top); },
  };
  const act = el => rules(el).filter(r => r.when === 'click').forEach(r => (r.wait ? setTimeout(() => does[r.what](el, r), r.wait) : does[r.what](el, r)));
  document.addEventListener('click', e => { const el = e.target.closest?.('[data-click]'); if (el) act(el); });
  document.addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.target.tagName === 'BUTTON' || !e.target.matches?.('[data-click]')) return;
    e.preventDefault(); act(e.target);
  });

  fit();
  document.body.style.background = now?.dataset.back || '';
  (document.fonts?.ready ?? Promise.resolve()).then(() => { document.documentElement.classList.add('ready'); if (now) enter(now); });
})();

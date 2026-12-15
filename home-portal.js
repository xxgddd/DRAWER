/* ==========================================================================
   Home Horizon + Daily Letter
   - A faint, edge-on view of the World Window galaxy lies low across the
     home screen like a horizon. It is part of the space, not an object.
   - A small daily letter under the capture box announces today's lights.
     Opening it pushes the camera into that same galaxy, then hands over to
     the World Window's own opening sequence.
   ========================================================================== */
(function createHomeHorizon(root) {
  const host = document.getElementById('noSel');
  const canvas = document.getElementById('homePortalCanvas');
  const veil = document.getElementById('homeDiveVeil');
  const letter = document.getElementById('homeLetter');
  const letterBtn = document.getElementById('homeLetterBtn');
  const openBtn = document.getElementById('homeLetterOpen');
  const input = document.getElementById('quickCaptureInput');
  if (!host || !canvas) return;

  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const TAU = Math.PI * 2;
  const DAILY_KEY = 'drawer_world_window_daily_v1';
  const READ_KEY = 'drawer_home_letter_read_v1';
  const clamp01 = value => Math.max(0, Math.min(1, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInCubic = t => t * t * t;
  const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const isEn = () => root.currentLanguage === 'en' || document.documentElement.lang === 'en';
  const tr = (zh, en) => (typeof root.t === 'function' ? root.t(zh, en) : (isEn() ? en : zh));

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;
  let lastTime = performance.now();
  let spin = 0;
  let glow = 0;          // brightens while the letter is hovered / open
  let glowTarget = 0;
  let dim = 0;           // dims while the user is typing
  let dimTarget = 0;
  let diving = false;
  let diveStart = 0;
  const DIVE_MS = 1500;
  const sparks = [];     // newly saved ideas flying into the horizon
  const flashes = [];

  /* ---------------- galaxy model ---------------- */
  let seed = 20261215;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const gauss = () => (rand() + rand() + rand() - 1.5) / 1.5;
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const CORE = [255, 224, 182];
  const WARM = [242, 152, 98];
  const ROSE = [214, 118, 132];
  const COOL = [128, 186, 226];

  const particles = Array.from({ length: 2600 }, () => {
    const arm = rand() < 0.5 ? 0 : 1;
    const r = Math.pow(rand(), 0.58);
    const spread = (0.46 * (1 - r) + 0.18) * gauss();
    let color;
    if (r < 0.16) color = mix(CORE, WARM, r / 0.16);
    else if (r < 0.52) color = mix(WARM, ROSE, (r - 0.16) / 0.36);
    else color = mix(ROSE, COOL, clamp01((r - 0.52) / 0.42));
    if (rand() > 0.88) color = mix(color, [255, 248, 236], 0.6);
    return {
      r,
      angle: arm * Math.PI + r * 5.2 + spread,
      lift: gauss() * 0.05 * (1 - r * 0.7),
      size: 0.4 + rand() * (r < 0.2 ? 1.5 : 1.05),
      alpha: 0.22 + rand() * 0.6,
      color: `${color[0] | 0},${color[1] | 0},${color[2] | 0}`,
      twinkle: rand() * TAU
    };
  });
  const field = Array.from({ length: 140 }, () => ({
    x: rand(), y: rand(), size: 0.3 + rand() * 0.8, alpha: 0.06 + rand() * 0.2, twinkle: rand() * TAU
  }));
  const lighthouses = [
    { r: 0.86, angle: 2.2, phase: 0 },
    { r: 0.97, angle: 3.75, phase: 0.33 },
    { r: 0.78, angle: 5.3, phase: 0.66 }
  ];

  function frameOf() {
    return {
      cx: width * 0.5,
      cy: height * 0.93,
      radius: Math.max(width * 0.6, 520),
      tilt: 0.17,
      roll: -0.05
    };
  }

  function project(r, angle, lift, f, zoom, tilt) {
    const a = angle + spin;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r * tilt + lift * (1 - tilt * 0.6);
    const x = px * Math.cos(f.roll) - py * Math.sin(f.roll);
    const y = px * Math.sin(f.roll) + py * Math.cos(f.roll);
    return [f.cx + x * f.radius * zoom, f.cy + y * f.radius * zoom];
  }

  /* ---------------- daily letter data ---------------- */
  function todayKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function todayLights() {
    try {
      const cached = JSON.parse(localStorage.getItem(DAILY_KEY) || 'null');
      if (cached && cached.date === todayKey() && Array.isArray(cached.lights) && cached.lights.length) {
        return cached.lights;
      }
    } catch { /* ignore */ }
    return null;
  }

  function lightName(light) {
    if (!light) return '';
    return (isEn() ? light.nameEn : light.nameZh) || light.name || '';
  }

  function isRead() {
    return localStorage.getItem(READ_KEY) === todayKey();
  }

  function refreshText() {
    if (!letter) return;
    const now = new Date();
    const lights = todayLights();
    const count = lights ? lights.length : 3;
    const read = isRead();
    letter.classList.toggle('is-read', read);
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    set('homeLetterDay', String(now.getDate()));
    set('homeLetterMonth', now.toLocaleDateString('en-US', { month: 'short' }).toUpperCase());
    set('homeLetterKicker', tr('今日来信 · 世界之窗', "TODAY'S LETTER · WORLD WINDOW"));
    set('homeLetterLine', read
      ? tr('今天的信已读 · 明天还有新的', "Today's letters are read · more tomorrow")
      : tr(`今天，世界寄来了 ${count} 封信`, `The world sent you ${count} letters today`));
    const first = lights ? lightName(lights[0]) : '';
    set('homeLetterTeaser', first
      ? tr(`第一封来自「${first}」，还有 ${Math.max(0, count - 1)} 封在路上。它们都从你的某颗旧星出发，抵达你认知的边缘之外。`,
        `The first is from “${first}”, with ${Math.max(0, count - 1)} more on the way. Each one starts from a star of yours and lands just beyond the edge of what you know.`)
      : tr('它们都从你的某颗旧星出发，抵达你认知的边缘之外。推开窗，看看是谁寄来的。',
        'Each one starts from a star of yours and lands just beyond the edge of what you know. Open the window to see who wrote.'));
    set('homeLetterOpen', read ? tr('再推开一次窗 →', 'Open the window again →') : tr('推开窗 →', 'Open the window →'));
    letterBtn?.setAttribute('aria-label', tr('打开今日来信', "Open today's letter"));
  }

  /* ---------------- rendering ---------------- */
  function resize() {
    const rect = host.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }

  function isVisible() {
    return host.style.display !== 'none' && host.offsetParent !== null && !document.hidden;
  }

  function draw(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    glow = lerp(glow, glowTarget, 1 - Math.pow(0.004, dt));
    dim = lerp(dim, dimTarget, 1 - Math.pow(0.01, dt));
    const dive = diving ? clamp01((now - diveStart) / DIVE_MS) : 0;
    const d = easeInCubic(dive);
    const t = now / 1000;
    spin += dt * (0.018 + glow * 0.03 + d * 1.4);

    const base = frameOf();
    const f = { ...base, cy: lerp(base.cy, height * 0.5, easeInOut(clamp01(dive * 1.3))) };
    const zoom = 1 + d * 9;
    const tilt = lerp(base.tilt, 0.85, easeInOut(clamp01(dive * 1.2)));
    // "faintly visible": a quiet base level, a little brighter when the letter calls
    const presence = (0.55 + glow * 0.3) * (1 - dim * 0.4) + d * 0.6;
    const read = isRead();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';

    // field stars (streak outward during the dive)
    field.forEach(star => {
      const sx = star.x * width;
      const sy = star.y * height;
      if (diving) {
        const push = 1 + d * 3;
        const ex = width / 2 + (sx - width / 2) * push;
        const ey = height / 2 + (sy - height / 2) * push;
        ctx.strokeStyle = `rgba(238,233,223,${(star.alpha * (0.6 + dive)).toFixed(3)})`;
        ctx.lineWidth = star.size;
        ctx.beginPath();
        ctx.moveTo(lerp(sx, ex, 0.8), lerp(sy, ey, 0.8));
        ctx.lineTo(ex, ey);
        ctx.stroke();
        return;
      }
      const tw = 0.7 + Math.sin(t * 1.1 + star.twinkle) * 0.3;
      ctx.fillStyle = `rgba(238,233,223,${(star.alpha * tw * presence).toFixed(3)})`;
      ctx.fillRect(sx, sy, star.size, star.size);
    });

    // broad soft glow of the disc, drawn in a squashed frame so it has no edge
    const glowR = f.radius * zoom * 1.05;
    ctx.save();
    ctx.translate(f.cx, f.cy);
    ctx.rotate(f.roll);
    ctx.scale(1, Math.max(tilt * 1.4, 0.24));
    const disc = ctx.createRadialGradient(0, 0, 0, 0, 0, glowR);
    disc.addColorStop(0, `rgba(255,200,146,${(0.16 * presence).toFixed(3)})`);
    disc.addColorStop(0.18, `rgba(226,128,110,${(0.07 * presence).toFixed(3)})`);
    disc.addColorStop(0.5, `rgba(110,140,190,${(0.025 * presence).toFixed(3)})`);
    disc.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(0, 0, glowR, 0, TAU);
    ctx.fill();
    ctx.restore();

    // spiral particles
    particles.forEach(p => {
      const [x, y] = project(p.r, p.angle, p.lift, f, zoom, tilt);
      if (x < -30 || y < -30 || x > width + 30 || y > height + 30) return;
      const tw = 0.8 + Math.sin(t * 1.5 + p.twinkle) * 0.2;
      // fade the far outskirts so the band dissolves instead of being cropped
      const edgeFade = clamp01((1.08 - p.r) / 0.35);
      const alpha = Math.min(1, p.alpha * tw * presence * edgeFade);
      if (alpha < 0.01) return;
      const size = p.size * (1 + d * 2);
      ctx.fillStyle = `rgba(${p.color},${alpha.toFixed(3)})`;
      if (diving && dive > 0.25) {
        const dx = x - f.cx;
        const dy = y - f.cy;
        const len = Math.hypot(dx, dy) || 1;
        const streak = Math.min(54, d * 36);
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = size;
        ctx.beginPath();
        ctx.moveTo(x - (dx / len) * streak, y - (dy / len) * streak);
        ctx.lineTo(x, y);
        ctx.stroke();
      } else {
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
      }
    });

    // the sun at the centre
    const coreR = (30 + glow * 8) * (1 + d * 5);
    const core = ctx.createRadialGradient(f.cx, f.cy, 0, f.cx, f.cy, coreR);
    core.addColorStop(0, `rgba(255,250,240,${(0.85 * Math.min(1, presence + 0.15)).toFixed(3)})`);
    core.addColorStop(0.2, `rgba(255,222,176,${(0.55 * presence).toFixed(3)})`);
    core.addColorStop(0.55, `rgba(242,160,90,${(0.16 * presence).toFixed(3)})`);
    core.addColorStop(1, 'rgba(242,160,90,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(f.cx, f.cy, coreR, 0, TAU);
    ctx.fill();

    // today's lighthouses on the outer band
    lighthouses.forEach(light => {
      const [x, y] = project(light.r, light.angle, 0, f, zoom, tilt);
      const strength = (read ? 0.45 : 1) * presence;
      const haloR = 8 + glow * 4;
      const halo = ctx.createRadialGradient(x, y, 0, x, y, haloR);
      halo.addColorStop(0, `rgba(170,236,250,${(0.9 * strength).toFixed(3)})`);
      halo.addColorStop(0.35, `rgba(127,220,240,${(0.3 * strength).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(127,220,240,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(x, y, haloR, 0, TAU);
      ctx.fill();
      if (!read && !diving) {
        const pulse = (t * 0.35 + light.phase) % 1;
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = `rgba(127,220,240,${(0.45 * (1 - pulse) * presence).toFixed(3)})`;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.ellipse(x, y, 3 + pulse * 20, (3 + pulse * 20) * 0.45, 0, 0, TAU);
        ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
      }
    });

    // sparks: freshly saved ideas arcing down into the horizon
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      const k = clamp01((now - s.born) / s.duration);
      const e = easeInOut(k);
      const tx = f.cx + s.offset;
      const ty = f.cy - 6;
      const cx = (s.x + tx) / 2 + s.bend;
      const cy = Math.min(s.y, ty) - 60;
      const x = (1 - e) * (1 - e) * s.x + 2 * (1 - e) * e * cx + e * e * tx;
      const y = (1 - e) * (1 - e) * s.y + 2 * (1 - e) * e * cy + e * e * ty;
      s.trail.push([x, y]);
      if (s.trail.length > 16) s.trail.shift();
      s.trail.forEach(([px, py], index) => {
        const a = (index / s.trail.length) * 0.5 * (1 - k * 0.4);
        ctx.fillStyle = `rgba(255,200,130,${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, 1.4 * (index / s.trail.length) + 0.4, 0, TAU);
        ctx.fill();
      });
      const head = ctx.createRadialGradient(x, y, 0, x, y, 9);
      head.addColorStop(0, 'rgba(255,240,214,0.95)');
      head.addColorStop(0.4, 'rgba(242,169,59,0.45)');
      head.addColorStop(1, 'rgba(242,169,59,0)');
      ctx.fillStyle = head;
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, TAU);
      ctx.fill();
      if (k >= 1) {
        flashes.push({ x: tx, y: ty, born: now });
        sparks.splice(i, 1);
      }
    }
    for (let i = flashes.length - 1; i >= 0; i--) {
      const fl = flashes[i];
      const k = clamp01((now - fl.born) / 1200);
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = `rgba(255,214,168,${(0.5 * (1 - k)).toFixed(3)})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.ellipse(fl.x, fl.y, 4 + k * 70, (4 + k * 70) * 0.2, f.roll, 0, TAU);
      ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      if (k >= 1) flashes.splice(i, 1);
    }
    ctx.globalCompositeOperation = 'source-over';

    if (diving && dive >= 1) {
      finishDive();
      return;
    }
    const busy = diving || sparks.length || flashes.length;
    if (!reduceMotion || busy) rafId = requestAnimationFrame(draw);
    else rafId = null;
  }

  function start() {
    if (rafId || !isVisible()) return;
    resize();
    refreshText();
    lastTime = performance.now();
    rafId = requestAnimationFrame(draw);
  }

  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
  }

  function kick() {
    if (!rafId && isVisible()) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(draw);
    }
  }

  /* ---------------- interactions ---------------- */
  function spawnSpark() {
    const box = document.querySelector('#noSel .home-capture-box');
    const hostRect = host.getBoundingClientRect();
    const rect = box?.getBoundingClientRect();
    const x = rect ? rect.left - hostRect.left + 24 : width / 2;
    const y = rect ? rect.top - hostRect.top + rect.height / 2 : height / 2;
    sparks.push({
      x, y,
      born: performance.now(),
      duration: 1500,
      bend: (Math.random() - 0.5) * 160,
      offset: (Math.random() - 0.5) * width * 0.5,
      trail: []
    });
    root.DrawerSound?.play('spark');
    kick();
  }

  function setLetterOpen(open) {
    if (!letter) return;
    if (open && !letter.classList.contains('open')) root.DrawerSound?.play('letter');
    letter.classList.toggle('open', open);
    letterBtn?.setAttribute('aria-expanded', String(open));
    glowTarget = open ? 1 : 0;
    kick();
  }

  function enterWorld() {
    if (typeof root.showWorldWindowFromHome === 'function') root.showWorldWindowFromHome();
    else {
      root.showUniverse?.();
      root.DrawerAtlasView?.switchMode('world');
    }
    root.DrawerWorldGalaxy3D?.replayDive?.();
  }

  function finishDive() {
    stop();
    enterWorld();
    setTimeout(() => {
      veil?.classList.remove('on');
      host.classList.remove('is-diving');
      setLetterOpen(false);
      diving = false;
      glow = 0;
      refreshText();
    }, 280);
  }

  function dive() {
    if (diving) return;
    localStorage.setItem(READ_KEY, todayKey());
    root.DrawerSound?.play('dive');
    if (reduceMotion) {
      enterWorld();
      refreshText();
      return;
    }
    diving = true;
    diveStart = performance.now();
    host.classList.add('is-diving');
    setTimeout(() => veil?.classList.add('on'), DIVE_MS * 0.6);
    kick();
  }

  letterBtn?.addEventListener('click', event => {
    event.stopPropagation();
    setLetterOpen(!letter.classList.contains('open'));
  });
  letterBtn?.addEventListener('mouseenter', () => { if (!letter.classList.contains('open')) glowTarget = 0.6; kick(); });
  letterBtn?.addEventListener('mouseleave', () => { if (!letter.classList.contains('open')) glowTarget = 0; });
  openBtn?.addEventListener('click', event => {
    event.stopPropagation();
    dive();
  });
  document.addEventListener('click', event => {
    if (letter?.classList.contains('open') && !letter.contains(event.target)) setLetterOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && letter?.classList.contains('open')) setLetterOpen(false);
  });

  if (input) {
    input.addEventListener('focus', () => { dimTarget = 1; kick(); });
    input.addEventListener('blur', () => { dimTarget = 0; kick(); });
    // capture phase so we see the text before the app clears the field
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && input.value.trim()) spawnSpark();
    }, true);
  }

  window.addEventListener('resize', () => { if (isVisible()) resize(); });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  new MutationObserver(() => (isVisible() ? start() : stop()))
    .observe(host, { attributes: true, attributeFilter: ['style'] });
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (isVisible()) resize(); }).observe(host);
  }
  window.addEventListener('storage', event => { if (event.key === DAILY_KEY || event.key === READ_KEY) refreshText(); });

  refreshText();
  start();
  if (reduceMotion && !rafId) {
    resize();
    rafId = requestAnimationFrame(draw);
  }

  root.DrawerHomePortal = { dive, refreshText, start, stop, spawnSpark };
})(window);

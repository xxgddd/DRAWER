/* ==========================================================================
   Drawer Soundscape — airy, glassy, sparkling. Synthesised with Web Audio,
   no audio files. Deliberately sparse: only a few moments make a sound.

     ambient   quiet shimmering pad while inside the universe views
     enter     a soft rising shimmer when the universe opens
     dive      an airy swell + bloom when diving into the World Window
     spark     one glass chime when a new idea is saved
     sparkle   a tiny star-glint when hovering a star (throttled)
     letter    a two-note bell when the daily letter unfolds
   ========================================================================== */
(function createSoundscape(root) {
  const STORAGE_KEY = 'drawer_sound_v1';
  // C major pentatonic, high and bright
  const SCALE = [1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093, 2349.32, 2637.02];
  const MASTER_LEVEL = 0.55;

  let ctx = null;
  let master = null;
  let reverb = null;
  let dry = null;
  let enabled = localStorage.getItem(STORAGE_KEY) !== 'off';
  let ambient = null;
  let ambientWanted = false;
  let lastSparkle = 0;
  let lastNote = -1;
  let suppressEnterUntil = 0;

  /* ---------- setup ---------- */
  function buildImpulse(seconds = 4.2, decay = 3.2) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return impulse;
  }

  function ensureContext() {
    if (ctx) return ctx;
    const AudioCtx = root.AudioContext || root.webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = enabled ? MASTER_LEVEL : 0;
    master.connect(ctx.destination);

    // gentle high shelf so nothing gets harsh
    const tame = ctx.createBiquadFilter();
    tame.type = 'lowpass';
    tame.frequency.value = 9000;
    tame.connect(master);

    dry = ctx.createGain();
    dry.gain.value = 0.55;
    dry.connect(tame);

    reverb = ctx.createConvolver();
    reverb.buffer = buildImpulse();
    const wet = ctx.createGain();
    wet.gain.value = 0.85;
    reverb.connect(wet);
    wet.connect(tame);
    return ctx;
  }

  function unlock() {
    if (!ensureContext()) return;
    if (ctx.state === 'suspended') ctx.resume();
    if (ambientWanted) startAmbient();
  }
  ['pointerdown', 'keydown', 'touchstart'].forEach(type => {
    root.addEventListener(type, unlock, { passive: true });
  });

  function ready() {
    return enabled && ctx && ctx.state === 'running';
  }

  function send(node, wetAmount = 1) {
    node.connect(dry);
    if (wetAmount > 0) {
      const w = ctx.createGain();
      w.gain.value = wetAmount;
      node.connect(w);
      w.connect(reverb);
    }
  }

  /* ---------- voices ---------- */
  // glassy bell: fundamental + a couple of inharmonic partials
  function chime(freq, { at = 0, gain = 0.06, decay = 2.6, wet = 1, brightness = 1 } = {}) {
    const t0 = ctx.currentTime + at;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t0);
    out.gain.linearRampToValueAtTime(gain, t0 + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    send(out, wet);
    [[1, 1], [2.76, 0.22 * brightness], [5.4, 0.08 * brightness]].forEach(([ratio, level], index) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      osc.detune.value = (Math.random() - 0.5) * 6;
      const g = ctx.createGain();
      g.gain.value = level;
      // higher partials die faster, like real glass
      if (index > 0) {
        g.gain.setValueAtTime(level, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay * (index === 1 ? 0.45 : 0.22));
      }
      osc.connect(g);
      g.connect(out);
      osc.start(t0);
      osc.stop(t0 + decay + 0.1);
    });
  }

  function airSwell({ duration = 1.6, gain = 0.05, from = 400, to = 4200 } = {}) {
    const t0 = ctx.currentTime;
    const length = Math.floor(ctx.sampleRate * (duration + 0.4));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.4;
    band.frequency.setValueAtTime(from, t0);
    band.frequency.exponentialRampToValueAtTime(to, t0 + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + duration * 0.75);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration + 0.35);
    noise.connect(band);
    band.connect(g);
    send(g, 0.9);
    noise.start(t0);
    noise.stop(t0 + duration + 0.4);
  }

  function pickNote(range = [0, SCALE.length - 1]) {
    let index;
    do {
      index = range[0] + Math.floor(Math.random() * (range[1] - range[0] + 1));
    } while (index === lastNote && range[1] > range[0]);
    lastNote = index;
    return SCALE[index];
  }

  /* ---------- ambient pad ---------- */
  function startAmbient() {
    if (ambient || !ready()) return;
    const t0 = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, t0);
    bus.gain.exponentialRampToValueAtTime(0.028, t0 + 3.5);
    send(bus, 1.2);

    const voices = [523.25, 783.99, 1046.5, 1567.98].map((freq, index) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.detune.value = (index % 2 ? 1 : -1) * 4;
      const g = ctx.createGain();
      g.gain.value = [0.5, 0.35, 0.28, 0.12][index];
      // very slow breathing, each voice on its own cycle
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.05 + index * 0.027;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = g.gain.value * 0.6;
      lfo.connect(lfoGain);
      lfoGain.connect(g.gain);
      osc.connect(g);
      g.connect(bus);
      osc.start(t0);
      lfo.start(t0);
      return [osc, lfo];
    });

    // rare, faint twinkles drifting through the space
    let timer = null;
    const twinkle = () => {
      if (!ambient) return;
      if (ready()) chime(pickNote([3, 7]), { gain: 0.012 + Math.random() * 0.01, decay: 3.4, brightness: 0.6 });
      timer = setTimeout(twinkle, 5000 + Math.random() * 9000);
    };
    timer = setTimeout(twinkle, 2600);

    ambient = { bus, voices, stopTwinkle: () => clearTimeout(timer) };
  }

  function stopAmbient() {
    if (!ambient || !ctx) return;
    const { bus, voices, stopTwinkle } = ambient;
    ambient = null;
    stopTwinkle();
    const t0 = ctx.currentTime;
    bus.gain.cancelScheduledValues(t0);
    bus.gain.setValueAtTime(Math.max(bus.gain.value, 0.0001), t0);
    bus.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.8);
    voices.forEach(([osc, lfo]) => {
      osc.stop(t0 + 2);
      lfo.stop(t0 + 2);
    });
  }

  function setAmbient(on) {
    ambientWanted = on;
    if (on) startAmbient();
    else stopAmbient();
  }

  /* ---------- named moments ---------- */
  const moments = {
    enter() {
      [0, 2, 4].forEach((index, step) => chime(SCALE[index], { at: step * 0.13, gain: 0.032, decay: 3 }));
    },
    dive() {
      suppressEnterUntil = performance.now() + 5000;
      airSwell({ duration: 1.5, gain: 0.045 });
      // the sun blooming: an open fifth + octave sparkle
      [523.25, 783.99, 1046.5, 2093].forEach((freq, index) => {
        chime(freq, { at: 1.45 + index * 0.06, gain: index === 3 ? 0.02 : 0.04, decay: 4.2, brightness: 0.7 });
      });
    },
    spark() {
      chime(pickNote([2, 6]), { gain: 0.05, decay: 2.8 });
    },
    sparkle() {
      const now = performance.now();
      if (now - lastSparkle < 140) return;
      lastSparkle = now;
      chime(pickNote([4, 7]) * 1.5, { gain: 0.014, decay: 0.9, wet: 0.7, brightness: 0.5 });
    },
    letter() {
      chime(SCALE[4], { gain: 0.036, decay: 2.6 });
      chime(SCALE[6], { at: 0.16, gain: 0.03, decay: 3 });
    }
  };

  function play(name) {
    if (!ready() || !moments[name]) return;
    try { moments[name](); } catch { /* audio is decorative; never break the app */ }
  }

  /* ---------- toggle ---------- */
  function setEnabled(on) {
    enabled = Boolean(on);
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
    if (ctx) {
      const t0 = ctx.currentTime;
      master.gain.cancelScheduledValues(t0);
      master.gain.setValueAtTime(master.gain.value, t0);
      master.gain.linearRampToValueAtTime(enabled ? MASTER_LEVEL : 0, t0 + 0.4);
    }
    if (enabled) {
      unlock();
      if (ambientWanted) startAmbient();
      play('spark');
    } else {
      stopAmbient();
    }
    refreshToggle();
  }

  function refreshToggle() {
    const button = document.getElementById('soundToggle');
    if (!button) return;
    const label = (typeof root.t === 'function')
      ? root.t(enabled ? '声音：开' : '声音：关', enabled ? 'Sound: on' : 'Sound: off')
      : (enabled ? 'Sound: on' : 'Sound: off');
    button.classList.toggle('off', !enabled);
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
  }

  /* ---------- automatic hooks ---------- */
  function watchUniverse() {
    const view = document.getElementById('universeView');
    if (!view) return;
    let wasVisible = view.style.display !== 'none';
    const sync = () => {
      const visible = view.style.display !== 'none';
      if (visible && !wasVisible && performance.now() > suppressEnterUntil) play('enter');
      wasVisible = visible;
      setAmbient(visible);
    };
    new MutationObserver(sync).observe(view, { attributes: true, attributeFilter: ['style'] });
    sync();
  }

  // hovering stars in the Atlas
  document.addEventListener('mouseover', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('.atlas-star-hit')) {
      const from = event.relatedTarget;
      if (!(from instanceof Element) || from.closest('.atlas-star-hit') !== target.closest('.atlas-star-hit')) play('sparkle');
    }
  });

  document.getElementById('soundToggle')?.addEventListener('click', () => setEnabled(!enabled));
  watchUniverse();
  refreshToggle();

  root.DrawerSound = { play, setEnabled, isEnabled: () => enabled, refreshToggle };
})(window);

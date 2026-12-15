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
  let lastRipple = 0;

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

  function send(node, wetAmount = 1, dryAmount = 1) {
    if (dryAmount >= 1) node.connect(dry);
    else if (dryAmount > 0) {
      const d = ctx.createGain();
      d.gain.value = dryAmount;
      node.connect(d);
      d.connect(dry);
    }
    if (wetAmount > 0) {
      const w = ctx.createGain();
      w.gain.value = wetAmount;
      node.connect(w);
      w.connect(reverb);
    }
  }

  /* ---------- voices ---------- */
  // glassy bell: fundamental + a couple of inharmonic partials
  function chime(freq, { at = 0, gain = 0.06, decay = 2.6, wet = 1, dry: dryAmount = 1, brightness = 1 } = {}) {
    const t0 = ctx.currentTime + at;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t0);
    out.gain.linearRampToValueAtTime(gain, t0 + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
    send(out, wet, dryAmount);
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

  function airSwell({ duration = 1.6, gain = 0.05, from = 400, to = 4200, type = 'bandpass', dry: dryAmount = 1 } = {}) {
    const t0 = ctx.currentTime;
    const length = Math.floor(ctx.sampleRate * (duration + 0.4));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const band = ctx.createBiquadFilter();
    band.type = type;
    band.Q.value = type === 'bandpass' ? 1.4 : 0.5;
    band.frequency.setValueAtTime(from, t0);
    band.frequency.exponentialRampToValueAtTime(to, t0 + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + duration * 0.75);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration + 0.35);
    noise.connect(band);
    band.connect(g);
    send(g, 0.9, dryAmount);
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

  /* ---------- ambient pad ----------
     Far away and slowly drifting, like a planetarium sky: low-mid chord
     voices, soft triangle/sine blend, heavily filtered and mostly reverb.
     Chords crossfade every ~16s so no single tone ever sits still. */
  const CHORDS = [
    [130.81, 196.0, 293.66, 329.63],  // C  G  D  E   (Cadd9)
    [110.0, 164.81, 246.94, 261.63],  // A  E  B  C   (Am9)
    [87.31, 130.81, 220.0, 329.63],   // F  C  A  E   (Fmaj7)
    [98.0, 146.83, 246.94, 293.66]    // G  D  B  D   (G)
  ];

  function chordVoices(chord, bus, fadeIn) {
    const t0 = ctx.currentTime;
    const group = ctx.createGain();
    group.gain.setValueAtTime(0.0001, t0);
    group.gain.exponentialRampToValueAtTime(1, t0 + fadeIn);
    group.connect(bus);
    const nodes = [];
    chord.forEach((freq, index) => {
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (pan) pan.pan.value = (index % 2 ? 1 : -1) * (0.25 + Math.random() * 0.45);
      const voice = ctx.createGain();
      voice.gain.value = [0.42, 0.34, 0.24, 0.16][index];
      [['sine', -5], ['triangle', 6]].forEach(([type, cents], layer) => {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = freq;
        osc.detune.value = cents + (Math.random() - 0.5) * 4;
        const g = ctx.createGain();
        g.gain.value = layer ? 0.28 : 0.72;
        osc.connect(g);
        g.connect(voice);
        osc.start(t0);
        nodes.push(osc);
      });
      // each voice breathes on its own slow cycle
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.04 + Math.random() * 0.05;
      const depth = ctx.createGain();
      depth.gain.value = voice.gain.value * 0.45;
      lfo.connect(depth);
      depth.connect(voice.gain);
      lfo.start(t0);
      nodes.push(lfo);
      if (pan) { voice.connect(pan); pan.connect(group); } else voice.connect(group);
    });
    return { group, nodes };
  }

  function startAmbient() {
    if (ambient || !ready()) return;
    const t0 = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, t0);
    bus.gain.exponentialRampToValueAtTime(0.05, t0 + 5);
    // dark, moving filter keeps it soft and distant
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.4;
    const sweep = ctx.createOscillator();
    sweep.frequency.value = 0.025;
    const sweepDepth = ctx.createGain();
    sweepDepth.gain.value = 320;
    sweep.connect(sweepDepth);
    sweepDepth.connect(filter.frequency);
    sweep.start(t0);
    bus.connect(filter);
    send(filter, 1.5, 0.12);

    let chordIndex = Math.floor(Math.random() * CHORDS.length);
    let current = chordVoices(CHORDS[chordIndex], bus, 4);
    let chordTimer = null;
    const nextChord = () => {
      if (!ambient) return;
      const old = current;
      chordIndex = (chordIndex + 1) % CHORDS.length;
      current = chordVoices(CHORDS[chordIndex], bus, 7);
      const now = ctx.currentTime;
      old.group.gain.cancelScheduledValues(now);
      old.group.gain.setValueAtTime(Math.max(old.group.gain.value, 0.0001), now);
      old.group.gain.exponentialRampToValueAtTime(0.0001, now + 8);
      old.nodes.forEach(node => node.stop(now + 8.2));
      ambient.current = current;
      chordTimer = setTimeout(nextChord, 15000 + Math.random() * 5000);
    };
    chordTimer = setTimeout(nextChord, 15000 + Math.random() * 5000);

    // rare, faint, far-off glints
    let twinkleTimer = null;
    const twinkle = () => {
      if (!ambient) return;
      if (ready()) chime(pickNote([0, 5]), { gain: 0.006 + Math.random() * 0.006, decay: 4, brightness: 0.3, wet: 1.4, dry: 0.08 });
      twinkleTimer = setTimeout(twinkle, 9000 + Math.random() * 12000);
    };
    twinkleTimer = setTimeout(twinkle, 6000);

    ambient = {
      bus,
      current,
      extra: [sweep],
      stopTimers: () => { clearTimeout(chordTimer); clearTimeout(twinkleTimer); }
    };
  }

  function stopAmbient() {
    if (!ambient || !ctx) return;
    const { bus, current, extra, stopTimers } = ambient;
    ambient = null;
    stopTimers();
    const t0 = ctx.currentTime;
    bus.gain.cancelScheduledValues(t0);
    bus.gain.setValueAtTime(Math.max(bus.gain.value, 0.0001), t0);
    bus.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.4);
    current.nodes.forEach(node => node.stop(t0 + 2.6));
    extra.forEach(node => node.stop(t0 + 2.6));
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
      airSwell({ duration: 1.5, gain: 0.04, dry: 0.5 });
    },
    // the sun ignites and its ring of light spreads across the galaxy
    wave() {
      airSwell({ duration: 2.6, gain: 0.03, from: 180, to: 2400, type: 'lowpass', dry: 0.3 });
      [261.63, 392.0, 523.25, 783.99].forEach((freq, index) => {
        chime(freq, { at: 0.05 + index * 0.11, gain: 0.028 - index * 0.004, decay: 5.5, brightness: 0.35, wet: 1.3, dry: 0.4 });
      });
      chime(1567.98, { at: 0.55, gain: 0.01, decay: 4.5, brightness: 0.25, wet: 1.4, dry: 0.2 });
    },
    // a lighthouse arrives (or a light is saved): a small ripple
    lightArrive() {
      const now = performance.now();
      if (now - lastRipple < 280) return;
      lastRipple = now;
      chime(pickNote([3, 6]), { gain: 0.02, decay: 3.2, brightness: 0.4, wet: 1.2, dry: 0.45 });
    },
    // two ideas cross: two notes meet in one chord
    collide() {
      chime(659.25, { gain: 0.026, decay: 3.2, brightness: 0.4 });
      chime(987.77, { at: 0.12, gain: 0.022, decay: 3.4, brightness: 0.4 });
      chime(1318.51, { at: 0.28, gain: 0.016, decay: 4, brightness: 0.3, wet: 1.3, dry: 0.5 });
    },
    spark() {
      chime(pickNote([1, 5]), { gain: 0.04, decay: 3, brightness: 0.5, wet: 1.1, dry: 0.7 });
    },
    sparkle() {
      const now = performance.now();
      if (now - lastSparkle < 140) return;
      lastSparkle = now;
      chime(pickNote([3, 6]), { gain: 0.01, decay: 1.1, wet: 0.9, dry: 0.6, brightness: 0.3 });
    },
    letter() {
      chime(SCALE[4], { gain: 0.036, decay: 2.6 });
      chime(SCALE[6], { at: 0.16, gain: 0.03, decay: 3 });
    },
    // clicking a star or lighthouse in World Window: a clear, airy crystalline harmonic
    selectStar() {
      const root = pickNote([2, 5]);
      chime(root, { gain: 0.028, decay: 3.1, brightness: 0.45, wet: 1.25, dry: 0.45 });
      chime(root * 1.5, { at: 0.075, gain: 0.017, decay: 3.6, brightness: 0.35, wet: 1.4, dry: 0.3 });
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

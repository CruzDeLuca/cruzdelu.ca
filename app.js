/* ============================================================
   Cruz — Cozy Music-Reactive Portfolio Lounge
   Optimized 60/120fps engine:
   - Zero :root CSS var thrashing (direct transform/opacity writes)
   - Zero live CSS filter: blur or dynamic box/text-shadow repaints
   - Pre-baked offscreen glow sprites & static PNG film grain
   - Zero per-frame gradient or array allocations in the RAF loop
   - Throttled DOM text/ARIA updates + visibility pause
   ============================================================ */

(() => {
  const prefersReducedMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)'
  ).matches;
  const isTouchLike = window.matchMedia('(hover: none)').matches;

  const LOOP_AT_SEC = 41.8;

  // Splash lines cycled smoothly on an interval (add more [line1, line2] pairs anytime!)
  const SPLASH_LINES = [
    ['Brewing something new.', 'Pull up a chair, stay a while.'],
    ["You don't need an important story to tell.", 'Just being here is enough.'],
  ];
  const SPLASH_INTERVAL_MS = 7500;
  const SPLASH_EXIT_MS = 950;

  const MOODS = {
    amber: {
      a: [245, 176, 110],
      b: [226, 125, 135],
      c: [125, 85, 166],
      spark: [120, 198, 194],
      cream: [255, 244, 228],
    },
    lagoon: {
      a: [116, 212, 203],
      b: [110, 161, 230],
      c: [75, 85, 162],
      spark: [242, 207, 158],
      cream: [236, 248, 250],
    },
    lavender: {
      a: [228, 164, 198],
      b: [178, 135, 232],
      c: [245, 185, 144],
      spark: [138, 198, 209],
      cream: [248, 240, 250],
    },
  };

  // DOM references cached once
  const root = document.documentElement;
  const body = document.body;
  const audio = document.getElementById('bg-audio');
  const canvas = document.getElementById('aura-canvas');
  const ctx = canvas.getContext('2d', { alpha: true });

  const orb1 = document.getElementById('orb-1');
  const orb2 = document.getElementById('orb-2');
  const orb3 = document.getElementById('orb-3');
  const orb4 = document.getElementById('orb-4');
  const wallBounce = document.getElementById('wall-bounce');
  const cursorGlow = document.getElementById('cursor-glow');
  const filmGrain = document.getElementById('film-grain');

  const heroCard = document.getElementById('hero-card');
  const heroGlow = document.getElementById('hero-glow');
  const heroSheen = document.getElementById('hero-sheen');
  const statusDot = document.getElementById('status-dot');
  const nameGlow = document.getElementById('name-glow');
  const taglineText = document.getElementById('tagline-text');

  const enterOverlay = document.getElementById('enter-overlay');
  const enterBtn = document.getElementById('enter-btn');
  const enterSkip = document.getElementById('enter-skip');
  const whisper = document.getElementById('welcome-whisper');

  const playToggle = document.getElementById('play-toggle');
  const muteBtn = document.getElementById('mute-btn');
  const volumeSlider = document.getElementById('volume-slider');
  const progressWrap = document.getElementById('progress-wrap');
  const progressFill = document.getElementById('progress-fill');
  const progressThumb = document.getElementById('progress-thumb');
  const trackTime = document.getElementById('track-time');

  const revealNodes = Array.from(document.querySelectorAll('.reveal'));
  const moodButtons = Array.from(document.querySelectorAll('[data-mood-btn]'));

  // State
  let currentMood = 'amber';
  try {
    const saved = localStorage.getItem('cruz_mood');
    if (saved && MOODS[saved]) currentMood = saved;
  } catch (_) {}

  let palette = clonePalette(MOODS[currentMood]);
  let strokeA = '';
  let strokeB = '';
  let strokeC = '';
  let strokeCream = '';
  const waveGrads = [null, null, null];

  // Pre-baked offscreen glow sprites (rebuilt ONLY on mood switch — zero per-frame gradients!)
  const sprites = {
    a: null,
    b: null,
    spark: null,
    cream: null,
    halo: null,
  };

  let audioCtx = null;
  let analyser = null;
  let sourceNode = null;
  let gainNode = null;
  let freqData = null;
  let audioGraphReady = false;
  let audioGraphFailed = false;

  let entered = false;
  let isPlaying = false;
  let isMuted = false;
  let isSeeking = false;
  let userVolume = parseFloat(volumeSlider.value) || 0.72;
  let isFadingLoop = false;
  let pauseTimeout = null;
  let loopTimeout = null;
  let revealTimers = [];
  let splashIdx = 0;
  let splashCycleTimer = null;
  let splashSwapTimer = null;

  // Throttled UI caches
  let lastDisplayedSec = -1;
  let lastAriaProgress = -1;
  let progressTrackWidth = 180;
  let lastFrameMs = 0;
  let rafId = 0;
  let isPageHidden = document.hidden;

  // Smooth audio energy bands (0..1)
  const bands = { sub: 0, bass: 0, mid: 0, high: 0, energy: 0, beat: 0 };
  let prevBass = 0;
  let lastBeatTime = 0;
  let vinylAngle = 0;

  // Pointer parallax state
  const pointer = {
    x: window.innerWidth * 0.5,
    y: window.innerHeight * 0.5,
    tx: window.innerWidth * 0.5,
    ty: window.innerHeight * 0.5,
    active: 0,
    targetActive: 0,
  };

  let width = 0;
  let height = 0;
  let dpr = 1;

  // Pre-allocated particles, ripples & wave buffers (zero per-frame GC)
  const MOTE_COUNT = prefersReducedMotion ? 22 : 48;
  const motes = [];
  const ripples = [];
  const WAVE_POINTS = 40;
  const waveSmoothed = new Float32Array(WAVE_POINTS);
  const waveX = new Float32Array(WAVE_POINTS);
  const waveY = new Float32Array(WAVE_POINTS);

  // ============================================================
  // Helpers & Pre-Baked Assets
  // ============================================================

  function clonePalette(p) {
    return {
      a: [...p.a],
      b: [...p.b],
      c: [...p.c],
      spark: [...p.spark],
      cream: [...p.cream],
    };
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function rgba(c, alpha) {
    return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`;
  }

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = (sec / 60) | 0;
    const s = (sec % 60) | 0;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function bakeNoiseTile() {
    const size = 160;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const img = g.createImageData(size, size);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const v = (Math.random() * 255) | 0;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    filmGrain.style.backgroundImage = `url(${c.toDataURL('image/png')})`;
  }

  function makeGlowSprite(rgb, size = 64, softTail = 1) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const half = size * 0.5;
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, rgba(rgb, 0.95));
    grad.addColorStop(0.22, rgba(rgb, 0.52 * softTail));
    grad.addColorStop(0.55, rgba(rgb, 0.14 * softTail));
    grad.addColorStop(1, rgba(rgb, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function makeHaloSprite(p) {
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const half = size * 0.5;
    const grad = g.createRadialGradient(half, half, size * 0.04, half, half, half);
    grad.addColorStop(0, rgba(p.a, 0.5));
    grad.addColorStop(0.42, rgba(p.b, 0.22));
    grad.addColorStop(0.75, rgba(p.c, 0.05));
    grad.addColorStop(1, rgba(p.c, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function rebuildSprites() {
    sprites.a = makeGlowSprite(palette.a, 64, 1);
    sprites.b = makeGlowSprite(palette.b, 64, 1);
    sprites.spark = makeGlowSprite(palette.spark, 64, 1);
    sprites.cream = makeGlowSprite(palette.cream, 32, 0.7);
    sprites.halo = makeHaloSprite(palette);

    // Pre-computed stroke/fill color strings (reused every frame)
    strokeA = rgba(palette.a, 1);
    strokeB = rgba(palette.b, 1);
    strokeC = rgba(palette.c, 1);
    strokeCream = rgba(palette.cream, 1);
    rebuildWaveGradients();
  }

  function rebuildWaveGradients() {
    if (!height) return;
    const baseY = height * 0.995;
    const colors = [palette.c, palette.b, palette.a];
    for (let li = 0; li < 3; li++) {
      const grad = ctx.createLinearGradient(0, baseY - 190, 0, baseY);
      grad.addColorStop(0, rgba(colors[li], 0.34));
      grad.addColorStop(1, rgba(colors[li], 0));
      waveGrads[li] = grad;
    }
  }

  function setMood(name) {
    if (!MOODS[name]) return;
    currentMood = name;
    palette = clonePalette(MOODS[name]);
    root.setAttribute('data-mood', name);
    moodButtons.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.moodBtn === name);
    });
    rebuildSprites();
    try {
      localStorage.setItem('cruz_mood', name);
    } catch (_) {}
  }

  function renderSplashLine(idx) {
    if (!taglineText || !SPLASH_LINES.length) return;
    const lines = SPLASH_LINES[idx];
    taglineText.textContent = '';
    lines.forEach((line, i) => {
      if (i > 0) taglineText.appendChild(document.createElement('br'));
      taglineText.appendChild(document.createTextNode(line));
    });
  }

  function pickInitialSplashLine() {
    if (!taglineText || !SPLASH_LINES.length) return;
    let lastIdx = -1;
    try {
      const saved = parseInt(localStorage.getItem('cruz_splash_idx'), 10);
      if (Number.isInteger(saved)) lastIdx = saved;
    } catch (_) {}

    let idx = Math.floor(Math.random() * SPLASH_LINES.length);
    if (SPLASH_LINES.length > 1 && idx === lastIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (SPLASH_LINES.length - 1))) % SPLASH_LINES.length;
    }

    splashIdx = idx;
    try {
      localStorage.setItem('cruz_splash_idx', String(idx));
    } catch (_) {}

    renderSplashLine(splashIdx);
  }

  function advanceSplashLine() {
    if (!taglineText || SPLASH_LINES.length < 2 || isPageHidden) return;
    taglineText.classList.remove('is-entering');
    taglineText.classList.add('is-exiting');

    if (splashSwapTimer) clearTimeout(splashSwapTimer);
    splashSwapTimer = setTimeout(() => {
      splashSwapTimer = null;
      splashIdx = (splashIdx + 1) % SPLASH_LINES.length;
      renderSplashLine(splashIdx);

      // Snap to entering offset without transition, then glide into place
      taglineText.classList.remove('is-exiting');
      taglineText.classList.add('is-entering');
      void taglineText.offsetWidth;
      taglineText.classList.remove('is-entering');
    }, SPLASH_EXIT_MS);
  }

  function startSplashCycle() {
    stopSplashCycle();
    if (SPLASH_LINES.length < 2 || !entered || isPageHidden) return;
    splashCycleTimer = setInterval(advanceSplashLine, SPLASH_INTERVAL_MS);
  }

  function stopSplashCycle() {
    if (splashCycleTimer) {
      clearInterval(splashCycleTimer);
      splashCycleTimer = null;
    }
    if (splashSwapTimer) {
      clearTimeout(splashSwapTimer);
      splashSwapTimer = null;
      if (taglineText) {
        taglineText.classList.remove('is-exiting', 'is-entering');
      }
    }
  }

  bakeNoiseTile();
  pickInitialSplashLine();
  setMood(currentMood);

  // ============================================================
  // Canvas Sizing & Particles
  // ============================================================

  function measureProgressTrack() {
    const rect = progressWrap.getBoundingClientRect();
    if (rect.width > 0) progressTrackWidth = rect.width;
  }

  function resizeCanvas() {
    // Cap DPR at 1.25 for crisp vectors with drastically reduced GPU fill rate
    dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    for (let i = 0; i < WAVE_POINTS; i++) {
      waveX[i] = (i / (WAVE_POINTS - 1)) * width;
    }

    rebuildWaveGradients();
    measureProgressTrack();

    if (width <= 580 || isTouchLike) {
      pointer.targetActive = 0;
      pointer.active = 0;
      cursorGlow.style.opacity = '0';
      heroCard.style.transform = 'translate3d(0,0,0)';
    }
  }

  function resetMote(m, scatter) {
    const r = Math.random();
    m.x = Math.random() * width;
    m.y = scatter ? Math.random() * height : height + 20 + Math.random() * 50;
    m.vx = (Math.random() - 0.5) * 0.22;
    m.vy = -(0.16 + Math.random() * 0.34);
    m.size = 1.2 + Math.random() * 3.2;
    m.baseAlpha = 0.16 + Math.random() * 0.4;
    m.phase = Math.random() * Math.PI * 2;
    m.swayAmp = 0.18 + Math.random() * 0.45;
    m.swaySpeed = 0.35 + Math.random() * 0.6;
    m.tone = r < 0.55 ? 'a' : r < 0.84 ? 'b' : 'spark';
    m.depth = 0.45 + Math.random() * 0.85;
  }

  function initMotes() {
    motes.length = 0;
    for (let i = 0; i < MOTE_COUNT; i++) {
      const m = {};
      resetMote(m, true);
      motes.push(m);
    }
  }

  function spawnRipple(strength = 1) {
    if (prefersReducedMotion) return;
    if (ripples.length >= 4) ripples.shift();
    ripples.push({
      radius: Math.min(width, height) * 0.16,
      speed: 1.4 + strength * 1.6,
      alpha: 0.18 + strength * 0.18,
      lineWidth: 1.1 + strength * 1.3,
      isB: Math.random() >= 0.65,
    });
  }

  resizeCanvas();
  initMotes();
  window.addEventListener('resize', resizeCanvas, { passive: true });

  // ============================================================
  // Web Audio Engine
  // ============================================================

  function initAudioGraph() {
    if (audioGraphReady || audioGraphFailed) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      audioGraphFailed = true;
      return;
    }

    try {
      audioCtx = new AudioCtx();
      analyser = audioCtx.createAnalyser();
      // 512 FFT gives ultra-fast reads with plenty of bass/mid/high separation
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.78;
      analyser.minDecibels = -92;
      analyser.maxDecibels = -18;

      gainNode = audioCtx.createGain();
      gainNode.gain.value = isMuted ? 0 : userVolume;

      sourceNode = audioCtx.createMediaElementSource(audio);
      sourceNode.connect(analyser);
      analyser.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      freqData = new Uint8Array(analyser.frequencyBinCount);
      audioGraphReady = true;
      audio.volume = 1;
    } catch (_) {
      audioGraphFailed = true;
      audio.volume = isMuted ? 0 : userVolume;
    }
  }

  function setTargetGain(value, durationSec = 0.08) {
    const clamped = clamp01(value);
    if (audioGraphReady && gainNode && audioCtx) {
      const now = audioCtx.currentTime;
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(gainNode.gain.value, now);
      gainNode.gain.linearRampToValueAtTime(clamped, now + durationSec);
    } else {
      audio.volume = clamped;
    }
  }

  function clearAudioTimers() {
    if (pauseTimeout) {
      clearTimeout(pauseTimeout);
      pauseTimeout = null;
    }
    if (loopTimeout) {
      clearTimeout(loopTimeout);
      loopTimeout = null;
    }
    isFadingLoop = false;
  }

  async function startPlayback(restart = false) {
    clearAudioTimers();
    initAudioGraph();
    if (audioCtx && audioCtx.state === 'suspended') {
      try {
        await audioCtx.resume();
      } catch (_) {}
    }

    if (restart) audio.currentTime = 0;
    setTargetGain(isMuted ? 0 : userVolume, restart ? 0.35 : 0.14);

    try {
      await audio.play();
      isPlaying = true;
      body.classList.add('is-playing');
      updatePlayAria();
    } catch (_) {
      isPlaying = false;
      body.classList.remove('is-playing');
      updatePlayAria();
    }
  }

  function pausePlayback() {
    clearAudioTimers();
    if (audioGraphReady && gainNode && audioCtx) {
      setTargetGain(0, 0.12);
      pauseTimeout = setTimeout(() => {
        pauseTimeout = null;
        audio.pause();
        isPlaying = false;
        body.classList.remove('is-playing');
        updatePlayAria();
      }, 115);
    } else {
      audio.pause();
      isPlaying = false;
      body.classList.remove('is-playing');
      updatePlayAria();
    }
  }

  function togglePlayback() {
    if (audio.paused) startPlayback(false);
    else pausePlayback();
  }

  function updatePlayAria() {
    playToggle.setAttribute('aria-label', isPlaying ? 'Pause music' : 'Play music');
  }

  function setMuted(muted) {
    isMuted = muted;
    body.classList.toggle('is-muted', isMuted);
    setTargetGain(isMuted ? 0 : userVolume, 0.09);
  }

  audio.addEventListener('play', () => {
    isPlaying = true;
    body.classList.add('is-playing');
    updatePlayAria();
  });

  audio.addEventListener('pause', () => {
    if (audio.paused && !isFadingLoop) {
      isPlaying = false;
      body.classList.remove('is-playing');
      updatePlayAria();
    }
  });

  audio.addEventListener('ended', () => {
    if (isPlaying) startPlayback(true);
  });

  function checkSeamlessLoop() {
    if (!isPlaying || isSeeking || isFadingLoop) return;
    if (audio.currentTime >= LOOP_AT_SEC) {
      isFadingLoop = true;
      setTargetGain(0, 0.9);
      loopTimeout = setTimeout(() => {
        loopTimeout = null;
        if (!audio.paused) {
          audio.currentTime = 0;
          setTargetGain(isMuted ? 0 : userVolume, 0.45);
        }
        isFadingLoop = false;
      }, 920);
    }
  }

  // ============================================================
  // Choreographed Welcome Entry
  // ============================================================

  function clearRevealTimers() {
    revealTimers.forEach((id) => clearTimeout(id));
    revealTimers = [];
  }

  function enterExperience(withSound = true) {
    if (entered) return;
    entered = true;
    clearRevealTimers();

    body.classList.add('state-entered');
    body.classList.remove('state-locked');
    enterOverlay.setAttribute('aria-hidden', 'true');

    if (withSound) {
      startPlayback(true);
      revealTimers.push(setTimeout(() => whisper.classList.add('is-visible'), 220));
      revealTimers.push(
        setTimeout(() => {
          whisper.classList.remove('is-visible');
          whisper.classList.add('is-leaving');
          spawnRipple(1.0);
        }, 1820)
      );
      revealTimers.push(
        setTimeout(() => {
          revealNodes[0]?.classList.add('is-revealed');
          revealNodes[1]?.classList.add('is-revealed');
        }, 1980)
      );
      revealTimers.push(
        setTimeout(() => {
          revealNodes[2]?.classList.add('is-revealed');
          startSplashCycle();
        }, 2550)
      );
      revealTimers.push(
        setTimeout(() => {
          revealNodes[3]?.classList.add('is-revealed');
          revealNodes[4]?.classList.add('is-revealed');
          measureProgressTrack();
          spawnRipple(0.85);
        }, 3250)
      );
    } else {
      whisper.classList.add('is-leaving');
      revealTimers.push(
        setTimeout(() => {
          revealNodes.forEach((el) => el.classList.add('is-revealed'));
          measureProgressTrack();
          startSplashCycle();
        }, 160)
      );
    }
  }

  enterBtn.addEventListener('click', () => enterExperience(true));
  enterSkip.addEventListener('click', () => enterExperience(false));
  playToggle.addEventListener('click', togglePlayback);
  muteBtn.addEventListener('click', () => setMuted(!isMuted));

  volumeSlider.addEventListener('input', (e) => {
    userVolume = clamp01(parseFloat(e.target.value));
    if (userVolume > 0 && isMuted) {
      isMuted = false;
      body.classList.remove('is-muted');
    } else if (userVolume === 0 && !isMuted) {
      isMuted = true;
      body.classList.add('is-muted');
    }
    setTargetGain(isMuted ? 0 : userVolume, 0.05);
  });

  moodButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      setMood(btn.dataset.moodBtn);
      spawnRipple(0.75);
    });
  });

  // Progress bar scrub
  function seekFromPointer(clientX) {
    if (isFadingLoop) {
      clearAudioTimers();
      setTargetGain(isMuted ? 0 : userVolume, 0.08);
    }
    const rect = progressWrap.getBoundingClientRect();
    progressTrackWidth = rect.width || progressTrackWidth;
    const ratio = clamp01((clientX - rect.left) / rect.width);
    const dur = audio.duration || 46;
    audio.currentTime = ratio * dur;
    syncProgressUI(ratio, audio.currentTime, true);
  }

  progressWrap.addEventListener('pointerdown', (e) => {
    isSeeking = true;
    progressWrap.classList.add('is-dragging');
    progressWrap.setPointerCapture(e.pointerId);
    seekFromPointer(e.clientX);
  });

  progressWrap.addEventListener('pointermove', (e) => {
    if (isSeeking) seekFromPointer(e.clientX);
  });

  function endSeek() {
    if (!isSeeking) return;
    isSeeking = false;
    progressWrap.classList.remove('is-dragging');
  }

  progressWrap.addEventListener('pointerup', endSeek);
  progressWrap.addEventListener('pointercancel', endSeek);

  progressWrap.addEventListener('keydown', (e) => {
    const dur = audio.duration || 46;
    if (e.key === 'ArrowRight') {
      audio.currentTime = Math.min(dur, audio.currentTime + 3);
    } else if (e.key === 'ArrowLeft') {
      audio.currentTime = Math.max(0, audio.currentTime - 3);
    }
  });

  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (!entered && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      enterExperience(true);
      return;
    }

    if (e.key === ' ') {
      e.preventDefault();
      togglePlayback();
    } else if (e.key === 'm' || e.key === 'M') {
      setMuted(!isMuted);
    } else if (e.key === '1') {
      setMood('amber');
      spawnRipple(0.65);
    } else if (e.key === '2') {
      setMood('lagoon');
      spawnRipple(0.65);
    } else if (e.key === '3') {
      setMood('lavender');
      spawnRipple(0.65);
    } else if ((e.key === 'r' || e.key === 'R') && entered) {
      startPlayback(true);
      spawnRipple(0.95);
    }
  });

  if (!isTouchLike) {
    window.addEventListener(
      'pointermove',
      (e) => {
        pointer.tx = e.clientX;
        pointer.ty = e.clientY;
        pointer.targetActive = width > 580 ? 1 : 0;
      },
      { passive: true }
    );
    window.addEventListener(
      'pointerleave',
      () => {
        pointer.targetActive = 0;
      },
      { passive: true }
    );
  }

  // Pause RAF & splash cycling cleanly when tab is hidden
  document.addEventListener('visibilitychange', () => {
    isPageHidden = document.hidden;
    if (isPageHidden) {
      stopSplashCycle();
    } else {
      startSplashCycle();
      if (!rafId) {
        lastFrameMs = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    }
  });

  // ============================================================
  // Audio Frequency Analysis (fftSize: 512 -> ~93.75 Hz/bin @ 48kHz)
  // ============================================================

  function sampleAudioBands(nowMs, dtFactor) {
    let rawSub = 0;
    let rawBass = 0;
    let rawMid = 0;
    let rawHigh = 0;
    let hasLiveSignal = false;

    if (audioGraphReady && analyser && freqData && isPlaying) {
      analyser.getByteFrequencyData(freqData);
      rawSub = (freqData[0] + freqData[1]) / (2 * 255);
      rawBass = (freqData[1] + freqData[2] + freqData[3]) / (3 * 255);

      let midSum = 0;
      for (let i = 4; i <= 18; i++) midSum += freqData[i];
      rawMid = midSum / (15 * 255);

      let highSum = 0;
      for (let i = 19; i <= 76; i++) highSum += freqData[i];
      rawHigh = highSum / (58 * 255);

      hasLiveSignal = rawSub + rawBass + rawMid + rawHigh > 0.015;
    }

    const t = nowMs * 0.001;
    if (!hasLiveSignal) {
      const playingFallback = isPlaying && audioGraphFailed;
      const amp = playingFallback ? 0.52 : 0.14;
      const spd = playingFallback ? 3.2 : 0.72;
      rawSub = amp * (0.45 + 0.45 * Math.sin(t * spd));
      rawBass = amp * (0.4 + 0.45 * Math.sin(t * spd + 0.4));
      rawMid = amp * (0.35 + 0.35 * Math.sin(t * 0.55 + 1.2));
      rawHigh = amp * (0.25 + 0.3 * Math.sin(t * 0.9 + 2.4));
    }

    const tSub = Math.pow(clamp01(rawSub * 1.15), 1.32);
    const tBass = Math.pow(clamp01(rawBass * 1.2), 1.25);
    const tMid = Math.pow(clamp01(rawMid * 1.45), 1.18);
    const tHigh = Math.pow(clamp01(rawHigh * 2.1), 1.05);

    // Frame-rate-independent smoothing (feels identical on 60Hz, 120Hz, 144Hz!)
    const attSub = 1 - Math.pow(1 - 0.28, dtFactor);
    const relSub = 1 - Math.pow(1 - 0.075, dtFactor);
    bands.sub = lerp(bands.sub, tSub, tSub > bands.sub ? attSub : relSub);

    const attBass = 1 - Math.pow(1 - 0.26, dtFactor);
    const relBass = 1 - Math.pow(1 - 0.07, dtFactor);
    bands.bass = lerp(bands.bass, tBass, tBass > bands.bass ? attBass : relBass);

    const attMid = 1 - Math.pow(1 - 0.2, dtFactor);
    const relMid = 1 - Math.pow(1 - 0.065, dtFactor);
    bands.mid = lerp(bands.mid, tMid, tMid > bands.mid ? attMid : relMid);

    const attHigh = 1 - Math.pow(1 - 0.22, dtFactor);
    const relHigh = 1 - Math.pow(1 - 0.075, dtFactor);
    bands.high = lerp(bands.high, tHigh, tHigh > bands.high ? attHigh : relHigh);

    bands.energy = clamp01(
      bands.sub * 0.35 + bands.bass * 0.3 + bands.mid * 0.22 + bands.high * 0.13
    );

    const bassJump = bands.bass - prevBass;
    if (isPlaying && bassJump > 0.052 && bands.bass > 0.28 && nowMs - lastBeatTime > 260) {
      bands.beat = Math.min(1, 0.55 + bassJump * 4.5);
      lastBeatTime = nowMs;
      spawnRipple(clamp01(bands.bass * 1.1));
    } else {
      bands.beat *= Math.pow(0.89, dtFactor);
      if (bands.beat < 0.002) bands.beat = 0;
    }
    prevBass = lerp(prevBass, bands.bass, 1 - Math.pow(1 - 0.42, dtFactor));
  }

  // ============================================================
  // Direct GPU Compositor Layer Updates (transform & opacity ONLY)
  // ============================================================

  function updateRoomLights(t) {
    const { sub, bass, mid, high, energy, beat } = bands;

    // Gentle sinusoidal drift via GPU translate3d (replaces margin-* animations!)
    const d1x = Math.sin(t * 0.16) * 58 + sub * 24;
    const d1y = Math.cos(t * 0.13) * 42 + mid * 18;
    const d1s = 0.92 + bass * 0.32 + beat * 0.08;
    orb1.style.transform = `translate3d(${d1x.toFixed(1)}px,${d1y.toFixed(1)}px,0) scale(${d1s.toFixed(3)})`;
    orb1.style.opacity = (0.28 + bass * 0.48 + beat * 0.14).toFixed(3);

    const d2x = Math.cos(t * 0.12) * -62 - mid * 22;
    const d2y = Math.sin(t * 0.15) * -48 - bass * 20;
    const d2s = 0.9 + mid * 0.3 + beat * 0.06;
    orb2.style.transform = `translate3d(${d2x.toFixed(1)}px,${d2y.toFixed(1)}px,0) scale(${d2s.toFixed(3)})`;
    orb2.style.opacity = (0.26 + mid * 0.46 + beat * 0.12).toFixed(3);

    const d3x = Math.sin(t * 0.19 + 1.2) * -50;
    const d3y = Math.cos(t * 0.14 + 0.6) * 44;
    const d3s = 0.94 + sub * 0.28;
    orb3.style.transform = `translate3d(${d3x.toFixed(1)}px,${d3y.toFixed(1)}px,0) scale(${d3s.toFixed(3)})`;
    orb3.style.opacity = (0.2 + energy * 0.34).toFixed(3);

    const d4x = Math.cos(t * 0.17 + 2.1) * 56;
    const d4y = Math.sin(t * 0.11 + 1.7) * -46;
    const d4s = 0.9 + high * 0.3;
    orb4.style.transform = `translate3d(${d4x.toFixed(1)}px,${d4y.toFixed(1)}px,0) scale(${d4s.toFixed(3)})`;
    orb4.style.opacity = (0.12 + high * 0.38).toFixed(3);

    wallBounce.style.opacity = (0.12 + bass * 0.56 + beat * 0.28).toFixed(3);

    // Cursor spotlight (skipped entirely on touch/mobile)
    if (!isTouchLike && width > 580) {
      cursorGlow.style.transform = `translate3d(${pointer.x.toFixed(1)}px,${pointer.y.toFixed(1)}px,0)`;
      cursorGlow.style.opacity = (pointer.active * (0.55 + energy * 0.45)).toFixed(3);
    }

    // Centerpiece breathing + opacity-only glow layers
    if (entered) {
      const cardScale = 1 + sub * 0.017 + beat * 0.009;
      if (!prefersReducedMotion && !isTouchLike && width > 580) {
        const nx = (pointer.x / Math.max(width, 1) - 0.5) * 2;
        const ny = (pointer.y / Math.max(height, 1) - 0.5) * 2;
        const tiltStr = 2.8 * pointer.active;
        const ty = nx * tiltStr;
        const tx = -ny * tiltStr;
        heroCard.style.transform = `rotateX(${tx.toFixed(2)}deg) rotateY(${ty.toFixed(2)}deg) scale(${cardScale.toFixed(4)})`;
      } else {
        heroCard.style.transform = `scale(${cardScale.toFixed(4)})`;
      }

      heroGlow.style.opacity = clamp01(0.14 + bass * 0.58 + beat * 0.28).toFixed(3);
      heroSheen.style.opacity = clamp01(0.32 + mid * 0.46 + beat * 0.22).toFixed(3);
      nameGlow.style.opacity = clamp01(0.35 + mid * 0.48 + beat * 0.18).toFixed(3);
      nameGlow.style.transform = `scale(${(0.96 + bass * 0.14).toFixed(3)})`;
      statusDot.style.transform = `scale(${(0.88 + bass * 0.42 + beat * 0.2).toFixed(3)})`;
      statusDot.style.opacity = clamp01(0.75 + bass * 0.25).toFixed(3);
    }
  }

  // ============================================================
  // Ultra-Fast Canvas Rendering (zero per-frame gradient allocs!)
  // ============================================================

  function drawCenterHalo(t, dtFactor) {
    const cx = width * 0.5;
    const cy = height * 0.45;
    const baseR = Math.min(width, height) * (width <= 580 ? 0.3 : 0.27);

    // Pre-baked radial halo bloom drawn with a single drawImage call
    const haloSize = baseR * (3.5 + bands.bass * 1.15 + bands.beat * 0.55);
    ctx.globalAlpha = clamp01(0.34 + bands.bass * 0.42 + bands.beat * 0.22);
    ctx.drawImage(sprites.halo, cx - haloSize * 0.5, cy - haloSize * 0.5, haloSize, haloSize);

    // Concentric spinning vinyl-sheen arcs
    vinylAngle += ((isPlaying ? 0.0028 : 0.0005) + bands.energy * 0.0022) * dtFactor;
    for (let i = 0; i < 3; i++) {
      const r =
        baseR * (1.06 + i * 0.24 + bands.sub * (0.08 + i * 0.05) + bands.beat * 0.045);
      const start = vinylAngle * (i === 1 ? -0.7 : 1) + i * 2.1;
      const span = Math.PI * (0.58 + bands.mid * 0.45);
      ctx.globalAlpha = clamp01(0.11 - i * 0.02 + bands.energy * 0.11 + bands.beat * 0.07);
      ctx.strokeStyle = i === 1 ? strokeB : strokeA;
      ctx.lineWidth = i === 0 ? 1.4 : 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, start + span);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r, start + Math.PI, start + Math.PI + span * 0.72);
      ctx.stroke();
    }

    // Soft radial breathing harmonic ring
    if (entered) {
      const ringR = baseR * (1.28 + bands.bass * 0.18 + Math.sin(t * 0.9) * 0.02);
      const segs = 64;
      const hasLive = freqData && isPlaying && audioGraphReady;
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const angle = (i / segs) * Math.PI * 2;
        let fVal;
        if (hasLive) {
          const binIdx = 1 + ((Math.abs(Math.sin(angle * 2)) * 24) | 0);
          fVal = freqData[binIdx] / 255;
        } else {
          fVal = 0.08 + 0.06 * Math.sin(angle * 5 + t * 1.4);
        }
        const wobble = fVal * (14 + bands.bass * 22) + Math.sin(angle * 3 - t * 0.8) * 3;
        const px = cx + Math.cos(angle) * (ringR + wobble);
        const py = cy + Math.sin(angle) * (ringR + wobble);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.globalAlpha = clamp01(0.06 + bands.mid * 0.13 + bands.beat * 0.09);
      ctx.strokeStyle = strokeCream;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function drawRipples(dtFactor) {
    if (!ripples.length) return;
    const cx = width * 0.5;
    const cy = height * 0.45;
    const maxR = Math.hypot(width, height) * 0.56;
    const decay = Math.pow(0.972, dtFactor);

    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.radius += (rp.speed + bands.bass * 1.4) * dtFactor;
      rp.alpha *= decay;

      if (rp.alpha < 0.008 || rp.radius > maxR) {
        ripples.splice(i, 1);
        continue;
      }

      ctx.globalAlpha = rp.alpha;
      ctx.strokeStyle = rp.isB ? strokeB : strokeA;
      ctx.lineWidth = rp.lineWidth;
      ctx.beginPath();
      ctx.arc(cx, cy, rp.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawSilkWaves(t, dtFactor) {
    const smooth = 1 - Math.pow(1 - 0.13, dtFactor);
    const hasLive = freqData && isPlaying && audioGraphReady;
    const isNarrow = width <= 580;
    const envExp = isNarrow ? 1.0 : 1.25;

    for (let i = 0; i < WAVE_POINTS; i++) {
      const norm = i / (WAVE_POINTS - 1);
      const centerDist = Math.abs(norm - 0.5) * 2;
      let target;
      if (hasLive) {
        const bin = 1 + ((centerDist * 32) | 0);
        target = (freqData[bin] || 0) / 255;
      } else {
        target =
          (isPlaying ? 0.24 : 0.1) *
          (0.5 + 0.5 * Math.sin(norm * Math.PI * 4 + t * 1.1));
      }
      const env = Math.pow(Math.cos(centerDist * Math.PI * 0.47), envExp);
      waveSmoothed[i] = lerp(waveSmoothed[i], target * env, smooth);
    }

    const baseY = height * 0.995;
    const ampScale = isNarrow ? 0.62 : 1.0;

    // 3 translucent layered silk waves (flat-tinted semi-transparent fills — zero gradient alloc!)
    for (let li = 0; li < 3; li++) {
      const amp =
        (li === 0
          ? 78 + bands.bass * 96
          : li === 1
          ? 58 + bands.mid * 82
          : 44 + bands.high * 70) * ampScale;
      const spd = li === 0 ? 0.72 : li === 1 ? 1.05 : 1.38;
      const ph = li * 2.1;
      const yLift = 16 + li * 4;

      for (let i = 0; i < WAVE_POINTS; i++) {
        const sway = Math.sin(i * 0.24 + t * spd + ph) * (7 + bands.energy * 11);
        waveY[i] = baseY - yLift - waveSmoothed[i] * amp - (sway > 0 ? sway : 0);
      }

      ctx.beginPath();
      ctx.moveTo(0, height + 4);
      ctx.lineTo(waveX[0], waveY[0]);
      for (let i = 0; i < WAVE_POINTS - 1; i++) {
        const mx = (waveX[i] + waveX[i + 1]) * 0.5;
        const my = (waveY[i] + waveY[i + 1]) * 0.5;
        ctx.quadraticCurveTo(waveX[i], waveY[i], mx, my);
      }
      ctx.lineTo(width, waveY[WAVE_POINTS - 1]);
      ctx.lineTo(width, height + 4);
      ctx.closePath();

      ctx.globalAlpha =
        li === 0
          ? 0.48 + bands.sub * 0.42
          : li === 1
          ? 0.5 + bands.mid * 0.42
          : 0.52 + bands.bass * 0.38 + bands.beat * 0.16;
      ctx.fillStyle = waveGrads[li];
      ctx.fill();

      // Delicate glowing crest line
      ctx.beginPath();
      ctx.moveTo(waveX[0], waveY[0]);
      for (let i = 0; i < WAVE_POINTS - 1; i++) {
        const mx = (waveX[i] + waveX[i + 1]) * 0.5;
        const my = (waveY[i] + waveY[i + 1]) * 0.5;
        ctx.quadraticCurveTo(waveX[i], waveY[i], mx, my);
      }
      ctx.lineTo(width, waveY[WAVE_POINTS - 1]);
      ctx.globalAlpha =
        li === 0
          ? 0.12 + bands.mid * 0.14
          : li === 1
          ? 0.16 + bands.mid * 0.18
          : 0.22 + bands.high * 0.26;
      ctx.strokeStyle = li === 0 ? strokeB : li === 1 ? strokeA : strokeCream;
      ctx.lineWidth = li === 2 ? 1.25 : 0.9;
      ctx.stroke();
    }
  }

  function drawMotes(t, dtFactor) {
    const boost = 1 + bands.energy * 1.45 + bands.beat * 0.85;
    const checkCursor = !isTouchLike && pointer.active > 0.05 && width > 580;

    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      if (!prefersReducedMotion) {
        m.y += m.vy * m.depth * boost * dtFactor;
        m.x += (m.vx + Math.sin(t * m.swaySpeed + m.phase) * m.swayAmp * 0.25) * dtFactor;

        if (m.y < -36) {
          resetMote(m, false);
          continue;
        }
        if (m.x < -36) m.x = width + 24;
        else if (m.x > width + 36) m.x = -24;
      }

      let nearCursor = 0;
      if (checkCursor) {
        const dx = m.x - pointer.x;
        const dy = m.y - pointer.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < 62500) {
          nearCursor = (1 - Math.sqrt(distSq) / 250) * pointer.active * 0.45;
        }
      }

      const twinkle = 0.72 + 0.28 * Math.sin(t * (1.2 + m.swaySpeed) + m.phase);
      const energyBoost =
        m.tone === 'spark' ? bands.high * 0.55 : bands.mid * 0.3 + bands.beat * 0.2;
      const alpha = clamp01((m.baseAlpha + energyBoost + nearCursor) * twinkle);
      const r = m.size * (1 + bands.high * 0.32 + nearCursor * 0.6);

      // Single pre-baked sprite drawImage per mote (10x faster than radial gradients!)
      const sprite = sprites[m.tone];
      const glowD = r * 7.2;
      ctx.globalAlpha = alpha * 0.75;
      ctx.drawImage(sprite, m.x - glowD * 0.5, m.y - glowD * 0.5, glowD, glowD);

      const coreD = r * 1.9;
      ctx.globalAlpha = alpha * 0.95;
      ctx.drawImage(sprites.cream, m.x - coreD * 0.5, m.y - coreD * 0.5, coreD, coreD);
    }
  }

  // ============================================================
  // Throttled GPU Progress Sync
  // ============================================================

  function syncProgressUI(ratio, curTime, force = false) {
    progressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    progressThumb.style.transform = `translate3d(${(ratio * progressTrackWidth).toFixed(1)}px,0,0) scale(1)`;

    const wholeSec = curTime | 0;
    if (force || wholeSec !== lastDisplayedSec) {
      lastDisplayedSec = wholeSec;
      trackTime.textContent = formatTime(curTime);
    }

    const pct = Math.round(ratio * 100);
    if (force || pct !== lastAriaProgress) {
      lastAriaProgress = pct;
      progressWrap.setAttribute('aria-valuenow', String(pct));
    }
  }

  // ============================================================
  // Main Loop
  // ============================================================

  function tick(nowMs) {
    if (isPageHidden) {
      rafId = 0;
      return;
    }

    rafId = requestAnimationFrame(tick);

    const rawDt = lastFrameMs ? nowMs - lastFrameMs : 16.67;
    lastFrameMs = nowMs;
    const dtFactor = Math.min(rawDt / 16.67, 2.5);
    const t = nowMs * 0.001;

    // Smooth pointer tracking
    const pSmooth = 1 - Math.pow(1 - 0.1, dtFactor);
    pointer.x = lerp(pointer.x, pointer.tx, pSmooth);
    pointer.y = lerp(pointer.y, pointer.ty, pSmooth);
    pointer.active = lerp(pointer.active, pointer.targetActive, pSmooth);

    sampleAudioBands(nowMs, dtFactor);
    checkSeamlessLoop();

    if (!isSeeking && audio.duration) {
      syncProgressUI(clamp01(audio.currentTime / audio.duration), audio.currentTime);
    }

    updateRoomLights(t);

    // Draw all soft atmospheric canvas elements in one normal-blend pass
    // (additive glow is already baked into the dark radial sprites — ultra fast!)
    ctx.clearRect(0, 0, width, height);
    drawCenterHalo(t, dtFactor);
    drawRipples(dtFactor);
    drawSilkWaves(t, dtFactor);
    drawMotes(t, dtFactor);
    ctx.globalAlpha = 1;
  }

  lastFrameMs = performance.now();
  rafId = requestAnimationFrame(tick);

  console.log(
    '%c Cruz DeLuca %c — cozy mode (turbo GPU). Space: play/pause · M: mute · 1/2/3: room lights · R: replay',
    'background:#f5b06e;color:#140e1a;border-radius:4px 0 0 4px;padding:2px 6px;font-weight:600;',
    'background:#1b1325;color:#f7eee2;border-radius:0 4px 4px 0;padding:2px 6px;'
  );
})();

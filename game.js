(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Constants & Tuning
  // ---------------------------------------------------------------------------
  const LOGIC_W = 1280;
  const LOGIC_H = 720;
  const WATER_Y = 640;
  const FIXED_DT = 1 / 60;

  const PHYSICS = {
    gravity: 1650,
    maxFall: 920,
    runSpeed: 335,
    accelGround: 2600,
    decelGround: 2300,
    accelAir: 1750,
    decelAir: 850,
    jumpVel: -640,
    doubleJumpVel: -585,
    jumpCut: 0.48,
    springVel: -890,
    stompVel: -540,
    dashSpeed: 710,
    dashDuration: 0.17,
    dashCooldown: 0.85,
    coyoteTime: 0.115,
    jumpBuffer: 0.135,
    invulnTime: 1.35,
    hitstopDuration: 0.045,
  };

  const STORAGE_KEY = 'halcyon_bobbin_save_v1';

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => min + Math.random() * (max - min);

  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r.toString().padStart(2, '0')}`;
  }

  function aabbOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function hexToRgba(color, alpha) {
    if (color.startsWith('rgba(') || color.startsWith('rgb(')) {
      const parts = color.match(/[\d.]+/g);
      if (parts && parts.length >= 3) {
        return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
      }
      return color;
    }
    const clean = color.replace('#', '');
    const num = parseInt(clean, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // ---------------------------------------------------------------------------
  // Procedural Web Audio Engine
  // ---------------------------------------------------------------------------
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.ambientGain = null;
      this.ambientStarted = false;
      this.comboCount = 0;
      this.comboTimer = 0;
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.ambientStarted && this.ctx) {
        this.startOceanAmbience();
      }
    }

    setMuted(muted) {
      this.muted = muted;
      if (this.ambientGain && this.ctx) {
        this.ambientGain.gain.setTargetAtTime(muted ? 0 : 0.032, this.ctx.currentTime, 0.12);
      }
    }

    update(dt) {
      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.comboCount = 0;
      }
    }

    startOceanAmbience() {
      if (!this.ctx) return;
      this.ambientStarted = true;
      const sampleRate = this.ctx.sampleRate;
      const len = sampleRate * 3;
      const buffer = this.ctx.createBuffer(1, len, sampleRate);
      const data = buffer.getChannelData(0);

      // Soft pink-ish ocean noise
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
        b6 = white * 0.115926;
      }

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;

      // Gentle rolling wave modulation
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.16;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 240;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();

      const gain = this.ctx.createGain();
      gain.gain.value = this.muted ? 0 : 0.032;
      this.ambientGain = gain;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();

      // Gentle pentatonic coastal harp background music loop
      const melody = [261.63, 329.63, 392.0, 493.88, 392.0, 329.63, 293.66, 392.0];
      let noteIdx = 0;
      setInterval(() => {
        if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
        const f = melody[noteIdx % melody.length];
        noteIdx++;
        this.tone({ freq: f, dur: 1.6, type: 'sine', vol: 0.028 });
        this.tone({ freq: f * 2, dur: 0.9, type: 'triangle', vol: 0.01, delay: 0.04 });
      }, 1450);
    }

    tone({ freq, endFreq, dur = 0.12, type = 'sine', vol = 0.14, delay = 0 }) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    noiseBurst({ dur = 0.14, freq = 900, vol = 0.09, type = 'bandpass' }) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const size = Math.floor(this.ctx.sampleRate * dur);
      const buffer = this.ctx.createBuffer(1, size, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < size; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / size);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.setValueAtTime(freq, now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(120, freq * 0.35), now + dur);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now);
    }

    playJump() {
      this.tone({ freq: 260, endFreq: 520, dur: 0.13, type: 'triangle', vol: 0.12 });
    }

    playDoubleJump() {
      this.tone({ freq: 390, endFreq: 780, dur: 0.14, type: 'sine', vol: 0.13 });
      this.tone({ freq: 520, endFreq: 960, dur: 0.1, type: 'triangle', vol: 0.07, delay: 0.025 });
    }

    playDash() {
      this.noiseBurst({ dur: 0.17, freq: 1450, vol: 0.12, type: 'bandpass' });
      this.tone({ freq: 320, endFreq: 160, dur: 0.15, type: 'sine', vol: 0.09 });
    }

    playLand() {
      this.tone({ freq: 140, endFreq: 70, dur: 0.07, type: 'sine', vol: 0.07 });
    }

    playPearl() {
      const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5];
      const idx = Math.min(this.comboCount, pentatonic.length - 1);
      const f = pentatonic[idx];
      this.comboCount++;
      this.comboTimer = 1.6;
      this.tone({ freq: f, endFreq: f * 1.02, dur: 0.18, type: 'sine', vol: 0.11 });
      this.tone({ freq: f * 2, dur: 0.12, type: 'triangle', vol: 0.045, delay: 0.02 });
    }

    playShell() {
      this.tone({ freq: 659.25, dur: 0.2, type: 'triangle', vol: 0.12 });
      this.tone({ freq: 987.77, dur: 0.26, type: 'sine', vol: 0.1, delay: 0.06 });
    }

    playStar() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, i) => {
        this.tone({ freq: n, dur: 0.28, type: 'triangle', vol: 0.11, delay: i * 0.06 });
        this.tone({ freq: n * 2, dur: 0.2, type: 'sine', vol: 0.04, delay: i * 0.06 + 0.02 });
      });
    }

    playSpring() {
      this.tone({ freq: 190, endFreq: 690, dur: 0.26, type: 'sine', vol: 0.15 });
      this.tone({ freq: 290, endFreq: 900, dur: 0.2, type: 'triangle', vol: 0.07, delay: 0.02 });
    }

    playStomp() {
      this.tone({ freq: 190, endFreq: 68, dur: 0.12, type: 'square', vol: 0.08 });
      this.tone({ freq: 420, endFreq: 760, dur: 0.14, type: 'triangle', vol: 0.1, delay: 0.03 });
    }

    playCrumble() {
      this.noiseBurst({ dur: 0.22, freq: 520, vol: 0.1, type: 'lowpass' });
      this.tone({ freq: 160, endFreq: 85, dur: 0.18, type: 'sawtooth', vol: 0.045 });
    }

    playCheckpoint() {
      this.tone({ freq: 587.33, dur: 0.36, type: 'sine', vol: 0.12 });
      this.tone({ freq: 880.0, dur: 0.5, type: 'triangle', vol: 0.1, delay: 0.09 });
      this.tone({ freq: 1174.66, dur: 0.55, type: 'sine', vol: 0.07, delay: 0.17 });
    }

    playHurt() {
      this.tone({ freq: 220, endFreq: 92, dur: 0.24, type: 'sawtooth', vol: 0.1 });
      this.noiseBurst({ dur: 0.16, freq: 650, vol: 0.09, type: 'bandpass' });
    }

    playSplash() {
      this.noiseBurst({ dur: 0.38, freq: 1100, vol: 0.14, type: 'lowpass' });
      this.tone({ freq: 240, endFreq: 70, dur: 0.22, type: 'sine', vol: 0.1 });
    }

    playVictory() {
      const chord = [523.25, 659.25, 783.99, 987.77, 1046.5];
      chord.forEach((n, i) => {
        this.tone({ freq: n, dur: 0.55, type: 'triangle', vol: 0.11, delay: i * 0.085 });
        this.tone({ freq: n * 1.5, dur: 0.38, type: 'sine', vol: 0.04, delay: i * 0.085 + 0.04 });
      });
    }

    playGameOver() {
      const notes = [392.0, 349.23, 311.13, 261.63];
      notes.forEach((n, i) => {
        this.tone({ freq: n, dur: 0.34, type: 'triangle', vol: 0.09, delay: i * 0.13 });
      });
    }

    playClick() {
      this.tone({ freq: 540, endFreq: 680, dur: 0.06, type: 'sine', vol: 0.06 });
    }
  }

  // ---------------------------------------------------------------------------
  // Stage Themes & Handcrafted Levels
  // ---------------------------------------------------------------------------
  const THEMES = {
    cove: {
      name: 'Sunlit Cove',
      swatch: 'linear-gradient(180deg, #3da9e2 0%, #87def2 52%, #ffe3b3 78%, #0e7c9b 79%, #063d5c 100%)',
      skyTop: '#1f7ec4',
      skyMid: '#66c9e8',
      skyHorizon: '#ffe7be',
      sunColor: '#fff6cf',
      sunGlow: 'rgba(255, 224, 145, 0.52)',
      sunPos: { x: 0.72, y: 0.28, r: 58 },
      cloudColor: 'rgba(255, 252, 245, 0.84)',
      cloudShadow: 'rgba(130, 198, 224, 0.42)',
      mountainFar: '#549bb8',
      mountainMid: '#2e7c99',
      mountainNear: '#1b5f78',
      waterBack: '#1285a3',
      waterMid: '#0d6f8e',
      waterFront: '#094e6e',
      foam: 'rgba(229, 255, 252, 0.86)',
      rockTop: '#4ec08e',
      rockTopDark: '#2f966e',
      rockBody: '#7b8c91',
      rockDark: '#4d5f66',
      starsVisible: 0,
      rayAlpha: 0.1,
    },
    coral: {
      name: 'Moon Tide Coast',
      swatch: 'linear-gradient(180deg, #0b1936 0%, #1c3d6b 48%, #5da8cc 78%, #0c4d6e 79%, #051d30 100%)',
      skyTop: '#0a1630',
      skyMid: '#183763',
      skyHorizon: '#4e96bd',
      sunColor: '#e8f5ff',
      sunGlow: 'rgba(182, 232, 255, 0.48)',
      sunPos: { x: 0.74, y: 0.24, r: 54 },
      cloudColor: 'rgba(205, 228, 248, 0.56)',
      cloudShadow: 'rgba(28, 56, 94, 0.52)',
      mountainFar: '#274d75',
      mountainMid: '#193859',
      mountainNear: '#102640',
      waterBack: '#0d5678',
      waterMid: '#093f5c',
      waterFront: '#052538',
      foam: 'rgba(202, 245, 255, 0.78)',
      rockTop: '#64d2c7',
      rockTopDark: '#2c8a8c',
      rockBody: '#5d738a',
      rockDark: '#364659',
      starsVisible: 0.92,
      rayAlpha: 0.08,
    },
    tempest: {
      name: 'Halcyon Dusk',
      swatch: 'linear-gradient(180deg, #1b2859 0%, #61477d 42%, #ff936b 76%, #124d73 77%, #052238 100%)',
      skyTop: '#16234e',
      skyMid: '#5a4378',
      skyHorizon: '#ff986e',
      sunColor: '#ffe0a8',
      sunGlow: 'rgba(255, 148, 102, 0.55)',
      sunPos: { x: 0.56, y: 0.58, r: 74 },
      cloudColor: 'rgba(255, 212, 186, 0.68)',
      cloudShadow: 'rgba(92, 61, 114, 0.55)',
      mountainFar: '#4d4675',
      mountainMid: '#313661',
      mountainNear: '#1c2b4f',
      waterBack: '#17527a',
      waterMid: '#0f3d5e',
      waterFront: '#07243b',
      foam: 'rgba(182, 240, 255, 0.72)',
      rockTop: '#5ac4c2',
      rockTopDark: '#2f8c94',
      rockBody: '#5d6b7d',
      rockDark: '#354152',
      starsVisible: 0.85,
      rayAlpha: 0.09,
    },
  };

  function pearlArc(x1, y1, x2, y2, count, arch = 56) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const x = lerp(x1, x2, t);
      const y = lerp(y1, y2, t) - Math.sin(t * Math.PI) * arch;
      out.push({ x, y });
    }
    return out;
  }

  function pearlLine(x, y, count, dx = 42, dy = 0) {
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push({ x: x + i * dx, y: y + i * dy });
    }
    return out;
  }

  const LEVELS = [
    // =========================================================================
    // STAGE 1: Sunlit Cove — gentle & inviting coastal voyage
    // =========================================================================
    {
      id: 0,
      theme: 'cove',
      title: 'Sheltered Tidepool',
      subtitle: 'Stage 1 · Tutorial',
      worldWidth: 3560,
      spawn: { x: 110, y: 490 },
      parTime: 55,
      goal: { x: 3340, y: 410 },
      platforms: [
        // Opening pier & beach rock
        { x: 20, y: 530, w: 300, h: 160, kind: 'pier' },
        { x: 420, y: 495, w: 230, h: 190, kind: 'rock' },
        { x: 755, y: 440, w: 240, h: 250, kind: 'rock' },
        // Elevated scenic rope bridge with bonus pearls
        { x: 790, y: 315, w: 170, h: 18, kind: 'bridge' },
        // Dock crossing + first crab
        { x: 1090, y: 495, w: 310, h: 190, kind: 'pier' },
        // Buoy spring jump island
        { x: 1495, y: 525, w: 165, h: 165, kind: 'rock' },
        { x: 1720, y: 330, w: 250, h: 350, kind: 'rock' },
        // Mid checkpoint & gentle ferry
        { x: 2090, y: 445, w: 240, h: 240, kind: 'pier' },
        { x: 2430, y: 455, w: 150, h: 24, kind: 'moving', axis: 'x', range: 170, speed: 78 },
        // Double-tiered sea stacks
        { x: 2770, y: 495, w: 210, h: 190, kind: 'rock' },
        { x: 2820, y: 350, w: 150, h: 18, kind: 'bridge' },
        { x: 3045, y: 410, w: 110, h: 18, kind: 'crumble' },
        // Lighthouse island
        { x: 3200, y: 410, w: 320, h: 280, kind: 'rock' },
      ],
      springs: [
        { x: 1560, y: 507, w: 54, h: 18 },
      ],
      checkpoints: [
        { x: 2210, y: 445 },
      ],
      urchins: [
        { x: 1215, y: 471 },
        { x: 2875, y: 471 },
      ],
      enemies: [
        { kind: 'crab', x: 520, y: 495, minX: 438, maxX: 615, speed: 58 },
        { kind: 'crab', x: 1300, y: 495, minX: 1265, maxX: 1365, speed: 52 },
        { kind: 'gull', x: 1980, y: 265, minX: 1880, maxX: 2220, speed: 76, amp: 24 },
        { kind: 'crab', x: 1820, y: 330, minX: 1745, maxX: 1935, speed: 65 },
        { kind: 'gull', x: 2640, y: 325, minX: 2470, maxX: 2760, speed: 84, amp: 22 },
      ],
      pearls: [
        ...pearlArc(320, 480, 450, 460, 3, 52),
        ...pearlLine(475, 452, 4, 42, 0),
        ...pearlArc(650, 455, 775, 400, 3, 46),
        ...pearlLine(815, 270, 4, 40, 0),
        ...pearlLine(1120, 448, 3, 38, 0),
        ...pearlArc(1400, 450, 1525, 480, 3, 42),
        ...pearlArc(1585, 470, 1745, 285, 4, 92),
        ...pearlLine(1775, 285, 3, 48, 0),
        ...pearlLine(2455, 405, 3, 44, 0),
        ...pearlLine(2845, 304, 3, 46, 0),
        ...pearlArc(2985, 355, 3195, 360, 4, 52),
      ],
      stars: [
        { x: 875, y: 215 },  // Above the scenic rope bridge
        { x: 1845, y: 175 }, // High leap above the tall sea stack
        { x: 2900, y: 260 }, // Above the late-stage bridge
      ],
    },

    // =========================================================================
    // STAGE 2: Coral Archway — ferry rafts, crumbly docks & soaring gulls
    // =========================================================================
    {
      id: 1,
      theme: 'coral',
      title: 'Moon Tide Coast',
      subtitle: 'Stage 2',
      worldWidth: 3920,
      spawn: { x: 100, y: 480 },
      parTime: 68,
      goal: { x: 3710, y: 385 },
      platforms: [
        { x: 20, y: 520, w: 260, h: 170, kind: 'pier' },
        { x: 370, y: 470, w: 130, h: 18, kind: 'crumble' },
        { x: 590, y: 425, w: 240, h: 260, kind: 'rock' },
        // High arch bridge
        { x: 880, y: 340, w: 130, h: 18, kind: 'crumble' },
        { x: 1085, y: 485, w: 255, h: 200, kind: 'rock' },
        { x: 1410, y: 430, w: 135, h: 24, kind: 'moving', axis: 'y', range: 115, speed: 72 },
        { x: 1625, y: 345, w: 260, h: 340, kind: 'rock' },
        // Mid checkpoint pier
        { x: 1995, y: 455, w: 250, h: 230, kind: 'pier' },
        // Twin ferry crossing over wide coral channel
        { x: 2335, y: 450, w: 135, h: 24, kind: 'moving', axis: 'x', range: 150, speed: 88 },
        { x: 2665, y: 395, w: 135, h: 24, kind: 'moving', axis: 'x', range: 135, speed: 94 },
        // Coral stack arena + second checkpoint
        { x: 2985, y: 455, w: 250, h: 230, kind: 'rock' },
        { x: 3035, y: 315, w: 145, h: 18, kind: 'bridge' },
        { x: 3325, y: 500, w: 155, h: 190, kind: 'pier' },
        // Summit lighthouse rock
        { x: 3560, y: 385, w: 320, h: 310, kind: 'rock' },
      ],
      springs: [
        { x: 685, y: 407, w: 54, h: 18 },
        { x: 3375, y: 482, w: 54, h: 18 },
      ],
      checkpoints: [
        { x: 2120, y: 455 },
        { x: 3110, y: 455 },
      ],
      urchins: [
        { x: 1165, y: 461 },
        { x: 1735, y: 321 },
      ],
      enemies: [
        { kind: 'crab', x: 1245, y: 485, minX: 1200, maxX: 1315, speed: 68 },
        { kind: 'gull', x: 960, y: 245, minX: 800, maxX: 1140, speed: 88, amp: 24 },
        { kind: 'crab', x: 1815, y: 345, minX: 1770, maxX: 1860, speed: 62 },
        { kind: 'gull', x: 2495, y: 310, minX: 2310, maxX: 2740, speed: 92, amp: 32 },
        { kind: 'crab', x: 3175, y: 455, minX: 3060, maxX: 3210, speed: 74 },
        { kind: 'gull', x: 3405, y: 285, minX: 3260, maxX: 3560, speed: 96, amp: 22 },
      ],
      pearls: [
        ...pearlArc(280, 470, 420, 425, 3, 45),
        ...pearlArc(505, 425, 625, 380, 3, 42),
        ...pearlArc(710, 375, 920, 290, 4, 88),
        ...pearlLine(1120, 440, 3, 46, 0),
        ...pearlLine(1445, 360, 3, 0, -44),
        ...pearlLine(1660, 298, 4, 48, 0),
        ...pearlLine(2360, 402, 3, 44, 0),
        ...pearlLine(2690, 348, 3, 44, 0),
        ...pearlLine(3060, 268, 3, 46, 0),
        ...pearlArc(3395, 435, 3605, 340, 4, 100),
      ],
      stars: [
        { x: 945, y: 210 },  // Above the crumbly high arch
        { x: 1478, y: 205 }, // Peak of the vertical ferry ride
        { x: 3108, y: 195 }, // Above the late coral bridge
      ],
    },

    // =========================================================================
    // STAGE 3: Halcyon Dusk — twilight climax to the grand lighthouse
    // =========================================================================
    {
      id: 2,
      theme: 'tempest',
      title: 'Halcyon Dusk',
      subtitle: 'Stage 3',
      worldWidth: 4220,
      spawn: { x: 100, y: 485 },
      parTime: 80,
      goal: { x: 4000, y: 315 },
      platforms: [
        { x: 20, y: 525, w: 250, h: 165, kind: 'pier' },
        { x: 365, y: 470, w: 120, h: 18, kind: 'crumble' },
        { x: 565, y: 430, w: 120, h: 18, kind: 'crumble' },
        { x: 770, y: 475, w: 230, h: 215, kind: 'rock' },
        // Vertical lift + high boardwalk
        { x: 1095, y: 405, w: 130, h: 24, kind: 'moving', axis: 'y', range: 125, speed: 84 },
        { x: 1320, y: 295, w: 220, h: 18, kind: 'bridge' },
        // Mid rock island with bouncy buoy
        { x: 1620, y: 500, w: 250, h: 190, kind: 'rock' },
        { x: 1955, y: 445, w: 235, h: 245, kind: 'pier' }, // Checkpoint 1
        // Fast dusk ferry & crumbling leap
        { x: 2285, y: 445, w: 130, h: 24, kind: 'moving', axis: 'x', range: 180, speed: 106 },
        { x: 2665, y: 410, w: 120, h: 18, kind: 'crumble' },
        { x: 2875, y: 460, w: 250, h: 230, kind: 'rock' }, // Checkpoint 2
        // Buoy chain finale
        { x: 3215, y: 515, w: 155, h: 175, kind: 'rock' },
        { x: 3465, y: 455, w: 155, h: 235, kind: 'rock' },
        { x: 3695, y: 375, w: 120, h: 18, kind: 'crumble' },
        // Grand Dusk Lighthouse Summit
        { x: 3865, y: 315, w: 320, h: 375, kind: 'rock' },
      ],
      springs: [
        { x: 1715, y: 482, w: 54, h: 18 },
        { x: 3265, y: 497, w: 54, h: 18 },
        { x: 3515, y: 437, w: 54, h: 18 },
      ],
      checkpoints: [
        { x: 2075, y: 445 },
        { x: 2995, y: 460 },
      ],
      urchins: [
        { x: 865, y: 451 },
        { x: 1645, y: 476 },
        { x: 2915, y: 436 },
        { x: 3075, y: 436 },
      ],
      enemies: [
        { kind: 'crab', x: 925, y: 475, minX: 900, maxX: 975, speed: 72 },
        { kind: 'gull', x: 640, y: 295, minX: 430, maxX: 830, speed: 98, amp: 26 },
        { kind: 'gull', x: 1445, y: 215, minX: 1290, maxX: 1620, speed: 102, amp: 22 },
        { kind: 'crab', x: 1810, y: 500, minX: 1785, maxX: 1850, speed: 66 },
        { kind: 'gull', x: 2515, y: 300, minX: 2295, maxX: 2775, speed: 108, amp: 34 },
        { kind: 'crab', x: 3000, y: 460, minX: 2950, maxX: 3045, speed: 72 },
        { kind: 'gull', x: 3630, y: 260, minX: 3440, maxX: 3820, speed: 104, amp: 26 },
      ],
      pearls: [
        ...pearlArc(275, 470, 415, 425, 3, 44),
        ...pearlArc(480, 420, 615, 385, 3, 44),
        ...pearlLine(1355, 250, 4, 46, 0),
        ...pearlArc(1740, 430, 1970, 395, 4, 96),
        ...pearlLine(2320, 395, 3, 46, 0),
        ...pearlArc(2620, 370, 2860, 405, 4, 58),
        ...pearlArc(3290, 445, 3510, 395, 4, 92),
        ...pearlArc(3545, 385, 3860, 270, 5, 108),
      ],
      stars: [
        { x: 1430, y: 155 }, // High twilight soar above boardwalk
        { x: 2495, y: 225 }, // Mid-air above fast ferry & gull
        { x: 3755, y: 215 }, // Final daring jump before lighthouse
      ],
    },
  ];

  // ---------------------------------------------------------------------------
  // Particle & Floating Text System
  // ---------------------------------------------------------------------------
  class ParticleSystem {
    constructor() {
      this.particles = [];
      this.rings = [];
      this.popups = [];
    }

    clear() {
      this.particles.length = 0;
      this.rings.length = 0;
      this.popups.length = 0;
    }

    spawnBurst(x, y, count, opts = {}) {
      const {
        color = '#d9fff9',
        colors = null,
        speedMin = 60,
        speedMax = 210,
        sizeMin = 2.5,
        sizeMax = 6,
        lifeMin = 0.25,
        lifeMax = 0.58,
        gravity = 460,
        angleMin = 0,
        angleMax = Math.PI * 2,
        shape = 'circle',
      } = opts;

      for (let i = 0; i < count; i++) {
        const angle = rand(angleMin, angleMax);
        const speed = rand(speedMin, speedMax);
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: rand(sizeMin, sizeMax),
          life: rand(lifeMin, lifeMax),
          maxLife: 1,
          gravity,
          color: colors ? colors[i % colors.length] : color,
          shape,
          rot: rand(0, Math.PI * 2),
          vrot: rand(-7, 7),
        });
        this.particles[this.particles.length - 1].maxLife = this.particles[this.particles.length - 1].life;
      }
    }

    spawnRing(x, y, maxRadius = 42, color = 'rgba(205, 255, 248, 0.85)', duration = 0.34) {
      this.rings.push({ x, y, r: 6, maxR: maxRadius, color, life: duration, maxLife: duration });
    }

    spawnPopup(x, y, text, color = '#fff5b8') {
      this.popups.push({ x, y, vy: -64, text, color, life: 0.9, maxLife: 0.9 });
    }

    update(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.life -= dt;
        if (r.life <= 0) {
          this.rings.splice(i, 1);
          continue;
        }
        const t = 1 - r.life / r.maxLife;
        r.r = lerp(6, r.maxR, 1 - (1 - t) * (1 - t));
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.life -= dt;
        if (pop.life <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        pop.y += pop.vy * dt;
        pop.vy *= 0.94;
      }
    }

    draw(ctx, camX) {
      // Expanding rings
      for (const r of this.rings) {
        const alpha = r.life / r.maxLife;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = Math.max(1, 3.5 * alpha);
        ctx.beginPath();
        ctx.ellipse(r.x - camX, r.y, r.r, r.r * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Particles
      for (const p of this.particles) {
        const alpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x - camX, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 'rect') {
          ctx.fillRect(-p.size, -p.size * 0.55, p.size * 2, p.size * 1.1);
        } else if (p.shape === 'star') {
          drawStarPath(ctx, 0, 0, 4, p.size * 1.35, p.size * 0.52);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Floating score popups
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
      for (const pop of this.popups) {
        const alpha = clamp(pop.life / pop.maxLife, 0, 1);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = 'rgba(4, 24, 38, 0.85)';
        ctx.lineWidth = 4;
        ctx.strokeText(pop.text, pop.x - camX, pop.y);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x - camX, pop.y);
      }
      ctx.restore();
    }
  }

  function drawStarPath(ctx, cx, cy, spikes, outerR, innerR) {
    let rot = (Math.PI / 2) * 3;
    const step = Math.PI / spikes;
    ctx.beginPath();
    ctx.moveTo(cx, cy - outerR);
    for (let i = 0; i < spikes; i++) {
      ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
      rot += step;
      ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
      rot += step;
    }
    ctx.closePath();
  }

  // ---------------------------------------------------------------------------
  // Main Game Class
  // ---------------------------------------------------------------------------
  class HalcyonBobbinGame {
    constructor() {
      this.canvas = document.getElementById('gameCanvas');
      this.ctx = this.canvas.getContext('2d');
      this.audio = new AudioEngine();
      this.particles = new ParticleSystem();

      // DOM References
      this.ui = {
        headerStageTag: document.getElementById('headerStageTag'),
        hud: document.getElementById('hud'),
        hudLevelVal: document.getElementById('hudLevelVal'),
        hudLives: document.getElementById('hudLives'),
        hudPearls: document.getElementById('hudPearls'),
        hudStars: document.getElementById('hudStars'),
        hudDashFill: document.getElementById('hudDashFill'),
        hudThreadFill: document.getElementById('hudThreadFill'),
        hudThreadPct: document.getElementById('hudThreadPct'),
        hudTemp: document.getElementById('hudTemp'),
        hudTempLabel: document.getElementById('hudTempLabel'),
        hudSeamSteps: document.getElementById('hudSeamSteps'),
        hudScore: document.getElementById('hudScore'),
        hudTime: document.getElementById('hudTime'),
        stageBanner: document.getElementById('stageBanner'),
        bannerEyebrow: document.getElementById('bannerEyebrow'),
        bannerTitle: document.getElementById('bannerTitle'),
        overlayTitle: document.getElementById('overlayTitle'),
        overlayStages: document.getElementById('overlayStages'),
        overlayInstructions: document.getElementById('overlayInstructions'),
        overlayCredits: document.getElementById('overlayCredits'),
        overlayPause: document.getElementById('overlayPause'),
        overlayClear: document.getElementById('overlayClear'),
        overlayGameOver: document.getElementById('overlayGameOver'),
        stageGrid: document.getElementById('stageGrid'),
        clearEyebrow: document.getElementById('clearEyebrow'),
        clearTitle: document.getElementById('clearTitle'),
        clearStars: document.getElementById('clearStars'),
        clearScore: document.getElementById('clearScore'),
        clearPearls: document.getElementById('clearPearls'),
        clearTime: document.getElementById('clearTime'),
        btnClearNext: document.getElementById('btnClearNext'),
        overScore: document.getElementById('overScore'),
        overPearls: document.getElementById('overPearls'),
        footerBest: document.getElementById('footerBest'),
        btnMute: document.getElementById('btnMute'),
      };

      // Persistent save
      this.save = this.loadSave();
      this.audio.setMuted(Boolean(this.save.muted));
      this.ui.btnMute.classList.toggle('is-muted', Boolean(this.save.muted));

      // State
      this.mode = 'title'; // 'title' | 'playing' | 'paused' | 'clear' | 'gameover'
      this.levelIndex = 0;
      this.level = null;
      this.theme = THEMES.cove;

      this.time = 0;
      this.stageTime = 0;
      this.score = 0;
      this.lives = 3;
      this.maxLives = 3;
      this.pearlsCollected = 0;
      this.totalPearls = 0;
      this.starsCollected = 0;
      this.camX = 0;
      this.shakeTimer = 0;
      this.shakeMag = 0;
      this.hitstop = 0;
      this.bannerTimer = 0;
      this.goalLit = false;
      this.goalTimer = 0;

      // Ambient scenery seeds
      this.clouds = this.createClouds();
      this.bgGulls = this.createBgGulls();
      this.bgStars = this.createBgStars();
      this.seaMotes = this.createSeaMotes();

      // Input state
      this.keys = {
        left: false,
        right: false,
        jump: false,
        dash: false,
        wind: false,
        unwind: false,
      };
      this.touch = {
        left: false,
        right: false,
      };
      this.jumpBufferTimer = 0;
      this.dashBufferTimer = 0;
      this.jumpWasHeld = false;

      // Player state
      this.player = null;
      this.checkpointPos = { x: 100, y: 460 };

      // Dynamic entities
      this.platforms = [];
      this.springs = [];
      this.checkpoints = [];
      this.urchins = [];
      this.enemies = [];
      this.pearls = [];
      this.stars = [];

      // Bindings & startup
      this.handleResize();
      this.bindEvents();
      this.loadLevel(0, true);
      this.renderStageSelect();
      this.updateFooterBest();

      // Start RAF loop
      this.lastFrame = performance.now();
      this.accumulator = 0;
      requestAnimationFrame((t) => this.loop(t));
    }

    // -------------------------------------------------------------------------
    // Save Persistence
    // -------------------------------------------------------------------------
    loadSave() {
      const defaults = {
        bestScore: 0,
        unlocked: 1,
        muted: false,
        stages: {},
      };
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return defaults;
        return { ...defaults, ...JSON.parse(raw) };
      } catch {
        return defaults;
      }
    }

    persistSave() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.save));
      } catch {
        // Ignore storage quota / private mode errors
      }
    }

    updateFooterBest() {
      this.ui.footerBest.textContent = `Best Score: ${this.save.bestScore.toLocaleString()}`;
    }

    // -------------------------------------------------------------------------
    // Scenery Generators
    // -------------------------------------------------------------------------
    createClouds() {
      const clouds = [];
      for (let i = 0; i < 9; i++) {
        clouds.push({
          x: i * 210 + rand(-40, 40),
          y: rand(52, 235),
          scale: rand(0.65, 1.35),
          speed: rand(8, 22),
          puffs: Math.floor(rand(3, 5)),
        });
      }
      return clouds;
    }

    createBgGulls() {
      const gulls = [];
      for (let i = 0; i < 7; i++) {
        gulls.push({
          x: rand(0, 1400),
          y: rand(75, 290),
          speed: rand(22, 46),
          phase: rand(0, Math.PI * 2),
          scale: rand(0.55, 1.05),
        });
      }
      return gulls;
    }

    createBgStars() {
      const stars = [];
      for (let i = 0; i < 65; i++) {
        stars.push({
          x: rand(0, LOGIC_W),
          y: rand(16, 360),
          r: rand(0.8, 2.2),
          phase: rand(0, Math.PI * 2),
        });
      }
      return stars;
    }

    createSeaMotes() {
      const motes = [];
      for (let i = 0; i < 28; i++) {
        motes.push({
          x: rand(0, LOGIC_W),
          y: rand(80, WATER_Y - 12),
          r: rand(1.2, 3.2),
          vx: rand(-18, -6),
          vy: rand(-8, 6),
          alpha: rand(0.22, 0.58),
        });
      }
      return motes;
    }

    // -------------------------------------------------------------------------
    // Resize & HiDPI
    // -------------------------------------------------------------------------
    handleResize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = LOGIC_W * dpr;
      this.canvas.height = LOGIC_H * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // -------------------------------------------------------------------------
    // Events & Input
    // -------------------------------------------------------------------------
    bindEvents() {
      window.addEventListener('resize', () => this.handleResize());

      const unlockOnce = () => {
        this.audio.unlock();
      };
      window.addEventListener('pointerdown', unlockOnce, { passive: true });
      window.addEventListener('keydown', unlockOnce, { passive: true });

      window.addEventListener('keydown', (e) => {
        const code = e.code;
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
          e.preventDefault();
        }

        if (code === 'KeyM') {
          this.toggleMute();
          return;
        }
        if (code === 'KeyP' || code === 'Escape') {
          if (this.mode === 'playing') this.setPaused(true);
          else if (this.mode === 'paused') this.setPaused(false);
          else if (!this.ui.overlayStages.classList.contains('is-hidden')) this.closeStageSelect();
          else if (!this.ui.overlayInstructions.classList.contains('is-hidden')) this.closeModal(this.ui.overlayInstructions);
          else if (!this.ui.overlayCredits.classList.contains('is-hidden')) this.closeModal(this.ui.overlayCredits);
          return;
        }
        if (code === 'KeyR' && (this.mode === 'playing' || this.mode === 'paused')) {
          this.startLevel(this.levelIndex);
          return;
        }

        if (code === 'ArrowLeft' || code === 'KeyA') this.keys.left = true;
        if (code === 'ArrowRight' || code === 'KeyD') this.keys.right = true;

        if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
          if (!e.repeat) {
            if (this.mode === 'title' && this.ui.overlayStages.classList.contains('is-hidden')) {
              this.startLevel(0);
              return;
            }
            this.jumpBufferTimer = PHYSICS.jumpBuffer;
          }
          this.keys.jump = true;
        }

        if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyK' || code === 'KeyX') {
          if (!e.repeat) this.dashBufferTimer = 0.12;
          this.keys.dash = true;
        }
        if (code === 'KeyQ') {
          if (!e.repeat && this.mode === 'playing') this.recordSeamInput('Q');
          this.keys.wind = true;
        }
        if (code === 'KeyE') {
          if (!e.repeat && this.mode === 'playing') this.recordSeamInput('E');
          this.keys.unwind = true;
        }
      });

      window.addEventListener('keyup', (e) => {
        const code = e.code;
        if (code === 'ArrowLeft' || code === 'KeyA') this.keys.left = false;
        if (code === 'ArrowRight' || code === 'KeyD') this.keys.right = false;
        if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') this.keys.jump = false;
        if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyK' || code === 'KeyX') this.keys.dash = false;
        if (code === 'KeyQ') this.keys.wind = false;
        if (code === 'KeyE') this.keys.unwind = false;
      });

      window.addEventListener('blur', () => {
        this.keys.left = false;
        this.keys.right = false;
        this.keys.jump = false;
        this.keys.dash = false;
        this.keys.wind = false;
        this.keys.unwind = false;
        this.touch.left = false;
        this.touch.right = false;
      });

      // UI Buttons
      document.getElementById('btnPlay').addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.startLevel(0);
      });
      document.getElementById('btnStages').addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.openStageSelect();
      });
      document.getElementById('btnStagesClose').addEventListener('click', () => {
        this.audio.playClick();
        this.closeStageSelect();
      });
      document.getElementById('btnInstructions').addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.openModal(this.ui.overlayInstructions);
      });
      document.getElementById('btnInstructionsClose').addEventListener('click', () => {
        this.audio.playClick();
        this.closeModal(this.ui.overlayInstructions);
      });
      document.getElementById('btnInstructionsBack').addEventListener('click', () => {
        this.audio.playClick();
        this.closeModal(this.ui.overlayInstructions);
      });
      document.getElementById('btnInstructionsPlay').addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.startLevel(0);
      });
      document.getElementById('btnCredits').addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.openModal(this.ui.overlayCredits);
      });
      document.getElementById('btnCreditsClose').addEventListener('click', () => {
        this.audio.playClick();
        this.closeModal(this.ui.overlayCredits);
      });
      document.getElementById('btnCreditsBack').addEventListener('click', () => {
        this.audio.playClick();
        this.closeModal(this.ui.overlayCredits);
      });
      document.getElementById('btnMute').addEventListener('click', () => this.toggleMute());
      document.getElementById('btnPause').addEventListener('click', () => {
        if (this.mode === 'playing') this.setPaused(true);
        else if (this.mode === 'paused') this.setPaused(false);
      });
      document.getElementById('btnRestart').addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playClick();
        this.startLevel(this.levelIndex);
      });
      document.getElementById('btnResume').addEventListener('click', () => {
        this.audio.playClick();
        this.setPaused(false);
      });
      document.getElementById('btnPauseRestart').addEventListener('click', () => {
        this.audio.playClick();
        this.startLevel(this.levelIndex);
      });
      document.getElementById('btnPauseMenu').addEventListener('click', () => {
        this.audio.playClick();
        this.goToTitle();
      });
      document.getElementById('btnClearReplay').addEventListener('click', () => {
        this.audio.playClick();
        this.startLevel(this.levelIndex);
      });
      document.getElementById('btnClearNext').addEventListener('click', () => {
        this.audio.playClick();
        if (this.levelIndex < LEVELS.length - 1) {
          this.startLevel(this.levelIndex + 1);
        } else {
          this.goToTitle();
        }
      });
      document.getElementById('btnOverRetry').addEventListener('click', () => {
        this.audio.playClick();
        this.startLevel(this.levelIndex);
      });
      document.getElementById('btnOverMenu').addEventListener('click', () => {
        this.audio.playClick();
        this.goToTitle();
      });

      // Touch Controls
      this.bindTouchHold('touchLeft', (down) => { this.touch.left = down; });
      this.bindTouchHold('touchRight', (down) => { this.touch.right = down; });
      this.bindTouchHold('touchJump', (down) => {
        if (down) {
          this.audio.unlock();
          this.jumpBufferTimer = PHYSICS.jumpBuffer;
        }
        this.keys.jump = down;
      });
      this.bindTouchHold('touchDash', (down) => {
        if (down) {
          this.audio.unlock();
          this.dashBufferTimer = 0.12;
        }
        this.keys.dash = down;
      });
    }

    bindTouchHold(id, callback) {
      const el = document.getElementById(id);
      if (!el) return;
      const start = (e) => {
        e.preventDefault();
        el.classList.add('is-active');
        callback(true);
      };
      const end = (e) => {
        e.preventDefault();
        el.classList.remove('is-active');
        callback(false);
      };
      el.addEventListener('pointerdown', start);
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('pointerleave', end);
    }

    toggleMute() {
      this.audio.unlock();
      const next = !this.audio.muted;
      this.audio.setMuted(next);
      this.save.muted = next;
      this.persistSave();
      this.ui.btnMute.classList.toggle('is-muted', next);
    }

    // -------------------------------------------------------------------------
    // Mode Transitions & Overlays
    // -------------------------------------------------------------------------
    hideAllOverlays() {
      this.ui.overlayTitle.classList.add('is-hidden');
      this.ui.overlayStages.classList.add('is-hidden');
      this.ui.overlayInstructions.classList.add('is-hidden');
      this.ui.overlayCredits.classList.add('is-hidden');
      this.ui.overlayPause.classList.add('is-hidden');
      this.ui.overlayClear.classList.add('is-hidden');
      this.ui.overlayGameOver.classList.add('is-hidden');
    }

    openModal(overlay) {
      this.ui.overlayTitle.classList.add('is-hidden');
      overlay.classList.remove('is-hidden');
    }

    closeModal(overlay) {
      overlay.classList.add('is-hidden');
      this.ui.overlayTitle.classList.remove('is-hidden');
    }

    openStageSelect() {
      this.renderStageSelect();
      this.ui.overlayTitle.classList.add('is-hidden');
      this.ui.overlayStages.classList.remove('is-hidden');
    }

    closeStageSelect() {
      this.ui.overlayStages.classList.add('is-hidden');
      this.ui.overlayTitle.classList.remove('is-hidden');
    }

    renderStageSelect() {
      const grid = this.ui.stageGrid;
      grid.innerHTML = '';
      LEVELS.forEach((lvl, idx) => {
        const theme = THEMES[lvl.theme];
        const unlocked = idx < this.save.unlocked || idx === 0;
        const stats = this.save.stages[lvl.id] || { stars: 0, bestScore: 0 };

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'stage-card';
        btn.disabled = !unlocked;

        const starsHtml = [0, 1, 2]
          .map((s) => `<span class="mini-star ${s < stats.stars ? 'is-earned' : ''}"></span>`)
          .join('');

        btn.innerHTML = `
          <div class="stage-card__swatch" style="background: ${theme.swatch};"></div>
          <span class="stage-card__num">${lvl.subtitle}</span>
          <span class="stage-card__name">${lvl.title}</span>
          <div class="stage-card__meta">
            <span>${unlocked ? `Best ${stats.bestScore.toLocaleString()}` : 'Locked'}</span>
            <span class="mini-stars">${starsHtml}</span>
          </div>
        `;
        btn.addEventListener('click', () => {
          this.audio.unlock();
          this.audio.playClick();
          this.startLevel(idx);
        });
        grid.appendChild(btn);
      });
    }

    goToTitle() {
      this.mode = 'title';
      this.hideAllOverlays();
      this.loadLevel(0, true);
      this.ui.hud.classList.add('is-hidden');
      this.ui.overlayTitle.classList.remove('is-hidden');
      this.ui.headerStageTag.textContent = 'Stage 1 · Sheltered Tidepool';
    }

    startLevel(index) {
      this.levelIndex = clamp(index, 0, LEVELS.length - 1);
      this.hideAllOverlays();
      this.loadLevel(this.levelIndex, false);
      this.mode = 'playing';
      this.ui.hud.classList.remove('is-hidden');
      this.showBanner(this.level.subtitle, this.level.title, 2.3);
      this.updateHUD();
    }

    setPaused(paused) {
      if (this.mode !== 'playing' && this.mode !== 'paused') return;
      this.mode = paused ? 'paused' : 'playing';
      this.ui.overlayPause.classList.toggle('is-hidden', !paused);
    }

    showBanner(eyebrow, title, duration = 2) {
      this.ui.bannerEyebrow.textContent = eyebrow;
      this.ui.bannerTitle.textContent = title;
      this.ui.stageBanner.classList.add('is-visible');
      this.bannerTimer = duration;
    }

    // -------------------------------------------------------------------------
    // Level Loading
    // -------------------------------------------------------------------------
    loadLevel(index, previewOnly = false) {
      const def = LEVELS[index];
      this.level = def;
      this.theme = THEMES[def.theme];
      this.ui.headerStageTag.textContent = `${def.subtitle} · ${def.title}`;

      this.particles.clear();
      this.stageTime = 0;
      this.score = 0;
      this.lives = this.maxLives;
      this.pearlsCollected = 0;
      this.starsCollected = 0;
      this.goalLit = false;
      this.goalTimer = 0;
      this.camX = 0;
      this.shakeTimer = 0;
      this.hitstop = 0;
      this.checkpointPos = { ...def.spawn };

      this.platforms = def.platforms.map((p) => ({
        ...p,
        baseX: p.x,
        baseY: p.y,
        phase: rand(0, Math.PI * 2),
        prevX: p.x,
        prevY: p.y,
        crumbleState: 'solid', // 'solid' | 'shaking' | 'gone'
        crumbleTimer: 0,
        dropOffset: 0,
        fadeAlpha: 1,
      }));

      this.springs = def.springs.map((s) => ({
        ...s,
        compress: 0,
      }));

      this.checkpoints = def.checkpoints.map((c) => ({
        ...c,
        active: false,
        pulse: 0,
      }));

      this.urchins = def.urchins.map((u) => ({
        ...u,
        phase: rand(0, Math.PI * 2),
      }));

      // Moving Moon Tide Eddies (predictable animated swirling obstacles in Level 2 & Finale)
      this.eddies =
        index === 1
          ? [
              { cx: 885, cy: 365, rx: 110, ry: 0, r: 24, speed: 1.5, phase: 0 },
              { cx: 1755, cy: 255, rx: 0, ry: 72, r: 24, speed: 1.8, phase: 1.4 },
              { cx: 2500, cy: 335, rx: 145, ry: 22, r: 26, speed: 1.35, phase: 2.6 },
              { cx: 3110, cy: 375, rx: 95, ry: 0, r: 24, speed: 1.7, phase: 0.7 },
            ]
          : index === 2
            ? [
                { cx: 1440, cy: 220, rx: 110, ry: 0, r: 24, speed: 1.6, phase: 0.4 },
                { cx: 2490, cy: 330, rx: 135, ry: 28, r: 25, speed: 1.55, phase: 1.9 },
                { cx: 3380, cy: 380, rx: 0, ry: 68, r: 24, speed: 1.7, phase: 0.9 },
              ]
            : [];

      this.enemies = def.enemies.map((e) => ({
        ...e,
        baseY: e.y,
        dir: 1,
        alive: true,
        squishTimer: 0,
        phase: rand(0, Math.PI * 2),
        w: e.kind === 'crab' ? 40 : 42,
        h: e.kind === 'crab' ? 28 : 26,
      }));

      this.pearls = def.pearls.map((p, idx) => ({
        x: p.x,
        y: p.y,
        kind: idx % 4 === 2 ? 'shell' : 'pearl',
        collected: false,
        phase: rand(0, Math.PI * 2),
      }));
      this.totalPearls = this.pearls.length;

      // Wind-driven bobbin between two anchor nodes
      this.threadLine = {
        a: { x: 285, y: 395 },
        b: { x: 645, y: 375 },
        t: 0.25,
        vel: 0,
        thread: 100,
        maxThread: 100,
        spin: 0,
        windForce: 0,
      };

      // Beginner seam patterns for Level 1 tutorial, more complex on Moon Tide Coast & beyond
      this.seamPatterns =
        index === 0
          ? [
              ['Q', 'E'],
              ['E', 'Q'],
              ['Q', 'E', 'Q'],
            ]
          : index === 1
            ? [
                ['Q', 'E', 'Q', 'E'],
                ['E', 'E', 'Q', 'E'],
                ['Q', 'E', 'E', 'Q'],
                ['Q', 'Q', 'E', 'E', 'Q'],
              ]
            : [
                ['Q', 'E', 'Q', 'E'],
                ['E', 'Q', 'Q', 'E'],
                ['Q', 'E', 'E', 'Q', 'E'],
              ];
      this.seamIndex = 0;
      this.seamProgress = 0;
      this.renderSeamHUD();

      this.stars = def.stars.map((s) => ({
        x: s.x,
        y: s.y,
        collected: false,
        phase: rand(0, Math.PI * 2),
      }));

      this.resetPlayer(def.spawn.x, def.spawn.y);
      if (previewOnly) {
        this.player.onGround = true;
      } else {
        this.updateHUD();
      }
    }

    resetPlayer(x, y) {
      const scarf = [];
      for (let i = 0; i < 6; i++) scarf.push({ x: x - i * 6, y: y + 18 });

      this.player = {
        x,
        y,
        w: 32,
        h: 40,
        vx: 0,
        vy: 0,
        facing: 1,
        onGround: false,
        groundPlat: null,
        coyote: 0,
        jumpsLeft: 2,
        dashTimer: 0,
        dashCooldown: 0,
        dashDir: 1,
        invuln: 0,
        scaleX: 1,
        scaleY: 1,
        spinAngle: 0,
        runCycle: 0,
        blinkTimer: rand(2, 4.5),
        scarf,
      };
      this.jumpBufferTimer = 0;
      this.dashBufferTimer = 0;
    }

    // -------------------------------------------------------------------------
    // Main Fixed-Timestep Loop
    // -------------------------------------------------------------------------
    loop(now) {
      const rawDt = Math.min(0.05, (now - this.lastFrame) / 1000);
      this.lastFrame = now;

      this.accumulator += rawDt;
      while (this.accumulator >= FIXED_DT) {
        this.update(FIXED_DT);
        this.accumulator -= FIXED_DT;
      }

      this.render();
      requestAnimationFrame((t) => this.loop(t));
    }

    // -------------------------------------------------------------------------
    // Simulation Update
    // -------------------------------------------------------------------------
    update(dt) {
      this.time += dt;
      this.audio.update(dt);

      // Always drift ambient ocean scenery smoothly
      for (const c of this.clouds) {
        c.x += c.speed * dt;
        if (c.x > LOGIC_W + 240) c.x = -240;
      }
      for (const g of this.bgGulls) {
        g.x += g.speed * dt;
        if (g.x > LOGIC_W + 90) {
          g.x = -90;
          g.y = rand(75, 290);
        }
      }
      for (const m of this.seaMotes) {
        m.x += m.vx * dt;
        m.y += m.vy * dt + Math.sin(this.time * 1.4 + m.r) * 0.16;
        if (m.x < -12) m.x = LOGIC_W + 12;
        if (m.y < 70) m.y = WATER_Y - 24;
        if (m.y > WATER_Y - 10) m.y = 78;
      }

      if (this.bannerTimer > 0) {
        this.bannerTimer -= dt;
        if (this.bannerTimer <= 0) {
          this.ui.stageBanner.classList.remove('is-visible');
        }
      }

      if (this.shakeTimer > 0) {
        this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      }

      // On Title Screen, animate Bobbin idling happily on the sunlit pier
      if (this.mode === 'title') {
        this.updateThreadBobbin(dt);
        if (Math.random() < 0.08) {
          this.particles.spawnBurst(rand(60, LOGIC_W - 60), rand(140, WATER_Y - 40), 1, {
            colors: ['#fff5bd', '#b8fff7', '#ffffff'],
            speedMin: 8,
            speedMax: 24,
            sizeMin: 1.6,
            sizeMax: 3.5,
            lifeMin: 0.8,
            lifeMax: 1.5,
            gravity: -18,
            shape: 'star',
          });
        }
        this.player.onGround = true;
        this.player.blinkTimer -= dt;
        if (this.player.blinkTimer <= -0.13) this.player.blinkTimer = rand(2.2, 4.8);
        this.player.scaleY = 1 + Math.sin(this.time * 3.2) * 0.035;
        this.player.scaleX = 1 - Math.sin(this.time * 3.2) * 0.025;
        this.updatePlayerScarf(dt);
        this.particles.update(dt);
        return;
      }

      if (this.mode !== 'playing') {
        this.particles.update(dt);
        return;
      }

      // Hitstop freeze frame for juicy impacts
      if (this.hitstop > 0) {
        this.hitstop = Math.max(0, this.hitstop - dt);
        this.particles.update(dt * 0.35);
        return;
      }

      if (!this.goalLit) {
        this.stageTime += dt;
      } else {
        this.goalTimer += dt;
        if (Math.random() < 0.28) {
          this.particles.spawnBurst(
            this.level.goal.x + rand(-24, 24),
            this.level.goal.y - rand(95, 165),
            2,
            {
              colors: ['#ffe785', '#ff7b7b', '#7df9ee', '#ffffff'],
              speedMin: 40,
              speedMax: 165,
              sizeMin: 3,
              sizeMax: 6,
              gravity: 210,
              shape: 'rect',
            }
          );
        }
        if (this.goalTimer >= 1.35) {
          this.completeStage();
          return;
        }
      }

      this.updatePlatforms(dt);
      this.updateSprings(dt);
      this.updateThreadBobbin(dt);
      this.updatePlayer(dt);
      this.updateEnemies(dt);
      this.updateCollectibles(dt);
      this.updateCheckpoints(dt);
      this.updateGoal();
      this.updateCamera(dt);
      this.particles.update(dt);
      this.updateHUD();
    }

    updatePlatforms(dt) {
      for (const p of this.platforms) {
        p.prevX = p.x;
        p.prevY = p.y;

        if (p.kind === 'moving') {
          const offset = Math.sin(this.time * (p.speed / Math.max(40, p.range)) + p.phase) * p.range * 0.5;
          if (p.axis === 'x') p.x = p.baseX + offset;
          else p.y = p.baseY + offset;
        } else if (p.kind === 'crumble') {
          if (p.crumbleState === 'shaking') {
            p.crumbleTimer -= dt;
            if (Math.random() < 0.35) {
              this.particles.spawnBurst(rand(p.x + 8, p.x + p.w - 8), p.y + p.h, 1, {
                color: '#d9b589',
                speedMin: 15,
                speedMax: 60,
                sizeMin: 2,
                sizeMax: 4,
                lifeMin: 0.25,
                lifeMax: 0.45,
                gravity: 600,
                shape: 'rect',
              });
            }
            if (p.crumbleTimer <= 0) {
              p.crumbleState = 'gone';
              p.crumbleTimer = 2.8;
              this.audio.playCrumble();
              this.particles.spawnBurst(p.x + p.w * 0.5, p.y + p.h * 0.5, 10, {
                colors: ['#c99c72', '#a87d56', '#e0c09d'],
                speedMin: 50,
                speedMax: 180,
                sizeMin: 3,
                sizeMax: 6,
                gravity: 680,
                shape: 'rect',
              });
            }
          } else if (p.crumbleState === 'gone') {
            p.dropOffset += 480 * dt;
            p.crumbleTimer -= dt;
            if (p.crumbleTimer <= 0) {
              p.crumbleState = 'solid';
              p.dropOffset = 0;
              p.fadeAlpha = 0.05;
            }
          } else if (p.fadeAlpha < 1) {
            p.fadeAlpha = Math.min(1, p.fadeAlpha + dt * 3.5);
          }
        }
      }
    }

    updateSprings(dt) {
      for (const s of this.springs) {
        s.compress = Math.max(0, s.compress - dt * 5.2);
      }
    }

    recordSeamInput(key) {
      if (!this.seamPatterns || this.goalLit) return;
      const pattern = this.seamPatterns[this.seamIndex % this.seamPatterns.length];
      if (pattern[this.seamProgress] === key) {
        this.seamProgress++;
        this.audio.playClick();
        if (this.seamProgress >= pattern.length) {
          const coolBonus = this.tempPhase === 'contraction' ? 150 : 0;
          const totalBonus = 300 + coolBonus;
          this.score += totalBonus;
          this.audio.playStar();
          this.showBanner(
            coolBonus ? 'Tight Seam Bonus!' : 'Seam Complete!',
            `+${totalBonus} Bonus Points`,
            1.6
          );
          this.particles.spawnPopup(
            this.player.x + this.player.w * 0.5,
            this.player.y - 18,
            `SEAM +${totalBonus}!`,
            coolBonus ? '#96f2ff' : '#ffe985'
          );
          this.particles.spawnBurst(this.player.x + this.player.w * 0.5, this.player.y + 10, 14, {
            colors: ['#fff5bd', '#f4c85b', '#7df9ee'],
            speedMin: 60,
            speedMax: 200,
            sizeMin: 2.5,
            sizeMax: 5.5,
            gravity: 160,
            shape: 'star',
          });
          this.seamIndex++;
          this.seamProgress = 0;
          // On Level 1 tutorial, completing all seam patterns opens the Level 1 completion screen
          if (this.levelIndex === 0 && this.seamIndex >= this.seamPatterns.length) {
            this.goalLit = true;
            this.audio.playVictory();
            this.completeStage();
            return;
          }
          this.seamIndex = this.seamIndex % this.seamPatterns.length;
        }
      } else {
        this.seamProgress = pattern[0] === key ? 1 : 0;
      }
      this.renderSeamHUD();
    }

    triggerSpoolFailure() {
      this.mode = 'gameover';
      this.audio.playGameOver();
      if (this.score > this.save.bestScore) {
        this.save.bestScore = this.score;
        this.persistSave();
        this.updateFooterBest();
      }
      const eyebrow = this.ui.overlayGameOver.querySelector('.eyebrow');
      const title = this.ui.overlayGameOver.querySelector('.card-title');
      const desc = this.ui.overlayGameOver.querySelector('.card-desc');
      if (eyebrow) eyebrow.textContent = 'Spool Empty';
      if (title) title.textContent = 'Out of Thread';
      if (desc) desc.textContent = 'Your spool energy ran out during thread operations. Collect pearls to refill or try again!';
      this.ui.overScore.textContent = this.score.toLocaleString();
      this.ui.overPearls.textContent = `${this.pearlsCollected}/${this.totalPearls}`;
      this.ui.overlayGameOver.classList.remove('is-hidden');
    }

    renderSeamHUD() {
      if (!this.ui.hudSeamSteps || !this.seamPatterns) return;
      const pattern = this.seamPatterns[this.seamIndex % this.seamPatterns.length];
      this.ui.hudSeamSteps.innerHTML = pattern
        .map((step, idx) => {
          const cls = idx < this.seamProgress ? 'is-done' : idx === this.seamProgress ? 'is-current' : '';
          return `<span class="seam-node ${cls}">${step}</span>`;
        })
        .join('');
    }

    updateThreadBobbin(dt) {
      const tl = this.threadLine;
      if (!tl) return;

      // Oscillating ambient temperature phase (faster cycles on Level 2+)
      const tempRate = this.levelIndex >= 1 ? 0.52 : 0.28;
      const tempWave = Math.sin(this.time * tempRate);
      this.tempPhase = tempWave >= 0 ? 'expansion' : 'contraction';
      this.tempWarning = Math.abs(tempWave) < 0.22;
      const isExpansion = this.tempPhase === 'expansion';
      const tempDriftMult = isExpansion ? 1.28 : 0.72;

      tl.windForce = (Math.sin(this.time * 1.15) * 0.42 + 0.14) * tempDriftMult;

      if (this.mode === 'playing') {
        if (this.keys.wind && this.keys.unwind && tl.thread > 0) {
          // Balanced dual-key tension hold: stabilizes the bobbin with a gentle wind-spin burst
          tl.vel *= 0.86;
          tl.spin += 12 * dt;
          tl.thread = Math.max(0, tl.thread - 10 * dt);
        } else if (this.keys.unwind && tl.thread > 0) {
          tl.vel += 1.45 * dt;
          tl.thread = Math.max(0, tl.thread - 22 * dt);
        } else if (this.keys.wind && tl.thread > 0) {
          tl.vel -= 1.65 * dt;
          tl.thread = Math.max(0, tl.thread - 14 * dt);
        } else {
          tl.vel += tl.windForce * 0.52 * dt;
        }

        if (tl.thread <= 0 && !this.goalLit) {
          this.triggerSpoolFailure();
          return;
        }
      } else {
        tl.vel += tl.windForce * 0.45 * dt;
      }

      tl.vel *= Math.pow(0.22, dt);
      tl.t += tl.vel * dt;

      if (tl.t <= 0) {
        tl.t = 0;
        tl.vel = Math.max(0, -tl.vel * 0.25);
      } else if (tl.t >= 1) {
        tl.t = 1;
        tl.vel = Math.min(0, -tl.vel * 0.25);
      }

      tl.spin += tl.vel * 16 * dt + tl.windForce * 1.2 * dt;
    }

    updatePlayer(dt) {
      const pl = this.player;
      if (pl.invuln > 0) pl.invuln = Math.max(0, pl.invuln - dt);
      if (pl.dashCooldown > 0) pl.dashCooldown = Math.max(0, pl.dashCooldown - dt);
      if (this.jumpBufferTimer > 0) this.jumpBufferTimer -= dt;
      if (this.dashBufferTimer > 0) this.dashBufferTimer -= dt;

      // Carry player with moving platform
      if (pl.onGround && pl.groundPlat && pl.groundPlat.kind === 'moving') {
        pl.x += pl.groundPlat.x - pl.groundPlat.prevX;
        pl.y += pl.groundPlat.y - pl.groundPlat.prevY;
      }

      const moveLeft = this.keys.left || this.touch.left;
      const moveRight = this.keys.right || this.touch.right;
      const inputX = (moveRight ? 1 : 0) - (moveLeft ? 1 : 0);

      if (inputX !== 0 && pl.dashTimer <= 0) {
        pl.facing = inputX;
      }

      // Freeze controls gently once lighthouse is lit
      const activeInput = this.goalLit ? 0 : inputX;

      // Trigger dash
      if (!this.goalLit && this.dashBufferTimer > 0 && pl.dashCooldown <= 0 && pl.dashTimer <= 0) {
        this.dashBufferTimer = 0;
        pl.dashTimer = PHYSICS.dashDuration;
        pl.dashCooldown = PHYSICS.dashCooldown;
        pl.dashDir = activeInput !== 0 ? activeInput : pl.facing;
        pl.vy = 0;
        pl.vx = pl.dashDir * PHYSICS.dashSpeed;
        pl.scaleX = 1.34;
        pl.scaleY = 0.74;
        this.audio.playDash();
        this.particles.spawnBurst(pl.x + pl.w * 0.5, pl.y + pl.h * 0.5, 10, {
          colors: ['#b8fff7', '#5de8df', '#ffffff'],
          speedMin: 40,
          speedMax: 160,
          sizeMin: 2.5,
          sizeMax: 5.5,
          gravity: 40,
        });
      }

      // Horizontal velocity
      if (pl.dashTimer > 0) {
        pl.dashTimer -= dt;
        pl.vx = pl.dashDir * PHYSICS.dashSpeed;
        pl.vy = 0;
        if (Math.random() < 0.75) {
          this.particles.spawnBurst(pl.x + pl.w * 0.5 - pl.dashDir * 14, pl.y + rand(8, 32), 1, {
            colors: ['#b6fff7', '#ffffff'],
            speedMin: 10,
            speedMax: 45,
            sizeMin: 2,
            sizeMax: 5,
            lifeMin: 0.16,
            lifeMax: 0.3,
            gravity: -40,
          });
        }
      } else {
        const accel = pl.onGround ? PHYSICS.accelGround : PHYSICS.accelAir;
        const decel = pl.onGround ? PHYSICS.decelGround : PHYSICS.decelAir;
        if (activeInput !== 0) {
          pl.vx += activeInput * accel * dt;
          pl.vx = clamp(pl.vx, -PHYSICS.runSpeed, PHYSICS.runSpeed);
        } else {
          const sign = Math.sign(pl.vx);
          const mag = Math.max(0, Math.abs(pl.vx) - decel * dt);
          pl.vx = sign * mag;
        }

        // Coyote timer
        if (pl.onGround) {
          pl.coyote = PHYSICS.coyoteTime;
          pl.jumpsLeft = 2;
        } else {
          pl.coyote = Math.max(0, pl.coyote - dt);
        }

        // Jump / Double Jump
        if (!this.goalLit && this.jumpBufferTimer > 0) {
          if (pl.coyote > 0) {
            pl.vy = PHYSICS.jumpVel;
            pl.onGround = false;
            pl.groundPlat = null;
            pl.coyote = 0;
            pl.jumpsLeft = 1;
            this.jumpBufferTimer = 0;
            pl.scaleX = 0.76;
            pl.scaleY = 1.28;
            this.audio.playJump();
            this.particles.spawnBurst(pl.x + pl.w * 0.5, pl.y + pl.h, 6, {
              colors: ['#e8fffd', '#a2f2e8'],
              speedMin: 40,
              speedMax: 120,
              angleMin: Math.PI * 1.15,
              angleMax: Math.PI * 1.85,
              sizeMin: 2,
              sizeMax: 4.5,
              gravity: 220,
            });
          } else if (pl.jumpsLeft > 0) {
            pl.vy = PHYSICS.doubleJumpVel;
            pl.jumpsLeft = 0;
            this.jumpBufferTimer = 0;
            pl.scaleX = 0.74;
            pl.scaleY = 1.3;
            pl.spinAngle = Math.PI * 2 * pl.facing;
            this.audio.playDoubleJump();
            this.particles.spawnRing(pl.x + pl.w * 0.5, pl.y + pl.h, 38, 'rgba(182, 255, 247, 0.92)', 0.3);
            this.particles.spawnBurst(pl.x + pl.w * 0.5, pl.y + pl.h, 8, {
              colors: ['#ffffff', '#7df9ee'],
              speedMin: 50,
              speedMax: 150,
              sizeMin: 2,
              sizeMax: 4.5,
              gravity: 160,
            });
          }
        }

        // Variable jump height cut
        if (this.jumpWasHeld && !this.keys.jump && pl.vy < -220) {
          pl.vy *= PHYSICS.jumpCut;
        }

        // Gravity
        pl.vy = Math.min(PHYSICS.maxFall, pl.vy + PHYSICS.gravity * dt);
      }

      this.jumpWasHeld = this.keys.jump;

      // Move X & resolve solid horizontal collisions
      pl.x += pl.vx * dt;
      pl.x = clamp(pl.x, 8, this.level.worldWidth - pl.w - 8);

      for (const p of this.platforms) {
        if (p.kind === 'bridge' || (p.kind === 'crumble' && p.crumbleState === 'gone')) continue;
        if (aabbOverlap(pl, p)) {
          if (pl.vx > 0) {
            pl.x = p.x - pl.w;
            pl.vx = 0;
          } else if (pl.vx < 0) {
            pl.x = p.x + p.w;
            pl.vx = 0;
          }
        }
      }

      // Move Y & resolve vertical collisions
      const prevBottom = pl.y + pl.h;
      const wasOnGround = pl.onGround;
      pl.onGround = false;
      pl.groundPlat = null;
      pl.y += pl.vy * dt;

      // Clamp vertical ceiling so high spring bounces stay cleanly in bounds
      if (pl.y < -60) {
        pl.y = -60;
        if (pl.vy < 0) pl.vy = 0;
      }

      for (const p of this.platforms) {
        if (p.kind === 'crumble' && p.crumbleState === 'gone') continue;
        if (!aabbOverlap(pl, p)) continue;

        const oneWay = p.kind === 'bridge' || p.kind === 'crumble' || p.kind === 'moving';
        if (oneWay) {
          if (pl.vy >= 0 && prevBottom <= p.prevY + 16) {
            pl.y = p.y - pl.h;
            pl.vy = 0;
            pl.onGround = true;
            pl.groundPlat = p;
            if (p.kind === 'crumble' && p.crumbleState === 'solid') {
              p.crumbleState = 'shaking';
              p.crumbleTimer = 0.58;
            }
          }
        } else {
          if (pl.vy >= 0 && prevBottom <= p.y + 20) {
            pl.y = p.y - pl.h;
            pl.vy = 0;
            pl.onGround = true;
            pl.groundPlat = p;
          } else if (pl.vy < 0 && pl.y >= p.y + p.h - 22) {
            pl.y = p.y + p.h;
            pl.vy = 0;
          } else if (pl.x + pl.w * 0.5 < p.x + p.w * 0.5) {
            pl.x = p.x - pl.w;
            pl.vx = Math.min(0, pl.vx);
          } else {
            pl.x = p.x + p.w;
            pl.vx = Math.max(0, pl.vx);
          }
        }
      }

      // Landing squash & sound
      if (!wasOnGround && pl.onGround) {
        pl.scaleX = 1.28;
        pl.scaleY = 0.74;
        this.audio.playLand();
        this.particles.spawnBurst(pl.x + pl.w * 0.5, pl.y + pl.h, 5, {
          colors: ['rgba(235,255,252,0.8)', 'rgba(170,225,220,0.6)'],
          speedMin: 25,
          speedMax: 85,
          angleMin: Math.PI * 1.05,
          angleMax: Math.PI * 1.95,
          sizeMin: 2,
          sizeMax: 4,
          lifeMin: 0.16,
          lifeMax: 0.3,
          gravity: 160,
        });
      }

      // Spring buoys
      for (const s of this.springs) {
        if (pl.vy >= 0 && aabbOverlap(pl, s)) {
          pl.y = s.y - pl.h;
          pl.vy = PHYSICS.springVel;
          pl.onGround = false;
          pl.jumpsLeft = 2;
          pl.dashCooldown = 0;
          pl.scaleX = 0.68;
          pl.scaleY = 1.38;
          s.compress = 1;
          this.audio.playSpring();
          this.shake(0.12, 4);
          this.particles.spawnRing(s.x + s.w * 0.5, s.y + 6, 48, 'rgba(255, 196, 224, 0.92)', 0.35);
          this.particles.spawnBurst(s.x + s.w * 0.5, s.y, 10, {
            colors: ['#ff9bc1', '#fff2b0', '#7df9ee'],
            speedMin: 80,
            speedMax: 240,
            angleMin: Math.PI * 1.15,
            angleMax: Math.PI * 1.85,
            sizeMin: 3,
            sizeMax: 5.5,
            gravity: 340,
          });
        }
      }

      // Urchin hazards
      for (const u of this.urchins) {
        const box = { x: u.x + 6, y: u.y + 6, w: 30, h: 18 };
        if (aabbOverlap(pl, box)) {
          this.hurtPlayer(false);
          break;
        }
      }

      // Moon Tide Eddy hazards (predictable animated swirl paths)
      if (this.eddies && this.eddies.length > 0) {
        const pcx = pl.x + pl.w * 0.5;
        const pcy = pl.y + pl.h * 0.5;
        for (const ed of this.eddies) {
          const ex = ed.cx + Math.sin(this.time * ed.speed + ed.phase) * ed.rx;
          const ey = ed.cy + Math.cos(this.time * ed.speed + ed.phase) * ed.ry;
          if (Math.hypot(pcx - ex, pcy - ey) < ed.r + 14) {
            this.hurtPlayer(false);
            break;
          }
        }
      }

      // Water splash (fall out)
      if (pl.y > WATER_Y + 28) {
        this.audio.playSplash();
        this.particles.spawnBurst(pl.x + pl.w * 0.5, WATER_Y, 22, {
          colors: ['#ffffff', '#c7fff9', '#5de8df'],
          speedMin: 110,
          speedMax: 340,
          angleMin: Math.PI * 1.1,
          angleMax: Math.PI * 1.9,
          sizeMin: 3,
          sizeMax: 7,
          lifeMin: 0.35,
          lifeMax: 0.72,
          gravity: 540,
        });
        this.particles.spawnRing(pl.x + pl.w * 0.5, WATER_Y, 64, 'rgba(235, 255, 252, 0.9)', 0.48);
        this.hurtPlayer(true);
      }

      // Expressive animations & state tracking
      pl.scaleX = lerp(pl.scaleX, 1, dt * 12);
      pl.scaleY = lerp(pl.scaleY, 1, dt * 12);
      pl.spinAngle = lerp(pl.spinAngle, 0, dt * 10);
      if (pl.onGround && Math.abs(pl.vx) > 18) {
        pl.animState = 'walk';
        pl.runCycle += Math.abs(pl.vx) * dt * 0.062;
        if (Math.random() < 0.14) {
          this.particles.spawnBurst(pl.x + pl.w * 0.5 - pl.facing * 8, pl.y + pl.h - 2, 1, {
            colors: ['rgba(235, 255, 252, 0.72)', 'rgba(255, 245, 200, 0.65)'],
            speedMin: 18,
            speedMax: 52,
            angleMin: Math.PI * 1.1,
            angleMax: Math.PI * 1.9,
            sizeMin: 1.8,
            sizeMax: 3.6,
            lifeMin: 0.2,
            lifeMax: 0.36,
            gravity: 110,
          });
        }
      } else if (pl.onGround) {
        pl.animState = 'idle';
        pl.runCycle = 0;
      } else if (pl.vy < -40) {
        pl.animState = 'jump';
      } else {
        pl.animState = 'fall';
      }
      pl.blinkTimer -= dt;
      if (pl.blinkTimer <= -0.13) pl.blinkTimer = rand(2.4, 5.2);

      this.updatePlayerScarf(dt);
    }

    updatePlayerScarf(dt) {
      const pl = this.player;
      const anchorX = pl.x + pl.w * 0.5 - pl.facing * 8;
      const anchorY = pl.y + 20;
      pl.scarf[0].x = anchorX;
      pl.scarf[0].y = anchorY;

      for (let i = 1; i < pl.scarf.length; i++) {
        const prev = pl.scarf[i - 1];
        const curr = pl.scarf[i];
        // Gentle sea breeze backward
        curr.x += (-pl.facing * 38 + Math.sin(this.time * 6 + i * 0.8) * 20) * dt;
        curr.y += (Math.cos(this.time * 5 + i * 0.7) * 16 + 10) * dt;

        const dx = curr.x - prev.x;
        const dy = curr.y - prev.y;
        const dist = Math.hypot(dx, dy) || 1;
        const seg = 5.5;
        if (dist > seg) {
          curr.x = prev.x + (dx / dist) * seg;
          curr.y = prev.y + (dy / dist) * seg;
        }
      }
    }

    updateEnemies(dt) {
      const pl = this.player;
      for (const e of this.enemies) {
        if (!e.alive) continue;

        if (e.kind === 'crab') {
          e.x += e.dir * e.speed * dt;
          if (e.x <= e.minX) {
            e.x = e.minX;
            e.dir = 1;
          } else if (e.x + e.w >= e.maxX) {
            e.x = e.maxX - e.w;
            e.dir = -1;
          }
          e.y = e.baseY - e.h;
        } else if (e.kind === 'gull') {
          e.x += e.dir * e.speed * dt;
          if (e.x <= e.minX) {
            e.x = e.minX;
            e.dir = 1;
          } else if (e.x + e.w >= e.maxX) {
            e.x = e.maxX - e.w;
            e.dir = -1;
          }
          e.y = e.baseY + Math.sin(this.time * 3.1 + e.phase) * e.amp;
        }

        // Player interaction
        if (!this.goalLit && aabbOverlap(pl, e)) {
          const plBottom = pl.y + pl.h;
          const stomp = pl.vy > 0 && plBottom - pl.vy * dt <= e.y + e.h * 0.52;
          if (stomp) {
            e.alive = false;
            pl.vy = PHYSICS.stompVel;
            pl.jumpsLeft = 2;
            pl.dashCooldown = 0;
            pl.scaleX = 1.24;
            pl.scaleY = 0.78;
            const bonus = e.kind === 'gull' ? 200 : 150;
            this.score += bonus;
            this.hitstop = PHYSICS.hitstopDuration;
            this.shake(0.14, 5);
            this.audio.playStomp();
            this.particles.spawnPopup(e.x + e.w * 0.5, e.y - 6, `+${bonus}`, '#ffe985');
            this.particles.spawnBurst(e.x + e.w * 0.5, e.y + e.h * 0.5, 14, {
              colors: e.kind === 'crab' ? ['#ff6b6b', '#ffba82', '#ffffff'] : ['#ffffff', '#a8d9ed', '#ffe099'],
              speedMin: 60,
              speedMax: 230,
              sizeMin: 3,
              sizeMax: 6,
              gravity: 400,
            });
          } else {
            this.hurtPlayer(false);
          }
        }
      }
    }

    updateCollectibles(dt) {
      const pl = this.player;
      const pcx = pl.x + pl.w * 0.5;
      const pcy = pl.y + pl.h * 0.5;

      for (const p of this.pearls) {
        if (p.collected) continue;
        const py = p.y + Math.sin(this.time * 3.4 + p.phase) * 5;
        if (Math.hypot(pcx - p.x, pcy - py) < 28) {
          p.collected = true;
          this.pearlsCollected++;
          const isShell = p.kind === 'shell';
          this.score += isShell ? 75 : 50;
          if (this.threadLine) {
            this.threadLine.thread = Math.min(this.threadLine.maxThread, this.threadLine.thread + (isShell ? 15 : 12));
          }
          if (isShell) {
            this.particles.spawnPopup(p.x, py - 10, '+75', '#ffd6b0');
            this.audio.playShell();
          } else {
            this.audio.playPearl();
          }
          this.particles.spawnBurst(p.x, py, 8, {
            colors: ['#ffffff', '#b8fff7', '#6be8df'],
            speedMin: 40,
            speedMax: 140,
            sizeMin: 2,
            sizeMax: 4.5,
            gravity: 60,
            shape: 'star',
          });
        }
      }

      for (const s of this.stars) {
        if (s.collected) continue;
        const sy = s.y + Math.sin(this.time * 2.6 + s.phase) * 7;
        if (Math.hypot(pcx - s.x, pcy - sy) < 34) {
          s.collected = true;
          this.starsCollected++;
          this.score += 500;
          this.audio.playStar();
          this.shake(0.14, 4);
          this.particles.spawnPopup(s.x, sy - 16, '★ +500', '#ffe985');
          this.particles.spawnRing(s.x, sy, 52, 'rgba(255, 224, 118, 0.95)', 0.42);
          this.particles.spawnBurst(s.x, sy, 18, {
            colors: ['#fff7b8', '#f4c85b', '#ff9b6e', '#ffffff'],
            speedMin: 60,
            speedMax: 240,
            sizeMin: 3,
            sizeMax: 6.5,
            gravity: 120,
            shape: 'star',
          });
        }
      }
    }

    updateCheckpoints(dt) {
      const pl = this.player;
      for (const c of this.checkpoints) {
        if (c.active) {
          c.pulse += dt * 3;
          continue;
        }
        const box = { x: c.x - 24, y: c.y - 84, w: 48, h: 84 };
        if (aabbOverlap(pl, box)) {
          c.active = true;
          this.checkpointPos = { x: c.x - 16, y: c.y - 52 };
          this.score += 100;
          this.audio.playCheckpoint();
          this.showBanner('Checkpoint', 'Lantern Lit', 1.6);
          this.particles.spawnPopup(c.x, c.y - 92, 'Saved!', '#ffe899');
          this.particles.spawnBurst(c.x, c.y - 68, 14, {
            colors: ['#fff5bd', '#f4c85b', '#ff946b'],
            speedMin: 50,
            speedMax: 180,
            sizeMin: 2.5,
            sizeMax: 5.5,
            gravity: 110,
            shape: 'star',
          });
        }
      }
    }

    updateGoal() {
      if (this.goalLit) return;
      const g = this.level.goal;
      const box = { x: g.x - 42, y: g.y - 165, w: 84, h: 165 };
      if (aabbOverlap(this.player, box)) {
        this.goalLit = true;
        this.goalTimer = 0;
        this.score += 1000;
        this.audio.playVictory();
        this.shake(0.22, 6);
        this.particles.spawnPopup(g.x, g.y - 190, 'BEACON LIT!', '#fff3a8');
        this.particles.spawnBurst(g.x, g.y - 135, 34, {
          colors: ['#fff5b8', '#f4c85b', '#ff7b7b', '#7df9ee', '#ffffff'],
          speedMin: 90,
          speedMax: 340,
          sizeMin: 3,
          sizeMax: 7,
          lifeMin: 0.5,
          lifeMax: 1.2,
          gravity: 230,
          shape: 'rect',
        });
      }
    }

    hurtPlayer(fellInWater) {
      if (this.goalLit) return;
      if (!fellInWater && this.player.invuln > 0) return;

      this.lives--;
      this.shake(0.24, 7);
      this.hitstop = PHYSICS.hitstopDuration;
      if (!fellInWater) this.audio.playHurt();

      if (this.lives <= 0) {
        this.mode = 'gameover';
        this.audio.playGameOver();
        if (this.score > this.save.bestScore) {
          this.save.bestScore = this.score;
          this.persistSave();
          this.updateFooterBest();
        }
        const eyebrow = this.ui.overlayGameOver.querySelector('.eyebrow');
        const title = this.ui.overlayGameOver.querySelector('.card-title');
        const desc = this.ui.overlayGameOver.querySelector('.card-desc');
        if (eyebrow) eyebrow.textContent = `${this.level.title} · Lost at Sea`;
        if (title) title.textContent = 'Bobbin Drifted Out';
        if (desc) desc.textContent = 'The tide claimed your last buoy. Ready for another voyage?';
        this.ui.overScore.textContent = this.score.toLocaleString();
        this.ui.overPearls.textContent = `${this.pearlsCollected}/${this.totalPearls}`;
        this.ui.overlayGameOver.classList.remove('is-hidden');
        return;
      }

      if (fellInWater) {
        this.resetPlayer(this.checkpointPos.x, this.checkpointPos.y);
        this.player.invuln = PHYSICS.invulnTime;
      } else {
        this.player.invuln = PHYSICS.invulnTime;
        this.player.vy = -420;
        this.player.vx = -this.player.facing * 240;
        this.player.scaleX = 1.26;
        this.player.scaleY = 0.78;
        this.particles.spawnBurst(this.player.x + this.player.w * 0.5, this.player.y + this.player.h * 0.5, 10, {
          colors: ['#ff8787', '#ffffff', '#ffd0a1'],
          speedMin: 60,
          speedMax: 190,
          sizeMin: 3,
          sizeMax: 5.5,
          gravity: 340,
        });
      }
    }

    completeStage() {
      this.mode = 'clear';
      const timeBonus = Math.max(0, Math.round((this.level.parTime - this.stageTime) * 12));
      this.score += timeBonus;

      // Unlock next stage & persist bests
      if (this.levelIndex + 1 < LEVELS.length) {
        this.save.unlocked = Math.max(this.save.unlocked, this.levelIndex + 2);
      }
      if (this.score > this.save.bestScore) {
        this.save.bestScore = this.score;
      }
      const prev = this.save.stages[this.level.id] || { stars: 0, bestScore: 0 };
      const earnedStars = Math.max(1, this.starsCollected);
      this.save.stages[this.level.id] = {
        stars: Math.max(prev.stars, earnedStars),
        bestScore: Math.max(prev.bestScore, this.score),
      };
      this.persistSave();
      this.updateFooterBest();

      const isLast = this.levelIndex === LEVELS.length - 1;
      this.ui.clearEyebrow.textContent = isLast ? 'Voyage Complete!' : 'Beacon Lit!';
      this.ui.clearTitle.textContent = isLast ? 'Master of the Halcyon' : `${this.level.title} Clear`;
      this.ui.clearScore.textContent = this.score.toLocaleString();
      this.ui.clearPearls.textContent = `${this.pearlsCollected}/${this.totalPearls}`;
      this.ui.clearTime.textContent = formatTime(this.stageTime);
      this.ui.btnClearNext.textContent = isLast ? 'Back to Menu' : 'Next Stage';

      this.ui.clearStars.innerHTML = [0, 1, 2]
        .map((i) => `<span class="big-star ${i < earnedStars ? 'is-earned' : ''}"></span>`)
        .join('');

      this.ui.overlayClear.classList.remove('is-hidden');
    }

    updateCamera(dt) {
      const lookAhead = this.player.facing * 85;
      const targetX = clamp(
        this.player.x + lookAhead - LOGIC_W * 0.42,
        0,
        this.level.worldWidth - LOGIC_W
      );
      this.camX = lerp(this.camX, targetX, Math.min(1, dt * 6.5));
    }

    shake(duration, mag) {
      this.shakeTimer = Math.max(this.shakeTimer, duration);
      this.shakeMag = Math.max(this.shakeMag, mag);
    }

    // -------------------------------------------------------------------------
    // HUD Sync
    // -------------------------------------------------------------------------
    updateHUD() {
      // Lives
      let livesHtml = '';
      for (let i = 0; i < this.maxLives; i++) {
        livesHtml += `<span class="life-buoy ${i >= this.lives ? 'is-lost' : ''}"></span>`;
      }
      if (this.ui.hudLives.innerHTML !== livesHtml) {
        this.ui.hudLives.innerHTML = livesHtml;
      }

      this.ui.hudPearls.textContent = `${this.pearlsCollected}/${this.totalPearls}`;
      this.ui.hudScore.textContent = this.score.toLocaleString();
      this.ui.hudTime.textContent = formatTime(this.stageTime);
      if (this.ui.hudLevelVal) {
        this.ui.hudLevelVal.textContent = String(this.levelIndex + 1);
      }

      const dashRatio = this.player.dashCooldown <= 0
        ? 1
        : 1 - this.player.dashCooldown / PHYSICS.dashCooldown;
      this.ui.hudDashFill.style.width = `${clamp(dashRatio * 100, 0, 100)}%`;

      if (this.threadLine && this.ui.hudThreadFill) {
        const pct = Math.round((this.threadLine.thread / this.threadLine.maxThread) * 100);
        this.ui.hudThreadFill.style.width = `${clamp(pct, 0, 100)}%`;
        this.ui.hudThreadFill.classList.toggle('is-low', pct <= 25);
        this.ui.hudThreadPct.textContent = `${pct}%`;
      }

      if (this.ui.hudTemp && this.ui.hudTempLabel) {
        const isContraction = this.tempPhase === 'contraction';
        this.ui.hudTemp.classList.toggle('is-contraction', isContraction);
        this.ui.hudTemp.classList.toggle('is-warning', Boolean(this.tempWarning));
        const base = isContraction ? 'CONTRACTION' : 'EXPANSION';
        this.ui.hudTempLabel.textContent = this.tempWarning ? `${base} !` : base;
      }

      const starSlots = this.ui.hudStars.querySelectorAll('.star-slot');
      starSlots.forEach((el, idx) => {
        el.classList.toggle('is-earned', idx < this.starsCollected);
      });
    }

    // -------------------------------------------------------------------------
    // Rendering Pipeline
    // -------------------------------------------------------------------------
    render() {
      const ctx = this.ctx;
      const th = this.theme;

      ctx.save();

      // Screen shake offset
      if (this.shakeTimer > 0) {
        const s = this.shakeMag * (this.shakeTimer / 0.2);
        ctx.translate(rand(-s, s), rand(-s, s));
      }

      // 1. Sky & Celestial Layers
      this.drawSky(ctx, th);
      this.drawClouds(ctx, th);
      this.drawBgGulls(ctx, th);

      // 2. Parallax Horizon Mountains, Distant Lighthouse & Sailboat
      this.drawParallaxMountains(ctx, th);
      this.drawHorizonSailboat(ctx, th);

      // 3. Distant Back Waves & Tidepool Underwater Floor
      this.drawWaveLayer(ctx, WATER_Y - 12, 9, 0.0085, 1.35, th.waterBack, false);
      this.drawWaveLayer(ctx, WATER_Y + 6, 11, 0.011, 1.8, th.waterMid, true, th.foam);
      this.drawTidepoolDetails(ctx, th);

      // 4. World Entities
      this.drawPlatforms(ctx, th);
      this.drawThreadLine(ctx);
      this.drawGoalLighthouse(ctx);
      this.drawCheckpoints(ctx);
      this.drawSprings(ctx);
      this.drawUrchins(ctx);
      this.drawEddies(ctx);
      this.drawCollectibles(ctx);
      this.drawEnemies(ctx);
      this.drawPlayer(ctx);
      this.particles.draw(ctx, this.camX);

      // 5. Foreground Translucent Waves & Floating Sea Motes
      this.drawWaveLayer(ctx, WATER_Y + 28, 12, 0.014, 2.35, hexToRgba(th.waterFront, 0.88), true, hexToRgba(th.foam, 0.55));
      this.drawWaveLayer(ctx, WATER_Y + 54, 9, 0.017, 2.8, hexToRgba(th.waterFront, 0.96), false);
      this.drawSeaMotes(ctx);

      ctx.restore();
    }

    drawSky(ctx, th) {
      const grad = ctx.createLinearGradient(0, 0, 0, WATER_Y);
      grad.addColorStop(0, th.skyTop);
      grad.addColorStop(0.54, th.skyMid);
      grad.addColorStop(1, th.skyHorizon);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, LOGIC_W, LOGIC_H);

      // Twilight stars
      if (th.starsVisible > 0) {
        for (const st of this.bgStars) {
          const twinkle = 0.5 + 0.5 * Math.sin(this.time * 2.2 + st.phase);
          ctx.fillStyle = `rgba(255, 250, 224, ${th.starsVisible * twinkle * 0.85})`;
          ctx.beginPath();
          ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Sun & halo
      const sx = LOGIC_W * th.sunPos.x - this.camX * 0.02;
      const sy = LOGIC_H * th.sunPos.y;
      const sr = th.sunPos.r;

      const halo = ctx.createRadialGradient(sx, sy, sr * 0.4, sx, sy, sr * 4.4);
      halo.addColorStop(0, th.sunGlow);
      halo.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sx, sy, sr * 4.4, 0, Math.PI * 2);
      ctx.fill();

      // Rotating volumetric god rays
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(this.time * 0.035);
      for (let i = 0; i < 8; i++) {
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = `rgba(255, 248, 214, ${th.rayAlpha})`;
        ctx.beginPath();
        ctx.moveTo(-18, sr * 0.5);
        ctx.lineTo(18, sr * 0.5);
        ctx.lineTo(68, 420);
        ctx.lineTo(-68, 420);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      ctx.fillStyle = th.sunColor;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();

      // Sun reflection shimmer on ocean horizon
      const reflGrad = ctx.createLinearGradient(sx, WATER_Y - 12, sx, LOGIC_H);
      reflGrad.addColorStop(0, 'rgba(255, 243, 194, 0.45)');
      reflGrad.addColorStop(1, 'rgba(255, 243, 194, 0)');
      ctx.fillStyle = reflGrad;
      for (let i = 0; i < 6; i++) {
        const wy = WATER_Y - 6 + i * 11;
        const ww = sr * (1.8 - i * 0.14) + Math.sin(this.time * 3 + i) * 14;
        ctx.fillRect(sx - ww * 0.5, wy, ww, 4);
      }
    }

    drawClouds(ctx, th) {
      for (const c of this.clouds) {
        const cx = ((c.x - this.camX * 0.08) % (LOGIC_W + 480) + (LOGIC_W + 480)) % (LOGIC_W + 480) - 240;
        const cy = c.y;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(c.scale, c.scale);

        // Soft underside shadow
        ctx.fillStyle = th.cloudShadow;
        ctx.beginPath();
        ctx.ellipse(0, 12, 58, 16, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp puffy cloud body
        ctx.fillStyle = th.cloudColor;
        ctx.beginPath();
        ctx.arc(-32, 4, 24, 0, Math.PI * 2);
        ctx.arc(-8, -10, 30, 0, Math.PI * 2);
        ctx.arc(22, -4, 26, 0, Math.PI * 2);
        ctx.arc(44, 6, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    drawBgGulls(ctx, th) {
      ctx.save();
      ctx.strokeStyle = th.starsVisible > 0.5 ? 'rgba(255, 224, 200, 0.65)' : 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (const g of this.bgGulls) {
        const x = ((g.x - this.camX * 0.1) % (LOGIC_W + 180) + (LOGIC_W + 180)) % (LOGIC_W + 180) - 90;
        const y = g.y + Math.sin(this.time * 1.5 + g.phase) * 8;
        const flap = Math.sin(this.time * 6.2 + g.phase) * 5;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(g.scale, g.scale);
        ctx.beginPath();
        ctx.moveTo(-14, flap);
        ctx.quadraticCurveTo(-6, -7, 0, 0);
        ctx.quadraticCurveTo(6, -7, 14, flap);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    drawParallaxMountains(ctx, th) {
      const drawRidge = (color, parallax, baseY, amp, freq, seed) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, LOGIC_H);
        const offset = this.camX * parallax;
        for (let x = 0; x <= LOGIC_W + 24; x += 24) {
          const wx = x + offset;
          const h =
            Math.sin(wx * freq + seed) * amp +
            Math.sin(wx * freq * 2.1 + seed * 1.7) * (amp * 0.42) +
            Math.cos(wx * freq * 0.52 + seed * 0.8) * (amp * 0.5);
          ctx.lineTo(x, baseY - Math.max(0, h + amp * 0.65));
        }
        ctx.lineTo(LOGIC_W, LOGIC_H);
        ctx.closePath();
        ctx.fill();
      };

      drawRidge(th.mountainFar, 0.12, WATER_Y - 12, 72, 0.0028, 1.4);
      drawRidge(th.mountainMid, 0.22, WATER_Y - 4, 56, 0.0042, 4.2);

      // Distant sea-stack silhouettes with tiny lighthouse (seamless wrap)
      const lhX = (((960 - this.camX * 0.22) % 1600) + 1600) % 1600 - 160;
      ctx.fillStyle = th.mountainNear;
      ctx.beginPath();
      ctx.ellipse(lhX, WATER_Y - 12, 74, 34, 0, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(lhX - 6, WATER_Y - 78, 12, 36);
      ctx.fillStyle = '#ffe99d';
      ctx.beginPath();
      ctx.arc(lhX, WATER_Y - 78, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    drawHorizonSailboat(ctx, th) {
      const bx = ((320 + this.time * 14 - this.camX * 0.18) % (LOGIC_W + 220) + (LOGIC_W + 220)) % (LOGIC_W + 220) - 110;
      const by = WATER_Y - 16 + Math.sin(this.time * 2.4) * 3;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(Math.sin(this.time * 2.1) * 0.04);
      // Hull
      ctx.fillStyle = '#2c4154';
      ctx.beginPath();
      ctx.moveTo(-22, 0);
      ctx.lineTo(24, 0);
      ctx.lineTo(16, 10);
      ctx.lineTo(-16, 10);
      ctx.closePath();
      ctx.fill();
      // Mast
      ctx.fillStyle = '#e6d3b8';
      ctx.fillRect(-1, -38, 2.5, 38);
      // Main sail
      ctx.fillStyle = th.starsVisible > 0.5 ? 'rgba(255, 224, 198, 0.85)' : 'rgba(255, 252, 245, 0.92)';
      ctx.beginPath();
      ctx.moveTo(2, -35);
      ctx.quadraticCurveTo(22, -18, 18, -4);
      ctx.lineTo(2, -4);
      ctx.closePath();
      ctx.fill();
      // Jib sail
      ctx.fillStyle = 'rgba(255, 118, 108, 0.85)';
      ctx.beginPath();
      ctx.moveTo(-2, -28);
      ctx.lineTo(-16, -4);
      ctx.lineTo(-2, -4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawWaveLayer(ctx, baseY, amp, freq, speed, color, withFoam = false, foamColor = '#e9fffc') {
      const offset = this.camX * (0.35 + (baseY - WATER_Y) * 0.008);
      ctx.beginPath();
      ctx.moveTo(0, LOGIC_H);
      for (let x = 0; x <= LOGIC_W + 20; x += 20) {
        const y =
          baseY +
          Math.sin((x + offset) * freq + this.time * speed) * amp +
          Math.cos((x + offset) * freq * 1.9 - this.time * speed * 0.7) * (amp * 0.35);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(LOGIC_W, LOGIC_H);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();

      if (withFoam) {
        ctx.save();
        ctx.strokeStyle = foamColor;
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let x = 0; x <= LOGIC_W + 20; x += 20) {
          const y =
            baseY +
            Math.sin((x + offset) * freq + this.time * speed) * amp +
            Math.cos((x + offset) * freq * 1.9 - this.time * speed * 0.7) * (amp * 0.35);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    drawSeaMotes(ctx) {
      ctx.save();
      for (const m of this.seaMotes) {
        ctx.fillStyle = `rgba(255, 252, 232, ${m.alpha})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawTidepoolDetails(ctx, th) {
      // Shimmering caustic light ribbons rippling across the tidepool water
      ctx.save();
      const causticColor = th.starsVisible > 0.5 ? 'rgba(130, 224, 255, 0.16)' : 'rgba(220, 255, 250, 0.24)';
      ctx.fillStyle = causticColor;
      for (let i = 0; i < 14; i++) {
        const cx = (((i * 120 + this.time * 18 - this.camX * 0.45) % (LOGIC_W + 160)) + (LOGIC_W + 160)) % (LOGIC_W + 160) - 80;
        const cy = WATER_Y + 18 + (i % 3) * 14 + Math.sin(this.time * 2.2 + i) * 3;
        const cw = 34 + Math.sin(this.time * 1.9 + i * 1.4) * 12;
        ctx.beginPath();
        ctx.ellipse(cx, cy, cw, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Gently swaying kelp fronds rising from the tidepool floor
      const kelpCount = 12;
      for (let i = 0; i < kelpCount; i++) {
        const kx = (((i * 145 + 40 - this.camX * 0.52) % (LOGIC_W + 180)) + (LOGIC_W + 180)) % (LOGIC_W + 180) - 90;
        const kh = 34 + (i % 3) * 14;
        const sway = Math.sin(this.time * 1.8 + i * 0.9) * 10;
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(24, 138, 122, 0.65)' : 'rgba(42, 168, 144, 0.58)';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(kx, LOGIC_H);
        ctx.quadraticCurveTo(kx + sway * 0.6, LOGIC_H - kh * 0.55, kx + sway, LOGIC_H - kh);
        ctx.stroke();
      }

      // Smooth rounded tidepool foreground stones peeking at the waterline
      for (let i = 0; i < 9; i++) {
        const rx = (((i * 185 + 25 - this.camX * 0.58) % (LOGIC_W + 220)) + (LOGIC_W + 220)) % (LOGIC_W + 220) - 110;
        const rw = 26 + (i % 3) * 14;
        const rh = 14 + (i % 2) * 8;
        const ry = WATER_Y + 26 + (i % 2) * 6;
        ctx.fillStyle = th.rockDark;
        ctx.beginPath();
        ctx.ellipse(rx, ry, rw, rh, 0, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.beginPath();
        ctx.ellipse(rx - rw * 0.2, ry - rh * 0.45, rw * 0.45, rh * 0.28, -0.15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawPlatforms(ctx, th) {
      for (const p of this.platforms) {
        if (p.x + p.w < this.camX - 80 || p.x > this.camX + LOGIC_W + 80) continue;
        if (p.kind === 'crumble' && p.crumbleState === 'gone' && p.dropOffset > 220) continue;

        let x = p.x - this.camX;
        let y = p.y + p.dropOffset;
        if (p.kind === 'crumble' && p.crumbleState === 'shaking') {
          x += rand(-3, 3);
        }

        ctx.save();
        ctx.globalAlpha = p.kind === 'crumble' && p.crumbleState === 'gone'
          ? Math.max(0, 1 - p.dropOffset / 180)
          : p.fadeAlpha;

        if (p.kind === 'rock') {
          // Limestone sea stack
          const bodyGrad = ctx.createLinearGradient(x, y, x, y + p.h);
          bodyGrad.addColorStop(0, th.rockBody);
          bodyGrad.addColorStop(1, th.rockDark);
          ctx.fillStyle = bodyGrad;
          ctx.beginPath();
          ctx.roundRect(x + 6, y + 10, p.w - 12, p.h, [18, 18, 0, 0]);
          ctx.fill();

          // Cliff strata lines
          ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
          for (let sy = 44; sy < p.h; sy += 38) {
            ctx.fillRect(x + 14, y + sy, p.w - 28, 6);
          }

          // Grassy / coral top cap
          ctx.fillStyle = th.rockTopDark;
          ctx.beginPath();
          ctx.roundRect(x, y + 8, p.w, 18, 10);
          ctx.fill();

          ctx.fillStyle = th.rockTop;
          ctx.beginPath();
          ctx.roundRect(x, y, p.w, 18, [12, 12, 6, 6]);
          ctx.fill();

          // Specular rim
          ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
          ctx.fillRect(x + 12, y + 2, p.w - 24, 3);

          // Cute swaying sea-grass tufts
          ctx.strokeStyle = th.rockTop;
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          for (let gx = 20; gx < p.w - 20; gx += 46) {
            const sway = Math.sin(this.time * 2.5 + (p.x + gx) * 0.05) * 3;
            ctx.beginPath();
            ctx.moveTo(x + gx, y + 2);
            ctx.quadraticCurveTo(x + gx + sway, y - 9, x + gx + sway * 1.4, y - 12);
            ctx.stroke();
          }

          // Tidepool barnacles & tiny coral starfish clinging to rock faces
          ctx.fillStyle = 'rgba(232, 240, 238, 0.65)';
          for (let bx = 26; bx < p.w - 26; bx += 68) {
            const by = y + 36 + ((p.x + bx) % 28);
            ctx.beginPath();
            ctx.arc(x + bx, by, 4.2, Math.PI, 0);
            ctx.arc(x + bx + 6, by + 2, 3.2, Math.PI, 0);
            ctx.fill();
          }
          if (p.w >= 180) {
            ctx.save();
            ctx.translate(x + p.w - 42, y + 54);
            ctx.rotate(0.28);
            ctx.fillStyle = '#ff8a75';
            drawStarPath(ctx, 0, 0, 5, 8.5, 4);
            ctx.fill();
            ctx.restore();
          }

          // Decorative coral fan & colorful tidepool shells on rock tops
          if (p.w >= 160) {
            // Small scalloped shell near left edge
            ctx.fillStyle = '#ffd6c4';
            ctx.beginPath();
            ctx.arc(x + 34, y + 1, 6, Math.PI, 0);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#c47c64';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x + 34, y + 1);
            ctx.lineTo(x + 31, y - 4);
            ctx.moveTo(x + 34, y + 1);
            ctx.lineTo(x + 37, y - 4);
            ctx.stroke();

            // Swaying coral sea-plant tuft on right side
            const plantSway = Math.sin(this.time * 2.2 + p.x * 0.03) * 3;
            ctx.strokeStyle = '#ff7e82';
            ctx.lineWidth = 3.2;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x + p.w - 30, y + 1);
            ctx.quadraticCurveTo(x + p.w - 34 + plantSway, y - 12, x + p.w - 38 + plantSway, y - 16);
            ctx.moveTo(x + p.w - 30, y + 1);
            ctx.quadraticCurveTo(x + p.w - 28 + plantSway * 0.8, y - 14, x + p.w - 26 + plantSway, y - 19);
            ctx.moveTo(x + p.w - 30, y + 1);
            ctx.quadraticCurveTo(x + p.w - 22 + plantSway, y - 10, x + p.w - 20 + plantSway, y - 13);
            ctx.stroke();
          }
          if (p.w >= 230) {
            // Tiny cream spiral shell
            ctx.fillStyle = '#fff1cf';
            ctx.beginPath();
            ctx.ellipse(x + p.w * 0.56, y - 2, 7, 4.5, -0.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#b58d52';
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }

          // Wet waterline foam sheen at the rock base
          const baseWaterY = WATER_Y - 12;
          if (y + p.h > baseWaterY && y < baseWaterY) {
            ctx.fillStyle = 'rgba(220, 255, 250, 0.42)';
            ctx.fillRect(x + 6, baseWaterY - 3, p.w - 12, 6);
          }
        } else if (p.kind === 'pier') {
          // Timber pilings into the ocean
          const pilingCount = Math.max(2, Math.floor(p.w / 95));
          for (let i = 0; i < pilingCount; i++) {
            const px = x + 22 + (i * (p.w - 58)) / Math.max(1, pilingCount - 1);
            const pilGrad = ctx.createLinearGradient(px, y, px + 18, y);
            pilGrad.addColorStop(0, '#5a3d28');
            pilGrad.addColorStop(0.5, '#8c6242');
            pilGrad.addColorStop(1, '#472f1e');
            ctx.fillStyle = pilGrad;
            ctx.fillRect(px, y + 14, 18, p.h + 40);

            // Wet waterline ring
            ctx.fillStyle = 'rgba(218, 255, 249, 0.45)';
            ctx.fillRect(px - 2, WATER_Y - 12, 22, 4);
          }

          // Cross brace beam
          ctx.fillStyle = '#5c3f28';
          ctx.fillRect(x + 6, y + 18, p.w - 12, 10);

          // Top boardwalk deck planks
          ctx.fillStyle = '#b9895e';
          ctx.beginPath();
          ctx.roundRect(x, y, p.w, 20, 6);
          ctx.fill();
          ctx.fillStyle = '#d9ae84';
          ctx.fillRect(x + 4, y + 2, p.w - 8, 5);

          // Plank dividers & nails
          ctx.strokeStyle = 'rgba(72, 46, 26, 0.45)';
          ctx.lineWidth = 2;
          for (let dx = 28; dx < p.w; dx += 28) {
            ctx.beginPath();
            ctx.moveTo(x + dx, y);
            ctx.lineTo(x + dx, y + 20);
            ctx.stroke();
          }
          ctx.fillStyle = '#473020';
          for (let dx = 14; dx < p.w; dx += 28) {
            ctx.fillRect(x + dx - 1.5, y + 11, 3, 3);
          }

          // Decorative harbor bollard & coiled rope on wide piers
          if (p.w >= 220) {
            const bx = x + p.w - 36;
            ctx.fillStyle = '#3d2c20';
            ctx.beginPath();
            ctx.roundRect(bx - 6, y - 16, 12, 16, [4, 4, 0, 0]);
            ctx.fill();
            ctx.fillStyle = '#634835';
            ctx.beginPath();
            ctx.ellipse(bx, y - 16, 7.5, 3, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#d4b483';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(bx - 6.5, y - 7);
            ctx.lineTo(bx + 6.5, y - 5);
            ctx.moveTo(bx - 6.5, y - 3);
            ctx.lineTo(bx + 6.5, y - 1);
            ctx.stroke();
          }
        } else if (p.kind === 'bridge') {
          // Thin one-way driftwood boardwalk with sagging rope
          ctx.strokeStyle = '#d4b483';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(x, y + 10);
          ctx.quadraticCurveTo(x + p.w * 0.5, y + 22, x + p.w, y + 10);
          ctx.stroke();

          ctx.fillStyle = '#c49364';
          ctx.beginPath();
          ctx.roundRect(x, y, p.w, p.h, 5);
          ctx.fill();
          ctx.fillStyle = '#e5be96';
          ctx.fillRect(x + 4, y + 2, p.w - 8, 4);

          ctx.strokeStyle = 'rgba(72, 46, 26, 0.45)';
          ctx.lineWidth = 2;
          for (let dx = 22; dx < p.w; dx += 22) {
            ctx.beginPath();
            ctx.moveTo(x + dx, y);
            ctx.lineTo(x + dx, y + p.h);
            ctx.stroke();
          }
        } else if (p.kind === 'moving') {
          // Buoy ferry raft
          // Pontoons
          const pontoon = (px) => {
            ctx.fillStyle = '#ff6b6b';
            ctx.beginPath();
            ctx.roundRect(px, y + 12, 42, 16, 8);
            ctx.fill();
            ctx.fillStyle = '#fff5ea';
            ctx.fillRect(px + 15, y + 12, 12, 16);
            ctx.strokeStyle = '#472525';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.roundRect(px, y + 12, 42, 16, 8);
            ctx.stroke();
          };
          pontoon(x + 12);
          pontoon(x + p.w - 54);

          // Deck
          ctx.fillStyle = '#b68052';
          ctx.beginPath();
          ctx.roundRect(x, y, p.w, 16, 5);
          ctx.fill();
          ctx.fillStyle = '#f2c897';
          ctx.fillRect(x + 6, y + 2, p.w - 12, 4);

          // Little brass corner bolts
          ctx.fillStyle = '#f4c85b';
          ctx.beginPath();
          ctx.arc(x + 10, y + 8, 2.6, 0, Math.PI * 2);
          ctx.arc(x + p.w - 10, y + 8, 2.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === 'crumble') {
          // Pale cracked driftwood planks
          ctx.fillStyle = '#b89b79';
          ctx.beginPath();
          ctx.roundRect(x, y, p.w, p.h, 5);
          ctx.fill();
          ctx.fillStyle = '#dec9ad';
          ctx.fillRect(x + 4, y + 2, p.w - 8, 4);

          // Crack zigzag lines
          ctx.strokeStyle = '#5c4632';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x + p.w * 0.34, y);
          ctx.lineTo(x + p.w * 0.38, y + 9);
          ctx.lineTo(x + p.w * 0.32, y + p.h);
          ctx.moveTo(x + p.w * 0.68, y);
          ctx.lineTo(x + p.w * 0.63, y + 10);
          ctx.lineTo(x + p.w * 0.71, y + p.h);
          ctx.stroke();

          // Rope lashings at ends
          ctx.fillStyle = '#755436';
          ctx.fillRect(x + 10, y - 1, 8, p.h + 2);
          ctx.fillRect(x + p.w - 18, y - 1, 8, p.h + 2);
        }

        ctx.restore();
      }
    }

    drawSprings(ctx) {
      for (const s of this.springs) {
        const x = s.x - this.camX;
        const y = s.y;
        const squash = s.compress * 9;

        // Brass base coil
        ctx.strokeStyle = '#f4c85b';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(x + 12, y + s.h);
        ctx.lineTo(x + 42, y + s.h - 4 + squash * 0.3);
        ctx.lineTo(x + 14, y + 6 + squash * 0.6);
        ctx.stroke();

        // Bouncy coral-pink buoy cap
        ctx.fillStyle = '#ff729f';
        ctx.beginPath();
        ctx.roundRect(x, y - 2 + squash, s.w, 13 - squash * 0.35, [10, 10, 4, 4]);
        ctx.fill();
        ctx.fillStyle = '#ffd6e6';
        ctx.beginPath();
        ctx.roundRect(x + 7, y + squash, s.w - 14, 4, 3);
        ctx.fill();

        // Upward chevron icon
        ctx.strokeStyle = '#fff5f9';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + s.w * 0.5 - 6, y + 7 + squash * 0.6);
        ctx.lineTo(x + s.w * 0.5, y + 2 + squash * 0.6);
        ctx.lineTo(x + s.w * 0.5 + 6, y + 7 + squash * 0.6);
        ctx.stroke();
      }
    }

    drawThreadLine(ctx) {
      const tl = this.threadLine;
      if (!tl) return;
      const ax = tl.a.x - this.camX;
      const ay = tl.a.y;
      const bx = tl.b.x - this.camX;
      const by = tl.b.y;
      if (bx < -100 || ax > LOGIC_W + 100) return;

      const tempSlackMult = this.tempPhase === 'contraction' ? 0.62 : 1.32;
      const slack = (12 + (1 - tl.thread / tl.maxThread) * 34) * tempSlackMult;
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5 + slack;

      const t = tl.t;
      const inv = 1 - t;
      const px = inv * inv * ax + 2 * inv * t * mx + t * t * bx;
      const py = inv * inv * ay + 2 * inv * t * my + t * t * by;

      ctx.save();
      ctx.strokeStyle = 'rgba(220, 255, 252, 0.35)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const wy = Math.min(ay, by) - 18 + i * 26;
        const wx = ax + (((this.time * (95 + i * 20) + i * 110) % (bx - ax)));
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + 24, wy + Math.sin(this.time * 4 + i) * 3);
        ctx.stroke();
      }

      // Dynamic wind ripple amplitude & multi-layer realistic 2D thread connecting A -> Bobbin -> B
      const ratio = tl.thread / tl.maxThread;
      const tension = this.keys.wind ? 1.4 : this.keys.unwind ? 0.55 : 0.9;
      const ripple = Math.sin(this.time * 9.5) * (3.5 + Math.abs(tl.vel) * 6) / tension;

      const drawRealisticStrand = (x1, y1, x2, y2, sag) => {
        const cx = (x1 + x2) * 0.5;
        const cy = (y1 + y2) * 0.5 + sag + ripple * 0.45;
        // Soft drop shadow for depth
        ctx.strokeStyle = 'rgba(6, 26, 40, 0.34)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(x1, y1 + 3);
        ctx.quadraticCurveTo(cx, cy + 3, x2, y2 + 3);
        ctx.stroke();
        // Warm outer hemp braid
        ctx.strokeStyle = '#d4a652';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cx, cy, x2, y2);
        ctx.stroke();
        // Twisted bright cotton core (warm gold during expansion, cool ice-aqua during contraction)
        ctx.strokeStyle = this.tempPhase === 'contraction' ? '#b6f7ff' : '#fff5cf';
        ctx.strokeStyle = '#fff5cf';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = -this.time * 24 * (tl.vel >= 0 ? 1 : -1) - tl.spin * 6;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cx, cy, x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);
      };

      drawRealisticStrand(ax, ay, px, py, slack * 0.48);
      drawRealisticStrand(px, py, bx, by, slack * 0.58);

      const drawAnchor = (x, y, label, wrapCount) => {
        ctx.fillStyle = '#334c5e';
        ctx.fillRect(x - 4.5, y, 9, 130);

        // Visible wound thread coils wrapping around the required anchor node
        ctx.strokeStyle = '#fff1b5';
        ctx.lineWidth = 2.6;
        for (let i = 0; i < wrapCount; i++) {
          const wy = y + 14 + i * 5;
          ctx.beginPath();
          ctx.ellipse(x, wy, 7.5, 2.2, 0.12, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = '#f4c85b';
        ctx.beginPath();
        ctx.arc(x, y, 9.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#755011';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = 'rgba(5, 28, 44, 0.8)';
        ctx.beginPath();
        ctx.roundRect(x - 16, y - 30, 32, 18, 9);
        ctx.fill();
        ctx.fillStyle = '#ffe899';
        ctx.font = '800 10px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, x, y - 17);
      };
      const wrapsA = Math.max(1, Math.round(ratio * 5));
      const wrapsB = Math.max(1, Math.round((1 - ratio) * 5));
      drawAnchor(ax, ay, 'Q', wrapsA);
      drawAnchor(bx, by, 'E', wrapsB);
      if (this.levelIndex >= 1) {
        const rx = (ax + bx) * 0.5;
        const ry = (ay + by) * 0.5 - 24;
        drawRealisticStrand(ax, ay, rx, ry, 8);
        drawRealisticStrand(rx, ry, bx, by, 8);
        drawAnchor(rx, ry, 'R', Math.max(1, Math.round(ratio * 4)));
      }

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(tl.spin);
      ctx.fillStyle = '#f4c85b';
      ctx.strokeStyle = '#6b470c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const spoolR = 4 + (tl.thread / tl.maxThread) * 6;
      ctx.fillStyle = '#7df9ee';
      ctx.beginPath();
      ctx.arc(0, 0, spoolR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#183242';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-9, 0);
      ctx.lineTo(9, 0);
      ctx.moveTo(0, -9);
      ctx.lineTo(0, 9);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    drawCheckpoints(ctx) {
      for (const c of this.checkpoints) {
        const x = c.x - this.camX;
        const y = c.y;

        // Post
        ctx.fillStyle = '#334c5e';
        ctx.fillRect(x - 4, y - 78, 8, 78);
        ctx.fillStyle = '#f4c85b';
        ctx.fillRect(x - 9, y - 10, 18, 10);

        // Pennant flag
        const wave = Math.sin(this.time * 5 + c.x) * 4;
        ctx.fillStyle = c.active ? '#f4c85b' : '#7ea8ba';
        ctx.beginPath();
        ctx.moveTo(x + 4, y - 74);
        ctx.lineTo(x + 34, y - 66 + wave);
        ctx.lineTo(x + 4, y - 56);
        ctx.closePath();
        ctx.fill();

        // Lantern glow when active
        if (c.active) {
          const glowR = 34 + Math.sin(c.pulse) * 6;
          const g = ctx.createRadialGradient(x, y - 78, 4, x, y - 78, glowR);
          g.addColorStop(0, 'rgba(255, 232, 138, 0.9)');
          g.addColorStop(1, 'rgba(255, 210, 100, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y - 78, glowR, 0, Math.PI * 2);
          ctx.fill();
        }

        // Lantern glass orb
        ctx.fillStyle = c.active ? '#fff3a8' : '#789ba8';
        ctx.beginPath();
        ctx.arc(x, y - 78, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#203542';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    drawEddies(ctx) {
      if (!this.eddies || this.eddies.length === 0) return;
      ctx.save();
      for (const ed of this.eddies) {
        const cx = ed.cx - this.camX;
        if (cx + ed.rx < -80 || cx - ed.rx > LOGIC_W + 80) continue;

        // Subtle dashed path indicator so players can read the predictable route
        ctx.strokeStyle = 'rgba(130, 224, 255, 0.24)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.ellipse(cx, ed.cy, Math.max(4, ed.rx), Math.max(4, ed.ry), 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const ex = cx + Math.sin(this.time * ed.speed + ed.phase) * ed.rx;
        const ey = ed.cy + Math.cos(this.time * ed.speed + ed.phase) * ed.ry;

        // Outer glowing moonlit aura
        const glow = ctx.createRadialGradient(ex, ey, 4, ex, ey, ed.r * 1.65);
        glow.addColorStop(0, 'rgba(92, 224, 255, 0.55)');
        glow.addColorStop(0.6, 'rgba(42, 118, 196, 0.28)');
        glow.addColorStop(1, 'rgba(12, 34, 68, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(ex, ey, ed.r * 1.65, 0, Math.PI * 2);
        ctx.fill();

        // Swirling spiral rings
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(this.time * 4.8 + ed.phase);
        ctx.strokeStyle = '#9ef2ff';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        for (let i = 0; i < 3; i++) {
          ctx.rotate((Math.PI * 2) / 3);
          ctx.beginPath();
          ctx.arc(0, 0, ed.r * 0.78, 0, Math.PI * 0.85);
          ctx.stroke();
        }
        ctx.fillStyle = '#183f6e';
        ctx.beginPath();
        ctx.arc(0, 0, ed.r * 0.36, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e6fbff';
        ctx.beginPath();
        ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    drawUrchins(ctx) {
      for (const u of this.urchins) {
        const x = u.x - this.camX + 21;
        const y = u.y + 18;
        const pulse = 1 + Math.sin(this.time * 5 + u.phase) * 0.08;

        ctx.save();
        ctx.translate(x, y);
        ctx.scale(pulse, pulse);

        // Spikes
        ctx.fillStyle = '#4e1f4d';
        for (let i = 0; i <= 6; i++) {
          const a = Math.PI + (i / 6) * Math.PI;
          const sx = Math.cos(a) * 23;
          const sy = Math.sin(a) * 21;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a - 0.16) * 10, Math.sin(a - 0.16) * 10);
          ctx.lineTo(sx, sy);
          ctx.lineTo(Math.cos(a + 0.16) * 10, Math.sin(a + 0.16) * 10);
          ctx.closePath();
          ctx.fill();
        }

        // Core body
        ctx.fillStyle = '#7e2a66';
        ctx.beginPath();
        ctx.arc(0, 0, 12, Math.PI, 0);
        ctx.closePath();
        ctx.fill();

        // Warning coral tips
        ctx.fillStyle = '#ff6b8a';
        ctx.beginPath();
        ctx.arc(-4, -5, 2.2, 0, Math.PI * 2);
        ctx.arc(4, -5, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    drawCollectibles(ctx) {
      // Pearls & Collectible Tidepool Shells
      for (const p of this.pearls) {
        if (p.collected) continue;
        const x = p.x - this.camX;
        if (x < -40 || x > LOGIC_W + 40) continue;
        const y = p.y + Math.sin(this.time * 3.4 + p.phase) * 5;

        if (p.kind === 'shell') {
          const sGlow = ctx.createRadialGradient(x, y, 2, x, y, 22);
          sGlow.addColorStop(0, 'rgba(255, 210, 170, 0.65)');
          sGlow.addColorStop(1, 'rgba(255, 210, 170, 0)');
          ctx.fillStyle = sGlow;
          ctx.beginPath();
          ctx.arc(x, y, 22, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#ffd2b3';
          ctx.strokeStyle = '#c46c52';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(x, y + 3, 11, Math.PI, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x, y + 3);
          ctx.lineTo(x - 5, y - 6);
          ctx.moveTo(x, y + 3);
          ctx.lineTo(x + 5, y - 6);
          ctx.stroke();
          continue;
        }

        // Soft aura
        const glow = ctx.createRadialGradient(x, y, 2, x, y, 20);
        glow.addColorStop(0, 'rgba(182, 255, 249, 0.65)');
        glow.addColorStop(1, 'rgba(182, 255, 249, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, 20, 0, Math.PI * 2);
        ctx.fill();

        // Iridescent pearl body
        const grad = ctx.createRadialGradient(x - 3, y - 4, 1, x, y, 10);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.55, '#d6fffb');
        grad.addColorStop(1, '#58cfd4');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fill();

        // Subtle rim & glint
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x - 3.5, y - 3.5, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Golden Compass Stars
      for (const s of this.stars) {
        if (s.collected) continue;
        const x = s.x - this.camX;
        if (x < -50 || x > LOGIC_W + 50) continue;
        const y = s.y + Math.sin(this.time * 2.6 + s.phase) * 7;

        const glow = ctx.createRadialGradient(x, y, 4, x, y, 36);
        glow.addColorStop(0, 'rgba(255, 224, 118, 0.8)');
        glow.addColorStop(1, 'rgba(255, 200, 75, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x, y, 36, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.sin(this.time * 1.8 + s.phase) * 0.25);

        ctx.fillStyle = '#f4c85b';
        drawStarPath(ctx, 0, 0, 5, 20, 9);
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#996215';
        ctx.stroke();

        ctx.fillStyle = '#fff8cf';
        drawStarPath(ctx, 0, 0, 5, 11, 5);
        ctx.fill();
        ctx.restore();
      }
    }

    drawEnemies(ctx) {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const x = e.x - this.camX;
        if (x < -60 || x > LOGIC_W + 60) continue;

        if (e.kind === 'crab') {
          const cx = x + e.w * 0.5;
          const cy = e.y + e.h;
          const step = Math.sin(this.time * 16 + e.phase) * 3;

          // Scuttling legs
          ctx.strokeStyle = '#b83c3c';
          ctx.lineWidth = 3;
          ctx.lineCap = 'round';
          for (let i = -1; i <= 1; i += 2) {
            ctx.beginPath();
            ctx.moveTo(cx + i * 10, cy - 8);
            ctx.lineTo(cx + i * 18, cy - 2 + (i > 0 ? step : -step));
            ctx.moveTo(cx + i * 13, cy - 12);
            ctx.lineTo(cx + i * 22, cy - 6 + (i > 0 ? -step : step));
            ctx.stroke();
          }

          // Raised claws
          ctx.fillStyle = '#ff6259';
          ctx.beginPath();
          ctx.arc(cx - 18, cy - 16 - Math.abs(step) * 0.4, 6, 0, Math.PI * 2);
          ctx.arc(cx + 18, cy - 16 - Math.abs(step) * 0.4, 6, 0, Math.PI * 2);
          ctx.fill();

          // Shell dome
          const grad = ctx.createRadialGradient(cx - 4, cy - 20, 2, cx, cy - 12, 20);
          grad.addColorStop(0, '#ff8f75');
          grad.addColorStop(1, '#d13d43');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(cx, cy - 12, 18, 13, 0, Math.PI, 0);
          ctx.closePath();
          ctx.fill();

          // Cute stern eyes
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(cx - 6, cy - 24, 4, 0, Math.PI * 2);
          ctx.arc(cx + 6, cy - 24, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#141e26';
          ctx.beginPath();
          ctx.arc(cx - 6 + e.dir * 1.2, cy - 24, 2, 0, Math.PI * 2);
          ctx.arc(cx + 6 + e.dir * 1.2, cy - 24, 2, 0, Math.PI * 2);
          ctx.fill();
        } else if (e.kind === 'gull') {
          const cx = x + e.w * 0.5;
          const cy = e.y + e.h * 0.5;
          const flap = Math.sin(this.time * 10 + e.phase) * 11;

          ctx.save();
          ctx.translate(cx, cy);
          ctx.scale(e.dir, 1);

          // Wings
          ctx.fillStyle = '#d9ecf2';
          ctx.strokeStyle = '#335266';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(-4, -2);
          ctx.quadraticCurveTo(-18, -18 + flap, -22, -4 + flap);
          ctx.quadraticCurveTo(-12, 2, -2, 4);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Body
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.ellipse(0, 2, 18, 10, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Yellow beak
          ctx.fillStyle = '#f4c85b';
          ctx.beginPath();
          ctx.moveTo(16, 0);
          ctx.lineTo(26, 3);
          ctx.lineTo(16, 6);
          ctx.closePath();
          ctx.fill();

          // Cheeky eye
          ctx.fillStyle = '#12222d';
          ctx.beginPath();
          ctx.arc(10, -1, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    drawGoalLighthouse(ctx) {
      const g = this.level.goal;
      const x = g.x - this.camX;
      const y = g.y;
      if (x < -220 || x > LOGIC_W + 220) return;

      // Sweeping beacon beam
      const beamAlpha = this.goalLit ? 0.52 : 0.16;
      const sweep = Math.sin(this.time * (this.goalLit ? 3.5 : 1.1)) * 0.28;
      ctx.save();
      ctx.translate(x, y - 140);
      ctx.rotate(sweep);
      const beamGrad = ctx.createLinearGradient(0, 0, 260, 0);
      beamGrad.addColorStop(0, `rgba(255, 244, 175, ${beamAlpha})`);
      beamGrad.addColorStop(1, 'rgba(255, 244, 175, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.lineTo(270, -76);
      ctx.lineTo(270, 76);
      ctx.lineTo(0, 12);
      ctx.closePath();
      ctx.fill();

      ctx.rotate(Math.PI);
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.lineTo(270, -76);
      ctx.lineTo(270, 76);
      ctx.lineTo(0, 12);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Stone plinth
      ctx.fillStyle = '#6c7c85';
      ctx.beginPath();
      ctx.roundRect(x - 42, y - 16, 84, 16, [8, 8, 0, 0]);
      ctx.fill();

      // Tapered striped tower
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x - 32, y - 16);
      ctx.lineTo(x + 32, y - 16);
      ctx.lineTo(x + 20, y - 122);
      ctx.lineTo(x - 20, y - 122);
      ctx.closePath();
      ctx.fillStyle = '#faf5ea';
      ctx.fill();
      ctx.clip();

      // Coral red bands
      ctx.fillStyle = '#eb5d5d';
      ctx.fillRect(x - 40, y - 48, 80, 22);
      ctx.fillRect(x - 40, y - 92, 80, 22);
      ctx.restore();

      // Wooden arched door
      ctx.fillStyle = '#6b472b';
      ctx.beginPath();
      ctx.roundRect(x - 10, y - 40, 20, 24, [10, 10, 0, 0]);
      ctx.fill();

      // Brass balcony rail
      ctx.fillStyle = '#253947';
      ctx.fillRect(x - 27, y - 128, 54, 8);
      ctx.fillStyle = '#f4c85b';
      ctx.fillRect(x - 27, y - 130, 54, 3);

      // Lantern room glass
      const orbColor = this.goalLit ? '#fff9c4' : '#ffe29c';
      const glowR = this.goalLit ? 58 : 26;
      const gOrb = ctx.createRadialGradient(x, y - 142, 4, x, y - 142, glowR);
      gOrb.addColorStop(0, 'rgba(255, 243, 176, 0.95)');
      gOrb.addColorStop(1, 'rgba(255, 220, 110, 0)');
      ctx.fillStyle = gOrb;
      ctx.beginPath();
      ctx.arc(x, y - 142, glowR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = orbColor;
      ctx.fillRect(x - 14, y - 154, 28, 24);
      ctx.strokeStyle = '#243745';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x - 14, y - 154, 28, 24);

      // Dome roof & spire
      ctx.fillStyle = '#d94d52';
      ctx.beginPath();
      ctx.arc(x, y - 154, 18, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f4c85b';
      ctx.beginPath();
      ctx.arc(x, y - 175, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    drawPlayer(ctx) {
      const pl = this.player;
      if (pl.invuln > 0 && Math.floor(pl.invuln * 14) % 2 === 0) return;

      const x = pl.x - this.camX;
      const y = pl.y;
      const cx = x + pl.w * 0.5;
      const cy = y + pl.h * 0.5;

      // Ground drop shadow
      if (pl.onGround) {
        ctx.fillStyle = 'rgba(4, 24, 38, 0.28)';
        ctx.beginPath();
        ctx.ellipse(cx, y + pl.h + 1, 17 * pl.scaleX, 4.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      const state = pl.animState || (pl.onGround ? (Math.abs(pl.vx) > 18 ? 'walk' : 'idle') : pl.vy < -40 ? 'jump' : 'fall');
      const idleBob = state === 'idle' ? Math.sin(this.time * 3.8) * 1.6 : 0;
      const walkBounce = state === 'walk' ? -Math.abs(Math.sin(pl.runCycle)) * 4.5 : 0;

      // Trailing sea-breeze scarf ribbon
      ctx.save();
      ctx.strokeStyle = '#f4c85b';
      ctx.lineWidth = 6.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pl.scarf.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x - this.camX, pt.y + idleBob * 0.4);
        else ctx.lineTo(pt.x - this.camX, pt.y + (state === 'fall' ? -idx * 1.8 : 0));
      });
      ctx.stroke();
      ctx.strokeStyle = '#fff5bd';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();

      // Bobbin body transform
      ctx.save();
      ctx.translate(cx, y + pl.h + walkBounce);
      const tilt =
        state === 'walk'
          ? clamp(pl.vx / PHYSICS.runSpeed, -1, 1) * 0.16
          : state === 'fall'
            ? clamp(pl.vx / PHYSICS.runSpeed, -1, 1) * 0.08
            : clamp(pl.vx / PHYSICS.runSpeed, -1, 1) * 0.12;
      ctx.rotate(tilt + pl.spinAngle);
      ctx.scale(pl.scaleX, pl.scaleY);

      // Animated little cartoon arms / fins
      let leftArmY = -20 + idleBob;
      let rightArmY = -20 + idleBob;
      let armAngleL = -0.35 + Math.sin(this.time * 3.8) * 0.14;
      let armAngleR = 0.35 - Math.sin(this.time * 3.8) * 0.14;
      if (state === 'walk') {
        const swing = Math.sin(pl.runCycle) * 0.7;
        armAngleL = -0.25 + swing;
        armAngleR = 0.25 + swing;
      } else if (state === 'jump') {
        armAngleL = -1.15;
        armAngleR = 1.15;
        leftArmY = -25;
        rightArmY = -25;
      } else if (state === 'fall') {
        armAngleL = -1.35 + Math.sin(this.time * 16) * 0.18;
        armAngleR = 1.35 - Math.sin(this.time * 16) * 0.18;
        leftArmY = -26;
        rightArmY = -26;
      }

      const drawArm = (ax, ay, rot) => {
        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(rot);
        ctx.fillStyle = '#f8f5ec';
        ctx.strokeStyle = '#183242';
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.roundRect(-4.5, -3.5, 9, 13, 4.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ff6b6b';
        ctx.beginPath();
        ctx.arc(0, 8, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      };
      drawArm(-16, leftArmY, armAngleL);
      drawArm(16, rightArmY, armAngleR);

      // Springy cartoon diving boots
      const stride = state === 'walk' ? Math.sin(pl.runCycle) * 6.5 : 0;
      const footLiftL = state === 'walk' ? Math.max(0, -Math.cos(pl.runCycle)) * 4.5 : state === 'jump' ? 3 : 0;
      const footLiftR = state === 'walk' ? Math.max(0, Math.cos(pl.runCycle)) * 4.5 : state === 'jump' ? 5 : 0;
      const fallSpread = state === 'fall' ? 3.5 : 0;

      ctx.fillStyle = '#1d4c63';
      ctx.strokeStyle = '#122938';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-12.5 + stride * 0.65 - fallSpread, -7.5 - footLiftL, 11.5, 7.5, 4);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(1 - stride * 0.65 + fallSpread, -7.5 - footLiftR, 11.5, 7.5, 4);
      ctx.fill();
      ctx.stroke();

      // Cute brass boot buckles
      ctx.fillStyle = '#f4c85b';
      ctx.fillRect(-9 + stride * 0.65 - fallSpread, -5 - footLiftL, 4, 2.5);
      ctx.fillRect(4.5 - stride * 0.65 + fallSpread, -5 - footLiftR, 4, 2.5);

      // Rounded Bobbin Hull (bottom cream + top coral enamel + bright cartoon highlight)
      ctx.save();
      ctx.translate(0, idleBob);
      ctx.beginPath();
      ctx.ellipse(0, -21, 17, 16.8, 0, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = '#fff9ee';
      ctx.fillRect(-19, -22, 38, 22);
      ctx.fillStyle = '#ff6363';
      ctx.fillRect(-19, -40, 38, 19);

      // Cartoon top shine & side coral shade
      ctx.fillStyle = '#ff8a80';
      ctx.beginPath();
      ctx.ellipse(-3, -32, 11, 5.5, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath();
      ctx.ellipse(-6.5, -31.5, 5.5, 2.8, -0.42, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Hull outline
      ctx.strokeStyle = '#183242';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, -21 + idleBob, 17, 16.8, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Brass center collar belt & rivets
      ctx.fillStyle = '#f4c85b';
      ctx.strokeStyle = '#755011';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-18, -24 + idleBob, 36, 6.8, 3.4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff3b8';
      ctx.beginPath();
      ctx.arc(-10, -20.6 + idleBob, 1.4, 0, Math.PI * 2);
      ctx.arc(0, -20.6 + idleBob, 1.4, 0, Math.PI * 2);
      ctx.arc(10, -20.6 + idleBob, 1.4, 0, Math.PI * 2);
      ctx.fill();

      // Buoy antenna knob on top (bobs gently)
      ctx.fillStyle = '#f4c85b';
      ctx.fillRect(-2, -43 + idleBob, 4, 6);
      ctx.fillStyle = '#fff6c2';
      ctx.beginPath();
      ctx.arc(0, -44 + idleBob, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#755011';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Expressive glowing visor face & rosy cartoon cheeks
      const eyeOffsetX = pl.facing * 4.2;
      const isBlinking = pl.blinkTimer < 0;
      const visorY = -32.8 + idleBob + (state === 'jump' ? -1 : state === 'fall' ? 1 : 0);

      ctx.fillStyle = '#0c2938';
      ctx.beginPath();
      ctx.roundRect(eyeOffsetX - 10.5, visorY, 21, 10.5, 5.2);
      ctx.fill();

      // Rosy cheeks
      ctx.fillStyle = 'rgba(255, 130, 145, 0.52)';
      ctx.beginPath();
      ctx.ellipse(eyeOffsetX - 8, visorY + 8.5, 2.8, 1.6, 0, 0, Math.PI * 2);
      ctx.ellipse(eyeOffsetX + 8, visorY + 8.5, 2.8, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();

      if (isBlinking && state === 'idle') {
        ctx.strokeStyle = '#9efffa';
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(eyeOffsetX - 6.8, visorY + 5.2);
        ctx.lineTo(eyeOffsetX - 2, visorY + 5.2);
        ctx.moveTo(eyeOffsetX + 2, visorY + 5.2);
        ctx.lineTo(eyeOffsetX + 6.8, visorY + 5.2);
        ctx.stroke();
      } else {
        const eyeRx = state === 'fall' ? 3.2 : 2.9;
        const eyeRy = state === 'jump' ? 3.4 : state === 'fall' ? 3.6 : pl.dashTimer > 0 ? 2.1 : 2.8;
        ctx.fillStyle = '#9efffa';
        ctx.beginPath();
        ctx.ellipse(eyeOffsetX - 4.4, visorY + 5.2, eyeRx, eyeRy, 0, 0, Math.PI * 2);
        ctx.ellipse(eyeOffsetX + 4.4, visorY + 5.2, eyeRx, eyeRy, 0, 0, Math.PI * 2);
        ctx.fill();
        // Cute sparkling eye glint
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(eyeOffsetX - 5.2, visorY + 4.2, 1.1, 0, Math.PI * 2);
        ctx.arc(eyeOffsetX + 3.6, visorY + 4.2, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle dash glow aura
      if (pl.dashTimer > 0) {
        ctx.strokeStyle = 'rgba(130, 255, 245, 0.85)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, -21 + idleBob, 23, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  // Boot the game cleanly when DOM is ready
  window.addEventListener('DOMContentLoaded', () => {
    window.halcyonBobbin = new HalcyonBobbinGame();
  });
})();

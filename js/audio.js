// All sound is synthesised with the Web Audio API — no audio files to download.

let ctx = null;
let sfxBus = null;
let musicBus = null;
let noiseBuf = null;
let sfxOn = true;
let musicOn = true;
let musicTimer = null;
let step = 0;
let nextTime = 0;

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

/** iPhone or iPad (an iPad can call itself a Mac, hence the touch check). */
const IS_IOS = typeof navigator !== 'undefined'
  && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

// Set when the page comes back from the background: the audio may need waking even if it
// claims to be running.
let stale = false;

/** A one-sample silent sound. Some versions of iOS only open the output once something plays. */
function blip() {
  try {
    const s = ctx.createBufferSource();
    s.buffer = ctx.createBuffer(1, 1, 22050);
    s.connect(ctx.destination);
    s.start(0);
  } catch { /* nothing to open */ }
}

/**
 * Get sound flowing. Browsers only allow this from inside a tap, click or key press, so it is
 * called on every one of those; when everything is already fine it does nothing.
 *
 * There are three ways to be silent:
 *  - 'suspended': never started yet, or we paused it while the page was hidden
 *  - 'interrupted': iOS took the audio away (screen locked, app switched, a phone call) and
 *    did not give it back
 *  - 'running' but mute: after a spell in the background iOS sometimes reports running while
 *    producing nothing; stopping and restarting from inside a tap reopens the output
 */
function wake() {
  if (ctx.state !== 'running') {
    ctx.resume().catch(() => {});
    blip();
  } else if (stale && IS_IOS) {
    ctx.suspend().catch(() => {});
    ctx.resume().catch(() => {});
    blip();
  }
  stale = false;
}

export function initAudio() {
  if (ctx) { wake(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  const master = ctx.createDynamicsCompressor();
  master.threshold.value = -14;
  master.ratio.value = 6;
  master.connect(ctx.destination);
  sfxBus = ctx.createGain();
  sfxBus.gain.value = sfxOn ? 0.9 : 0;
  sfxBus.connect(master);
  musicBus = ctx.createGain();
  musicBus.gain.value = musicOn ? 0.5 : 0;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3800;
  musicBus.connect(lp);
  lp.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  if (musicOn) startMusic();
  if (wantAmbience) setAmbience(wantAmbience);
  wake();
}

// Weather you can hear: a soft bed of rain or wind under the game, part of the sound effects.
let ambience = null;
let wantAmbience = null;

export function setAmbience(kind) {
  wantAmbience = kind || null;
  if (!ctx) return; // picked up when audio starts
  if (ambience && ambience.kind === wantAmbience) return;
  if (ambience) {
    const old = ambience;
    ambience = null;
    old.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
    setTimeout(() => { try { old.src.stop(); if (old.lfo) old.lfo.stop(); } catch { /* already stopped */ } }, 900);
  }
  if (!wantAmbience) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const shape = ctx.createBiquadFilter();
  const soften = ctx.createBiquadFilter();
  soften.type = 'lowpass';
  const gain = ctx.createGain();
  gain.gain.value = 0;
  let lfo = null;
  let level;
  if (wantAmbience === 'wind') {
    // A band of noise whose pitch wanders, like wind round a corner.
    shape.type = 'bandpass';
    shape.frequency.value = 430;
    shape.Q.value = 0.8;
    soften.frequency.value = 1800;
    lfo = ctx.createOscillator();
    lfo.frequency.value = 0.19;
    const depth = ctx.createGain();
    depth.gain.value = 230;
    lfo.connect(depth);
    depth.connect(shape.frequency);
    lfo.start();
    level = 0.11;
  } else {
    shape.type = 'highpass';
    shape.frequency.value = wantAmbience === 'storm' ? 800 : 1400;
    soften.frequency.value = wantAmbience === 'storm' ? 8000 : 6500;
    level = wantAmbience === 'storm' ? 0.05 : 0.03; // kept well under the music
  }
  src.connect(shape);
  shape.connect(soften);
  soften.connect(gain);
  gain.connect(sfxBus);
  src.start();
  gain.gain.setTargetAtTime(level, ctx.currentTime, 0.5);
  ambience = { kind: wantAmbience, src, gain, lfo };
}

export function setSfx(on) {
  sfxOn = on;
  if (sfxBus) sfxBus.gain.setTargetAtTime(on ? 0.9 : 0, ctx.currentTime, 0.02);
}

export function setMusic(on) {
  musicOn = on;
  if (!ctx) return;
  musicBus.gain.setTargetAtTime(on ? 0.5 : 0, ctx.currentTime, 0.08);
  if (on) startMusic(); else stopMusic();
}

export function suspendAudio(hidden) {
  if (hidden) {
    if (ctx) ctx.suspend().catch(() => {});
    return;
  }
  // Back in view. Desktop browsers resume straight away; iOS waits for the next tap (see wake).
  stale = true;
  if (ctx) ctx.resume().catch(() => {});
}

function tone(bus, freq, dur, { type = 'sine', vol = 0.2, to = 0, when = 0, attack = 0.005, curve = 'exp' } = {}) {
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  else { g.gain.setValueAtTime(vol, t + dur * 0.7); g.gain.linearRampToValueAtTime(0.0001, t + dur); }
  o.connect(g);
  g.connect(bus);
  o.start(t);
  o.stop(t + dur + 0.03);
}

function noise(bus, dur, { vol = 0.2, type = 'lowpass', from = 800, to = 0, q = 1, when = 0 } = {}) {
  const t = ctx.currentTime + when;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(bus);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.03);
}

// Pentatonic ladder for the boarding "pops": each passenger in a streak sounds a step higher.
const LADDER = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export function play(name, a = 0) {
  if (!ctx || !sfxOn || ctx.state !== 'running') return;
  const b = sfxBus;
  switch (name) {
    case 'hop': {
      const n = LADDER[Math.min(LADDER.length - 1, Math.max(0, a - 1) % 22 < 11 ? Math.max(0, a - 1) % 22 : 21 - (Math.max(0, a - 1) % 22))];
      const f = midi(72 + n);
      tone(b, f, 0.11, { type: 'triangle', vol: 0.13, to: f * 1.12 });
      break;
    }
    case 'seat':
      tone(b, 300 + a * 160, 0.05, { type: 'sine', vol: 0.05, to: 200 });
      break;
    case 'vroom':
      noise(b, 0.38, { vol: 0.16, from: 260, to: 1500, q: 0.8 });
      tone(b, a === 3 ? 55 : a === 1 ? 110 : 78, 0.34, { type: 'sawtooth', vol: 0.07, to: a === 3 ? 120 : a === 1 ? 240 : 170 });
      break;
    case 'honk':
      tone(b, 415, 0.17, { type: 'square', vol: 0.055, curve: 'flat' });
      tone(b, 523, 0.17, { type: 'square', vol: 0.045, curve: 'flat' });
      tone(b, 120, 0.12, { type: 'sine', vol: 0.2, to: 60, when: 0.1 });
      break;
    case 'dock':
      tone(b, 150, 0.14, { type: 'sine', vol: 0.22, to: 62 });
      noise(b, 0.08, { vol: 0.05, from: 2400, type: 'highpass' });
      break;
    case 'full':
      tone(b, 1046.5, 0.5, { type: 'sine', vol: 0.12 });
      tone(b, 1568, 0.42, { type: 'sine', vol: 0.07, when: 0.05 });
      tone(b, 2093, 0.3, { type: 'sine', vol: 0.04, when: 0.1 });
      break;
    case 'toot': {
      const base = a === 3 ? 311 : a === 1 ? 587 : 440;
      tone(b, base, 0.09, { type: 'square', vol: 0.05, curve: 'flat' });
      tone(b, base * 1.26, 0.16, { type: 'square', vol: 0.05, curve: 'flat', when: 0.12 });
      noise(b, 0.4, { vol: 0.1, from: 300, to: 1400, q: 0.8, when: 0.05 });
      break;
    }
    case 'reveal':
      noise(b, 0.25, { vol: 0.12, type: 'bandpass', from: 500, to: 3200, q: 1.5 });
      tone(b, 1318.5, 0.3, { type: 'triangle', vol: 0.09, when: 0.08 });
      tone(b, 1760, 0.3, { type: 'triangle', vol: 0.07, when: 0.16 });
      break;
    case 'unlock':
      noise(b, 0.05, { vol: 0.14, type: 'highpass', from: 3000 });
      tone(b, 880, 0.08, { type: 'square', vol: 0.05, curve: 'flat' });
      tone(b, 1174.7, 0.22, { type: 'triangle', vol: 0.1, when: 0.07 });
      tone(b, 1568, 0.3, { type: 'triangle', vol: 0.08, when: 0.14 });
      break;
    case 'spawn':
      noise(b, 0.22, { vol: 0.09, type: 'bandpass', from: 400, to: 1600, q: 1.2 });
      tone(b, 196, 0.16, { type: 'triangle', vol: 0.1, to: 330 });
      break;
    case 'bayopen':
      [79, 84, 88].forEach((n, i) => tone(b, midi(n), 0.3, { type: 'triangle', vol: 0.11, when: i * 0.07 }));
      noise(b, 0.2, { vol: 0.06, type: 'highpass', from: 2500, when: 0.02 });
      break;
    case 'thunder':
      noise(b, 0.3, { vol: 0.2, type: 'bandpass', from: 1500, to: 260, q: 0.8 });
      noise(b, 2.4, { vol: 0.5, type: 'lowpass', from: 420, to: 55, q: 0.5, when: 0.05 });
      tone(b, 60, 2, { type: 'sine', vol: 0.3, to: 32, when: 0.05 });
      break;
    case 'undo':
      noise(b, 0.2, { vol: 0.09, type: 'bandpass', from: 1800, to: 500, q: 1.2 });
      tone(b, 660, 0.09, { type: 'triangle', vol: 0.1, to: 440 });
      tone(b, 440, 0.14, { type: 'triangle', vol: 0.09, to: 330, when: 0.08 });
      break;
    case 'nope':
      tone(b, 160, 0.1, { type: 'square', vol: 0.06, curve: 'flat' });
      tone(b, 130, 0.14, { type: 'square', vol: 0.06, curve: 'flat', when: 0.12 });
      break;
    case 'quack':
      for (const when of [0, 0.16]) {
        tone(b, 780, 0.1, { type: 'sawtooth', vol: 0.055, to: 520, when, curve: 'flat' });
        noise(b, 0.09, { vol: 0.07, type: 'bandpass', from: 1700, to: 1000, q: 3, when });
      }
      break;
    case 'click':
      tone(b, 740, 0.05, { type: 'triangle', vol: 0.1, to: 980 });
      break;
    case 'star':
      tone(b, midi(79 + a * 4), 0.45, { type: 'triangle', vol: 0.14 });
      tone(b, midi(91 + a * 4), 0.3, { type: 'sine', vol: 0.06, when: 0.04 });
      break;
    case 'win':
      [72, 76, 79, 84, 88].forEach((n, i) => tone(b, midi(n), 0.3, { type: 'triangle', vol: 0.13, when: i * 0.09 }));
      [72, 76, 79, 84].forEach((n) => tone(b, midi(n), 0.9, { type: 'sine', vol: 0.06, when: 0.5 }));
      break;
    case 'fail':
      [67, 63, 60, 55].forEach((n, i) => tone(b, midi(n), 0.3, { type: 'sawtooth', vol: 0.05, when: i * 0.19, to: midi(n) * 0.94, curve: 'flat' }));
      break;
    default:
  }
}

// ---------------------------------------------------------------------------------------------
// Music: a small looping tune, scheduled a few steps ahead of the audio clock.
// ---------------------------------------------------------------------------------------------
const STEP = 60 / 112 / 4; // sixteenth notes at 112 bpm
const CHORDS = [
  { bass: 36, notes: [60, 64, 67] },     // C
  { bass: 33, notes: [57, 60, 64] },     // Am
  { bass: 29, notes: [53, 57, 60] },     // F
  { bass: 31, notes: [55, 59, 62] },     // G
];
/* eslint-disable no-multi-spaces */
const MELODY_A = [
  76, 0, 0, 79, 0, 0, 76, 0, 72, 0, 0, 0, 74, 0, 76, 0,
  0, 0, 72, 0, 0, 69, 0, 0, 72, 0, 76, 0, 74, 0, 0, 0,
  69, 0, 0, 72, 0, 0, 77, 0, 76, 0, 0, 0, 74, 0, 72, 0,
  74, 0, 0, 0, 71, 0, 74, 0, 79, 0, 0, 0, 0, 0, 0, 0,
];
const MELODY_B = [
  79, 0, 76, 0, 0, 0, 79, 0, 84, 0, 0, 0, 81, 0, 79, 0,
  76, 0, 0, 0, 72, 0, 76, 0, 81, 0, 0, 79, 0, 0, 76, 0,
  77, 0, 0, 81, 0, 0, 84, 0, 81, 0, 0, 0, 77, 0, 76, 0,
  74, 0, 0, 79, 0, 0, 74, 0, 71, 0, 0, 0, 67, 0, 0, 0,
];
const BASS = [1, 0, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 1, 0, 2, 0]; // 1 root, 2 fifth

function scheduleStep(i, t) {
  const when = t - ctx.currentTime;
  const bar = Math.floor(i / 16) % 8;
  const s = i % 16;
  const ch = CHORDS[bar % 4];
  const b = musicBus;
  if (BASS[s]) {
    const n = ch.bass + (BASS[s] === 2 ? 7 : 0) + (s === 12 ? 12 : 0);
    tone(b, midi(n), 0.22, { type: 'triangle', vol: 0.3, when });
  }
  if (s % 4 === 2) {
    for (const n of ch.notes) tone(b, midi(n), 0.12, { type: 'triangle', vol: 0.05, when });
  }
  const mel = (bar < 4 ? MELODY_A : MELODY_B)[(bar % 4) * 16 + s];
  if (mel) {
    tone(b, midi(mel), 0.32, { type: 'triangle', vol: 0.11, when });
    tone(b, midi(mel + 12), 0.14, { type: 'sine', vol: 0.03, when });
  }
  if (s % 8 === 0) tone(b, 110, 0.12, { type: 'sine', vol: 0.3, to: 45, when });
  if (s % 8 === 4) noise(b, 0.09, { vol: 0.05, type: 'bandpass', from: 1800, q: 0.8, when });
  if (s % 2 === 0) noise(b, 0.03, { vol: s % 4 === 2 ? 0.035 : 0.018, type: 'highpass', from: 7000, when });
}

function startMusic() {
  if (!ctx || musicTimer) return;
  nextTime = ctx.currentTime + 0.1;
  musicTimer = setInterval(() => {
    if (ctx.state !== 'running') return;
    if (nextTime < ctx.currentTime) nextTime = ctx.currentTime + 0.05;
    while (nextTime < ctx.currentTime + 0.25) {
      scheduleStep(step++, nextTime);
      nextTime += STEP;
    }
  }, 60);
}

function stopMusic() {
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}

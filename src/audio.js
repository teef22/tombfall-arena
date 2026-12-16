// Procedural WebAudio SFX + jungle ambience. No audio assets.
let ctx = null, master = null, muted = false, ambientOn = false, sharedNoise = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    sharedNoise = noiseBuffer(2); // one reused noise buffer for every shot/impact burst
    startAmbience();
  } catch { /* audio unavailable */ }
}
export function setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.5; }
export function isMuted() { return muted; }

function noiseBuffer(dur = 0.5) {
  const buf = ctx.createBuffer(1, Math.max(1, (ctx.sampleRate * dur) | 0), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
function burst({ dur = 0.15, type = 'noise', freq = 800, endFreq = null, vol = 0.3, q = 1, attack = 0.002 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  let src;
  if (type === 'noise') {
    src = ctx.createBufferSource();
    if (!sharedNoise) sharedNoise = noiseBuffer(2);
    src.buffer = sharedNoise; // random start offset avoids identical bursts machine-gunning
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq) f.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
  } else {
    src = ctx.createOscillator(); src.type = type;
    src.frequency.setValueAtTime(freq, t);
    if (endFreq) src.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(g); g.connect(master);
  }
  if (type === 'noise') src.start(t, Math.random() * 1.2, dur + 0.05); else src.start(t);
  src.stop(t + dur + 0.05);
}
function tone(freq, dur, vol, type = 'sine', when = 0, slideTo = null) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.05);
}

export const sfx = {
  shoot(weapon, dist = 0) {
    const v = Math.max(0.05, 0.32 - dist * 0.00035);
    switch (weapon) {
      case 'machete': burst({ dur: 0.16, freq: 1800, endFreq: 500, vol: v * 0.8, q: 1.4 }); break;
      case 'blowgun': burst({ dur: 0.12, freq: 2600, endFreq: 1200, vol: v * 0.5, q: 2.5 }); tone(900, 0.08, v * 0.12, 'sine', 0, 1800); break;
      case 'flintlock': burst({ dur: 0.28, freq: 900, endFreq: 180, vol: v, q: 0.6 }); tone(160, 0.22, v * 0.7, 'triangle', 0, 60); break;
      case 'blunderbuss': burst({ dur: 0.4, freq: 700, endFreq: 120, vol: v * 1.2, q: 0.5 }); tone(110, 0.35, v, 'triangle', 0, 45); break;
      case 'crossbow': burst({ dur: 0.13, freq: 1500, endFreq: 400, vol: v * 0.8, q: 2 }); tone(300, 0.1, v * 0.3, 'square', 0, 90); break;
      case 'smg': burst({ dur: 0.11, freq: 1700, endFreq: 500, vol: v * 0.75, q: 0.9 }); break;
      case 'sunrifle': burst({ dur: 0.3, freq: 1200, endFreq: 200, vol: v, q: 1 }); tone(700, 0.28, v * 0.5, 'sawtooth', 0, 140); break;
      default: burst({ dur: 0.12, freq: 1200, vol: v * 0.6 });
    }
  },
  empty() { burst({ dur: 0.05, freq: 3000, vol: 0.12, q: 3 }); },
  hit() { tone(1800, 0.06, 0.14, 'square'); },
  kill() { tone(660, 0.12, 0.2, 'triangle'); tone(990, 0.22, 0.22, 'triangle', 0.09); },
  hurt() { tone(220, 0.18, 0.22, 'sawtooth', 0, 90); burst({ dur: 0.15, freq: 600, endFreq: 200, vol: 0.18, q: 0.8 }); },
  death() { tone(440, 0.5, 0.22, 'triangle', 0, 80); },
  pickup() { tone(880, 0.1, 0.15, 'sine'); tone(1320, 0.16, 0.15, 'sine', 0.07); },
  heal() { tone(520, 0.15, 0.14, 'sine'); tone(780, 0.2, 0.14, 'sine', 0.1); },
  explosion(dist = 0) {
    const v = Math.max(0.06, 0.7 - dist * 0.0006);
    burst({ dur: 0.6, freq: 500, endFreq: 60, vol: v, q: 0.5 });
    tone(90, 0.55, v * 0.9, 'sine', 0, 34);
  },
  impact() { burst({ dur: 0.06, freq: 2400, vol: 0.1, q: 2 }); },
  roll() { burst({ dur: 0.2, freq: 900, endFreq: 300, vol: 0.12, q: 1.2 }); },
  combo(n) { const base = 700 + n * 90; tone(base, 0.1, 0.16, 'square'); tone(base * 1.5, 0.16, 0.16, 'square', 0.07); },
  ui() { tone(1200, 0.05, 0.08, 'sine'); },
  count(final) { tone(final ? 1320 : 880, final ? 0.35 : 0.12, 0.18, 'triangle'); },
  respawn() { tone(392, 0.12, 0.14, 'sine'); tone(587, 0.12, 0.14, 'sine', 0.09); tone(880, 0.2, 0.14, 'sine', 0.18); },
  footstep() { burst({ dur: 0.05, freq: 500, endFreq: 250, vol: 0.045, q: 1 }); },
};

function startAmbience() {
  if (!ctx || ambientOn) return;
  ambientOn = true;
  // gentle jungle bed: filtered looping noise
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(4); src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
  const g = ctx.createGain(); g.gain.value = 0.05;
  src.connect(f); f.connect(g); g.connect(master); src.start();
  // cicada shimmer (high noise, very quiet, LFO'd)
  const src2 = ctx.createBufferSource(); src2.buffer = noiseBuffer(2); src2.loop = true;
  const f2 = ctx.createBiquadFilter(); f2.type = 'highpass'; f2.frequency.value = 6000;
  const g2 = ctx.createGain(); g2.gain.value = 0.012;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.4;
  const lg = ctx.createGain(); lg.gain.value = 0.008;
  lfo.connect(lg); lg.connect(g2.gain);
  src2.connect(f2); f2.connect(g2); g2.connect(master); src2.start(); lfo.start();
  // occasional bird chirps
  (function chirp() {
    if (!ctx) return;
    if (!muted && Math.random() < 0.8) {
      const base = 2200 + Math.random() * 1600, n = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) tone(base + Math.random() * 500, 0.09, 0.03, 'sine', i * 0.14, base * 0.7);
    }
    setTimeout(chirp, 5000 + Math.random() * 9000);
  })();
}

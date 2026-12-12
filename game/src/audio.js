// Tiny synthesized sound effects for The Lantern Vault.
// No audio files: every sound is a few oscillators shaped by an envelope,
// created lazily on the first user gesture so browsers allow playback.

let ctx = null;
let muted = false;

export function setMuted(value) { muted = value; }
export function isMuted() { return muted; }

function ensureContext() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function unlockAudio() { if (!muted) ensureContext(); }

function tone(freq, { type = 'sine', dur = 0.18, gain = 0.12, slideTo = null, delay = 0 } = {}) {
  if (muted) return;
  const ac = ensureContext();
  if (!ac) return;
  const t0 = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const amp = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  amp.gain.setValueAtTime(0, t0);
  amp.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(amp).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

export const sfx = {
  step() { tone(150 + Math.random() * 40, { type: 'triangle', dur: 0.07, gain: 0.025, slideTo: 90 }); },
  bump() { tone(82, { type: 'sine', dur: 0.1, gain: 0.06, slideTo: 55 }); },
  ember() {
    tone(880, { dur: 0.16, gain: 0.09 });
    tone(1318, { dur: 0.22, gain: 0.08, delay: 0.07 });
  },
  sting() {
    tone(392, { type: 'sawtooth', dur: 0.3, gain: 0.07, slideTo: 146 });
    tone(196, { type: 'triangle', dur: 0.35, gain: 0.1, slideTo: 98, delay: 0.03 });
  },
  win() {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, { dur: 0.34, gain: 0.1, delay: i * 0.11 }));
    tone(1318, { dur: 0.55, gain: 0.09, delay: 0.46 });
  },
  lose() {
    [330, 262, 196, 131].forEach((f, i) => tone(f, { type: 'triangle', dur: 0.4, gain: 0.1, delay: i * 0.16 }));
  },
  click() { tone(660, { type: 'triangle', dur: 0.06, gain: 0.05 }); },
};

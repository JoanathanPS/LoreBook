"use client";

// Host-screen sounds for the Live quiz, synthesised with the Web Audio API
// (nothing to license or download). On by default for the projector; the
// mute choice is remembered in localStorage.

const MUTE_KEY = "lorebook:live-muted";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let loopTimer: number | null = null;

function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) {
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return { ctx, out: master! };
}

export function isLiveMuted(): boolean {
  if (typeof window === "undefined") return true;
  return localStorage.getItem(MUTE_KEY) === "true";
}

export function setLiveMuted(muted: boolean): void {
  localStorage.setItem(MUTE_KEY, String(muted));
  if (muted) stopLoop();
}

function note(freq: number, start: number, dur: number, type: OscillatorType = "triangle", gain = 0.12) {
  const a = audio();
  if (!a || isLiveMuted()) return;
  const t = a.ctx.currentTime + start;
  const osc = a.ctx.createOscillator();
  const g = a.ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(a.out);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

function startLoop(pattern: number[], bass: number[], stepS: number) {
  stopLoop();
  if (isLiveMuted() || !audio()) return;
  let step = 0;
  const tick = () => {
    const n = pattern[step % pattern.length];
    if (n > 0) note(midi(n), 0, stepS * 0.9, "triangle", 0.07);
    if (step % 4 === 0) {
      const b = bass[Math.floor(step / 4) % bass.length];
      note(midi(b), 0, stepS * 3.6, "sine", 0.1);
    }
    step++;
  };
  tick();
  loopTimer = window.setInterval(tick, stepS * 1000);
}

/** Calm arpeggio while players join. */
export function playLobbyLoop() {
  startLoop([72, 76, 79, 76, 74, 77, 81, 77, 72, 76, 79, 84, 79, 76, 74, 71], [48, 53, 45, 43], 0.24);
}

/** Quicker, tenser loop under a question. */
export function playQuestionLoop() {
  startLoop([69, 0, 72, 69, 76, 0, 72, 0, 67, 0, 71, 67, 74, 0, 71, 0], [45, 45, 43, 40], 0.16);
}

export function stopLoop() {
  if (loopTimer !== null) {
    window.clearInterval(loopTimer);
    loopTimer = null;
  }
}

/** Last five seconds. */
export function playTick(final = false) {
  note(final ? 1320 : 880, 0, 0.09, "square", 0.05);
}

/** Answers lock and the correct one shows. */
export function playReveal() {
  stopLoop();
  [72, 76, 79, 84].forEach((n, i) => note(midi(n), i * 0.09, 0.5, "triangle", 0.11));
}

/** Players arrive in the lobby. */
export function playJoin() {
  note(midi(84), 0, 0.12, "sine", 0.06);
  note(midi(91), 0.06, 0.16, "sine", 0.05);
}

/** Podium fanfare. */
export function playPodium() {
  stopLoop();
  const seq: [number, number, number][] = [
    [67, 0, 0.18], [72, 0.18, 0.18], [76, 0.36, 0.18], [79, 0.54, 0.5],
    [76, 1.0, 0.16], [79, 1.16, 0.9],
  ];
  for (const [n, t, d] of seq) {
    note(midi(n), t, d, "triangle", 0.13);
    note(midi(n - 12), t, d, "sine", 0.08);
  }
}

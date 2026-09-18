/*
 * Procedurally generated demo tracks so the console makes sound out of the box,
 * with no downloads and no copyright concerns. Each is a full 2-minute arrangement
 * with intro / drop / breakdown so mixing them together is actually fun.
 */
export interface DemoSpec { title: string; artist: string; bpm: number; root: number; minor: boolean; seed: number; }

export const DEMO_TRACKS: DemoSpec[] = [
  { title: 'Neon Runway', artist: 'DJ Console Demo', bpm: 126, root: 45, minor: true, seed: 7 },   // A minor
  { title: 'Cobalt Sky', artist: 'DJ Console Demo', bpm: 124, root: 52, minor: true, seed: 3 },    // E minor (Camelot neighbour)
  { title: 'Hyderabad Nights', artist: 'DJ Console Demo', bpm: 128, root: 48, minor: false, seed: 11 }, // C major
  { title: 'Slow Burn', artist: 'DJ Console Demo', bpm: 100, root: 43, minor: true, seed: 5 },     // G minor
];

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export function renderDemo(spec: DemoSpec, sampleRate = 44100, seconds = 120): AudioBuffer {
  const sr = sampleRate; const n = Math.floor(sr * seconds);
  const buf = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: sr });
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  let seed = spec.seed * 7919;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const beat = 60 / spec.bpm; const bar = beat * 4;
  const scale = spec.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const chordsMinor = [[0, 3, 7], [8, 12, 15], [5, 8, 12], [10, 14, 17]];
  const chordsMajor = [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]];
  const chords = spec.minor ? chordsMinor : chordsMajor;
  const totalBars = Math.floor(seconds / bar);
  // arrangement: 8 bars intro (drums only), 16 full, 8 breakdown (no kick), 16 full, rest outro
  const section = (b: number) => (b < 8 ? 'intro' : b < 24 ? 'drop' : b < 32 ? 'break' : b < 56 ? 'drop' : 'outro');
  const melody: number[] = []; for (let i = 0; i < 16; i++) melody.push(scale[Math.floor(rnd() * 7)] + 12 * (rnd() > 0.7 ? 1 : 0));

  // pre-render a bass line + pads per sample for speed: iterate by sample
  const kickLen = 0.4, hatLen = 0.08, snareLen = 0.25;
  for (let i = 0; i < n; i++) {
    const t = i / sr; const b = Math.floor(t / bar); const sec = section(b);
    const tInBar = t - b * bar; const beatIdx = Math.floor(tInBar / beat); const tInBeat = tInBar - beatIdx * beat;
    const step16 = Math.floor(tInBar / (beat / 4)); const tInStep = tInBar - step16 * (beat / 4);
    const chord = chords[b % 4];
    let v = 0;
    // kick (4 on the floor)
    if (sec !== 'break' && tInBeat < kickLen) { const tt = tInBeat; const f = 160 * Math.exp(-tt * 28) + 48; v += Math.sin(2 * Math.PI * f * tt) * Math.exp(-tt * 7) * 0.9; }
    // hats on off-beats (intro has them too)
    { const tt = tInStep; if ((step16 % 2 === 1) && tt < hatLen) v += (rnd() * 2 - 1) * Math.exp(-tt * 60) * 0.18; }
    // snare / clap on 2 & 4 in drop
    if ((sec === 'drop' || sec === 'outro') && (beatIdx === 1 || beatIdx === 3) && tInBeat < snareLen) { const tt = tInBeat; v += ((rnd() * 2 - 1) * 0.4 + Math.sin(2 * Math.PI * 200 * tt) * 0.3) * Math.exp(-tt * 18); }
    // bass: root of chord, 8th notes, side-chained to kick
    if (sec !== 'intro') {
      const duck = sec === 'break' ? 1 : Math.min(1, tInBeat * 6);
      const f = midi(spec.root - 12 + chord[0]); const gate = (tInStep < beat / 4 * 0.9 && step16 % 2 === 0) ? 1 : 0;
      v += (Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.5 + Math.sin(2 * Math.PI * f * t) * 0.5) * 0.28 * duck * gate;
    }
    // pads: chord, soft saw-ish
    if (sec === 'break' || sec === 'drop') {
      let pad = 0; for (const c of chord) { const f = midi(spec.root + c); pad += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * f * 2 * t + 0.5); }
      const duck = sec === 'break' ? 1 : Math.min(1, tInBeat * 5);
      v += pad * 0.06 * duck * (sec === 'break' ? 1.6 : 1);
    }
    // lead melody 16ths in drops
    if (sec === 'drop' && b % 2 === 1) {
      const note = melody[step16 % 16]; const f = midi(spec.root + 12 + note);
      const env = Math.exp(-tInStep * 14);
      v += Math.sin(2 * Math.PI * f * t) * env * 0.12;
    }
    // riser before drop
    if (sec === 'intro' && b >= 6) { const p = (t - 6 * bar) / (2 * bar); v += (rnd() * 2 - 1) * 0.15 * p * p; }
    // gentle stereo: slight width on pads/hats via delay-less panning trick
    const lim = Math.tanh(v * 1.4) * 0.85;
    L[i] = lim; R[i] = lim;
  }
  // stereo widen: R slightly delayed copy for hats/pads region (simple)
  const d = Math.floor(sr * 0.0006);
  for (let i = n - 1; i >= d; i--) R[i] = R[i] * 0.85 + L[i - d] * 0.15;
  return buf;
}

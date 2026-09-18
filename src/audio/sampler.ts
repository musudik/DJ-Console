/*
 * Sampler — 8 pads. Ships with synthesised DJ one-shots (no external files needed);
 * any pad can be replaced with a user audio file (drag onto the pad).
 */
export interface SampleSlot { name: string; buffer: AudioBuffer | null; color: string; }

function envBuffer(ctx: BaseAudioContext, seconds: number, fn: (t: number, i: number, sr: number) => number) {
  const sr = ctx.sampleRate; const n = Math.floor(sr * seconds);
  const b = ctx.createBuffer(1, n, sr); const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = fn(i / sr, i, sr);
  return b;
}

let noiseSeed = 1;
const rnd = () => { noiseSeed = (noiseSeed * 16807) % 2147483647; return noiseSeed / 2147483647 * 2 - 1; };

export function synthSamples(ctx: BaseAudioContext): SampleSlot[] {
  const kick = envBuffer(ctx, 0.5, t => { const f = 150 * Math.exp(-t * 30) + 45; return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 6) * 0.95; });
  const snare = envBuffer(ctx, 0.35, t => (Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 20) * 0.5 + rnd() * Math.exp(-t * 12) * 0.6));
  const clap = envBuffer(ctx, 0.4, t => { let e = 0; for (const o of [0, 0.012, 0.024, 0.036]) if (t >= o) e += Math.exp(-(t - o) * 45); return rnd() * e * 0.4; });
  const hat = envBuffer(ctx, 0.15, t => rnd() * Math.exp(-t * 45) * 0.5 * (Math.sin(2 * Math.PI * 9000 * t) > 0 ? 1 : 0.6));
  const crash = envBuffer(ctx, 2.2, t => rnd() * Math.exp(-t * 2.2) * 0.45);
  const airhorn = envBuffer(ctx, 1.4, t => { const f = 440 + 60 * Math.sin(2 * Math.PI * 6 * t); let v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t + h) / h; const env = Math.min(1, t * 40) * (t > 1.1 ? Math.exp(-(t - 1.1) * 12) : 1); return v * env * 0.35; });
  const siren = envBuffer(ctx, 2.0, t => { const f = 600 + 400 * Math.sin(2 * Math.PI * 1.5 * t); return Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.25 * Math.min(1, t * 20) * (t > 1.7 ? Math.exp(-(t - 1.7) * 10) : 1); });
  const laser = envBuffer(ctx, 0.6, t => { const f = 3000 * Math.exp(-t * 9) + 80; return Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 5) * 0.6; });
  return [
    { name: 'KICK', buffer: kick, color: '#ff3d81' },
    { name: 'SNARE', buffer: snare, color: '#ffb300' },
    { name: 'CLAP', buffer: clap, color: '#ffb300' },
    { name: 'HAT', buffer: hat, color: '#00e5ff' },
    { name: 'CRASH', buffer: crash, color: '#00e5ff' },
    { name: 'AIRHORN', buffer: airhorn, color: '#7cff4a' },
    { name: 'SIREN', buffer: siren, color: '#7cff4a' },
    { name: 'LASER', buffer: laser, color: '#b388ff' },
  ];
}

export class Sampler {
  readonly output: GainNode;
  slots: SampleSlot[];
  private playing = new Map<number, AudioBufferSourceNode>();
  onChange?: () => void;
  constructor(private ctx: AudioContext) {
    this.output = ctx.createGain(); this.output.gain.value = 0.9;
    this.slots = synthSamples(ctx);
  }
  trigger(i: number, semitones = 0) {
    const s = this.slots[i]; if (!s?.buffer) return;
    this.stop(i);
    const src = this.ctx.createBufferSource(); src.buffer = s.buffer; src.playbackRate.value = Math.pow(2, semitones / 12);
    src.connect(this.output); src.start(); this.playing.set(i, src);
    src.onended = () => { if (this.playing.get(i) === src) this.playing.delete(i); };
  }
  stop(i: number) { const p = this.playing.get(i); if (p) { try { p.stop(); } catch { } this.playing.delete(i); } }
  isPlaying(i: number) { return this.playing.has(i); }
  async loadFile(i: number, file: File) {
    const buf = await this.ctx.decodeAudioData(await file.arrayBuffer());
    this.slots[i] = { name: file.name.replace(/\.[^.]+$/, '').slice(0, 10).toUpperCase(), buffer: buf, color: '#ffffff' };
    this.onChange?.();
  }
  setVolume(v: number) { this.output.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01); }
}

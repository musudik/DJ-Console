/*
 * Offline track analysis: 3-band waveform overview, BPM + beat grid, musical key (Camelot).
 */
export interface Waveform { low: Float32Array; mid: Float32Array; high: Float32Array; all: Float32Array; samplesPerBin: number; }
export interface Analysis { waveform: Waveform; bpm: number; firstBeat: number; key: string; camelot: string; duration: number; }

const BINS = 2400;

async function bandBuffers(buffer: AudioBuffer): Promise<[Float32Array, Float32Array, Float32Array]> {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const run = async (setup: (ctx: OfflineAudioContext, src: AudioBufferSourceNode) => void) => {
    const ctx = new OfflineAudioContext(1, len, sr);
    const src = ctx.createBufferSource(); src.buffer = buffer;
    setup(ctx, src); src.start(0);
    const out = await ctx.startRendering();
    return out.getChannelData(0);
  };
  const low = await run((ctx, src) => { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 200; src.connect(f); f.connect(ctx.destination); });
  const mid = await run((ctx, src) => { const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.6; src.connect(f); f.connect(ctx.destination); });
  const high = await run((ctx, src) => { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 5000; src.connect(f); f.connect(ctx.destination); });
  return [low, mid, high];
}

function peaks(data: Float32Array, bins: number): Float32Array {
  const out = new Float32Array(bins);
  const per = Math.max(1, Math.floor(data.length / bins));
  for (let b = 0; b < bins; b++) {
    let s = 0; const start = b * per; const end = Math.min(data.length, start + per);
    for (let i = start; i < end; i += 4) s += data[i] * data[i];
    out[b] = Math.sqrt(s / Math.max(1, (end - start) / 4));
  }
  let max = 0; for (let i = 0; i < bins; i++) if (out[i] > max) max = out[i];
  if (max > 0) for (let i = 0; i < bins; i++) out[i] /= max;
  return out;
}

function mono(buffer: AudioBuffer): Float32Array {
  const n = buffer.numberOfChannels; const out = new Float32Array(buffer.length);
  for (let c = 0; c < n; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i] / n; }
  return out;
}

/** Tempo estimation: onset envelope of the low band -> autocorrelation over 70..180 BPM, then refine phase for first beat. */
function detectBpm(low: Float32Array, sr: number): { bpm: number; firstBeat: number } {
  const hop = 256;
  const frames = Math.floor(low.length / hop);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0; const st = f * hop;
    for (let i = 0; i < hop; i++) { const v = low[st + i]; s += v * v; }
    env[f] = Math.sqrt(s / hop);
  }
  // onset strength = positive difference
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) onset[f] = Math.max(0, env[f] - env[f - 1]);
  // autocorrelation
  const fps = sr / hop;
  const minLag = Math.floor(fps * 60 / 180), maxLag = Math.ceil(fps * 60 / 70);
  let bestLag = minLag, best = -1;
  const N = Math.min(frames, Math.floor(fps * 120)); // analyse up to 2 minutes
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0; for (let i = 0; i + lag < N; i++) s += onset[i] * onset[i + lag];
    // slight preference for typical DJ tempos (~120-130)
    const bpm = 60 * fps / lag; const w = 1 - Math.abs(bpm - 125) / 400;
    s *= w;
    if (s > best) { best = s; bestLag = lag; }
  }
  // parabolic refinement of the lag
  let bpm = 60 * fps / bestLag;
  bpm = Math.round(bpm * 100) / 100;
  // first beat: phase with maximal onset energy alignment in first 30s
  const beatFrames = fps * 60 / bpm;
  let bestPhase = 0, bestE = -1;
  const span = Math.min(frames, Math.floor(fps * 30));
  for (let p = 0; p < beatFrames; p += 0.5) {
    let e = 0; for (let t = p; t < span; t += beatFrames) e += onset[Math.floor(t)] || 0;
    if (e > bestE) { bestE = e; bestPhase = p; }
  }
  let firstBeat = bestPhase * hop / sr;
  return { bpm: bpm || 120, firstBeat };
}

// --- Key detection (Krumhansl-Schmuckler on a chroma vector) ---
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const CAMELOT_MAJOR: Record<string, string> = { C: '8B', 'C#': '3B', D: '10B', 'D#': '5B', E: '12B', F: '7B', 'F#': '2B', G: '9B', 'G#': '4B', A: '11B', 'A#': '6B', B: '1B' };
const CAMELOT_MINOR: Record<string, string> = { C: '5A', 'C#': '12A', D: '7A', 'D#': '2A', E: '9A', F: '4A', 'F#': '11A', G: '6A', 'G#': '1A', A: '8A', 'A#': '3A', B: '10A' };

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len; const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi; re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

function detectKey(m: Float32Array, sr: number): { key: string; camelot: string } {
  const N = 8192; const chroma = new Float32Array(12);
  const re = new Float32Array(N), im = new Float32Array(N);
  const total = Math.min(m.length, sr * 90);
  const step = N * 4;
  for (let start = 0; start + N < total; start += step) {
    for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); re[i] = m[start + i] * w; im[i] = 0; }
    fft(re, im);
    for (let k = 2; k < N / 2; k++) {
      const f = k * sr / N; if (f < 60 || f > 4000) continue;
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      const pitch = Math.round(12 * Math.log2(f / 440) + 69); chroma[((pitch % 12) + 12) % 12] += mag;
    }
  }
  let bestScore = -Infinity, bestKey = 'C', major = true;
  const corr = (a: number[], b: Float32Array) => {
    const ma = a.reduce((x, y) => x + y, 0) / 12; let mb = 0; for (let i = 0; i < 12; i++) mb += b[i] / 12;
    let num = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
    return num / Math.sqrt(da * db || 1);
  };
  for (let t = 0; t < 12; t++) {
    const rot = new Float32Array(12); for (let i = 0; i < 12; i++) rot[i] = chroma[(i + t) % 12];
    const sMaj = corr(MAJOR, rot), sMin = corr(MINOR, rot);
    if (sMaj > bestScore) { bestScore = sMaj; bestKey = NAMES[t]; major = true; }
    if (sMin > bestScore) { bestScore = sMin; bestKey = NAMES[t]; major = false; }
  }
  return { key: bestKey + (major ? ' maj' : ' min'), camelot: major ? CAMELOT_MAJOR[bestKey] : CAMELOT_MINOR[bestKey] };
}

export async function analyseBuffer(buffer: AudioBuffer): Promise<Analysis> {
  const [low, mid, high] = await bandBuffers(buffer);
  const m = mono(buffer);
  const waveform: Waveform = {
    low: peaks(low, BINS), mid: peaks(mid, BINS), high: peaks(high, BINS), all: peaks(m, BINS),
    samplesPerBin: buffer.length / BINS,
  };
  const { bpm, firstBeat } = detectBpm(low, buffer.sampleRate);
  const { key, camelot } = detectKey(m, buffer.sampleRate);
  return { waveform, bpm, firstBeat, key, camelot, duration: buffer.duration };
}

export const KEY_NAMES = NAMES;

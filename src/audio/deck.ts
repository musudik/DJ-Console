import { PitchShifter } from './pitchshift';
import { FxUnit } from './fx';
import { analyseBuffer, Analysis } from './analysis';

export type TrackSource = 'local' | 'url' | 'demo' | 'itunes' | 'jamendo' | 'backend' | 'youtube' | 'spotify' | 'audius';

export interface Track {
  id: string;
  title: string;
  artist: string;
  source: TrackSource;
  /** Direct audio URL (decodable) for url/itunes/jamendo/backend/audius */
  url?: string;
  /** Already decoded (local files / demos) */
  buffer?: AudioBuffer;
  /** Stream id for youtube (video id) / spotify (track uri) — played by an external player, not Web Audio */
  streamId?: string;
  duration?: number;
  artwork?: string;
  bpm?: number;
  key?: string;
  album?: string;
}

export const isStreamTrack = (t: Track | null | undefined) => !!t && (t.source === 'youtube' || t.source === 'spotify');

export interface HotCue { pos: number; label: string; }
export interface SavedLoop { start: number; end: number; beats: number; }
export type PadMode = 'hotcue' | 'roll' | 'slicer' | 'sampler' | 'pitch' | 'loops' | 'jump' | 'padfx' | 'beatloop' | 'keyshift';
export const PAD_MODES: { id: PadMode; label: string }[] = [
  { id: 'hotcue', label: 'HOT CUE' }, { id: 'roll', label: 'ROLL' }, { id: 'slicer', label: 'SLICER' }, { id: 'sampler', label: 'SAMPLER' },
  { id: 'pitch', label: 'PITCH PLAY' }, { id: 'loops', label: 'SAVED LOOP' }, { id: 'jump', label: 'BEAT JUMP' }, { id: 'padfx', label: 'PAD FX' },
  { id: 'beatloop', label: 'BEAT LOOP' }, { id: 'keyshift', label: 'KEY SHIFT' },
];

export interface DeckState {
  id: 'A' | 'B';
  track: Track | null;
  loading: boolean;
  loadError: string | null;
  playing: boolean;
  duration: number;         // seconds (original)
  bpm: number;              // original BPM (analysed or from metadata); editable
  firstBeat: number;        // seconds
  key: string; camelot: string;
  tempo: number;            // playback rate, 1 = 0%
  tempoRange: number;       // 0.08 / 0.16 / 0.5
  keyLock: boolean;
  keyShift: number;         // semitones
  slip: boolean;
  reverse: boolean;
  quantize: boolean;
  loop: { active: boolean; start: number; end: number; beats: number }; // seconds
  hotCues: (HotCue | null)[];
  savedLoops: (SavedLoop | null)[];
  cuePoint: number;
  padMode: PadMode;
  trim: number; eq: { low: number; mid: number; high: number }; filter: number; fader: number; pfl: boolean;
  fxAssign: boolean;
  sync: boolean;
  isMaster: boolean;
  analysis: Analysis | null;
  slicerStart: number | null;
}

const PAD_COLORS = ['#ff3d81', '#ff8a3d', '#ffd23d', '#7cff4a', '#00e5ff', '#3d8bff', '#b388ff', '#ff3dd6'];
export { PAD_COLORS };

export class Deck {
  readonly id: 'A' | 'B';
  private ctx: AudioContext;
  node: AudioWorkletNode;
  private shifter: PitchShifter;
  private trimGain: GainNode;
  private eqLow: BiquadFilterNode; private eqMid: BiquadFilterNode; private eqHigh: BiquadFilterNode;
  private lp: BiquadFilterNode; private hp: BiquadFilterNode;
  readonly fx: FxUnit;
  private fxBypass: GainNode; private fxSend: GainNode;
  private faderGain: GainNode;
  readonly output: GainNode;       // post-fader
  readonly pflOutput: GainNode;    // pre-fader (headphone cue)
  readonly analyser: AnalyserNode;
  state: DeckState;
  private posSamples = 0; private ghostSamples = 0; private posAt = 0; private reportedPlaying = false;
  private jogTimer: number | null = null;
  private loadToken = 0;
  onChange: () => void = () => { };
  onEnded: () => void = () => { };
  private nudgeParam: AudioParam; private jogParam: AudioParam; private tempoParam: AudioParam;
  private rollBackup: { loop: DeckState['loop']; slip: boolean } | null = null;
  private censorBackup: boolean | null = null;

  constructor(ctx: AudioContext, id: 'A' | 'B', fx: FxUnit) {
    this.ctx = ctx; this.id = id; this.fx = fx;
    this.node = new AudioWorkletNode(ctx, 'deck-processor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    this.tempoParam = this.node.parameters.get('tempo')!;
    this.jogParam = this.node.parameters.get('jog')!;
    this.nudgeParam = this.node.parameters.get('nudge')!;
    this.node.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'pos') {
        this.posSamples = m.pos; this.ghostSamples = m.ghost; this.posAt = ctx.currentTime;
        if (m.playing !== this.reportedPlaying) { this.reportedPlaying = m.playing; this.state.playing = m.playing; this.onChange(); }
      } else if (m.type === 'ended') { this.state.playing = false; this.reportedPlaying = false; this.onChange(); this.onEnded(); }
    };
    this.shifter = new PitchShifter(ctx);
    this.trimGain = ctx.createGain();
    this.eqLow = ctx.createBiquadFilter(); this.eqLow.type = 'lowshelf'; this.eqLow.frequency.value = 220;
    this.eqMid = ctx.createBiquadFilter(); this.eqMid.type = 'peaking'; this.eqMid.frequency.value = 1200; this.eqMid.Q.value = 0.8;
    this.eqHigh = ctx.createBiquadFilter(); this.eqHigh.type = 'highshelf'; this.eqHigh.frequency.value = 5000;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 22000; this.lp.Q.value = 2;
    this.hp = ctx.createBiquadFilter(); this.hp.type = 'highpass'; this.hp.frequency.value = 10; this.hp.Q.value = 2;
    this.fxBypass = ctx.createGain(); this.fxSend = ctx.createGain();
    this.faderGain = ctx.createGain(); this.output = ctx.createGain(); this.pflOutput = ctx.createGain();
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 512; this.analyser.smoothingTimeConstant = 0.6;

    this.node.connect(this.shifter.input);
    this.shifter.output.connect(this.trimGain);
    this.trimGain.connect(this.eqLow); this.eqLow.connect(this.eqMid); this.eqMid.connect(this.eqHigh);
    this.eqHigh.connect(this.lp); this.lp.connect(this.hp);
    this.hp.connect(this.fxBypass); this.hp.connect(this.fxSend);
    this.fxSend.connect(fx.input);
    this.fxBypass.connect(this.faderGain); fx.output.connect(this.faderGain);
    this.faderGain.connect(this.output);
    this.faderGain.connect(this.analyser);
    this.hp.connect(this.pflOutput);
    this.fxSend.gain.value = 0; this.fxBypass.gain.value = 1;

    this.state = {
      id, track: null, loading: false, loadError: null, playing: false, duration: 0, bpm: 0, firstBeat: 0, key: '—', camelot: '—',
      tempo: 1, tempoRange: 0.08, keyLock: true, keyShift: 0, slip: false, reverse: false, quantize: true,
      loop: { active: false, start: 0, end: 0, beats: 4 }, hotCues: Array(8).fill(null), savedLoops: Array(8).fill(null), cuePoint: 0,
      padMode: 'hotcue', trim: 1, eq: { low: 0, mid: 0, high: 0 }, filter: 0, fader: 1, pfl: false, fxAssign: id === 'A',
      sync: false, isMaster: id === 'A', analysis: null, slicerStart: null,
    };
    this.setFxAssign(this.state.fxAssign);
  }

  // ---- position helpers (seconds in the ORIGINAL track timeline) ----
  get sampleRate() { return this.ctx.sampleRate; }
  get position(): number {
    const rate = this.state.playing && !this.jogTimer ? this.tempoParam.value : 0;
    const elapsed = this.ctx.currentTime - this.posAt;
    const p = (this.posSamples + rate * elapsed * this.sampleRate) / this.sampleRate;
    return Math.max(0, Math.min(this.state.duration, p));
  }
  get ghostPosition(): number { return this.ghostSamples / this.sampleRate; }
  get beatLength(): number { return this.state.bpm > 0 ? 60 / this.state.bpm : 0.5; }
  /** current BPM after tempo adjustment */
  get effectiveBpm(): number { return this.state.bpm * Math.abs(this.state.tempo); }
  beatPhase(pos = this.position): number { const b = this.beatLength; const x = (pos - this.state.firstBeat) / b; return x - Math.floor(x); }
  quantizePos(pos: number): number {
    if (!this.state.quantize || this.state.bpm <= 0) return pos;
    const b = this.beatLength; return this.state.firstBeat + Math.round((pos - this.state.firstBeat) / b) * b;
  }
  nearestBarStart(pos: number): number {
    const b = this.beatLength * 4; return this.state.firstBeat + Math.floor((pos - this.state.firstBeat) / b) * b;
  }

  // ---- loading ----
  async load(track: Track) {
    const token = ++this.loadToken;
    this.pause();
    this.state = { ...this.state, track, loading: true, loadError: null, playing: false, loop: { active: false, start: 0, end: 0, beats: 4 }, hotCues: Array(8).fill(null), savedLoops: Array(8).fill(null), cuePoint: 0, analysis: null, duration: track.duration || 0, bpm: track.bpm || 0, sync: false, slicerStart: null };
    this.onChange();
    if (isStreamTrack(track)) { this.state.loading = false; this.onChange(); return; }
    try {
      let buffer = track.buffer;
      if (!buffer) {
        if (!track.url) throw new Error('No audio URL for this track');
        const res = await fetch(track.url);
        if (!res.ok) throw new Error(`HTTP ${res.status} while fetching audio`);
        const ab = await res.arrayBuffer();
        buffer = await this.ctx.decodeAudioData(ab);
      }
      if (token !== this.loadToken) return;
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer!.getChannelData(c).slice());
      this.node.port.postMessage({ type: 'load', channels }, channels.map(c => c.buffer));
      this.posSamples = 0; this.posAt = this.ctx.currentTime;
      this.state.duration = buffer.duration; this.state.loading = false; this.onChange();
      const analysis = await analyseBuffer(buffer);
      if (token !== this.loadToken) return;
      this.state.analysis = analysis;
      this.state.bpm = track.bpm || analysis.bpm; this.state.firstBeat = analysis.firstBeat;
      this.state.key = analysis.key; this.state.camelot = analysis.camelot;
      this.fx.setBpm(this.effectiveBpm);
      this.onChange();
    } catch (e: any) {
      if (token !== this.loadToken) return;
      this.state.loading = false; this.state.loadError = e?.message || String(e); this.state.track = null; this.onChange();
    }
  }

  get loaded() { return !!this.state.track && !this.state.loading && !isStreamTrack(this.state.track); }

  // ---- transport ----
  play() { if (!this.loaded) return; this.node.port.postMessage({ type: 'play' }); this.state.playing = true; this.onChange(); }
  pause() { this.node.port.postMessage({ type: 'pause' }); this.state.playing = false; this.onChange(); }
  togglePlay() { this.state.playing ? this.pause() : this.play(); }
  seek(sec: number) {
    sec = Math.max(0, Math.min(this.state.duration, sec));
    this.node.port.postMessage({ type: 'seek', pos: sec * this.sampleRate });
    this.posSamples = sec * this.sampleRate; this.posAt = this.ctx.currentTime; this.onChange();
  }
  /** CDJ-style CUE: playing -> jump to cue & stop. paused -> set cue here (quantised). */
  cue() {
    if (this.state.playing) { this.pause(); this.seek(this.state.cuePoint); }
    else { this.state.cuePoint = this.quantizePos(this.position); this.seek(this.state.cuePoint); this.onChange(); }
  }
  cuePreviewStart() { if (!this.state.playing) { this.seek(this.state.cuePoint); this.play(); } }
  cuePreviewStop() { this.pause(); this.seek(this.state.cuePoint); }

  setTempo(rate: number) {
    this.state.tempo = rate; const v = this.state.reverse ? -rate : rate;
    this.tempoParam.setTargetAtTime(v, this.ctx.currentTime, 0.01);
    this.updateKey(); this.fx.setBpm(this.effectiveBpm); this.onChange();
  }
  setTempoRange(r: number) { this.state.tempoRange = r; this.setTempo(Math.max(1 - r, Math.min(1 + r, this.state.tempo))); }
  setBpmManual(bpm: number) { this.state.bpm = bpm; this.fx.setBpm(this.effectiveBpm); this.onChange(); }
  tapBeat() { this.state.firstBeat = this.position; this.onChange(); }
  private updateKey() {
    const comp = this.state.keyLock ? -12 * Math.log2(Math.max(0.01, Math.abs(this.state.tempo))) : 0;
    this.shifter.setSemitones(comp + this.state.keyShift);
    this.shifter.setBypass(Math.abs(comp + this.state.keyShift) < 0.01);
  }
  setKeyLock(on: boolean) { this.state.keyLock = on; this.updateKey(); this.onChange(); }
  setKeyShift(semis: number) { this.state.keyShift = Math.max(-12, Math.min(12, semis)); this.updateKey(); this.onChange(); }
  setReverse(on: boolean) { this.state.reverse = on; this.setTempo(this.state.tempo); }
  setSlip(on: boolean) { this.state.slip = on; this.node.port.postMessage({ type: 'slip', on }); this.onChange(); }
  setQuantize(on: boolean) { this.state.quantize = on; this.onChange(); }

  /** Censor: reverse while held, playback position continues underneath (slip). */
  censorStart() { this.censorBackup = this.state.slip; if (!this.state.slip) this.setSlip(true); this.setReverse(true); }
  censorStop() { this.setReverse(false); if (this.censorBackup === false) this.setSlip(false); this.censorBackup = null; }

  // ---- jog wheel ----
  /** vinyl-mode touch: platter velocity in units of normal speed (1 = forward at 1x) */
  jogTouch(active: boolean) {
    this.node.port.postMessage({ type: 'jog', active });
    if (active) { this.jogTimer = 1; this.jogParam.setValueAtTime(0, this.ctx.currentTime); }
    else { this.jogTimer = null; this.jogParam.setValueAtTime(0, this.ctx.currentTime); }
  }
  jogVelocity(v: number) { this.jogParam.setTargetAtTime(v, this.ctx.currentTime, 0.005); }
  /** edge / pitch-bend nudge: multiplier around 1 */
  nudge(mult: number) { this.nudgeParam.setTargetAtTime(mult, this.ctx.currentTime, 0.01); }

  // ---- loops ----
  private sendLoop() {
    const l = this.state.loop;
    this.node.port.postMessage({ type: 'loop', active: l.active, start: l.start * this.sampleRate, end: l.end * this.sampleRate });
    this.onChange();
  }
  autoLoop(beats: number) {
    if (this.state.loop.active && this.state.loop.beats === beats) { this.state.loop.active = false; this.sendLoop(); return; }
    const start = this.quantizePos(this.position); const end = start + beats * this.beatLength;
    this.state.loop = { active: true, start, end, beats }; this.sendLoop();
  }
  loopIn() { this.state.loop = { ...this.state.loop, start: this.quantizePos(this.position), active: false }; this.sendLoop(); }
  loopOut() {
    const end = this.quantizePos(this.position); if (end <= this.state.loop.start) return;
    this.state.loop = { ...this.state.loop, end, active: true, beats: Math.round((end - this.state.loop.start) / this.beatLength) }; this.sendLoop();
  }
  loopExit() { if (this.state.loop.active) { this.state.loop.active = false; this.sendLoop(); } }
  loopToggle() { if (this.state.loop.end > this.state.loop.start) { this.state.loop.active = !this.state.loop.active; this.sendLoop(); } }
  loopHalve() { const l = this.state.loop; if (l.beats > 1 / 32) { l.beats /= 2; l.end = l.start + l.beats * this.beatLength; this.sendLoop(); } }
  loopDouble() { const l = this.state.loop; if (l.beats < 64) { l.beats *= 2; l.end = l.start + l.beats * this.beatLength; this.sendLoop(); } }
  loopShift(dir: 1 | -1) { const l = this.state.loop; const len = l.end - l.start; l.start += dir * len; l.end += dir * len; this.sendLoop(); if (l.active) this.seek(l.start); }

  /** Loop roll: momentary loop with slip; release returns to where the track would have been. */
  rollStart(beats: number) {
    if (!this.rollBackup) this.rollBackup = { loop: { ...this.state.loop }, slip: this.state.slip };
    if (!this.state.slip) this.setSlip(true);
    const start = this.quantizePos(this.position - beats * this.beatLength / 2);
    this.state.loop = { active: true, start, end: start + beats * this.beatLength, beats }; this.sendLoop();
  }
  rollStop() {
    if (!this.rollBackup) return;
    this.state.loop = { ...this.rollBackup.loop, active: false }; this.sendLoop();
    this.node.port.postMessage({ type: 'slipRelease' });
    if (!this.rollBackup.slip) this.setSlip(false);
    this.rollBackup = null;
  }
  /** Slicer: 8 slices of 4 beats starting at the current bar; each pad loops its slice while held. */
  slicerArm() { this.state.slicerStart = this.nearestBarStart(this.position); this.onChange(); }
  slicerPress(i: number) {
    if (this.state.slicerStart === null) this.slicerArm();
    const s = this.state.slicerStart!; const sliceLen = this.beatLength / 2;
    if (!this.rollBackup) this.rollBackup = { loop: { ...this.state.loop }, slip: this.state.slip };
    if (!this.state.slip) this.setSlip(true);
    const start = s + i * sliceLen;
    this.state.loop = { active: true, start, end: start + sliceLen, beats: 0.5 }; this.sendLoop(); this.seek(start);
    if (!this.state.playing) this.play();
  }
  slicerRelease() { this.rollStop(); }
  beatJump(beats: number) { this.seek(this.position + beats * this.beatLength); }

  // ---- hot cues ----
  hotCue(i: number, shift = false) {
    if (shift) { this.state.hotCues[i] = null; this.onChange(); return; }
    const hc = this.state.hotCues[i];
    if (hc) { this.seek(hc.pos); if (!this.state.playing) this.play(); }
    else { this.state.hotCues[i] = { pos: this.quantizePos(this.position), label: `CUE ${i + 1}` }; this.onChange(); }
  }
  pitchPlay(i: number, semitones: number) {
    const hc = this.state.hotCues[i] || this.state.hotCues.find(Boolean);
    if (!hc) return;
    this.setKeyShift(semitones); this.seek(hc.pos); if (!this.state.playing) this.play();
  }
  saveLoop(i: number) {
    const sl = this.state.savedLoops[i];
    if (sl) { this.state.loop = { active: true, start: sl.start, end: sl.end, beats: sl.beats }; this.sendLoop(); this.seek(sl.start); if (!this.state.playing) this.play(); }
    else if (this.state.loop.end > this.state.loop.start) { this.state.savedLoops[i] = { start: this.state.loop.start, end: this.state.loop.end, beats: this.state.loop.beats }; this.onChange(); }
  }
  clearSavedLoop(i: number) { this.state.savedLoops[i] = null; this.onChange(); }
  setPadMode(m: PadMode) { this.state.padMode = m; if (m === 'slicer') this.slicerArm(); this.onChange(); }

  // ---- mixer ----
  private db(x: number) { return Math.pow(10, x / 20); }
  setTrim(v: number) { this.state.trim = v; this.trimGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01); this.onChange(); }
  setEq(band: 'low' | 'mid' | 'high', v: number) {
    // v in -1..1 -> -26dB (kill) .. +9dB
    this.state.eq[band] = v; const dbv = v < 0 ? v * 26 : v * 9;
    const f = band === 'low' ? this.eqLow : band === 'mid' ? this.eqMid : this.eqHigh;
    f.gain.setTargetAtTime(dbv, this.ctx.currentTime, 0.01); this.onChange();
  }
  /** Sound Color Filter: -1 = full LPF, 0 = off, +1 = full HPF */
  setFilter(v: number) {
    this.state.filter = v; const t = this.ctx.currentTime;
    if (v < 0) { this.lp.frequency.setTargetAtTime(22000 * Math.pow(0.006, -v), t, 0.01); this.hp.frequency.setTargetAtTime(10, t, 0.01); }
    else { this.hp.frequency.setTargetAtTime(10 * Math.pow(1200, v), t, 0.01); this.lp.frequency.setTargetAtTime(22000, t, 0.01); }
    this.onChange();
  }
  setFader(v: number) { this.state.fader = v; this.faderGain.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.01); this.onChange(); }
  setPfl(on: boolean) { this.state.pfl = on; this.onChange(); }
  setFxAssign(on: boolean) {
    this.state.fxAssign = on; const t = this.ctx.currentTime;
    this.fxSend.gain.setTargetAtTime(on ? 1 : 0, t, 0.01); this.fxBypass.gain.setTargetAtTime(on ? 0 : 1, t, 0.01); this.onChange();
  }

  /** Sync tempo + beat phase to another deck */
  syncTo(master: Deck) {
    if (!this.loaded || !master.loaded || !this.state.bpm || !master.state.bpm) return;
    let rate = master.effectiveBpm / this.state.bpm;
    // allow half/double tempo matching for very different BPMs
    if (rate > 1.5) rate /= 2; else if (rate < 0.66) rate *= 2;
    const r = this.state.tempoRange; if (Math.abs(rate - 1) > r) this.setTempoRange(rate > 1.5 || rate < 0.5 ? 0.5 : Math.abs(rate - 1) > 0.16 ? 0.5 : 0.16);
    this.setTempo(rate);
    if (this.state.playing && master.state.playing) {
      const phaseDiff = master.beatPhase() - this.beatPhase();
      const shift = (phaseDiff > 0.5 ? phaseDiff - 1 : phaseDiff < -0.5 ? phaseDiff + 1 : phaseDiff) * this.beatLength;
      this.seek(this.position + shift);
    }
    this.state.sync = true; this.onChange();
  }
  level(): number {
    const d = new Uint8Array(this.analyser.fftSize); this.analyser.getByteTimeDomainData(d);
    let s = 0; for (let i = 0; i < d.length; i++) { const v = (d[i] - 128) / 128; s += v * v; }
    return Math.sqrt(s / d.length);
  }
}

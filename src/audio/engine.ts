import { Deck, Track, isStreamTrack } from './deck';
import { FxUnit } from './fx';
import { Sampler } from './sampler';

export interface MasterState {
  crossfader: number;        // -1 (A) .. 1 (B)
  xfCurve: 'smooth' | 'sharp';
  masterVol: number;
  cueMix: number;            // 0 = cue only, 1 = master only (headphone mix)
  splitCue: boolean;         // L = cue, R = master
  recording: boolean; recordSeconds: number; recordUrl: string | null;
  mic: { on: boolean; level: number; talkover: boolean; reverb: number; available: boolean; error: string | null };
  autoMix: boolean;
  fx1Assign: 'A' | 'B' | 'both' | 'off';
  started: boolean;
  /** 'stereo' = master to the default output. 'quad' = 4-channel device such as the DDJ-FLX4: master on 1-2, headphones on 3-4 */
  outputMode: 'stereo' | 'quad';
  outputDevice: string;      // '' = system default (AudioContext.setSinkId)
  outputChannels: number;    // max channels the current output reports
  outputError: string | null;
}

type Listener = () => void;

export class Engine {
  ctx: AudioContext;
  deckA!: Deck; deckB!: Deck;
  fx1!: FxUnit; fx2!: FxUnit;
  sampler!: Sampler;
  private master!: GainNode; private limiter!: DynamicsCompressorNode; masterAnalyser!: AnalyserNode;
  private xfA!: GainNode; private xfB!: GainNode;
  private cueBus!: GainNode; private merger!: ChannelMergerNode; private splitter!: ChannelSplitterNode;
  private masterToOut!: GainNode; private cueToOut!: GainNode; private splitMasterL!: GainNode; private splitCueR!: GainNode;
  private quadOut!: GainNode; private hpCue!: GainNode; private hpMaster!: GainNode;
  private micStream: MediaStream | null = null; private micGain!: GainNode; private micReverbGain!: GainNode;
  private recDest!: MediaStreamAudioDestinationNode; private recorder: MediaRecorder | null = null; private recChunks: Blob[] = []; private recTimer: number | null = null;
  state: MasterState = { crossfader: 0, xfCurve: 'smooth', masterVol: 0.9, cueMix: 0.5, splitCue: false, recording: false, recordSeconds: 0, recordUrl: null, mic: { on: false, level: 0.8, talkover: true, reverb: 0.2, available: false, error: null }, autoMix: false, fx1Assign: 'A', started: false, outputMode: 'stereo', outputDevice: '', outputChannels: 2, outputError: null };
  private listeners = new Set<Listener>();
  ready: Promise<void>;
  queue: Track[] = [];

  constructor() {
    this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)({ latencyHint: 'interactive' });
    this.ready = this.init();
  }

  private async init() {
    await this.ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}worklets/deck-processor.js`);
    const ctx = this.ctx;
    this.fx1 = new FxUnit(ctx); this.fx2 = new FxUnit(ctx);
    this.deckA = new Deck(ctx, 'A', this.fx1); this.deckB = new Deck(ctx, 'B', this.fx2);
    this.sampler = new Sampler(ctx);
    this.master = ctx.createGain(); this.master.gain.value = this.state.masterVol;
    this.limiter = ctx.createDynamicsCompressor(); this.limiter.threshold.value = -3; this.limiter.knee.value = 2; this.limiter.ratio.value = 12; this.limiter.attack.value = 0.002; this.limiter.release.value = 0.15;
    this.masterAnalyser = ctx.createAnalyser(); this.masterAnalyser.fftSize = 1024; this.masterAnalyser.smoothingTimeConstant = 0.7;
    this.xfA = ctx.createGain(); this.xfB = ctx.createGain();
    this.deckA.output.connect(this.xfA); this.deckB.output.connect(this.xfB);
    this.xfA.connect(this.master); this.xfB.connect(this.master);
    this.sampler.output.connect(this.master);
    this.master.connect(this.limiter); this.limiter.connect(this.masterAnalyser);

    // headphone cue bus (pre-fader signals of decks with PFL on)
    this.cueBus = ctx.createGain();
    this.deckA.pflOutput.connect(this.cueBus); this.deckB.pflOutput.connect(this.cueBus);
    this.deckA.pflOutput.gain.value = 0; this.deckB.pflOutput.gain.value = 0;

    // output routing: normal = master -> speakers. split cue = L: cue, R: master
    this.masterToOut = ctx.createGain(); this.cueToOut = ctx.createGain(); this.cueToOut.gain.value = 0;
    this.limiter.connect(this.masterToOut); this.masterToOut.connect(ctx.destination);
    this.splitter = ctx.createChannelSplitter(2); this.merger = ctx.createChannelMerger(2);
    this.splitMasterL = ctx.createGain(); this.splitCueR = ctx.createGain(); this.splitMasterL.gain.value = 0; this.splitCueR.gain.value = 0;
    this.limiter.connect(this.splitMasterL); this.splitMasterL.connect(this.merger, 0, 1); // master -> Right
    this.cueBus.connect(this.splitCueR); this.splitCueR.connect(this.merger, 0, 0);         // cue -> Left
    this.merger.connect(ctx.destination);

    // 4-channel routing for controllers with a built-in sound card (DDJ-FLX4: outputs 1-2 master, 3-4 headphones)
    const m4 = ctx.createChannelMerger(4); m4.channelInterpretation = 'discrete';
    const sM = ctx.createChannelSplitter(2); this.limiter.connect(sM); sM.connect(m4, 0, 0); sM.connect(m4, 1, 1);
    const hp = ctx.createGain(); this.hpCue = ctx.createGain(); this.hpMaster = ctx.createGain();
    this.cueBus.connect(this.hpCue); this.limiter.connect(this.hpMaster); this.hpCue.connect(hp); this.hpMaster.connect(hp);
    const sH = ctx.createChannelSplitter(2); hp.connect(sH); sH.connect(m4, 0, 2); sH.connect(m4, 1, 3);
    this.quadOut = ctx.createGain(); this.quadOut.gain.value = 0; this.quadOut.channelCountMode = 'explicit'; this.quadOut.channelCount = 4; this.quadOut.channelInterpretation = 'discrete';
    m4.connect(this.quadOut); this.quadOut.connect(ctx.destination);
    this.setCueMix(this.state.cueMix);
    this.state.outputChannels = ctx.destination.maxChannelCount;

    // mic
    this.micGain = ctx.createGain(); this.micGain.gain.value = 0;
    const micEq = ctx.createBiquadFilter(); micEq.type = 'highpass'; micEq.frequency.value = 120;
    const micComp = ctx.createDynamicsCompressor(); micComp.threshold.value = -20; micComp.ratio.value = 4;
    const conv = ctx.createConvolver(); conv.buffer = this.impulse(1.2);
    this.micReverbGain = ctx.createGain(); this.micReverbGain.gain.value = 0.2;
    this.micGain.connect(micEq); micEq.connect(micComp); micComp.connect(this.master);
    micComp.connect(conv); conv.connect(this.micReverbGain); this.micReverbGain.connect(this.master);
    this.state.mic.available = !!navigator.mediaDevices?.getUserMedia;

    // recording tap
    this.recDest = ctx.createMediaStreamDestination(); this.limiter.connect(this.recDest);

    const bump = () => this.emit();
    this.deckA.onChange = bump; this.deckB.onChange = bump; this.fx1.onChange = bump; this.fx2.onChange = bump; this.sampler.onChange = bump;
    this.deckA.onEnded = () => this.handleEnded(this.deckA); this.deckB.onEnded = () => this.handleEnded(this.deckB);
    this.setCrossfader(0);
    this.emit();
  }

  private impulse(sec: number) {
    const n = Math.floor(this.ctx.sampleRate * sec); const b = this.ctx.createBuffer(2, n, this.ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5); }
    return b;
  }

  subscribe(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  private emitScheduled = false;
  emit() {
    if (this.emitScheduled) return; this.emitScheduled = true;
    queueMicrotask(() => { this.emitScheduled = false; this.listeners.forEach(l => l()); });
  }

  async start() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
    await this.ready; this.state.started = true; this.emit();
  }

  deck(id: 'A' | 'B') { return id === 'A' ? this.deckA : this.deckB; }
  other(d: Deck) { return d === this.deckA ? this.deckB : this.deckA; }

  setCrossfader(v: number) {
    this.state.crossfader = v; const t = this.ctx.currentTime;
    let a: number, b: number;
    const x = (v + 1) / 2; // 0..1
    if (this.state.xfCurve === 'sharp') { a = x < 0.95 ? 1 : (1 - x) / 0.05; b = x > 0.05 ? 1 : x / 0.05; }
    else { a = Math.cos(x * Math.PI / 2); b = Math.sin(x * Math.PI / 2); }
    this.xfA.gain.setTargetAtTime(a, t, 0.01); this.xfB.gain.setTargetAtTime(b, t, 0.01);
    this.emit();
  }
  setXfCurve(c: 'smooth' | 'sharp') { this.state.xfCurve = c; this.setCrossfader(this.state.crossfader); }
  setMasterVol(v: number) { this.state.masterVol = v; this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01); this.emit(); }
  setPfl(deck: Deck, on: boolean) { deck.setPfl(on); deck.pflOutput.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.01); }
  setSplitCue(on: boolean) {
    this.state.splitCue = on; this.setOutputMode(this.state.outputMode);
  }
  /** Headphone mix knob: 0 = cue only, 1 = master only (used by the 4-channel output) */
  setCueMix(v: number) {
    this.state.cueMix = v; const t = this.ctx.currentTime;
    this.hpCue.gain.setTargetAtTime(Math.cos(v * Math.PI / 2), t, 0.01); this.hpMaster.gain.setTargetAtTime(Math.sin(v * Math.PI / 2), t, 0.01);
    this.emit();
  }
  /** Pick the audio output device (Chrome/Edge 110+: AudioContext.setSinkId) */
  async setOutputDevice(id: string) {
    this.state.outputError = null;
    try {
      const c = this.ctx as any;
      if (typeof c.setSinkId !== 'function') throw new Error('This browser cannot choose an output device — use Chrome or Edge, or set the controller as the system output.');
      await c.setSinkId(id); this.state.outputDevice = id;
    } catch (e: any) { this.state.outputError = e?.message || String(e); }
    this.state.outputChannels = this.ctx.destination.maxChannelCount;
    if (this.state.outputMode === 'quad') this.setOutputMode('quad'); else this.emit();
  }
  /** Switch between plain stereo and 4-channel (master 1-2 / headphones 3-4) output */
  setOutputMode(mode: 'stereo' | 'quad') {
    const dest = this.ctx.destination; const t = this.ctx.currentTime;
    this.state.outputChannels = dest.maxChannelCount;
    if (mode === 'quad' && dest.maxChannelCount < 4) {
      this.state.outputError = `The selected output has ${dest.maxChannelCount} channels. Pick the DDJ-FLX4 as the output device first (it has 4).`;
      mode = 'stereo';
    } else if (mode === 'quad') this.state.outputError = null;
    try {
      dest.channelCount = mode === 'quad' ? 4 : 2; dest.channelInterpretation = mode === 'quad' ? 'discrete' : 'speakers';
    } catch (e: any) { this.state.outputError = e?.message || String(e); mode = 'stereo'; }
    this.state.outputMode = mode;
    this.quadOut.gain.setTargetAtTime(mode === 'quad' ? 1 : 0, t, 0.02);
    const stereo = mode === 'stereo';
    this.masterToOut.gain.setTargetAtTime(stereo && !this.state.splitCue ? 1 : 0, t, 0.02);
    this.splitMasterL.gain.setTargetAtTime(stereo && this.state.splitCue ? 1 : 0, t, 0.02); this.splitCueR.gain.setTargetAtTime(stereo && this.state.splitCue ? 1 : 0, t, 0.02);
    this.emit();
  }
  async listOutputs(): Promise<{ id: string; label: string }[]> {
    try {
      let devs = await navigator.mediaDevices.enumerateDevices();
      // labels are hidden until the page has had a media permission; ask once (mic permission) if needed
      if (devs.some(d => d.kind === 'audiooutput' && !d.label)) {
        try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); devs = await navigator.mediaDevices.enumerateDevices(); } catch { }
      }
      return devs.filter(d => d.kind === 'audiooutput').map(d => ({ id: d.deviceId === 'default' ? '' : d.deviceId, label: d.label || 'Output ' + d.deviceId.slice(0, 6) }));
    } catch { return []; }
  }
  setFx1Assign(a: MasterState['fx1Assign']) {
    this.state.fx1Assign = a; this.deckA.setFxAssign(a === 'A' || a === 'both'); this.deckB.setFxAssign(a === 'B' || a === 'both'); this.emit();
  }
  masterLevel(): [number, number] {
    const d = new Uint8Array(this.masterAnalyser.fftSize); this.masterAnalyser.getByteTimeDomainData(d);
    let s = 0, peak = 0; for (let i = 0; i < d.length; i++) { const v = Math.abs((d[i] - 128) / 128); s += v * v; if (v > peak) peak = v; }
    return [Math.sqrt(s / d.length), peak];
  }

  // ---- mic ----
  async setMic(on: boolean) {
    try {
      if (on && !this.micStream) {
        this.micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        this.ctx.createMediaStreamSource(this.micStream).connect(this.micGain);
      }
      this.state.mic.on = on; this.state.mic.error = null;
      this.micGain.gain.setTargetAtTime(on ? this.state.mic.level : 0, this.ctx.currentTime, 0.02);
      const duck = on && this.state.mic.talkover ? 0.45 : 1;
      this.xfA.gain.cancelScheduledValues(0); this.setCrossfader(this.state.crossfader);
      this.master.gain.setTargetAtTime(this.state.masterVol * duck, this.ctx.currentTime, 0.05);
    } catch (e: any) { this.state.mic.error = e?.message || 'Microphone blocked'; this.state.mic.on = false; }
    this.emit();
  }
  setMicLevel(v: number) { this.state.mic.level = v; if (this.state.mic.on) this.micGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); this.emit(); }
  setMicReverb(v: number) { this.state.mic.reverb = v; this.micReverbGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); this.emit(); }
  setTalkover(on: boolean) { this.state.mic.talkover = on; if (this.state.mic.on) this.setMic(true); this.emit(); }

  // ---- recording ----
  startRecording() {
    if (this.state.recording) return;
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => MediaRecorder.isTypeSupported(m)) || '';
    this.recorder = new MediaRecorder(this.recDest.stream, mime ? { mimeType: mime, audioBitsPerSecond: 256000 } : undefined);
    this.recChunks = [];
    this.recorder.ondataavailable = e => { if (e.data.size) this.recChunks.push(e.data); };
    this.recorder.onstop = () => {
      const blob = new Blob(this.recChunks, { type: this.recorder?.mimeType || 'audio/webm' });
      if (this.state.recordUrl) URL.revokeObjectURL(this.state.recordUrl);
      this.state.recordUrl = URL.createObjectURL(blob); this.state.recording = false; this.emit();
    };
    this.recorder.start(1000);
    this.state.recording = true; this.state.recordSeconds = 0; this.state.recordUrl = null;
    this.recTimer = window.setInterval(() => { this.state.recordSeconds++; this.emit(); }, 1000);
    this.emit();
  }
  stopRecording() { if (this.recTimer) clearInterval(this.recTimer); this.recTimer = null; this.recorder?.stop(); }

  // ---- auto mix ----
  setAutoMix(on: boolean) { this.state.autoMix = on; this.emit(); }
  private handleEnded(deck: Deck) {
    if (!this.state.autoMix) return;
    const next = this.queue.shift(); if (next) this.loadAndPlayNext(deck, next);
  }
  private async loadAndPlayNext(deck: Deck, track: Track) {
    const other = this.other(deck);
    if (!isStreamTrack(track)) { await deck.load(track); deck.play(); }
    // crossfade over 8 seconds to the deck that just started
    const target = deck === this.deckA ? -1 : 1; const from = this.state.crossfader; const t0 = performance.now();
    const step = () => { const p = Math.min(1, (performance.now() - t0) / 8000); this.setCrossfader(from + (target - from) * p); if (p < 1) requestAnimationFrame(step); else if (other.state.playing) other.pause(); };
    requestAnimationFrame(step);
  }
  /** Manual "next" — fade to the other deck now (used by the AUTO MIX button and at track end) */
  async transition() {
    const playing = this.deckA.state.playing ? this.deckA : this.deckB;
    const other = this.other(playing);
    if (!other.loaded && this.queue.length) await other.load(this.queue.shift()!);
    if (!other.loaded) return;
    other.syncTo(playing); other.play();
    const target = other === this.deckA ? -1 : 1; const from = this.state.crossfader; const t0 = performance.now();
    const step = () => { const p = Math.min(1, (performance.now() - t0) / 8000); this.setCrossfader(from + (target - from) * p); if (p < 1) requestAnimationFrame(step); else playing.pause(); };
    requestAnimationFrame(step);
  }
  addToQueue(t: Track) { this.queue.push(t); this.emit(); }
  removeFromQueue(i: number) { this.queue.splice(i, 1); this.emit(); }
}

let engine: Engine | null = null;
export function getEngine() { if (!engine) engine = new Engine(); return engine; }

/*
 * Beat FX unit — modelled on the DDJ-SX3 FX1 / FX2 sections.
 * Each unit has three FX slots that can be switched on independently,
 * a global beat-length selector (tempo synced) and a depth (level/depth) knob.
 */
export type FxType = 'echo' | 'reverb' | 'flanger' | 'phaser' | 'crush' | 'lpf' | 'hpf' | 'gate' | 'roll' | 'none';
export const FX_TYPES: FxType[] = ['echo', 'reverb', 'flanger', 'phaser', 'crush', 'lpf', 'hpf', 'gate', 'roll'];
export const FX_LABEL: Record<FxType, string> = {
  echo: 'ECHO', reverb: 'REVERB', flanger: 'FLANGER', phaser: 'PHASER', crush: 'CRUSH',
  lpf: 'LPF', hpf: 'HPF', gate: 'TRANS', roll: 'ROLL', none: '—',
};
export const BEAT_DIVISIONS = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8];

function makeImpulse(ctx: BaseAudioContext, seconds: number, decay: number) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function makeCrushCurve(bits: number) {
  const n = 65536; const curve = new Float32Array(n);
  const steps = Math.pow(2, bits);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.round(x * steps) / steps; }
  return curve;
}

abstract class Effect {
  readonly input: GainNode; readonly output: GainNode;
  protected wet: GainNode; protected dry: GainNode;
  protected ctx: AudioContext;
  private _on = false;
  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain(); this.output = ctx.createGain();
    this.dry = ctx.createGain(); this.wet = ctx.createGain();
    this.input.connect(this.dry); this.dry.connect(this.output);
    this.wet.connect(this.output);
    this.wet.gain.value = 0;
  }
  get on() { return this._on; }
  setOn(on: boolean) { this._on = on; this.apply(); }
  protected depth = 0.5; protected beatSec = 0.5;
  setDepth(d: number) { this.depth = d; this.apply(); }
  setBeat(sec: number) { this.beatSec = sec; this.apply(); }
  protected abstract apply(): void;
  protected ramp(p: AudioParam, v: number, tc = 0.02) { p.setTargetAtTime(v, this.ctx.currentTime, tc); }
}

class Echo extends Effect {
  private delay: DelayNode; private fb: GainNode; private tone: BiquadFilterNode;
  constructor(ctx: AudioContext) {
    super(ctx);
    this.delay = ctx.createDelay(4); this.fb = ctx.createGain(); this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass'; this.tone.frequency.value = 5000;
    this.input.connect(this.delay); this.delay.connect(this.tone); this.tone.connect(this.fb); this.fb.connect(this.delay);
    this.tone.connect(this.wet);
    this.delay.delayTime.value = 0.5; this.fb.gain.value = 0.45;
  }
  protected apply() {
    this.ramp(this.delay.delayTime, Math.min(3.9, this.beatSec));
    this.ramp(this.fb.gain, this.on ? 0.2 + this.depth * 0.7 : 0);
    this.ramp(this.wet.gain, this.on ? 0.3 + this.depth * 0.6 : 0, 0.05);
  }
}

class Reverb extends Effect {
  private conv: ConvolverNode;
  constructor(ctx: AudioContext) {
    super(ctx);
    this.conv = ctx.createConvolver(); this.conv.buffer = makeImpulse(ctx, 2.5, 3);
    this.input.connect(this.conv); this.conv.connect(this.wet);
  }
  protected apply() {
    this.ramp(this.wet.gain, this.on ? this.depth * 1.2 : 0, 0.05);
    this.ramp(this.dry.gain, this.on ? 1 - this.depth * 0.4 : 1, 0.05);
  }
}

class Flanger extends Effect {
  private delay: DelayNode; private lfo: OscillatorNode; private lfoGain: GainNode; private fb: GainNode;
  constructor(ctx: AudioContext) {
    super(ctx);
    this.delay = ctx.createDelay(0.05); this.delay.delayTime.value = 0.005;
    this.lfo = ctx.createOscillator(); this.lfo.type = 'sine'; this.lfo.frequency.value = 0.25;
    this.lfoGain = ctx.createGain(); this.lfoGain.gain.value = 0.003;
    this.lfo.connect(this.lfoGain); this.lfoGain.connect(this.delay.delayTime); this.lfo.start();
    this.fb = ctx.createGain(); this.fb.gain.value = 0.5;
    this.input.connect(this.delay); this.delay.connect(this.fb); this.fb.connect(this.delay); this.delay.connect(this.wet);
  }
  protected apply() {
    this.ramp(this.lfo.frequency, 1 / Math.max(0.1, this.beatSec * 4));
    this.ramp(this.lfoGain.gain, 0.001 + this.depth * 0.004);
    this.ramp(this.fb.gain, this.on ? 0.3 + this.depth * 0.5 : 0);
    this.ramp(this.wet.gain, this.on ? 0.8 : 0, 0.05);
  }
}

class Phaser extends Effect {
  private stages: BiquadFilterNode[] = []; private lfo: OscillatorNode; private lfoGain: GainNode;
  constructor(ctx: AudioContext) {
    super(ctx);
    let node: AudioNode = this.input;
    for (let i = 0; i < 4; i++) {
      const f = ctx.createBiquadFilter(); f.type = 'allpass'; f.frequency.value = 800 * (i + 1); f.Q.value = 2;
      node.connect(f); node = f; this.stages.push(f);
    }
    node.connect(this.wet);
    this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 0.5; this.lfoGain = ctx.createGain(); this.lfoGain.gain.value = 600;
    this.lfo.connect(this.lfoGain); this.stages.forEach(s => this.lfoGain.connect(s.frequency)); this.lfo.start();
  }
  protected apply() {
    this.ramp(this.lfo.frequency, 1 / Math.max(0.1, this.beatSec * 2));
    this.ramp(this.lfoGain.gain, 200 + this.depth * 1200);
    this.ramp(this.wet.gain, this.on ? 1 : 0, 0.05);
    this.ramp(this.dry.gain, this.on ? 0.6 : 1, 0.05);
  }
}

class Crush extends Effect {
  private shaper: WaveShaperNode; private lp: BiquadFilterNode;
  constructor(ctx: AudioContext) {
    super(ctx);
    this.shaper = ctx.createWaveShaper(); this.shaper.curve = makeCrushCurve(6);
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 4000;
    this.input.connect(this.shaper); this.shaper.connect(this.lp); this.lp.connect(this.wet);
  }
  protected apply() {
    this.shaper.curve = makeCrushCurve(Math.round(10 - this.depth * 7));
    this.ramp(this.lp.frequency, 12000 - this.depth * 10000);
    this.ramp(this.wet.gain, this.on ? 1 : 0, 0.03);
    this.ramp(this.dry.gain, this.on ? 0 : 1, 0.03);
  }
}

class SweepFilter extends Effect {
  private filter: BiquadFilterNode;
  constructor(ctx: AudioContext, private kind: 'lowpass' | 'highpass') {
    super(ctx);
    this.filter = ctx.createBiquadFilter(); this.filter.type = kind; this.filter.Q.value = 4;
    this.input.connect(this.filter); this.filter.connect(this.wet);
  }
  protected apply() {
    const f = this.kind === 'lowpass' ? 20000 * Math.pow(0.01, this.depth) : 20 * Math.pow(400, this.depth);
    this.ramp(this.filter.frequency, f, 0.03);
    this.ramp(this.wet.gain, this.on ? 1 : 0, 0.03);
    this.ramp(this.dry.gain, this.on ? 0 : 1, 0.03);
  }
}

class Gate extends Effect {
  private lfo: OscillatorNode; private amp: GainNode; private shaper: WaveShaperNode;
  constructor(ctx: AudioContext) {
    super(ctx);
    this.amp = ctx.createGain(); this.amp.gain.value = 0;
    this.lfo = ctx.createOscillator(); this.lfo.type = 'square'; this.lfo.frequency.value = 4;
    this.shaper = ctx.createWaveShaper();
    const c = new Float32Array(3); c[0] = 0; c[1] = 0.5; c[2] = 1; this.shaper.curve = c; // -1..1 -> 0..1
    this.lfo.connect(this.shaper); this.shaper.connect(this.amp.gain); this.lfo.start();
    this.input.connect(this.amp); this.amp.connect(this.wet);
  }
  protected apply() {
    this.ramp(this.lfo.frequency, 1 / Math.max(0.02, this.beatSec));
    this.ramp(this.wet.gain, this.on ? 1 : 0, 0.01);
    this.ramp(this.dry.gain, this.on ? 1 - this.depth : 1, 0.01);
  }
}

class Roll extends Effect {
  // captures `beat` seconds of audio and repeats it (delay w/ 100% feedback, input muted while on)
  private delay: DelayNode; private fb: GainNode; private inGain: GainNode;
  constructor(ctx: AudioContext) {
    super(ctx);
    this.delay = ctx.createDelay(4); this.fb = ctx.createGain(); this.inGain = ctx.createGain();
    this.input.connect(this.inGain); this.inGain.connect(this.delay); this.delay.connect(this.fb); this.fb.connect(this.delay);
    this.delay.connect(this.wet);
    this.fb.gain.value = 0;
  }
  protected apply() {
    if (this.on) {
      this.delay.delayTime.value = Math.min(3.9, this.beatSec);
      this.fb.gain.setValueAtTime(1, this.ctx.currentTime);
      this.inGain.gain.setValueAtTime(1, this.ctx.currentTime);
      this.inGain.gain.setValueAtTime(0, this.ctx.currentTime + this.beatSec);
      this.wet.gain.setValueAtTime(1, this.ctx.currentTime); this.dry.gain.setValueAtTime(0, this.ctx.currentTime);
    } else {
      this.fb.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
      this.inGain.gain.cancelScheduledValues(this.ctx.currentTime); this.inGain.gain.setValueAtTime(1, this.ctx.currentTime);
      this.ramp(this.wet.gain, 0, 0.02); this.ramp(this.dry.gain, 1, 0.02);
    }
  }
}

export function createEffect(ctx: AudioContext, type: FxType): Effect | null {
  switch (type) {
    case 'echo': return new Echo(ctx);
    case 'reverb': return new Reverb(ctx);
    case 'flanger': return new Flanger(ctx);
    case 'phaser': return new Phaser(ctx);
    case 'crush': return new Crush(ctx);
    case 'lpf': return new SweepFilter(ctx, 'lowpass');
    case 'hpf': return new SweepFilter(ctx, 'highpass');
    case 'gate': return new Gate(ctx);
    case 'roll': return new Roll(ctx);
    default: return null;
  }
}

export interface FxSlotState { type: FxType; on: boolean; }
export interface FxUnitState { slots: FxSlotState[]; beat: number; depth: number; }

export class FxUnit {
  readonly input: GainNode; readonly output: GainNode;
  private ctx: AudioContext;
  private effects: (Effect | null)[] = [null, null, null];
  state: FxUnitState = { slots: [{ type: 'echo', on: false }, { type: 'lpf', on: false }, { type: 'reverb', on: false }], beat: 1, depth: 0.5 };
  private bpm = 120;
  onChange?: () => void;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain(); this.output = ctx.createGain();
    this.rebuild();
  }

  private rebuild() {
    this.input.disconnect();
    this.effects.forEach(e => e && e.output.disconnect());
    this.effects = this.state.slots.map(s => createEffect(this.ctx, s.type));
    let node: AudioNode = this.input;
    this.effects.forEach((e, i) => { if (e) { node.connect(e.input); node = e.output; e.setOn(this.state.slots[i].on); } });
    node.connect(this.output);
    this.setBpm(this.bpm); this.setDepth(this.state.depth);
  }

  setSlotType(i: number, type: FxType) { this.state.slots[i] = { type, on: false }; this.rebuild(); this.onChange?.(); }
  toggleSlot(i: number, on?: boolean) {
    const v = on ?? !this.state.slots[i].on; this.state.slots[i].on = v; this.effects[i]?.setOn(v); this.onChange?.();
  }
  setDepth(d: number) { this.state.depth = d; this.effects.forEach(e => e?.setDepth(d)); this.onChange?.(); }
  setBeat(b: number) { this.state.beat = b; this.setBpm(this.bpm); this.onChange?.(); }
  setBpm(bpm: number) { this.bpm = bpm || 120; const sec = (60 / this.bpm) * this.state.beat; this.effects.forEach(e => e?.setBeat(sec)); }
}

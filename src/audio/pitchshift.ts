/*
 * "Jungle" style pitch shifter built from native Web Audio nodes
 * (two modulated delay lines cross-faded with a triangle window).
 * Used for KEY LOCK (master tempo) and KEY SHIFT (+/- semitones).
 */
const DELAY_TIME = 0.100;
const FADE_TIME = 0.050;
const BUFFER_TIME = 0.100;

function createDelayTimeBuffer(ctx: BaseAudioContext, activeTime: number, fadeTime: number, shiftUp: boolean) {
  const length1 = activeTime * ctx.sampleRate;
  const length2 = (activeTime - 2 * fadeTime) * ctx.sampleRate;
  const length = length1 + length2;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const p = buffer.getChannelData(0);
  for (let i = 0; i < length; ++i) {
    if (i < length1) p[i] = shiftUp ? (length1 - i) / length1 : i / length1;
    else p[i] = 0;
  }
  return buffer;
}

function createFadeBuffer(ctx: BaseAudioContext, activeTime: number, fadeTime: number) {
  const length1 = activeTime * ctx.sampleRate;
  const length2 = (activeTime - 2 * fadeTime) * ctx.sampleRate;
  const length = length1 + length2;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const p = buffer.getChannelData(0);
  const fadeLength = fadeTime * ctx.sampleRate;
  const fadeIndex1 = fadeLength;
  const fadeIndex2 = length1 - fadeLength;
  for (let i = 0; i < length; ++i) {
    let value = 0;
    if (i < length1) {
      if (i < fadeIndex1) value = Math.sqrt(i / fadeLength);
      else if (i >= fadeIndex2) value = Math.sqrt(1 - (i - fadeIndex2) / fadeLength);
      else value = 1;
    }
    p[i] = value;
  }
  return buffer;
}

export class PitchShifter {
  readonly input: GainNode;
  readonly output: GainNode;
  private ctx: AudioContext;
  private mod1Gain: GainNode; private mod2Gain: GainNode; private mod3Gain: GainNode; private mod4Gain: GainNode;
  private mod1: AudioBufferSourceNode; private mod2: AudioBufferSourceNode; private mod3: AudioBufferSourceNode; private mod4: AudioBufferSourceNode;
  private modGain1: GainNode; private modGain2: GainNode;
  private delay1: DelayNode; private delay2: DelayNode;
  private dry: GainNode; private wet: GainNode;
  private _semitones = 0;
  private _bypass = true;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();

    const shiftDownBuffer = createDelayTimeBuffer(ctx, BUFFER_TIME, FADE_TIME, false);
    const shiftUpBuffer = createDelayTimeBuffer(ctx, BUFFER_TIME, FADE_TIME, true);
    const fadeBuffer = createFadeBuffer(ctx, BUFFER_TIME, FADE_TIME);

    const mk = (buf: AudioBuffer) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; return s; };
    this.mod1 = mk(shiftDownBuffer); this.mod2 = mk(shiftDownBuffer);
    this.mod3 = mk(shiftUpBuffer); this.mod4 = mk(shiftUpBuffer);
    this.mod1Gain = ctx.createGain(); this.mod2Gain = ctx.createGain();
    this.mod3Gain = ctx.createGain(); this.mod4Gain = ctx.createGain();
    this.mod3Gain.gain.value = 0; this.mod4Gain.gain.value = 0;
    this.mod1.connect(this.mod1Gain); this.mod2.connect(this.mod2Gain);
    this.mod3.connect(this.mod3Gain); this.mod4.connect(this.mod4Gain);
    this.modGain1 = ctx.createGain(); this.modGain2 = ctx.createGain();
    this.delay1 = ctx.createDelay(1); this.delay2 = ctx.createDelay(1);
    this.mod1Gain.connect(this.modGain1); this.mod3Gain.connect(this.modGain1);
    this.mod2Gain.connect(this.modGain2); this.mod4Gain.connect(this.modGain2);
    this.modGain1.connect(this.delay1.delayTime); this.modGain2.connect(this.delay2.delayTime);

    const fade1 = mk(fadeBuffer); const fade2 = mk(fadeBuffer);
    const mix1 = ctx.createGain(); const mix2 = ctx.createGain();
    mix1.gain.value = 0; mix2.gain.value = 0;
    fade1.connect(mix1.gain); fade2.connect(mix2.gain);

    this.input.connect(this.dry); this.dry.connect(this.output);
    this.input.connect(this.delay1); this.input.connect(this.delay2);
    this.delay1.connect(mix1); this.delay2.connect(mix2);
    mix1.connect(this.wet); mix2.connect(this.wet);
    this.wet.connect(this.output);

    const t = ctx.currentTime + 0.05;
    const t2 = t + BUFFER_TIME - FADE_TIME;
    this.mod1.start(t); this.mod2.start(t2); this.mod3.start(t); this.mod4.start(t2);
    fade1.start(t); fade2.start(t2);

    this.setDelay(DELAY_TIME);
    this.setBypass(true);
  }

  private setDelay(d: number) {
    this.modGain1.gain.setTargetAtTime(0.5 * d, this.ctx.currentTime, 0.01);
    this.modGain2.gain.setTargetAtTime(0.5 * d, this.ctx.currentTime, 0.01);
  }

  /** ratio: 2 = up an octave, 0.5 = down an octave */
  setPitchRatio(ratio: number) {
    const semis = 12 * Math.log2(Math.max(0.05, ratio));
    this.setSemitones(semis);
  }

  setSemitones(semis: number) {
    this._semitones = semis;
    const pitchOffset = Math.pow(2, semis / 12) - 1;
    const t = this.ctx.currentTime;
    if (pitchOffset > 0) {
      this.mod1Gain.gain.setTargetAtTime(0, t, 0.01); this.mod2Gain.gain.setTargetAtTime(0, t, 0.01);
      this.mod3Gain.gain.setTargetAtTime(1, t, 0.01); this.mod4Gain.gain.setTargetAtTime(1, t, 0.01);
    } else {
      this.mod1Gain.gain.setTargetAtTime(1, t, 0.01); this.mod2Gain.gain.setTargetAtTime(1, t, 0.01);
      this.mod3Gain.gain.setTargetAtTime(0, t, 0.01); this.mod4Gain.gain.setTargetAtTime(0, t, 0.01);
    }
    this.setDelay(DELAY_TIME * Math.abs(pitchOffset));
    this.updateMix();
  }

  get semitones() { return this._semitones; }

  setBypass(b: boolean) { this._bypass = b; this.updateMix(); }
  get bypass() { return this._bypass; }

  private updateMix() {
    const t = this.ctx.currentTime;
    const active = !this._bypass && Math.abs(this._semitones) > 0.01;
    this.dry.gain.setTargetAtTime(active ? 0 : 1, t, 0.01);
    this.wet.gain.setTargetAtTime(active ? 1 : 0, t, 0.01);
  }
}

/*
 * DeckProcessor — a turntable-style sample player running inside the audio thread.
 *
 * Unlike AudioBufferSourceNode it supports:
 *   - arbitrary (including negative) playback rate  -> scratching, reverse, censor
 *   - sample-accurate seamless loops                -> auto loop, loop roll, slicer
 *   - slip mode (ghost playhead keeps running while you scratch / loop / roll)
 *   - live position reporting for waveforms and beat sync
 *
 * Parameters:
 *   tempo  (k-rate) - base playback rate, 1 = original speed (pitch fader + sync)
 *   jog    (a-rate) - absolute rate while the platter is touched (vinyl mode)
 *   nudge  (a-rate) - multiplier applied to tempo while the platter edge is dragged
 */
class DeckProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'tempo', defaultValue: 1, minValue: -4, maxValue: 4, automationRate: 'k-rate' },
      { name: 'jog', defaultValue: 0, minValue: -64, maxValue: 64, automationRate: 'a-rate' },
      { name: 'nudge', defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: 'a-rate' },
    ];
  }

  constructor() {
    super();
    this.channels = null;   // Float32Array[]
    this.length = 0;
    this.pos = 0;           // fractional sample position
    this.ghost = 0;         // slip-mode ghost position
    this.playing = false;
    this.jogActive = false;
    this.slip = false;
    this.loop = { active: false, start: 0, end: 0 };
    this.reportEvery = 512;
    this.sinceReport = 0;
    this.port.onmessage = (e) => this.handle(e.data);
  }

  handle(m) {
    switch (m.type) {
      case 'load':
        this.channels = m.channels;
        this.length = m.channels.length ? m.channels[0].length : 0;
        this.pos = 0; this.ghost = 0; this.playing = false;
        this.loop.active = false;
        this.report(true);
        break;
      case 'play':
        if (!this.channels) return;
        if (this.pos >= this.length - 1) this.pos = 0;
        this.playing = true; this.ghost = this.pos; this.report(true);
        break;
      case 'pause':
        this.playing = false; this.report(true);
        break;
      case 'seek':
        this.pos = Math.max(0, Math.min(this.length - 1, m.pos));
        if (!this.slip) this.ghost = this.pos;
        this.report(true);
        break;
      case 'jog':
        this.jogActive = !!m.active;
        break;
      case 'slip':
        if (m.on && !this.slip) this.ghost = this.pos;
        if (!m.on && this.slip) { this.pos = Math.max(0, Math.min(this.length - 1, this.ghost)); }
        this.slip = !!m.on;
        break;
      case 'loop':
        this.loop.active = !!m.active;
        if (m.start !== undefined) this.loop.start = m.start;
        if (m.end !== undefined) this.loop.end = m.end;
        break;
      case 'slipRelease':
        // e.g. end of a loop roll / slicer press while slip is on -> return to ghost
        if (this.slip) this.pos = Math.max(0, Math.min(this.length - 1, this.ghost));
        break;
    }
  }

  report(force) {
    this.port.postMessage({ type: 'pos', pos: this.pos, ghost: this.ghost, playing: this.playing });
  }

  process(inputs, outputs, params) {
    const out = outputs[0];
    const nCh = out.length;
    const n = out[0].length;
    if (!this.channels || !this.length) {
      for (let c = 0; c < nCh; c++) out[c].fill(0);
      return true;
    }
    const tempo = params.tempo[0];
    const jogArr = params.jog;
    const nudgeArr = params.nudge;
    const L = this.length;
    const loop = this.loop;
    const chans = this.channels;
    const srcCh = chans.length;

    for (let i = 0; i < n; i++) {
      const jog = jogArr.length > 1 ? jogArr[i] : jogArr[0];
      const nudge = nudgeArr.length > 1 ? nudgeArr[i] : nudgeArr[0];
      let rate;
      if (this.jogActive) rate = jog;              // vinyl mode: platter dictates speed
      else if (this.playing) rate = tempo * nudge; // normal playback
      else rate = 0;

      // ghost playhead keeps flowing at the nominal tempo when slip is on
      if (this.slip && this.playing) this.ghost += tempo;
      else if (!this.slip) this.ghost = this.pos;

      if (rate !== 0) {
        this.pos += rate;
        if (loop.active && loop.end > loop.start) {
          const len = loop.end - loop.start;
          if (rate > 0 && this.pos >= loop.end) this.pos -= len;
          else if (rate < 0 && this.pos < loop.start) this.pos += len;
        }
        if (this.pos >= L - 1) {
          this.pos = L - 1;
          if (this.playing && !this.jogActive) {
            this.playing = false;
            this.port.postMessage({ type: 'ended' });
          }
        } else if (this.pos < 0) {
          this.pos = 0;
        }
      }

      // linear interpolation read
      const p = this.pos;
      const i0 = p | 0;
      const frac = p - i0;
      const i1 = i0 + 1 < L ? i0 + 1 : i0;
      for (let c = 0; c < nCh; c++) {
        const src = chans[c < srcCh ? c : srcCh - 1];
        out[c][i] = rate === 0 ? 0 : src[i0] + (src[i1] - src[i0]) * frac;
      }
    }

    this.sinceReport += n;
    if (this.sinceReport >= this.reportEvery) {
      this.sinceReport = 0;
      this.report(false);
    }
    return true;
  }
}

registerProcessor('deck-processor', DeckProcessor);

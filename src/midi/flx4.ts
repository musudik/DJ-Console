/*
 * Pioneer DDJ-FLX4 driver.
 *
 * MIDI numbers follow the community-verified Mixxx mapping (Pioneer-DDJ-FLX4.midi.xml / -script.js).
 * The FLX4 is class-compliant: no driver needed, Web MIDI (Chrome / Edge) sees it as "DDJ-FLX4".
 *
 * Message layout
 *   deck 1 buttons  0x90 (note)   deck 2 buttons 0x91        mixer/browser CC  0xB6   browser notes 0x96
 *   deck 1 CCs      0xB0          deck 2 CCs     0xB1        beat FX notes 0x94/0x95, level CC 0xB4
 *   deck 1 pads     0x97 (0x98 with SHIFT)   deck 2 pads 0x99 (0x9A with SHIFT)
 *   14-bit controls send MSB on n and LSB on n + 0x20.  Jogs / browse knob are relative (64 = no move).
 *   The pad note number encodes the pad mode the hardware is in: (group << 4) | pad.
 */
import { Engine } from '../audio/engine';
import { Deck, PadMode, isStreamTrack } from '../audio/deck';
import { FxUnit, FX_TYPES, BEAT_DIVISIONS } from '../audio/fx';
import { padPress, padInfo } from '../ui/Pads';
import { browseBus } from './browse';
import { loadSettings } from '../sources/settings';
import { streams } from '../store';

export type DeckId = 'A' | 'B';
type Kind = 'button' | 'fader' | 'knob' | 'jog' | 'encoder' | 'touch';
export interface Flx4Control { key: string; label: string; status: number; d1: number; kind: Kind; deck?: DeckId; shiftD1?: number; shiftLabel?: string }

/* ---------- the control table (also drives the MIDI monitor and the virtual controller) ---------- */
const deckButtons: [string, number, number | undefined, string | undefined][] = [
  ['SHIFT', 0x3F, undefined, undefined], ['PLAY/PAUSE', 0x0B, 0x0E, 'CENSOR'], ['CUE', 0x0C, 0x48, 'JUMP TO START'],
  ['BEAT SYNC', 0x58, 0x60, 'TEMPO RANGE'], ['LOOP IN', 0x10, 0x4C, 'LOOP ½'], ['LOOP OUT', 0x11, 0x4E, 'LOOP ×2'],
  ['RELOOP/EXIT', 0x4D, 0x50, 'RELOOP + STOP'], ['CUE/LOOP CALL ◀', 0x51, 0x3E, 'JUMP −32'], ['CUE/LOOP CALL ▶', 0x53, 0x3D, 'JUMP +32'],
  ['CH CUE', 0x54, 0x68, 'QUANTIZE'], ['HOT CUE', 0x1B, 0x69, 'KEYBOARD'], ['PAD FX 1', 0x1E, 0x6B, 'PAD FX 2'],
  ['BEAT JUMP', 0x20, 0x6D, 'BEAT LOOP'], ['SAMPLER', 0x22, 0x6F, 'KEY SHIFT'],
];
export const FLX4_CONTROLS: Flx4Control[] = [];
(['A', 'B'] as DeckId[]).forEach((deck, n) => {
  for (const [label, d1, s1, sl] of deckButtons) FLX4_CONTROLS.push({ key: `${deck}.${label}`, label, status: 0x90 + n, d1, kind: 'button', deck, shiftD1: s1, shiftLabel: sl });
  FLX4_CONTROLS.push({ key: `${deck}.JOG TOUCH`, label: 'JOG TOUCH', status: 0x90 + n, d1: 0x36, kind: 'touch', deck, shiftD1: 0x67, shiftLabel: 'JOG TOUCH (SEARCH)' });
  FLX4_CONTROLS.push({ key: `${deck}.JOG`, label: 'JOG PLATTER', status: 0xB0 + n, d1: 0x22, kind: 'jog', deck, shiftD1: 0x29, shiftLabel: 'JOG SEARCH' });
  FLX4_CONTROLS.push({ key: `${deck}.JOG RING`, label: 'JOG (PITCH BEND)', status: 0xB0 + n, d1: 0x23, kind: 'jog', deck });
  FLX4_CONTROLS.push({ key: `${deck}.JOG SIDE`, label: 'JOG SIDE', status: 0xB0 + n, d1: 0x21, kind: 'jog', deck });
  for (const [label, d1, kind] of [['TEMPO', 0x00, 'fader'], ['CH FADER', 0x13, 'fader'], ['TRIM', 0x04, 'knob'], ['EQ HI', 0x07, 'knob'], ['EQ MID', 0x0B, 'knob'], ['EQ LOW', 0x0F, 'knob']] as [string, number, Kind][])
    FLX4_CONTROLS.push({ key: `${deck}.${label}`, label, status: 0xB0 + n, d1, kind, deck });
  FLX4_CONTROLS.push({ key: `${deck}.CFX`, label: 'CFX (FILTER)', status: 0xB6, d1: n ? 0x18 : 0x17, kind: 'knob', deck });
});
FLX4_CONTROLS.push(
  { key: 'CROSSFADER', label: 'CROSSFADER', status: 0xB6, d1: 0x1F, kind: 'fader' },
  { key: 'HEADPHONES MIX', label: 'HEADPHONES MIX', status: 0xB6, d1: 0x0C, kind: 'knob' },
  { key: 'BROWSE', label: 'BROWSE', status: 0xB6, d1: 0x40, kind: 'encoder', shiftD1: 0x64, shiftLabel: 'BROWSE (PAGE)' },
  { key: 'BROWSE PRESS', label: 'BROWSE PRESS', status: 0x96, d1: 0x41, kind: 'button', shiftD1: 0x42, shiftLabel: 'BROWSE PRESS (BACK)' },
  { key: 'LOAD A', label: 'LOAD 1', status: 0x96, d1: 0x46, kind: 'button' },
  { key: 'LOAD B', label: 'LOAD 2', status: 0x96, d1: 0x47, kind: 'button' },
  { key: 'FX SELECT', label: 'BEAT FX SELECT', status: 0x94, d1: 0x63, kind: 'button', shiftD1: 0x64, shiftLabel: 'BEAT FX SELECT (BACK)' },
  { key: 'FX BEAT LEFT', label: 'BEAT ◀', status: 0x94, d1: 0x4A, kind: 'button' },
  { key: 'FX BEAT RIGHT', label: 'BEAT ▶', status: 0x94, d1: 0x4B, kind: 'button' },
  { key: 'FX ON', label: 'BEAT FX ON/OFF', status: 0x94, d1: 0x47, kind: 'button', shiftD1: 0x43, shiftLabel: 'BEAT FX ALL OFF' },
  { key: 'FX CH1', label: 'FX CH SELECT 1', status: 0x94, d1: 0x10, kind: 'button' },
  { key: 'FX CH2', label: 'FX CH SELECT 2', status: 0x95, d1: 0x11, kind: 'button' },
  { key: 'FX LEVEL', label: 'BEAT FX LEVEL/DEPTH', status: 0xB4, d1: 0x02, kind: 'knob' },
);

/** Pad groups, in the order the FLX4 encodes them in the pad note number (group << 4) */
export const PAD_GROUPS: { mode: PadMode; label: string }[] = [
  { mode: 'hotcue', label: 'HOT CUE' }, { mode: 'padfx', label: 'PAD FX 1' }, { mode: 'jump', label: 'BEAT JUMP' }, { mode: 'sampler', label: 'SAMPLER' },
  { mode: 'pitch', label: 'KEYBOARD' }, { mode: 'roll', label: 'PAD FX 2' }, { mode: 'beatloop', label: 'BEAT LOOP' }, { mode: 'keyshift', label: 'KEY SHIFT' },
];
const MODE_BUTTONS: Record<number, number> = { 0x1B: 0, 0x1E: 1, 0x20: 2, 0x22: 3, 0x69: 4, 0x6B: 5, 0x6D: 6, 0x6F: 7 };
export const padStatus = (deck: DeckId, shift: boolean) => (deck === 'A' ? 0x97 : 0x99) + (shift ? 1 : 0);
export const groupOfMode = (m: PadMode) => PAD_GROUPS.findIndex(g => g.mode === m);

const hx = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
const NAME = new Map<string, string>();
for (const c of FLX4_CONTROLS) {
  const who = c.deck ? `Deck ${c.deck === 'A' ? 1 : 2} ` : '';
  NAME.set(`${c.status}:${c.d1}`, who + c.label);
  if (c.shiftD1 !== undefined) NAME.set(`${c.status}:${c.shiftD1}`, who + 'SHIFT+' + (c.shiftLabel || c.label));
  if (c.kind === 'fader' || c.kind === 'knob') if (c.status !== 0xB4) NAME.set(`${c.status}:${c.d1 + 0x20}`, who + c.label + ' (fine)');
}
/** Human-readable name of a FLX4 message, for the MIDI monitor */
export function describeFlx4(st: number, d1: number): string {
  if (st >= 0x97 && st <= 0x9A) {
    const deck = st <= 0x98 ? 1 : 2; const shift = st === 0x98 || st === 0x9A;
    return `Deck ${deck} ${shift ? 'SHIFT+' : ''}PAD ${(d1 & 7) + 1} · ${PAD_GROUPS[(d1 >> 4) & 7]?.label || 'mode ' + (d1 >> 4)}`;
  }
  if (st === 0x9F) return 'Track-loaded animation';
  if ((st === 0xB0 || st === 0xB1) && d1 === 0x02) return `Deck ${st - 0xAF} VU meter`;
  if (st === 0xF0) return 'Keep-alive / position query (SysEx)';
  return NAME.get(`${st}:${d1}`) || `#${hx(d1)}`;
}

/* ---------- the driver ---------- */
const TICKS_PER_REV = 720;      // jog resolution used by rekordbox / Mixxx for the FLX4
const SEC_PER_REV = 1.8;        // 33⅓ rpm
const KEEPALIVE = [0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xF7];

export class Flx4 {
  /** send bytes to the hardware (null when no FLX4 output is connected) */
  out: ((bytes: number[]) => void) | null = null;
  sysexOut = false;
  /** LED values as last sent — the virtual controller renders these */
  leds = new Map<string, number>();
  onLeds: () => void = () => { };
  shift: Record<DeckId, boolean> = { A: false, B: false };
  fxTarget: 'A' | 'B' | 'both' = 'A';
  fxTypeIdx = 0;
  /** last status shown on the virtual controller's display */
  lastAction = '';

  private msb = new Map<string, number>();
  private lsb = new Map<string, number>();
  private cuePreview: Record<DeckId, boolean> = { A: false, B: false };
  private scratch: Record<DeckId, { on: boolean; acc: number; vel: number; last: number; timer: number | null }> = {
    A: { on: false, acc: 0, vel: 0, last: 0, timer: null }, B: { on: false, acc: 0, vel: 0, last: 0, timer: null },
  };
  private bendReset: Record<DeckId, number | null> = { A: null, B: null };
  private tempoLocked: Record<DeckId, boolean> = { A: true, B: true };
  private lastHwTempo: Record<DeckId, number | null> = { A: null, B: null };
  private loadedId: Record<DeckId, string | null> = { A: null, B: null };
  private streamPlaying: Record<DeckId, boolean> = { A: false, B: false };
  private ledTimer: number | null = null; private aliveTimer: number | null = null;

  constructor(private engine: Engine) { }

  start() {
    if (this.ledTimer) return;
    this.leds.clear();
    this.send([0x9F, 0x00, 0x7F]); this.send([0x9F, 0x01, 0x7F]); // "track loaded" swirl on both jogs = hello
    this.ledTimer = window.setInterval(() => this.refreshLeds(), 40);
    if (this.sysexOut) { this.sendSysex(); this.aliveTimer = window.setInterval(() => this.sendSysex(), 250); } // also asks the FLX4 to report its knob/fader positions
  }
  stop() {
    if (this.ledTimer) clearInterval(this.ledTimer); if (this.aliveTimer) clearInterval(this.aliveTimer);
    this.ledTimer = this.aliveTimer = null;
    // lights off
    for (const k of Array.from(this.leds.keys())) { const [s, d] = k.split(':').map(Number); this.send([s, d, 0]); }
  }
  private sendSysex() { try { this.out?.(KEEPALIVE); } catch { } }
  private send(b: number[]) { try { this.out?.(b); } catch { } }
  private led(status: number, d1: number, v: number) {
    const k = `${status}:${d1}`; if (this.leds.get(k) === v) return false;
    this.leds.set(k, v); this.send([status, d1, v]); return true;
  }

  private settings() { return loadSettings(); }
  private deck(id: DeckId) { return this.engine.deck(id); }
  private fxUnits(): FxUnit[] { return this.fxTarget === 'both' ? [this.engine.fx1, this.engine.fx2] : [this.fxTarget === 'A' ? this.engine.fx1 : this.engine.fx2]; }
  private fxDecks(): Deck[] { return this.fxTarget === 'both' ? [this.engine.deckA, this.engine.deckB] : [this.engine.deck(this.fxTarget)]; }
  private note(msg: string) { this.lastAction = msg; }

  /** Entry point for every incoming message (hardware or virtual) */
  handle(data: ArrayLike<number>) {
    let st = data[0]; const d1 = data[1]; let v = data[2] ?? 0;
    if (st >= 0xF0) return;
    if ((st >> 4) === 8) { st += 0x10; v = 0; }       // note-off → note-on with velocity 0
    const type = st >> 4, ch = st & 0x0F;
    if (type === 0xB) this.cc(ch, d1, v);
    else if (type === 0x9) this.noteMsg(ch, d1, v > 0);
  }

  /* ----- CC: faders, knobs, jogs, browse ----- */
  private val14(st: number, d1: number, v: number): number | null {
    // MSB arrives on d1, LSB on d1 + 0x20; combine whichever arrived last with the stored other half
    const key = (n: number) => `${st}:${n}`;
    if (d1 >= 0x20) { this.lsb.set(key(d1 - 0x20), v); const m = this.msb.get(key(d1 - 0x20)); return m === undefined ? null : ((m << 7) | v) / 16383; }
    this.msb.set(key(d1), v); return ((v << 7) | (this.lsb.get(key(d1)) ?? 0)) / 16383;
  }

  private cc(ch: number, d1: number, v: number) {
    const e = this.engine;
    if (ch === 0 || ch === 1) {
      const id: DeckId = ch === 0 ? 'A' : 'B'; const deck = this.deck(id);
      if (d1 === 0x21 || d1 === 0x22 || d1 === 0x23 || d1 === 0x29) return this.jog(id, d1, v - 64);
      const base = d1 >= 0x20 ? d1 - 0x20 : d1; const x = this.val14(0xB0 + ch, d1, v); if (x === null) return;
      switch (base) {
        case 0x00: return this.tempo(id, x);
        case 0x13: deck.setFader(x); return;
        case 0x04: deck.setTrim(x * 2); return;
        case 0x07: deck.setEq('high', x * 2 - 1); return;
        case 0x0B: deck.setEq('mid', x * 2 - 1); return;
        case 0x0F: deck.setEq('low', x * 2 - 1); return;
      }
      return;
    }
    if (ch === 6) {
      if (d1 === 0x40 || d1 === 0x64) { const delta = v > 64 ? v - 128 : v; browseBus.move(d1 === 0x64 ? delta * 10 : delta); return; }
      const base = d1 >= 0x20 ? d1 - 0x20 : d1; const x = this.val14(0xB6, d1, v); if (x === null) return;
      switch (base) {
        case 0x1F: e.setCrossfader(x * 2 - 1); return;
        case 0x0C: e.setCueMix(x); return;
        case 0x17: case 0x18: { let f = x * 2 - 1; if (Math.abs(f) < 0.04) f = 0; this.deck(base === 0x17 ? 'A' : 'B').setFilter(f); return; }
      }
      return;
    }
    if (ch === 4 && d1 === 0x02) { const depth = v / 127; this.fxUnits().forEach(u => u.setDepth(depth)); return; }
  }

  private tempo(id: DeckId, x: number) {
    const deck = this.deck(id); const r = deck.state.tempoRange;
    const target = 1 + (x - 0.5) * 2 * r * (this.settings().tempoInvert ? -1 : 1);   // Pioneer: fader up = slower
    const prev = this.lastHwTempo[id]; this.lastHwTempo[id] = target;
    if (deck.state.sync) return;                                      // synced decks ignore the fader (like rekordbox)
    if (this.tempoLocked[id]) {
      // soft takeover: only grab the tempo once the fader passes the current value
      const cur = deck.state.tempo;
      if (Math.abs(target - cur) < 0.003 || (prev !== null && (prev - cur) * (target - cur) <= 0)) this.tempoLocked[id] = false;
      else { this.note(`Deck ${id === 'A' ? 1 : 2}: move the tempo fader to ${((cur - 1) * 100).toFixed(1)}% to pick it up`); return; }
    }
    if (isStreamTrack(deck.state.track)) { const s = streams.get(id); if (s && 'setRate' in s.player) (s.player as any).setRate(target); }
    deck.setTempo(target);
  }

  /* ----- jog wheels ----- */
  private jog(id: DeckId, ctrl: number, ticks: number) {
    const deck = this.deck(id); if (!deck.loaded) return;
    const sc = this.scratch[id];
    if (ctrl === 0x29) { deck.seek(deck.position + ticks * 0.25); return; }             // SHIFT + platter = fast search
    if (ctrl === 0x22 && sc.on) { sc.acc += ticks; return; }                               // vinyl scratch
    // pitch bend (side ring, or platter with vinyl mode off / not touched)
    if (deck.state.playing) {
      deck.nudge(Math.max(0.6, Math.min(1.4, 1 + ticks * 0.035)));
      if (this.bendReset[id]) clearTimeout(this.bendReset[id]!);
      this.bendReset[id] = window.setTimeout(() => { deck.nudge(1); this.bendReset[id] = null; }, 70);
    } else deck.seek(deck.position + ticks * (SEC_PER_REV / TICKS_PER_REV) * 4);
  }
  private jogTouch(id: DeckId, down: boolean) {
    const deck = this.deck(id); const sc = this.scratch[id];
    if (down) {
      if (!deck.loaded || !this.settings().vinylMode || sc.on) return;
      sc.on = true; sc.acc = 0; sc.vel = 0; sc.last = performance.now(); deck.jogTouch(true);
      sc.timer = window.setInterval(() => {
        const now = performance.now(); const dt = Math.max(0.004, (now - sc.last) / 1000); sc.last = now;
        const inst = (sc.acc / TICKS_PER_REV) * SEC_PER_REV / dt; sc.acc = 0;     // platter speed in "times normal speed"
        sc.vel = sc.vel * 0.55 + inst * 0.45; deck.jogVelocity(Math.max(-8, Math.min(8, sc.vel)));
      }, 8);
    } else if (sc.on) {
      sc.on = false; if (sc.timer) clearInterval(sc.timer); sc.timer = null; deck.jogTouch(false);
    }
  }

  /* ----- notes: buttons and pads ----- */
  private noteMsg(ch: number, d1: number, down: boolean) {
    if (ch >= 7 && ch <= 10) return this.pad(ch <= 8 ? 'A' : 'B', d1, down, ch === 8 || ch === 10);
    if (ch === 0 || ch === 1) return this.deckButton(ch === 0 ? 'A' : 'B', d1, down);
    if (ch === 6) {
      if (!down) return;
      if (d1 === 0x41) browseBus.tab(1); else if (d1 === 0x42) browseBus.tab(-1);
      else if (d1 === 0x46) browseBus.load('A'); else if (d1 === 0x47) browseBus.load('B');
      return;
    }
    if (ch === 4 || ch === 5) return this.beatFx(ch, d1, down);
  }

  private pad(id: DeckId, d1: number, down: boolean, shift: boolean) {
    const deck = this.deck(id); const group = (d1 >> 4) & 7; const i = d1 & 7;
    const hwMode = PAD_GROUPS[group]?.mode; if (!hwMode) return;
    // the hardware decides the pad mode, except for screen-only modes (slicer, saved loops)
    if (deck.state.padMode !== hwMode && deck.state.padMode !== 'slicer' && deck.state.padMode !== 'loops') deck.setPadMode(hwMode);
    padPress(this.engine, deck, i, down, shift);
    if (down) this.note(`Deck ${id === 'A' ? 1 : 2} · ${PAD_GROUPS[group].label} pad ${i + 1}${shift ? ' (shift)' : ''}`);
  }

  private deckButton(id: DeckId, d1: number, down: boolean) {
    const e = this.engine; const deck = this.deck(id); const other = e.other(deck);
    const n = id === 'A' ? 1 : 2;
    if (d1 === 0x3F) { this.shift[id] = down; this.onLeds(); return; }
    if (d1 === 0x36) return this.jogTouch(id, down);
    if (d1 === 0x67) { if (!down) this.jogTouch(id, false); return; }
    if (d1 === 0x0E) { down ? deck.censorStart() : deck.censorStop(); return; }   // SHIFT+PLAY: censor while held
    if (d1 === 0x0C) return this.cue(id, down);
    if (!down) return;
    if (d1 in MODE_BUTTONS) { const g = PAD_GROUPS[MODE_BUTTONS[d1]]; deck.setPadMode(g.mode); this.note(`Deck ${n} pads: ${g.label}`); return; }
    switch (d1) {
      case 0x0B: return this.play(id);
      case 0x48: deck.seek(0); this.note(`Deck ${n}: back to start`); return;
      case 0x58:
        if (deck.state.sync) { deck.state.sync = false; this.tempoLocked[id] = true; deck.onChange(); this.note(`Deck ${n}: sync off`); }
        else { deck.syncTo(other); this.note(`Deck ${n}: synced to deck ${n === 1 ? 2 : 1}`); }
        return;
      case 0x5C: deck.state.isMaster = true; other.state.isMaster = false; deck.onChange(); other.onChange(); this.note(`Deck ${n} is the master`); return;
      case 0x60: { const ranges = [0.08, 0.16, 0.5]; const r = ranges[(ranges.indexOf(deck.state.tempoRange) + 1) % ranges.length]; deck.setTempoRange(r); this.tempoLocked[id] = true; this.note(`Deck ${n}: tempo range ±${Math.round(r * 100)}%`); return; }
      case 0x10: deck.loopIn(); return;
      case 0x11: deck.loopOut(); return;
      case 0x4D: deck.state.loop.active ? deck.loopExit() : deck.loopToggle(); return;
      case 0x50: if (!deck.state.loop.active) deck.loopToggle(); if (deck.state.loop.active) { deck.seek(deck.state.loop.start); deck.pause(); } return;
      case 0x4C: deck.loopHalve(); return;
      case 0x4E: deck.loopDouble(); return;
      case 0x51: deck.state.loop.active ? deck.loopHalve() : this.jumpCue(deck, -1); return;
      case 0x53: deck.state.loop.active ? deck.loopDouble() : this.jumpCue(deck, 1); return;
      case 0x3E: deck.beatJump(-32); return;
      case 0x3D: deck.beatJump(32); return;
      case 0x54: e.setPfl(deck, !deck.state.pfl); return;
      case 0x68: deck.setQuantize(!deck.state.quantize); this.note(`Deck ${n}: quantize ${deck.state.quantize ? 'on' : 'off'}`); return;
    }
  }
  /** CUE/LOOP CALL without a loop: jump to the previous / next hot cue */
  private jumpCue(deck: Deck, dir: 1 | -1) {
    const pos = deck.position; const cues = deck.state.hotCues.filter(Boolean).map(c => c!.pos).sort((a, b) => a - b);
    const t = dir > 0 ? cues.find(p => p > pos + 0.05) : [...cues].reverse().find(p => p < pos - 0.3);
    if (t !== undefined) deck.seek(t);
  }

  private play(id: DeckId) {
    const deck = this.deck(id);
    if (this.cuePreview[id]) { this.cuePreview[id] = false; return; }           // CUE held + PLAY = keep playing after release
    if (isStreamTrack(deck.state.track)) {
      const s = streams.get(id); if (!s) return;
      const playing = 'playing' in s.player ? (s.player as any).playing : this.streamPlaying[id];
      playing ? s.player.pause() : s.player.play(); this.streamPlaying[id] = !playing; return;
    }
    deck.togglePlay();
  }
  /** CDJ-style CUE: playing → back to cue and stop. Paused on the cue → preview while held. Paused elsewhere → set cue here */
  private cue(id: DeckId, down: boolean) {
    const deck = this.deck(id);
    if (!down) { if (this.cuePreview[id]) { this.cuePreview[id] = false; deck.cuePreviewStop(); } return; }
    if (!deck.loaded) return;
    if (deck.state.playing) { deck.cue(); return; }
    if (Math.abs(deck.position - deck.state.cuePoint) < 0.05) { this.cuePreview[id] = true; deck.cuePreviewStart(); }
    else deck.cue();
  }

  private beatFx(ch: number, d1: number, down: boolean) {
    // CH SELECT is a 3-way switch: 1 / 2 sends note on, releasing to MASTER sends note off
    if ((ch === 4 && d1 === 0x10) || (ch === 5 && d1 === 0x11)) {
      const which: 'A' | 'B' = ch === 4 ? 'A' : 'B';
      if (down) this.fxTarget = which; else if (this.fxTarget === which) this.fxTarget = 'both';
      const on = this.fxUnits()[0].state.slots[0].on;
      ([this.engine.deckA, this.engine.deckB]).forEach(d => d.setFxAssign(on && this.fxDecks().includes(d)));
      this.note(`Beat FX → ${this.fxTarget === 'both' ? 'MASTER (both decks)' : 'CH ' + (this.fxTarget === 'A' ? 1 : 2)}`);
      return;
    }
    if (!down) return;
    const units = this.fxUnits();
    switch (d1) {
      case 0x63: case 0x64: {
        this.fxTypeIdx = (this.fxTypeIdx + (d1 === 0x63 ? 1 : FX_TYPES.length - 1)) % FX_TYPES.length;
        const type = FX_TYPES[this.fxTypeIdx];
        units.forEach(u => { const was = u.state.slots[0].on; u.setSlotType(0, type); if (was) u.toggleSlot(0, true); });
        this.note(`Beat FX: ${type.toUpperCase()}`); return;
      }
      case 0x4A: case 0x4B: {
        units.forEach(u => { const i = BEAT_DIVISIONS.indexOf(u.state.beat); const j = Math.max(0, Math.min(BEAT_DIVISIONS.length - 1, (i < 0 ? 4 : i) + (d1 === 0x4B ? 1 : -1))); u.setBeat(BEAT_DIVISIONS[j]); });
        const b = units[0].state.beat; this.note(`Beat FX: ${b >= 1 ? b : '1/' + Math.round(1 / b)} beat`); return;
      }
      case 0x47: {
        const on = !units[0].state.slots[0].on;
        units.forEach(u => u.toggleSlot(0, on)); if (on) this.fxDecks().forEach(d => d.setFxAssign(true));
        this.note(`Beat FX ${on ? 'ON' : 'OFF'}`); return;
      }
      case 0x43: [this.engine.fx1, this.engine.fx2].forEach(u => u.state.slots.forEach((_, i) => u.toggleSlot(i, false))); this.note('All FX off'); return;
    }
  }

  /** The type of FX the SELECT button is on, for the virtual display */
  get fxType() { return FX_TYPES[this.fxTypeIdx]; }

  /* ----- LED feedback ----- */
  refreshLeds() {
    if (!this.engine.deckA || !this.engine.fx1) return;   // engine still initialising
    let changed = false;
    (['A', 'B'] as DeckId[]).forEach((id, n) => {
      const d = this.deck(id); const s = d.state; const st = 0x90 + n;
      const stream = isStreamTrack(s.track); const loaded = d.loaded || stream;
      const playing = stream ? this.streamPlaying[id] : s.playing;
      const blink = (performance.now() % 1000) < 500 ? 0x7F : 0;
      changed = this.led(st, 0x0B, playing ? 0x7F : loaded ? blink : 0) || changed;
      changed = this.led(st, 0x0C, !loaded ? 0 : playing ? 0 : Math.abs(d.position - s.cuePoint) < 0.05 ? 0x7F : blink) || changed;
      changed = this.led(st, 0x58, s.sync ? 0x7F : 0) || changed;
      changed = this.led(st, 0x54, s.pfl ? 0x7F : 0) || changed;
      changed = this.led(st, 0x10, s.loop.active ? 0x7F : 0) || changed;
      changed = this.led(st, 0x11, s.loop.active ? 0x7F : 0) || changed;
      changed = this.led(st, 0x4D, s.loop.active ? 0x7F : s.loop.end > s.loop.start ? blink : 0) || changed;
      // pads: light the group the deck is in
      const g = groupOfMode(s.padMode);
      if (g >= 0) for (let i = 0; i < 8; i++) {
        const lit = padInfo(this.engine, d, i).lit ? 0x7F : 0;
        changed = this.led(padStatus(id, false), (g << 4) | i, lit) || changed;
        changed = this.led(padStatus(id, true), (g << 4) | i, lit) || changed;
      }
      // VU meter: RMS in dB, -42..0 dB → 0..127
      const rms = loaded && !stream ? d.level() : 0; const db = rms > 0 ? 20 * Math.log10(rms) : -100;
      const vu = Math.round(Math.max(0, Math.min(1, (db + 42) / 42)) * 127);
      changed = this.led(0xB0 + n, 0x02, vu) || changed;
      // "track loaded" animation when a new track lands on a deck
      const tid = s.track?.id || null;
      if (tid !== this.loadedId[id]) { this.loadedId[id] = tid; this.tempoLocked[id] = true; if (tid) this.send([0x9F, n, 0x7F]); }
    });
    changed = this.led(0x94, 0x47, this.fxUnits()[0].state.slots[0].on ? 0x7F : 0) || changed;
    if (changed) this.onLeds();
  }
}

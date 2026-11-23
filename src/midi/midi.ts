/*
 * Web MIDI support: plug in a real controller. Ships with a DDJ-SX / SX2 / SX3 style default map
 * (decks 1 & 2 on MIDI channels 1 & 2, mixer on channel 7) plus MIDI LEARN for anything else.
 */
import { Engine } from '../audio/engine';
import { Flx4, describeFlx4 } from './flx4';

export type Profile = 'auto' | 'flx4' | 'map';
export interface MonitorLine { t: number; dir: 'in' | 'out' | 'virtual'; bytes: number[]; text: string; }
const PROFILE_KEY = 'djconsole.midiprofile.v1';

export type Action =
  | 'A.play' | 'A.cue' | 'A.sync' | 'A.tempo' | 'A.jog' | 'A.jogTouch' | 'A.fader' | 'A.trim' | 'A.eqHigh' | 'A.eqMid' | 'A.eqLow' | 'A.filter' | 'A.pfl' | 'A.loop' | 'A.keylock' | 'A.slip' | 'A.pad1' | 'A.pad2' | 'A.pad3' | 'A.pad4' | 'A.pad5' | 'A.pad6' | 'A.pad7' | 'A.pad8'
  | 'B.play' | 'B.cue' | 'B.sync' | 'B.tempo' | 'B.jog' | 'B.jogTouch' | 'B.fader' | 'B.trim' | 'B.eqHigh' | 'B.eqMid' | 'B.eqLow' | 'B.filter' | 'B.pfl' | 'B.loop' | 'B.keylock' | 'B.slip' | 'B.pad1' | 'B.pad2' | 'B.pad3' | 'B.pad4' | 'B.pad5' | 'B.pad6' | 'B.pad7' | 'B.pad8'
  | 'crossfader' | 'master' | 'fx1.on1' | 'fx1.on2' | 'fx1.on3' | 'fx1.depth' | 'fx2.on1' | 'fx2.on2' | 'fx2.on3' | 'fx2.depth';

export const ACTIONS: Action[] = [
  'A.play', 'A.cue', 'A.sync', 'A.tempo', 'A.jog', 'A.jogTouch', 'A.fader', 'A.trim', 'A.eqHigh', 'A.eqMid', 'A.eqLow', 'A.filter', 'A.pfl', 'A.loop', 'A.keylock', 'A.slip', 'A.pad1', 'A.pad2', 'A.pad3', 'A.pad4', 'A.pad5', 'A.pad6', 'A.pad7', 'A.pad8',
  'B.play', 'B.cue', 'B.sync', 'B.tempo', 'B.jog', 'B.jogTouch', 'B.fader', 'B.trim', 'B.eqHigh', 'B.eqMid', 'B.eqLow', 'B.filter', 'B.pfl', 'B.loop', 'B.keylock', 'B.slip', 'B.pad1', 'B.pad2', 'B.pad3', 'B.pad4', 'B.pad5', 'B.pad6', 'B.pad7', 'B.pad8',
  'crossfader', 'master', 'fx1.on1', 'fx1.on2', 'fx1.on3', 'fx1.depth', 'fx2.on1', 'fx2.on2', 'fx2.on3', 'fx2.depth',
];

/** key = `${status>>4}:${channel}:${number}` (status nibble 9 = note, 11 = CC) */
type Map = Record<string, Action>;
const deckMap = (ch: number, d: 'A' | 'B'): Map => ({
  [`9:${ch}:11`]: `${d}.play`, [`9:${ch}:12`]: `${d}.cue`, [`9:${ch}:88`]: `${d}.sync`, [`9:${ch}:20`]: `${d}.loop`, [`9:${ch}:26`]: `${d}.keylock`, [`9:${ch}:64`]: `${d}.slip`,
  [`11:${ch}:0`]: `${d}.tempo`, [`11:${ch}:34`]: `${d}.jog`, [`9:${ch}:54`]: `${d}.jogTouch`,
  [`11:${ch}:19`]: `${d}.fader`, [`11:${ch}:4`]: `${d}.trim`, [`11:${ch}:7`]: `${d}.eqHigh`, [`11:${ch}:11`]: `${d}.eqMid`, [`11:${ch}:15`]: `${d}.eqLow`, [`9:${ch}:84`]: `${d}.pfl`,
  ...(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`9:${ch + 7}:${i}`, `${d}.pad${i + 1}`])) as Map), // pads: channel 8/9, notes 0-7
} as Map);
export const DDJ_SX3_MAP: Map = {
  ...deckMap(0, 'A'), ...deckMap(1, 'B'),
  '11:6:31': 'crossfader', '11:6:8': 'master', '11:6:23': 'A.filter', '11:6:24': 'B.filter',
  '9:4:71': 'fx1.on1', '9:4:72': 'fx1.on2', '9:4:73': 'fx1.on3', '11:4:2': 'fx1.depth',
  '9:5:71': 'fx2.on1', '9:5:72': 'fx2.on2', '9:5:73': 'fx2.on3', '11:5:2': 'fx2.depth',
};

const MAP_KEY = 'djconsole.midimap.v1';

export class MidiController {
  map: Map;
  learning: Action | null = null;
  inputs: string[] = [];
  outputs: string[] = [];
  lastMessage = '';
  /** which driver handles incoming messages: the built-in DDJ-FLX4 driver or the learnable map */
  profile: Profile = 'auto';
  /** the FLX4 driver — also used by the on-screen virtual controller */
  flx4: Flx4;
  flx4Connected = false;
  monitor: MonitorLine[] = [];
  monitorOut = false;
  error: string | null = null;
  onChange: () => void = () => { };
  onMonitor: () => void = () => { };
  private subs = new Set<() => void>();
  subscribe(fn: () => void) { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private notify() { this.onChange(); this.subs.forEach(f => f()); }
  private access: any = null;
  constructor(private engine: Engine, private pad: (deck: 'A' | 'B', i: number, down: boolean) => void) {
    try { this.map = JSON.parse(localStorage.getItem(MAP_KEY) || 'null') || { ...DDJ_SX3_MAP }; } catch { this.map = { ...DDJ_SX3_MAP }; }
    try { this.profile = (localStorage.getItem(PROFILE_KEY) as Profile) || 'auto'; } catch { }
    this.flx4 = new Flx4(engine);
    this.flx4.start();   // LED mirror for the virtual controller even before hardware is connected
  }
  get supported() { return !!(navigator as any).requestMIDIAccess; }
  /** true when incoming hardware messages go to the FLX4 driver */
  get usingFlx4() { return this.profile === 'flx4' || (this.profile === 'auto' && this.flx4Connected); }
  setProfile(p: Profile) { this.profile = p; try { localStorage.setItem(PROFILE_KEY, p); } catch { } this.bind(); }

  async connect() {
    this.error = null;
    // SysEx lets us send the FLX4 keep-alive (stops its demo light show, makes it report knob positions). Fall back without it.
    try { this.access = await (navigator as any).requestMIDIAccess({ sysex: true }); }
    catch { this.access = await (navigator as any).requestMIDIAccess({ sysex: false }); }
    this.access.onstatechange = () => this.bind(); this.bind();
  }
  private bind() {
    if (!this.access) { this.notify(); return; }
    this.inputs = []; this.outputs = [];
    let flxIn = false; let flxOut: any = null;
    this.access.inputs.forEach((i: any) => {
      this.inputs.push(i.name); const isFlx = /FLX4/i.test(i.name || ''); flxIn = flxIn || isFlx;
      i.onmidimessage = (e: any) => this.handle(e.data, isFlx);
    });
    this.access.outputs.forEach((o: any) => { this.outputs.push(o.name); if (/FLX4/i.test(o.name || '')) flxOut = o; });
    const was = this.flx4Connected; this.flx4Connected = flxIn;
    this.flx4.stop();
    this.flx4.out = flxOut && this.usingFlx4 ? (b: number[]) => { flxOut.send(b); if (this.monitorOut) this.log('out', b); } : null;
    this.flx4.sysexOut = !!this.access.sysexEnabled;
    this.flx4.start();
    if (flxIn && !was) this.lastMessage = 'Pioneer DDJ-FLX4 detected — FLX4 mapping active';
    this.notify();
  }

  /** Feed a message as if it came from the hardware (virtual controller / tests). Always uses the FLX4 driver. */
  inject(bytes: number[]) { this.log('virtual', bytes); this.flx4.handle(bytes); this.notify(); }

  private log(dir: MonitorLine['dir'], b: ArrayLike<number>) {
    const bytes = Array.from(b);
    const text = bytes[0] === 0xF0 ? describeFlx4(0xF0, 0) : describeFlx4(bytes[0] >= 0x80 && bytes[0] < 0x90 ? bytes[0] + 0x10 : bytes[0], bytes[1]);
    this.monitor.push({ t: performance.now(), dir, bytes, text }); if (this.monitor.length > 200) this.monitor.splice(0, this.monitor.length - 200);
    this.onMonitor();
  }
  clearMonitor() { this.monitor = []; this.onMonitor(); }

  resetMap() { this.map = { ...DDJ_SX3_MAP }; localStorage.setItem(MAP_KEY, JSON.stringify(this.map)); this.notify(); }
  learn(a: Action | null) { this.learning = a; this.notify(); }
  private handle(d: Uint8Array, fromFlx4 = false) {
    if (d[0] >= 0xF0) return;
    // the FLX4 driver takes everything from an FLX4 (or from any input when the FLX4 profile is forced), unless MIDI LEARN is running
    if (!this.learning && (this.profile === 'flx4' || (this.profile === 'auto' && fromFlx4))) {
      this.log('in', d); this.flx4.handle(d);
      this.lastMessage = describeFlx4(d[0] >> 4 === 8 ? d[0] + 0x10 : d[0], d[1]) + ` = ${d[2]}`;
      this.notify(); return;
    }
    this.log('in', d);
    this.handleMapped(d);
  }
  private handleMapped(d: Uint8Array) {
    const type = d[0] >> 4, ch = d[0] & 0xf, num = d[1], val = d[2];
    if (type !== 9 && type !== 11 && type !== 8) return;
    const key = `${type === 8 ? 9 : type}:${ch}:${num}`;
    this.lastMessage = `${type === 11 ? 'CC' : 'Note'} ch${ch + 1} #${num} = ${val}`;
    if (this.learning) { this.map[key] = this.learning; this.learning = null; localStorage.setItem(MAP_KEY, JSON.stringify(this.map)); this.notify(); return; }
    const action = this.map[key]; if (!action) { this.notify(); return; }
    const down = type === 9 && val > 0; const norm = val / 127;
    const e = this.engine;
    const [d1, what] = action.split('.') as [string, string];
    if (d1 === 'A' || d1 === 'B') {
      const deck = e.deck(d1);
      switch (what) {
        case 'play': if (down) deck.togglePlay(); break;
        case 'cue': if (down) deck.cuePreviewStart(); else if (type === 8 || val === 0) deck.cue(); break;
        case 'sync': if (down) deck.syncTo(e.other(deck)); break;
        case 'tempo': deck.setTempo(1 + (0.5 - norm) * 2 * deck.state.tempoRange); break; // fader inverted like hardware
        case 'jog': { const delta = val > 64 ? val - 128 : val; if (deck.state.playing) deck.nudge(1 + delta * 0.01); else deck.seek(deck.position + delta * 0.02); break; }
        case 'jogTouch': deck.jogTouch(down); break;
        case 'fader': deck.setFader(norm); break;
        case 'trim': deck.setTrim(norm * 2); break;
        case 'eqHigh': deck.setEq('high', norm * 2 - 1); break;
        case 'eqMid': deck.setEq('mid', norm * 2 - 1); break;
        case 'eqLow': deck.setEq('low', norm * 2 - 1); break;
        case 'filter': deck.setFilter(norm * 2 - 1); break;
        case 'pfl': if (down) e.setPfl(deck, !deck.state.pfl); break;
        case 'loop': if (down) deck.autoLoop(4); break;
        case 'keylock': if (down) deck.setKeyLock(!deck.state.keyLock); break;
        case 'slip': if (down) deck.setSlip(!deck.state.slip); break;
        default: if (what.startsWith('pad')) this.pad(d1, parseInt(what.slice(3)) - 1, down);
      }
    } else if (action === 'crossfader') e.setCrossfader(norm * 2 - 1);
    else if (action === 'master') e.setMasterVol(norm);
    else if (action.startsWith('fx')) {
      const unit = action.startsWith('fx1') ? e.fx1 : e.fx2;
      if (what === 'depth') unit.setDepth(norm); else if (down) unit.toggleSlot(parseInt(what.slice(2)) - 1);
    }
    this.notify();
  }
}

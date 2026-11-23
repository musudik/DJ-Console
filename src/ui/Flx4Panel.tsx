/*
 * Virtual DDJ-FLX4 — an on-screen copy of the controller that sends the exact MIDI bytes the real one does,
 * so the mapping can be tested (and the console played) before the hardware arrives.
 * LEDs light from the same messages the console sends back to the hardware. Below it: a live MIDI monitor.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Engine } from '../audio/engine';
import { Deck } from '../audio/deck';
import { MidiController } from '../midi/midi';
import { DeckId, PAD_GROUPS, groupOfMode, padStatus } from '../midi/flx4';
import { loadSettings } from '../sources/settings';
import { padInfo } from './Pads';
import { Knob, Fader } from './Controls';

const hex = (b: number[]) => b.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join(' ');

const HwCtx = React.createContext<{ shift: boolean; send: (b: number[]) => void }>({ shift: false, send: () => { } });

/** a hardware button: note on while pressed, note off on release; SHIFT swaps in the shifted note number */
function Hw({ status, d1, sd1, label, sub, lit, cls = '', color }: { status: number; d1: number; sd1?: number; label: React.ReactNode; sub?: string; lit?: boolean; cls?: string; color?: string }) {
  const { shift, send } = React.useContext(HwCtx);
  const pressed = useRef<{ st: number; n: number } | null>(null);
  const release = () => { if (pressed.current) send([pressed.current.st, pressed.current.n, 0]); pressed.current = null; };
  return (
    <button className={`hw ${cls} ${lit ? 'lit' : ''}`} style={color ? { '--hw': color } as any : undefined}
      onPointerDown={e => { e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); const n = shift && sd1 !== undefined ? sd1 : d1; pressed.current = { st: status, n }; send([status, n, 0x7F]); }}
      onPointerUp={release} onPointerCancel={release}
      title={sub ? `SHIFT: ${sub}` : undefined}>
      <span>{label}</span>{sub && <small>{sub}</small>}
    </button>
  );
}

export function Flx4Panel({ engine, midi, onClose }: { engine: Engine; midi: MidiController; onClose: () => void }) {
  const [, tick] = useState(0);
  const [shift, setShift] = useState(false);
  const [showOut, setShowOut] = useState(midi.monitorOut);
  const [fxCh, setFxCh] = useState<'A' | 'B' | 'both'>(midi.flx4.fxTarget);
  const group = useRef<Record<DeckId, number>>({ A: Math.max(0, groupOfMode(engine.deckA.state.padMode)), B: Math.max(0, groupOfMode(engine.deckB.state.padMode)) });

  useEffect(() => {
    const re = () => tick(x => x + 1);
    midi.flx4.onLeds = re; midi.onMonitor = re;
    const t = window.setInterval(re, 120);   // jog markers / meters
    const keys = (e: KeyboardEvent) => { if (e.key === 'Shift') setShift(e.type === 'keydown'); if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', keys); window.addEventListener('keyup', keys);
    return () => { clearInterval(t); midi.flx4.onLeds = () => { }; midi.onMonitor = () => { }; window.removeEventListener('keydown', keys); window.removeEventListener('keyup', keys); };
  }, [midi]);
  useEffect(() => { midi.monitorOut = showOut; }, [showOut]);

  const send = (b: number[]) => midi.inject(b);
  const led = (status: number, d1: number) => (midi.flx4.leds.get(`${status}:${d1}`) || 0) > 0;
  const send14 = (status: number, d1: number, x: number) => { const f = Math.round(Math.max(0, Math.min(1, x)) * 16383); send([status, d1, f >> 7]); send([status, d1 + 0x20, f & 127]); };

  const deckCol = (id: DeckId) => {
    const n = id === 'A' ? 0 : 1; const st = 0x90 + n; const cc = 0xB0 + n; const deck = engine.deck(id); const s = deck.state;
    const color = id === 'A' ? 'var(--a)' : 'var(--b)';
    const inv = loadSettings().tempoInvert ? -1 : 1;
    const tempoX = 0.5 + (s.tempo - 1) / (2 * s.tempoRange) * inv;             // 0 = top of the fader
    const g = Math.max(0, groupOfMode(s.padMode)); if (groupOfMode(s.padMode) >= 0) group.current[id] = g;
    const modeBtn = (d1: number, sd1: number, label: string, sub: string, gi: number, sgi: number) =>
      <Hw status={st} d1={d1} sd1={sd1} label={label} sub={sub} lit={group.current[id] === gi || group.current[id] === sgi} cls="mode" color={color} />;
    return (
      <div className={`vdeck ${id === 'B' ? 'right' : ''}`}>
        <div className="vrow loop">
          <Hw status={st} d1={0x10} sd1={0x4C} label="IN" sub="½" lit={led(st, 0x10)} color="var(--ok)" />
          <Hw status={st} d1={0x11} sd1={0x4E} label="OUT" sub="×2" lit={led(st, 0x11)} color="var(--ok)" />
          <Hw status={st} d1={0x4D} sd1={0x50} label="RELOOP" sub="+STOP" lit={led(st, 0x4D)} color="var(--ok)" />
          <Hw status={st} d1={0x51} sd1={0x3E} label="◀" sub="−32" />
          <Hw status={st} d1={0x53} sd1={0x3D} label="▶" sub="+32" />
        </div>
        <div className="vrow jogrow">
          <VJog deck={deck} n={n} shift={shift} send={send} color={color} />
          <div className="vtempo">
            <Fader value={1 - tempoX} onChange={v => send14(cc, 0x00, 1 - v)} length={150} color={color} />
            <span className="mono small">{s.tempo >= 1 ? '+' : ''}{((s.tempo - 1) * 100).toFixed(1)}%</span>
            <span className="small muted">±{Math.round(s.tempoRange * 100)}%</span>
          </div>
        </div>
        <div className="vrow modes">
          {modeBtn(0x1B, 0x69, 'HOT CUE', 'KEYBOARD', 0, 4)}
          {modeBtn(0x1E, 0x6B, 'PAD FX', 'PAD FX 2', 1, 5)}
          {modeBtn(0x20, 0x6D, 'BEAT JUMP', 'BEAT LOOP', 2, 6)}
          {modeBtn(0x22, 0x6F, 'SAMPLER', 'KEY SHIFT', 3, 7)}
        </div>
        <div className="vpads">
          {Array.from({ length: 8 }, (_, i) => {
            const info = padInfo(engine, deck, i); const d1 = (group.current[id] << 4) | i;
            return <Hw key={i} status={padStatus(id, shift)} d1={d1} label={info.text} sub={undefined} lit={led(padStatus(id, false), d1)} cls="vpad" color={info.color} />;
          })}
        </div>
        <div className="small muted padmode">{PAD_GROUPS[group.current[id]].label}{groupOfMode(s.padMode) < 0 ? ` (screen: ${s.padMode})` : ''}</div>
        <div className="vrow transport">
          <button className={`hw shift ${shift ? 'lit' : ''}`} onClick={() => setShift(x => !x)} title="Click to latch, or hold the Shift key">SHIFT</button>
          <Hw status={st} d1={0x58} sd1={0x60} label="SYNC" sub="RANGE" lit={led(st, 0x58)} color={color} />
          <Hw status={st} d1={0x0C} sd1={0x48} label="CUE" sub="START" lit={led(st, 0x0C)} cls="round" color="var(--warn)" />
          <Hw status={st} d1={0x0B} sd1={0x0E} label="▶❚❚" sub="CENSOR" lit={led(st, 0x0B)} cls="round" color="var(--ok)" />
        </div>
      </div>
    );
  };

  const mixCh = (id: DeckId) => {
    const n = id === 'A' ? 0 : 1; const cc = 0xB0 + n; const s = engine.deck(id).state; const color = id === 'A' ? 'var(--a)' : 'var(--b)';
    return (
      <div className="vch">
        <Knob label="TRIM" value={s.trim / 2} min={0} max={1} center={false} size={34} onChange={v => send14(cc, 0x04, v)} />
        <Knob label="HI" value={(s.eq.high + 1) / 2} min={0} max={1} size={34} onChange={v => send14(cc, 0x07, v)} />
        <Knob label="MID" value={(s.eq.mid + 1) / 2} min={0} max={1} size={34} onChange={v => send14(cc, 0x0B, v)} />
        <Knob label="LOW" value={(s.eq.low + 1) / 2} min={0} max={1} size={34} onChange={v => send14(cc, 0x0F, v)} />
        <Knob label="CFX" value={(s.filter + 1) / 2} min={0} max={1} size={34} color={color} onChange={v => send14(0xB6, n ? 0x18 : 0x17, v)} />
        <Hw status={0x90 + n} d1={0x54} sd1={0x68} label="CUE" sub="QUANT" lit={led(0x90 + n, 0x54)} color="var(--warn)" />
        <div className="vvu"><div style={{ height: `${((midi.flx4.leds.get(`${cc}:2`) || 0) / 127) * 100}%` }} /></div>
        <Fader value={s.fader} onChange={v => send14(cc, 0x13, v)} length={110} color={color} />
      </div>
    );
  };

  const fxUnit = fxCh === 'B' ? engine.fx2 : engine.fx1; const fxOn = led(0x94, 0x47);
  const setCh = (c: 'A' | 'B' | 'both') => {
    if (fxCh === 'A') send([0x94, 0x10, 0]); if (fxCh === 'B') send([0x95, 0x11, 0]);
    if (c === 'A') send([0x94, 0x10, 0x7F]); if (c === 'B') send([0x95, 0x11, 0x7F]);
    setFxCh(c);
  };
  const beat = fxUnit.state.beat;
  const lines = midi.monitor.filter(l => showOut || l.dir !== 'out').slice(-120).reverse();
  return (
    <HwCtx.Provider value={{ shift, send }}>
    <div className="modal-bg" onClick={onClose}>
      <div className="modal flx4" onClick={e => e.stopPropagation()}>
        <header>
          <b>DDJ-FLX4</b>
          <span className={`conn ${midi.flx4Connected ? 'on' : ''}`}>{midi.flx4Connected ? (midi.usingFlx4 ? 'Controller connected — this panel mirrors it' : 'Controller connected, but the profile in Settings is not FLX4') : 'Virtual controller — the real one plugs in over USB'}</span>
          {!midi.flx4Connected && midi.supported && <button className="hw slim" onClick={() => midi.connect().catch(e => alert(e.message))}>Connect MIDI</button>}
          <span className="spacer" />
          <span className="last">{midi.flx4.lastAction}</span>
          <button onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="flx4-body">
          <div className="vfx">
            <span className="vfx-name">BEAT FX</span>
            <Hw status={0x94} d1={0x63} sd1={0x64} label={midi.flx4.fxType.toUpperCase()} sub="PREV" cls="wide" />
            <Hw status={0x94} d1={0x4A} label="◀" />
            <span className="mono beat">{beat >= 1 ? beat : '1/' + Math.round(1 / beat)}</span>
            <Hw status={0x94} d1={0x4B} label="▶" />
            <div className="seg" role="radiogroup" aria-label="Beat FX channel">
              {([['A', '1'], ['both', 'MASTER'], ['B', '2']] as const).map(([c, l]) => <button key={c} role="radio" aria-checked={fxCh === c} className={fxCh === c ? 'on' : ''} onClick={() => setCh(c)}>{l}</button>)}
            </div>
            <Knob label="LEVEL/DEPTH" value={fxUnit.state.depth} min={0} max={1} center={false} size={34} color="var(--warn)" onChange={v => send([0xB4, 0x02, Math.round(v * 127)])} />
            <Hw status={fxCh === 'B' ? 0x95 : 0x94} d1={0x47} sd1={0x43} label="ON/OFF" sub="ALL OFF" lit={fxOn} cls="wide" color="var(--warn)" />
          </div>
          <div className="vbody">
            {deckCol('A')}
            <div className="vmixer">
              <div className="vbrowse">
                <VEncoder shift={shift} send={send} />
                <div className="vrow"><Hw status={0x96} d1={0x46} label="LOAD 1" color="var(--a)" /><Hw status={0x96} d1={0x47} label="LOAD 2" color="var(--b)" /></div>
              </div>
              <div className="vchs">{mixCh('A')}{mixCh('B')}</div>
              <div className="vrow center">
                <Knob label="HEADPHONES MIX" value={engine.state.cueMix} min={0} max={1} center={false} size={34} onChange={v => send14(0xB6, 0x0C, v)} />
              </div>
              <Fader vertical={false} value={(engine.state.crossfader + 1) / 2} onChange={v => send14(0xB6, 0x1F, v)} length={180} center />
            </div>
            {deckCol('B')}
          </div>
          <div className="vmon">
            <div className="row">
              <b>MIDI monitor</b>
              <span className="small muted">{midi.inputs.length ? `Inputs: ${midi.inputs.join(', ')}` : midi.supported ? 'No hardware connected yet' : 'Web MIDI needs Chrome or Edge'}</span>
              <span className="spacer" />
              <label className="chk small"><input type="checkbox" checked={showOut} onChange={e => setShowOut(e.target.checked)} /> Show LED messages sent to the controller</label>
              <button className="hw slim" onClick={() => midi.clearMonitor()}>Clear</button>
            </div>
            <div className="vmon-list mono">
              {lines.length === 0 && <div className="muted">Press anything on the controller — or on the panel above — and the messages appear here.</div>}
              {lines.map((l, i) => <div key={i} className={`ml ${l.dir}`}><span className="dir">{l.dir === 'in' ? 'IN ' : l.dir === 'out' ? 'OUT' : 'VIR'}</span><span className="hex">{hex(l.bytes.slice(0, 3))}{l.bytes.length > 3 ? ' …' : ''}</span><span className="txt">{l.text}{l.bytes.length === 3 && l.dir !== 'out' ? ` = ${l.bytes[2]}` : ''}</span></div>)}
            </div>
          </div>
        </div>
      </div>
    </div>
    </HwCtx.Provider>
  );
}

/** Jog wheel: drag the platter (touch + turn = scratch in vinyl mode), drag the outer ring to pitch-bend */
function VJog({ deck, n, shift, send, color }: { deck: Deck; n: number; shift: boolean; send: (b: number[]) => void; color: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ inner: boolean; a: number; acc: number } | null>(null);
  const ang = (e: React.PointerEvent) => { const b = ref.current!.getBoundingClientRect(); return Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2); };
  const rad = (e: React.PointerEvent) => { const b = ref.current!.getBoundingClientRect(); return Math.hypot(e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2) / (b.width / 2); };
  const down = (e: React.PointerEvent) => {
    e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const inner = rad(e) < 0.78; drag.current = { inner, a: ang(e), acc: 0 };
    if (inner) send([0x90 + n, shift ? 0x67 : 0x36, 0x7F]);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const a = ang(e); let da = a - d.a; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI; d.a = a;
    d.acc += da / (2 * Math.PI) * 720;
    let ticks = Math.trunc(d.acc); if (!ticks) return; d.acc -= ticks;
    const ctrl = d.inner ? (shift ? 0x29 : 0x22) : 0x21;
    while (ticks) { const t = Math.max(-63, Math.min(63, ticks)); send([0xB0 + n, ctrl, 64 + t]); ticks -= t; }
  };
  const up = () => { const d = drag.current; drag.current = null; if (d?.inner) send([0x90 + n, shift ? 0x67 : 0x36, 0]); };
  const rot = (deck.position / 1.8) * 360;
  return (
    <div ref={ref} className="vjog" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} style={{ '--hw': color } as any} title="Drag the platter to scratch, drag the outer ring to bend the pitch">
      <div className="vjog-platter" style={{ transform: `rotate(${rot}deg)` }}><i /></div>
      <div className="vjog-label mono small">{deck.state.track ? deck.state.track.title.slice(0, 18) : 'NO TRACK'}</div>
    </div>
  );
}

/** BROWSE knob: scroll wheel or drag to turn (relative), click to press */
function VEncoder({ shift, send }: { shift: boolean; send: (b: number[]) => void }) {
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const turn = (d: number) => send([0xB6, shift ? 0x64 : 0x40, d > 0 ? 0x01 : 0x7F]);
  return (
    <div className="venc">
      <button className="hw slim" onClick={() => turn(-1)} aria-label="Browse up">▲</button>
      <div className="venc-knob" title="BROWSE — scroll or drag to move through the list, click to switch source"
        onWheel={e => { e.preventDefault(); turn(e.deltaY > 0 ? 1 : -1); }}
        onPointerDown={e => { (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { y: e.clientY, moved: false }; }}
        onPointerMove={e => { const d = drag.current; if (!d) return; const dy = e.clientY - d.y; if (Math.abs(dy) >= 12) { turn(dy > 0 ? 1 : -1); d.y = e.clientY; d.moved = true; } }}
        onPointerUp={() => { const d = drag.current; drag.current = null; if (d && !d.moved) { const n = shift ? 0x42 : 0x41; send([0x96, n, 0x7F]); send([0x96, n, 0]); } }}>
        BROWSE
      </div>
      <button className="hw slim" onClick={() => turn(1)} aria-label="Browse down">▼</button>
    </div>
  );
}

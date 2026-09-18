import React, { useState } from 'react';
import { Engine } from '../audio/engine';
import { Deck } from '../audio/deck';
import { Btn, Fader, Knob, Meter } from './Controls';
import { useAnimationFrame } from '../store';

function Channel({ engine, deck, color }: { engine: Engine; deck: Deck; color: string }) {
  const st = deck.state; const [lvl, setLvl] = useState(0);
  useAnimationFrame(() => setLvl(deck.level()), [deck]);
  return (
    <div className="channel" style={{ '--deck': color } as any}>
      <div className="ch-name">CH {st.id}</div>
      <Knob value={st.trim} min={0} max={2} center={false} onChange={v => deck.setTrim(v)} label="TRIM" size={40} />
      <Knob value={st.eq.high} onChange={v => deck.setEq('high', v)} label="HI" size={40} />
      <Knob value={st.eq.mid} onChange={v => deck.setEq('mid', v)} label="MID" size={40} />
      <Knob value={st.eq.low} onChange={v => deck.setEq('low', v)} label="LOW" size={40} />
      <Knob value={st.filter} onChange={v => deck.setFilter(v)} label="FILTER" size={44} color="#ff8a3d" format={v => v < 0 ? `LPF ${Math.round(-v * 100)}%` : v > 0 ? `HPF ${Math.round(v * 100)}%` : 'OFF'} />
      <Btn on={st.pfl} color="#00e5ff" onClick={() => engine.setPfl(deck, !st.pfl)} className="tiny" title="Headphone cue (PFL)">CUE</Btn>
      <div className="ch-fader">
        <Meter level={lvl} />
        <Fader value={st.fader} onChange={v => deck.setFader(v)} length={150} color={color} />
      </div>
    </div>
  );
}

export function Mixer({ engine }: { engine: Engine }) {
  const s = engine.state; const [m, setM] = useState<[number, number]>([0, 0]);
  useAnimationFrame(() => setM(engine.masterLevel()), [engine]);
  return (
    <section className="mixer">
      <div className="mixer-top">
        <div className="master-col">
          <div className="ch-name">MASTER</div>
          <Knob value={s.masterVol} min={0} max={1} center={false} onChange={v => engine.setMasterVol(v)} label="LEVEL" size={44} color="#ffd23d" />
          <div className="row tight"><Meter level={m[0]} /><Meter level={m[1]} /></div>
          <Btn on={s.splitCue} color="#00e5ff" onClick={() => engine.setSplitCue(!s.splitCue)} className="tiny" title="Headphone split: L = cue, R = master (use a Y-cable / stereo headphones)">SPLIT CUE</Btn>
        </div>
        <Channel engine={engine} deck={engine.deckA} color="#00e5ff" />
        <Channel engine={engine} deck={engine.deckB} color="#ff3d81" />
        <MicColumn engine={engine} />
      </div>
      <div className="xfader-row">
        <span className="xf-label" style={{ color: '#00e5ff' }}>A</span>
        <Fader vertical={false} min={-1} max={1} value={s.crossfader} center length={260} color="#e8ecf3" onChange={v => engine.setCrossfader(v)} />
        <span className="xf-label" style={{ color: '#ff3d81' }}>B</span>
        <Btn className="tiny" on={s.xfCurve === 'sharp'} color="#ff8a3d" onClick={() => engine.setXfCurve(s.xfCurve === 'sharp' ? 'smooth' : 'sharp')} title="Crossfader curve">{s.xfCurve === 'sharp' ? 'SCRATCH' : 'SMOOTH'}</Btn>
      </div>
    </section>
  );
}

function MicColumn({ engine }: { engine: Engine }) {
  const m = engine.state.mic;
  return (
    <div className="channel mic" style={{ '--deck': '#b388ff' } as any}>
      <div className="ch-name">MIC</div>
      <Btn on={m.on} color="#b388ff" onClick={() => engine.setMic(!m.on)} disabled={!m.available}>{m.on ? 'ON AIR' : 'MIC'}</Btn>
      <Knob value={m.level} min={0} max={2} center={false} onChange={v => engine.setMicLevel(v)} label="LEVEL" size={40} />
      <Knob value={m.reverb} min={0} max={1} center={false} onChange={v => engine.setMicReverb(v)} label="REVERB" size={40} />
      <Btn on={m.talkover} color="#b388ff" onClick={() => engine.setTalkover(!m.talkover)} className="tiny" title="Ducks the music while the mic is on">TALKOVER</Btn>
      {m.error && <span className="error small">{m.error}</span>}
    </div>
  );
}

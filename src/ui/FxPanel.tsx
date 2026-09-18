import React from 'react';
import { Engine } from '../audio/engine';
import { Deck } from '../audio/deck';
import { FxUnit, FX_TYPES, FX_LABEL, BEAT_DIVISIONS, FxType } from '../audio/fx';
import { Btn, Knob } from './Controls';
import { beatLabel } from './Pads';

export function FxPanel({ engine, unit, name, deck }: { engine: Engine; unit: FxUnit; name: string; deck: Deck }) {
  const s = unit.state;
  return (
    <div className="fxpanel">
      <div className="fx-head">
        <b>{name}</b>
        <Btn on={deck.state.fxAssign} color="#ff8a3d" onClick={() => deck.setFxAssign(!deck.state.fxAssign)} className="tiny" title="Route this deck through the FX unit">ASSIGN {deck.id}</Btn>
        <div className="beat-sel">
          <Btn className="tiny" onClick={() => unit.setBeat(BEAT_DIVISIONS[Math.max(0, BEAT_DIVISIONS.indexOf(s.beat) - 1)])}>◀</Btn>
          <span className="mono">{beatLabel(s.beat)} beat</span>
          <Btn className="tiny" onClick={() => unit.setBeat(BEAT_DIVISIONS[Math.min(BEAT_DIVISIONS.length - 1, BEAT_DIVISIONS.indexOf(s.beat) + 1)])}>▶</Btn>
        </div>
        <Knob value={s.depth} min={0} max={1} center={false} size={36} color="#ff8a3d" onChange={v => unit.setDepth(v)} label="LEVEL/DEPTH" />
      </div>
      <div className="fx-slots">
        {s.slots.map((slot, i) => (
          <div key={i} className="fx-slot">
            <select value={slot.type} onChange={e => unit.setSlotType(i, e.target.value as FxType)}>
              {FX_TYPES.map(t => <option key={t} value={t}>{FX_LABEL[t]}</option>)}
            </select>
            <Btn on={slot.on} color="#ff8a3d" onClick={() => unit.toggleSlot(i)}>ON</Btn>
          </div>
        ))}
      </div>
    </div>
  );
}

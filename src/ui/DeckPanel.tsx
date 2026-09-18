import React, { useRef } from 'react';
import { Deck, isStreamTrack } from '../audio/deck';
import { Engine } from '../audio/engine';
import { Btn, Fader, HoldBtn } from './Controls';
import { JogWheel } from './JogWheel';
import { Overview, ScrollingWave } from './Waveform';
import { Pads, beatLabel } from './Pads';
import { StreamDeck } from './StreamDeck';
import { FxPanel } from './FxPanel';
import { useAnimationFrame, fmtTime } from '../store';

export function DeckPanel({ engine, deck, color, vinylMode, side }: { engine: Engine; deck: Deck; color: string; vinylMode: boolean; side: 'left' | 'right' }) {
  const st = deck.state; const t = st.track;
  const timeEl = useRef<HTMLSpanElement>(null);
  useAnimationFrame(() => { if (timeEl.current) timeEl.current.textContent = `${fmtTime(deck.position)}  /  ${fmtTime(st.duration)}`; }, [deck]);
  const stream = isStreamTrack(t);
  const tempoPct = ((st.tempo - 1) * 100).toFixed(2);
  const rangeNext = () => deck.setTempoRange(st.tempoRange === 0.08 ? 0.16 : st.tempoRange === 0.16 ? 0.5 : 0.08);
  const tempoFader = (
    <div className="tempo-col">
      <button className="tiny" onClick={rangeNext}>±{Math.round(st.tempoRange * 100)}%</button>
      <Fader vertical length={190} min={1 + st.tempoRange} max={1 - st.tempoRange} value={st.tempo} center color={color} onChange={v => { if (st.sync) st.sync = false; deck.setTempo(v); }} />
      <span className="mono small">{Number(tempoPct) > 0 ? '+' : ''}{tempoPct}%</span>
      <Btn on={st.keyLock} color="#ffd23d" onClick={() => deck.setKeyLock(!st.keyLock)} title="Master tempo / key lock">KEY LOCK</Btn>
      <div className="row tight"><Btn onClick={() => deck.setKeyShift(st.keyShift - 1)}>−</Btn><span className="mono small" title="Key shift (semitones)">{st.keyShift > 0 ? '+' : ''}{st.keyShift}</span><Btn onClick={() => deck.setKeyShift(st.keyShift + 1)}>+</Btn></div>
      <Btn onClick={() => deck.setKeyShift(0)} className="tiny">RESET KEY</Btn>
    </div>
  );

  return (
    <section className={`deck deck-${st.id}`} style={{ '--deck': color } as any}>
      <header className="deck-head">
        <div className="deck-badge">{st.id}</div>
        <div className="deck-title">
          {t ? <><b>{t.title}</b><span>{t.artist}{t.album ? ` · ${t.album}` : ''}</span></> : <><b>No track loaded</b><span>Load from the browser below, or drop an audio file here</span></>}
          {st.loadError && <span className="error">{st.loadError}</span>}
        </div>
        {t?.artwork && <img className="art" src={t.artwork} alt="" />}
        <div className="deck-meta">
          <div><label>BPM</label><input className="bpm-input" type="number" step="0.01" value={st.bpm ? st.bpm.toFixed(2) : ''} placeholder="—" onChange={e => deck.setBpmManual(parseFloat(e.target.value) || 0)} /></div>
          <div><label>KEY</label><b style={{ color }}>{st.camelot} <small>{st.key}</small></b></div>
          <div><label>TIME</label><span ref={timeEl} className="mono">0:00.0</span></div>
        </div>
      </header>

      {stream && t ? <StreamDeck engine={engine} deck={deck} track={t} color={color} /> : (
        <>
          <ScrollingWave deck={deck} color={color} />
          <Overview deck={deck} color={color} />
          <div className={`deck-body ${side}`}>
            {side === 'right' && tempoFader}
            <div className="deck-center">
              <div className="loop-row">
                <Btn on={st.loop.active} color="#7cff4a" onClick={() => deck.autoLoop(st.loop.beats || 4)} title="Auto loop / exit">AUTO LOOP {beatLabel(st.loop.beats || 4)}</Btn>
                <Btn onClick={() => deck.loopHalve()}>½</Btn><Btn onClick={() => deck.loopDouble()}>×2</Btn>
                <Btn onClick={() => deck.loopIn()} title="Loop in">IN</Btn><Btn onClick={() => deck.loopOut()} title="Loop out">OUT</Btn>
                <Btn onClick={() => deck.loopShift(-1)}>◀</Btn><Btn onClick={() => deck.loopShift(1)}>▶</Btn>
                <Btn on={st.slip} color="#ffd23d" onClick={() => deck.setSlip(!st.slip)}>SLIP</Btn>
                <Btn on={st.quantize} color="#00e5ff" onClick={() => deck.setQuantize(!st.quantize)} title="Quantise cues/loops to the beat grid">Q</Btn>
              </div>
              <JogWheel deck={deck} color={color} vinylMode={vinylMode} size={210} />
              <div className="transport">
                <HoldBtn className="big cue" onDown={() => deck.cuePreviewStart()} onUp={() => deck.cue()} color="#ff8a3d" on={!st.playing && Math.abs(deck.position - st.cuePoint) < 0.05}>CUE</HoldBtn>
                <Btn className="big play" on={st.playing} color={color} onClick={() => deck.togglePlay()} disabled={!deck.loaded}>{st.playing ? '❚❚' : '▶'}</Btn>
                <Btn className="sync" on={st.sync} color="#7cff4a" onClick={() => { if (st.sync) { st.sync = false; deck.setTempo(1); } else deck.syncTo(engine.other(deck)); }} title="Match tempo & beat phase to the other deck">SYNC</Btn>
                <Btn on={st.isMaster} color="#ffd23d" onClick={() => { engine.deckA.state.isMaster = deck === engine.deckA; engine.deckB.state.isMaster = deck === engine.deckB; engine.emit(); }} className="tiny">MASTER</Btn>
              </div>
              <div className="row tight">
                <HoldBtn onDown={() => deck.censorStart()} onUp={() => deck.censorStop()} color="#ff3d5a" on={st.reverse}>CENSOR</HoldBtn>
                <Btn on={st.reverse} color="#ff3d5a" onClick={() => deck.setReverse(!st.reverse)}>REV</Btn>
                <Btn onClick={() => deck.tapBeat()} title="Set the beat grid's first beat to the current position">GRID</Btn>
                <Btn onClick={() => deck.seek(0)} title="Back to start">|◀</Btn>
                <Btn onClick={() => deck.beatJump(-4)}>-4</Btn><Btn onClick={() => deck.beatJump(4)}>+4</Btn>
              </div>
            </div>
            {side === 'left' && tempoFader}
          </div>
        </>
      )}
      <FxPanel engine={engine} unit={deck.fx} name={st.id === 'A' ? 'FX 1' : 'FX 2'} deck={deck} />
      <Pads engine={engine} deck={deck} />
    </section>
  );
}

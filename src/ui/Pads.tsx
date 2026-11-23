import React, { useRef } from 'react';
import { Deck, PAD_COLORS, PAD_MODES, PadMode } from '../audio/deck';
import { Engine } from '../audio/engine';
import { BEAT_DIVISIONS, FX_TYPES, FX_LABEL } from '../audio/fx';

const ROLL_BEATS = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8];
const JUMP_BEATS = [-1, 1, -2, 2, -4, 4, -8, 8];
const PITCH_SEMIS = [-3, -2, -1, 0, 1, 2, 3, 4];
export const BEATLOOP_BEATS = [1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32];
const KEYSHIFT_SEMIS = [1, 2, 3, 4, -1, -2, -3, -4];
const PAD_FX = [{ fx: 'echo', beat: 1 / 2 }, { fx: 'echo', beat: 1 }, { fx: 'gate', beat: 1 / 4 }, { fx: 'gate', beat: 1 / 8 }, { fx: 'lpf', beat: 1 }, { fx: 'hpf', beat: 1 }, { fx: 'crush', beat: 1 }, { fx: 'roll', beat: 1 / 4 }] as const;

export function padPress(engine: Engine, deck: Deck, i: number, down: boolean, shift = false) {
  const st = deck.state;
  switch (st.padMode) {
    case 'hotcue': if (down) deck.hotCue(i, shift); break;
    case 'roll': down ? deck.rollStart(ROLL_BEATS[i]) : deck.rollStop(); break;
    case 'slicer': down ? deck.slicerPress(i) : deck.slicerRelease(); break;
    case 'sampler': if (down) shift ? engine.sampler.stop(i) : engine.sampler.trigger(i); break;
    case 'pitch': if (down) deck.pitchPlay(0, PITCH_SEMIS[i]); break;
    case 'loops': if (down) shift ? deck.clearSavedLoop(i) : deck.saveLoop(i); break;
    case 'jump': if (down) deck.beatJump(JUMP_BEATS[i] * (shift ? 4 : 1)); break;
    case 'beatloop': if (down) deck.autoLoop(BEATLOOP_BEATS[i]); break;
    case 'keyshift': if (down) deck.setKeyShift(shift || st.keyShift === KEYSHIFT_SEMIS[i] ? 0 : KEYSHIFT_SEMIS[i]); break;
    case 'padfx': {
      const unit = deck.fx; const p = PAD_FX[i];
      if (down) { unit.setSlotType(0, p.fx); unit.setBeat(p.beat); unit.toggleSlot(0, true); if (!deck.state.fxAssign) deck.setFxAssign(true); }
      else unit.toggleSlot(0, false);
      break;
    }
  }
}

export function Pads({ engine, deck }: { engine: Engine; deck: Deck }) {
  const st = deck.state; const shift = useRef(false);
  const labels = (i: number) => padInfo(engine, deck, i);
  const onDrop = async (i: number, e: React.DragEvent) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && st.padMode === 'sampler') await engine.sampler.loadFile(i, f); };
  return (
    <div className="pads">
      <div className="pad-modes">
        {PAD_MODES.map(m => <button key={m.id} className={`mode ${st.padMode === m.id ? 'on' : ''}`} onClick={() => deck.setPadMode(m.id as PadMode)}>{m.label}</button>)}
      </div>
      <div className="pad-grid">
        {Array.from({ length: 8 }, (_, i) => {
          const l = labels(i);
          return (
            <button key={i} className={`pad ${l.lit ? 'lit' : ''}`} style={{ '--pad': l.color } as any}
              onPointerDown={e => { e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); shift.current = e.shiftKey || e.button === 2; padPress(engine, deck, i, true, shift.current); }}
              onPointerUp={() => padPress(engine, deck, i, false)} onPointerCancel={() => padPress(engine, deck, i, false)}
              onContextMenu={e => e.preventDefault()} onDragOver={e => e.preventDefault()} onDrop={e => onDrop(i, e)}>
              <span className="pad-text">{l.text}</span><span className="pad-sub">{l.sub}</span>
            </button>
          );
        })}
      </div>
      <div className="pad-hint">{hint(st.padMode)}</div>
    </div>
  );
}

/** What a pad shows (label + whether it is lit) — shared by the on-screen pads and the controller LEDs */
export function padInfo(engine: Engine, deck: Deck, i: number): { text: string; sub?: string; lit: boolean; color: string } {
  const st = deck.state;
  switch (st.padMode) {
    case 'hotcue': { const hc = st.hotCues[i]; return { text: hc ? hc.label : `${i + 1}`, sub: hc ? fmt(hc.pos) : 'SET', lit: !!hc, color: PAD_COLORS[i] }; }
    case 'roll': return { text: beatLabel(ROLL_BEATS[i]), sub: 'ROLL', lit: st.loop.active && st.loop.beats === ROLL_BEATS[i] && st.slip, color: '#7cff4a' };
    case 'slicer': return { text: `${i + 1}`, sub: 'SLICE', lit: st.slicerStart !== null && sliceActive(deck, i), color: '#ff8a3d' };
    case 'sampler': { const s = engine.sampler.slots[i]; return { text: s?.name || '—', sub: 'SAMPLE', lit: engine.sampler.isPlaying(i), color: s?.color || '#fff' }; }
    case 'pitch': return { text: (PITCH_SEMIS[i] > 0 ? '+' : '') + PITCH_SEMIS[i], sub: 'SEMI', lit: st.keyShift === PITCH_SEMIS[i] && st.playing, color: '#b388ff' };
    case 'loops': { const l = st.savedLoops[i]; return { text: l ? beatLabel(l.beats) : `${i + 1}`, sub: l ? fmt(l.start) : 'SAVE', lit: !!l, color: '#7cff4a' }; }
    case 'jump': return { text: (JUMP_BEATS[i] > 0 ? '+' : '') + JUMP_BEATS[i], sub: 'BEATS', lit: false, color: '#00e5ff' };
    case 'beatloop': return { text: beatLabel(BEATLOOP_BEATS[i]), sub: 'LOOP', lit: st.loop.active && !st.slip && st.loop.beats === BEATLOOP_BEATS[i], color: '#7cff4a' };
    case 'keyshift': return { text: (KEYSHIFT_SEMIS[i] > 0 ? '+' : '') + KEYSHIFT_SEMIS[i], sub: 'KEY', lit: st.keyShift === KEYSHIFT_SEMIS[i], color: '#b388ff' };
    case 'padfx': return { text: FX_LABEL[PAD_FX[i].fx], sub: beatLabel(PAD_FX[i].beat), lit: deck.fx.state.slots[0].on && deck.fx.state.slots[0].type === PAD_FX[i].fx && deck.fx.state.beat === PAD_FX[i].beat, color: '#ffd23d' };
  }
}

function sliceActive(deck: Deck, i: number) { const s = deck.state.slicerStart!; const len = deck.beatLength / 2; const p = deck.position; return p >= s + i * len && p < s + (i + 1) * len; }
export function beatLabel(b: number) { return b >= 1 ? `${b}` : `1/${Math.round(1 / b)}`; }
const fmt = (s: number) => `${Math.floor(s / 60)}:${(Math.floor(s % 60)).toString().padStart(2, '0')}`;
function hint(m: PadMode) {
  return {
    hotcue: 'Tap an empty pad to set a cue, tap again to jump. Shift/right-click deletes.', roll: 'Hold for a beat-synced loop roll — the track keeps its place underneath (slip).',
    slicer: '8 slices over 4 beats from the current bar; hold a pad to repeat that slice.', sampler: 'Tap to fire a one-shot. Drop an audio file on a pad to replace it.',
    pitch: 'Plays hot cue 1 transposed by semitones (key lock stays on).', beatloop: 'Tap to set an auto loop of that many beats; tap again to exit.',
    keyshift: 'Shift the key up (top row) or down (bottom row) without moving the playhead. Tap again to reset.', loops: 'Tap to save the current loop; tap a saved one to recall. Shift deletes.',
    jump: 'Jump backward/forward by beats without stopping.', padfx: 'Hold to punch in a beat FX on this deck; release to drop it.',
  }[m];
}
export { BEAT_DIVISIONS, FX_TYPES };

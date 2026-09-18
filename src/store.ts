import { useEffect, useReducer, useRef } from 'react';
import { Engine, getEngine } from './audio/engine';
import { Deck, isStreamTrack, Track } from './audio/deck';
import { YouTubePlayer } from './sources/youtube';
import { SpotifyPlayer } from './sources/spotify';

export type StreamPlayer = YouTubePlayer | SpotifyPlayer;

/** Holds external (iframe/SDK) players per deck so mixer controls can drive their volume. */
class Streams {
  players: Partial<Record<'A' | 'B', { kind: 'youtube' | 'spotify'; player: StreamPlayer; track: Track }>> = {};
  onChange: () => void = () => { };
  get(id: 'A' | 'B') { return this.players[id]; }
  set(id: 'A' | 'B', v: Streams['players']['A'] | undefined) { this.players[id]?.player.destroy(); this.players[id] = v; this.onChange(); }
}
export const streams = new Streams();

/** Effective gain a stream deck should use = fader² × crossfader × master */
export function streamGain(engine: Engine, id: 'A' | 'B') {
  const d = engine.deck(id); const x = (engine.state.crossfader + 1) / 2;
  const xf = engine.state.xfCurve === 'sharp' ? (id === 'A' ? (x < 0.95 ? 1 : (1 - x) / 0.05) : (x > 0.05 ? 1 : x / 0.05)) : (id === 'A' ? Math.cos(x * Math.PI / 2) : Math.sin(x * Math.PI / 2));
  return d.state.fader * d.state.fader * xf * engine.state.masterVol;
}

export function useEngine(): Engine {
  const engine = getEngine();
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const un = engine.subscribe(force); streams.onChange = force;
    return () => { un(); };
  }, [engine]);
  // keep stream volumes in sync with mixer
  useEffect(() => {
    (['A', 'B'] as const).forEach(id => { const s = streams.get(id); if (s) s.player.setVolume(streamGain(engine, id)); });
  });
  return engine;
}

/** rAF ticker for smooth playhead updates */
export function useAnimationFrame(cb: (t: number) => void, deps: any[] = []) {
  const ref = useRef(cb); ref.current = cb;
  useEffect(() => { let raf = 0; const loop = (t: number) => { ref.current(t); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf); }, deps);
}

export const fmtTime = (s: number) => { if (!isFinite(s)) return '0:00.0'; const m = Math.floor(s / 60); const sec = s - m * 60; return `${m}:${sec < 10 ? '0' : ''}${sec.toFixed(1)}`; };

export async function loadTrackToDeck(engine: Engine, deck: Deck, track: Track) {
  await engine.start();
  if (isStreamTrack(track)) {
    // Deck.load sets state; the StreamDeck component mounts the external player
    streams.set(deck.id, undefined);
    await deck.load(track);
  } else {
    streams.set(deck.id, undefined);
    await deck.load(track);
  }
}

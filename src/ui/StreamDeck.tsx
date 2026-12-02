import React, { useEffect, useRef, useState } from 'react';
import { Deck, Track } from '../audio/deck';
import { Engine } from '../audio/engine';
import { YouTubePlayer } from '../sources/youtube';
import { SpotifyPlayer, spotifyToken } from '../sources/spotify';
import { streams, streamGain, useAnimationFrame, fmtTime } from '../store';
import { Btn, Fader } from './Controls';

/**
 * Deck view for YouTube / Spotify tracks. These play in the provider's own player
 * (iframe / SDK) so mixer volume, crossfader, seek, play/pause and tempo (YouTube) work;
 * EQ/FX/scratch are unavailable — that's a platform restriction, not a bug.
 */
export function StreamDeck({ engine, deck, track, color }: { engine: Engine; deck: Deck; track: Track; color: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [, tick] = useState(0);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    let cancelled = false; setErr(null);
    (async () => {
      try {
        if (track.source === 'youtube') {
          const p = new YouTubePlayer(); p.onChange = () => tick(x => x + 1);
          const el = document.createElement('div'); host.current!.innerHTML = ''; host.current!.appendChild(el);
          await p.mount(el, track.streamId!); if (cancelled) { p.destroy(); return; }
          streams.set(deck.id, { kind: 'youtube', player: p, track }); p.setVolume(streamGain(engine, deck.id));
        } else {
          if (!spotifyToken()) throw new Error('Connect Spotify in Settings first (Premium account needed for playback).');
          const p = new SpotifyPlayer(); p.onChange = () => tick(x => x + 1);
          await p.init(`DJ Console — Deck ${deck.id}`); if (cancelled) { p.destroy(); return; }
          await p.load(track.streamId!); streams.set(deck.id, { kind: 'spotify', player: p, track }); p.setVolume(streamGain(engine, deck.id)); tick(x => x + 1);
        }
      } catch (e: any) { if (!cancelled) setErr(e?.message || String(e)); }
    })();
    return () => { cancelled = true; streams.set(deck.id, undefined); };
  }, [track.id]);

  const s = streams.get(deck.id); const p = s?.player;
  const bar = useRef<HTMLDivElement>(null); const timeEl = useRef<HTMLSpanElement>(null);
  useAnimationFrame(() => { if (!p) return; const d = p.duration || (s?.track.duration ?? 1) || 1; if (bar.current) bar.current.style.width = `${(p.position / d) * 100}%`; if (timeEl.current) timeEl.current.textContent = `${fmtTime(p.position)} / ${fmtTime(p.duration)}`; }, [p]);

  return (
    <div className="streamdeck">
      <div className="stream-video" ref={host} style={{ display: track.source === 'youtube' ? 'block' : 'none' }} />
      {track.source === 'spotify' && <div className="stream-art">{track.artwork && <img src={track.artwork} alt="" />}<div><b>{track.title}</b><br /><span>{track.artist}</span></div></div>}
      {(err || (p as any)?.error) && <div className="error">{err || (p as any).error}</div>}
      {!p && !err && <div className="stream-note">Connecting to {track.source === 'youtube' ? 'YouTube' : 'Spotify'}…</div>}
      <div className="stream-progress" onPointerDown={e => { if (!p) return; const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); p.seek((e.clientX - b.left) / b.width * (p.duration || track.duration || 0)); }}>
        <div className="stream-bar" ref={bar} style={{ background: color }} />
      </div>
      <div className="stream-controls">
        <Btn on={!!p?.playing} color={color} onClick={() => p && (p.playing ? p.pause() : p.play())} className="big">{p?.playing ? '❚❚' : '▶'}</Btn>
        <Btn onClick={() => p?.seek(0)}>CUE</Btn>
        <Btn onClick={() => p && p.seek(p.position - 10)}>-10s</Btn>
        <Btn onClick={() => p && p.seek(p.position + 10)}>+10s</Btn>
        <span ref={timeEl} className="mono" />
        {track.source === 'youtube' && <label className="inline">TEMPO <input type="range" min={0.5} max={1.5} step={0.05} value={rate} onChange={e => { const r = parseFloat(e.target.value); setRate(r); (p as YouTubePlayer)?.setRate(r); }} /> {Math.round((rate - 1) * 100)}%</label>}
      </div>
      <div className="stream-note">Streaming deck: volume, crossfader, seek{track.source === 'youtube' ? ', tempo' : ''} work. EQ / FX / scratch need decodable audio — use Apple Music, Audius, local files or the backend.</div>
    </div>
  );
}

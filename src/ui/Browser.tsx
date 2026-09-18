import React, { useEffect, useRef, useState } from 'react';
import { Engine } from '../audio/engine';
import { Track } from '../audio/deck';
import { PROVIDERS, ProviderId, audiusTrending } from '../sources/providers';
import { spotifySearch, spotifyToken } from '../sources/spotify';
import { DEMO_TRACKS, renderDemo } from '../audio/synthdemo';
import { loadTrackToDeck, fmtTime } from '../store';
import { Btn } from './Controls';

const SOURCE_LABEL: Record<string, string> = { library: 'Library', itunes: 'Apple Music', audius: 'Audius', jamendo: 'Jamendo', youtube: 'YouTube', spotify: 'Spotify', backend: 'YouTube ⚡', url: 'URL', local: 'Local', demo: 'Demo' };

export function Browser({ engine, onOpenSettings }: { engine: Engine; onOpenSettings: () => void }) {
  const [tab, setTab] = useState<ProviderId | 'spotify'>('library');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [library, setLibrary] = useState<Track[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [demosReady, setDemosReady] = useState(false);

  // Demo tracks are synthesised in the browser on first use
  useEffect(() => {
    if (tab !== 'library' || demosReady) return;
    setDemosReady(true);
    const sr = engine.ctx.sampleRate;
    const demos = DEMO_TRACKS.map((d, i) => ({ id: 'demo' + i, title: d.title, artist: d.artist, source: 'demo' as const, bpm: d.bpm, buffer: undefined as AudioBuffer | undefined, duration: 120, _spec: d }));
    // render lazily but progressively so the UI stays responsive
    (async () => { for (const d of demos) { await new Promise(r => setTimeout(r, 0)); d.buffer = renderDemo(d._spec, sr); setLibrary(l => [...l.filter(x => x.id !== d.id), { id: d.id, title: d.title, artist: d.artist, source: 'demo', bpm: d.bpm, buffer: d.buffer, duration: 120 }]); } })();
  }, [tab]);

  const addFiles = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('audio') && !/\.(mp3|wav|ogg|m4a|flac|aac|webm|aiff?)$/i.test(f.name)) continue;
      try {
        const buf = await engine.ctx.decodeAudioData(await f.arrayBuffer());
        const [artist, title] = f.name.replace(/\.[^.]+$/, '').split(/\s+-\s+/);
        setLibrary(l => [...l, { id: 'local' + Math.random().toString(36).slice(2), title: title || artist, artist: title ? artist : 'Local file', source: 'local', buffer: buf, duration: buf.duration }]);
      } catch (e) { setErr(`Could not decode ${f.name}`); }
    }
  };

  const search = async (e?: React.FormEvent) => {
    e?.preventDefault(); setErr(null);
    if (tab === 'library') { return; }
    setBusy(true);
    try {
      if (tab === 'spotify') setResults(await spotifySearch(q));
      else { const p = PROVIDERS.find(p => p.id === tab)!; setResults(q.trim() ? await p.search(q) : tab === 'audius' ? await audiusTrending() : []); }
    } catch (e: any) { setErr(e?.message || String(e)); setResults([]); }
    setBusy(false);
  };
  useEffect(() => { if (tab === 'audius' && !q) search(); }, [tab]);

  const list = tab === 'library' ? library.filter(t => !q || (t.title + t.artist).toLowerCase().includes(q.toLowerCase())) : results;
  const provider = PROVIDERS.find(p => p.id === tab);
  return (
    <section className="browser" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); setTab('library'); addFiles(e.dataTransfer.files); }}>
      <div className="browser-tabs">
        <button className={tab === 'library' ? 'on' : ''} onClick={() => setTab('library')}>Library</button>
        {PROVIDERS.map(p => <button key={p.id} className={tab === p.id ? 'on' : ''} onClick={() => { setTab(p.id); setResults([]); setErr(null); }}>{p.label}</button>)}
        <button className={tab === 'spotify' ? 'on' : ''} onClick={() => { setTab('spotify'); setResults([]); setErr(null); }}>Spotify{spotifyToken() ? '' : ' ⚠'}</button>
        <span className="spacer" />
        <Btn className="tiny" onClick={() => fileInput.current?.click()}>+ ADD FILES</Btn>
        <input ref={fileInput} type="file" accept="audio/*" multiple hidden onChange={e => e.target.files && addFiles(e.target.files)} />
        <Btn className="tiny" onClick={onOpenSettings}>⚙ SETTINGS</Btn>
      </div>
      <form className="search" onSubmit={search}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'library' ? 'Filter your library… (drop audio files anywhere here)' : tab === 'youtube' || tab === 'backend' ? 'Search YouTube or paste a video link…' : tab === 'url' ? 'https://example.com/track.mp3' : `Search ${provider?.label || 'Spotify'}…`} />
        <Btn type="submit" disabled={busy || tab === 'library'} color="#00e5ff" on={busy}>{busy ? '…' : 'SEARCH'}</Btn>
        <span className="hint">{tab === 'spotify' ? (spotifyToken() ? 'Connected · Premium needed for playback' : 'Not connected — open Settings → Spotify') : provider?.hint || 'Local files + built-in demo tracks. Everything here supports full deck control.'}</span>
      </form>
      {err && <div className="error">{err}</div>}
      <div className="tracklist">
        {list.length === 0 && !busy && <div className="empty">{tab === 'library' ? 'Rendering demo tracks…' : 'No results yet.'}</div>}
        {list.map(t => (
          <div key={t.id} className="track" draggable onDragStart={e => e.dataTransfer.setData('text/track', JSON.stringify({ ...t, buffer: undefined }))}>
            {t.artwork ? <img src={t.artwork} alt="" /> : <div className="art-ph" />}
            <div className="track-main"><b>{t.title}</b><span>{t.artist}{t.album ? ` · ${t.album}` : ''}</span></div>
            <span className="badge">{SOURCE_LABEL[t.source]}</span>
            {t.bpm ? <span className="mono small">{t.bpm} BPM</span> : null}
            <span className="mono small">{t.duration ? fmtTime(t.duration) : ''}</span>
            <Btn color="#00e5ff" onClick={() => loadTrackToDeck(engine, engine.deckA, t)} title="Load to Deck A">A</Btn>
            <Btn color="#ff3d81" onClick={() => loadTrackToDeck(engine, engine.deckB, t)} title="Load to Deck B">B</Btn>
            <Btn className="tiny" onClick={() => engine.addToQueue(t)} title="Add to auto-mix queue">+Q</Btn>
          </div>
        ))}
      </div>
      {engine.queue.length > 0 && (
        <div className="queue">
          <b>AUTO-MIX QUEUE</b>
          {engine.queue.map((t, i) => <span key={i} className="qitem">{i + 1}. {t.title} <button onClick={() => engine.removeFromQueue(i)}>×</button></span>)}
        </div>
      )}
    </section>
  );
}

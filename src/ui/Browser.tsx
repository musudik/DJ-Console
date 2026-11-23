import React, { useEffect, useRef, useState } from 'react';
import { Engine } from '../audio/engine';
import { Track } from '../audio/deck';
import { PROVIDERS, ProviderId, audiusTrending, backendAvailable } from '../sources/providers';
import { spotifySearch, spotifyToken } from '../sources/spotify';
import { DEMO_TRACKS, renderDemo } from '../audio/synthdemo';
import { loadTrackToDeck, fmtTime } from '../store';
import { loadSettings } from '../sources/settings';
import { DmbRequest, DmbState, dmbConfigured, dmbFetch, dmbMarkPlaying } from '../sources/dropmybeats';
import { browseBus, matchTrack } from '../midi/browse';
import { Btn } from './Controls';

const SOURCE_LABEL: Record<string, string> = { library: 'Library', itunes: 'Apple Music', audius: 'Audius', jamendo: 'Jamendo', youtube: 'YouTube', spotify: 'Spotify', backend: 'YouTube ⚡', url: 'URL', local: 'Local', demo: 'Demo' };
type Tab = ProviderId | 'spotify' | 'requests';
const TABS: Tab[] = ['library', 'requests', ...PROVIDERS.map(p => p.id), 'spotify'];

/** library track id → DropMyBeats request id, so the request is marked "playing" when its deck starts */
const requestForTrack = new Map<string, string>();
const marked = new Set<string>();

export function Browser({ engine, onOpenSettings }: { engine: Engine; onOpenSettings: () => void }) {
  const [tab, setTab] = useState<Tab>('library');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Track[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [library, setLibrary] = useState<Track[]>([]);
  const [cursor, setCursor] = useState(0);
  const [dmb, setDmb] = useState<DmbState | null>(null);
  const [dmbErr, setDmbErr] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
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

  // DropMyBeats requests: poll every 4 s while the crate is open, every 20 s otherwise (for the badge)
  useEffect(() => {
    let stop = false; let t = 0;
    const tick = async () => {
      if (dmbConfigured()) {
        try { const s = await dmbFetch(); if (!stop) { setDmb(s); setDmbErr(null); } }
        catch (e: any) { if (!stop) setDmbErr(e?.message?.includes('Failed to fetch') ? 'Could not reach DropMyBeats. Check the server address in Settings, and that the server allows cross-origin requests (DropMyBeats v2 does).' : e?.message || String(e)); }
      }
      if (!stop) t = window.setTimeout(tick, tab === 'requests' ? 4000 : 20000);
    };
    tick();
    return () => { stop = true; clearTimeout(t); };
  }, [tab]);

  // mark a request as playing on DropMyBeats when its deck starts (needs the admin key / PIN in Settings)
  useEffect(() => {
    if (!loadSettings().dmbAutoMark) return;
    for (const d of [engine.deckA, engine.deckB]) {
      const rid = d.state.track && requestForTrack.get(d.state.track.id);
      if (rid && d.state.playing && !marked.has(rid)) { marked.add(rid); dmbMarkPlaying(rid).catch(() => marked.delete(rid)); }
    }
  });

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

  const search = async (e?: React.FormEvent, t: Tab = tab, query: string = q) => {
    e?.preventDefault(); setErr(null);
    if (t === 'library' || t === 'requests') { return; }
    setBusy(true);
    try {
      if (t === 'spotify') setResults(await spotifySearch(query));
      else { const p = PROVIDERS.find(p => p.id === t)!; setResults(query.trim() ? await p.search(query) : t === 'audius' ? await audiusTrending() : []); }
    } catch (e: any) { setErr(e?.message || String(e)); setResults([]); }
    setBusy(false);
  };
  useEffect(() => { if (tab === 'audius' && !q) search(); }, [tab]);

  const switchTab = (t: Tab) => { setTab(t); setResults([]); setErr(null); setNotice(null); setCursor(0); };

  /** Load a DropMyBeats request: a library match loads straight away, otherwise search for it */
  const loadRequest = async (r: DmbRequest, deck: 'A' | 'B') => {
    const m = matchTrack(library, r.title, r.artist);
    if (m) {
      requestForTrack.set(m.track.id, r.id);
      setNotice(`Loaded “${m.track.title}” on deck ${deck === 'A' ? 1 : 2} for ${r.by}'s request.`);
      await loadTrackToDeck(engine, engine.deck(deck), m.track);
      return;
    }
    const s = loadSettings();
    const where: Tab = (await backendAvailable()) ? 'backend' : s.youtubeApiKey ? 'youtube' : 'itunes';
    const query = `${r.artist} ${r.title}`.trim();
    setNotice(`“${r.title}” by ${r.artist} isn't in your library. Showing ${SOURCE_LABEL[where]} results; press LOAD again on the right one.`);
    setTab(where); setQ(query); setCursor(0); setResults([]); search(undefined, where, query);
  };

  const list = tab === 'library' ? library.filter(t => !q || (t.title + t.artist).toLowerCase().includes(q.toLowerCase())) : results;
  const requests: DmbRequest[] = dmb ? [...(dmb.nowPlaying ? [dmb.nowPlaying] : []), ...dmb.queue] : [];
  const rowCount = tab === 'requests' ? requests.length : list.length;

  // keep the browse cursor in range and on screen
  useEffect(() => { if (cursor >= rowCount && rowCount) setCursor(rowCount - 1); }, [rowCount]);
  useEffect(() => { listRef.current?.querySelector('.cursor')?.scrollIntoView({ block: 'nearest' }); }, [cursor, tab]);

  // the controller's BROWSE knob / LOAD buttons drive this list
  const live = useRef({ tab, cursor, rowCount, list, requests }); live.current = { tab, cursor, rowCount, list, requests };
  useEffect(() => {
    browseBus.target = {
      move: n => setCursor(c => Math.max(0, Math.min(Math.max(0, live.current.rowCount - 1), c + n))),
      tab: dir => { const i = TABS.indexOf(live.current.tab); switchTab(TABS[(i + dir + TABS.length) % TABS.length]); },
      load: deck => {
        const L = live.current;
        if (L.tab === 'requests') { const r = L.requests[L.cursor]; if (r) loadRequest(r, deck); return; }
        const t = L.list[L.cursor]; if (t) loadTrackToDeck(engine, engine.deck(deck), t);
      },
    };
    return () => { browseBus.target = null; };
  });

  const provider = PROVIDERS.find(p => p.id === tab);
  const queued = dmb?.queue.length || 0;
  return (
    <section className="browser" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); switchTab('library'); addFiles(e.dataTransfer.files); }}>
      <div className="browser-tabs">
        <button className={tab === 'library' ? 'on' : ''} onClick={() => switchTab('library')}>Library</button>
        <button className={tab === 'requests' ? 'on' : ''} onClick={() => switchTab('requests')} title="Live song requests from your DropMyBeats event">Requests{queued ? <span className="count">{queued}</span> : null}</button>
        {PROVIDERS.map(p => <button key={p.id} className={tab === p.id ? 'on' : ''} onClick={() => switchTab(p.id)}>{p.label}</button>)}
        <button className={tab === 'spotify' ? 'on' : ''} onClick={() => switchTab('spotify')}>Spotify{spotifyToken() ? '' : ' ⚠'}</button>
        <span className="spacer" />
        <Btn className="tiny" onClick={() => fileInput.current?.click()}>+ ADD FILES</Btn>
        <input ref={fileInput} type="file" accept="audio/*" multiple hidden onChange={e => e.target.files && addFiles(e.target.files)} />
        <Btn className="tiny" onClick={onOpenSettings}>⚙ SETTINGS</Btn>
      </div>
      {tab === 'requests' ? (
        <div className="search">
          <span className="hint">{dmb ? <>Live from <b>{dmb.name}</b>{dmb.djName ? ` · DJ ${dmb.djName}` : ''} — turn BROWSE to pick, press LOAD 1 / LOAD 2. Songs in your library load straight away; others open a search.</> : dmbConfigured() ? 'Connecting to DropMyBeats…' : <>Connect your DropMyBeats event in <a href="#" onClick={e => { e.preventDefault(); onOpenSettings(); }}>Settings → DropMyBeats</a> to see guests' requests here.</>}</span>
        </div>
      ) : (
        <form className="search" onSubmit={search}>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'library' ? 'Filter your library… (drop audio files anywhere here)' : tab === 'youtube' || tab === 'backend' ? 'Search YouTube or paste a video link…' : tab === 'url' ? 'https://example.com/track.mp3' : `Search ${provider?.label || 'Spotify'}…`} />
          <Btn type="submit" disabled={busy || tab === 'library'} color="#00e5ff" on={busy}>{busy ? '…' : 'SEARCH'}</Btn>
          <span className="hint">{tab === 'spotify' ? (spotifyToken() ? 'Connected · Premium needed for playback · playback-only deck (no EQ/FX/scratch)' : 'Not connected — open Settings → Spotify') : tab === 'youtube' ? 'Plays in the YouTube player: play/pause, seek, volume and tempo only. Use "YouTube (full control)" for EQ/FX/scratch.' : provider?.hint || 'Local files + built-in demo tracks. Everything here supports full deck control.'}</span>
        </form>
      )}
      {notice && <div className="notice">{notice}<button onClick={() => setNotice(null)} aria-label="Dismiss">×</button></div>}
      {err && <div className="error">{err}</div>}
      {tab === 'requests' && dmbErr && <div className="error">{dmbErr}</div>}
      <div className="tracklist" ref={listRef}>
        {tab === 'requests' ? (
          <>
            {dmb && requests.length === 0 && <div className="empty">No requests yet. Guests add songs from the event page.</div>}
            {requests.map((r, i) => {
              const m = matchTrack(library, r.title, r.artist);
              return (
                <div key={r.id} className={`track req ${i === cursor ? 'cursor' : ''} ${r.status === 'playing' ? 'playing' : ''}`} onClick={() => setCursor(i)}>
                  {r.artwork ? <img src={r.artwork} alt="" /> : <div className="art-ph" />}
                  <div className="track-main"><b>{r.title}</b><span>{r.artist} · requested by {r.by}</span></div>
                  <span className="badge">{r.status === 'playing' ? 'NOW PLAYING' : r.pinned ? 'PINNED' : `♥ ${r.likes}`}</span>
                  {r.tipTotal ? <span className="mono small tip">{dmb?.currency || ''}{r.tipTotal}</span> : <span />}
                  <span className={`small ${m ? 'ok' : 'muted'}`} title={m ? `Matches “${m.track.title}” — ${m.track.artist}` : 'Not found in your library — LOAD searches for it'}>{m ? 'In library' : 'Not in library'}</span>
                  <span />
                  <Btn color="#00e5ff" onClick={() => loadRequest(r, 'A')} title={m ? 'Load to deck 1' : 'Search for this song'}>{m ? 'A' : '🔍'}</Btn>
                  <Btn color="#ff3d81" onClick={() => loadRequest(r, 'B')} title={m ? 'Load to deck 2' : 'Search for this song'}>{m ? 'B' : '🔍'}</Btn>
                </div>
              );
            })}
          </>
        ) : (
          <>
            {list.length === 0 && !busy && <div className="empty">{tab === 'library' ? 'Rendering demo tracks…' : 'No results yet.'}</div>}
            {list.map((t, i) => (
              <div key={t.id} className={`track ${i === cursor ? 'cursor' : ''}`} draggable onClick={() => setCursor(i)} onDragStart={e => e.dataTransfer.setData('text/track', JSON.stringify({ ...t, buffer: undefined }))}>
                {t.artwork ? <img src={t.artwork} alt="" /> : <div className="art-ph" />}
                <div className="track-main"><b>{t.title}</b><span>{t.artist}{t.album ? ` · ${t.album}` : ''}</span></div>
                <span className="badge">{SOURCE_LABEL[t.source]}{t.source === 'youtube' || t.source === 'spotify' ? ' · PLAYBACK ONLY' : ''}</span>
                {t.bpm ? <span className="mono small">{t.bpm} BPM</span> : <span />}
                <span className="mono small">{t.duration ? fmtTime(t.duration) : ''}</span>
                <Btn color="#00e5ff" onClick={() => loadTrackToDeck(engine, engine.deckA, t)} title="Load to Deck A">A</Btn>
                <Btn color="#ff3d81" onClick={() => loadTrackToDeck(engine, engine.deckB, t)} title="Load to Deck B">B</Btn>
                <Btn className="tiny" onClick={() => engine.addToQueue(t)} title="Add to auto-mix queue">+Q</Btn>
              </div>
            ))}
          </>
        )}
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

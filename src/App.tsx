import React, { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { useEngine, loadTrackToDeck } from './store';
import { DeckPanel } from './ui/DeckPanel';
import { Mixer } from './ui/Mixer';
import { Browser } from './ui/Browser';
import { SettingsPanel } from './ui/Settings';
import { Flx4Panel } from './ui/Flx4Panel';
import { Btn, useHotkey } from './ui/Controls';
import { padPress } from './ui/Pads';
import { MidiController } from './midi/midi';
import { loadSettings, Settings } from './sources/settings';
import { spotifyHandleRedirect } from './sources/spotify';
import { Track } from './audio/deck';

export default function App() {
  const engine = useEngine();
  const [settings, setSettings] = useState<Settings>(loadSettings());
  const [showSettings, setShowSettings] = useState(false);
  const [showFlx4, setShowFlx4] = useState(false);
  const [started, setStarted] = useState(false);
  const midi = useMemo(() => new MidiController(engine, (d, i, down) => padPress(engine, engine.deck(d), i, down)), [engine]);

  useEffect(() => { spotifyHandleRedirect(); }, []);
  const [, midiTick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => midi.subscribe(midiTick), [midi]);

  const start = async () => { await engine.start(); setStarted(true); if (midi.supported) midi.connect().catch(() => { }); };

  useHotkey(useCallback((e: KeyboardEvent) => {
    if (!started) return;
    const down = e.type === 'keydown'; const k = e.key.toLowerCase();
    const A = engine.deckA, B = engine.deckB;
    const pad = e.code.startsWith('Digit') ? parseInt(e.code.slice(5)) - 1 : -1;
    if (pad >= 0 && pad < 8) { if (!e.repeat) padPress(engine, e.shiftKey ? B : A, pad, down); e.preventDefault(); return; }
    if (!down || e.repeat) return;
    switch (k) {
      case 'q': A.togglePlay(); break; case 'p': B.togglePlay(); break;
      case 'w': A.cue(); break; case 'o': B.cue(); break;
      case 'e': A.syncTo(B); break; case 'i': B.syncTo(A); break;
      case 'a': A.autoLoop(4); break; case 'l': B.autoLoop(4); break;
      case 'arrowleft': engine.setCrossfader(Math.max(-1, engine.state.crossfader - 0.1)); e.preventDefault(); break;
      case 'arrowright': engine.setCrossfader(Math.min(1, engine.state.crossfader + 0.1)); e.preventDefault(); break;
      case ' ': (A.state.isMaster ? A : B).togglePlay(); e.preventDefault(); break;
      case 'r': engine.state.recording ? engine.stopRecording() : engine.startRecording(); break;
      case 't': engine.transition(); break;
    }
  }, [engine, started]));

  const dropOnDeck = (id: 'A' | 'B') => async (e: React.DragEvent) => {
    e.preventDefault();
    const data = e.dataTransfer.getData('text/track');
    if (data) { const t: Track = JSON.parse(data); if (t.source === 'local' || t.source === 'demo') return; loadTrackToDeck(engine, engine.deck(id), t); return; }
    const f = e.dataTransfer.files[0];
    if (f) { const buf = await engine.ctx.decodeAudioData(await f.arrayBuffer()); loadTrackToDeck(engine, engine.deck(id), { id: 'local' + Date.now(), title: f.name.replace(/\.[^.]+$/, ''), artist: 'Local file', source: 'local', buffer: buf, duration: buf.duration }); }
  };

  const s = engine.state;
  return (
    <div className="app">
      <svg width="0" height="0" style={{ position: 'absolute' }}><defs><radialGradient id="knobGrad" cx="35%" cy="30%" r="80%"><stop offset="0" stopColor="#3a4252" /><stop offset="1" stopColor="#12151c" /></radialGradient></defs></svg>
      {!started && (
        <div className="start-overlay" onClick={start}>
          <div className="start-card">
            <div className="logo big">DJ<span>CONSOLE</span></div>
            <p>Two decks · 4-band mixer · Beat FX · 8 pad modes · Sampler · Sync · Key lock · Recording · MIDI</p>
            <Btn className="big" color="#00e5ff" on>CLICK TO POWER ON</Btn>
            <small>Browsers require a click before audio can start.</small>
          </div>
        </div>
      )}
      <header className="topbar">
        <div className="logo">DJ<span>CONSOLE</span></div>
        <div className="top-actions">
          <Btn on={s.autoMix} color="#7cff4a" onClick={() => engine.setAutoMix(!s.autoMix)} title="When a track ends, load the next queued track on the other deck and crossfade">AUTO MIX</Btn>
          <Btn onClick={() => engine.transition()} title="Sync + crossfade to the other deck now (T)">MIX NOW ⇄</Btn>
          <Btn on={s.recording} color="#ff3d5a" onClick={() => s.recording ? engine.stopRecording() : engine.startRecording()}>{s.recording ? `● REC ${Math.floor(s.recordSeconds / 60)}:${(s.recordSeconds % 60).toString().padStart(2, '0')}` : '● REC'}</Btn>
          {s.recordUrl && !s.recording && <a className="btn on" style={{ '--led': '#7cff4a' } as any} href={s.recordUrl} download={`dj-mix-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.webm`}>⬇ SAVE MIX</a>}
          <Btn on={midi.flx4Connected} color="#7cff4a" onClick={() => setShowFlx4(true)} title="Virtual DDJ-FLX4 controller and MIDI monitor">{midi.flx4Connected ? '● FLX4' : 'FLX4'}</Btn>
          <Btn onClick={() => setShowSettings(true)}>⚙</Btn>
        </div>
      </header>
      <main className="console">
        <div onDragOver={e => e.preventDefault()} onDrop={dropOnDeck('A')}><DeckPanel engine={engine} deck={engine.deckA} color="#00e5ff" vinylMode={settings.vinylMode} side="left" /></div>
        <Mixer engine={engine} />
        <div onDragOver={e => e.preventDefault()} onDrop={dropOnDeck('B')}><DeckPanel engine={engine} deck={engine.deckB} color="#ff3d81" vinylMode={settings.vinylMode} side="right" /></div>
      </main>
      <Browser engine={engine} onOpenSettings={() => setShowSettings(true)} />
      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} midi={midi} engine={engine} onSettings={setSettings} onOpenFlx4={() => setShowFlx4(true)} />}
      {showFlx4 && <Flx4Panel engine={engine} midi={midi} onClose={() => setShowFlx4(false)} />}
    </div>
  );
}

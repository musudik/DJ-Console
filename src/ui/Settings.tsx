import React, { useEffect, useState } from 'react';
import { Settings, loadSettings, saveSettings } from '../sources/settings';
import { spotifyLogin, spotifyLogout, spotifyToken } from '../sources/spotify';
import { backendAvailable } from '../sources/providers';
import { MidiController, ACTIONS } from '../midi/midi';
import { Btn } from './Controls';

export function SettingsPanel({ onClose, midi, onSettings }: { onClose: () => void; midi: MidiController; onSettings: (s: Settings) => void }) {
  const [s, setS] = useState<Settings>(loadSettings());
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { midi.onChange = () => tick(x => x + 1); }, [midi]);
  const upd = (p: Partial<Settings>) => { const n = { ...s, ...p }; setS(n); saveSettings(n); onSettings(n); };
  const redirect = window.location.origin + window.location.pathname;
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <header><b>Settings</b><button onClick={onClose}>✕</button></header>
        <div className="modal-body">
          <h4>Deck behaviour</h4>
          <label className="chk"><input type="checkbox" checked={s.vinylMode} onChange={e => upd({ vinylMode: e.target.checked })} /> Vinyl mode — inner platter scratches (off = platter pitch-bends)</label>

          <h4>Spotify</h4>
          <p className="muted">Create an app at developer.spotify.com, add <code>{redirect}</code> as a Redirect URI, and paste the Client ID. Playback needs Spotify Premium (Spotify's rule). Search + queue works on any account.</p>
          <div className="row"><input value={s.spotifyClientId} onChange={e => upd({ spotifyClientId: e.target.value })} placeholder="Spotify Client ID" />
            {spotifyToken() ? <Btn on color="#7cff4a" onClick={() => { spotifyLogout(); tick(x => x + 1); }}>CONNECTED · DISCONNECT</Btn> : <Btn color="#7cff4a" onClick={() => spotifyLogin().catch(e => alert(e.message))}>CONNECT</Btn>}</div>

          <h4>YouTube</h4>
          <p className="muted">Pasting links always works. For in-app search add a YouTube Data API v3 key (console.cloud.google.com) — or run the backend below, which also unlocks full EQ/FX/scratch control of YouTube audio.</p>
          <input value={s.youtubeApiKey} onChange={e => upd({ youtubeApiKey: e.target.value })} placeholder="YouTube Data API key (optional)" />

          <h4>Jamendo</h4>
          <input value={s.jamendoClientId} onChange={e => upd({ jamendoClientId: e.target.value })} placeholder="Jamendo client id (optional, free)" />

          <h4>Backend (optional, self-hosted)</h4>
          <p className="muted">Run <code>npm run server</code> in the project folder (needs Node + yt-dlp, ffmpeg recommended) or deploy the <code>server/</code> folder anywhere. Provides: YouTube search, decodable YouTube audio, and a CORS relay for any audio URL. Leave blank when served from the same host.</p>
          <div className="row"><input value={s.backendUrl} onChange={e => upd({ backendUrl: e.target.value })} placeholder="http://localhost:8787" />
            <Btn onClick={async () => setBackendOk(await backendAvailable(true))}>TEST</Btn>
            {backendOk !== null && <span className={backendOk ? 'ok' : 'error'}>{backendOk ? 'Reachable ✓' : 'Not reachable'}</span>}</div>

          <h4>MIDI controller</h4>
          {midi.supported ? (
            <>
              <div className="row"><Btn color="#00e5ff" onClick={() => midi.connect().then(() => tick(x => x + 1)).catch(e => alert(e.message))}>CONNECT MIDI</Btn><Btn className="tiny" onClick={() => midi.resetMap()}>RESET TO DDJ-SX3 MAP</Btn><span className="muted">{midi.inputs.length ? midi.inputs.join(', ') : 'No inputs yet'}</span></div>
              <p className="muted">Default map follows the DDJ-SX family (decks on MIDI ch 1/2, mixer ch 7, pads ch 8/9). Anything different: click LEARN next to a function, then move the control. Last message: <code>{midi.lastMessage || '—'}</code></p>
              <div className="learn-grid">
                {ACTIONS.map(a => <button key={a} className={midi.learning === a ? 'on' : ''} onClick={() => midi.learn(midi.learning === a ? null : a)}>{a}{Object.entries(midi.map).find(([, v]) => v === a) ? ' ●' : ''}</button>)}
              </div>
            </>
          ) : <p className="muted">Web MIDI is not available in this browser (use Chrome / Edge).</p>}

          <h4>Keyboard shortcuts</h4>
          <table className="keys"><tbody>
            <tr><td>Q / P</td><td>Play/pause A / B</td><td>W / O</td><td>Cue A / B</td></tr>
            <tr><td>E / I</td><td>Sync A / B</td><td>1-8 / Shift+1-8</td><td>Pads A / B</td></tr>
            <tr><td>A / L</td><td>Auto loop A / B</td><td>Z / M</td><td>Load selected… (drag tracks onto decks)</td></tr>
            <tr><td>← / →</td><td>Crossfader</td><td>Space</td><td>Play/pause the master deck</td></tr>
            <tr><td>R</td><td>Record on/off</td><td>T</td><td>Auto-mix transition now</td></tr>
          </tbody></table>
        </div>
      </div>
    </div>
  );
}

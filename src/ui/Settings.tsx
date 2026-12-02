import React, { useEffect, useState } from 'react';
import { Settings, loadSettings, saveSettings } from '../sources/settings';
import { spotifyLogin, spotifyLogout, spotifyToken } from '../sources/spotify';
import { backendAvailable } from '../sources/providers';
import { MidiController, ACTIONS, Profile } from '../midi/midi';
import { Engine } from '../audio/engine';
import { dmbFetch } from '../sources/dropmybeats';
import { Btn } from './Controls';

export function SettingsPanel({ onClose, midi, engine, onSettings, onOpenFlx4 }: { onClose: () => void; midi: MidiController; engine: Engine; onSettings: (s: Settings) => void; onOpenFlx4: () => void }) {
  const [s, setS] = useState<Settings>(loadSettings());
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [, tick] = useState(0);
  const [outputs, setOutputs] = useState<{ id: string; label: string }[] | null>(null);
  const [dmbTest, setDmbTest] = useState<string | null>(null);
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

          <label className="chk"><input type="checkbox" checked={s.tempoInvert} onChange={e => upd({ tempoInvert: e.target.checked })} /> Invert controller tempo fader (off = Pioneer style: fader up = slower)</label>

          <h4>Audio output</h4>
          <p className="muted">The DDJ-FLX4 is a 4-channel sound card: outputs 1-2 go to the speakers (MASTER OUT), 3-4 to the headphones. Choose it below, then switch on 4-channel routing so CH CUE and the HEADPHONES MIX knob work in your headphones. Chrome or Edge only.</p>
          <div className="row">
            <select value={engine.state.outputDevice} onFocus={() => { if (!outputs) engine.listOutputs().then(setOutputs); }} onChange={e => engine.setOutputDevice(e.target.value).then(() => tick(x => x + 1))}>
              <option value="">System default output</option>
              {(outputs || []).filter(o => o.id).map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <Btn className="tiny" onClick={() => engine.listOutputs().then(setOutputs)}>REFRESH</Btn>
            <Btn on={engine.state.outputMode === 'quad'} color="#7cff4a" onClick={() => { engine.setOutputMode(engine.state.outputMode === 'quad' ? 'stereo' : 'quad'); tick(x => x + 1); }}>4-CH: MASTER 1-2 · PHONES 3-4</Btn>
          </div>
          <p className="muted">Output reports {engine.state.outputChannels} channel{engine.state.outputChannels === 1 ? '' : 's'}.{engine.state.outputError && <span className="error"> {engine.state.outputError}</span>}</p>

          <h4>DropMyBeats requests</h4>
          <p className="muted">Shows your event's live request queue as the <b>Requests</b> crate in the browser. The event code is enough to read it; add the admin key or manager PIN to mark songs as playing when you start them.</p>
          <div className="row"><input value={s.dmbUrl} onChange={e => upd({ dmbUrl: e.target.value })} placeholder="https://drop-my-beats.vercel.app" /></div>
          <div className="row" style={{ marginTop: 6 }}>
            <input value={s.dmbCode} onChange={e => upd({ dmbCode: e.target.value.toUpperCase() })} placeholder="Event code" />
            <input type="password" value={s.dmbKey} onChange={e => upd({ dmbKey: e.target.value })} placeholder="Admin key or manager PIN (optional)" />
            <Btn onClick={async () => { setDmbTest('…'); try { const r = await dmbFetch(); setDmbTest(`Connected to ${r.name} — ${r.queue.length} request${r.queue.length === 1 ? '' : 's'} waiting`); } catch (e: any) { setDmbTest(e?.message || String(e)); } }}>TEST</Btn>
          </div>
          {dmbTest && <p className={dmbTest.startsWith('Connected') ? 'ok' : 'error'}>{dmbTest}</p>}
          <label className="chk"><input type="checkbox" checked={s.dmbAutoMark} onChange={e => upd({ dmbAutoMark: e.target.checked })} /> Mark a request as playing when its deck starts (needs the key / PIN)</label>

          <h4>Spotify</h4>
          {location.hostname === 'localhost' ? (
            <p className="error">Spotify doesn't accept "localhost". Open this console at <a href={location.href.replace('//localhost', '//127.0.0.1')}>{location.origin.replace('localhost', '127.0.0.1')}</a> and set up Spotify there (settings are saved per address, so enter them again).</p>
          ) : (
            <p className="muted">Create an app at <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">developer.spotify.com/dashboard</a>, tick <b>Web API</b> and <b>Web Playback SDK</b>, add <code>{redirect}</code> as a Redirect URI, then paste the app's Client ID here. Playback needs Spotify Premium (Spotify's rule). Search works on any account.</p>
          )}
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
              <div className="row">
                <Btn color="#00e5ff" onClick={() => midi.connect().then(() => tick(x => x + 1)).catch(e => alert(e.message))}>CONNECT MIDI</Btn>
                <select value={midi.profile} onChange={e => { midi.setProfile(e.target.value as Profile); tick(x => x + 1); }}>
                  <option value="auto">Auto-detect (DDJ-FLX4 built in)</option>
                  <option value="flx4">Pioneer DDJ-FLX4</option>
                  <option value="map">Custom map / MIDI learn (DDJ-SX family default)</option>
                </select>
                <Btn className="tiny" onClick={() => { onClose(); onOpenFlx4(); }}>VIRTUAL FLX4 + MONITOR</Btn>
              </div>
              <p className="muted">{midi.inputs.length ? `Inputs: ${midi.inputs.join(', ')}` : 'No inputs yet — plug in the controller and press CONNECT MIDI.'} {midi.flx4Connected && <b className="ok">DDJ-FLX4 detected{midi.usingFlx4 ? ' — FLX4 mapping and LEDs active' : ''}.</b>}</p>
              <p className="muted">Last message: <code>{midi.lastMessage || '—'}</code></p>
              {!midi.usingFlx4 && (
                <>
                  <p className="muted">The custom map follows the DDJ-SX family (decks on MIDI ch 1/2, mixer ch 7, pads ch 8/9). For anything else: click LEARN next to a function, then move the control.</p>
                  <div className="row"><Btn className="tiny" onClick={() => midi.resetMap()}>RESET TO DDJ-SX3 MAP</Btn></div>
                  <div className="learn-grid">
                    {ACTIONS.map(a => <button key={a} className={midi.learning === a ? 'on' : ''} onClick={() => midi.learn(midi.learning === a ? null : a)}>{a}{Object.entries(midi.map).find(([, v]) => v === a) ? ' ●' : ''}</button>)}
                  </div>
                </>
              )}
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

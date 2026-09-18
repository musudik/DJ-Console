/*
 * Spotify — Authorization Code with PKCE (no secret needed, runs fully in the browser),
 * search via Web API, playback via the Web Playback SDK (Spotify Premium required for playback).
 * Spotify audio is DRM-protected so it plays through Spotify's own player: fader/crossfader/volume
 * work, but EQ / FX / scratching do not (same limitation as every browser DJ app).
 */
import { Track } from '../audio/deck';
import { loadSettings } from './settings';

const TOKEN_KEY = 'djconsole.spotify.token';
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';

function redirectUri() { return window.location.origin + window.location.pathname; }
function b64url(a: ArrayBuffer) { return btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

export function spotifyToken(): string | null {
  try { const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null'); if (t && t.expires > Date.now()) return t.access_token; } catch { }
  return null;
}
export function spotifyLogout() { localStorage.removeItem(TOKEN_KEY); }

export async function spotifyLogin() {
  const { spotifyClientId } = loadSettings();
  if (!spotifyClientId) throw new Error('Add your Spotify Client ID in Settings (create an app at developer.spotify.com, redirect URI = ' + redirectUri() + ')');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)).buffer);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem('djconsole.spotify.verifier', verifier);
  const p = new URLSearchParams({ client_id: spotifyClientId, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES, code_challenge_method: 'S256', code_challenge: challenge });
  window.location.href = 'https://accounts.spotify.com/authorize?' + p.toString();
}

/** Call once on page load: finishes the PKCE flow if we were redirected back with ?code= */
export async function spotifyHandleRedirect() {
  const code = new URLSearchParams(window.location.search).get('code'); if (!code) return;
  const verifier = sessionStorage.getItem('djconsole.spotify.verifier'); const { spotifyClientId } = loadSettings();
  if (!verifier || !spotifyClientId) return;
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: spotifyClientId, grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: verifier }),
  });
  const j = await r.json();
  if (j.access_token) localStorage.setItem(TOKEN_KEY, JSON.stringify({ access_token: j.access_token, expires: Date.now() + (j.expires_in - 60) * 1000 }));
  window.history.replaceState({}, '', redirectUri());
}

export async function spotifySearch(q: string): Promise<Track[]> {
  const token = spotifyToken(); if (!token) throw new Error('Connect Spotify first (Settings → Spotify → Connect)');
  const r = await fetch(`https://api.spotify.com/v1/search?type=track&limit=25&q=${encodeURIComponent(q)}`, { headers: { Authorization: 'Bearer ' + token } });
  if (r.status === 401) { spotifyLogout(); throw new Error('Spotify session expired — connect again'); }
  const j = await r.json();
  return (j.tracks?.items || []).map((x: any): Track => ({
    id: 'sp' + x.id, title: x.name, artist: x.artists.map((a: any) => a.name).join(', '), album: x.album?.name, source: 'spotify',
    streamId: x.uri, duration: x.duration_ms / 1000, artwork: x.album?.images?.[1]?.url || x.album?.images?.[0]?.url,
    url: x.preview_url || undefined,
  }));
}

// ---- Web Playback SDK wrapper ----
declare global { interface Window { Spotify: any; onSpotifyWebPlaybackSDKReady: () => void; } }
let sdkPromise: Promise<void> | null = null;
function loadSdk() {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<void>((res) => {
    if (window.Spotify) return res();
    window.onSpotifyWebPlaybackSDKReady = () => res();
    const s = document.createElement('script'); s.src = 'https://sdk.scdn.co/spotify-player.js'; document.head.appendChild(s);
  });
  return sdkPromise;
}

export class SpotifyPlayer {
  private player: any; private deviceId = ''; private state: any = null; private stateAt = 0;
  onChange: () => void = () => { };
  error: string | null = null;
  async init(name: string) {
    await loadSdk();
    const token = spotifyToken(); if (!token) throw new Error('Not connected to Spotify');
    this.player = new window.Spotify.Player({ name, getOAuthToken: (cb: any) => cb(spotifyToken()), volume: 1 });
    await new Promise<void>((res, rej) => {
      this.player.addListener('ready', ({ device_id }: any) => { this.deviceId = device_id; res(); });
      this.player.addListener('initialization_error', (e: any) => rej(new Error(e.message)));
      this.player.addListener('authentication_error', (e: any) => rej(new Error(e.message)));
      this.player.addListener('account_error', () => rej(new Error('Spotify Premium is required for playback')));
      this.player.addListener('player_state_changed', (s: any) => { this.state = s; this.stateAt = performance.now(); this.onChange(); });
      this.player.connect();
    });
  }
  async load(uri: string) {
    const token = spotifyToken();
    await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${this.deviceId}`, { method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ uris: [uri] }) });
    await new Promise(r => setTimeout(r, 400)); await this.player.pause();
  }
  play() { this.player?.resume(); } pause() { this.player?.pause(); }
  seek(sec: number) { this.player?.seek(sec * 1000); }
  setVolume(v: number) { this.player?.setVolume(Math.max(0, Math.min(1, v))); }
  get playing() { return !!this.state && !this.state.paused; }
  get position() { if (!this.state) return 0; return (this.state.position + (this.state.paused ? 0 : performance.now() - this.stateAt)) / 1000; }
  get duration() { return this.state ? this.state.duration / 1000 : 0; }
  destroy() { this.player?.disconnect(); }
}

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
  // Spotify caps search at 10 results per request for Development Mode apps (Feb 2026), so fetch 2 pages
  const page = async (offset: number) => {
    const r = await fetch(`https://api.spotify.com/v1/search?type=track&limit=10&offset=${offset}&q=${encodeURIComponent(q)}`, { headers: { Authorization: 'Bearer ' + token } });
    if (r.status === 401) { spotifyLogout(); throw new Error('Spotify session expired — connect again'); }
    if (r.status === 403) throw new Error('Spotify refused the search (403). The app owner needs Spotify Premium, and your account must be added under User Management in the Spotify dashboard.');
    if (r.status === 429) throw new Error('Spotify rate limit reached — wait a minute and try again.');
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Spotify search failed (${r.status}): ${j?.error?.message || r.statusText}`);
    return (j.tracks?.items || []) as any[];
  };
  const first = await page(0);
  const more = first.length === 10 ? await page(10).catch(() => []) : [];
  const seen = new Set<string>();
  const j = { tracks: { items: [...first, ...more].filter(x => x && !seen.has(x.id) && seen.add(x.id)) } };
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

/* ---- one shared Spotify Connect device for the whole page ----
 * The Web Playback SDK supports a single player per page (a second one silently replaces the first),
 * and Spotify plays only one stream per account anyway. So both decks share one device, "DJ Console",
 * and whichever deck presses play owns it; the other deck's Spotify track pauses. */
interface Shared { player: any; deviceId: string; listeners: Set<(st: any) => void> }
let shared: Shared | null = null;
let sharedInit: Promise<Shared> | null = null;
let owner: SpotifyPlayer | null = null;

function getShared(): Promise<Shared> {
  if (shared) return Promise.resolve(shared);
  if (sharedInit) return sharedInit;
  sharedInit = (async () => {
    await loadSdk();
    if (!spotifyToken()) throw new Error('Not connected to Spotify');
    const player = new window.Spotify.Player({ name: 'DJ Console', getOAuthToken: (cb: any) => cb(spotifyToken()), volume: 1 });
    const listeners = new Set<(st: any) => void>();
    const deviceId = await new Promise<string>((res, rej) => {
      const t = setTimeout(() => rej(new Error('Spotify player did not start. Check that this Spotify account has Premium, then reload the page.')), 15000);
      player.addListener('ready', ({ device_id }: any) => { clearTimeout(t); res(device_id); });
      player.addListener('initialization_error', (e: any) => { clearTimeout(t); rej(new Error('Spotify: ' + e.message)); });
      player.addListener('authentication_error', (e: any) => { clearTimeout(t); rej(new Error('Spotify login expired or missing permissions — disconnect and connect again in Settings. (' + e.message + ')')); });
      player.addListener('account_error', () => { clearTimeout(t); rej(new Error('Spotify Premium is required for playback.')); });
      player.addListener('playback_error', (e: any) => { if (owner) { owner.error = 'Spotify playback error: ' + e.message; owner.onChange(); } });
      player.addListener('player_state_changed', (st: any) => listeners.forEach(f => f(st)));
      player.connect().then((ok: boolean) => { if (!ok) { clearTimeout(t); rej(new Error('Spotify player could not connect.')); } });
    });
    const sh: Shared = { player, deviceId, listeners }; shared = sh;
    return sh;
  })();
  const pr = sharedInit; pr.catch(() => { sharedInit = null; });
  return pr;
}

const api = (path: string, init: RequestInit = {}) =>
  fetch('https://api.spotify.com/v1' + path, { ...init, headers: { Authorization: 'Bearer ' + spotifyToken(), 'Content-Type': 'application/json', ...(init.headers || {}) } });

/** A deck's view of the shared Spotify player. The track starts on the first play() (inside the click, for the autoplay rule). */
export class SpotifyPlayer {
  private state: any = null; private stateAt = 0; private uri = ''; private startAt = 0; private volume = 1;
  private onState = (st: any) => {
    if (owner !== this) return;
    if (st && st.track_window?.current_track?.uri && st.track_window.current_track.uri !== this.uri && !st.track_window.current_track.linked_from?.uri) { /* another track — ignore */ }
    this.state = st; this.stateAt = performance.now(); this.onChange();
  };
  onChange: () => void = () => { };
  error: string | null = null;
  async init(_name: string) { const sh = await getShared(); sh.listeners.add(this.onState); }
  async load(uri: string) { this.uri = uri; this.startAt = 0; this.state = null; if (owner === this) { owner = null; shared?.player.pause().catch(() => { }); } this.onChange(); }

  private async startTrack() {
    const sh = await getShared();
    const prev = owner; owner = this;
    if (prev && prev !== this) { prev.startAt = prev.position; prev.state = null; prev.error = 'Paused — Spotify is playing on the other deck (one Spotify stream at a time).'; prev.onChange(); }
    const body = JSON.stringify({ uris: [this.uri], position_ms: Math.round(this.startAt * 1000) });
    let last = '';
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt > 0) { await api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [sh.deviceId], play: false }) }); await new Promise(r => setTimeout(r, 700)); }
      const r = await api(`/me/player/play?device_id=${encodeURIComponent(sh.deviceId)}`, { method: 'PUT', body });
      if (r.ok) { this.error = null; sh.player.setVolume(this.volume); this.onChange(); return; }
      if (r.status === 401) { spotifyLogout(); throw new Error('Spotify session expired — connect again in Settings.'); }
      const j = await r.json().catch(() => ({}));
      last = `${r.status} ${j?.error?.message || r.statusText}`;
      if (r.status === 403) throw new Error('Spotify refused playback (' + last + '). Premium is required, and your account must be added under User Management in the Spotify dashboard.');
      await new Promise(res => setTimeout(res, 500 * (attempt + 1)));
    }
    let seen = '';
    try { const d = await (await api('/me/player/devices')).json(); seen = (d.devices || []).map((x: any) => x.name).join(', '); } catch { }
    throw new Error(`Spotify can't start the DJ Console player (${last}). Devices Spotify sees: ${seen || 'none'}. Reload the page and try again.`);
  }
  play() {
    shared?.player.activateElement?.();            // inside the click: satisfies the browser's autoplay rule
    this.error = null;
    if (owner !== this || !this.state) this.startTrack().catch(e => { this.error = e.message; this.onChange(); });
    else shared?.player.resume();
  }
  pause() { if (owner === this) shared?.player.pause(); }
  seek(sec: number) { sec = Math.max(0, sec); if (owner === this && this.state) shared?.player.seek(sec * 1000); else { this.startAt = sec; this.onChange(); } }
  setVolume(v: number) { this.volume = Math.max(0, Math.min(1, v)); if (owner === this) shared?.player.setVolume(this.volume); }
  get playing() { return owner === this && !!this.state && !this.state.paused; }
  get position() { if (owner !== this || !this.state) return this.startAt; return (this.state.position + (this.state.paused ? 0 : performance.now() - this.stateAt)) / 1000; }
  get duration() { return owner === this && this.state ? this.state.duration / 1000 : 0; }
  destroy() { shared?.listeners.delete(this.onState); if (owner === this) { owner = null; shared?.player.pause().catch(() => { }); } }
}

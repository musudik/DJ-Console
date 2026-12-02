import { Track } from '../audio/deck';
import { backendBase, loadSettings } from './settings';

export type ProviderId = 'library' | 'itunes' | 'audius' | 'jamendo' | 'youtube' | 'spotify' | 'backend' | 'url';
export interface Provider { id: ProviderId; label: string; hint: string; search(q: string): Promise<Track[]>; }

const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- iTunes / Apple Music (30s previews, no key, CORS enabled) ----------
export const itunes: Provider = {
  id: 'itunes', label: 'Apple Music', hint: 'Search any song — 30 s previews, full deck control',
  async search(q) {
    const r = await fetch(`https://itunes.apple.com/search?media=music&entity=song&limit=25&term=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error(`iTunes ${r.status}`);
    const j = await r.json();
    return (j.results || []).filter((x: any) => x.previewUrl).map((x: any): Track => ({
      id: 'it' + x.trackId, title: x.trackName, artist: x.artistName, album: x.collectionName, source: 'itunes',
      url: x.previewUrl, artwork: (x.artworkUrl100 || '').replace('100x100', '300x300'), duration: 30,
    }));
  },
};

// ---------- Audius (free full-length tracks from independent artists, CORS enabled) ----------
let audiusHost: string | null = null;
async function audiusBase() {
  if (audiusHost) return audiusHost;
  try { const r = await fetch('https://api.audius.co'); const j = await r.json(); audiusHost = j.data?.[0] || 'https://discoveryprovider.audius.co'; }
  catch { audiusHost = 'https://discoveryprovider.audius.co'; }
  return audiusHost!;
}
export const audius: Provider = {
  id: 'audius', label: 'Audius', hint: 'Full-length free tracks (electronic, hip-hop, remixes)',
  async search(q) {
    const base = await audiusBase();
    const r = await fetch(`${base}/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=DJConsole`);
    if (!r.ok) throw new Error(`Audius ${r.status}`);
    const j = await r.json();
    return (j.data || []).map((x: any): Track => ({
      id: 'au' + x.id, title: x.title, artist: x.user?.name || '', source: 'audius', duration: x.duration,
      url: `${base}/v1/tracks/${x.id}/stream?app_name=DJConsole`, artwork: x.artwork?.['480x480'] || x.artwork?.['150x150'], bpm: x.bpm || undefined,
    }));
  },
};
export async function audiusTrending(): Promise<Track[]> {
  const base = await audiusBase();
  const r = await fetch(`${base}/v1/tracks/trending?genre=Electronic&app_name=DJConsole`); const j = await r.json();
  return (j.data || []).slice(0, 20).map((x: any): Track => ({ id: 'au' + x.id, title: x.title, artist: x.user?.name || '', source: 'audius', duration: x.duration, url: `${base}/v1/tracks/${x.id}/stream?app_name=DJConsole`, artwork: x.artwork?.['480x480'], bpm: x.bpm || undefined }));
}

// ---------- Jamendo (Creative Commons full tracks, needs free client id) ----------
export const jamendo: Provider = {
  id: 'jamendo', label: 'Jamendo', hint: 'Creative-Commons full tracks (needs a free client id in Settings)',
  async search(q) {
    const { jamendoClientId } = loadSettings(); if (!jamendoClientId) throw new Error('Add a Jamendo client id in Settings (free at developer.jamendo.com)');
    const r = await fetch(`https://api.jamendo.com/v3.0/tracks/?client_id=${jamendoClientId}&format=json&limit=25&search=${encodeURIComponent(q)}&audioformat=mp32`);
    const j = await r.json();
    return (j.results || []).map((x: any): Track => ({ id: 'jm' + x.id, title: x.name, artist: x.artist_name, album: x.album_name, source: 'jamendo', url: x.audio, artwork: x.album_image, duration: x.duration }));
  },
};

// ---------- YouTube ----------
export function parseYouTubeId(s: string): string | null {
  const m = s.match(/(?:youtu\.be\/|v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/) || s.match(/^([A-Za-z0-9_-]{11})$/);
  return m ? m[1] : null;
}
export const youtube: Provider = {
  id: 'youtube', label: 'YouTube', hint: 'Paste a link, or search with a YouTube API key / the optional backend',
  async search(q) {
    const id = parseYouTubeId(q.trim());
    if (id) return [{ id: 'yt' + id, title: 'YouTube video ' + id, artist: 'YouTube', source: 'youtube', streamId: id, artwork: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` }];
    const { youtubeApiKey } = loadSettings();
    if (youtubeApiKey) {
      const r = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&videoSyndicated=true&videoCategoryId=10&maxResults=20&q=${encodeURIComponent(q)}&key=${youtubeApiKey}`);
      const j = await r.json(); if (j.error) throw new Error(j.error.message);
      return (j.items || []).map((x: any): Track => ({ id: 'yt' + x.id.videoId, title: decode(x.snippet.title), artist: x.snippet.channelTitle, source: 'youtube', streamId: x.id.videoId, artwork: x.snippet.thumbnails?.medium?.url }));
    }
    if (await backendAvailable()) {
      const r = await fetch(`${backendBase()}/yt/search?q=${encodeURIComponent(q)}`); const j = await r.json();
      return (j.results || []).map((x: any): Track => ({ id: 'yt' + x.id, title: x.title, artist: x.uploader || 'YouTube', source: 'youtube', streamId: x.id, duration: x.duration, artwork: x.thumbnail }));
    }
    throw new Error('Paste a YouTube link, or add a YouTube Data API key in Settings, or run the optional backend for search.');
  },
};
const decode = (s: string) => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };

// ---------- Backend (yt-dlp powered: search + full Web Audio control of YouTube audio) ----------
let backendOk: boolean | null = null;
export async function backendAvailable(force = false) {
  if (backendOk !== null && !force) return backendOk;
  try { const r = await fetch(`${backendBase()}/health`, { signal: AbortSignal.timeout(2500) }); backendOk = r.ok; } catch { backendOk = false; }
  return backendOk;
}
export const backend: Provider = {
  id: 'backend', label: 'YouTube (full control)', hint: 'Audio pulled by your own backend — EQ, FX, loops, scratch all work',
  async search(q) {
    if (!(await backendAvailable(true))) throw new Error('Backend not reachable. Run `npm run server` (needs yt-dlp) or set its URL in Settings.');
    const id = parseYouTubeId(q.trim());
    const items = id ? [{ id, title: 'YouTube ' + id, uploader: 'YouTube' }] : (await (await fetch(`${backendBase()}/yt/search?q=${encodeURIComponent(q)}`)).json()).results || [];
    return items.map((x: any): Track => ({ id: 'be' + x.id, title: x.title, artist: x.uploader || 'YouTube', source: 'backend', url: `${backendBase()}/yt/audio?id=${x.id}`, duration: x.duration, artwork: x.thumbnail || `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg` }));
  },
};

// ---------- Direct URL ----------
export const urlProvider: Provider = {
  id: 'url', label: 'Audio URL', hint: 'Any direct MP3/WAV/OGG/M4A link (server must allow CORS — or use the backend relay)',
  async search(q) {
    const u = q.trim(); if (!/^https?:\/\//.test(u)) throw new Error('Enter a full http(s) URL');
    const name = decodeURIComponent(u.split('/').pop()?.split('?')[0] || 'track');
    const viaProxy = (await backendAvailable()) ? `${backendBase()}/proxy?url=${encodeURIComponent(u)}` : u;
    return [{ id: 'url' + uid(), title: name, artist: new URL(u).hostname, source: 'url', url: viaProxy }];
  },
};

export const PROVIDERS: Provider[] = [itunes, audius, youtube, backend, jamendo, urlProvider];

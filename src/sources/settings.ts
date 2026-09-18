/* Persisted settings for the song providers (API keys live only in the user's browser). */
export interface Settings {
  youtubeApiKey: string;
  spotifyClientId: string;
  jamendoClientId: string;
  backendUrl: string;      // e.g. http://localhost:8787 or https://my-dj-backend.onrender.com  ('' = same origin /api)
  vinylMode: boolean;
}
const KEY = 'djconsole.settings.v1';
const defaults: Settings = { youtubeApiKey: '', spotifyClientId: '', jamendoClientId: '', backendUrl: '', vinylMode: true };

export function loadSettings(): Settings {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...defaults }; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { } }
export function backendBase() { const s = loadSettings(); return (s.backendUrl || '').replace(/\/$/, '') + '/api'; }

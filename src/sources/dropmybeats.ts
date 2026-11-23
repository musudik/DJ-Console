/*
 * DropMyBeats — the live song-request queue from the DropMyBeats guest app, shown as a crate in the Browser.
 * Read-only with just the event code; add the admin key / manager PIN to mark songs as playing.
 */
import { loadSettings } from './settings';

export interface DmbRequest {
  id: string; title: string; artist: string; album?: string; artwork?: string; previewUrl?: string; duration?: number;
  by: string; likes: number; tipTotal: number; status: 'queued' | 'playing' | 'played' | string; pinned?: boolean;
}
export interface DmbState { name: string; djName?: string; nowPlaying: DmbRequest | null; queue: DmbRequest[]; played: DmbRequest[]; currency?: string; }

function base() { const s = loadSettings(); return (s.dmbUrl || '').trim().replace(/\/$/, ''); }
export function dmbConfigured() { const s = loadSettings(); return !!(base() && s.dmbCode.trim()); }

export async function dmbFetch(): Promise<DmbState> {
  const s = loadSettings(); const code = encodeURIComponent(s.dmbCode.trim().toUpperCase());
  if (!base() || !code) throw new Error('Add your DropMyBeats event code in Settings → DropMyBeats.');
  const key = s.dmbKey.trim();
  const r = key
    ? await fetch(`${base()}/api/events/${code}/dj`, { headers: { 'x-dmb-key': key }, cache: 'no-store' })
    : await fetch(`${base()}/api/events/${code}/state`, { cache: 'no-store' });
  if (r.status === 404) throw new Error(`No DropMyBeats event with code ${s.dmbCode.toUpperCase()}.`);
  if (r.status === 403) throw new Error('DropMyBeats rejected the admin key / PIN. Fix it in Settings or clear it for read-only.');
  if (!r.ok) throw new Error(`DropMyBeats ${r.status}`);
  const j = await r.json(); const st = key ? j.state : j;
  return { name: st.name, djName: st.djName, nowPlaying: st.nowPlaying, queue: st.queue || [], played: st.played || [], currency: st.settings?.currency };
}

/** Tell DropMyBeats a request is now playing (needs admin key / manager PIN). Silent no-op without one. */
export async function dmbMarkPlaying(id: string): Promise<boolean> {
  const s = loadSettings(); if (!s.dmbKey.trim() || !dmbConfigured()) return false;
  const r = await fetch(`${base()}/api/events/${encodeURIComponent(s.dmbCode.trim().toUpperCase())}/act`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-dmb-key': s.dmbKey.trim() },
    body: JSON.stringify({ type: 'dj:set-status', data: { id, status: 'playing' } }),
  });
  return r.ok;
}

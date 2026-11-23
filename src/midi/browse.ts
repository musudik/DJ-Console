/*
 * Browse bus — connects the controller's BROWSE knob / LOAD buttons (or the virtual controller)
 * to whatever track list the Browser is currently showing.
 */
import { Track } from '../audio/deck';

export interface BrowseTarget {
  /** move the cursor by n rows */
  move(n: number): void;
  /** BROWSE press: next (+1) or previous (-1) source tab */
  tab(dir: 1 | -1): void;
  /** LOAD button */
  load(deck: 'A' | 'B'): void;
}

class BrowseBus {
  target: BrowseTarget | null = null;
  move(n: number) { this.target?.move(n); }
  tab(dir: 1 | -1) { this.target?.tab(dir); }
  load(deck: 'A' | 'B') { this.target?.load(deck); }
}
export const browseBus = new BrowseBus();

/* ---------- matching a requested song to a track in the library ---------- */
const norm = (s: string) => (s || '').toLowerCase()
  .replace(/\(.*?\)|\[.*?\]/g, ' ')                       // (Official Video), [Remastered]
  .replace(/\b(feat|ft|featuring)\b.*$/g, ' ')
  .replace(/[^a-z0-9À-ɏऀ-ൿ]+/g, ' ')  // keep Latin accents + Indic scripts
  .replace(/\s+/g, ' ').trim();

function words(s: string) { return new Set(norm(s).split(' ').filter(w => w.length > 1)); }
function overlap(a: Set<string>, b: Set<string>) { if (!a.size || !b.size) return 0; let n = 0; a.forEach(w => { if (b.has(w)) n++; }); return n / Math.max(a.size, b.size); }

/** Best library match for a requested title/artist, or null. Score 0..1 */
export function matchTrack(library: Track[], title: string, artist: string): { track: Track; score: number } | null {
  const tw = words(title), aw = words(artist);
  let best: { track: Track; score: number } | null = null;
  for (const t of library) {
    const hay = words(`${t.title} ${t.artist}`);
    const titleScore = overlap(tw, words(t.title)) * 0.7 + overlap(tw, hay) * 0.3;
    const artistScore = aw.size ? Math.max(overlap(aw, words(t.artist)), overlap(aw, hay)) : 0.5;
    const score = titleScore * 0.75 + artistScore * 0.25;
    if (titleScore >= 0.6 && (!best || score > best.score)) best = { track: t, score };
  }
  return best && best.score >= 0.55 ? best : null;
}

import React, { useRef } from 'react';
import { Deck, PAD_COLORS } from '../audio/deck';
import { useAnimationFrame } from '../store';

const BAND = { low: '#ff3d81', mid: '#7cff4a', high: '#00e5ff' };

/** Full-track overview: click to needle-search (like the DDJ-SX3 needle search strip). */
export function Overview({ deck, color, height = 44 }: { deck: Deck; color: string; height?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useAnimationFrame(() => {
    const c = canvas.current; if (!c) return; const g = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1; const W = c.clientWidth, H = height;
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.fillStyle = '#0a0c11'; g.fillRect(0, 0, W, H);
    const a = deck.state.analysis; const st = deck.state;
    if (a) {
      const wf = a.waveform; const n = wf.all.length; const mid = H / 2;
      for (let x = 0; x < W; x++) {
        const i = Math.floor(x / W * n); const v = wf.all[i] * (mid - 2);
        const e = wf.low[i] + wf.mid[i] + wf.high[i] + 1e-6;
        const r = Math.round((wf.low[i] * 255 + wf.mid[i] * 124 + wf.high[i] * 0) / e), gg = Math.round((wf.low[i] * 61 + wf.mid[i] * 255 + wf.high[i] * 229) / e), b = Math.round((wf.low[i] * 129 + wf.mid[i] * 74 + wf.high[i] * 255) / e);
        g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(x, mid - v, 1, v * 2);
      }
      // played area overlay
      const px = (deck.position / st.duration) * W; g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 0, px, H);
      if (st.loop.active) { g.fillStyle = 'rgba(124,255,74,0.25)'; g.fillRect(st.loop.start / st.duration * W, 0, (st.loop.end - st.loop.start) / st.duration * W, H); }
      st.hotCues.forEach((hc, i) => { if (!hc) return; const x = hc.pos / st.duration * W; g.fillStyle = PAD_COLORS[i]; g.fillRect(x - 1, 0, 2, H); g.fillRect(x - 1, 0, 8, 6); });
      g.fillStyle = color; g.fillRect(px - 1, 0, 2, H);
    } else if (st.loading) { g.fillStyle = '#7b8496'; g.font = '12px Inter, system-ui'; g.fillText('Analysing…', 8, H / 2 + 4); }
  }, [deck, color, height]);
  const seek = (e: React.PointerEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); deck.seek((e.clientX - b.left) / b.width * deck.state.duration); };
  return <canvas ref={canvas} className="overview" style={{ height }} onPointerDown={e => { (e.currentTarget as Element).setPointerCapture(e.pointerId); seek(e); }} onPointerMove={e => { if (e.buttons) seek(e); }} />;
}

/** Zoomed scrolling waveform with beat grid, cue points and loop region. Drag to scrub. */
export function ScrollingWave({ deck, color, height = 90, seconds = 10 }: { deck: Deck; color: string; height?: number; seconds?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; pos: number } | null>(null);
  useAnimationFrame(() => {
    const c = canvas.current; if (!c) return; const g = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1; const W = c.clientWidth, H = height;
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.fillStyle = '#0a0c11'; g.fillRect(0, 0, W, H);
    const a = deck.state.analysis; const st = deck.state; const pos = deck.position;
    const pxPerSec = W / seconds; const t0 = pos - seconds / 2; const mid = H / 2;
    if (a) {
      const wf = a.waveform; const n = wf.all.length; const binsPerSec = n / st.duration;
      for (let x = 0; x < W; x++) {
        const t = t0 + x / pxPerSec; if (t < 0 || t >= st.duration) continue;
        const i = Math.floor(t * binsPerSec);
        const lo = wf.low[i] * (mid - 4), md = wf.mid[i] * (mid - 4), hi = wf.high[i] * (mid - 4);
        g.fillStyle = BAND.low; g.fillRect(x, mid - lo, 1, lo * 2);
        g.fillStyle = BAND.mid; g.globalAlpha = 0.8; g.fillRect(x, mid - md * 0.8, 1, md * 1.6);
        g.fillStyle = BAND.high; g.globalAlpha = 0.9; g.fillRect(x, mid - hi * 0.6, 1, hi * 1.2); g.globalAlpha = 1;
      }
      // beat grid
      if (st.bpm > 0) {
        const bl = 60 / st.bpm; const first = st.firstBeat + Math.floor((t0 - st.firstBeat) / bl) * bl;
        for (let t = first; t < t0 + seconds; t += bl) {
          const k = Math.round((t - st.firstBeat) / bl); const x = (t - t0) * pxPerSec;
          g.fillStyle = k % 4 === 0 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.18)'; g.fillRect(x, 0, 1, k % 4 === 0 ? H : 8); if (k % 4 === 0) g.fillRect(x, H - 8, 1, 8);
        }
      }
      if (st.loop.end > st.loop.start) { const x0 = (st.loop.start - t0) * pxPerSec, x1 = (st.loop.end - t0) * pxPerSec; g.fillStyle = st.loop.active ? 'rgba(124,255,74,0.22)' : 'rgba(124,255,74,0.08)'; g.fillRect(x0, 0, x1 - x0, H); g.fillStyle = '#7cff4a'; g.fillRect(x0, 0, 1, H); g.fillRect(x1, 0, 1, H); }
      st.hotCues.forEach((hc, i) => { if (!hc) return; const x = (hc.pos - t0) * pxPerSec; if (x < -20 || x > W) return; g.fillStyle = PAD_COLORS[i]; g.fillRect(x, 0, 2, H); g.fillRect(x, 0, 16, 12); g.fillStyle = '#000'; g.font = 'bold 9px Inter, system-ui'; g.fillText(String(i + 1), x + 4, 10); });
      { const x = (st.cuePoint - t0) * pxPerSec; g.fillStyle = '#ff8a3d'; g.fillRect(x - 1, 0, 2, H); g.beginPath(); g.moveTo(x - 6, H); g.lineTo(x + 6, H); g.lineTo(x, H - 8); g.fill(); }
      if (st.slip && st.playing) { const x = (deck.ghostPosition - t0) * pxPerSec; g.fillStyle = 'rgba(255,210,61,0.9)'; g.fillRect(x, 0, 2, H); }
    }
    g.fillStyle = color; g.fillRect(W / 2 - 1, 0, 2, H);
  }, [deck, color, height, seconds]);
  const down = (e: React.PointerEvent) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, pos: deck.position }; };
  const move = (e: React.PointerEvent) => { const d = drag.current; if (!d) return; const W = (e.currentTarget as HTMLElement).clientWidth; deck.seek(d.pos - (e.clientX - d.x) / W * seconds); };
  return <canvas ref={canvas} className="scrollwave" style={{ height, touchAction: 'none' }} onPointerDown={down} onPointerMove={move} onPointerUp={() => drag.current = null} onPointerCancel={() => drag.current = null} />;
}

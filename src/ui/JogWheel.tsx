import React, { useRef } from 'react';
import { Deck } from '../audio/deck';
import { useAnimationFrame } from '../store';

/*
 * Jog wheel: the inner platter scratches (vinyl mode) or nudges; the outer ring always pitch-bends.
 * The needle/position indicator spins like the DDJ-SX3's centre display (one revolution ≈ 1.8 s, like a CDJ).
 */
export function JogWheel({ deck, color, vinylMode, size = 220 }: { deck: Deck; color: string; vinylMode: boolean; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ inner: boolean; lastAngle: number; lastT: number; vel: number } | null>(null);

  useAnimationFrame(() => {
    const c = canvas.current; if (!c) return; const g = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1; if (c.width !== size * dpr) { c.width = size * dpr; c.height = size * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, size, size);
    const r = size / 2; const cx = r, cy = r;
    // outer ring
    g.beginPath(); g.arc(cx, cy, r - 2, 0, Math.PI * 2); g.fillStyle = '#161a22'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#2a3140'; g.stroke();
    // ring ticks
    for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * (r - 6), cy + Math.sin(a) * (r - 6)); g.lineTo(cx + Math.cos(a) * (r - (i % 5 ? 10 : 15)), cy + Math.sin(a) * (r - (i % 5 ? 10 : 15))); g.strokeStyle = '#3a4252'; g.lineWidth = 1; g.stroke(); }
    // platter
    const pr = r * 0.72;
    const grad = g.createRadialGradient(cx - pr * 0.3, cy - pr * 0.3, pr * 0.1, cx, cy, pr);
    grad.addColorStop(0, '#2a3040'); grad.addColorStop(1, '#0d1016');
    g.beginPath(); g.arc(cx, cy, pr, 0, Math.PI * 2); g.fillStyle = grad; g.fill(); g.strokeStyle = deck.state.playing ? color : '#2a3140'; g.lineWidth = 2; g.stroke();
    // rotating position marker: 1 revolution per 1.8 s of track time
    const pos = deck.position; const a = (pos / 1.8) * Math.PI * 2 - Math.PI / 2;
    g.beginPath(); g.arc(cx, cy, pr - 8, a - 0.25, a + 0.25); g.strokeStyle = color; g.lineWidth = 5; g.lineCap = 'round'; g.stroke();
    // centre display
    g.beginPath(); g.arc(cx, cy, pr * 0.55, 0, Math.PI * 2); g.fillStyle = '#0a0c11'; g.fill();
    g.fillStyle = '#e8ecf3'; g.font = `600 ${size * 0.075}px "Inter", system-ui`; g.textAlign = 'center';
    const st = deck.state; const remaining = st.duration - pos;
    g.fillText(fmt(remaining, true), cx, cy - size * 0.04);
    g.fillStyle = color; g.font = `700 ${size * 0.11}px "Inter", system-ui`;
    g.fillText(st.bpm ? (st.bpm * Math.abs(st.tempo)).toFixed(1) : '---', cx, cy + size * 0.07);
    g.fillStyle = '#7b8496'; g.font = `500 ${size * 0.05}px "Inter", system-ui`;
    g.fillText(`${st.tempo >= 1 ? '+' : ''}${((st.tempo - 1) * 100).toFixed(1)}%   ${st.camelot !== '—' ? st.camelot : ''}`, cx, cy + size * 0.16);
    if (st.slip) { g.fillStyle = '#ffd23d'; g.font = `700 ${size * 0.045}px Inter, system-ui`; g.fillText('SLIP', cx, cy - size * 0.14); }
    // loop arc on the ring
    if (st.loop.active) { g.beginPath(); g.arc(cx, cy, r - 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.999); g.strokeStyle = 'rgba(124,255,74,0.35)'; g.lineWidth = 3; g.stroke(); }
  }, [deck, size, color]);

  const angleOf = (e: React.PointerEvent) => { const b = canvas.current!.getBoundingClientRect(); return Math.atan2(e.clientY - (b.top + b.height / 2), e.clientX - (b.left + b.width / 2)); };
  const radiusOf = (e: React.PointerEvent) => { const b = canvas.current!.getBoundingClientRect(); return Math.hypot(e.clientX - (b.left + b.width / 2), e.clientY - (b.top + b.height / 2)) / (b.width / 2); };

  const down = (e: React.PointerEvent) => {
    e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const inner = radiusOf(e) < 0.72;
    drag.current = { inner, lastAngle: angleOf(e), lastT: performance.now(), vel: 0 };
    if (inner && vinylMode) deck.jogTouch(true);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const a = angleOf(e); let da = a - d.lastAngle; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
    const now = performance.now(); const dt = Math.max(1, now - d.lastT) / 1000; d.lastAngle = a; d.lastT = now;
    // one full turn = 1.8 s of audio → angular velocity → playback rate
    const rate = (da / (2 * Math.PI)) * 1.8 / dt;
    d.vel = rate;
    if (d.inner && vinylMode) deck.jogVelocity(rate);
    else if (deck.state.playing) deck.nudge(Math.max(0.5, Math.min(1.5, 1 + rate * 0.08)));
    else deck.seek(deck.position + (da / (2 * Math.PI)) * 1.8);
  };
  const up = () => {
    const d = drag.current; if (!d) return; drag.current = null;
    if (d.inner && vinylMode) deck.jogTouch(false); else deck.nudge(1);
  };

  return <canvas ref={canvas} className="jog" style={{ width: size, height: size, touchAction: 'none' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />;
}

function fmt(s: number, neg = false) { s = Math.max(0, s); const m = Math.floor(s / 60); const sec = Math.floor(s % 60); const ms = Math.floor((s % 1) * 10); return `${neg ? '-' : ''}${m}:${sec < 10 ? '0' : ''}${sec}.${ms}`; }

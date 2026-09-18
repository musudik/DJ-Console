import React, { useCallback, useEffect, useRef, useState } from 'react';

/* ---------- Rotary knob (drag up/down, double-click to reset, wheel) ---------- */
export function Knob({ value, min = -1, max = 1, onChange, label, size = 44, color = '#e8ecf3', center = true, format }:
  { value: number; min?: number; max?: number; onChange: (v: number) => void; label?: string; size?: number; color?: string; center?: boolean; format?: (v: number) => string }) {
  const start = useRef<{ y: number; v: number } | null>(null);
  const range = max - min;
  const norm = (value - min) / range; // 0..1
  const angle = -135 + norm * 270;
  const onPointerDown = (e: React.PointerEvent) => { (e.target as Element).setPointerCapture(e.pointerId); start.current = { y: e.clientY, v: value }; };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return;
    const dy = start.current.y - e.clientY; const fine = e.shiftKey ? 0.25 : 1;
    onChange(Math.max(min, Math.min(max, start.current.v + dy / 150 * range * fine)));
  };
  const onPointerUp = () => { start.current = null; };
  const onWheel = (e: React.WheelEvent) => { e.preventDefault(); onChange(Math.max(min, Math.min(max, value - Math.sign(e.deltaY) * range * 0.03))); };
  const r = size / 2;
  const arc = (from: number, to: number) => {
    const a0 = (from - 90) * Math.PI / 180, a1 = (to - 90) * Math.PI / 180; const rr = r - 3;
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    return `M ${r + rr * Math.cos(a0)} ${r + rr * Math.sin(a0)} A ${rr} ${rr} 0 ${large} ${to > from ? 1 : 0} ${r + rr * Math.cos(a1)} ${r + rr * Math.sin(a1)}`;
  };
  const zero = center ? 0 : -135;
  return (
    <div className="knob" style={{ width: size }} title={format ? format(value) : undefined}>
      <svg width={size} height={size} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onDoubleClick={() => onChange(center ? (min + max) / 2 : min)} onWheel={onWheel} style={{ touchAction: 'none', cursor: 'ns-resize' }}>
        <path d={arc(-135, 135)} stroke="#242a36" strokeWidth={3} fill="none" />
        {Math.abs(angle - zero) > 0.5 && <path d={arc(zero, angle)} stroke={color} strokeWidth={3} fill="none" />}
        <circle cx={r} cy={r} r={r - 8} fill="url(#knobGrad)" stroke="#0a0c11" />
        <line x1={r} y1={r} x2={r + (r - 11) * Math.sin(angle * Math.PI / 180)} y2={r - (r - 11) * Math.cos(angle * Math.PI / 180)} stroke={color} strokeWidth={2.5} strokeLinecap="round" />
      </svg>
      {label && <span className="knob-label">{label}</span>}
    </div>
  );
}

/* ---------- Vertical / horizontal fader ---------- */
export function Fader({ value, min = 0, max = 1, onChange, vertical = true, length = 120, label, color = '#e8ecf3', center = false, onRelease }:
  { value: number; min?: number; max?: number; onChange: (v: number) => void; vertical?: boolean; length?: number; label?: string; color?: string; center?: boolean; onRelease?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const pos = (e: { clientX: number; clientY: number }) => {
    const b = ref.current!.getBoundingClientRect();
    const t = vertical ? 1 - (e.clientY - b.top) / b.height : (e.clientX - b.left) / b.width;
    return min + Math.max(0, Math.min(1, t)) * (max - min);
  };
  const down = (e: React.PointerEvent) => { dragging.current = true; (e.currentTarget as Element).setPointerCapture(e.pointerId); onChange(pos(e)); };
  const move = (e: React.PointerEvent) => { if (dragging.current) onChange(pos(e)); };
  const up = () => { dragging.current = false; onRelease?.(); };
  const norm = (value - min) / (max - min);
  return (
    <div className={`fader ${vertical ? 'v' : 'h'}`} style={vertical ? { height: length } : { width: length }}>
      <div ref={ref} className="fader-track" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onDoubleClick={() => center && onChange((min + max) / 2)} style={{ touchAction: 'none' }}>
        <div className="fader-line" />
        {center && <div className="fader-center" />}
        <div className="fader-cap" style={vertical ? { bottom: `calc(${norm * 100}% - 10px)`, borderColor: color } : { left: `calc(${norm * 100}% - 10px)`, borderColor: color }} />
      </div>
      {label && <span className="fader-label">{label}</span>}
    </div>
  );
}

/* ---------- LED-style buttons ---------- */
export function Btn({ on, color = '#00e5ff', children, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean; color?: string }) {
  return <button className={`btn ${on ? 'on' : ''} ${className}`} style={on ? { '--led': color } as any : undefined} {...rest}>{children}</button>;
}

/* ---------- Momentary button (press & hold) ---------- */
export function HoldBtn({ onDown, onUp, children, color, className = '', on }: { onDown: () => void; onUp: () => void; children: React.ReactNode; color?: string; className?: string; on?: boolean }) {
  const held = useRef(false);
  const down = (e: React.PointerEvent) => { e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); held.current = true; onDown(); };
  const up = () => { if (held.current) { held.current = false; onUp(); } };
  return <button className={`btn ${on ? 'on' : ''} ${className}`} style={on ? { '--led': color } as any : undefined} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} onContextMenu={e => e.preventDefault()}>{children}</button>;
}

/* ---------- VU meter ---------- */
export function Meter({ level, peak, segments = 12, vertical = true }: { level: number; peak?: number; segments?: number; vertical?: boolean }) {
  const lit = Math.round(Math.min(1, level * 1.6) * segments);
  return (
    <div className={`meter ${vertical ? 'v' : 'h'}`}>
      {Array.from({ length: segments }, (_, i) => { const idx = vertical ? segments - 1 - i : i; const on = idx < lit; const c = idx >= segments - 2 ? '#ff3d5a' : idx >= segments - 5 ? '#ffd23d' : '#7cff4a'; return <div key={i} className="seg" style={{ background: on ? c : '#1a1f2a', boxShadow: on ? `0 0 6px ${c}` : 'none' }} />; })}
    </div>
  );
}

export function useHotkey(handler: (e: KeyboardEvent) => void) {
  useEffect(() => { const h = (e: KeyboardEvent) => { if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return; handler(e); }; window.addEventListener('keydown', h); window.addEventListener('keyup', h); return () => { window.removeEventListener('keydown', h); window.removeEventListener('keyup', h); }; }, [handler]);
}

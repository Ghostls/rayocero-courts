/**
 * @file kit.tsx
 * @brief Sistema de diseño RAYOCERO: negro/blanco con acento lima, vidrio, tipografía ancha, anillos de marcador (venn).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, X, AlertTriangle, Info } from 'lucide-react';
import { cx, DomainError } from '../lib/util';

/* ───────────── Marca ───────────── */

/** Pelota de tenis estilizada (SVG, original). */
export function TennisBall({ size = 120, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" className={className} aria-hidden>
      <defs>
        <radialGradient id="tb" cx="35%" cy="30%" r="80%">
          <stop offset="0" stopColor="#E4FF7A" />
          <stop offset=".55" stopColor="#C6F135" />
          <stop offset="1" stopColor="#7FA10E" />
        </radialGradient>
      </defs>
      <circle cx="60" cy="60" r="56" fill="url(#tb)" />
      <path d="M14 38c26 10 40 34 38 70M106 82C80 72 66 48 68 12" fill="none" stroke="#F4F4F0" strokeWidth="4" strokeLinecap="round" opacity=".85" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative grid h-9 w-9 place-items-center rounded-full bg-lime text-ink shadow-[0_0_24px_-4px_rgba(198,241,53,.8)]">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" fill="currentColor" /></svg>
      </div>
      {!compact && (
        <div className="leading-none">
          <div className="font-display text-[15px] font-extrabold tracking-tight">RAYO<span className="text-lime">CERO</span></div>
          <div className="label mt-1 !text-[9px]">Courts</div>
        </div>
      )}
    </div>
  );
}

/** Fondo con manchas lima difuminadas (según referencias). */
export function GlowBg({ className }: { className?: string }) {
  return (
    <div className={cx('pointer-events-none absolute inset-0 overflow-hidden', className)} aria-hidden>
      <div className="blob -right-24 -top-24 h-72 w-72" />
      <div className="blob -left-32 bottom-0 h-64 w-64 opacity-[.12]" />
    </div>
  );
}

/** Marcador "venn": dos anillos superpuestos con los puntajes (A izquierda, B derecha). */
export function ScoreVenn({ a, b, size = 64, win }: { a: number | string; b: number | string; size?: number; win?: 'A' | 'B' | null }) {
  const r = size / 2;
  return (
    <div className="relative" style={{ width: size * 1.55, height: size }}>
      <div className={cx('absolute left-0 top-0 grid place-items-center rounded-full border-2 font-display font-extrabold', win === 'A' ? 'border-lime text-lime' : 'border-white/30 text-paper')} style={{ width: size, height: size, fontSize: r * 0.8 }}>{a}</div>
      <div className={cx('absolute right-0 top-0 grid place-items-center rounded-full border-2 font-display font-extrabold', win === 'B' ? 'border-lime text-lime' : 'border-white/30 text-paper')} style={{ width: size, height: size, fontSize: r * 0.8 }}>{b}</div>
      <div className="absolute left-1/2 top-0 -translate-x-1/2 rounded-full bg-lime/10 blur-md" style={{ width: size * 0.55, height: size }} />
    </div>
  );
}

/* ───────────── Toast ───────────── */

interface ToastItem { id: number; tone: 'ok' | 'bad' | 'warn' | 'info'; text: string }
const useToasts = create<{ items: ToastItem[]; push: (t: Omit<ToastItem, 'id'>) => void; drop: (id: number) => void }>((set) => ({
  items: [],
  push: (t) => {
    const id = Date.now() + Math.random();
    set((s) => ({ items: [...s.items, { ...t, id }].slice(-4) }));
    setTimeout(() => set((s) => ({ items: s.items.filter((x) => x.id !== id) })), 5200);
  },
  drop: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}));
export const toast = {
  ok: (text: string) => useToasts.getState().push({ tone: 'ok', text }),
  err: (text: string) => useToasts.getState().push({ tone: 'bad', text }),
  warn: (text: string) => useToasts.getState().push({ tone: 'warn', text }),
  info: (text: string) => useToasts.getState().push({ tone: 'info', text }),
};
/** Ejecuta una acción de dominio; convierte DomainError en aviso legible. Devuelve true si tuvo éxito. */
export function attempt<T>(fn: () => T, okMsg?: string): { ok: true; value: T } | { ok: false } {
  try {
    const value = fn();
    if (okMsg) toast.ok(okMsg);
    return { ok: true, value };
  } catch (e) {
    toast.err(e instanceof DomainError ? e.message : e instanceof Error ? e.message : 'Error inesperado');
    return { ok: false };
  }
}
export function Toaster() {
  const { items, drop } = useToasts();
  const Icon = { ok: Check, bad: X, warn: AlertTriangle, info: Info } as const;
  const tone = { ok: 'border-lime/40 text-lime', bad: 'border-bad/40 text-bad', warn: 'border-warn/40 text-warn', info: 'border-white/20 text-paper' } as const;
  return createPortal(
    <div className="fixed left-1/2 top-4 z-[100] flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-2 no-print" role="status" aria-live="polite">
      <AnimatePresence>
        {items.map((t) => {
          const I = Icon[t.tone];
          return (
            <motion.button key={t.id} initial={{ opacity: 0, y: -12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} onClick={() => drop(t.id)}
              className={cx('glass-strong flex items-start gap-3 px-4 py-3 text-left text-sm', tone[t.tone])}>
              <I size={16} className="mt-0.5 shrink-0" /><span className="text-paper">{t.text}</span>
            </motion.button>
          );
        })}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

/* ───────────── Primitivas ───────────── */

export function Card({ children, className, glow }: { children: ReactNode; className?: string; glow?: boolean }) {
  return <div className={cx('glass relative p-5', glow && 'glow-lime', className)}>{children}</div>;
}

type Tone = 'lime' | 'ok' | 'warn' | 'bad' | 'mute' | 'info';
const TONES: Record<Tone, string> = {
  lime: 'bg-lime/15 text-lime border-lime/30', ok: 'bg-ok/15 text-ok border-ok/30', warn: 'bg-warn/15 text-warn border-warn/30',
  bad: 'bg-bad/15 text-bad border-bad/30', mute: 'bg-white/5 text-white/60 border-white/10', info: 'bg-sky-400/15 text-sky-300 border-sky-300/30',
};
export const Chip = ({ children, tone = 'mute', className }: { children: ReactNode; tone?: Tone; className?: string }) => <span className={cx('chip', TONES[tone], className)}>{children}</span>;

/** `group`: para controles compuestos (botones/segmentados). Usa <div role="group"> para no asociar la etiqueta al primer botón. */
export function Field({ label, hint, children, className, group }: { label: string; hint?: string; children: ReactNode; className?: string; group?: boolean }) {
  const body = (
    <>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-white/40">{hint}</span>}
    </>
  );
  return group ? <div role="group" aria-label={label} className={cx('block space-y-1.5', className)}>{body}</div> : <label className={cx('block space-y-1.5', className)}>{body}</label>;
}

export function Stat({ label, value, sub, accent }: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean }) {
  return (
    <Card className="!p-4">
      <div className="label">{label}</div>
      <div className={cx('mt-2 font-display text-3xl font-extrabold leading-none', accent && 'text-lime')}>{value}</div>
      {sub && <div className="mt-2 text-xs text-white/50">{sub}</div>}
    </Card>
  );
}

export const Empty = ({ icon, title, hint }: { icon?: ReactNode; title: string; hint?: string }) => (
  <div className="grid place-items-center gap-2 rounded-3xl border border-dashed border-white/10 px-6 py-12 text-center">
    <div className="text-white/30">{icon}</div>
    <div className="font-semibold">{title}</div>
    {hint && <div className="max-w-sm text-sm text-white/50">{hint}</div>}
  </div>
);

export function Progress({ pct, className }: { pct: number; className?: string }) {
  return (
    <div className={cx('h-1.5 w-full overflow-hidden rounded-full bg-white/10', className)} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-lime transition-all" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div className={cx('inline-flex rounded-full border border-white/10 bg-white/5 p-1', className)} role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={cx('rounded-full px-4 py-1.5 text-xs font-semibold transition', value === o.value ? 'bg-lime text-ink' : 'text-white/60 hover:text-paper')}>{o.label}</button>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 grid place-items-end bg-black/70 p-0 backdrop-blur-sm sm:place-items-center sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
          <motion.div role="dialog" aria-modal aria-label={title} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
            className={cx('glass-strong max-h-[92vh] w-full overflow-y-auto rounded-b-none p-6 sm:rounded-b-3xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')} onMouseDown={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between gap-4">
              <h3 className="font-display text-lg font-extrabold uppercase">{title}</h3>
              <button onClick={onClose} className="btn-ghost btn-sm !p-2" aria-label="Cerrar"><X size={16} /></button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Confirmación para acciones destructivas/críticas. */
export function useConfirm() {
  const [state, setState] = useState<{ title: string; body: ReactNode; ok: () => void; danger?: boolean } | null>(null);
  const ask = useCallback((title: string, body: ReactNode, ok: () => void, danger = false) => setState({ title, body, ok, danger }), []);
  const node = (
    <Modal open={!!state} onClose={() => setState(null)} title={state?.title ?? ''}>
      <div className="space-y-5 text-sm text-white/80">
        <div>{state?.body}</div>
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setState(null)}>Cancelar</button>
          <button className={state?.danger ? 'btn-danger' : 'btn-lime'} onClick={() => { const f = state?.ok; setState(null); f?.(); }}>Confirmar</button>
        </div>
      </div>
    </Modal>
  );
  return { ask, node };
}

/** Reloj reactivo (cada `ms`). */
export function useTick(ms = 30_000): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(i);
  }, [ms]);
  return t;
}

/** Debounce simple para búsquedas. */
export function useDebounced<T>(v: T, ms = 200): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const i = setTimeout(() => setD(v), ms);
    return () => clearTimeout(i);
  }, [v, ms]);
  return d;
}

const Ctx = createContext<{ tournamentId: string | null; setTournamentId: (id: string) => void }>({ tournamentId: null, setTournamentId: () => undefined });
export const TournamentCtx = Ctx;
export const useTournamentId = () => useContext(Ctx);

export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cx('overflow-x-auto rounded-2xl border border-white/10', className)}>
      <table className="tbl w-full min-w-[560px]">
        <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function useMemoKey<T>(fn: () => T, deps: unknown[]): T {
  const ref = useRef(fn);
  ref.current = fn;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ref.current(), deps);
}

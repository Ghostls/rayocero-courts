/**
 * @file shared.tsx
 * @brief Componentes de dominio reutilizados por todas las interfaces (tarjeta de partido, selector de torneo, etc.).
 */
import { useEffect, type ReactNode } from 'react';
import { CalendarClock, MapPin } from 'lucide-react';
import { useApp } from '../data/store';
import { regLabel } from '../data/selectors';
import { fmtDay, fmtTime12 } from '../lib/time';
import { cx } from '../lib/util';
import { formatSets } from '../engine/scoring';
import type { MatchRecord, Tournament } from '../types';
import { SPORT_LABEL } from '../types';
import { Chip, ScoreVenn, useTournamentId } from './kit';

export const MSTATUS_TONE: Record<string, 'lime' | 'ok' | 'warn' | 'bad' | 'mute' | 'info'> = {
  PROGRAMADO: 'mute', LLAMADO: 'warn', EN_CANCHA: 'info', EN_CURSO: 'lime', FINALIZADO: 'ok', VALIDADO: 'ok', WALKOVER: 'warn', RETIRADO: 'warn', SUSPENDIDO: 'bad', CANCELADO: 'bad',
};
export const MSTATUS_LABEL: Record<string, string> = {
  PROGRAMADO: 'Programado', LLAMADO: 'Llamado', EN_CANCHA: 'En cancha', EN_CURSO: 'En juego', FINALIZADO: 'Finalizado', VALIDADO: 'Validado', WALKOVER: 'W.O.', RETIRADO: 'Retiro', SUSPENDIDO: 'Suspendido', CANCELADO: 'Cancelado',
};

/** Torneo activo: el elegido en contexto o el primero disponible. */
export function useActiveTournament(): Tournament | undefined {
  const tournaments = useApp((s) => s.tournaments);
  const { tournamentId, setTournamentId } = useTournamentId();
  const t = tournaments.find((x) => x.id === tournamentId) ?? tournaments[0];
  useEffect(() => {
    if (t && t.id !== tournamentId) setTournamentId(t.id);
  }, [t, tournamentId, setTournamentId]);
  return t;
}

export function MatchCard({ m, tz, onClick, right, dense }: { m: MatchRecord; tz: string; onClick?: () => void; right?: ReactNode; dense?: boolean }) {
  const ds = useApp.getState();
  useApp((s) => s.registrations);
  const court = useApp((s) => s.courts.find((c) => c.id === m.courtId));
  const cat = useApp((s) => s.categories.find((c) => c.id === m.categoryId));
  const done = m.status === 'DONE' && m.sets.length > 0;
  const setsA = m.sets.filter((s) => s.a > s.b).length;
  const setsB = m.sets.filter((s) => s.b > s.a).length;
  const win = m.winner ? (m.winner === m.a ? 'A' : 'B') : null;
  return (
    <div onClick={onClick} className={cx('glass flex items-center gap-4 !rounded-2xl px-4', dense ? 'py-3' : 'py-4', onClick && 'cursor-pointer transition hover:border-lime/40')}>
      <div className="w-[74px] shrink-0">
        {m.start ? (
          <>
            <div className="font-display text-sm font-extrabold leading-none">{fmtTime12(m.start, tz)}</div>
            <div className="mt-1 text-[10px] uppercase text-white/40">{fmtDay(m.start, tz)}</div>
          </>
        ) : (
          <Chip tone="warn">Sin hora</Chip>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/50">
          <span style={{ color: cat?.color }}>●</span>
          <span>{SPORT_LABEL[m.sport]} · {cat?.name} · {m.roundName}</span>
          <Chip tone={MSTATUS_TONE[m.mstatus]}>{MSTATUS_LABEL[m.mstatus]}</Chip>
        </div>
        <div className={cx('truncate text-sm font-semibold', win === 'A' && 'text-lime')}>{regLabel(ds, m.a, false) || 'Por definir'}</div>
        <div className={cx('truncate text-sm font-semibold', win === 'B' && 'text-lime')}>{regLabel(ds, m.b, false) || 'Por definir'}</div>
        {done && <div className="font-mono text-[11px] text-white/50">{formatSets(m.sets)}</div>}
      </div>
      {done ? <ScoreVenn a={setsA} b={setsB} size={42} win={win} /> : court ? <Chip tone="mute"><MapPin size={11} />{court.code}</Chip> : <CalendarClock size={16} className="text-white/30" />}
      {right}
    </div>
  );
}

export const usd = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
export const ves = (minor: number): string => `Bs. ${(minor / 100).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

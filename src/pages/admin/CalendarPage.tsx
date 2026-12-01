/**
 * @file CalendarPage.tsx
 * @brief Calendario de canchas con arrastrar-y-soltar. Toda jugada pasa por el validador exacto del dominio:
 *        si hay conflicto se muestra el motivo y sólo un rol autorizado puede aprobar una excepción justificada.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, Lock, LockOpen, Megaphone, Wand2, Wrench } from 'lucide-react';
import { useApp } from '../../data/store';
import { regLabel, scheduleConflicts, tournamentProgress, nowTs } from '../../data/selectors';
import { useSession } from '../../data/session';
import { can } from '../../lib/rbac';
import { fmtTime12, zonedToTs } from '../../lib/time';
import { cx } from '../../lib/util';
import { HARD_CONFLICTS, MIN, type Conflict, type ReschedulePlan } from '../../engine/scheduler';
import { SPORT_LABEL, type MatchRecord, type Tournament } from '../../types';
import { Card, Chip, Field, Modal, Segmented, attempt, toast, useConfirm } from '../../ui/kit';
import { MSTATUS_LABEL } from '../../ui/shared';
import { Gate, PageHead } from './common';

const PX_MIN = 1.7;
const SNAP = 5;

export default function CalendarPage() {
  return <Gate perm="schedule.manage">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const role = useSession((s) => s.role);
  const [day, setDay] = useState(t.days[0]?.date ?? '');
  const [sport, setSport] = useState<'ALL' | 'PADEL' | 'BEACH_TENNIS'>('ALL');
  const [drag, setDrag] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ m: MatchRecord; courtId: string; start: number; conflicts: Conflict[] } | null>(null);
  const [reason, setReason] = useState('');
  const [plan, setPlan] = useState<ReschedulePlan | null>(null);
  const [sel, setSel] = useState<MatchRecord | null>(null);
  const { ask, node } = useConfirm();
  const dayCfg = t.days.find((d) => d.date === day) ?? t.days[0];
  const conflicts = useMemo(() => scheduleConflicts(ds, t.id), [ds, t.id]);
  const conflictIds = useMemo(() => new Set(conflicts.flatMap((c) => c.matchIds)), [conflicts]);
  const courts = ds.courts.filter((c) => c.tournamentId === t.id && (sport === 'ALL' || c.sport === sport));
  const prog = tournamentProgress(ds, t.id);
  if (!dayCfg) return null;
  const dayStart = zonedToTs(dayCfg.date, dayCfg.open, t.tz);
  const dayEnd = zonedToTs(dayCfg.date, dayCfg.close, t.tz);
  const height = ((dayEnd - dayStart) / MIN) * PX_MIN;
  const hours: number[] = [];
  for (let ts = Math.ceil(dayStart / (60 * MIN)) * 60 * MIN; ts < dayEnd; ts += 60 * MIN) hours.push(ts);
  const dayMatches = ds.matches.filter((m) => m.tournamentId === t.id && m.start != null && m.courtId && m.start >= dayStart && m.start < dayEnd && m.status !== 'BYE');
  const unscheduled = ds.matches.filter((m) => m.tournamentId === t.id && m.start == null && m.status !== 'BYE' && m.mstatus !== 'CANCELADO' && (sport === 'ALL' || m.sport === sport));
  const canException = can(role, 'schedule.exception');

  const tryMove = (m: MatchRecord, courtId: string, start: number, exceptionReason?: string) => {
    try {
      const res = ds.moveMatch(m.id, courtId, start, exceptionReason ? { exceptionReason } : undefined);
      if (res.ok) { toast.ok(`#${m.number} → ${fmtTime12(start, t.tz)}`); setBlocked(null); setReason(''); }
      else setBlocked({ m, courtId, start, conflicts: res.conflicts });
    } catch (e) {
      attempt(() => { throw e; });
    }
  };

  const drop = (e: React.DragEvent, courtId: string) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || drag;
    const m = ds.matches.find((x) => x.id === id);
    setDrag(null);
    if (!m) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const raw = dayStart + ((e.clientY - rect.top) / PX_MIN) * MIN;
    const start = Math.round(raw / (SNAP * MIN)) * SNAP * MIN;
    tryMove(m, courtId, start);
  };

  const auto = () => ask('Programar automáticamente', 'Coloca los partidos sin horario respetando canchas, descansos, dependencias y ventanas. No mueve partidos ya colocados.', () => {
    const r = attempt(() => ds.autoSchedule(t.id));
    if (r.ok) {
      const v = r.value;
      if (v.unscheduled.length) toast.warn(`${v.placed} colocados · ${v.unscheduled.length} sin franja válida (${v.unscheduled[0]?.reason})`);
      else toast.ok(`${v.placed} partidos colocados · estado ${v.status === 'FEASIBLE' ? 'FACTIBLE' : v.status}`);
    }
  });
  const publish = () => ask(t.schedulePublished ? 'Publicar nueva versión' : 'Publicar calendario', 'Se publica a jugadores y público. Se encolan avisos de WhatsApp sólo para quienes dieron consentimiento y sólo con partidos afectados.', () => attempt(() => ds.publishSchedule(t.id), 'Calendario publicado'));
  const propose = () => { const r = attempt(() => ds.proposeDelayPlan(t.id)); if (r.ok) setPlan(r.value); };

  return (
    <div className="space-y-5">
      <PageHead title="Calendario de canchas" sub={<>{prog.total - prog.unscheduled} programados · {prog.unscheduled} sin hora · <span className={conflicts.length ? 'text-bad' : 'text-ok'}>{conflicts.length} conflictos</span></>}
        actions={<>
          <button className="btn-ghost btn-sm" onClick={propose}><Wrench size={14} />Replanificar retrasos</button>
          <button className="btn-ghost btn-sm" onClick={auto}><Wand2 size={14} />Programar</button>
          <button className="btn-lime btn-sm" onClick={publish}><Megaphone size={14} />{t.schedulePublished ? `Publicar v${t.scheduleVersion + 1}` : 'Publicar'}</button>
        </>} />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={day} onChange={setDay} options={t.days.map((d) => ({ value: d.date, label: d.date.slice(5) }))} />
        <Segmented value={sport} onChange={setSport} options={[{ value: 'ALL', label: 'Todo' }, { value: 'PADEL', label: 'Pádel' }, { value: 'BEACH_TENNIS', label: 'Beach' }]} />
        <span className="text-xs text-white/40">Arrastra un partido a otra cancha u hora. Se valida al soltar.</span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_260px]">
        <div className="glass overflow-auto !rounded-3xl p-3" style={{ maxHeight: '72vh' }}>
          <div className="flex min-w-max">
            <div className="sticky left-0 z-10 w-14 shrink-0 bg-ink-800/90 backdrop-blur" style={{ height: height + 28 }}>
              <div className="h-7" />
              <div className="relative" style={{ height }}>{hours.map((h) => <div key={h} className="absolute right-2 -translate-y-1/2 font-mono text-[10px] text-white/40" style={{ top: ((h - dayStart) / MIN) * PX_MIN }}>{fmtTime12(h, t.tz)}</div>)}</div>
            </div>
            {courts.map((c) => (
              <div key={c.id} className="w-[168px] shrink-0 border-l border-white/5">
                <div className="sticky top-0 z-10 h-7 bg-ink-800/90 px-2 text-center text-[11px] font-bold backdrop-blur">{c.code} <span className="font-normal text-white/40">{c.sport === 'PADEL' ? 'P' : 'BT'}</span></div>
                <div className="relative" style={{ height }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, c.id)}>
                  {hours.map((h) => <div key={h} className="absolute inset-x-0 border-t border-white/5" style={{ top: ((h - dayStart) / MIN) * PX_MIN }} />)}
                  {c.blocks.filter((b) => b.end > dayStart && b.start < dayEnd).map((b, i) => <div key={i} className="absolute inset-x-0 border-y border-dashed border-bad/30 bg-bad/10 text-center text-[9px] text-bad" style={{ top: ((Math.max(b.start, dayStart) - dayStart) / MIN) * PX_MIN, height: ((Math.min(b.end, dayEnd) - Math.max(b.start, dayStart)) / MIN) * PX_MIN }}>{b.reason}</div>)}
                  {dayMatches.filter((m) => m.courtId === c.id).map((m) => {
                    const cat = ds.categories.find((x) => x.id === m.categoryId);
                    const fixed = m.locked || ['EN_CANCHA', 'EN_CURSO', 'FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO'].includes(m.mstatus);
                    return (
                      <div key={m.id} draggable={!fixed} onDragStart={(e) => { e.dataTransfer.setData('text/plain', m.id); setDrag(m.id); }} onDragEnd={() => setDrag(null)} onClick={() => setSel(m)}
                        className={cx('absolute inset-x-1 cursor-grab overflow-hidden rounded-xl border p-1.5 text-[10.5px] leading-tight transition active:cursor-grabbing', conflictIds.has(m.id) ? 'border-bad bg-bad/20' : fixed ? 'border-white/10 bg-white/5 opacity-70' : 'border-white/20 bg-white/10 hover:border-lime', drag === m.id && 'opacity-30')}
                        style={{ top: (((m.start as number) - dayStart) / MIN) * PX_MIN, height: m.durationMin * PX_MIN - 2, borderLeft: `3px solid ${cat?.color}` }}>
                        <div className="flex items-center justify-between gap-1 font-mono text-[9px] text-white/50"><span>#{m.number} {fmtTime12(m.start as number, t.tz)}</span>{m.locked ? <Lock size={9} /> : <span>{MSTATUS_LABEL[m.mstatus]}</span>}</div>
                        <div className="truncate font-semibold">{regLabel(ds, m.a, true) || '—'}</div><div className="truncate font-semibold">{regLabel(ds, m.b, true) || '—'}</div>
                        <div className="truncate text-[9px] text-white/40">{cat?.name} · {m.roundName}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <Card className="max-h-[72vh] space-y-3 overflow-auto !p-4">
          <div className="label">Sin hora ({unscheduled.length})</div>
          {unscheduled.slice(0, 40).map((m) => (
            <div key={m.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', m.id); setDrag(m.id); }} onDragEnd={() => setDrag(null)} className="cursor-grab rounded-xl border border-warn/30 bg-warn/5 p-2 text-[11px]">
              <div className="font-mono text-white/40">#{m.number} · {SPORT_LABEL[m.sport]}</div><div className="truncate font-semibold">{regLabel(ds, m.a, true) || 'Por definir'}</div><div className="truncate font-semibold">{regLabel(ds, m.b, true) || 'Por definir'}</div>
            </div>
          ))}
          {!unscheduled.length && <div className="text-xs text-white/40">Todo programado.</div>}
          {conflicts.length > 0 && <><div className="label pt-2 text-bad">Conflictos ({conflicts.length})</div>{conflicts.slice(0, 8).map((c, i) => <div key={i} className="rounded-xl bg-bad/10 p-2 text-[11px] text-bad"><AlertTriangle size={11} className="mr-1 inline" />{c.message}</div>)}</>}
        </Card>
      </div>

      <Modal open={!!blocked} onClose={() => { setBlocked(null); setReason(''); }} title="Movimiento no permitido" wide>
        {blocked && (
          <div className="space-y-4">
            <p className="text-sm text-white/70">El validador detectó {blocked.conflicts.length} problema(s) al mover <strong>#{blocked.m.number}</strong>. Nada se ha modificado.</p>
            <div className="space-y-2">{blocked.conflicts.map((c, i) => <div key={i} className="rounded-xl border border-bad/30 bg-bad/10 p-3 text-sm text-bad">{c.message}</div>)}</div>
            {blocked.conflicts.some((c) => HARD_CONFLICTS.includes(c.type)) ? (
              <p className="rounded-xl bg-white/5 p-3 text-xs text-white/60">Este movimiento incluye un problema que no admite excepción (solape de cancha o de jugador, cancha no disponible, dependencia o partido bloqueado). Elige otra franja.</p>
            ) : canException ? (
              <div className="space-y-3 rounded-2xl border border-white/10 p-4">
                <div className="label">Excepción justificada (queda auditada)</div>
                <Field label="Motivo (mín. 5 caracteres)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: jugador acepta jugar consecutivo" /></Field>
                <button className="btn-danger" disabled={reason.trim().length < 5} onClick={() => tryMove(blocked.m, blocked.courtId, blocked.start, reason.trim())}>Aprobar excepción y mover</button>
                <p className="text-[11px] text-white/40">Sólo se pueden excusar descansos mínimos, árbitro y plazos.</p>
              </div>
            ) : <p className="text-xs text-white/50">Sólo el árbitro principal, director o superadmin pueden aprobar excepciones.</p>}
          </div>
        )}
      </Modal>

      <Modal open={!!plan} onClose={() => setPlan(null)} title="Propuesta de replanificación" wide>
        {plan && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2"><Chip tone={plan.status === 'FEASIBLE' ? 'ok' : 'warn'}>{plan.status === 'FEASIBLE' ? 'Factible' : plan.status}</Chip><Chip tone="mute">{plan.changes.length} cambio(s)</Chip><Chip tone={plan.conflictsAfter.length ? 'bad' : 'ok'}>{plan.conflictsAfter.length} conflictos tras aplicar</Chip></div>
            <p className="text-sm text-white/60">Sólo se mueven partidos no iniciados ni bloqueados, y siempre hacia adelante. Los jugadores afectados reciben un único aviso consolidado.</p>
            <div className="max-h-72 space-y-2 overflow-auto">{plan.changes.map((c) => { const m = ds.matches.find((x) => x.id === c.matchId); return <div key={c.matchId} className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs"><span className="truncate">#{m?.number} {regLabel(ds, m?.a ?? null, true)} vs {regLabel(ds, m?.b ?? null, true)}</span><span className="shrink-0 font-mono text-white/60">{c.from.start ? fmtTime12(c.from.start, t.tz) : '—'} → {c.to.start ? fmtTime12(c.to.start, t.tz) : 'sin hora'}</span></div>; })}
              {!plan.changes.length && <div className="text-sm text-ok">No hace falta mover nada: el calendario ya es válido al ritmo actual ({fmtTime12(nowTs(ds), t.tz)}).</div>}</div>
            {plan.unresolved.map((u) => <div key={u.matchId} className="rounded-xl bg-warn/10 p-2 text-xs text-warn">{u.reason}</div>)}
            <button className="btn-lime w-full" disabled={!plan.changes.length} onClick={() => { const r = attempt(() => ds.applyPlan(t.id, plan), 'Replanificación aplicada'); if (r.ok) setPlan(null); }}>Aplicar propuesta</button>
          </div>
        )}
      </Modal>

      <Modal open={!!sel} onClose={() => setSel(null)} title={sel ? `Partido #${sel.number}` : ''}>
        {sel && (() => {
          const m = ds.matches.find((x) => x.id === sel.id) ?? sel;
          return (
            <div className="space-y-4 text-sm">
              <div>{regLabel(ds, m.a, false) || 'Por definir'}<br />{regLabel(ds, m.b, false) || 'Por definir'}</div>
              <div className="flex gap-2"><Chip tone="mute">{m.roundName}</Chip><Chip tone="mute">{MSTATUS_LABEL[m.mstatus]}</Chip>{m.start && <Chip tone="mute">{fmtTime12(m.start, t.tz)}</Chip>}</div>
              <button className="btn-ghost" onClick={() => { attempt(() => ds.setMatchLock(m.id, !m.locked), m.locked ? 'Desbloqueado' : 'Bloqueado: la replanificación no lo moverá'); }}>{m.locked ? <LockOpen size={14} /> : <Lock size={14} />}{m.locked ? 'Desbloquear' : 'Bloquear horario'}</button>
            </div>
          );
        })()}
      </Modal>
      {node}
    </div>
  );
}

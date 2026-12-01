/**
 * @file Dashboard.tsx
 * @brief Panel de control del torneo: KPIs, alertas operativas, estado de canchas y ciclo de vida del torneo.
 */
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, FastForward, Play, Plus } from 'lucide-react';
import type { StoreApi } from 'zustand/vanilla';
import { useApp, type AppState } from '../../data/store';
import { activeRegs, isLate, kitStockState, nowTs, scheduleConflicts, tournamentProgress, uniquePlayers, regLabel } from '../../data/selectors';
import { seedDemo, playMatches, DEMO_TOURNAMENT_ID } from '../../data/demo';
import { fmtTime12 } from '../../lib/time';
import { can } from '../../lib/rbac';
import { useSession } from '../../data/session';
import { Card, Chip, Progress, Stat, attempt, toast, useConfirm } from '../../ui/kit';
import { usd, MSTATUS_LABEL } from '../../ui/shared';
import { TSTATUS_LABEL } from './labels';
import { Gate, PageHead } from './common';
import type { TStatus } from '../../types';

const NEXT: Partial<Record<TStatus, { to: TStatus; label: string }>> = {
  BORRADOR: { to: 'INSCRIPCIONES_ABIERTAS', label: 'Abrir inscripciones' },
  INSCRIPCIONES_ABIERTAS: { to: 'INSCRIPCIONES_CERRADAS', label: 'Cerrar inscripciones' },
  INSCRIPCIONES_CERRADAS: { to: 'SORTEO', label: 'Marcar sorteo realizado' },
  SORTEO: { to: 'PROGRAMADO', label: 'Confirmar programación' },
  PROGRAMADO: { to: 'EN_CURSO', label: 'Iniciar torneo' },
  EN_CURSO: { to: 'FINALIZADO', label: 'Finalizar torneo' },
  FINALIZADO: { to: 'ARCHIVADO', label: 'Archivar' },
};

export default function Dashboard() {
  return <Gate perm="report.view">{(t) => <Inner id={t.id} />}</Gate>;
}

function Inner({ id }: { id: string }) {
  const ds = useApp();
  const role = useSession((s) => s.role);
  const t = ds.tournaments.find((x) => x.id === id)!;
  const { ask, node } = useConfirm();
  const p = tournamentProgress(ds, id);
  const now = nowTs(ds);
  const conflicts = scheduleConflicts(ds, id);
  const kit = kitStockState(ds, id);
  const pendingPay = ds.payments.filter((x) => x.tournamentId === id && x.status === 'REPORTADO').length;
  const failedMsgs = ds.outbox.filter((o) => o.tournamentId === id && o.status === 'FAILED').length;
  const players = uniquePlayers(ds, id);
  const cashUsd = ds.payments.filter((x) => x.tournamentId === id && x.status === 'CONFIRMADO').reduce((s, x) => s + x.usdEquivCents - x.refundedUsdCents, 0);
  const courts = ds.courts.filter((c) => c.tournamentId === id);
  const next = NEXT[t.status];
  const late = ds.matches.filter((m) => m.tournamentId === id && isLate(m, now));

  const advance = () => {
    if (!next) return;
    ask(next.label, <>El torneo pasará a <strong>{TSTATUS_LABEL[next.to]}</strong>. Se validan los prerrequisitos (categorías, canchas, capacidad) y queda auditado.</>, () => {
      const r = attempt(() => ds.transitionTournament(id, next.to));
      if (r.ok) { toast.ok(`Torneo: ${TSTATUS_LABEL[next.to]}`); r.value.warnings.forEach((w) => toast.warn(w)); }
    });
  };

  const alerts: { tone: 'bad' | 'warn' | 'info'; text: string; to?: string }[] = [];
  if (conflicts.length) alerts.push({ tone: 'bad', text: `${conflicts.length} conflicto(s) en el calendario`, to: '/admin/calendario' });
  if (late.length) alerts.push({ tone: 'warn', text: `${late.length} partido(s) atrasados`, to: '/admin/partidos' });
  if (p.unscheduled && t.status !== 'BORRADOR' && ds.matches.some((m) => m.tournamentId === id)) alerts.push({ tone: 'warn', text: `${p.unscheduled} partido(s) sin horario`, to: '/admin/calendario' });
  if (pendingPay) alerts.push({ tone: 'info', text: `${pendingPay} pago(s) por verificar`, to: '/admin/caja' });
  if (kit.total && kit.available <= Math.max(3, Math.round(kit.total * 0.1))) alerts.push({ tone: 'warn', text: `Quedan ${kit.available} kits`, to: '/admin/kits' });
  if (failedMsgs) alerts.push({ tone: 'bad', text: `${failedMsgs} mensaje(s) de WhatsApp fallidos`, to: '/admin/avisos' });

  return (
    <div className="space-y-6">
      <PageHead title={t.name} sub={<><Chip tone="lime">{TSTATUS_LABEL[t.status]}</Chip> {t.demo && <Chip tone="warn">Simulado</Chip>}</>}
        actions={<>
          {can(role, 'tournament.manage') && <Link to="/admin/nuevo" className="btn-ghost btn-sm"><Plus size={14} />Nuevo torneo</Link>}
          {next && can(role, 'tournament.manage') && <button className="btn-lime btn-sm" onClick={advance}>{next.label}<ArrowRight size={14} /></button>}
        </>} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Parejas" value={activeRegs(ds, id).length} accent />
        <Stat label="Jugadores" value={players.length} sub="únicos" />
        <Stat label="Partidos" value={p.total} sub={`${p.done} jugados · ${p.running} en juego`} />
        <Stat label="Avance" value={`${p.pct}%`} sub={<Progress pct={p.pct} />} />
        <Stat label="Recaudado" value={usd(cashUsd)} sub="confirmado" />
        <Stat label="Kits" value={`${kit.delivered}/${kit.total}`} sub={`${kit.available} disponibles`} />
      </div>

      {alerts.length > 0 ? (
        <div className="grid gap-2 md:grid-cols-2">
          {alerts.map((a) => (
            <Link key={a.text} to={a.to ?? '#'} className="glass flex items-center gap-3 !rounded-2xl px-4 py-3 text-sm transition hover:border-white/30">
              <AlertTriangle size={16} className={a.tone === 'bad' ? 'text-bad' : a.tone === 'warn' ? 'text-warn' : 'text-sky-300'} /><span className="flex-1">{a.text}</span><ArrowRight size={14} className="text-white/30" />
            </Link>
          ))}
        </div>
      ) : <Card className="!py-3 text-sm text-ok">Sin alertas operativas.</Card>}

      <section className="space-y-3">
        <h2 className="h-display text-lg">Canchas ahora</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {courts.map((c) => {
            const m = ds.matches.find((x) => x.courtId === c.id && ['EN_CURSO', 'EN_CANCHA', 'LLAMADO'].includes(x.mstatus));
            const nxt = ds.matches.filter((x) => x.courtId === c.id && x.start != null && x.mstatus === 'PROGRAMADO' && (x.start as number) >= now - 20 * 60_000).sort((a, b) => (a.start as number) - (b.start as number))[0];
            return (
              <Card key={c.id} className="!p-4">
                <div className="flex items-center justify-between"><div className="font-display text-sm font-extrabold">{c.code}</div>{m ? <Chip tone="lime"><span className="live-dot" />{MSTATUS_LABEL[m.mstatus]}</Chip> : <Chip tone="mute">Libre</Chip>}</div>
                <div className="mt-3 min-h-[40px] text-xs text-white/70">
                  {m ? <><div className="truncate">{regLabel(ds, m.a, true)}</div><div className="truncate">{regLabel(ds, m.b, true)}</div></> : nxt ? <>Siguiente {fmtTime12(nxt.start as number, t.tz)}<div className="truncate text-white/50">{regLabel(ds, nxt.a, true)} vs {regLabel(ds, nxt.b, true)}</div></> : '—'}
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="h-display text-lg">Simulador de jornada <span className="text-xs font-normal text-white/40">(sólo datos demo)</span></h2>
        <Card className="flex flex-wrap items-center gap-3">
          {!ds.tournaments.length && <button className="btn-lime" onClick={() => attempt(() => seedDemo(useApp as unknown as StoreApi<AppState>), 'Demo cargada')}><Play size={14} />Cargar demo</button>}
          <button className="btn-ghost" disabled={!can(role, 'result.record')} onClick={() => { const n = playMatches(useApp as unknown as StoreApi<AppState>, 8); toast.ok(`${n} partidos jugados con resultados válidos`); }}><FastForward size={14} />Jugar los próximos 8 partidos</button>
          <button className="btn-ghost" onClick={() => { useApp.getState().setSimNow((ds.simNow ?? Date.now()) + 30 * 60_000); toast.info('Reloj de simulación +30 min'); }}>Reloj +30 min</button>
          <button className="btn-ghost" onClick={() => { useApp.getState().setSimNow(null); toast.info('Reloj real'); }}>Reloj real</button>
          <button className="btn-danger" onClick={() => ask('Borrar todos los datos locales', 'Se elimina el almacén local de este navegador. No afecta a Supabase.', () => { useApp.getState().replaceDataset({ ...ds, tournaments: [], categories: [], courts: [], players: [], registrations: [], matches: [], draws: [], exceptions: [], charges: [], payments: [], rates: [], checkins: [], kitStock: [], kitDeliveries: [], outbox: [], audit: [], incidents: [], cashClosures: [], simNow: null, matchCounter: 0 }); toast.warn('Datos locales borrados'); }, true)}>Reiniciar datos</button>
          {ds.tournaments.some((x) => x.id === DEMO_TOURNAMENT_ID) && <span className="text-xs text-white/40">Reloj: {ds.simNow ? fmtTime12(ds.simNow, t.tz) : 'real'}</span>}
        </Card>
      </section>
      {node}
    </div>
  );
}

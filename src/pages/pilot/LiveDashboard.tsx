import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, CircleAlert, Gift, RefreshCw, Swords, Users, Wallet } from 'lucide-react';
import { addDays, fmtDateLong, fmtTime } from '../../lib/time';
import type { Role } from '../../types';
import { ROLE_LABEL } from '../../lib/rbac';
import { Card, Chip } from '../../ui/kit';

interface EventInfo { id: string; start_date: string; end_date: string; tz: string }
interface Game {
  id: string; number: number; category: string; round: string; court_id: string | null;
  starts_at: string; mstatus: string; late: boolean; home: string | null; away: string | null;
}
interface Court {
  id: string; name: string; code: string; sport: 'PADEL' | 'BEACH_TENNIS';
  blocked: boolean; current: Game | null; next: Game | null;
}
interface Snapshot {
  day: string; today: string; as_of: string;
  schedule: { total: number; finished: number; live: number; late: number; unscheduled: number } | null;
  roster: { pairs: number; players: number; arrived: number } | null;
  cash: { confirmed: number; pending: number } | null;
  kits: { stock: number | null; delivered: number } | null;
  courts: Court[]; upcoming: Game[]; active_games: Game[]; pending_start: Game[];
}

const tasks = {
  mesa: 'Mesa técnica', kits: 'Entregar kits', caja: 'Caja', cuadros: 'Cuadros',
  partidos: 'Partidos', resultados: 'Resultados', horarios: 'Horarios',
  parejas: 'Parejas', personal: 'Personal',
};
type Destination = keyof typeof tasks;

function priorities(roles: Role[]): Destination[] {
  if (roles.includes('SUPERADMIN')) return ['personal','cuadros','horarios','caja'];
  if (roles.includes('DIRECTOR')) return ['cuadros','horarios','partidos','parejas'];
  const byRole: Partial<Record<Role, Destination>> = {
    MESA_TECNICA:'mesa', KITS:'kits', CAJERO:'caja', RESULTADOS:'resultados',
    ARBITRO_PRINCIPAL:'cuadros', ARBITRO_PADEL:'partidos', ARBITRO_BT:'partidos',
  };
  return roles.flatMap(role => byRole[role] ?? []);
}
const STATES: Record<string,string> = {
  PROGRAMADO:'Programado',LLAMADO:'Llamado',EN_CANCHA:'En cancha',EN_CURSO:'En juego',
};
const team = (label: string | null) => label ?? 'Pareja por definir';
const cashAmount = (cents: number) => (cents/100).toLocaleString('es-VE',{minimumFractionDigits:2,maximumFractionDigits:2});

export function LiveDashboard({ db, tournament, revision, roles, destinations, canRegisterPayment, open }: {
  db: SupabaseClient; tournament: EventInfo; revision: number;
  roles: Role[]; destinations: readonly Destination[]; canRegisterPayment: boolean; open: (where: Destination) => void;
}) {
  const [day,setDay] = useState('');
  const [retry,setRetry] = useState(0);
  const [snapshot,setSnapshot] = useState<{selection:string;data:Snapshot}>();
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);
  const id = tournament.id;

  useEffect(() => {
    const controller = new AbortController();
    let reading = false;
    setLoading(true);
    setError('');
    async function refresh(inForeground: boolean) {
      if (reading || controller.signal.aborted || (!inForeground && document.visibilityState==='hidden')) return;
      reading=true;
      try {
        const reply = await db.rpc('courts_live_dashboard',{p_tournament:id,p_day:day || null}).abortSignal(controller.signal);
        if (reply.error?.code === '42501' && !controller.signal.aborted) setSnapshot(undefined);
        if (reply.error) throw new Error(reply.error.code==='PGRST202' || reply.error.code==='42883'
          ? 'Aplica la migración 017 para activar el panel operativo.' : reply.error.message);
        if (!reply.data) throw new Error('No se recibió el resumen del torneo.');
        const next = reply.data as Snapshot;
        if (!Array.isArray(next.active_games) || !Array.isArray(next.pending_start)) {
          throw new Error('Aplica la migración 018 para actualizar la agenda del panel.');
        }
        if (!controller.signal.aborted) {
          setSnapshot({selection:day,data:next});
          setError('');
        }
      } catch(error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'No se pudo cargar el panel.');
      } finally {
        reading=false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void refresh(true);
    const tick=() => void refresh(false);
    const interval=window.setInterval(tick,30_000);
    document.addEventListener('visibilitychange',tick);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange',tick);
    };
  },[db,id,day,revision,retry]);

  const available = new Set(destinations);
  const preferred = new Set(priorities(roles).filter(key => available.has(key)));
  const ordered = [...new Set([...preferred, ...destinations])];
  const title = roles.includes('SUPERADMIN') ? 'Control del torneo'
    : roles.includes('DIRECTOR') ? 'Dirección del torneo'
    : roles.length===1 ? ROLE_LABEL[roles[0]] : 'Mis funciones';
  const raw = snapshot?.selection===day ? snapshot.data : undefined;
  const data = raw && {
    ...raw,
    schedule: available.has('horarios') ? raw.schedule : null,
    roster: available.has('mesa') || available.has('kits') ? raw.roster : null,
    cash: available.has('caja') ? raw.cash : null,
    kits: available.has('kits') ? raw.kits : null,
  };
  const selected = day || data?.day || '';
  const done = data?.schedule?.finished ?? 0;
  const total = data?.schedule?.total ?? 0;
  const pct = total ? Math.round(100*done/total) : 0;
  const time = (value: string) => fmtTime(Date.parse(value),tournament.tz);
  const openSchedule = available.has('horarios') ? 'horarios' : null;
  const agenda = data ? [
    { title:'En cancha y en juego', games:data.active_games, showEmpty:false },
    { title:data.day===data.today ? 'Próximos partidos' : 'Partidos programados', games:data.upcoming, showEmpty:true },
    { title:'Pendientes de iniciar', games:data.pending_start, showEmpty:false },
  ] : [];
  const actionable = [
    ...(data?.schedule?.late ? [{ label:`${data.schedule.late} con retraso de 15 min o más`, module:'partidos' as const }] : []),
    ...(data?.schedule?.unscheduled ? [{ label:`${data.schedule.unscheduled} sin cancha u horario en el torneo`, module:'horarios' as const }] : []),
    ...(data?.cash?.pending ? [{ label:`${data.cash.pending} pagos por confirmar`, module:'caja' as const }] : []),
    ...(data?.kits?.stock != null && data.kits.stock <= data.kits.delivered
      ? [{ label:'Inventario de kits agotado', module:'kits' as const }] : []),
  ];

  return <section aria-label="Panel operativo" className="min-w-0 space-y-4">
    <div className="relative overflow-hidden rounded-3xl border border-lime/25 bg-[#10140d]">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_90%_10%,rgba(198,241,53,.17),transparent_58%)]" />
      <div className="relative grid gap-5 p-5 sm:p-7 lg:grid-cols-[1fr_15rem] lg:items-center">
        <div className="min-w-0">
          <h2 className="h-display text-2xl [overflow-wrap:anywhere] sm:text-4xl">{title}</h2>
          <div aria-label="Accesos de mi equipo" className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {ordered.map(task => <button type="button" key={task} onClick={() => open(task)}
              className={`flex min-h-[52px] min-w-0 items-center justify-between gap-1 rounded-2xl border px-3 py-2 text-left text-sm font-semibold [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime ${preferred.has(task) ? 'border-lime/40 bg-lime/10 text-lime' : 'border-white/10 bg-white/5 text-white'}`}>
              {tasks[task]}<ArrowRight size={15} className="shrink-0" aria-hidden />
            </button>)}
          </div>
          {selected && <p className="mt-2 text-sm capitalize text-white/75">{fmtDateLong(selected)}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {data?.schedule?.live ? <Chip tone="lime"><span className="live-dot motion-reduce:animate-none" aria-hidden="true" />{data.schedule.live} en juego</Chip> : null}
            {data && <span className="text-xs text-white/60">{error ? 'Última lectura válida' : 'Actualizado'} · {time(data.as_of)}</span>}
            <button type="button" className="btn-ghost btn-sm" disabled={loading} onClick={() => setRetry(x=>x+1)}>
              <RefreshCw size={14} aria-hidden="true" /> Actualizar panel
            </button>
            {canRegisterPayment && available.has('caja') && <button type="button" className="btn-lime btn-sm" onClick={()=>open('caja')}>
              <Wallet size={14} aria-hidden="true" /> Registrar pago
            </button>}
          </div>
        </div>
        {data?.schedule && <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="label">Avance de la jornada</span><strong className="font-mono text-xl text-lime">{pct}%</strong>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Avance de la jornada"
            aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-lime" style={{width:`${pct}%`}} />
          </div>
          <p className="mt-2 text-xs text-white/65">{done} de {total} partidos finalizados</p>
        </div>}
      </div>
    </div>
    {loading && <p role="status" className="text-sm text-white/65">Cargando jornada…</p>}
    {error && <p role="alert" className="text-sm text-warn">{error}</p>}
    {data && <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {data.schedule && <Metric label="Partidos de la jornada" value={total} detail={`${done} finalizados`} icon={Swords} />}
        {data.roster && <Metric label="Llegadas del torneo" value={data.roster.arrived} icon={Users}
          detail={`${data.roster.players} jugadores · ${data.roster.pairs} parejas`} />}
        {data.cash && <Metric label="Pagos confirmados" value={`USD ${cashAmount(data.cash.confirmed)}`}
          detail={`${data.cash.pending} por confirmar`} icon={Wallet} />}
        {data.kits && <Metric label="Kits entregados" value={data.kits.delivered}
          detail={data.kits.stock===null ? 'Stock por configurar' : `${Math.max(0,data.kits.stock-data.kits.delivered)} disponibles`} icon={Gift} />}
      </div>
      {actionable.length>0 && <div className="flex flex-wrap gap-2" aria-label="Alertas operativas">
        {actionable.map(alert => available.has(alert.module) ? <button type="button" key={alert.module} className="btn-ghost btn-sm"
          onClick={()=>open(alert.module)}><CircleAlert size={14} className="text-warn" aria-hidden="true" />{alert.label}</button>
          : <Chip key={alert.module} tone="warn">{alert.label}</Chip>)}
      </div>}
      {data.schedule && <div className="grid items-start gap-4 xl:grid-cols-[1.35fr_1fr]">
        <Card className="min-w-0 space-y-4 !p-4 sm:!p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="h-display text-lg">Canchas</h3>
              <p className="mt-1 text-xs text-white/60">{data.courts.length} canchas visibles{data.day===data.today &&
                ` · ${data.courts.filter(court=>court.current).length} en uso`}</p>
            </div>
            {openSchedule && <button type="button" className="btn-ghost btn-sm" onClick={()=>open(openSchedule)}>
              <CalendarDays size={14} aria-hidden="true" /> Abrir horarios
            </button>}
          </div>
          {!data.courts.length && <p className="text-sm text-white/65">Aún no hay canchas configuradas para tu disciplina.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {data.courts.map(court => <article key={court.id} className="min-w-0 rounded-xl border border-white/10 bg-black/20 p-3">
              <div className="flex flex-wrap items-start justify-between gap-1">
                <h4 className="break-words font-semibold">{court.name}</h4>
                {data.day===data.today || court.blocked ? <Chip tone={court.current?'lime':court.blocked?'warn':'mute'}>
                  {court.current ? STATES[court.current.mstatus] : court.blocked ? 'Bloqueada' : 'Libre ahora'}
                </Chip> : <span className="text-xs text-white/55">{court.code}</span>}
              </div>
              {court.current ? <>
                <GameTeams game={court.current} />
                {court.next && <p className="mt-2 truncate text-xs text-white/65">Siguiente {time(court.next.starts_at)} · {court.next.category}</p>}
              </> : court.next ? <>
                <p className="mt-2 text-xs font-semibold text-lime">{time(court.next.starts_at)} · {court.next.category}</p>
                <GameTeams game={court.next} />
              </> : <p className="mt-3 text-sm text-white/65">Sin próximos cruces</p>}
            </article>)}
          </div>
        </Card>
        <Card className="min-w-0 space-y-4 !p-4 sm:!p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="h-display text-lg">Agenda de la jornada</h3>
            <div className="flex items-center gap-1">
              <button type="button" className="btn-ghost btn-sm !px-2" aria-label="Jornada anterior"
                disabled={selected<=tournament.start_date} onClick={()=>setDay(addDays(selected,-1))}><ChevronLeft size={15} aria-hidden="true" /></button>
              <input type="date" className="input !w-auto !px-2 !py-1.5 text-xs" value={selected} min={tournament.start_date} max={tournament.end_date}
                aria-label="Fecha de la jornada" onChange={e => {
                  const value=e.target.value;
                  if(value>=tournament.start_date && value<=tournament.end_date)setDay(value);
                }} />
              <button type="button" className="btn-ghost btn-sm !px-2" aria-label="Jornada siguiente"
                disabled={selected>=tournament.end_date} onClick={()=>setDay(addDays(selected,1))}><ChevronRight size={15} aria-hidden="true" /></button>
            </div>
          </div>
          {agenda.filter(group=>group.showEmpty || group.games.length>0).map(group => <section key={group.title} className="space-y-1">
            <h4 className="font-semibold">{group.title}</h4>
            {!group.games.length && <p className="text-sm text-white/65">Sin partidos programados para este tramo de la jornada.</p>}
            <ul className="max-h-80 divide-y divide-white/10 overflow-auto">
              {group.games.map(game => <li key={game.id} className="grid min-w-0 grid-cols-[3.3rem_minmax(0,1fr)] gap-2 py-3">
              <div className="font-mono text-sm font-semibold tabular-nums text-lime">
                {time(game.starts_at)}<p className="mt-0.5 text-[11px] font-normal text-white/55">#{game.number}</p>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-start justify-between gap-1">
                  <p className="text-xs text-white/70">{game.category} · {data.courts.find(court=>court.id===game.court_id)?.name ?? 'Sin cancha'}</p>
                  <Chip tone={game.late?'warn':game.mstatus==='EN_CURSO'?'lime':'mute'}>{game.late?'Atrasado':STATES[game.mstatus]}</Chip>
                </div>
                <GameTeams game={game} />
              </div>
              </li>)}
            </ul>
          </section>)}
          {available.has('partidos') && <button type="button" className="btn-ghost btn-sm" onClick={()=>open('partidos')}>
            Ir a partidos <ArrowRight size={14} aria-hidden="true" />
          </button>}
        </Card>
      </div>}
    </>}
  </section>;
}

function Metric({ label,value,detail,icon: Icon }: {
  label: string; value: number|string; detail: string; icon: typeof Swords;
}) {
  return <Card className="min-w-0 space-y-2 !p-3 sm:!p-4">
    <div className="flex items-center gap-2">
      <Icon size={15} className="shrink-0 text-lime" aria-hidden="true" /><h3 className="label">{label}</h3>
    </div>
    <p className="break-words font-display text-xl font-extrabold tabular-nums sm:text-2xl">{value}</p>
    <p className="text-xs text-white/65">{detail}</p>
  </Card>;
}

function GameTeams({ game }: { game: Game }) {
  return <div className="mt-1 space-y-0.5 break-words text-sm leading-snug">
    <p>{team(game.home)}</p><p className="text-white/75">{team(game.away)}</p>
  </div>;
}

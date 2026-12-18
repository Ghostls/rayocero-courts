import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CalendarDays, GripVertical, Lock, Megaphone, Phone, Play, RefreshCw, Swords, ArrowLeftRight, Wallet } from 'lucide-react';
import { addDays, dateKey, fmtDateLong, fmtTime, zonedToTs } from '../../lib/time';
import { can } from '../../lib/rbac';
import type { Role, Sport, TStatus } from '../../types';
import { Card, Chip, Field, Modal } from '../../ui/kit';
import { isClosedMatch, MatchCard, type Match } from './MatchDisplay';
import { CalendarScoreEditor } from './ResultsDisplay';

const MINUTE = 60_000;
const SLOT = 75 * MINUTE;
const MINUTE_HEIGHT = 1.45;
const PAGE_SIZE = 200;
const PRESENTATION_SIZE = 50;
const SCHEDULE_LIMIT = 120;
const MATCH_FIELDS = 'id,category_id,number,round_name,status,mstatus,court_id,starts_at,ends_at,sets,sport';

interface EventInfo { id: string; tz: string; status: TStatus; start_date: string; end_date: string }
interface Court { id: string; name: string; sport: Sport; closed_dates: string[] }
interface WindowRow { day: string; opens: string; closes: string }
interface CourtBlock { court_id: string; starts_at: string | null; ends_at: string | null }
interface OperationalMatch extends Match {
  orderEntry?: OrderEntry;
  finance?: Finance54;
  draw_kind?: string;
  round?: number;
  sport: Sport;
  ends_at: string | null;
  duration_min?: number;
  version?: number;
  locked?: boolean;
  actual_start?: string | null;
  actual_end?: string | null;
}
type Balance54={state:'SOLVENTE'|'PENDIENTE'|'SIN_CARGO'|'SIN_VINCULO'|'REVISAR';due:number|null};
type Finance54={id:string;a:Balance54;b:Balance54;enforced:boolean};
const badFinance=(m:OperationalMatch)=>m.finance?.enforced===true&&
  (m.finance.a.state!=='SOLVENTE'||m.finance.b.state!=='SOLVENTE');
const balanceText=(b:Balance54)=>b.state==='SOLVENTE'?'Solvente':b.state==='PENDIENTE'?
  'Debe '+(Number(b.due??0)/100).toLocaleString('es-VE',{style:'currency',currency:'USD'}):
  b.state==='SIN_CARGO'?'Cargo por revisar':b.state==='SIN_VINCULO'?'Por vincular':'Revisar inscripción';
function FinanceBadge({match,compact=false}:{match:OperationalMatch;compact?:boolean}){
 if(!match.finance)return null;
 if(compact){
   const a=match.finance.a.state,b=match.finance.b.state;
   return <span className={"block truncate text-[10px] font-semibold "+(a==='SOLVENTE'&&b==='SOLVENTE'?'text-emerald-300':'text-red-300')}>
     {a==='SOLVENTE'&&b==='SOLVENTE'?'Caja · solventes':'Caja · revisar '+[a!=='SOLVENTE'?'L':'',b!=='SOLVENTE'?'V':''].filter(Boolean).join('/')}
   </span>;
 }
 return <div className="flex flex-wrap gap-1 text-[10px] leading-tight">{(['a','b'] as const).map(side=>{
  const b=match.finance![side];
  return <span key={side} className={'rounded border px-1.5 py-1 '+(b.state==='SOLVENTE'?'border-emerald-500/30 text-emerald-300':'border-red-400/40 bg-red-500/10 text-red-300')}>
   {side==='a'?'L':'V'} · {balanceText(b)}</span>;
 })}</div>;
}
interface OrderEntry {
  source_at: string; source_court: number; move_version: number; starts_at: string; court_no: number; category_label: string; phase_label: string;
  home_label: string | null; away_label: string | null; result_label: string | null;
}
const VALENCIA_ID = '51fa8b3c-b17d-4842-ba2d-8740ebfda0ff';

interface OperationsData { order: OrderEntry[]; courts: Court[]; days: WindowRow[]; matches: OperationalMatch[]; blocks: CourtBlock[]; warning: string; canWrite: boolean }
interface OperationsProps {
  db: SupabaseClient;
  tournament: EventInfo;
  titles: ReadonlyMap<string, string>;
  roles: Role[];
  revision: number;
  mode: 'horarios' | 'partidos';
  onResults: (categoryId: string) => void;
}
interface MatchArrival { match_id: string; home_arrived: number | null; away_arrived: number | null }
interface MatchContact { side: 'a' | 'b'; player_id: string; display_name: string; phone: string | null }
const ARRIVAL_ROLES = new Set<Role>(['SUPERADMIN', 'DIRECTOR', 'ARBITRO_PRINCIPAL', 'ARBITRO_PADEL', 'ARBITRO_BT', 'MESA_TECNICA', 'RESULTADOS']);
const CONTACT_ROLES = new Set<Role>(['SUPERADMIN', 'DIRECTOR', 'ARBITRO_PRINCIPAL', 'MESA_TECNICA']);

interface MoveTarget { match: OperationalMatch; day: string; court: string; time: string }
interface Feedback { text: string; error: boolean }
type Operation = 'LLAMADO' | 'EN_CANCHA' | 'EN_CURSO' | 'VALIDADO';

const ACTION_TEXT: Record<Operation, string> = {
  LLAMADO: 'Llamar', EN_CANCHA: 'En cancha', EN_CURSO: 'Iniciar', VALIDADO: 'Validar resultado',
};
const ACTIVE_STATES = ['LLAMADO', 'EN_CANCHA', 'EN_CURSO'];

function startOf(match: OperationalMatch) {
  return match.starts_at ? Date.parse(match.starts_at) : Infinity;
}

function endOf(match: OperationalMatch) {
  return match.ends_at ? Date.parse(match.ends_at) : startOf(match) + durationOf(match) * MINUTE;
}

function durationOf(match: OperationalMatch) {
  if (match.duration_min) return match.duration_min;
  if (match.starts_at && match.ends_at) return (Date.parse(match.ends_at) - Date.parse(match.starts_at)) / MINUTE;
  return 75;
}

function closeTime(time: string) {
  return time >= '23:59:59' || time.startsWith('24:00') ? '24:00' : time.slice(0, 5);
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'No se pudo completar la operación.';
}

function schemaMissing(error: { code?: string; message: string }) {
  return error.code === 'PGRST202' || error.code === '42883';
}

async function loadOperations(db: SupabaseClient, id: string, roles: Role[], calendar: boolean, signal: AbortSignal): Promise<OperationsData> {
  const staff = roles.some(role => can(role, 'result.record'));
  const fields = staff ? `${MATCH_FIELDS},duration_min,version,locked,actual_start,actual_end,draw_kind,round` : MATCH_FIELDS;
  const query = (offset: number) => db.from('matches').select(fields).eq('tournament_id', id)
    .neq('status', 'BYE').neq('mstatus', 'CANCELADO').order('number').order('id')
    .range(offset, offset + PAGE_SIZE - 1).abortSignal(signal).returns<OperationalMatch[]>();
  const [courts, days, blocks, first] = await Promise.all([
    db.from('courts').select('id,name,sport,closed_dates').eq('tournament_id', id).order('code').abortSignal(signal).returns<Court[]>(),
    calendar ? db.from('tournament_days').select('day,opens,closes').eq('tournament_id', id).order('day').abortSignal(signal).returns<WindowRow[]>() : null,
    staff ? db.rpc('courts_schedule_blocks', { p_tournament: id }).abortSignal(signal) : null,
    query(0),
  ]);
  const loadError = courts.error ?? days?.error ?? first.error;
  if (loadError) throw new Error(loadError.message);
  const rows = [...first.data ?? []];
  let count = rows.length;
  while (!signal.aborted && count === PAGE_SIZE) {
    const response = await query(rows.length);
    if (response.error) throw new Error(response.error.message);
    count = response.data.length;
    rows.push(...response.data);
  }

  const warnings: string[] = [];
  let matches = rows;
  if (staff && rows.length && !signal.aborted) {
    const authorized = rows.filter(match => roles.some(role => can(role, 'result.record', match.sport)));
    const requests = [];
    for (let index = 0; index < authorized.length; index += PRESENTATION_SIZE) {
      requests.push(db.rpc('courts_match_display', {
        p_tournament: id, p_ids: authorized.slice(index, index + PRESENTATION_SIZE).map(match => match.id),
      }).abortSignal(signal));
    }
    const presentations = await Promise.all(requests);
    const nameError = presentations.find(result => result.error)?.error;
    if (nameError) {
      warnings.push(schemaMissing(nameError) ? 'Aplica la migración 010 para ver los nombres de las parejas.' : nameError.message);
    } else {
      const visible = new Map(presentations.flatMap(result => (result.data ?? []) as Match[]).map(match => [match.id, match]));
      const checkedIds = new Set(authorized.map(match => match.id));
      matches = rows.flatMap(match => {
        const details = visible.get(match.id);
        if (!details) return checkedIds.has(match.id) ? [] : [match];
        return [{ ...match, home_label: details.home_label, away_label: details.away_label,
          home_unlinked: details.home_unlinked, away_unlinked: details.away_unlinked, winner_side: details.winner_side }];
      });
    }
  }
  if(staff&&matches.length&&!signal.aborted){
    const jobs=[];
    for(let i=0;i<matches.length;i+=100) jobs.push(db.rpc('rc054_finance',{p_tournament:id,p_ids:matches.slice(i,i+100).map(m=>m.id)}).abortSignal(signal));
    const response=await Promise.all(jobs);
    if(response.some(r=>r.error))warnings.push('Solvencia de Caja no disponible. Actualiza para verificarla.');
    else {
      const finance=new Map(response.flatMap(r=>(r.data??[]) as Finance54[]).map(f=>[f.id,f]));
      matches=matches.map(m=>({...m,finance:finance.get(m.id)}));
    }
  }
  if (blocks?.error) {
    warnings.push(schemaMissing(blocks.error)
      ? 'Aplica la migración 012 para consultar los bloqueos y habilitar los cambios.'
      : `No se pudo consultar la disponibilidad. ${blocks.error.message}`);
  }

  let order: OrderEntry[] = [];
  const manageTournament = roles.includes('SUPERADMIN') || roles.includes('DIRECTOR');
  if ((calendar || manageTournament) && id === VALENCIA_ID) {
    const result = await db.from('courts_valencia_calendar')
      .select('source_at,source_court,move_version,starts_at,court_no,category_label,phase_label,home_label,away_label,result_label')
      .eq('tournament_id', id).order('starts_at').order('court_no').limit(1000)
      .abortSignal(signal).returns<OrderEntry[]>();
    if (result.error) warnings.push('Orden de juego oficial no disponible. ' + result.error.message);
    else order = result.data ?? [];
  }
  return {
    order, courts: courts.data ?? [], days: days?.data ?? [], matches,
    blocks: (blocks?.data ?? []) as CourtBlock[],
    warning: warnings.join(' '), canWrite: staff && !!blocks && !blocks.error,
  };
}

export function MatchOperations({ db, tournament, titles, roles, revision, mode, onResults }: OperationsProps) {
  const [data, setData] = useState<OperationsData>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<Feedback>();
  const roleKey = roles.join(',');
  const [operationalView, setOperationalView] = useState(false);
  const calendar = mode === 'horarios';
  const id = tournament.id;

  useEffect(() => {
    const request = new AbortController();
    const scopedRoles = roleKey ? roleKey.split(',') as Role[] : [];
    setLoading(true);
    setError('');
    void loadOperations(db, id, scopedRoles, calendar, request.signal)
      .then(result => { if (!request.signal.aborted) setData(result); })
      .catch(failure => { if (!request.signal.aborted) setError(errorText(failure)); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [db, id, roleKey, calendar, revision, refresh]);

  async function mutate(name: string, params: Record<string, unknown>, note: string) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await db.rpc(name, { p_tournament: id, ...params });
      if (result.error) throw new Error(schemaMissing(result.error) ? 'Aplica la migración 012 en Supabase.' : result.error.message);
      setFeedback({ error: false, text: result.data === false ? 'El partido ya estaba en ese horario.' : note });
      setLoading(true);
      setRefresh(value => value + 1);
      return true;
    } catch (failure) {
      setFeedback({ error: true, text: errorText(failure) });
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const editable = !!data?.canWrite && !error && !['FINALIZADO', 'ARCHIVADO'].includes(tournament.status);
  const officialGrid = calendar && id === VALENCIA_ID && !operationalView && !!data?.order.length;
  const gridCourts = officialGrid && data ? data.courts.filter(court => court.sport === 'PADEL') : data?.courts ?? [];
  const gridMatches: OperationalMatch[] = officialGrid && data ? data.order.map((row, index) => {
    const court = gridCourts.find(item => Number(item.name.match(/\d+$/)?.[0]) === row.court_no);
    return {
      id: row.source_at + '/' + row.source_court, orderEntry: row, category_id: row.category_label,
      number: index + 1, round_name: row.phase_label, sport: 'PADEL', starts_at: row.starts_at,
      ends_at: new Date(Date.parse(row.starts_at) + SLOT).toISOString(), duration_min: 75,
      court_id: court?.id ?? null, version: row.move_version, locked: !!row.result_label, sets: [],
      status: row.result_label ? 'DONE' : 'PENDING', mstatus: row.result_label ? 'FINALIZADO' : 'PROGRAMADO',
      home_label: row.home_label || 'Por definir', away_label: row.away_label || 'Por definir',
    };
  }) : data?.matches ?? [];
  const gridTitles = officialGrid && data ? new Map(data.order.map(row => [row.category_label, row.category_label])) : titles;
  const disabled = loading || busy;
  const feedbackView = feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-bad' : 'text-lime'}>{feedback.text}</p>;

  return <div className="min-w-0 space-y-4">
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="h-display text-xl">{calendar ? 'Horarios y canchas' : 'Operación de partidos'}</h2>
        <button type="button" className="btn-ghost btn-sm" disabled={disabled} onClick={() => {
          setFeedback(undefined);
          setRefresh(value => value + 1);
        }}><RefreshCw size={14} aria-hidden="true" /> {calendar ? 'Actualizar horarios' : 'Actualizar partidos'}</button>
      </div>
      {loading && <p role="status" className="text-sm text-white/65">Cargando partidos…</p>}
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {data?.warning && <p role="status" className="text-sm text-warn">{data.warning}</p>}
      {feedbackView}
    </Card>
    {calendar && !!data?.order.length && <div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={!operationalView} className={operationalView ? 'btn-ghost btn-sm' : 'btn-lime btn-sm'}
        onClick={() => setOperationalView(false)}>Horarios del torneo</button>
      <button type="button" aria-pressed={operationalView} className={operationalView ? 'btn-lime btn-sm' : 'btn-ghost btn-sm'}
        onClick={() => setOperationalView(true)}>Fichas operativas</button>
    </div>}
    {data && (calendar
      ? <Calendar key={officialGrid ? 'orden' : 'fichas'} db={db} arrivalRevision={revision + refresh}
          data={{ ...data, matches: gridMatches, courts: gridCourts }} tournament={tournament} titles={gridTitles} roles={roles}
          editable={editable} disabled={disabled} feedback={feedback} clearFeedback={() => setFeedback(undefined)}
          refreshResult={() => { setLoading(true); setRefresh(value => value + 1); }}
          move={(match, court, starts) => match.orderEntry
            ? mutate('courts_move_valencia_order', { p_source_at: match.orderEntry.source_at,
                p_source_court: match.orderEntry.source_court, p_version: match.version, p_court: court,
                p_starts_at: new Date(starts).toISOString() }, 'Horario oficial actualizado.')
            : mutate('courts_move_match', {
                p_match: match.id, p_expected_version: match.version, p_court: court, p_starts_at: new Date(starts).toISOString(),
              }, `Horario del partido #${match.number} actualizado.`)} />
      : <Matches data={data} tournament={tournament} titles={titles} roles={roles} editable={editable} disabled={disabled}
          onResults={onResults} transition={(match, state) => mutate('courts_match_transition', {
            p_match: match.id, p_expected_version: match.version, p_status: state,
          }, `Partido #${match.number} actualizado.`)} />)}
  </div>;
}

function dateOptions(tournament: EventInfo, days: WindowRow[], matches: OperationalMatch[]) {
  const dates = new Set(days.filter(row => row.day >= tournament.start_date && row.day <= tournament.end_date).map(row => row.day));
  if (!dates.size) {
    for (let day = tournament.start_date, index = 0; day <= tournament.end_date && index < SCHEDULE_LIMIT; day = addDays(day, 1), index++) {
      dates.add(day);
    }
  }
  for (const match of matches) if (match.starts_at) dates.add(dateKey(startOf(match), tournament.tz));
  return [...dates].sort();
}

function movable(match: OperationalMatch, roles: Role[]) {
  return match.version !== undefined && !match.locked && !match.actual_start && !match.actual_end && !match.sets.length
    && ['READY', 'PENDING'].includes(match.status) && ['PROGRAMADO', 'LLAMADO'].includes(match.mstatus)
    && roles.some(role => can(role, 'schedule.manage', match.sport));
}

function Calendar({ db, arrivalRevision, data, tournament, titles, roles, editable, disabled, feedback, clearFeedback, move, refreshResult }: {
  db: SupabaseClient; arrivalRevision: number; data: OperationsData; tournament: EventInfo; titles: ReadonlyMap<string, string>; roles: Role[];
  editable: boolean; disabled: boolean; feedback?: Feedback; clearFeedback: () => void;
  move: (match: OperationalMatch, court: string, starts: number) => Promise<boolean>;
  refreshResult: () => void;
}) {
  const [selected, setSelected] = useState('');
  const [target, setTarget] = useState<MoveTarget>();
  const [detailId, setDetailId] = useState('');
  const [savingScore, setSavingScore] = useState(false);
  const detail = data.matches.find(match => match.id === detailId);
  const [formError, setFormError] = useState('');
  const [drag, setDrag] = useState<OperationalMatch>();
  const [hover, setHover] = useState('');
  const { tz } = tournament;
  const officialGrid = !!data.matches[0]?.orderEntry;
  const dates = officialGrid ? [...new Set(data.matches.map(match => dateKey(startOf(match), tz)))].sort()
    : dateOptions(tournament, data.days, data.matches);
  const today = dateKey(Date.now(), tz);
  const day = dates.includes(selected) ? selected : dates.includes(today) ? today : dates[0];
  const openDays = dates.filter(date => date >= tournament.start_date && date <= tournament.end_date
    && (!data.days.length || data.days.some(row => row.day === date)));
  const midnight = day ? zonedToTs(day, '00:00', tz) : 0;
  const nextMidnight = day ? zonedToTs(day, '24:00', tz) : 0;
  const dayMatches = data.matches.filter(match => startOf(match) >= midnight && startOf(match) < nextMidnight);
  const unscheduled = data.matches.filter(match => !match.starts_at || !match.court_id);
  const arrivalIds = !officialGrid && roles.some(role => ARRIVAL_ROLES.has(role))
    ? [...new Set([...dayMatches, ...unscheduled].map(match => match.id))].sort().join(',')
    : '';
  const arrivals = useMatchArrivals(db, tournament.id, arrivalIds, arrivalRevision);
  if (!day) return <Card>El torneo aún no tiene fechas de juego.</Card>;
  const config = data.days.find(row => row.day === day);
  const opens = config ? zonedToTs(day, config.opens.slice(0, 5), tz) : midnight;
  const closes = config ? zonedToTs(day, closeTime(config.closes), tz) : nextMidnight;
  const anchor = config && !officialGrid ? opens : zonedToTs(day, '09:00', tz);
  const earliest = Math.min(anchor, ...dayMatches.map(startOf));
  const firstBand = anchor - Math.ceil((anchor - earliest) / SLOT) * SLOT;
  const gridStart = Math.max(midnight, firstBand);
  const gridEnd = Math.max(closes, gridStart + SLOT, ...dayMatches.map(endOf));
  const slots: number[] = [];
  for (let time = firstBand; time < gridEnd; time += SLOT) slots.push(Math.max(time, gridStart));
  const y = (time: number) => (time - gridStart) / MINUTE * MINUTE_HEIGHT;
  const canEdit = editable && roles.some(role => can(role, 'schedule.manage'));
  const openDay = openDays.includes(day);

  function available(match: OperationalMatch, court: Court, starts: number) {
    const ends = starts + durationOf(match) * MINUTE;
    return openDay && starts >= opens && ends <= closes && court.sport === match.sport
      && !court.closed_dates?.includes(day)
      && !data.blocks.some(block => block.court_id === court.id && blockOverlaps(block, starts, ends))
      && !dayMatches.some(other => other.id !== match.id && other.court_id === court.id
        && startOf(other) < ends && endOf(other) > starts);
  }

  function selectMatch(match: OperationalMatch, date = day) {
    clearFeedback();
    setFormError('');
    const suggestedDay = openDays.includes(date) ? date : openDays[0];
    if (!suggestedDay) return;
    const court = data.courts.find(item => item.id === match.court_id && item.sport === match.sport)
      ?? data.courts.find(item => item.sport === match.sport);
    const opening = data.days.find(row => row.day === suggestedDay)?.opens.slice(0, 5) ?? '09:00';
    setTarget({ match, day: suggestedDay, court: court?.id ?? '', time: match.starts_at ? fmtTime(startOf(match), tz) : opening });
  }

  async function submitMove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || disabled || !canEdit) return;
    const starts = zonedToTs(target.day, target.time, tz);
    if (!target.court || !Number.isFinite(starts) || fmtTime(starts, tz) !== target.time) {
      setFormError('Selecciona una cancha y una hora válida.');
      return;
    }
    setFormError('');
    if (await move(target.match, target.court, starts)) {
      setSelected(target.day);
      setTarget(undefined);
    }
  }

  function beginDrag(event: DragEvent<HTMLElement>, match: OperationalMatch) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', match.id);
    setDrag(match);
  }

  function endDrag() {
    setDrag(undefined);
    setHover('');
  }

  function eventSlot(event: DragEvent<HTMLDivElement>) {
    const offset = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const point = gridStart + offset / MINUTE_HEIGHT * MINUTE;
    return slots.find((time, index) => time <= point && point < (slots[index + 1] ?? gridEnd));
  }

  function drop(event: DragEvent<HTMLDivElement>, court: Court) {
    event.preventDefault();
    const starts = eventSlot(event);
    const dragged = drag;
    endDrag();
    if (!dragged || !canEdit || disabled || starts === undefined) return;
    if (available(dragged, court, starts)) void move(dragged, court.id, starts);
    else {
      selectMatch(dragged);
      setFormError('La franja elegida está ocupada, fuera de la jornada o no es compatible. Elige otro horario.');
    }
  }

  return <div className="min-w-0 space-y-4">
    <Card className="space-y-3">
      <div role="group" aria-label="Días de competición" className="flex flex-wrap gap-2">
        {dates.map(date => <button key={date} type="button" aria-label={fmtDateLong(date)} aria-pressed={date === day}
          className={`btn-sm ${date === day ? 'btn-lime' : 'btn-ghost'}`} onClick={() => setSelected(date)}
          onDragOver={event => { if (drag && openDays.includes(date) && date !== day) event.preventDefault(); }}
          onDrop={event => {
            if (!drag || !canEdit || disabled || !openDays.includes(date) || date === day) return;
            event.preventDefault();
            selectMatch(drag, date);
            endDrag();
          }}>{date.slice(8)}/{date.slice(5, 7)}</button>)}
      </div>
      {canEdit && <p className="text-sm text-white/65">Abre la ficha para editar el enfrentamiento o mover el partido. También puedes arrastrarlo a otra franja.</p>}
      {!!arrivals?.byMatch.size && <p className="text-sm text-white/65">L = local · V = visitante · 2/2 = pareja completa</p>}
      {arrivals?.error && <p role="status" className="text-sm text-warn">{arrivals.error}</p>}
      {!openDay && <p className="text-sm text-warn">Esta fecha queda fuera de las jornadas habilitadas para cambios.</p>}
    </Card>
    {!data.courts.length ? <Card>No hay canchas configuradas.</Card> : <div className="glass min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-lime/20 bg-lime/10 px-4 py-3">
        <h3 className="font-display font-bold capitalize text-paper">{fmtDateLong(day)}</h3>
        <Chip tone="lime">{dayMatches.length} partidos · franjas de 75 min</Chip>
      </div>
      <div role="region" tabIndex={0} aria-label="Cuadrícula de canchas" className="max-h-[64vh] overflow-auto focus-visible:outline focus-visible:outline-lime">
        <div className="grid" style={{ gridTemplateColumns: `4.5rem repeat(${data.courts.length}, minmax(11rem, 1fr))`, minWidth: `${4.5 + 11 * data.courts.length}rem` }}>
          <div className="sticky left-0 top-0 z-20 border-b border-white/10 bg-ink px-2 py-2 text-xs text-white/70">Hora</div>
          {data.courts.map(court => <div key={court.id} className="sticky top-0 z-10 border-b border-l border-white/10 bg-ink px-3 py-2 text-center text-sm font-semibold">{court.name}</div>)}
          <div className="sticky left-0 z-[5] bg-ink" style={{ height: y(gridEnd) }}>
            {slots.map(time => <time key={time} dateTime={new Date(time).toISOString()}
              className="absolute inset-x-0 border-t border-white/10 px-2 pt-1 text-right font-mono text-xs tabular-nums text-white/75"
              style={{ top: y(time) }}>{fmtTime(time, tz)}</time>)}
          </div>
          {data.courts.map(court => {
            const games = dayMatches.filter(match => match.court_id === court.id);
            const unavailable = data.blocks.filter(block => block.court_id === court.id && blockOverlaps(block, gridStart, gridEnd));
            const closed = court.closed_dates?.includes(day);
            return <div key={court.id} role="group" aria-label={`Agenda de ${court.name}`} className="relative border-l border-white/10"
              style={{ height: y(gridEnd) }}
              onDragOver={event => {
                if (!drag || disabled || !canEdit) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setHover(`${court.id}:${eventSlot(event)}`);
              }}
              onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setHover('');
              }}
              onDrop={event => drop(event, court)}>
              {slots.map((time, index) => {
                const to = slots[index + 1] ?? gridEnd;
                const booked = games.some(match => startOf(match) < to && endOf(match) > time);
                const blocked = closed || unavailable.some(block => blockOverlaps(block, time, to));
                const outside = !openDay || time < opens || to > closes;
                const highlighted = hover === `${court.id}:${time}` && drag;
                return <div key={time} data-slot={fmtTime(time, tz)}
                  className={`absolute inset-x-0 grid place-content-center border-t border-white/10 text-center text-xs ${highlighted
                    ? available(drag, court, time) ? 'z-[4] border-2 border-lime bg-lime/15 text-lime' : 'z-[4] border-2 border-bad bg-bad/15 text-bad'
                    : 'text-white/55'}`}
                  style={{ top: y(time), height: y(to) - y(time) }}>
                  {!booked && <span>{blocked ? 'Bloqueada' : outside ? 'Fuera de horario' : data.warning && !data.canWrite && !data.blocks.length ? 'Sin partido' : 'Libre'}</span>}
                </div>;
              })}
              {games.map(match => {
                const allowed = canEdit && movable(match, roles);
                const time = fmtTime(startOf(match), tz);
                return <div key={match.id} className="absolute inset-x-1 z-[2] py-0.5" style={{
                  top: y(startOf(match)), height: y(endOf(match)) - y(startOf(match)),
                }}>
                  <ScheduleMatch match={match} arrival={arrivals?.byMatch.get(match.id)} title={titles.get(match.category_id)} time={time} editable={allowed} disabled={disabled}
                    select={() => setDetailId(match.id)} beginDrag={event => beginDrag(event, match)} endDrag={endDrag} />
                </div>;
              })}
            </div>;
          })}
        </div>
      </div>
    </div>}
    {unscheduled.length > 0 && <Card className="space-y-3">
      <h3 className="h-display text-base">Pendientes de cancha u horario ({unscheduled.length})</h3>
      <div className="grid max-h-72 gap-2 overflow-auto sm:grid-cols-2 xl:grid-cols-4">
        {unscheduled.map(match => <ScheduleMatch key={match.id} match={match} arrival={arrivals?.byMatch.get(match.id)} title={titles.get(match.category_id)}
          editable={canEdit && movable(match, roles)} disabled={disabled} select={() => setDetailId(match.id)}
          beginDrag={event => beginDrag(event, match)} endDrag={endDrag} />)}
      </div>
    </Card>}
    <Modal open={!!detail} onClose={() => { if (!savingScore) setDetailId(''); }} title={detail?.orderEntry ? 'Partido del orden oficial' : `Ficha del partido #${detail?.number ?? ''}`} wide>
      {detail?.orderEntry && <div className="space-y-3"><p>{detail.category_id} · {detail.round_name}</p>
        <p>{detail.home_label} vs. {detail.away_label}</p><p>{detail.orderEntry.result_label || 'Programado'}</p>
        {tournament.id === VALENCIA_ID && dateKey(Date.parse(detail.orderEntry.source_at), 'America/Caracas') === '2026-12-13'
          && !['FINALIZADO', 'ARCHIVADO'].includes(tournament.status)
          && roles.some(role => can(role, 'result.record', 'PADEL')) &&
          <OfficialScoreEditor key={detail.id + '/' + detail.orderEntry.move_version} db={db} entry={detail.orderEntry}
            disabled={disabled || savingScore} onSaving={setSavingScore} onSaved={refreshResult} />}
        {canEdit && movable(detail, roles) && <button className="btn-lime" disabled={disabled || savingScore}
          onClick={() => { setDetailId(''); selectMatch(detail); }}>Mover horario</button>}</div>}
      {detail && !detail.orderEntry && <MatchDetails key={detail.id+'/'+detail.version} db={db} match={detail} tournament={tournament} arrival={arrivals?.byMatch.get(detail.id)}
        category={titles.get(detail.category_id)} court={data.courts.find(court => court.id === detail.court_id)?.name}
        canSeeContacts={roles.some(role => CONTACT_ROLES.has(role))}
        scoreRoles={roles} canScore={roles.some(role => can(role, 'result.record', detail.sport))}
        onSavingScore={setSavingScore} onScoreSaved={refreshResult}
        canExchange={editable && movable(detail,roles) && detail.finance?.enforced===true
          && (detail.draw_kind==='RR'||(detail.draw_kind==='MAIN'&&detail.round===1))}
        onMove={!savingScore && canEdit && movable(detail, roles) && openDays.length > 0 ? () => {
          setDetailId('');
          selectMatch(detail);
        } : undefined} disabled={disabled} />}
    </Modal>
    <Modal open={!!target} onClose={() => { if (!disabled) setTarget(undefined); }} title={target?.match.orderEntry ? 'Mover horario oficial' : `Mover partido #${target?.match.number ?? ''}`}>
      {target && <form className="space-y-4" onSubmit={submitMove}>
        <p className="font-semibold">{titles.get(target.match.category_id)} · {target.match.round_name}</p>
        {target.match.mstatus === 'LLAMADO' && <p className="text-sm text-warn">Al cambiar el horario, el partido vuelve a Programado.</p>}
        <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
          <Field label="Fecha"><select className="input" value={target.day} onChange={event => setTarget({ ...target, day: event.target.value })}>
            {openDays.map(date => <option key={date} value={date}>{fmtDateLong(date)}</option>)}
          </select></Field>
          <Field label="Hora de inicio"><input className="input" type="time" required value={target.time}
            onChange={event => setTarget({ ...target, time: event.target.value })} /></Field>
          <Field label="Cancha" className="sm:col-span-2"><select className="input" required value={target.court}
            onChange={event => setTarget({ ...target, court: event.target.value })}>
            <option value="">Seleccionar cancha</option>
            {data.courts.filter(court => court.sport === target.match.sport).map(court => <option key={court.id} value={court.id}>{court.name}</option>)}
          </select></Field>
        </fieldset>
        {(formError || feedback?.error) && <p role="alert" className="text-sm text-bad">{formError || feedback?.text}</p>}
        <button className="btn-lime" type="submit" disabled={disabled || !canEdit}>{disabled ? 'Guardando…' : 'Guardar horario'}</button>
      </form>}
    </Modal>
  </div>;
}

function blockOverlaps(block: CourtBlock, from: number, to: number) {
  return (block.starts_at === null || Date.parse(block.starts_at) < to)
    && (block.ends_at === null || Date.parse(block.ends_at) > from);
}

function ScheduleMatch({ match, arrival, title, time, editable, disabled, select, beginDrag, endDrag }: {
  match: OperationalMatch; arrival?: MatchArrival; title?: string; time?: string; editable: boolean; disabled: boolean;
  select: () => void; beginDrag: (event: DragEvent<HTMLElement>) => void; endDrag: () => void;
}) {
  const label = match.orderEntry ? match.category_id : `#${match.number} · ${title ?? 'Partido'}`;
  const content = <>
    <span className="flex items-center justify-between gap-1 text-[11px] font-semibold text-lime">
      <span className="truncate">{label}</span>
      {editable ? <GripVertical size={14} className="shrink-0" aria-hidden="true" /> : match.locked && <Lock size={12} aria-hidden="true" />}
    </span>
    <span className="block truncate text-[11px] text-white/65">{match.round_name} {match.orderEntry?.result_label}</span>
    {arrival && <span className="flex gap-1 pt-0.5 text-[10px]">
      <ArrivalMarker side="Local" count={arrival.home_arrived} compact />
      <ArrivalMarker side="Visitante" count={arrival.away_arrived} compact />
    </span>}
    {match.home_label && <span className="block truncate text-xs font-medium text-paper">{match.home_label}</span>}
    {match.away_label && <span className="block truncate text-xs font-medium text-paper">{match.away_label}</span>}
    <FinanceBadge match={match} compact/>
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-white/65">
      {time ? `${time} · ${durationOf(match)} min` : 'Sin horario completo'}
      {(match.home_unlinked || match.away_unlinked) && <span className="text-warn">Parejas por vincular</span>}
    </span>

  </>;
  const className = `block size-full min-w-0 overflow-hidden rounded-lg border border-white/15 border-l-2 bg-ink p-1.5 text-left leading-tight ${isClosedMatch(match)
    ? 'border-l-emerald-400' : badFinance(match) ? 'border-red-400/65 border-l-red-400 bg-red-950/30' : ACTIVE_STATES.includes(match.mstatus) ? 'border-l-sky-400' : 'border-lime/30 border-l-lime'}`;
  return <button type="button" aria-label={`Ver ficha del partido #${match.number}`}
    draggable={editable && !disabled} onDragStart={editable ? beginDrag : undefined} onDragEnd={endDrag} onClick={select}
    className={`${className} hover:border-lime ${editable && !disabled ? 'cursor-grab active:cursor-grabbing' : ''}`}>{content}</button>;
}

function OfficialScoreEditor({ db, entry, disabled, onSaving, onSaved }: {
  db: SupabaseClient; entry: OrderEntry; disabled: boolean;
  onSaving: (saving: boolean) => void; onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [score, setScore] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    onSaving(true);
    setError('');
    try {
      const result = await db.rpc('courts_save_valencia_order_score', {
        p_tournament: VALENCIA_ID, p_source_at: entry.source_at, p_source_court: entry.source_court,
        p_version: entry.move_version, p_score: score,
      });
      if (result.error) throw new Error(result.error.message);
      setEditing(false);
      setSaved(true);
      onSaved();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      inFlight.current = false;
      onSaving(false);
    }
  }

  if (!editing) return <div className="space-y-2">
    {saved && <p role="status" className="text-lime">Marcador guardado en Resultados.</p>}
    <button className="btn-lime btn-sm" type="button" disabled={disabled} onClick={() => {
      setScore(entry.result_label ?? ''); setEditing(true); setSaved(false); setError('');
    }}>{entry.result_label ? 'Editar marcador' : 'Cargar marcador'}</button>
  </div>;

  return <form onSubmit={submit} className="space-y-2">
    <fieldset disabled={disabled} className="space-y-2">
      <Field label="Marcador por sets (local - visitante)">
        <input className="input" required maxLength={64} value={score} placeholder="6-4 | 3-6 | 10-8"
          onChange={event => setScore(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={() => setScore('^ : WO')}>Gana local por WO</button>
        <button type="button" className="btn-ghost btn-sm" onClick={() => setScore('WO : ^')}>Gana visitante por WO</button>
      </div>
      {error && <p role="alert" className="text-bad">{error}</p>}
      <button type="submit" className="btn-lime btn-sm">Guardar marcador</button>
      <button type="button" className="btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancelar</button>
    </fieldset>
  </form>;
}

function MatchDetails({ db, match, tournament, arrival, category, court, canSeeContacts, scoreRoles, canScore, onSavingScore, onScoreSaved, onMove, disabled, canExchange }: {
  db: SupabaseClient; match: OperationalMatch; tournament: EventInfo; arrival?: MatchArrival; category?: string; court?: string;
  canSeeContacts: boolean; scoreRoles: readonly Role[]; canScore: boolean;
  onSavingScore: (saving:boolean) => void; onScoreSaved: () => void; onMove?: () => void; disabled: boolean; canExchange?:boolean;
}) {
  const [showScore, setShowScore] = useState(false);
  const [exchange,setExchange]=useState(false);
  const debt=badFinance(match)&&!isClosedMatch(match)&&!['EN_CURSO','EN_CANCHA'].includes(match.mstatus);
  const [scoreSaved, setScoreSaved] = useState(false);
  const [contactData, setContactData] = useState<MatchContact[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!canSeeContacts) return;
    const request = new AbortController();
    void (async () => {
      try {
        const result = await db.rpc('courts_match_contacts', { p_tournament: tournament.id, p_match: match.id })
          .abortSignal(request.signal);
        if (result.error) throw new Error(schemaMissing(result.error)
          ? 'Aplica la migración 014 para consultar los teléfonos.' : result.error.message);
        if (!request.signal.aborted) setContactData((result.data ?? []) as MatchContact[]);
      } catch (failure) {
        if (!request.signal.aborted) setError(errorText(failure));
      }
    })();
    return () => request.abort();
  }, [db, tournament.id, match.id, canSeeContacts, retry]);

  const when = match.starts_at ? new Intl.DateTimeFormat('es-VE', {
    timeZone: tournament.tz, dateStyle: 'full', timeStyle: 'short',
  }).format(new Date(match.starts_at)) : 'Por programar';
  const teams = [
    { side: 'a', label: 'Pareja local', fallback: match.home_label, unlinked: match.home_unlinked },
    { side: 'b', label: 'Pareja visitante', fallback: match.away_label, unlinked: match.away_unlinked },
  ];
  return <div className="space-y-4">
    <div className="rounded-xl border border-lime/20 bg-lime/5 p-4">
      <h4 className="h-display text-lg">{category ?? 'Categoría por definir'}</h4>
      <p className="text-sm text-white/65">{match.round_name}</p>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="label">Cancha</dt><dd>{court ?? 'Por asignar'}</dd></div>
        <div><dt className="label">Fecha y hora</dt><dd className="capitalize">{when}</dd></div>
      </dl>
    </div>
    {canSeeContacts && !contactData && !error && <p role="status" className="text-sm text-white/65">Cargando teléfonos…</p>}
    {canSeeContacts && error && <div className="space-y-1">
      <p role="alert" className="text-sm text-warn">{error}</p>
      <button type="button" className="btn-ghost btn-sm" onClick={() => { setError(''); setRetry(value => value+1); }}>
        Reintentar
      </button>
    </div>}
    <div className="grid gap-3 sm:grid-cols-2">
      {teams.map(team => {
        const contacts = canSeeContacts ? contactData?.filter(item => item.side === team.side) : undefined;
        return <section key={team.side} className="min-w-0 space-y-3 rounded-xl border border-white/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="label">{team.label}</h4>
            {arrival && <ArrivalMarker side={team.side === 'a' ? 'Local' : 'Visitante'}
              count={team.side === 'a' ? arrival.home_arrived : arrival.away_arrived} />}
          </div>
          {contacts?.length ? <ul className="space-y-3">{contacts.map(person => {
            const dial = person.phone?.replace(/[^+0-9]/g,'');
            return <li key={person.player_id} className="min-w-0">
              <p className="break-words font-semibold">{person.display_name}</p>
              {person.phone ? (/^\+?\d{6,15}$/.test(dial ?? '') ? <a href={`tel:${dial}`} className="inline-flex items-center gap-1.5 break-all text-sm text-lime">
                <Phone size={14} aria-hidden="true" />{person.phone}
              </a> : <p className="break-all text-sm text-white/65">{person.phone}</p>)
                : <p className="text-sm text-white/65">Teléfono sin registrar</p>}
            </li>;
          })}</ul> : <p className="break-words text-sm text-white/75">{team.fallback ?? 'Por definir'}</p>}
          {team.unlinked && <p className="text-xs text-warn">Pareja pendiente de vincular</p>}
        </section>;
      })}
    </div>
    {match.finance&&<section className="space-y-2 rounded-xl border border-white/15 p-3">
      <h4 className="flex items-center gap-2 font-semibold"><Wallet size={17}/>Solvencia en Caja</h4>
      {(['a','b'] as const).map(s=><p key={s} className={match.finance![s].state==='SOLVENTE'?'text-emerald-300':'text-red-300'}>{s==='a'?'Local':'Visitante'} · {balanceText(match.finance![s])}</p>)}
      <p className="text-xs text-white/65">Llegada, carnet federativo y pago son verificaciones independientes.</p>
      {debt&&<p role="status" className="text-warn">El servidor exige solventar la inscripción antes de jugar o cargar el primer resultado.</p>}
    </section>}
    {exchange&&<Exchange54 db={db} tournament={tournament.id} match={match} onBusy={onSavingScore}
      disabled={disabled} onCancel={()=>setExchange(false)} onSaved={()=>{setExchange(false);onScoreSaved();}}/>}
    {match.sets.length > 0 && <p className="rounded-xl border border-white/10 px-3 py-2 text-sm">
      <span className="text-white/65">Resultado · </span>
      <strong className="font-mono text-lime">{match.sets.map(set => `${set.a}–${set.b}`).join(' / ')}</strong>
    </p>}
    {scoreSaved && <p role="status" className="text-sm text-lime">Resultado guardado.</p>}
    {showScore && canScore && !exchange && <CalendarScoreEditor db={db} tournamentId={tournament.id} matchId={match.id}
      categoryId={match.category_id} roles={scoreRoles} disabled={disabled} onSaving={onSavingScore}
      onSaved={() => { setShowScore(false); setScoreSaved(true); onScoreSaved(); }} />}
    <div className="flex flex-wrap gap-2">
      {canScore && !showScore && !exchange && <button type="button" className="btn-lime btn-sm" disabled={disabled||debt}
        onClick={() => { setScoreSaved(false); setShowScore(true); }}>
        <Swords size={15} aria-hidden="true" /> {match.status === 'DONE' ? 'Revisar marcador' : 'Cargar marcador'}
      </button>}
      {canExchange&&!exchange&&!showScore&&<button type="button" className="btn-ghost btn-sm" disabled={disabled}
        onClick={()=>setExchange(true)}><ArrowLeftRight size={15}/>Editar enfrentamiento</button>}
      {onMove && !exchange && <button type="button" className="btn-ghost btn-sm" onClick={onMove} disabled={disabled}>
        <CalendarDays size={15} aria-hidden="true" /> Mover partido
      </button>}
    </div>
  </div>;
}

type Options54={stamp:string;mode:'MAIN'|'RR';home:string;away:string;pairs:{id:string;name:string;points:number|null;group:string|null}[]};
function Exchange54({db,tournament,match,disabled,onBusy,onCancel,onSaved}:{
 db:SupabaseClient;tournament:string;match:OperationalMatch;disabled:boolean;onBusy:(b:boolean)=>void;onCancel:()=>void;onSaved:()=>void;
}){
 const [options,setOptions]=useState<Options54>();
 const [from,setFrom]=useState(''),[to,setTo]=useState(''),[reason,setReason]=useState('');
 const [error,setError]=useState(''),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [confirmed,setConfirmed]=useState(false);
 const inFlight=useRef(false);
 useEffect(()=>{
   const ctrl=new AbortController();
   void (async()=>{try{
     const {data,error}=await db.rpc('rc054_encounters',{p_tournament:tournament,p_match:match.id}).abortSignal(ctrl.signal);
     if(error)throw new Error(error.message);
     if(!data?.stamp||!Array.isArray(data.pairs))throw new Error('No se pudo leer el cuadro.');
     if(!ctrl.signal.aborted){setOptions(data);setFrom(data.home);}
   }catch(e){if(!ctrl.signal.aborted)setError(errorText(e));}
   finally{if(!ctrl.signal.aborted)setLoading(false);}})();
   return ()=>ctrl.abort();
 },[db,tournament,match.id]);
 const source=options?.pairs.find(p=>p.id===from),target=options?.pairs.find(p=>p.id===to);
 const valid=!!options&&!!target&&from!==to&&reason.trim().length>=8&&confirmed&&
   (source?.points==null||source.points===target.points);
 async function save(e:FormEvent){
   e.preventDefault();
   if(inFlight.current||!valid||disabled)return;
   inFlight.current=true;setSaving(true);onBusy(true);setError('');
   try{
     const {data,error}=await db.rpc('rc054_encounters',{p_tournament:tournament,p_match:match.id,
       p_swap:{stamp:options!.stamp,from,to,reason:reason.trim()}});
     if(error)throw new Error(error.message);
     if(!data?.saved)throw new Error('No se confirmó el cambio. Actualiza y revisa.');
     onSaved();
   }catch(e){setError(errorText(e));}
   finally{onBusy(false);setSaving(false);inFlight.current=false;}
 }
 return <form onSubmit={save} className="space-y-4 rounded-2xl border border-lime/30 bg-lime/5 p-3 sm:p-4">
  <h3 className="font-bold">Intercambiar posiciones del cuadro</h3>
  <p className="text-sm text-white/75">Las parejas conservan sus integrantes, pagos e inscripción. Se actualizan todos los cruces y posibles clasificados afectados. Los horarios se mantienen y se comprueba su compatibilidad.</p>
  {loading&&<p role="status">Comprobando cuadro…</p>}
  {options&&<fieldset disabled={saving||disabled} className="space-y-3">
   <Field label="Pareja de este partido"><select value={from} className="input" onChange={e=>{setFrom(e.target.value);setTo('');setConfirmed(false);}}>
     {[options.home,options.away].map(id=><option key={id} value={id}>{options.pairs.find(p=>p.id===id)?.name}</option>)}</select></Field>
   <Field label="Intercambiar con"><select className="input" required value={to} onChange={e=>{setTo(e.target.value);setConfirmed(false);}}>
    <option value="">Elegir otra pareja del cuadro</option>
    {options.pairs.filter(p=>p.id!==from).map(p=><option key={p.id} value={p.id} disabled={source?.points!=null&&source.points!==p.points}>{p.name}{p.group?' · Grupo '+p.group:''}{p.points!=null?' · '+p.points+' pts':''}</option>)}</select></Field>
   {target&&<p className="text-sm break-words"><strong>{source?.name}</strong> ↔ <strong>{target.name}</strong></p>}
   <Field label="Motivo arbitral"><textarea className="input" rows={3} required minLength={8} maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></Field>
   <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} className="mt-1 accent-lime"/>Confirmo el cambio en todo el cuadro y revisaré la agenda publicada con los afectados.</label>
  </fieldset>}
  {error&&<p role="alert" className="text-sm text-warn">{error}</p>}
  <div className="flex flex-wrap gap-2"><button type="button" className="btn-ghost" disabled={saving} onClick={onCancel}>Cancelar</button>
  <button type="submit" className="btn-lime" disabled={!valid||saving||disabled}>{saving?'Guardando…':'Guardar intercambio'}</button></div>
 </form>;
}

function ArrivalMarker({ side, count, compact = false }: { side: string; count: number | null; compact?: boolean }) {
  const text = count === null ? 'Pareja por vincular' : count === 2 ? 'Llegó la pareja'
    : count === 1 ? 'Llegó 1 de 2' : 'Por llegar';
  const tone = count === 2 ? 'ok' : count === 1 ? 'warn' : 'mute';
  return <Chip tone={tone} className={compact ? '!px-1.5 !py-0' : undefined}>
    {compact ? <><span className="sr-only">{side}: {text}</span>
      <span aria-hidden="true">{side === 'Local' ? 'L' : 'V'} {count === null ? '—' : `${count}/2`}</span></> : text}
  </Chip>;
}

function useMatchArrivals(db: SupabaseClient, tournament: string, ids: string, revision: number) {
  const [snapshot, setSnapshot] = useState<{ tournament: string; ids: string; byMatch: Map<string, MatchArrival>; error: string }>();
  useEffect(() => {
    if (!ids) return;
    const request = new AbortController();
    const matches = ids.split(',');
    let reading = false;
    async function refresh() {
      if (reading || request.signal.aborted || document.visibilityState === 'hidden') return;
      reading = true;
      try {
        const batches = [];
        for (let i = 0; i < matches.length; i += 100) batches.push(db.rpc('courts_match_arrivals',{
          p_tournament: tournament, p_ids: matches.slice(i, i + 100),
        }).abortSignal(request.signal));
        const replies = await Promise.all(batches);
        const error = replies.find(reply => reply.error)?.error;
        if (error) throw new Error(schemaMissing(error) ? 'Aplica la migración 015 para ver las llegadas.' : error.message);
        const byMatch = new Map(replies.flatMap(reply => (reply.data ?? []) as MatchArrival[])
          .map(item => [item.match_id, item]));
        if (!request.signal.aborted) setSnapshot({ tournament, ids, byMatch, error: '' });
      } catch (error) {
        if (!request.signal.aborted) setSnapshot({ tournament, ids, byMatch: new Map(), error: errorText(error) });
      } finally {
        reading = false;
      }
    }
    void refresh();
    const interval = window.setInterval(() => void refresh(), 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      request.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [db, tournament, ids, revision]);
  return snapshot?.tournament === tournament && snapshot.ids === ids ? snapshot : undefined;
}

function searchOrder(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

function TournamentOrder({ entries, tz }: { entries: OrderEntry[]; tz: string }) {
  const [day, setDay] = useState('');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const dates = [...new Set(entries.map(row => dateKey(Date.parse(row.starts_at), tz)))].sort();
  const categories = [...new Set(entries.map(row => row.category_label))].sort();
  const terms = searchOrder(search).split(/\s+/).filter(Boolean);
  const filtered = entries.filter(row => {
    if (day && dateKey(Date.parse(row.starts_at), tz) !== day) return false;
    if (category && row.category_label !== category) return false;
    const labels = searchOrder([row.home_label, row.away_label, row.phase_label, row.category_label,
      'Cancha ' + row.court_no, fmtTime(Date.parse(row.starts_at), tz)].join(' '));
    return terms.every(term => labels.includes(term));
  });
  return <Card className="min-w-0 space-y-3">
    <details open>
      <summary className="cursor-pointer font-bold">Orden de juego oficial · {entries.length} partidos</summary>
      <div className="my-3 grid gap-3 sm:grid-cols-3">
        <Field label="Jornada"><select className="input" value={day} onChange={e => setDay(e.target.value)}>
          <option value="">Todas las jornadas</option>
          {dates.map(date => <option key={date} value={date}>{fmtDateLong(date)}</option>)}
        </select></Field>
        <Field label="Categoría oficial"><select className="input" value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">Todas las categorías</option>
          {categories.map(label => <option key={label}>{label}</option>)}
        </select></Field>
        <Field label="Buscar en el orden de juego"><input className="input" type="search" value={search}
          placeholder="Jugador, fase o cancha" onChange={e => setSearch(e.target.value)} /></Field>
      </div>
      <p className="mb-2 text-sm text-white/70" role="status">{filtered.length} partidos en la selección</p>
      <div className="max-h-[55vh] overflow-auto" role="region" tabIndex={0} aria-label="Orden de juego por jornada">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead className="sticky top-0 bg-ink"><tr>{['Fecha y hora','Cancha','Categoría y fase','Local','Visitante','Resultado'].map(label =>
            <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
          <tbody>{filtered.map(row => {
            const instant = Date.parse(row.starts_at);
            const date = dateKey(instant, tz);
            return <tr key={row.starts_at + '/' + row.court_no} className="border-t border-white/10">
              <td className="p-2 whitespace-nowrap">{date.slice(8)}/{date.slice(5,7)} · {fmtTime(instant, tz)}</td>
              <td className="p-2">{row.court_no}</td>
              <td className="p-2">{row.category_label}<div className="text-xs text-white/65">{row.phase_label}</div></td>
              <td className="p-2">{row.home_label || 'Por definir'}</td>
              <td className="p-2">{row.away_label || 'Por definir'}</td>
              <td className="p-2">{row.result_label || 'Pendiente'}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </details>
  </Card>;
}

function Matches({ data, tournament, titles, roles, editable, disabled, transition, onResults }: {
  data: OperationsData; tournament: EventInfo; titles: ReadonlyMap<string, string>; roles: Role[];
  editable: boolean; disabled: boolean;
  transition: (match: OperationalMatch, state: Operation) => Promise<boolean>; onResults: (category: string) => void;
}) {
  const [category, setCategory] = useState('');
  const [court, setCourt] = useState('');
  const [filter, setFilter] = useState('todos');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(36);
  const courtNames = new Map(data.courts.map(item => [item.id, item.name]));
  const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const query = normalize(search.trim());
  const filtered = data.matches.filter(match => {
    if (category && match.category_id !== category || court && (match.court_id ?? 'none') !== court) return false;
    if (filter === 'activos' && !ACTIVE_STATES.includes(match.mstatus)) return false;
    if (filter === 'proximos' && !(match.mstatus === 'PROGRAMADO' && match.starts_at)) return false;
    if (filter === 'finalizados' && !isClosedMatch(match)) return false;
    const fields = `#${match.number} ${match.home_label ?? ''} ${match.away_label ?? ''}`;
    return !query || normalize(fields).includes(query);
  }).sort((a, b) => startOf(a) - startOf(b) || a.number - b.number);

  const showOrder = tournament.id === VALENCIA_ID && (roles.includes('SUPERADMIN') || roles.includes('DIRECTOR'));
  return <div className="space-y-4">
    {showOrder && (data.order.length
      ? <TournamentOrder entries={data.order} tz={tournament.tz} />
      : <Card>El orden de juego oficial de Valencia aún no está disponible para esta sesión.</Card>)}
    {showOrder && <h3 className="h-display text-lg">Fichas operativas</h3>}
    <Card className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Field label="Categoría">
        <select className="input" value={category} onChange={event => { setCategory(event.target.value); setLimit(36); }}>
          <option value="">Todas</option>{[...titles].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
      <Field label="Cancha">
        <select className="input" value={court} onChange={event => { setCourt(event.target.value); setLimit(36); }}>
          <option value="">Todas</option><option value="none">Sin cancha</option>
          {data.courts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>
      <Field label="Estado">
        <select className="input" value={filter} onChange={event => { setFilter(event.target.value); setLimit(36); }}>
          <option value="todos">Todos</option><option value="activos">Activos</option>
          <option value="proximos">Programados</option><option value="finalizados">Finalizados</option>
        </select>
      </Field>
      <Field label="Jugador o número"><input type="search" className="input" value={search} onChange={event => { setSearch(event.target.value); setLimit(36); }} /></Field>
    </Card>
    {!filtered.length && <Card>Sin partidos para esta selección.</Card>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {filtered.slice(0, limit).map(match => {
        const scorer = roles.some(role => can(role, 'result.record', match.sport));
        const reviewer = roles.some(role => can(role, 'result.validate', match.sport));
        const actions: Operation[] = [];
        if (editable && match.version !== undefined && !match.locked) {
          if (scorer && match.status === 'READY' && !!match.starts_at && !!match.court_id) {
            if (match.mstatus === 'PROGRAMADO') actions.push('LLAMADO');
            if (['PROGRAMADO', 'LLAMADO'].includes(match.mstatus)) actions.push('EN_CANCHA');
            if (['PROGRAMADO', 'LLAMADO', 'EN_CANCHA'].includes(match.mstatus)) actions.push('EN_CURSO');
          }
          if (reviewer && match.status === 'DONE' && match.mstatus === 'FINALIZADO' && match.sets.length) actions.push('VALIDADO');
        }
        return <Card key={match.id} className="min-w-0 space-y-3 !p-3">
          <FinanceBadge match={match}/>
          <MatchCard match={match} courts={courtNames} timeZone={tournament.tz} category={titles.get(match.category_id)} />
          {(actions.length > 0 || scorer) && <div className="flex flex-wrap gap-2">
            {actions.map(action => <button key={action} type="button" disabled={disabled||((action==='EN_CANCHA'||action==='EN_CURSO')&&badFinance(match))}
              className={`btn-sm ${action === 'EN_CURSO' ? 'btn-lime' : 'btn-ghost'}`} onClick={() => void transition(match, action)}>
              {action === 'LLAMADO' && <Megaphone size={14} aria-hidden="true" />}
              {action === 'EN_CURSO' && <Play size={14} aria-hidden="true" />}
              {ACTION_TEXT[action]}
            </button>)}
            {badFinance(match)&&!isClosedMatch(match)&&<p className="basis-full text-xs text-warn">Revisa Caja antes del inicio.</p>}
            {scorer && <button type="button" className="btn-ghost btn-sm" disabled={disabled} onClick={() => onResults(match.category_id)}>
              <CalendarDays size={14} aria-hidden="true" /> Ver resultados
            </button>}
          </div>}
        </Card>;
      })}
    </div>
    {filtered.length > limit && <button type="button" className="btn-ghost" onClick={() => setLimit(value => value + 36)}>
      Ver más ({filtered.length - limit})
    </button>}
  </div>;
}

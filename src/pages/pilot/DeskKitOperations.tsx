import { useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Camera, Check, Gift, RefreshCw, Search, Undo2, UserSquare2 } from 'lucide-react';
import { normDoc, normPhone } from '../../lib/util';
import { Card, Chip, Field, Modal, Stat } from '../../ui/kit';
import { REG_LABEL } from '../admin/labels';
import type { RegStatus } from '../../types';

type KitRule = 'SOLO_CHECKIN' | 'CHECKIN_Y_ALGUN_PAGO' | 'CHECKIN_Y_PAGO_TOTAL';
type Mode = 'mesa' | 'kits';
interface Player { id: string; code: string; first_name: string; last_name: string; doc_id?: string | null; phone?: string | null }
interface Entry { id: string; category_id: string; code: string; status: RegStatus }
interface Registration extends Entry { registration_players: { players: Player | null }[] }
interface Participant extends Player { entries: Entry[] }
interface Arrival { id: string; player_id: string; at: string }
interface Delivery {
  id: string; player_id: string; at: string; reversed_at: string | null;
  shirt_size?: string | null; note?: string | null;
}
interface KitRequest { player_id: string; shirt_size: string }
interface DeskData {
  players: Participant[]; arrivals: Map<string, string>; deliveries: Delivery[];
  received: Map<string, Delivery>;
  sizesUnavailable:boolean;
  requestedSizes: Map<string, string>;
}
const PAGE = 100;
const SHIRT_SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'];
const KIT_NOTE_LIMIT = 240;
const ACTIVE = new Set<RegStatus>(['CONFIRMADA_SIN_PAGO', 'PAGO_PARCIAL', 'PAGADA']);
const RULE_LABEL: Record<KitRule, string> = {
  SOLO_CHECKIN: 'Llegada registrada',
  CHECKIN_Y_ALGUN_PAGO: 'Llegada y algún pago confirmado',
  CHECKIN_Y_PAGO_TOTAL: 'Llegada y pago total',
};
const name = (player: Player) => `${player.first_name} ${player.last_name}`.trim();
const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const eligibleEntry = (player: Participant) => player.entries.some(entry => ACTIVE.has(entry.status));
const errorText = (error: unknown) => error instanceof Error ? error.message : 'No se pudo completar la operación.';

async function pages<T>(request: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null; count: number | null }>, signal: AbortSignal) {
  const rows: T[] = [];
  while (!signal.aborted) {
    const { data, error, count } = await request(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data?.length) break;
    rows.push(...data);
    if (count !== null ? rows.length >= count : data.length < PAGE) break;
  }
  return rows;
}

async function load(db: SupabaseClient, tournament: string, mode: Mode, signal: AbortSignal): Promise<DeskData> {
  const playerFields = mode === 'mesa' ? 'id,code,first_name,last_name,doc_id,phone' : 'id,code,first_name,last_name';
  const deliveryFields = mode === 'kits' ? 'id,player_id,at,reversed_at,shirt_size,note' : 'id,player_id,at,reversed_at';
  async function loadSizes():Promise<Record<string,string>|null>{
    try{
      const {data,error}=await db.rpc('rc041b_kit_sizes',{p_tournament:tournament}).abortSignal(signal);
      return error || !data ? null : data;
    }catch{return null;}
  }
  const [registrations, arrivals, deliveries, requests, sizes] = await Promise.all([
    pages((from, to) => db.from('registrations').select(`id,category_id,code,status,registration_players(players(${playerFields}))`, { count: 'exact' })
      .eq('tournament_id', tournament).order('id').range(from, to).abortSignal(signal).returns<Registration[]>(), signal),
    pages((from, to) => db.from('check_ins').select('id,player_id,at', { count: 'exact' })
      .eq('tournament_id', tournament).order('id').range(from, to).abortSignal(signal).returns<Arrival[]>(), signal),
    pages((from, to) => db.from('kit_deliveries').select(deliveryFields, { count: 'exact' })
      .eq('tournament_id', tournament).order('id').range(from, to).abortSignal(signal).returns<Delivery[]>(), signal),
    mode === 'kits' ? pages((from, to) => db.from('courts_kit_requests').select('player_id,shirt_size', { count: 'exact' })
      .eq('tournament_id', tournament).order('player_id').range(from, to).abortSignal(signal).returns<KitRequest[]>(), signal) : [],
    loadSizes(),
  ]);
  const roster = new Map<string, Participant>();
  const playerStatuses = new Set(['CANCELADA', 'RETIRADA']);
  for (const { registration_players, ...entry } of registrations) {
    for (const { players: player } of registration_players) {
      if (!player) continue;
      const person = roster.get(player.id) ?? { ...player, entries: [] };
      person.entries.push(entry);
      roster.set(player.id, person);
    }
  }
  const delivered = new Map(deliveries.filter(item => !item.reversed_at).map(item => [item.player_id, item]));
  const arrived = new Map(arrivals.map(item => [item.player_id, item.at]));
  return {
    players: [...roster.values()].filter(player => player.entries.some(entry => !playerStatuses.has(entry.status))
      || delivered.has(player.id) || arrived.has(player.id)).sort((a, b) => name(a).localeCompare(name(b), 'es')),
    arrivals: arrived, deliveries: deliveries.sort((a, b) => b.at.localeCompare(a.at)), received: delivered,
    sizesUnavailable:sizes===null,
    requestedSizes: new Map([...Object.entries(sizes??{}), ...requests.filter(row=>row.shirt_size?.trim()).map(row => [row.player_id,row.shirt_size] as [string,string])]),
  };
}

const accountStates = {
  PAGADA:'Pagada', GRATUITA:'Gratuita', PARCIAL:'Pago parcial', PENDIENTE:'Pago pendiente',
  REVISAR_CARGO:'Falta el cargo', REVISAR:'Revisar cuenta', EN_REVISION:'Pago por verificar'
};
type Account = { id:string; code:string; name:string; state:keyof typeof accountStates;
  fee:number; paid:number; due:number; reported:number; proofs:number };
type DeskStatement = {arrival:'new'|'already'|'manual'|'closed'; items:Account[]};
const currency = new Intl.NumberFormat('es-VE',{style:'currency',currency:'USD'});
const money = (value:number) => currency.format(value/100);

export function DeskKitOperations({ openCash, readOnly=false, db, mode, tournament, timeZone, rule, titles, revision, canManageStock: canReverseDelivery }: {
  openCash?:(id:string)=>void; readOnly?:boolean;
  db: SupabaseClient; mode: Mode; tournament: string; timeZone: string; rule: KitRule;
  titles: ReadonlyMap<string, string>; revision: number; canManageStock: boolean;
}) {
  const [data, setData] = useState<DeskData>();
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState<{ message: string; error: boolean }>();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState(mode === 'kits' ? 'queue' : 'all');
  const [limit, setLimit] = useState(24);
  const [historyLimit, setHistoryLimit] = useState(20);
  const [statement,setStatement]=useState<DeskStatement>();
  const [checking,setChecking]=useState(false);
  const [selected, setSelected] = useState('');
  const [shirtSize, setShirtSize] = useState('');
  const [kitNote, setKitNote] = useState('');
  const [camera, setCamera] = useState(false);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const kit = mode === 'kits';
  const [reversing, setReversing] = useState<Delivery>();
  const [reason, setReason] = useState('');
  const [reverseError, setReverseError] = useState('');

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setLoadError('');
    void load(db, tournament, mode, request.signal)
      .then(next => { if (!request.signal.aborted) setData(next); })
      .catch(error => { if (!request.signal.aborted) setLoadError(errorText(error)); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [db, tournament, mode, revision, retry]);

  const date = useMemo(() => new Intl.DateTimeFormat('es-VE', { timeZone, dateStyle: 'short', timeStyle: 'short' }), [timeZone]);
  const players = data?.players ?? [];
  const active = players.filter(eligibleEntry);
  const queue = active.filter(player => data?.arrivals.has(player.id) && !data.received.has(player.id));
  const deliveredCount = active.filter(person => data?.received.has(person.id)).length;
  const arrivedCount = active.filter(person => data?.arrivals.has(person.id)).length;
  const ModuleIcon = kit ? Gift : UserSquare2;
  const player = players.find(item => item.id === selected);
  const selectedDelivery = player ? data?.received.get(player.id) : undefined;
  const requestedSize = player ? data?.requestedSizes.get(player.id) : undefined;
  const byId = new Map(players.map(item => [item.id, item]));
  const term = fold(query.trim());
  const exactCode = term.replace(/^rayocero:/, '');
  const document = normDoc(term);
  const telephone = normPhone(term);
  const disabled = pending || loading || !!loadError;
  const list = players.filter(person => {
    const arrived = data?.arrivals.has(person.id);
    const delivered = data?.received.has(person.id);
    if (category && !person.entries.some(entry => entry.category_id === category)) return false;
    if (filter === 'queue' && (!arrived || delivered || !eligibleEntry(person))) return false;
    if (filter === 'pending' && (delivered || !eligibleEntry(person))) return false;
    if (filter === 'delivered' && !delivered) return false;
    if (filter === 'waiting' && (arrived || delivered || !eligibleEntry(person))) return false;
    if (filter === 'arrived' && !arrived) return false;
    return !term || person.code.toLowerCase() === exactCode || fold(name(person)).includes(term)
      || person.entries.some(entry => entry.code.toLowerCase() === exactCode)
      || (!!document && (normDoc(person.doc_id) === document
        || (/^\d+$/.test(document) && normDoc(person.doc_id)?.replace(/^[VE]/, '') === document)))
      || (!!telephone && normPhone(person.phone) === telephone);
  });

  async function inspect(person: Participant, qr?: string) {
    if (kit || inFlight.current) return;
    inFlight.current=true;
    setChecking(true);
    setStatement(undefined);
    setPending(true);
    setNotice(undefined);
    try {
      const {data:result,error}=await db.rpc('rc041_desk',{
        p_tournament:tournament,p_player:person.id,p_code:readOnly ? null : qr ?? null,
      });
      if(error) throw new Error(error.code==='PGRST202' ? 'Falta instalar Mesa 04.1 en Supabase.' : error.message);
      if(!Array.isArray(result?.items) || !result.items.length) throw new Error('Consulta de saldo incompleta.');
      setStatement(result);
      if(result.arrival==='new' || result.arrival==='already'){
        setNotice({error:false,message:result.arrival==='new' ? 'Llegada registrada por QR.' : 'Llegada ya registrada.'});
        if(!data?.arrivals.has(person.id)) setRetry(n=>n+1);
      }
    } catch(error) {
      setNotice({error:true,message:errorText(error)+' Actualiza el saldo antes de cobrar.'});
    } finally {
      inFlight.current=false;
      setChecking(false);
      setPending(false);
    }
  }

  function selectPlayer(id: string, qr?:string) {
    if (inFlight.current) return;
    setStatement(undefined);
    setSelected(id);
    const suggested = kit ? data?.requestedSizes.get(id) : undefined;
    setShirtSize(suggested && SHIRT_SIZES.includes(suggested) ? suggested : '');
    setKitNote('');
    setNotice(undefined);
    const person=players.find(p=>p.id===id);
    if(!kit && person && eligibleEntry(person)) void inspect(person,qr);
  }

  function lookupCode(raw: string) {
    const code = raw.trim().toLowerCase().replace(/^rayocero:/, '');
    const exact = players.filter(p => p.code.toLowerCase() === code);
    if (exact.length === 1 && exact[0]) {
      selectPlayer(exact[0].id,/^rayocero:/i.test(raw.trim()) ? raw.trim() : undefined);
      setQuery('');
    } else {
      setQuery(raw);
      setFilter('all');
      setCategory('');
      setLimit(24);
      selectPlayer('');
      if (/^rayocero:/i.test(raw.trim())) {
        setNotice({error:true,message:'Este QR no corresponde a un jugador inscrito en este torneo. Busca por nombre o código.'});
      } else {
        setNotice(undefined);
      }
    }
  }

  function openReversal(delivery: Delivery) {
    setReason('');
    setReverseError('');
    setReversing(delivery);
  }

  async function reverseDelivery() {
    const note = reason.trim();
    if (!reversing || !canReverseDelivery || disabled || inFlight.current || note.length < 3 || note.length > 200) return;
    inFlight.current = true;
    setPending(true);
    setReverseError('');
    setNotice(undefined);
    try {
      const { error } = await db.rpc('courts_reverse_kit_delivery', {
        p_tournament: tournament, p_delivery: reversing.id, p_reason: note,
      });
      if (error) throw new Error(error.message);
      setNotice({ error: false, message: 'Entrega revertida.' });
      setReversing(undefined);
    } catch (error) {
      setReverseError(errorText(error));
    } finally {
      setLoading(true);
      setRetry(value => value+1);
      setPending(false);
      inFlight.current = false;
    }
  }

  async function save(person: Participant) {
    if ((!kit && readOnly) || !data || disabled || inFlight.current || !eligibleEntry(person) || (kit && kitNote.trim().length > KIT_NOTE_LIMIT)) return;
    if (kit ? (!data.arrivals.has(person.id) || data.received.has(person.id)) : data.arrivals.has(person.id)) return;
    inFlight.current = true;
    setPending(true);
    setNotice(undefined);
    try {
      const playerParams = { p_tournament: tournament, p_player: person.id };
      const { data: recorded, error } = kit
        ? await db.rpc('courts_deliver_kit_details', {
          ...playerParams, p_shirt_size: shirtSize || null, p_note: kitNote.trim(),
        })
        : await db.rpc('courts_pilot_check_in', playerParams);
      if (error) throw new Error(kit && (error.code === 'PGRST202' || error.code === '42883')
        ? 'Aplica la migración 024 para guardar el detalle del kit.' : error.message);
      setNotice({ error: false, message: kit ? `Kit entregado a ${name(person)}.` :
        recorded === false ? 'La llegada ya estaba registrada.' : `Llegada registrada para ${name(person)}.` });
    } catch (error) {
      setNotice({ error: true, message: errorText(error) });
    } finally {
      setLoading(true);
      setRetry(value => value + 1);
      setPending(false);
      inFlight.current = false;
    }
  }

  const feedback = notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-sm text-bad' : 'text-sm text-lime'}>{notice.message}</p>;
  return <div className="min-w-0 space-y-5">
    <Card className="space-y-4 border-lime/20 bg-gradient-to-br from-lime/10 via-transparent to-transparent !p-4 sm:!p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-lime/15 text-lime"><ModuleIcon size={22} aria-hidden="true" /></span>
          <div className="min-w-0">
            <h2 className="h-display text-2xl sm:text-4xl">{kit ? 'Entrega de kits' : 'Mesa técnica'}</h2>
            <p className="mt-1 text-sm text-white/75">{kit ? `${RULE_LABEL[rule]} · Un kit por jugador` : 'El QR registra la llegada si todas las inscripciones están solventes. La búsqueda permite revisar cada saldo.'}</p>
          </div>
        </div>
        <button type="button" className="btn-ghost btn-sm min-h-11 w-full sm:w-auto" disabled={pending || loading} onClick={() => setRetry(value => value + 1)}>
          <RefreshCw size={14} aria-hidden="true" /> Actualizar
        </button>
      </div>
      {loading && <p role="status" className="text-sm text-white/65">Cargando padrón…</p>}
      {loadError && <p role="alert" className="text-sm text-bad">{loadError}</p>}
      {data?.sizesUnavailable && <p role="status" className="text-sm text-warn">No se pudieron consultar las tallas del perfil. Verifica la talla antes de entregar.</p>}
      {!player && feedback}
    </Card>
    {data && <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {kit ? <>
          <Stat label="Inscritos confirmados" value={active.length} />
          <Stat label="Entregados" value={deliveredCount} />
          <Stat label="Pendientes de entrega" value={active.length - deliveredCount} accent />
          <Stat label="Llegaron sin kit" value={queue.length} />
        </> : <>
          <Stat label="Jugadores confirmados" value={active.length} />
          <Stat label="Llegadas" value={arrivedCount} accent />
          <Stat label="Por llegar" value={active.length - arrivedCount} />
          <Stat label="Kits entregados" value={data.received.size} />
        </>}
      </div>
      <Card className="grid gap-3 !p-4 sm:!p-5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <form className="min-w-0" onSubmit={event => { event.preventDefault(); lookupCode(query); }}>
          <Field label={kit ? 'Nombre, código o QR' : 'Nombre, cédula, teléfono o QR'} group>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-3.5 text-white/50" size={15} aria-hidden="true" />
                <input type="search" aria-label={kit ? 'Nombre, código o QR' : 'Nombre, cédula, teléfono o QR'} className="input !pl-9" value={query} onChange={event => {
                  setQuery(event.target.value);
                  setNotice(undefined);
                  if (event.target.value.trim()) setFilter('all');
                  setLimit(24);
                }} />
              </div>
              <button type="button" className="btn-ghost min-h-11 min-w-11 shrink-0 !px-3" aria-label="Escanear QR con cámara"
                onClick={() => setCamera(true)}><Camera size={17} aria-hidden="true" /></button>
            </div>
          </Field>
        </form>
        <Field label="Categoría" className="min-w-0"><select className="input" value={category} onChange={event => { setCategory(event.target.value); setLimit(24); }}>
          <option value="">Todas</option>
          {[...titles].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select></Field>
        <Field label="Estado" className="min-w-0"><select className="input" value={filter} onChange={event => { setFilter(event.target.value); setLimit(24); }}>
          <option value="all">Todos</option><option value="waiting">Por llegar</option>
          {kit ? <><option value="queue">Llegaron sin kit</option><option value="pending">Kits pendientes</option>
            <option value="delivered">Kit entregado</option></> : <option value="arrived">Llegaron</option>}
        </select></Field>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="h-display text-lg">{kit && filter==='queue' ? 'Cola de entrega' : 'Jugadores'}</h3>
        <Chip tone="mute">{list.length} {list.length === 1 ? 'jugador' : 'jugadores'}</Chip>
      </div>
      {list.length === 0 && <Card>{kit && filter==='queue' && !term
        ? 'Por ahora no hay jugadores que hayan llegado y tengan el kit pendiente.' : 'No hay jugadores para esta búsqueda.'}</Card>}
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {list.slice(0, limit).map(person => <div key={person.id} className="glass min-w-0 space-y-3 px-4 py-4">
          <button type="button"
            className="flex min-h-11 w-full min-w-0 flex-wrap items-center justify-between gap-2 text-left hover:text-lime"
            onClick={() => selectPlayer(person.id)}>
            <span className="min-w-0 break-words font-semibold">{name(person)}</span>
            <PlayerState player={person} data={data} kit={kit} />
          </button>
          <p className="text-xs text-white/65">{[...new Set(person.entries.map(entry=>titles.get(entry.category_id) ?? 'Categoría'))].join(' · ')}</p>
          {kit && <p className="text-sm text-white/75">Talla solicitada <span className="font-semibold text-white">
            {sizeLabel(data.requestedSizes.get(person.id))}
          </span></p>}
          {kit && data.arrivals.has(person.id) && !data.received.has(person.id) && eligibleEntry(person) &&
            <button type="button" className="btn-ghost btn-sm min-h-11 w-full sm:w-auto" onClick={() => selectPlayer(person.id)}>
              <Gift size={14} aria-hidden="true" /> Revisar entrega
            </button>}
          {!kit && !readOnly && eligibleEntry(person) && !data.arrivals.has(person.id) &&
            <button type="button" className="btn-ghost btn-sm" disabled={disabled} onClick={() => selectPlayer(person.id)}>
              <Check size={14} aria-hidden="true" /> Registrar llegada
            </button>}
        </div>)}
      </div>
      {list.length > limit && <button type="button" className="btn-ghost btn-sm" onClick={() => setLimit(value => value + 24)}>Ver más ({list.length - limit})</button>}
      {kit && <Card className="space-y-3">
        <h3 className="h-display text-base">Historial de entregas</h3>
        {data.deliveries.length === 0 && <p className="text-sm text-white/65">Aún no hay entregas registradas.</p>}
        <ul className="divide-y divide-white/10">
          {data.deliveries.slice(0, historyLimit).map(delivery => <li key={delivery.id}
            className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="min-w-0 max-w-full space-y-1">
              <p className="break-words font-semibold">{byId.has(delivery.player_id) ? name(byId.get(delivery.player_id)!) : 'Jugador de registro anterior'}</p>
              <DeliveryDetails delivery={delivery} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <time className="text-white/65" dateTime={delivery.at}>{date.format(new Date(delivery.at))}</time>
              <Chip tone={delivery.reversed_at ? 'mute' : 'ok'}>{delivery.reversed_at ? 'Revertida' : 'Entregado'}</Chip>
              {canReverseDelivery && !delivery.reversed_at && <button type="button" className="btn-ghost btn-sm min-h-11" disabled={disabled}
                onClick={() => openReversal(delivery)}><Undo2 size={14} aria-hidden="true" /> Revertir</button>}
            </div>
          </li>)}
        </ul>
        {data.deliveries.length > historyLimit && <button type="button" className="btn-ghost btn-sm" onClick={() => setHistoryLimit(value => value + 20)}>Ver más entregas</button>}
      </Card>}
    </>}
    <Modal open={!!player && !camera} title={player ? name(player) : 'Jugador'} onClose={() => { if (!pending) selectPlayer(''); }}>
      {data && player && <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <PlayerState player={player} data={data} kit={kit} />
          {mode === 'mesa' && data.received.has(player.id) && <Chip tone="ok">Kit entregado</Chip>}
        </div>
        <p className="text-sm text-white/65">{[player.code, player.doc_id, player.phone].filter(Boolean).join(' · ')}</p>
        {data.arrivals.has(player.id) && <p className="text-sm text-white/65">Llegada {date.format(new Date(data.arrivals.get(player.id)!))}</p>}
        {!kit && eligibleEntry(player) && <section className="space-y-3" aria-label="Saldo de la pareja">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">Cuenta de la pareja</h3>
            <button type="button" className="btn-ghost btn-sm min-h-11" disabled={disabled} onClick={()=>void inspect(player)}>Actualizar saldo</button>
          </div>
          {checking && <p role="status">Consultando saldo y llegada…</p>}
          {statement?.items.map(item=>{
            const clear=item.state==='PAGADA'||item.state==='GRATUITA';
            const review=item.state.startsWith('REVISAR')||item.reported>0||item.proofs>0;
            return <article key={item.id} className={'space-y-2 rounded-xl border p-3 text-sm '+(clear?'border-lime/40 bg-lime/5':'border-red-400/50 bg-red-500/10')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{item.name} · {item.code}</strong>
                <Chip tone={clear?'ok':'warn'}>{accountStates[item.state]}</Chip>
              </div>
              {item.state!=='REVISAR_CARGO' && <>
                <p className="text-white/75">Cargo {money(item.fee)} · Acreditado {money(item.paid)}</p>
                <p className="text-lg font-bold">Saldo {money(item.due)}</p>
              </>}
              {item.reported>0 && <p>Reportado sin acreditar · {money(item.reported)}</p>}
              {item.proofs>0 && <p>Capturas sin vincular al pago · {item.proofs}</p>}
              {openCash && <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending}
                onClick={()=>openCash(item.id)}>{readOnly||clear?'Ver cuenta':review?'Revisar en Caja':'Cobrar en Caja'}</button>}
            </article>;
          })}
          <p className="text-xs text-white/75">{readOnly ? 'Torneo en modo consulta.' : 'La llegada solo registra asistencia. El pago y la habilitación deportiva se verifican por separado.'}</p>
        </section>}
        <ul className="space-y-2">
          {player.entries.map(entry => <li key={entry.id} className="rounded-xl bg-white/5 px-3 py-2 text-sm">
            {titles.get(entry.category_id) ?? 'Categoría'} · {REG_LABEL[entry.status]}
          </li>)}
        </ul>
        {(kit || requestedSize) && <p className="rounded-xl border border-white/15 bg-white/5 p-3 text-sm text-white/75">
          Welcome Kit · Talla solicitada <strong className="text-white">{sizeLabel(requestedSize)}</strong>
        </p>}
        {kit && selectedDelivery && <div className="rounded-xl border border-white/15 bg-white/5 p-3">
          <h3 className="mb-2 font-semibold">Detalle de entrega</h3>
          <DeliveryDetails delivery={selectedDelivery} />
        </div>}
        {kit && !selectedDelivery && <>
          {!data.arrivals.has(player.id) && <p className="text-sm text-warn">Pendiente de registrar llegada.</p>}
          {rule !== 'SOLO_CHECKIN' && <p className="text-sm text-white/65">Supabase verifica el pago de acuerdo con la regla del torneo al registrar la entrega.</p>}
          <fieldset disabled={disabled || !eligibleEntry(player) || !data.arrivals.has(player.id)}
            className="min-w-0 space-y-3 rounded-xl border border-white/15 bg-white/5 p-3">
            <Field label="Talla entregada de la franela">
              <select className="input min-h-11" value={shirtSize} onChange={event => setShirtSize(event.target.value)}>
                <option value="">Sin registrar</option>
                {SHIRT_SIZES.map(size => <option value={size} key={size}>{size}</option>)}
              </select>
            </Field>
            <Field label="Concepto o descripción" hint="Opcional · hasta 240 caracteres.">
              <textarea className="input min-h-20 resize-y" maxLength={KIT_NOTE_LIMIT} rows={3}
                placeholder="Ej. Franela y bolso entregados" value={kitNote} onChange={event => setKitNote(event.target.value)} />
            </Field>
          </fieldset>
        </>}
        {feedback}
        {(kit ? !selectedDelivery : !readOnly && !data.arrivals.has(player.id) && !['already','new'].includes(statement?.arrival ?? '')) && <button type="button" className="btn-lime min-h-11 w-full sm:w-auto" onClick={() => void save(player)}
          disabled={disabled || !eligibleEntry(player) || (kit
            ? !data.arrivals.has(player.id) || kitNote.trim().length > KIT_NOTE_LIMIT
            : data.arrivals.has(player.id))}>
          {kit ? <Gift size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
          {checking ? 'Consultando…' : pending ? 'Guardando…' : kit ? 'Entregar kit' : 'Registrar llegada manual'}
        </button>}
      </div>}
    </Modal>
    <Modal open={!!reversing} title="Revertir entrega" onClose={() => { if (!pending) setReversing(undefined); }}>
      {reversing && <form className="space-y-4" onSubmit={event => { event.preventDefault(); void reverseDelivery(); }}>
        <p className="text-sm text-white/75">Si el kit fue devuelto o la entrega se registró por error, el jugador volverá a aparecer como pendiente.</p>
        <Field label="Motivo"><input className="input" required minLength={3} maxLength={200} value={reason}
          onChange={event=>setReason(event.target.value)} /></Field>
        {reverseError && <p role="alert" className="text-bad">{reverseError}</p>}
        <button type="submit" className="btn-danger min-h-11 w-full sm:w-auto"
          disabled={disabled || reason.trim().length < 3 || reason.trim().length > 200}>
          {pending ? 'Guardando…' : 'Confirmar reversión'}
        </button>
      </form>}
    </Modal>
    <Modal open={camera} title="Escanear QR" onClose={() => setCamera(false)}>
      {camera && <CameraScan onCode={code => { lookupCode(code); setCamera(false); }} />}
    </Modal>
  </div>;
}

function sizeLabel(size?: string) {
  return size === 'SIN_FRANELA' ? 'Sin franela según la inscripción' : size ?? 'Sin registrar';
}

function DeliveryDetails({ delivery }: { delivery: Delivery }) {
  return <dl className="min-w-0 space-y-1 text-sm text-white/75">
    <div className="flex flex-wrap gap-x-2"><dt>Talla de la franela</dt>
      <dd className="font-semibold text-white">{delivery.shirt_size ?? 'Sin registrar'}</dd></div>
    {delivery.note?.trim() && <div>
      <dt>Concepto o descripción</dt>
      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere] text-white">{delivery.note}</dd>
    </div>}
  </dl>;
}

function PlayerState({ player, data, kit }: { player: Participant; data: DeskData; kit: boolean }) {
  if (kit && data.received.has(player.id)) return <Chip tone="ok">Kit entregado</Chip>;
  if (!eligibleEntry(player)) return <Chip tone="warn">Inscripción pendiente</Chip>;
  if (!data.arrivals.has(player.id)) return <Chip tone="warn">Por llegar</Chip>;
  return kit ? <Chip tone="info">Llegó · kit pendiente</Chip> : <Chip tone="ok">Llegó</Chip>;
}

type Detector = new (options: { formats: string[] }) => {
  detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};
function CameraScan({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onCode);
  const [error, setError] = useState('');
  useEffect(() => { callback.current = onCode; }, [onCode]);
  useEffect(() => {
    const CameraDetector = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector;
    let stream: MediaStream | undefined;
    let stopped = false;
    let timer: number | undefined;
    async function open() {
      if (!CameraDetector || !navigator.mediaDevices?.getUserMedia) {
        setError('La cámara QR no está disponible en este navegador. Usa un lector o escribe el código.');
        return;
      }
      try {
        const detector = new CameraDetector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped || !video.current) { stream.getTracks().forEach(track => track.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        async function scan() {
          if (stopped || !video.current) return;
          try {
            const result = await detector.detect(video.current);
            if (!stopped && result[0]?.rawValue) { callback.current(result[0].rawValue); return; }
          } catch { /* Un fotograma puede no estar listo durante la apertura. */ }
          if (!stopped) timer = window.setTimeout(scan, 150);
        }
        void scan();
      } catch {
        stream?.getTracks().forEach(track => track.stop());
        if (!stopped) setError('No se pudo abrir la cámara. Usa un lector o escribe el código.');
      }
    }
    void open();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, []);
  return error ? <p role="status" className="text-sm text-warn">{error}</p> : <video className="w-full rounded-xl" ref={video} muted playsInline />;
}

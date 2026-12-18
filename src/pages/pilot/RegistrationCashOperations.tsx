import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Banknote, Check, Download, RefreshCw } from 'lucide-react';
import { METHOD_CURRENCY, type Method } from '../../engine/payments';
import { downloadText, normDoc, toCsv } from '../../lib/util';
import { Card, Chip, Field, Stat } from '../../ui/kit';
import type { RegStatus } from '../../types';
import { METHOD_LABEL, REG_LABEL, REG_TONE } from '../admin/labels';

interface Person { id: string; first_name: string; last_name: string; code: string; doc_norm?: string | null }
interface Pair {
  id: string; code: string; category_id: string; status: RegStatus; seed: number | null;
  registration_players: { players: Person | null }[];
}
interface Charge { id: string; concept: string; amount_usd_cents: number; paid_usd_cents: number; balance_usd_cents: number }
interface CashCharge {
  registration_id: string;
  amount_usd_cents: number;
  payment_allocations: { usd_cents: number; payments: { status: Payment['status'] } | null }[];
}
interface CashTotals { charged: number; paid: number; due: number }
interface Payment {
  id: string; method: Method; status: 'REPORTADO' | 'CONFIRMADO' | 'RECHAZADO' | 'REEMBOLSADO';
  reference: string | null; currency: 'USD' | 'VES'; amount_minor: number; usd_equiv_cents: number;
  created_at: string; targeted: boolean;
}
interface Ledger { charges: Charge[]; payments: Payment[]; rate: number | null }
interface Props {
  tournamentCode?: string;
  db: SupabaseClient; tournament: string; timeZone: string; titles: ReadonlyMap<string, string>;
  mode: 'parejas' | 'caja'; revision: number; preferredPair?: string; canPost: boolean; canConfirm: boolean; canCreateCharge?: boolean;
  canSearchDocument: boolean;
  openCash?: (pairId: string) => void;
}

const ACTIVE = new Set<RegStatus>(['CONFIRMADA_SIN_PAGO', 'PAGO_PARCIAL', 'PAGADA']);
const CASH_LABEL = {
  SIN_CARGO: 'Sin cargo', SIN_SALDO: 'Sin saldo', CONFIRMADA_SIN_PAGO: 'Pendiente de acreditar',
  PAGO_PARCIAL: 'Pago parcial', PAGADA: 'Pagado',
} as const;
const METHODS = ['EFECTIVO_USD','EFECTIVO_VES','PAGO_MOVIL','TRANSFERENCIA','ZELLE','OTRO'] as const;
type CashMethod = typeof METHODS[number];
const REFERENCE = new Set<Method>(['PAGO_MOVIL','TRANSFERENCIA','ZELLE','OTRO']);
const PAGE = 100;
const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const personName = (p: Person) => `${p.first_name} ${p.last_name}`.trim();
const members = (p: Pair) => p.registration_players.flatMap(row => row.players ? [row.players] : []);
const pairName = (p: Pair) => members(p).map(personName).join(' / ');
const money = (minor: number, currency = 'USD') => `${currency === 'VES' ? 'Bs.' : 'USD'} ${(minor / 100).toLocaleString('es-VE', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
})}`;
const textOf = (error: unknown) => error instanceof Error ? error.message : 'No se pudo completar la operación.';

function cashState(totals?: CashTotals): keyof typeof CASH_LABEL {
  if (!totals) return 'SIN_CARGO';
  if (!totals.charged) return 'SIN_SALDO';
  // Solvencia 05.4 exige saldo cero, incluso por diferencias de redondeo.
  if (totals.paid > 0 && totals.due === 0) return 'PAGADA';
  return totals.paid > 0 ? 'PAGO_PARCIAL' : 'CONFIRMADA_SIN_PAGO';
}

function CashBadge({ state }: { state: keyof typeof CASH_LABEL }) {
  return <Chip tone={state==='PAGADA' ? 'ok' : state==='PAGO_PARCIAL' ? 'warn' : 'mute'}
    className="inline-flex items-center gap-1.5">
    {state==='PAGADA' && <Check size={15} strokeWidth={3} aria-hidden="true" />}
    {CASH_LABEL[state]}
  </Chip>;
}

async function loadPairs(db: SupabaseClient, tournament: string, canSearchDocument: boolean, signal: AbortSignal) {
  const pairs: Pair[] = [];
  const player = canSearchDocument ? 'id,first_name,last_name,code,doc_norm' : 'id,first_name,last_name,code';
  while (!signal.aborted) {
    const response = await db.from('registrations').select(
      `id,code,category_id,status,seed,registration_players(players(${player}))`, { count: 'exact' })
      .eq('tournament_id', tournament).order('created_at', { ascending: false }).order('id')
      .range(pairs.length, pairs.length + PAGE - 1).abortSignal(signal).returns<Pair[]>();
    if (response.error) throw new Error(response.error.message);
    const rows = response.data ?? [];
    pairs.push(...rows);
    if (!rows.length || (response.count === null ? rows.length < PAGE : pairs.length >= response.count)) break;
  }
  return pairs;
}

async function loadCashTotals(db: SupabaseClient, tournament: string, signal: AbortSignal) {
  const totals = new Map<string, CashTotals>();
  for (let offset = 0; !signal.aborted; offset += PAGE) {
    const { data, error } = await db.from('charges')
      .select('registration_id,amount_usd_cents,payment_allocations(usd_cents,payments(status))')
      .eq('tournament_id', tournament).order('id').range(offset, offset + PAGE - 1)
      .abortSignal(signal).returns<CashCharge[]>();
    if (error) throw new Error(error.message);
    const charges = data ?? [];
    for (const charge of charges) {
      const current = totals.get(charge.registration_id) ?? { charged: 0, paid: 0, due: 0 };
      const paid = charge.payment_allocations.reduce((sum, allocation) =>
        sum + (allocation.payments?.status==='CONFIRMADO' ? allocation.usd_cents : 0), 0);
      current.charged += charge.amount_usd_cents;
      current.paid += paid;
      current.due += Math.max(0, charge.amount_usd_cents - paid);
      totals.set(charge.registration_id, current);
    }
    if (charges.length < PAGE) break;
  }
  return totals;
}

export function RegistrationCashOperations({
  db, tournament, tournamentCode, timeZone, titles, mode, revision, preferredPair, canPost, canConfirm, canCreateCharge, canSearchDocument, openCash,
}: Props) {
  const [pairs, setPairs] = useState<Pair[]>();
  const [cashTotals, setCashTotals] = useState<Map<string, CashTotals>>();
  const [category, setCategory] = useState('');
  const [state, setState] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(preferredPair ?? '');
  const [limit, setLimit] = useState(24);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const cash = mode === 'caja';
  useEffect(()=>{
    if(!cash)return;
    const update=()=>{if(!document.hidden)setRefresh(v=>v+1);};
    const timer=window.setInterval(update,45000);
    document.addEventListener('visibilitychange',update);
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',update);};
  },[cash,tournament]);
  const accounts=useAccounts03(db,tournament,true,cash,revision+refresh);
  const [proofsOnly,showProofs]=useState(false);
  const byReg=new Map(accounts.items.filter(x=>x.registration).map(x=>[x.registration!,x]));
  const pending=accounts.items.filter(x=>x.state==='pending');
  const countProofs=(id:string)=>byReg.get(id)?.proofs.filter(f=>f.status==='En revisión').length??0;


  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError('');
    void Promise.all([
      loadPairs(db,tournament,canSearchDocument,request.signal),
      cash ? loadCashTotals(db,tournament,request.signal) : undefined,
    ])
      .then(([rows, totals]) => {
        if (!request.signal.aborted) {
          setPairs(rows);
          setCashTotals(totals);
        }
      })
      .catch(failure => { if (!request.signal.aborted) setError(textOf(failure)); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  },[db,tournament,revision,refresh,canSearchDocument,cash]);

  const all = pairs ?? [];
  const active = all.filter(pair => ACTIVE.has(pair.status));
  const playerCategories = new Map<string, Set<string>>();
  for (const pair of active) for (const player of members(pair)) {
    const categories = playerCategories.get(player.id) ?? new Set<string>();
    categories.add(pair.category_id);
    playerCategories.set(player.id, categories);
  }
  const search = fold(query.trim());
  const searchDoc = canSearchDocument ? normDoc(query) : null;
  const cashStatus = (pair: Pair) => cash && cashTotals && !error && ACTIVE.has(pair.status)
    ? cashState(cashTotals.get(pair.id)) : undefined;
  const rows = all.filter(pair => (!cash||!proofsOnly||countProofs(pair.id)>0) && (!category || pair.category_id === category)
    && (!state || (cashStatus(pair) ?? pair.status) === state)
    && (!search || fold(pairName(pair)).includes(search) || fold(pair.code).includes(search)
      || members(pair).some(person => person.code?.toLowerCase() === search || (searchDoc && (person.doc_norm === searchDoc
        || (/^\d+$/.test(searchDoc) && person.doc_norm?.replace(/^[VE]/,'') === searchDoc))))));
  const selectedPair = all.find(pair => pair.id === selected);
  function exportRows() {
    // Los nombres de origen pueden empezar por caracteres interpretados como fórmulas.
    const literal = (value: string) => /^[\s]*[=+@\-]/.test(value) ? "'" + value : value;
    downloadText('parejas-'+(tournamentCode||tournament).replace(/[^a-z0-9_-]/gi,'-')+'.csv', toCsv([
      ['Torneo','Código','Categoría','Pareja','Estado','Cabeza de serie'],
      ...rows.map(pair => [tournamentCode||tournament,pair.code,titles.get(pair.category_id) ?? '',pairName(pair),REG_LABEL[pair.status],pair.seed ?? '']
        .map(value => typeof value === 'string' ? literal(value) : value)),
    ]));
  }

  return <div className="min-w-0 space-y-4">
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="h-display text-xl">{cash ? 'Caja por pareja' : 'Parejas e inscripciones'}</h2>
        <div className="flex flex-wrap gap-2">
          {!cash && <button type="button" className="btn-ghost btn-sm" onClick={exportRows} disabled={!rows.length || loading || !!error}>
            <Download size={15} aria-hidden="true" /> Exportar CSV
          </button>}
          <button type="button" className="btn-ghost btn-sm" disabled={loading} onClick={() => {setLoading(true);setRefresh(value => value+1);}}>
            <RefreshCw size={14} aria-hidden="true" /> Actualizar
          </button>
        </div>
      </div>
      {loading && <p role="status" className="text-sm text-white/65">Cargando inscripciones…</p>}
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
        <Field label={canSearchDocument ? 'Jugador, cédula o código' : 'Jugador o código'}><input className="input" type="search" value={query} onChange={event => {setQuery(event.target.value);setLimit(24);}} /></Field>
        <Field label="Filtrar por categoría"><select className="input" value={category} onChange={event => {setCategory(event.target.value);setLimit(24);}}>
          <option value="">Todas</option>{[...titles].map(([id,title]) => <option key={id} value={id}>{title}</option>)}
        </select></Field>
        <Field label={cash ? 'Estado en Caja' : 'Estado de inscripción'}><select className="input" value={state} onChange={event => {setState(event.target.value);setLimit(24);}}>
          <option value="">Todos</option>{Object.entries(REG_LABEL).map(([id,label]) =>
            <option key={id} value={id}>{cash ? CASH_LABEL[id as keyof typeof CASH_LABEL] ?? label : label}</option>)}
          {cash && <><option value="SIN_CARGO">{CASH_LABEL.SIN_CARGO}</option><option value="SIN_SALDO">{CASH_LABEL.SIN_SALDO}</option></>}
        </select></Field>
      </div>
    </Card>
    {!cash && pairs && <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Stat label="Parejas confirmadas" value={active.length} accent />
      <Stat label="Jugadores confirmados" value={playerCategories.size} />
      <Stat label="En varias categorías" value={[...playerCategories.values()].filter(ids => ids.size>1).length} />
      <Stat label="Lista de espera" value={all.filter(pair => pair.status==='LISTA_ESPERA').length} />
    </div>}
    {cash&&(canPost||canConfirm)&&<Reconciliation55 db={db} tournament={tournament} revision={revision+refresh}
      timeZone={timeZone} open={setSelected}/>}
    {cash&&accounts.problem&&<p role="alert" className="text-warn">{accounts.problem}</p>}
    {cash&&<div className="space-y-3">
      <details className="rounded-2xl border border-white/15 p-4">
        <summary className="cursor-pointer font-semibold">Cuentas provisionales · {pending.length}</summary>
        <p className="my-2 text-sm text-white/70">Revisa la inscripción en Parejas antes de acreditar en Caja.</p>
        {pending.map(x=><details key={x.id} className="border-t border-white/10 py-3">
          <summary className="cursor-pointer break-words">{x.category} · {x.names} · {money(x.fee)} · {x.proofs.length} comprobantes</summary>
          <AccountPanel03 db={db} tournament={tournament} desk account={x} zone={accounts.zone} refresh={()=>setRefresh(v=>v+1)}/>
        </details>)}
      </details>
      <button type="button" className={proofsOnly?'btn-lime':'btn-ghost'} aria-pressed={proofsOnly} onClick={()=>{showProofs(v=>!v);setLimit(24);}}>
        {proofsOnly?'Mostrar todas':'Solo cuentas con comprobantes por revisar'} · {all.filter(p=>countProofs(p.id)>0).length}
      </button>
    </div>}
    {cash && selectedPair && <PairLedger account={byReg.get(selectedPair.id)} key={selectedPair.id} db={db} tournament={tournament} pair={selectedPair}
      title={titles.get(selectedPair.category_id)} timeZone={timeZone} revision={revision+refresh}
      canPost={canPost && !error} canConfirm={canConfirm && !error} canCreateCharge={!!canCreateCharge && !error}
      onChange={() => setRefresh(value => value+1)} close={() => setSelected('')} />}
    {pairs && <p className="text-sm text-white/65">{rows.length} {rows.length===1 ? 'inscripción visible' : 'inscripciones visibles'}</p>}
    {pairs && !loading && !rows.length && <Card>Sin parejas para esta búsqueda.</Card>}
    <div className="grid gap-3 md:grid-cols-2">
      {rows.slice(0,limit).map(pair => {
        const status = cashStatus(pair);
        return <Card key={pair.id} className="min-w-0 space-y-3 !p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-white/65">{titles.get(pair.category_id)} · <span className="font-mono">{pair.code}</span></p>
            {status ? <CashBadge state={status} /> : (!cash || !ACTIVE.has(pair.status)) &&
              <Chip tone={REG_TONE[pair.status]}>{REG_LABEL[pair.status]}</Chip>}
          </div>
          <p className="break-words font-semibold">{pairName(pair) || 'Integrantes pendientes'}</p>
          {cash&&cashTotals?.has(pair.id)&&<p className={cashTotals.get(pair.id)!.due>0?'text-bad font-semibold':'text-lime'}>Saldo · {money(cashTotals.get(pair.id)!.due)}</p>}
          {cash&&countProofs(pair.id)>0&&<p className="text-warn">Comprobantes por revisar · {countProofs(pair.id)}</p>}
          {pair.seed !== null && !cash && <p className="text-sm text-white/65">Cabeza de serie {pair.seed}</p>}
          {cash ? <button type="button" className="btn-ghost btn-sm" aria-pressed={selected===pair.id} onClick={() => setSelected(pair.id)}>
            <Banknote size={15} aria-hidden="true" /> Ver cuenta
          </button> : openCash && <button type="button" className="btn-ghost btn-sm" onClick={() => openCash(pair.id)}>
            <Banknote size={15} aria-hidden="true" /> Abrir en Caja
          </button>}
        </Card>;
      })}
    </div>
    {rows.length>limit && <button type="button" className="btn-ghost" onClick={() => setLimit(value => value+24)}>Ver más ({rows.length-limit})</button>}
  </div>;
}

type ReconRow55={id:string;status:Payment['status'];method:Method;currency:'USD'|'VES';rate_micro:number;amount_minor:number;usd_equiv_cents:number;reference:string|null;created_at:string;registration_id:string|null;code:string|null;category:string|null;allocated:number;has_image:boolean;decision:string|null;reviewed_at:string|null;actor:string|null;reason:string|null;issue:string|null};
type Recon55={charged:number;credited:number;due:number;overcharged:number;confirmed:number;reported:number;pending:number;observed:number;proofs:number;methods:{method:Method;currency:string;n:number;original:number;usd:number}[];total:number;rows:ReconRow55[]};
const issue55:Record<string,string>={APLICACION_INCONSISTENTE:'Importe o destino inconsistente',APLICACION_NO_CONFIRMADA:'Aplicación sin confirmar',SIN_DESTINO:'Sin pareja vinculada',SUPERA_SALDO:'Importe supera el saldo',RESERVA_EXCEDIDA:'Reportes reservados exceden el saldo',REFERENCIA_O_METODO:'Método o referencia por revisar'};
function Reconciliation55({db,tournament,revision,timeZone,open}:{db:SupabaseClient;tournament:string;revision:number;timeZone:string;open:(id:string)=>void}){
 const [data,setData]=useState<Recon55>();const [filter,setFilter]=useState('REPORTADO');const [page,setPage]=useState(0);
 const [loading,setLoading]=useState(true);const [error,setError]=useState('');
 useEffect(()=>{
   const c=new AbortController();setLoading(true);setError('');setData(undefined);
   void (async()=>{try{
     const res=await db.rpc('rc055_dashboard',{p_tournament:tournament,p_offset:page*50,p_filter:filter}).abortSignal(c.signal);
     if(res.error)throw new Error(res.error.message);
     if(!Array.isArray(res.data?.rows)||!Array.isArray(res.data?.methods))throw new Error('Respuesta de conciliación no válida.');
     if(!c.signal.aborted)setData(res.data);
   }catch(e){if(!c.signal.aborted){setError(textOf(e));setData(undefined);}}
   finally{if(!c.signal.aborted)setLoading(false);}})();
   return()=>c.abort();
 },[db,tournament,revision,page,filter]);
 function csv(){
   if(!data||loading||error)return;
   downloadText('conciliacion-'+tournament+'.csv',toCsv([
    ['Método','Moneda','Movimientos confirmados','Importe original (centésimos)','Equivalente USD histórico (centavos)'],
    ...data.methods.map(m=>[METHOD_LABEL[m.method]??m.method,m.currency,m.n,m.original,m.usd]),
    ['Total cargos','USD',null,null,data.charged],['Aplicado a cargos','USD',null,null,data.credited],
    ['Saldo pendiente','USD',null,null,data.due],['Reportado no acreditado','USD',data.pending,null,data.reported],
   ]));
 }
 const date=new Intl.DateTimeFormat('es-VE',{timeZone,dateStyle:'short',timeStyle:'short'});
 return <Card className="space-y-4">
  <div className="flex flex-wrap justify-between items-center gap-2"><div><h3 className="h-display text-xl">Conciliación financiera</h3>
   <p className="text-sm text-white/65">Control del torneo · acreditaciones reales y reportes pendientes</p></div>
   <button type="button" className="btn-ghost btn-sm" disabled={!data||loading||!!error} onClick={csv}><Download size={15}/> Exportar resumen</button></div>
  {loading&&<p role="status" className="text-sm">Consultando Caja…</p>}
  {error&&<p role="alert" className="text-bad">{error}</p>}
  {data&&<>
   <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
    <Stat label="Cargos" value={money(data.charged)}/><Stat label="Acreditado a cargos" value={money(data.credited)} accent/>
    <Stat label="Saldo por cobrar" value={money(data.due)}/><Stat label="Reportado (no acreditado)" value={money(data.reported)}/>
   </div>
   <div className="grid gap-2 sm:grid-cols-3 text-sm">
    <p>Reportes pendientes · <strong>{data.pending}</strong></p><p>Capturas sin vincular · <strong>{data.proofs}</strong></p>
    <p className={data.observed||data.overcharged?'text-warn':''}>Movimientos observados · <strong>{data.observed}</strong></p>
   </div>
   <details className="rounded-xl border border-white/15 p-3"><summary className="cursor-pointer font-semibold">Totales confirmados por método</summary>
    <div className="mt-2 divide-y divide-white/10">{data.methods.map(m=><div key={m.method+m.currency} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
      <span>{METHOD_LABEL[m.method]??m.method} · {m.n}</span><span>{money(m.original,m.currency)} · {money(m.usd)} equivalente</span></div>)}</div>
    <p className="mt-2 text-sm">Total confirmado histórico · {money(data.confirmed)}</p>
    {data.overcharged>0&&<p className="text-warn">Exceso aplicado a cargos · {money(data.overcharged)}. Requiere revisión.</p>}
    <p className="text-xs text-white/65">El equivalente USD utiliza la tasa congelada de cada movimiento. Confirma contra el banco; no hay conexión bancaria automática.</p>
   </details>
   <Field label="Movimientos"><select className="input" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>
     <option value="REPORTADO">Por conciliar</option><option value="CONFIRMADO">Confirmados</option><option value="RECHAZADO">Devueltos</option><option value="REEMBOLSADO">Reembolsados</option><option value="OBSERVADOS">Observados</option><option value="TODOS">Todos</option>
   </select></Field>
   {!loading&&!data.rows.length&&<p className="text-sm text-white/65">No hay movimientos en este filtro.</p>}
   <div className="divide-y divide-white/10">{data.rows.map(r=><div key={r.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_auto]">
    <div className="min-w-0 space-y-1"><p className="font-semibold break-words">{r.category??'Sin categoría'} · {r.code??'Sin cuenta'}</p>
      <p className="text-sm">{METHOD_LABEL[r.method]??r.method} · {money(r.amount_minor,r.currency)} · {r.status}</p>
      <p className="text-xs text-white/65 break-words">{date.format(new Date(r.created_at))} · {r.reference?'Ref. '+r.reference:'Sin referencia'} · {r.has_image?'Con captura':'Sin captura vinculada'}</p>
      <p className="text-sm">Equiv. {money(r.usd_equiv_cents)} · Aplicado {money(r.allocated)}</p>
      {r.issue&&<p className="text-warn">{issue55[r.issue]??r.issue}</p>}
      {r.decision&&<details><summary className="cursor-pointer text-sm">Decisión · {r.decision}</summary><p className="break-words text-sm">{r.reason}</p><p className="text-xs break-all">{r.reviewed_at&&date.format(new Date(r.reviewed_at))} · Operador {r.actor}</p></details>}
    </div>
    {r.registration_id&&<button type="button" className="btn-ghost btn-sm self-start" disabled={loading} onClick={()=>open(r.registration_id!)}>Abrir cuenta</button>}
   </div>)}</div>
   <div className="flex flex-wrap items-center gap-2 text-sm"><button type="button" className="btn-ghost btn-sm" disabled={loading||page===0} onClick={()=>setPage(p=>p-1)}>Anterior</button>
     <span>{data.total?Math.min(page*50+1,data.total):0}–{Math.min((page+1)*50,data.total)} de {data.total}</span>
     <button type="button" className="btn-ghost btn-sm" disabled={loading||(page+1)*50>=data.total} onClick={()=>setPage(p=>p+1)}>Siguiente</button></div>
  </>}
 </Card>
}

function parseMinor(value: string) {
  const match = /^(\d{1,11})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1])*100 + Number((match[2] ?? '').padEnd(2,'0')) : 0;
}

type CashDetail04 = {id:string; payer:string; coverage:'individual'|'both'; hasImage:boolean};

function Capture04({db,tournament,registration,payment}:{db:SupabaseClient;tournament:string;registration:string;payment:string}){
  const [open,setOpen]=useState(false);
  const [src,setSrc]=useState('');
  const [error,setError]=useState(false);
  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    setError(false);setSrc('');
    void (async()=>{
      try {
        const {data,error}=await db.rpc('rc04_cash',{p_tournament:tournament,p_registration:registration,p_op:'image',p_data:{payment}}).abortSignal(ctrl.signal);
        if(error||!/^data:image\/(jpeg|png);base64,/.test(data?.image??''))throw new Error();
        if(!ctrl.signal.aborted)setSrc(data.image);
      }catch{if(!ctrl.signal.aborted)setError(true);}
    })();
    return ()=>ctrl.abort();
  },[db,open,tournament,registration,payment]);
  return <div className="space-y-2">
    <button type="button" className="btn-ghost min-h-11" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Ocultar captura':'Ver captura del pago'}</button>
    {open&&(error?<p role="alert">No se pudo consultar la captura.</p>:src?<img className="max-h-96 w-full rounded-xl object-contain" alt="Captura del pago registrado" src={src}/>:<p role="status">Cargando captura…</p>)}
  </div>;
}

function PairLedger({ db, tournament, account, pair, title, timeZone, revision, canPost, canConfirm, canCreateCharge, onChange, close }: {
  account?:Account03;db: SupabaseClient; tournament: string; pair: Pair; title?: string; timeZone: string; revision: number;
  canPost: boolean; canConfirm: boolean; canCreateCharge: boolean; onChange: () => void; close: () => void;
}) {
  const [initialAmount,setInitialAmount] = useState('');
  const [ledger,setLedger] = useState<Ledger>();
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [loadError,setLoadError] = useState('');
  const [feedback,setFeedback] = useState<{text:string; error:boolean}>();
  const [pendingConfirm,setPendingConfirm] = useState('');
  const [reviewReason,setReviewReason]=useState('');
  const [verified,setVerified]=useState(false);
  const partners=members(pair).sort((a,b)=>a.id.localeCompare(b.id));
  const [payer,setPayer]=useState('');
  const [coverage,setCoverage]=useState('');
  const [capture,setCapture]=useState('');
  const [captureError,setCaptureError]=useState('');
  const [reading,setReading]=useState(false);
  const [source,setSource]=useState<Proof03>();
  const [details,setDetails]=useState<CashDetail04[]>([]);
  const [detailError,setDetailError]=useState('');
  const [ready04,setReady04]=useState(false);
  const upload=useRef<HTMLInputElement>(null);
  const reportBox=useRef<HTMLFormElement>(null);
  const readId=useRef(0);
  function clearCapture(){
    readId.current++;setCapture('');setCaptureError('');setReading(false);setSource(undefined);
    if(upload.current)upload.current.value='';
  }
  async function readCapture(file?:File){
    clearCapture();
    if(!file)return;
    if(!['image/jpeg','image/png'].includes(file.type)||file.size>1000000){
      setCaptureError('Selecciona una captura JPG o PNG de hasta 1 MB.');return;
    }
    const id=readId.current;
    setReading(true);
    try{
      const url=await new Promise<string>((ok,fail)=>{
        const reader=new FileReader();reader.onload=()=>ok(String(reader.result));reader.onerror=()=>fail();reader.readAsDataURL(file);
      });
      const image=new Image();image.src=url;await image.decode();
      if(id===readId.current)setCapture(url);
    }catch{if(id===readId.current)setCaptureError('No se pudo leer la imagen. Elige otra o quítala.');}
    finally{if(id===readId.current)setReading(false);}
  }
  const [method,setMethod] = useState<CashMethod>('EFECTIVO_USD');
  const [amount,setAmount] = useState('');
  const [reference,setReference] = useState('');
  const lock = useRef(false);
  const attempt = useRef<{signature:string; id:string}|undefined>(undefined);
  const panel = useRef<HTMLElement>(null);
  const pairId = pair.id;
  useEffect(() => { panel.current?.focus(); },[]);
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setLoadError('');
    void (async () => {
      try {
        const { data,error } = await db.rpc('courts_pair_ledger',{p_tournament:tournament,p_registration:pairId}).abortSignal(request.signal);
        if (error) throw new Error(error.code==='PGRST202' || error.code==='42883' ? 'Aplica la migración 013 en Supabase para habilitar Caja por pareja.' : error.message);
        if (!request.signal.aborted) setLedger(data as Ledger);
      } catch(error) {
        if (!request.signal.aborted) setLoadError(textOf(error));
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    })();
    return () => request.abort();
  },[db,tournament,pairId,revision]);

  useEffect(()=>{
    const ctrl=new AbortController();
    void (async()=>{
      try{
        const res=await db.rpc('rc04_cash',{p_tournament:tournament,p_registration:pairId,p_op:'list'}).abortSignal(ctrl.signal);
        if(res.error||!Array.isArray(res.data))throw new Error();
        if(!ctrl.signal.aborted){setDetails(res.data);setDetailError('');setReady04(true);}
      }catch{if(!ctrl.signal.aborted)setDetailError('No se pudo verificar Caja 04. Comprueba la migración y los permisos antes de registrar pagos.');}
    })();
    return ()=>ctrl.abort();
  },[db,tournament,pairId,revision]);
  const rate = ledger?.rate ?? null;
  const disabled = busy || loading || !!loadError;
  const balance = ledger?.charges.reduce((sum,c) => sum+c.balance_usd_cents,0) ?? 0;
  const credited = ledger?.charges.reduce((sum,c) => sum+c.paid_usd_cents,0) ?? 0;
  const reserved=ledger?.payments.filter(p=>p.targeted&&p.status==='REPORTADO').reduce((sum,p)=>sum+p.usd_equiv_cents,0)??0;
  const available=Math.max(0,balance-reserved);
  const ledgerState = ledger && !loading && !loadError && ACTIVE.has(pair.status)
    ? cashState(ledger.charges.length ? {
      charged: ledger.charges.reduce((sum,c) => sum+c.amount_usd_cents,0), paid: credited, due: balance,
    } : undefined) : undefined;
  const currency = METHOD_CURRENCY[method];
  const requiresReference = REFERENCE.has(method);
  const isCash = !requiresReference;
  const minor = parseMinor(amount);
  const approx = currency==='USD' ? minor : rate ? Math.round(minor*1_000_000/rate) : 0;
  const cleanRef = requiresReference ? reference.trim() : '';
  const both=coverage==='both';
  const charged=ledger?.charges.reduce((sum,c)=>sum+c.amount_usd_cents,0)??0;
  const share=(i:number)=>Math.min(available,i===0?Math.ceil(charged/2):Math.floor(charged/2));
  function suggest(usd:number,m:CashMethod){
    const n=METHOD_CURRENCY[m]==='USD'?usd:rate?Math.round(usd*rate/1_000_000):0;
    return n>0?(n/100).toFixed(2):'';
  }
  function selectCoverage(value:string){
    setCoverage(value);
    setPayer(value==='both'?source?.payer??'':value);
    if(!source)setAmount(value?suggest(value==='both'?available:share(partners.findIndex(p=>p.id===value)),method):'');
  }
  const validPayment = ready04 && !reading && !captureError && !detailError && !!coverage && partners.some(p=>p.id===payer)
    && (both?partners.length===2:coverage===payer) && (!source||source.payer===payer) && Number.isSafeInteger(minor) && minor > 0 && minor <= 1_000_000_000_000
    && approx > 0 && approx <= available && !!payer && (!requiresReference || !!cleanRef);
  const date = new Intl.DateTimeFormat('es-VE',{timeZone,dateStyle:'short',timeStyle:'short'});

  async function act(rpc: string, params: Record<string,unknown>, success: string) {
    if (disabled || lock.current) return false;
    lock.current=true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const {error} = await db.rpc(rpc,{p_tournament:tournament,...params});
      if (error) throw new Error(rpc==='rc04_cash' && ['PGRST202','42883'].includes(error.code) ? 'Verifica la instalación del SQL de Caja 04.' : rpc==='courts_create_initial_pair_charge' && ['PGRST202','42883'].includes(error.code)
        ? 'Aplica la migración 018 para crear el cargo inicial.' : error.message);
      setFeedback({text:success,error:false});
      return true;
    } catch(error) {
      setFeedback({text:textOf(error),error:true});
      return false;
    } finally {
      setLoading(true);
      onChange();
      setBusy(false);
      lock.current=false;
    }
  }
  async function report(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPost || !ACTIVE.has(pair.status) || !validPayment || disabled || lock.current) return;
    const signature=JSON.stringify([pairId,payer,coverage,method,minor,cleanRef,source?.id,capture,currency==='VES'?rate:null]);
    if (attempt.current?.signature!==signature) attempt.current={signature,id:crypto.randomUUID()};
    if (await act('rc04_cash',{
      p_registration:pairId,p_op:'report',p_data:{payer,coverage:both?'both':'individual',method,amount:minor,
        reference:cleanRef||null,request:attempt.current.id,rate:currency==='VES'?rate:null,image:capture||null,proof:source?.id??null},
    },isCash ? 'Efectivo registrado y acreditado al saldo de la pareja.' : 'Pago reportado. El saldo se acredita al confirmar.')) {
      clearCapture();setCoverage('');setPayer('');
      setAmount('');
      setReference('');
      attempt.current=undefined;
    }
  }

  const initialCents = parseMinor(initialAmount);
  const validInitialCharge = Number.isSafeInteger(initialCents) && initialCents > 0 && initialCents <= 1_000_000_000_000;
  const canAddInitialCharge = canCreateCharge && pair.status==='CONFIRMADA_SIN_PAGO'
    && members(pair).length>0 && ledger?.charges.length===0;

  async function createInitialCharge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canAddInitialCharge || !validInitialCharge || disabled) return;
    if (await act('courts_create_initial_pair_charge',{
      p_registration:pairId,p_amount_usd_cents:initialCents,
    },'Cargo creado. Ya puedes registrar el pago.')) setInitialAmount('');
  }

  return <section ref={panel} tabIndex={-1} className="scroll-mt-28">
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="h-display min-w-0 break-words text-lg">{partners.map(personName).join(" / ") || pair.code}</h3>
            {ledgerState && <CashBadge state={ledgerState} />}
          </div>
          <p className="text-sm text-white/65">{title} · {pair.code}{!ACTIVE.has(pair.status) && ` · ${REG_LABEL[pair.status]}`}</p>
        </div>
        <button type="button" className="btn-ghost btn-sm" onClick={close} disabled={busy}>Cerrar cuenta</button>
      </div>
      {loading && <p role="status" className="text-white/65">Actualizando cuenta…</p>}
      {loadError && <p role="alert" className="text-bad">{loadError}</p>}
      {feedback && <p role={feedback.error?'alert':'status'} className={feedback.error?'text-bad':'text-lime'}>{feedback.text}</p>}
      {ledger && <>
        {ledger.charges.length ? <div className="space-y-2">
          <p className="font-semibold">Saldo {money(balance)}</p>
          {reserved>0&&<div className="rounded-xl border border-amber-400/30 p-3 text-sm">
            <p className="text-warn">Reportado, sin acreditar · {money(reserved)}</p>
            <p>Disponible para nuevos reportes · <strong>{money(available)}</strong></p>
            <p className="text-white/65">Los reportes reservan saldo pero no cuentan como pago. Concilia los pendientes antes de registrar otro cobro.</p>
          </div>}
          <ul className="divide-y divide-white/10">{ledger.charges.map(charge => <li key={charge.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
            <span>{charge.concept}</span><span className="text-white/65">Cargo {money(charge.amount_usd_cents)} · Acreditado {money(charge.paid_usd_cents)}</span>
          </li>)}</ul>
        </div> : <p className="text-white/65">Esta pareja no tiene cargos registrados.</p>}
        {canAddInitialCharge && <form onSubmit={createInitialCharge} className="space-y-3 rounded-xl border border-white/10 p-3">
          <h4 className="font-semibold">Cargo inicial de inscripción</h4>
          <Field label="Importe total de la pareja en USD">
            <input className="input" inputMode="decimal" required value={initialAmount} disabled={disabled}
              onChange={event=>setInitialAmount(event.target.value)} />
          </Field>
          <button type="submit" className="btn-ghost btn-sm" disabled={disabled || !validInitialCharge}>Crear cargo</button>
        </form>}
        {account&&<AccountPanel03 db={db} tournament={tournament} account={account} zone={timeZone} desk refresh={onChange}
          prefill={!canPost||disabled||!ACTIVE.has(pair.status)?undefined:p=>{
            if(ledger.payments.some(y=>y.status!=='RECHAZADO'&&y.reference?.trim().toUpperCase()===p.reference.trim().toUpperCase())){
              setFeedback({error:true,text:'La referencia ya figura en Caja. Revisa el pago existente.'});return;
            }
            clearCapture();setSource(p);setCoverage('');setPayer(p.payer);
            reportBox.current?.scrollIntoView({block:'center'});
            setMethod(p.method==='BINANCE'?'OTRO':p.method);setAmount((p.amount/100).toFixed(2));setReference(p.reference);
            setFeedback({error:false,text:'Comprobante vinculado. Selecciona a quién cubre antes de reportar.'});
          }}/>}
        {detailError&&<p role="alert" className="text-warn">{detailError}</p>}
        {canPost && ACTIVE.has(pair.status) && balance>0 && <form ref={reportBox} onSubmit={report} className="space-y-3 rounded-xl border border-white/10 p-3">
          <h4 className="font-semibold">Registrar un pago</h4>
          <fieldset disabled={disabled} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <fieldset className="min-w-0 sm:col-span-2">
              <legend className="mb-2 text-sm font-semibold">Pagador · ¿a quién cubre este pago?</legend>
              <div className="grid min-w-0 gap-2 md:grid-cols-3">
                {[...partners.map((p,i)=>({value:p.id,label:'Pago partner '+(i+1),name:personName(p),amount:share(i)})),
                  ...(partners.length===2?[{value:'both',label:'Pago de ambos',name:'Disponible sin reservar',amount:available}]:[])].map(item=>
                  <label key={item.value} className={'grid min-w-0 cursor-pointer gap-1 rounded-2xl border p-3 focus-within:ring-2 focus-within:ring-lime '+(coverage===item.value?'border-lime bg-lime/10':'border-white/20 bg-white/5')+(source&&item.value!==source.payer&&item.value!=='both'?' opacity-40':'')}>
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      <input type="radio" name="coverage" required value={item.value} checked={coverage===item.value} disabled={!!source&&item.value!==source.payer&&item.value!=='both'} className="accent-lime" onChange={()=>selectCoverage(item.value)}/>
                      {item.label}
                    </span>
                    <span className="break-words text-sm text-white/75">{item.name}</span>
                    <strong className="text-lime tabular-nums">{money(item.amount)}</strong>
                  </label>)}
              </div>
              <p className="mt-2 text-xs text-white/70">Importes sugeridos según el cargo y el saldo. Puedes editar el monto. Cada operación se aplica una vez a la cuenta de la pareja.</p>
            </fieldset>
            {both&&<Field label="¿Quién realizó el pago?"><select className="input" required value={payer} disabled={!!source} onChange={e=>setPayer(e.target.value)}>
              <option value="">Selecciona al pagador</option>{partners.map(p=><option key={p.id} value={p.id}>{personName(p)}</option>)}
            </select></Field>}
            <Field label="Método"><select className="input" value={method} disabled={!!source} onChange={event=>{
              const m=event.target.value as CashMethod;setMethod(m);setReference('');
              setAmount(coverage?suggest(both?balance:share(partners.findIndex(p=>p.id===coverage)),m):'');
            }}>
              {METHODS.map(item => <option key={item} value={item}>{item==='OTRO'?'Binance · Otro USD':METHOD_LABEL[item]}</option>)}
            </select></Field>
            <Field label={`Monto en ${currency==='VES'?'bolívares':'USD'}`}><input className="input" inputMode="decimal" required readOnly={!!source} value={amount} onChange={event => setAmount(event.target.value)} /></Field>
            {requiresReference && <Field label="Referencia"><input className="input" maxLength={80} required readOnly={!!source}
              value={reference} onChange={event => setReference(event.target.value)} /></Field>}
            <div className="min-w-0 space-y-2 rounded-2xl border border-dashed border-white/25 bg-white/5 p-3 sm:col-span-2">
              {source?<p className="break-words text-sm text-lime">Captura del jugador vinculada · {source.name} · Ref. {source.reference}</p>:<>
                <label className="block text-sm font-semibold">Subir captura de pago <span className="font-normal text-white/70">· Opcional</span>
                  <input type="file" ref={upload} className="input mt-2 min-h-11 min-w-0 max-w-full file:mr-3 file:rounded-full file:border-0 file:bg-lime file:px-3 file:py-1 file:text-ink"
                    accept="image/jpeg,image/png" onChange={e=>void readCapture(e.currentTarget.files?.[0])}/>
                </label>
                <p className="text-xs text-white/70">JPG o PNG · Máximo 1 MB</p>
              </>}
              {reading&&<p role="status">Comprobando imagen…</p>}
              {captureError&&<p role="alert" className="text-warn">{captureError}</p>}
              {capture&&<img className="max-h-60 w-full rounded-xl object-contain" src={capture} alt="Vista previa de la captura de pago"/>}
              {(capture||source||captureError||reading)&&<button type="button" className="btn-ghost min-h-11" onClick={()=>{
                if(source){setAmount('');setReference('');setPayer('');setCoverage('');}
                clearCapture();
              }}>{source?'Desvincular y limpiar':'Quitar captura'}</button>}
            </div>
          </fieldset>
          {method==='OTRO'&&<p className="text-sm text-warn">Binance se reporta como Otro USD con referencia. Si Caja no admite el método, conserva el comprobante para revisión.</p>}
          {currency==='VES' && <p className="text-sm text-white/65">{rate ? `Tasa ${(rate/1_000_000).toLocaleString('es-VE')} Bs./USD · Equivalente estimado ${money(approx)}` : 'Falta configurar una tasa vigente de bolívares.'}</p>}
          {approx>available && <p className="text-sm text-warn">El importe supera el saldo disponible después de los reportes pendientes.</p>}
          {isCash && <p className="text-sm text-white/75">El efectivo se acredita de inmediato al saldo de la pareja.</p>}
          <button type="submit" className="btn-lime btn-sm min-h-11 w-full sm:w-auto" disabled={disabled || !validPayment}>
            {isCash ? 'Registrar efectivo' : 'Reportar pago'}
          </button>
        </form>}
        <div className="space-y-2">
          <h4 className="font-semibold">Pagos de pareja</h4>
          {!ledger.payments.length && <p className="text-sm text-white/65">Aún no hay pagos vinculados.</p>}
          {credited===0 && ledger.payments.some(payment => payment.status==='CONFIRMADO') &&
            <p className="text-sm text-warn">Hay un pago confirmado visible. Revisa su acreditación a esta pareja.</p>}
          <ul className="divide-y divide-white/10">{ledger.payments.map(payment => {
            const detail=details.find(d=>d.id===payment.id);
            const index=partners.findIndex(p=>p.id===detail?.payer);
            return <li key={payment.id} className="space-y-2 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p>{METHOD_LABEL[payment.method] ?? payment.method} · {money(payment.amount_minor,payment.currency)}</p>
                <p className="break-words text-xs text-white/65">{date.format(new Date(payment.created_at))}{payment.reference && ` · Ref. ${payment.reference}`}</p></div>
              <Chip tone={payment.status==='CONFIRMADO'?'ok':payment.status==='REPORTADO'?'warn':'mute'}>
                {payment.status==='REPORTADO' ? 'Por confirmar' : payment.status}
              </Chip>
            </div>
            {detail&&<p className="text-sm text-white/80">{detail.coverage==='both'?'Pago de ambos':index>=0?'Pago partner '+(index+1):'Pago individual'} · {index>=0?personName(partners[index]):'Pagador histórico'}</p>}
            {detail?.hasImage&&<Capture04 db={db} registration={pairId} tournament={tournament} payment={payment.id}/>}
            {canConfirm && payment.targeted && payment.status==='REPORTADO' && REFERENCE.has(payment.method) && (
              pendingConfirm===payment.id ? <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-white/65">Acreditar {money(payment.usd_equiv_cents)} a esta pareja</span>
                <div className="basis-full space-y-3 rounded-xl border border-white/15 p-3">
                  <p className="text-sm">{detail?.hasImage?'Abre la captura y compárala con el movimiento bancario.':'Sin captura vinculada. Verifica directamente el movimiento en la cuenta receptora.'} Una captura por sí sola no demuestra el abono.</p>
                  <Field label="Motivo / constancia de revisión"><textarea className="input" rows={3} minLength={8} maxLength={500}
                    value={reviewReason} disabled={disabled} onChange={e=>{setReviewReason(e.target.value);setVerified(false);}}
                    placeholder="Movimiento localizado, fecha o motivo de devolución (sin datos sensibles)"/></Field>
                  <label className="flex gap-2 items-start text-sm"><input type="checkbox" className="mt-1 accent-lime" disabled={disabled}
                    checked={verified} onChange={e=>setVerified(e.target.checked)}/>Verifiqué el abono real, moneda, importe y referencia en la cuenta receptora.</label>
                  <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-lime btn-sm" disabled={disabled||!verified||reviewReason.trim().length<8||payment.usd_equiv_cents>balance}
                    onClick={()=>void act('rc055_decide',{p_payment:payment.id,p_decision:'CONFIRMAR',p_reason:reviewReason.trim(),p_verified:true},'Pago conciliado y acreditado.').then(saved=>{if(saved)setPendingConfirm('');})}>Confirmar y acreditar</button>
                  <button type="button" className="btn-ghost btn-sm text-bad" disabled={disabled||reviewReason.trim().length<8}
                    onClick={()=>{if(window.confirm('¿Devolver el reporte sin acreditar dinero? Si existe una transferencia real, no la devuelvas desde aquí: coordina el reintegro por separado.'))void act('rc055_decide',{p_payment:payment.id,p_decision:'DEVOLVER',p_reason:reviewReason.trim(),p_verified:false},'Reporte devuelto. Reserva liberada.').then(saved=>{if(saved)setPendingConfirm('');});}}>Devolver reporte</button>
                  <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={()=>setPendingConfirm('')}>Volver</button>
                  </div>
                </div>
              </div> : <button type="button" className="btn-ghost btn-sm" disabled={disabled} onClick={() => {setPendingConfirm(payment.id);setReviewReason('');setVerified(false);}}>Conciliar comprobante</button>
            )}
          </li>;})}</ul>
        </div>
      </>}
    </Card>
  </section>;
}


type Slot03={start:string;end:string;courts:string[]};
type Proof03={id:string;name:string;payer:string;method:'PAGO_MOVIL'|'TRANSFERENCIA'|'ZELLE'|'BINANCE';amount:number;reference:string;status:string};
type Account03={id:string;names:string;category:string;state:string;registration:string|null;regState:string|null;code:string|null;fee:number;paid:number;
  blocked:(Omit<Slot03,'courts'>&{mine:boolean;name:string})[]; proofs:Proof03[]};
type Context03={db:SupabaseClient;tournament:string};
const methods03={ZELLE:'Zelle',PAGO_MOVIL:'Pago Móvil',TRANSFERENCIA:'Transferencia',BINANCE:'Binance'};
const currency03=(m:Proof03['method'])=>m==='ZELLE'||m==='BINANCE'?'USD':'VES';
async function entry03(ctx:Context03,op:string,values:Record<string,unknown>={},signal?:AbortSignal) {
  const req=op==='lookup'
    ?ctx.db.rpc('rc053_lookup',{p_t:ctx.tournament,p_c:values.category,p_doc:values.doc})
    :ctx.db.rpc('rc03_entry',{p_t:ctx.tournament,p_op:op,p_data:values});
  const {data,error}=await (signal?req.abortSignal(signal):req);
  if(error||!data)throw new Error(error?.code==='P0001'?error.message:error?.code==='PGRST202'?(op==='lookup'?'Falta activar la verificación deportiva 05.3.':'Falta instalar Inscripciones 03 en Supabase.'):'No se pudo completar la consulta. Actualiza y verifica el estado.');
  if(data.warning)throw new Error(data.warning);
  return data;
}
function useAccounts03(db:SupabaseClient,tournament:string,desk:boolean,active:boolean,version:number){
  const [items,setItems]=useState<Account03[]>([]);
  const [zone,setZone]=useState('America/Caracas');
  const [problem,setProblem]=useState('');
  useEffect(()=>{
    if(!active)return;
    const ctrl=new AbortController();
    let timer:number, loading=false;
    async function read(){
      if(loading||ctrl.signal.aborted)return;
      window.clearTimeout(timer);
      loading=true;
      try{
        if(!document.hidden){
          const data=await entry03({db,tournament},desk?'desk':'mine',{},ctrl.signal);
          if(!ctrl.signal.aborted){setItems(data.items);setZone(data.tz);setProblem('');}
        }
      }catch(e){if(!ctrl.signal.aborted)setProblem(textOf(e));}
      finally{loading=false;if(!ctrl.signal.aborted)timer=window.setTimeout(read,30000);}
    }
    void read();document.addEventListener('visibilitychange',read);
    return ()=>{ctrl.abort();window.clearTimeout(timer);document.removeEventListener('visibilitychange',read);};
  },[db,tournament,desk,active,version]);
  return {items,zone,problem};
}
function format03(s:string,tz:string,day=true){
  return new Intl.DateTimeFormat('es-VE',{timeZone:tz,...(day?{day:'numeric',month:'short'} as const:{}),hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(s));
}
function Grid03({slots,zone,chosen,change}:{slots:Slot03[];zone:string;chosen:string[];change:(a:string[])=>void}){
  const byDay=new Map<string,Slot03[]>();
  for(const slot of slots){
    const d=new Intl.DateTimeFormat('es-VE',{timeZone:zone,dateStyle:'full'}).format(new Date(slot.start));
    if(!byDay.has(d))byDay.set(d,[]);
    byDay.get(d)!.push(slot);
  }
  return <div className="space-y-2 rounded-2xl border border-white/15 p-3">
    <h4 className="font-semibold">Mi disponibilidad · {chosen.length} franjas marcadas</h4>
    <p className="text-sm text-white/75">Marca solo cuando <strong>no puedes jugar</strong>. Hora de sede · {zone}. Horarios orientativos, sujetos a programación.</p>
    {!slots.length&&<p className="text-sm text-warn">Sin turnos disponibles en la agenda operativa.</p>}
    {[...byDay].map(([day,turns],i)=><details key={day} open={i===0} className="rounded-xl bg-white/5 p-2">
      <summary className="cursor-pointer py-2 text-sm">{day} · {turns.filter(x=>chosen.includes(x.start)).length} bloqueadas</summary>
      <div className="grid gap-2 sm:grid-cols-2">{turns.map(x=>{
        const selected=chosen.includes(x.start);
        return <button type="button" key={x.start} aria-pressed={selected} className={'min-h-12 rounded-xl border p-2 text-left text-sm '+(selected?'border-bad bg-bad/15':'border-white/20')}
          onClick={()=>change(selected?chosen.filter(v=>v!==x.start):[...chosen,x.start])}>
          <strong>{format03(x.start,zone,false)} – {format03(x.end,zone,false)} {selected&&'· No puedo'}</strong>
          <span className="block text-xs text-white/75">{x.courts.join(' · ')}</span>
        </button>;
      })}</div>
    </details>)}
    {!!chosen.length&&<button type="button" className="btn-ghost" onClick={()=>change([])}>Limpiar selección</button>}
  </div>;
}
type Plan52={pair:string;method:Proof03['method'];amount:number};
type Review53={source:'OPEN'|'FVP'|'RAYOCERO';ok:boolean;level?:string;points?:number;reason?:string;pending?:boolean;asof?:string};
type Eligibility53={me:Review53;partner:Review53;total:number|null};
function Summary53({review:r}:{review:Eligibility53}){
  if(r.me.source==='OPEN')return <p className="mt-3 text-sm text-white/80">Categoría sin filtro adicional de nivel. Se mantienen las reglas del torneo.</p>;
  return <div className="space-y-2 border-y border-white/15 py-3 my-3 text-sm">
    <b>Elegibilidad · {r.me.source==='FVP'?'FVP':'Rayocero'}</b>
    {[r.me,r.partner].map((p,i)=><div key={i} className="flex flex-wrap justify-between gap-1">
      <span>{i?'Compañero':'Tú'}{p.level?' · '+p.level:''}</span>
      <strong className={p.ok?'text-lime':'text-warn'}>{p.ok?p.points+' pts':p.reason}</strong>
      {p.asof&&<small className="basis-full text-white/70">Verificación del {new Date(p.asof).toLocaleDateString('es-VE',{timeZone:'America/Caracas'})}</small>}
    </div>)}
    {r.total!==null&&<p className="font-semibold">Puntos de siembra de la pareja · {r.total}</p>}
    {(r.me.pending||r.partner.pending)&&<p className="text-warn">Regularicen la solvencia FVP de la pareja antes de salir a cancha. Es independiente del pago del torneo.</p>}
    {(!r.me.ok||!r.partner.ok)&&<p>Revisa la categoría o solicita a Dirección que verifique el nivel.</p>}
  </div>;
}
function Direct03({db,tournament,category,fee,done,existing,eventName,categoryName}:Context03 & {category:string;fee:number;eventName?:string;categoryName?:string;done:(msg:string,plan?:Plan52)=>void;existing?:Account03}){
  const [doc,setDoc]=useState('');
  const [lookupError,setLookupError]=useState('');
  const [searching,setSearching]=useState(false);
  const [slotError,setSlotError]=useState('');
  const current=useRef<AbortController>();
  const clean=doc.toUpperCase().replace(/[.\s\u2010-\u2014\u2212-]/gu,'');
  const valid=/^[VE]?[0-9]{7,8}$/.test(clean);
  const [partner,setPartner]=useState<{name:string;tail:string;key:string;sportReview:Eligibility53}>();
  const eligible=partner?.sportReview?.me?.ok===true&&partner.sportReview.partner?.ok===true;
  const [grid,setGrid]=useState<{slots:Slot03[];tz:string}>();
  const [chosen,choose]=useState<string[]>(existing?.blocked.filter(b=>b.mine).map(b=>b.start)??[]);
  const [consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    entry03({db,tournament},'slots',{category},ctrl.signal).then(g=>{
      if(!ctrl.signal.aborted){
        const canonical=chosen.map(old=>g.slots.find((x:Slot03)=>Date.parse(x.start)===Date.parse(old))?.start??old);
        choose([...new Set<string>(canonical)]);
        setGrid(g);
        if(chosen.some(d=>!g.slots.some((x:Slot03)=>Date.parse(x.start)===Date.parse(d))))setSlotError('Hay horarios que ya no están disponibles. Limpia la selección y revisa los nuevos turnos.');
      }
    }).catch(e=>{if(!ctrl.signal.aborted)setSlotError(textOf(e));});
    return ()=>ctrl.abort();
  },[db,tournament,category,retry]);
  async function lookup(){
    if(current.current || busy || existing)return;
    setPartner(undefined);setConsent(false);setError('');setLookupError('');
    if(!valid){setLookupError('Escribe los 7 u 8 dígitos de la cédula. Puedes incluir V o E, puntos, espacios y guiones.');return;}
    const ctrl=new AbortController();
    current.current=ctrl;
    setSearching(true);
    try{
      const found=await entry03({db,tournament},'lookup',{category,doc:clean},ctrl.signal);
      if(!found.name||!found.key||!found.sportReview?.me||!found.sportReview?.partner)throw new Error('No se pudo verificar el perfil. Reintenta la búsqueda.');
      if(!ctrl.signal.aborted)setPartner(found);
    }catch(e){if(!ctrl.signal.aborted)setLookupError(textOf(e));}
    finally{if(current.current===ctrl){current.current=undefined;setSearching(false);}}
  }
  const timer=useRef<number>();
  useEffect(()=>{
    if(!existing && /^[VE]?[0-9]{8}$/.test(clean)){
      timer.current=window.setTimeout(()=>void lookup(),650);
    }
    return ()=>{window.clearTimeout(timer.current);current.current?.abort();current.current=undefined;};
  },[doc,category,tournament]);
  function manual(){
    window.clearTimeout(timer.current);
    void lookup();
  }
  async function send(op:'hours'|'enroll'){
    if(sending.current||!grid||slotError||busy||searching||(op==='enroll'&&(!partner||!eligible||!consent||!valid)))return;
    setBusy(true);setError('');
    try{
      sending.current=true;
      const response=await entry03({db,tournament},op,{category,doc:clean,fee,key:partner?.key,consent,pair:existing?.id,blocked:chosen});
      if(!response.done||!response.pair)throw new Error('Actualiza las solicitudes antes de volver a enviar.');
      done(existing?'Disponibilidad guardada.':'Solicitud enviada a revisión. '+(fee?'Puedes reportar tu pago en la cuenta provisional.':''),
        existing||!fee?undefined:{pair:response.pair,method,amount:firstAmount});
    }catch(e){setError(textOf(e));}finally{sending.current=false;setBusy(false);}
  }
  const [stage,setStage]=useState<2|3|4|5>(existing?3:2);
  const [split,setSplit]=useState(false);
  const [method,setMethod]=useState<Proof03['method']>('ZELLE');
  const sending=useRef(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const next=(step:2|3|4|5)=>{
    setError('');
    setStage(step);
    requestAnimationFrame(()=>{
      heading.current?.focus({preventScroll:true});
      heading.current?.scrollIntoView?.({block:'start'});
    });
  };
  const firstAmount=split?Math.ceil(fee/2):fee;
  const steps=['Categoría','Compañero','Horarios','Pago','Revisión'];
  const canContinue=!!grid && !slotError && !searching;
  return <fieldset disabled={busy} className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
    {!existing && <div className="space-y-3 rounded-2xl border border-white/15 bg-white/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-lime">
        <span>Paso {stage} de 5</span><span>{money(fee)} por pareja</span>
      </div>
      <div className="flex gap-1.5" aria-hidden>{steps.map((label,index)=>
        <span key={label} className={'h-1.5 flex-1 rounded-full '+(index<stage?'bg-lime':'bg-white/15')}/>)}</div>
      <h3 ref={heading} tabIndex={-1} className="scroll-mt-28 text-xl font-bold tracking-tight outline-none">{steps[stage-1]}</h3>
    </div>}
    {!existing&&stage===2&&<>
      <Field label="Cédula de tu compañero"><input className="input min-h-12 text-base" placeholder="V-12.345.678" autoComplete="off" autoCapitalize="characters" value={doc}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();manual();}}}
        onChange={e=>{current.current?.abort();current.current=undefined;setSearching(false);setDoc(e.target.value.toUpperCase());setPartner(undefined);setConsent(false);setLookupError('');setError('');}}/></Field>
      <p className="text-sm text-white/75">Puedes incluir V o E, puntos y guiones. Con ocho dígitos buscamos automáticamente. Con siete, pulsa Buscar compañero.</p>
      <button type="button" className="btn-ghost min-h-12" disabled={!doc.trim()||searching} onClick={manual}>{searching?'Buscando…':'Buscar compañero'}</button>
      {lookupError&&<p role="alert" className="text-warn">{lookupError}</p>}
      {partner&&<div role="status" className="rounded-2xl border border-lime/40 bg-lime/5 p-4">
        <strong className="flex items-center gap-2 text-lime"><Check size={17} aria-hidden/>{partner.name}</strong>
        <p className="text-sm">Perfil activo · Documento •••{partner.tail}</p>
        <Summary53 review={partner.sportReview}/>
        <label className="mt-3 flex min-h-12 items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 shrink-0 accent-lime" disabled={!eligible} checked={consent} onChange={e=>setConsent(e.target.checked)}/> Mi compañero me autorizó a inscribir la pareja.</label>
      </div>}
    </>}
    {stage===3&&<>
      {!grid&&!slotError&&<p role="status">Consultando las canchas de la sede…</p>}
      {grid&&<Grid03 slots={grid.slots} zone={grid.tz} chosen={chosen} change={a=>{
        choose(a);
        if(!a.length)setSlotError('');
      }}/>}
      <p className="text-sm text-white/75">Tu compañero puede marcar sus propias restricciones desde su cuenta. Cada jugador conserva su selección.</p>
    </>}
    {stage===4&&fee>0&&<>
      <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Forma de pago">
        {[false,true].map(half=><button key={String(half)} type="button" aria-pressed={split===half}
          className={'min-h-20 rounded-2xl border p-4 text-left '+(split===half?'border-lime bg-lime/10':'border-white/20')}
          onClick={()=>setSplit(half)}>
          <strong className="block">{half?'Cada uno paga su parte':'Pago por ambos'}</strong>
          <span className="text-sm">{half?money(Math.ceil(fee/2))+' + '+money(Math.floor(fee/2)):money(fee)}</span>
        </button>)}
      </div>
      <Field label="Método previsto"><select className="input min-h-12 text-base" value={method} onChange={e=>setMethod(e.target.value as Proof03['method'])}>
        {Object.entries(methods03).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></Field>
      <p className="text-sm text-white/75">Esta selección prepara el formulario de comprobante en esta sesión. Podrás cambiarla después. No se mueve dinero.</p>
    </>}
    {stage===5&&partner&&grid&&<section className="space-y-3 rounded-2xl border border-white/15 p-4">
      <Summary53 review={partner.sportReview}/>
      <h4 className="text-lg font-semibold">Confirma tu solicitud</h4>
      <dl className="grid gap-3 text-sm">
        {([['Torneo',eventName],['Categoría',categoryName],['Compañero',partner.name],['Mis franjas bloqueadas',String(chosen.length)],
          ['Total de pareja',money(fee)],...(fee?[['Pago previsto',methods03[method]+' · '+(split?'Por separado':'Por ambos')],['Mi importe previsto',money(firstAmount)]]:[])]).map(([label,value])=>
          <div key={label} className="flex flex-wrap justify-between gap-2 border-b border-white/10 pb-2"><dt className="text-white/70">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
      </dl>
      {chosen.length>0&&<ul className="text-sm">{chosen.map(start=><li key={start}>{format03(start,grid.tz)}</li>)}</ul>}
      <p className="text-sm text-white/75">La organización revisará la pareja. El cupo y el cargo se formalizan al aprobar la inscripción con plaza disponible.</p>
    </section>}
    {error&&<p role="alert" className="text-warn">{error}</p>}
    {stage>=3&&slotError&&<p role="alert" className="text-warn">{slotError}</p>}
    {stage>=3&&(slotError||/disponibilidad|franjas/i.test(error))&&<button type="button" className="btn-ghost" onClick={()=>{next(3);setSlotError('');setGrid(undefined);setRetry(n=>n+1);}}>Actualizar horas</button>}
    <div className="flex flex-wrap gap-2">
      {!existing&&stage>2&&<button type="button" className="btn-ghost min-h-12" onClick={()=>next(stage===5?(fee?4:3):stage===4?3:2)}>Atrás</button>}
      {existing||stage===5?<button type="button" className="btn-lime min-h-12 flex-1" disabled={!canContinue||(!existing&&(!partner||!eligible||!consent))} onClick={()=>void send(existing?'hours':'enroll')}>
        {busy?'Guardando…':existing?'Guardar mi disponibilidad':'Enviar solicitud'}
      </button>:<button type="button" className="btn-lime min-h-12 flex-1"
        disabled={stage===2?(!valid||searching||!partner||!eligible||!consent):!canContinue}
        onClick={()=>next(stage===2?3:stage===3&&fee?4:5)}>
        {stage===2?'Elegir horarios':stage===3&&fee?'Preparar pago':'Revisar solicitud'}
      </button>}
    </div>
  </fieldset>;
}
function AccountPanel03({db,tournament,account:x,zone,desk,refresh,prefill,plan}:Context03 & {plan?:Plan52;account:Account03;zone:string;desk:boolean;refresh:()=>void;prefill?:(p:Proof03)=>void}){
  const [method,setMethod]=useState<Proof03['method']>(plan?.method??'ZELLE');
  const [amount,setAmount]=useState(()=>plan&&currency03(plan.method)==='USD'&&!x.paid&&!x.proofs.length?(Math.min(x.fee,plan.amount)/100).toFixed(2):'');
  const [ref,setRef]=useState('');
  const [file,setFile]=useState<File>();
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [preview,setPreview]=useState<{id:string;url:string}>();
  const [key,setKey]=useState(0);
  const due=Math.max(0,x.fee-x.paid);
  const canPay=x.state==='pending'||['CONFIRMADA_SIN_PAGO','PAGO_PARCIAL'].includes(x.regState??'');
  const minor=parseMinor(amount);
  async function run(op:'upload'|'image'|'decline',proof?:string){
    if(busy||op==='decline'&&!window.confirm('¿Devolver este comprobante sin acreditar dinero?'))return;
    setBusy(true);setMsg('');setPreview(undefined);
    try{
      let image:string|undefined;
      if(op==='upload'){
        if(!file||!['image/png','image/jpeg'].includes(file.type)||file.size>1000000)throw new Error('Adjunta una captura JPG o PNG de hasta 1 MB.');
        image=await new Promise<string>((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>fail(new Error('Revisa el archivo.'));r.readAsDataURL(file);});
      }
      const res=await entry03({db,tournament},op,{pair:x.id,proof,method,amount:minor,reference:ref,image});
      if(op==='image'){setPreview({id:proof!,url:res.image});return;}
      setMsg(op==='upload'?'Comprobante recibido. Caja debe validar el pago.':'Comprobante devuelto.');
      setFile(undefined);setAmount('');setRef('');setKey(v=>v+1);refresh();
    }catch(e){setMsg(textOf(e));}finally{setBusy(false);}
  }
  return <section className="min-w-0 space-y-3 rounded-2xl border border-white/15 bg-white/5 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{x.state==='pending'?'Cuenta provisional':'Estado de cuenta'}</strong>
      <Chip tone={due?'warn':'ok'}>{x.regState==='LISTA_ESPERA'?'Lista de espera':due?'Saldo pendiente':'Sin saldo'}</Chip>
    </div>
    {!prefill&&<dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">{[['Cargo',x.fee],['Acreditado',x.paid],['Saldo',due]].map(([k,v])=>
      <div key={k} className="rounded-xl bg-black/25 p-3"><dt className="text-xs text-white/70">{k}</dt>
      <dd className={'font-semibold tabular-nums '+(k==='Saldo'&&due?'text-bad':'')}>{money(Number(v))}</dd></div>)}</dl>}
    {x.state==='pending'&&<p className="text-sm text-white/70">El cargo se formaliza al aprobar la inscripción con cupo. Las capturas no reducen el saldo.</p>}
    {x.blocked.length>0&&<details><summary className="cursor-pointer py-2">Horarios no disponibles · {x.blocked.length}</summary>
      {x.blocked.map(b=><p key={b.name+b.start} className="text-sm">{b.name} · {format03(b.start,zone)} – {format03(b.end,zone,false)}</p>)}</details>}
    {x.proofs.some(p=>p.status==='En revisión'||p.status==='Reportado en Caja')&&<p className="text-sm text-warn">Hay pagos por validar. Comprueba las referencias antes de volver a pagar.</p>}
    <h4 className="font-semibold">Comprobantes · {x.proofs.length}</h4>
    {x.proofs.map(p=><div key={p.id} className="space-y-2 border-t border-white/15 pt-3 text-sm">
      <p className="break-words">{p.name} · {methods03[p.method]} · {money(p.amount,currency03(p.method))}</p>
      <p className="break-all">Ref. {p.reference} · {p.status}</p>
      {desk&&<div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className="btn-ghost" onClick={()=>preview?.id===p.id?setPreview(undefined):void run('image',p.id)}>{preview?.id===p.id?'Ocultar':'Ver captura'}</button>
        {p.status==='En revisión'&&<>
          {prefill&&due>0&&<button className="btn-lime" type="button" onClick={()=>prefill(p)}>Usar datos en Caja</button>}
          <button className="btn-ghost" type="button" disabled={busy} onClick={()=>void run('decline',p.id)}>Devolver</button>
        </>}
      </div>}
      {preview?.id===p.id&&<img src={preview.url} className="max-h-96 w-full object-contain" alt="Comprobante de pago"/>}
    </div>)}
    {!desk&&canPay&&due>0&&<details open={!!plan && !x.proofs.length} className="rounded-xl border border-white/15 p-3">
      <summary className="cursor-pointer py-2 font-semibold text-lime">Reportar mi pago</summary>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <p className="text-sm">Cada integrante puede enviar su parte. Si pagaste por ambos, envía un solo comprobante.</p>
        <Field label="Método"><select className="input" value={method} onChange={e=>{setMethod(e.target.value as Proof03['method']);setAmount('');}}>
          {Object.entries(methods03).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></Field>
        {currency03(method)==='USD'&&<div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost" onClick={()=>setAmount((due/100).toFixed(2))}>Saldo completo</button>
          <button type="button" className="btn-ghost" onClick={()=>setAmount((Math.min(due,Math.ceil(x.fee/2))/100).toFixed(2))}>Mi mitad</button>
        </div>}
        <Field label={'Monto en '+(currency03(method)==='USD'?'USD':'bolívares')}><input className="input" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></Field>
        <Field label="Referencia"><input className="input" maxLength={70} value={ref} onChange={e=>setRef(e.target.value)}/></Field>
        <Field label="Captura JPG o PNG · hasta 1 MB"><input key={key} type="file" className="input min-w-0" accept="image/jpeg,image/png" onChange={e=>setFile(e.target.files?.[0])}/></Field>
        <button className="btn-lime" type="button" disabled={!file||!minor||ref.trim().length<4||currency03(method)==='USD'&&minor>due} onClick={()=>void run('upload')}>{busy?'Enviando…':'Enviar comprobante'}</button>
      </fieldset>
    </details>}
    {msg&&<p role="status" className="text-sm text-warn">{msg}</p>}
  </section>;
}

interface EntryRequest {
  id:string; names:string; category:string; receipt:boolean;
  state:'invite'|'pending'|'accepted'|'rejected'; registration:RegStatus|null; code:string|null;
}
interface EntryData { enabled:boolean; open:boolean; active:boolean; items:EntryRequest[] }
const entryLabel={invite:'Esperando compañero',pending:'En revisión',accepted:'Procesada',rejected:'Rechazada'};
export function Enrollment({db,tournament,title,categories,admin=false,signedIn,onProfile,onChange}:{
  db:SupabaseClient;tournament:string;title:string;categories:{id:string;name:string;sport:string;price_usd_cents:number}[];
  admin?:boolean;signedIn:boolean;onProfile?:()=>void;onChange?:()=>void;
}) {
  const [plan,setPlan]=useState<Plan52>();
  const [data,setData]=useState<EntryData>();
  const [category,setCategory]=useState('');
  const [token,setToken]=useState('');
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [error,setError]=useState('');
  const [image,setImage]=useState<{id:string;src:string}>();
  const [refresh,reload]=useState(0);
  const lock=useRef(false);
  const accounts=useAccounts03(db,tournament,admin,signedIn&&(admin||!!data?.active),refresh);
  const [filter,setFilter]=useState('');
  const [withReceipt,onlyReceipt]=useState(false);
  const accountMap=new Map(accounts.items.map(x=>[x.id,x]));
  const visible=(data?.items??[]).filter(r=>!admin||((!withReceipt||r.receipt||!!accountMap.get(r.id)?.proofs.some(f=>f.status!=='Devuelto'))&&fold(r.names+' '+categories.find(c=>c.id===r.category)?.name).includes(fold(filter.trim()))));
  const options=categories.filter(c=>['PADEL','BEACH_TENNIS'].includes(c.sport));
  useEffect(()=>{
    if(!signedIn) return;
    const request=new AbortController();
    const check=()=>{if(!document.hidden&&!lock.current)void load();};
    const timer=window.setInterval(check,45000);
    document.addEventListener('visibilitychange',check);
    async function load(){
      try{
        const res=await db.rpc('rc4_enroll',{p_t:tournament,p_op:admin?'queue':'read'}).abortSignal(request.signal);
        if(res.error||!res.data) throw new Error();
        if(!request.signal.aborted){setData(res.data as EntryData);setError('');}
      }catch{if(!request.signal.aborted)setError('No pudimos consultar las inscripciones de este torneo.');}
    }
    void load();
    return ()=>{request.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',check);};
  },[signedIn,admin,tournament,db,refresh]);
  async function perform(op:string,id?:string,file?:File){
    if(lock.current) return;
    if(op==='approve'&&!window.confirm('¿Verificaste la elegibilidad de ambos y el comprobante o pago en sede? Caja controla la acreditación.')) return;
    if(['reject','cancel','disable'].includes(op)&&!window.confirm('¿Confirmas esta acción en '+title+'?'))return;
    lock.current=true;setBusy(true);setError('');setMsg('');setImage(undefined);
    try{
      let receipt:string|undefined;
      if(file){
        if(file.size>1000000||!['image/jpeg','image/png'].includes(file.type))throw new Error('Selecciona un JPG o PNG de hasta 1 MB.');
        receipt=await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('No se pudo leer la imagen.'));
          reader.readAsDataURL(file);
        });
      }
      const res=await db.rpc('rc4_enroll',{p_t:tournament,p_op:op,p_id:id??null,p_image:receipt??null,p_c:category||null});
      if(res.error)throw new Error(res.error.code==='P0001'||res.error.code==='23505'?res.error.message:'No se pudo guardar. Actualiza antes de volver a intentar.');
      if(op==='receipt'){
        if(!/^data:image\/(jpeg|png);base64,/.test(res.data?.image??''))throw new Error('Comprobante no disponible.');
        setImage({id:id!,src:res.data.image});return;
      }
      if(op==='approve'||op==='reject'){
        setMsg(op==='approve'?'Inscripción '+res.data.code+' · '+(REG_LABEL[res.data.status as RegStatus]??res.data.status):'Solicitud rechazada.');
        onChange?.();
      }else if(op==='join')setToken('');
      setData(undefined);reload(v=>v+1);
    }catch(e){setError(textOf(e));}finally{lock.current=false;setBusy(false);}
  }
  return <Card className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="h-display text-xl">{admin?'Solicitudes de inscripción':'Inscripción de parejas'} · {title}</h2>
      {signedIn&&<button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={()=>{setData(undefined);setImage(undefined);reload(v=>v+1);}}>Actualizar</button>}
    </div>
    {!signedIn&&<button className="btn-lime" type="button" onClick={onProfile}>Inicia sesión o crea tu perfil</button>}
    {error&&<p role="alert" className="text-bad">{error}</p>}
    {msg&&<p role="status">{msg}</p>}
    {signedIn&&!data&&!error&&<p role="status">Consultando solicitudes…</p>}
    {signedIn&&accounts.problem&&<p role="alert" className="text-warn">{accounts.problem}</p>}
    {signedIn&&data&&<>
      {admin?<div className="space-y-2">
        <button type="button" disabled={busy} className="btn-ghost" onClick={()=>void perform(data.enabled?'disable':'enable')}>
          {data.enabled?'Pausar inscripciones en Rayocero':'Habilitar inscripciones en Rayocero'}</button>
        <p>El estado del torneo y sus fechas también deben permitir inscripciones. Verifica la ficha federativa y solvencia por separado. Aprobar no acredita dinero.</p>
        {data.open&&<StaffPair db={db} tournament={tournament} categories={options} refresh={()=>{setMsg("Dupla enviada a revisión.");reload(v=>v+1);}}/>}
        <div className="grid grid-cols-2 gap-2"><Stat label="Por revisar" value={data.items.length}/><Stat label="Con captura" value={data.items.filter(r=>r.receipt).length}/></div>
        <Field label="Buscar por pareja o categoría"><input className="input" type="search" value={filter} onChange={e=>setFilter(e.target.value)}/></Field>
        <label className="block py-2"><input type="checkbox" checked={withReceipt} onChange={e=>onlyReceipt(e.target.checked)}/> Solo con comprobante</label>
        {!visible.length&&<p>Sin solicitudes para este filtro.</p>}
      </div>:!data.active?<button className="btn-lime" type="button" onClick={onProfile}>Completar mi perfil</button>
        :!data.open?<p>La inscripción en línea no está abierta para este torneo.</p>
        :!options.length?<p>No hay categorías de dobles configuradas.</p>:<fieldset disabled={busy} className="space-y-3">
          <Field label="Paso 1 · Categoría"><select className="input min-h-12 text-base" value={category} onChange={e=>setCategory(e.target.value)}>
            <option value="">Elige tu categoría</option>
            {options.map(c=><option key={c.id} value={c.id}>{c.name} · {c.sport==='PADEL'?'Pádel':'Beach Tennis'} · {money(c.price_usd_cents)}</option>)}
          </select></Field>
          {category&&data.items.some(r=>r.category===category&&r.state!=='rejected')&&
            <p role="status" className="text-sm text-warn">Ya tienes una solicitud para esta categoría. Consulta su estado más abajo.</p>}
          {options.some(c=>c.id===category)&&!data.items.some(r=>r.category===category&&r.state!=='rejected')&&
            <Direct03 key={category} eventName={title} categoryName={options.find(c=>c.id===category)?.name} db={db} tournament={tournament} category={category} fee={options.find(c=>c.id===category)!.price_usd_cents}
              done={(m,p)=>{setPlan(p);setMsg(m);setCategory('');reload(v=>v+1);}}/>}
          <details><summary className="min-h-12 cursor-pointer py-3 text-sm">Otra opción · usar un código de invitación</summary>
          <button className="btn-lime" type="button" disabled={!category} onClick={()=>void perform('invite')}>Invitar a mi compañero</button>
          <Field label="¿Ya recibiste una invitación?"><input className="input" placeholder="Pega el código privado" value={token} onChange={e=>setToken(e.target.value.trim())}/></Field>
          <button className="btn-ghost" type="button" disabled={!category||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)} onClick={()=>void perform('join',token)}>Aceptar y enviar la dupla</button></details>
        </fieldset>}
      {visible.map(row=>{
        const account=accountMap.get(row.id);
        return <article key={row.id} className="space-y-2 rounded-xl border border-white/20 p-3">
        <h3 className="font-semibold">{categories.find(c=>c.id===row.category)?.name} · {row.names}</h3>
        <p>{row.registration ? REG_LABEL[row.registration] : entryLabel[row.state]} {row.code}</p>
        {row.state==='invite'&&<>
          <p>Comparte este código solo con tu compañero. Debe entrar al mismo torneo y categoría con su perfil activo.</p>
          <input aria-label="Código de invitación" className="input" readOnly value={row.id} onFocus={e=>e.currentTarget.select()}/>
          <button className="btn-ghost" type="button" onClick={()=>void navigator.clipboard.writeText(row.id).then(()=>setMsg('Código copiado.')).catch(()=>setError('Selecciona y copia el código manualmente.'))}>Copiar código</button>
        </>}
        {account&&<>
          <AccountPanel03 db={db} tournament={tournament} desk={admin} plan={!admin&&plan?.pair===account.id?plan:undefined} account={account} zone={accounts.zone} refresh={()=>reload(v=>v+1)}/>
          {!admin&&data.open&&<details><summary className="cursor-pointer py-2">Actualizar mis horas no disponibles</summary>
            <Direct03 key={row.id+'-'+refresh} db={db} tournament={tournament} existing={account} category={row.category} fee={account.fee} done={m=>{setMsg(m);reload(v=>v+1);}}/>
          </details>}
        </>}
        {row.state==='pending'&&!account?.proofs.length&&<p>{row.receipt?'Comprobante anterior recibido':'Sin comprobante'}</p>}
        {!admin&&row.state==='pending'&&accounts.problem&&!row.receipt&&<Field label="Comprobante anterior · JPG o PNG hasta 1 MB"><input type="file" className="input" accept="image/png,image/jpeg" disabled={busy}
          onChange={e=>{const f=e.target.files?.[0];if(f)void perform('upload',row.id,f);e.target.value='';}}/></Field>}
        {!admin&&['invite','pending'].includes(row.state)&&<button type="button" className="btn-ghost" disabled={busy} onClick={()=>void perform('cancel',row.id)}>Cancelar solicitud</button>}
        {admin&&<div className="flex flex-wrap gap-2">
          {row.receipt&&!account?.proofs.length&&<button type="button" className="btn-ghost" disabled={busy} onClick={()=>image?.id===row.id?setImage(undefined):void perform('receipt',row.id)}>{image?.id===row.id?'Ocultar':'Ver comprobante'}</button>}
          <button type="button" className="btn-lime" disabled={busy||!data.enabled} onClick={()=>void perform('approve',row.id)}>Aprobar</button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={()=>void perform('reject',row.id)}>Rechazar</button>
        </div>}
        {image?.id===row.id&&<img className="max-h-96 max-w-full object-contain" src={image.src} alt="Comprobante de inscripción"/>}
      </article>;})}
    </>}
  </Card>;
}

type DirectoryEntry={id:string;name:string;tail:string};
function StaffPair({db,tournament,categories,refresh}:{
  db:SupabaseClient;tournament:string;categories:{id:string;name:string;sport:string}[];refresh:()=>void;
}){
  const [category,setCategory]=useState('');
  const [query,setQuery]=useState('');
  const [people,setPeople]=useState<DirectoryEntry[]>([]);
  const [chosen,setChosen]=useState<DirectoryEntry[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function execute(send:boolean){
    if(busy)return;
    setBusy(true);setError('');
    try{
      if(send){
        const r=await db.rpc('rc4_enroll',{p_t:tournament,p_op:'staff',p_c:category,p_id:chosen[0]?.id,p_partner:chosen[1]?.id});
        if(r.error)throw new Error(r.error.code==='P0001'?r.error.message:'No se pudo enviar la solicitud.');
        setChosen([]);setPeople([]);setQuery('');refresh();
      }else{
        setPeople([]);
        const r=await db.rpc('rc4_directory',{p_t:tournament,p_query:query.trim()});
        if(r.error)throw new Error('No se pudo consultar el directorio.');
        if(!r.data?.length)setError('Sin perfiles activos para esta búsqueda.');
        setPeople(r.data??[]);
      }
    }catch(e){setError(textOf(e));}finally{setBusy(false);}
  }
  return <details className="rounded-xl border border-white/20 p-3">
    <summary className="cursor-pointer font-semibold">Inscribir desde perfiles activos</summary>
    <fieldset className="mt-3 space-y-3" disabled={busy}>
      <Field label="Categoría"><select className="input" value={category} onChange={e=>setCategory(e.target.value)}>
        <option value="">Elige una categoría</option>
        {categories.map(c=><option key={c.id} value={c.id}>{c.name} · {c.sport}</option>)}
      </select></Field>
      {chosen.map(x=><button key={x.id} type="button" className="btn-ghost" onClick={()=>setChosen(prev=>prev.filter(y=>y.id!==x.id))}>{x.name} · •••{x.tail} · Quitar</button>)}
      {chosen.length<2&&<>
        <Field label="Nombre, documento o teléfono"><input className="input" maxLength={80} type="search" autoComplete="off" value={query} onChange={e=>{setQuery(e.target.value);setPeople([]);}}/></Field>
        <button className="btn-ghost" type="button" disabled={query.trim().length<3} onClick={()=>void execute(false)}>Buscar jugador</button>
        <ul>{people.map(x=><li key={x.id}><button type="button" className="btn-ghost btn-sm" disabled={chosen.some(y=>y.id===x.id)}
          onClick={()=>{setChosen(prev=>[...prev,x]);setPeople([]);setQuery('');}}>{x.name} · •••{x.tail} · Añadir</button></li>)}</ul>
      </>}
      <button type="button" className="btn-lime" disabled={!category||chosen.length!==2} onClick={()=>void execute(true)}>Enviar a revisión</button>
      {error&&<p role="alert">{error}</p>}
    </fieldset>
  </details>;
}

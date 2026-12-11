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
const METHODS = ['EFECTIVO_USD','EFECTIVO_VES','PAGO_MOVIL','TRANSFERENCIA','ZELLE'] as const;
type CashMethod = typeof METHODS[number];
const REFERENCE = new Set<Method>(['PAGO_MOVIL','TRANSFERENCIA','ZELLE']);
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
  // Caja admite un centavo de diferencia al cerrar el saldo.
  if (totals.paid > 0 && totals.due <= 1) return 'PAGADA';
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
  db, tournament, timeZone, titles, mode, revision, preferredPair, canPost, canConfirm, canCreateCharge, canSearchDocument, openCash,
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
  const document = canSearchDocument ? normDoc(query) : null;
  const cashStatus = (pair: Pair) => cash && cashTotals && !error && ACTIVE.has(pair.status)
    ? cashState(cashTotals.get(pair.id)) : undefined;
  const rows = all.filter(pair => (!category || pair.category_id === category)
    && (!state || (cashStatus(pair) ?? pair.status) === state)
    && (!search || fold(pairName(pair)).includes(search) || fold(pair.code).includes(search)
      || members(pair).some(person => person.code?.toLowerCase() === search || (document && (person.doc_norm === document
        || (/^\d+$/.test(document) && person.doc_norm?.replace(/^[VE]/,'') === document))))));
  const selectedPair = all.find(pair => pair.id === selected);
  function exportRows() {
    // Los nombres de origen pueden empezar por caracteres interpretados como fórmulas.
    const literal = (value: string) => /^[\s]*[=+@\-]/.test(value) ? "'" + value : value;
    downloadText('parejas-valencia.csv', toCsv([
      ['Código','Categoría','Pareja','Estado','Cabeza de serie'],
      ...rows.map(pair => [pair.code,titles.get(pair.category_id) ?? '',pairName(pair),REG_LABEL[pair.status],pair.seed ?? '']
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
    {cash && selectedPair && <PairLedger key={selectedPair.id} db={db} tournament={tournament} pair={selectedPair}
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

function parseMinor(value: string) {
  const match = /^(\d{1,11})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1])*100 + Number((match[2] ?? '').padEnd(2,'0')) : 0;
}

function PairLedger({ db, tournament, pair, title, timeZone, revision, canPost, canConfirm, canCreateCharge, onChange, close }: {
  db: SupabaseClient; tournament: string; pair: Pair; title?: string; timeZone: string; revision: number;
  canPost: boolean; canConfirm: boolean; canCreateCharge: boolean; onChange: () => void; close: () => void;
}) {
  const [initialAmount,setInitialAmount] = useState('');
  const [ledger,setLedger] = useState<Ledger>();
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [loadError,setLoadError] = useState('');
  const [feedback,setFeedback] = useState<{text:string; error:boolean}>();
  const [pendingConfirm,setPendingConfirm] = useState('');
  const [payer,setPayer] = useState(members(pair)[0]?.id ?? '');
  const [method,setMethod] = useState<CashMethod>('EFECTIVO_USD');
  const [amount,setAmount] = useState('');
  const [reference,setReference] = useState('');
  const lock = useRef(false);
  const attempt = useRef<{signature:string; id:string}>();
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

  const rate = ledger?.rate ?? null;
  const disabled = busy || loading || !!loadError;
  const balance = ledger?.charges.reduce((sum,c) => sum+c.balance_usd_cents,0) ?? 0;
  const credited = ledger?.charges.reduce((sum,c) => sum+c.paid_usd_cents,0) ?? 0;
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
  const validPayment = Number.isSafeInteger(minor) && minor > 0 && minor <= 1_000_000_000_000
    && approx > 0 && approx <= balance && !!payer && (!requiresReference || !!cleanRef);
  const date = new Intl.DateTimeFormat('es-VE',{timeZone,dateStyle:'short',timeStyle:'short'});

  async function act(rpc: string, params: Record<string,unknown>, success: string) {
    if (disabled || lock.current) return false;
    lock.current=true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const {error} = await db.rpc(rpc,{p_tournament:tournament,...params});
      if (error) throw new Error(rpc==='courts_create_initial_pair_charge' && ['PGRST202','42883'].includes(error.code)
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
    const signature=JSON.stringify([payer,method,minor,cleanRef]);
    if (attempt.current?.signature!==signature) attempt.current={signature,id:crypto.randomUUID()};
    if (await act('courts_report_pair_payment',{
      p_registration:pairId,p_payer:payer,p_method:method,p_amount:minor,p_reference:cleanRef || null,p_request:attempt.current.id,p_expected_rate:currency==='VES' ? rate : null,
    },isCash ? 'Efectivo registrado y acreditado al saldo de la pareja.' : 'Pago reportado. El saldo se acredita al confirmar.')) {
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
            <h3 className="h-display min-w-0 break-words text-lg">{pairName(pair) || pair.code}</h3>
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
        {canPost && ACTIVE.has(pair.status) && balance>0 && <form onSubmit={report} className="space-y-3 rounded-xl border border-white/10 p-3">
          <h4 className="font-semibold">Registrar un pago</h4>
          <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
            <Field label="Pagador"><select className="input" required value={payer} onChange={event => setPayer(event.target.value)}>
              <option value="">Seleccionar</option>{members(pair).map(person => <option key={person.id} value={person.id}>{personName(person)}</option>)}
            </select></Field>
            <Field label="Método"><select className="input" value={method} onChange={event => {setMethod(event.target.value as CashMethod);setAmount('');setReference('');}}>
              {METHODS.map(item => <option key={item} value={item}>{METHOD_LABEL[item]}</option>)}
            </select></Field>
            <Field label={`Monto en ${currency==='VES'?'bolívares':'USD'}`}><input className="input" inputMode="decimal" required value={amount} onChange={event => setAmount(event.target.value)} /></Field>
            {requiresReference && <Field label="Referencia"><input className="input" maxLength={80} required
              value={reference} onChange={event => setReference(event.target.value)} /></Field>}
          </fieldset>
          {currency==='VES' && <p className="text-sm text-white/65">{rate ? `Tasa ${(rate/1_000_000).toLocaleString('es-VE')} Bs./USD · Equivalente estimado ${money(approx)}` : 'Falta configurar una tasa vigente de bolívares.'}</p>}
          {approx>balance && <p className="text-sm text-warn">El importe supera el saldo de la pareja.</p>}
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
          <ul className="divide-y divide-white/10">{ledger.payments.map(payment => <li key={payment.id} className="space-y-2 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p>{METHOD_LABEL[payment.method] ?? payment.method} · {money(payment.amount_minor,payment.currency)}</p>
                <p className="break-words text-xs text-white/65">{date.format(new Date(payment.created_at))}{payment.reference && ` · Ref. ${payment.reference}`}</p></div>
              <Chip tone={payment.status==='CONFIRMADO'?'ok':payment.status==='REPORTADO'?'warn':'mute'}>
                {payment.status==='REPORTADO' ? 'Por confirmar' : payment.status}
              </Chip>
            </div>
            {canConfirm && payment.targeted && payment.status==='REPORTADO' && (
              pendingConfirm===payment.id ? <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-white/65">Acreditar {money(payment.usd_equiv_cents)} a esta pareja</span>
                <button type="button" className="btn-lime btn-sm" disabled={disabled} onClick={() => void act(
                  'courts_confirm_pair_payment',{p_payment:payment.id},'Pago confirmado y acreditado.',
                ).then(saved => {if(saved)setPendingConfirm('');})}>Confirmar y acreditar</button>
                <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => setPendingConfirm('')}>Volver</button>
              </div> : <button type="button" className="btn-ghost btn-sm" disabled={disabled} onClick={() => setPendingConfirm(payment.id)}>Revisar para confirmar</button>
            )}
          </li>)}</ul>
        </div>
      </>}
    </Card>
  </section>;
}

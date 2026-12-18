import { Card, Field } from '../../ui/kit';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Camera, Trophy, UsersRound, Zap, ArrowUpRight, Bell, CalendarDays, Check, ChevronRight, House, MapPin, QrCode, Settings2, UserRound } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import './PlayerHub.css';

export interface PlayerIdentityData {
  id: string;
  first_name: string;
  last_name: string;
  code: string;
}

interface Preferences {
  display_name: string;
  city: string;
  bio: string;
  accent: 'lime' | 'cyan' | 'sand';
}

interface Game {
  id: string;
  number: number;
  tournament_id: string;
  tournament: string;
  category: string;
  round_name: string;
  opponent: string | null;
  starts_at: string | null;
  tz: string;
  court: string | null;
  status: string;
}

type Notice = Omit<Game, 'opponent' | 'round_name'> & { key: string; read: boolean };
interface Dashboard { preferences: Preferences; games: Game[]; notices: Notice[] }
const tabs = [
  { id: 'inicio', label: 'Inicio', icon: House },
  { id: 'torneos', label: 'Torneos', icon: Trophy },
  { id: 'juegos', label: 'Juegos', icon: CalendarDays },
  { id: 'avisos', label: 'Avisos', icon: Bell },
  { id: 'perfil', label: 'Perfil', icon: UserRound },
] as const;
type Tab = typeof tabs[number]['id'];

const statuses: Record<string, string> = {
  PROGRAMADO: 'Programado', LLAMADO: 'Llamado a cancha', EN_CANCHA: 'En cancha', EN_CURSO: 'En juego',
  SUSPENDIDO: 'Suspendido', CANCELADO: 'Cancelado', FINALIZADO: 'Finalizado', VALIDADO: 'Resultado validado',
  WO: 'W.O.', WALKOVER: 'W.O.', RETIRADO: 'Retiro',
};
const accents: Array<[Preferences['accent'], string]> = [['lime','Lima'], ['cyan','Cian'], ['sand','Arena']];

function gameTime(game: Pick<Game, 'starts_at' | 'tz'>) {
  if (!game.starts_at) return 'Horario por confirmar';
  const date = new Date(game.starts_at);
  if (!Number.isFinite(date.getTime())) return 'Horario por confirmar';
  const format: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat('es-VE', { ...format, timeZone: game.tz }).format(date);
  } catch {
    return 'Verifica la zona horaria con la organización';
  }
}

function GameCard({ game, open }: { game: Game; open: (id: string) => void }) {
  return <article className="player-card player-game">
    <div className="player-game__top"><span>{game.category} · {game.round_name}</span>
      <span className="player-chip">{statuses[game.status] ?? game.status}</span></div>
    <h3>{game.opponent ? `vs. ${game.opponent}` : 'Rival por definir'}</h3>
    <p>{game.tournament}</p>
    <ul className="player-meta">
      <li><CalendarDays aria-hidden="true" />{gameTime(game)}</li>
      <li><MapPin aria-hidden="true" />{game.court ?? 'Cancha por confirmar'}</li>
    </ul>
    <button type="button" className="player-button" onClick={() => open(game.tournament_id)}>
      Ver torneo <ArrowUpRight size={16} aria-hidden="true" />
    </button>
  </article>;
}

type AvailableTournament = { id: string; name: string; city: string | null; start_date: string };
type OpenEventsProps = { db: SupabaseClient; onTournament: (id: string, registration: boolean) => void };

export function PlayerOpenEvents({ db, onTournament }: OpenEventsProps) {
  const [rows, setRows] = useState<AvailableTournament[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    let busy = false;
    async function refresh() {
      if (busy || ctrl.signal.aborted) return;
      busy = true;
      try {
        const available = await db.rpc('rc4_open_events').abortSignal(ctrl.signal);
        if (available.error || !Array.isArray(available.data) || !available.data.every(id => typeof id === 'string'))
          throw new Error('No se pudo consultar qué torneos tienen inscripción abierta.');
        const ids: string[] = [...new Set<string>(available.data)];
        const events: AvailableTournament[] = [];
        for (let offset = 0; offset < ids.length; offset += 50) {
          const page = await db.from('tournaments').select('id,name,city,start_date')
            .in('id', ids.slice(offset, offset + 50)).eq('demo', false).eq('status','INSCRIPCIONES_ABIERTAS')
            .abortSignal(ctrl.signal).returns<AvailableTournament[]>();
          if (page.error) throw new Error('No se pudo cargar la lista de torneos.');
          events.push(...(page.data ?? []));
        }
        if (ids.length && !events.length) throw new Error('El catálogo anunció inscripciones pero no devolvió sus torneos. Actualiza la lista.');
        if (!ctrl.signal.aborted) {
          setRows(events.sort((a,b) => a.start_date.localeCompare(b.start_date) || a.name.localeCompare(b.name)));
          setError('');
        }
      } catch (reason) {
        if (!ctrl.signal.aborted) {
          setRows(undefined);
          setError(reason instanceof Error ? reason.message : 'No se pudo consultar el catálogo.');
        }
      } finally { busy = false; }
    }
    const visible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = window.setInterval(visible,30000);
    window.addEventListener('focus',visible);
    document.addEventListener('visibilitychange',visible);
    return () => {
      ctrl.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus',visible);
      document.removeEventListener('visibilitychange',visible);
    };
  },[db,retry]);
  return <Card className="rc-events space-y-3">
    <h2 className="h-display text-xl">Inscripciones abiertas</h2>
    {error ? <p role="alert">{error}</p> : !rows ? <p role="status">Consultando torneos…</p>
      : rows.length === 0 ? <p>En este momento no hay torneos con inscripción abierta.</p>
      : rows.map(t => <div key={t.id} className="rc-event flex flex-wrap items-center justify-between gap-3">
        <div><strong>{t.name}</strong><p className="text-sm">{[t.city,t.start_date.split('-').reverse().join('/')].filter(Boolean).join(' · ')}</p></div>
        <button type="button" className="btn-lime" onClick={() => onTournament(t.id,true)}>Inscribirme</button>
      </div>)}
    <button type="button" className="btn-ghost btn-sm" onClick={() => setRetry(n=>n+1)}>Actualizar torneos</button>
  </Card>;
}

interface Entry {
  id: string; tournament: string; name: string; category: string; sport: string;
  start: string; end: string; past: boolean; archived: boolean; status: string;
  partner: string | null; arrival: boolean; payment: string | null;
  fee: number; paid: number; due: number; points: number | null; placement: string | null;
}
interface Athlete { player: string; rating: number; entries: Entry[] }
const registrationLabels: Record<string,string> = {
  CONFIRMADA_SIN_PAGO:'Confirmada', PAGO_PARCIAL:'Confirmada', PAGADA:'Confirmada',
  LISTA_ESPERA:'Lista de espera', INICIADA:'Iniciada', CANCELADA:'Cancelada', RETIRADA:'Retirada',
  PENDIENTE_CONFIRMACION:'Por confirmar', PENDIENTE_PAREJA:'Falta pareja',
};
const usd = (value: number) => 'USD ' + (value/100).toLocaleString('es-VE',{minimumFractionDigits:2,maximumFractionDigits:2});
const shortDate = (value: string) => new Date(value+'T12:00:00Z').toLocaleDateString('es-VE',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});

function EntryCard({entry:e,open}:{entry:Entry;open:(id:string)=>void}) {
  const review = e.payment==='Consultar con Caja';
  return <article className="player-card rc-entry">
    <div className="player-inline">
      <span className="rc-kicker">{e.sport==='PADEL'?'Pádel':e.sport.replaceAll('_',' ')} · {e.category}</span>
      <span className="player-chip">{registrationLabels[e.status] ?? e.status}</span>
    </div>
    <h3>{e.name}</h3>
    <p className="player-status">{shortDate(e.start)} – {shortDate(e.end)}</p>
    {e.partner && <p className="rc-companion"><UsersRound size={17} aria-hidden />{e.partner}</p>}
    {(e.placement || e.points!==null) && <p className="rc-companion"><Trophy size={17} aria-hidden />
      {[e.placement,e.points!==null ? e.points+' pts' : ''].filter(Boolean).join(' · ')}</p>}
    {e.payment && <div className="rc-amount" data-due={e.due>0 || review}>
      <div className="player-inline"><span>Pago de pareja</span><strong>{e.payment}</strong></div>
      {!review && <><div className="player-inline"><span>Saldo</span><b>{usd(e.due)}</b></div>
        <p className="player-status">Acreditado {usd(e.paid)} de {usd(e.fee)}</p></>}
    </div>}
    <div className="player-inline">
      {e.arrival && <span className="rc-companion"><Check size={17} />Llegada registrada</span>}
      {!e.archived && <button type="button" className="player-button" onClick={()=>open(e.tournament)}>
        Ver torneo <ArrowUpRight size={16} aria-hidden /></button>}
    </div>
  </article>;
}

async function portraitFile(file:File) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>8*1024*1024)
    throw new Error('Elige una imagen JPG, PNG o WebP de hasta 8 MB.');
  const url=URL.createObjectURL(file);
  try {
    const img=new Image();
    img.src=url;
    await img.decode();
    const side=Math.min(img.naturalWidth,img.naturalHeight);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=320;
    const ctx=canvas.getContext('2d');
    if (!ctx || !side) throw new Error('No se pudo preparar la foto.');
    ctx.fillStyle='#151c1d';ctx.fillRect(0,0,320,320);
    ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,320,320);
    for (const quality of [0.86,0.7,0.5]) {
      const jpeg=canvas.toDataURL('image/jpeg',quality).split(',')[1];
      if (jpeg && jpeg.length<=131072) return jpeg;
    }
    throw new Error('Prueba con una imagen de menor tamaño.');
  } finally { URL.revokeObjectURL(url); }
}

export default function PlayerHub({ db, profile, onTournament }: {
  db: SupabaseClient; profile: PlayerIdentityData; onTournament: (id: string, registration: boolean) => void;
}) {
  const [tab, setTab] = useState<Tab>('inicio');
  const [data, setData] = useState<Dashboard>();
  const [error, setError] = useState('');
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [athlete,setAthlete]=useState<Athlete>();
  const [accountError,setAccountError]=useState('');
  const [history,setHistory]=useState(false);
  const [gamesView,setGamesView]=useState<'all'|'upcoming'|'finished'>('all');
  const [photo,setPhoto]=useState('');
  const [photoBusy,setPhotoBusy]=useState(true);
  const [photoMessage,setPhotoMessage]=useState('');
  const file=useRef<HTMLInputElement>(null);

  useEffect(()=>{
    const controller=new AbortController();
    let reading=false;
    async function update() {
      if (reading || document.hidden || controller.signal.aborted) return;
      reading=true;
      try {
        const {data:info,error:failure}=await db.rpc('rc051_athlete').abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (failure || info?.player!==profile.id || !Array.isArray(info.entries)) throw new Error();
        setAthlete(info as Athlete);
        setAccountError('');
      } catch {
        if (!controller.signal.aborted) {
          setAthlete(undefined);
          setAccountError('No pudimos consultar tus inscripciones y saldos.');
        }
      } finally { reading=false; }
    }
    void update();
    const timer=window.setInterval(update,60000);
    window.addEventListener('focus',update);
    window.addEventListener('online',update);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      controller.abort();window.clearInterval(timer);
      window.removeEventListener('focus',update);
      window.removeEventListener('online',update);
      document.removeEventListener('visibilitychange',update);
    };
  },[db,profile.id,revision]);

  useEffect(()=>{
    const controller=new AbortController();
    void (async()=>{
      try {
        const res=await db.rpc('rc051_portrait',{p_mode:'read',p_jpeg:null}).abortSignal(controller.signal);
        if (res.error) throw res.error;
        if (!controller.signal.aborted) setPhoto(res.data || '');
      } catch {
        if (!controller.signal.aborted) setPhotoMessage('No pudimos cargar tu foto.');
      } finally { if (!controller.signal.aborted) setPhotoBusy(false); }
    })();
    return ()=>controller.abort();
  },[db,profile.id]);

  async function changePhoto(image?:File) {
    if (photoBusy || (!image && !window.confirm('¿Quitar tu foto del perfil?'))) return;
    setPhotoBusy(true);setPhotoMessage('');
    try {
      const encoded=image ? await portraitFile(image) : null;
      const res=await db.rpc('rc051_portrait',{p_mode:image?'save':'remove',p_jpeg:encoded});
      if (res.error) throw new Error('No se pudo guardar el cambio. Intenta de nuevo.');
      setPhoto(res.data || '');
      setPhotoMessage(image?'Foto guardada.':'Foto eliminada.');
    } catch (e) {
      setPhotoMessage(e instanceof Error && !(e instanceof DOMException) ? e.message : 'No se pudo procesar la imagen.');
    } finally {setPhotoBusy(false);}
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const request = new AbortController();
    let timer: number;
    let refreshing=false;
    async function refresh() {
      if (refreshing || request.signal.aborted) return;
      window.clearTimeout(timer);
      refreshing=true;
      if (!document.hidden) {
        try {
          const { data: result, error: failure } = await db.rpc('courts_player_home').abortSignal(request.signal);
          if (request.signal.aborted) return;
          if (failure) throw failure;
          if (!result || !Array.isArray(result.games) || !Array.isArray(result.notices)) throw new Error('Ficha incompleta.');
          setData(result as Dashboard);
          setError('');
        } catch {
          if (!request.signal.aborted) setError('No pudimos actualizar tus juegos y avisos. Intenta de nuevo.');
        }
      }
      refreshing=false;
      if (!request.signal.aborted) timer = window.setTimeout(() => void refresh(), 30_000);
    }
    void refresh();
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('online',refresh);
    return () => {
      request.abort(); window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('online',refresh);
    };
  }, [db, profile.id, revision]);

  function selectTab(next: Tab) {
    setAction('');
    setTab(next);
    requestAnimationFrame(() => { panel.current?.focus({ preventScroll: true }); panel.current?.scrollIntoView?.({ block: 'start' }); });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setAction('');
    try {
      const { error: failure } = await db.rpc('courts_save_player_preferences', {
        p_display_name: form.get('display_name'), p_city: form.get('city'),
        p_bio: form.get('bio'), p_accent: form.get('accent'),
      });
      if (failure) throw failure;
      setAction('Personalización guardada.');
      setRevision(value => value + 1);
    } catch {
      setAction('No pudimos guardar tu perfil. Intenta de nuevo.');
    } finally { setBusy(false); }
  }

  async function markRead(keys: string[]) {
    setBusy(true);
    setAction('');
    try {
      const { error: failure } = await db.rpc('courts_read_player_notices', { p_keys: keys });
      if (failure) throw failure;
      setData(current => current && { ...current, notices: current.notices.map(n => keys.includes(n.key) ? { ...n, read: true } : n) });
      setRevision(value => value + 1);
    } catch {
      setAction('No pudimos marcar los avisos como leídos.');
    } finally { setBusy(false); }
  }

  const initials = [profile.first_name,profile.last_name].map(part => Array.from(part.trim())[0] ?? '').join('').toLocaleUpperCase('es');
  const preferences = data?.preferences;
  const unread = data?.notices.filter(n => !n.read) ?? [];
  const live = ['EN_CURSO','EN_CANCHA','LLAMADO'];
  const start = (g: Game) => g.starts_at ? Date.parse(g.starts_at) : NaN;
  const now = Date.now();
  const upcoming = (data?.games ?? []).filter(g=>live.includes(g.status) ||
    (g.status==='PROGRAMADO' && (!Number.isFinite(start(g)) || start(g)>=now)))
    .sort((a,b)=>Number(live.includes(b.status))-Number(live.includes(a.status)) ||
      (Number.isFinite(start(a))?start(a):Infinity)-(Number.isFinite(start(b))?start(b):Infinity));
  const next = upcoming[0];
  const activeEntries = (athlete?.entries ?? []).filter(e=>!e.past).sort((a,b)=>a.start.localeCompare(b.start));
  const entries=history ? athlete?.entries.filter(e=>e.past) ?? [] : activeEntries;
  const games=gamesView==='all' ? data?.games ?? [] : gamesView==='upcoming' ? upcoming :
    (data?.games ?? []).filter(g=>['FINALIZADO','VALIDADO','WO','WALKOVER','RETIRADO'].includes(g.status));
  const open = (id: string) => onTournament(id, false);
  const section = tab === 'inicio' ? next && live.includes(next.status) ? 'En cancha o llamado' : 'Próximo juego' : tab === 'perfil' ? 'Mi perfil' : tabs.find(item => item.id === tab)?.label;

  return <div className="player-hub" data-accent={preferences?.accent ?? 'lime'}>
    <header className="player-hero player-card">
      <svg aria-hidden="true" className="rc-tracks" viewBox="0 0 440 250" fill="none">
        {Array.from({length:13},(_,i)=><path key={i} transform={`translate(${i*12} ${i*4})`}
          d="M355 -55 L147 87 C30 165 45 251 220 232 L485 190"
          stroke="currentColor" strokeWidth={i===4?5:1.3} opacity={i===4?1:0.52}/>)}
      </svg>
      <div className="rc-idtop">
        <span className="rc-kicker"><Zap size={15} fill="currentColor" aria-hidden />Rayocero · Atleta</span>
        <button type="button" className="player-icon" aria-label="Editar perfil" onClick={()=>selectTab('perfil')}><Settings2 aria-hidden /></button>
      </div>
      <div className="rc-idrow">
        <button className="player-avatar" type="button" aria-label="Cambiar foto de perfil" onClick={()=>selectTab('perfil')}>
          {photo ? <img src={'data:image/jpeg;base64,'+photo} alt="" /> : initials || 'R'}
          <span><Camera size={14} aria-hidden /></span>
        </button>
        <div className="player-hero__copy">
          <h1>{preferences?.display_name || [profile.first_name,profile.last_name].join(' ')}</h1>
          {preferences?.city && <p><MapPin size={14} aria-hidden />{preferences.city}</p>}
          <p className="rc-code">ID · {profile.code}</p>
        </div>
      </div>
      {preferences?.bio && <p className="player-bio">{preferences.bio}</p>}
      <div className="rc-strip">
        <button type="button" className="rc-stat" onClick={()=>{setHistory(false);selectTab('torneos')}}>
          <strong>{athlete ? activeEntries.length : '—'}</strong>Inscripciones activas</button>
        <button type="button" className="rc-stat" onClick={()=>{setGamesView('upcoming');selectTab('juegos')}}>
          <strong>{data ? upcoming.length : '—'}</strong>Próximos juegos</button>
        <button type="button" className="rc-pass" onClick={()=>dialog.current?.showModal()}>
          <QrCode size={24} aria-hidden />Mi QR</button>
      </div>
    </header>
    <div className="player-layout">
      <nav className="player-nav" aria-label="Mi cuenta">
        {tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => selectTab(id)}
          aria-current={tab === id ? 'page' : undefined}
          aria-label={id === 'avisos' && unread.length ? `Avisos, ${unread.length} sin leer` : label}>
          <span><Icon size={21} aria-hidden="true" />{id === 'avisos' && unread.length > 0 && <i aria-hidden="true" />}</span>
          {label}
        </button>)}
      </nav>

      <div className="player-content">
        {error && <div className="player-card player-inline"><span role="alert">{error}</span>
          <button type="button" className="player-button" onClick={() => setRevision(value => value + 1)}>Reintentar</button></div>}
        {tab === 'inicio' && <div className="player-quick">
          <button type="button" className="player-card" onClick={()=>{setHistory(false);selectTab('torneos')}}>
            <Trophy aria-hidden /><span><strong>Torneos</strong><small>Inscripción y saldo</small></span><ChevronRight aria-hidden />
          </button>
          <button type="button" className="player-card" onClick={() => selectTab('avisos')}>
            <Bell aria-hidden="true" /><span><strong>Avisos</strong>
              {data && <small>{unread.length ? `${unread.length} sin leer` : 'Al día'}</small>}
            </span><ChevronRight aria-hidden="true" />
          </button>
        </div>}
        <div className="player-inline">
          <h2 tabIndex={-1} ref={panel}>{section}</h2>
          {tab === 'inicio' && (data?.games.length ?? 0) > 1 &&
            <button type="button" className="player-button" onClick={() => selectTab('juegos')}>Ver todos <ChevronRight size={16} aria-hidden="true" /></button>}
          {tab === 'avisos' && unread.length > 0 &&
            <button type="button" className="player-button" disabled={busy} onClick={() => void markRead(unread.map(n => n.key))}>Marcar todos como leídos</button>}
        </div>
        {action && <p className="player-status" role="status">{action}</p>}
        {!data && !error && <p className="player-status" role="status">Cargando tu cuenta…</p>}
        {data && tab === 'inicio' && (next ? <GameCard game={next} open={open} /> : <p className="player-card">Cuando se publique tu próximo partido, aquí verás el rival, la hora y la cancha.</p>)}
        {tab==='inicio' && unread.length>0 && <section className="player-card space-y-3" aria-label="Avisos pendientes">
          <h3 className="text-lime">Avisos sin leer · {unread.length}</h3>
          {unread.slice(0,3).map(n=><div key={n.key} className="border-t border-white/15 pt-2">
            <strong className="text-sm">{statuses[n.status] ?? n.status} · Partido #{n.number}</strong>
            <p className="player-status">{n.tournament} · {n.category}</p>
            <p className="player-status">{gameTime(n)}{n.court && ' · '+n.court}</p>
          </div>)}
          <button type="button" className="player-button" onClick={()=>selectTab('avisos')}>Ver avisos</button>
        </section>}
        {(tab==='inicio'||tab==='torneos') && accountError && <div className="player-card player-inline">
          <p role="alert">{accountError}</p><button className="player-button" onClick={()=>setRevision(n=>n+1)}>Reintentar</button></div>}
        {tab==='inicio' && activeEntries.length>0 && <section className="rc-list">
          <div className="player-inline"><h2>Mis inscripciones</h2>
            <button type="button" className="player-button" onClick={()=>{setHistory(false);selectTab('torneos')}}>Ver todas <ChevronRight size={16}/></button></div>
          <EntryCard entry={activeEntries[0]} open={open}/>
        </section>}
        {tab==='torneos' && <>
          <div className="rc-segment" role="group" aria-label="Filtrar torneos">
            <button type="button" aria-pressed={!history} onClick={()=>setHistory(false)}>Activos</button>
            <button type="button" aria-pressed={history} onClick={()=>setHistory(true)}>Historial</button>
          </div>
          {athlete && <div className="player-card rc-rating">
            <Trophy size={24} aria-hidden/><div><h3>Rating Rayocero</h3>
            <p className="player-status">Puntaje interno. La posición federativa se consulta por separado.</p></div>
            <strong>{Number(athlete.rating).toLocaleString('es-VE')}</strong>
          </div>}
          {!athlete && !accountError && <p role="status">Consultando inscripciones…</p>}
          {athlete && (entries.length ? <div className="player-games">
            {entries.map(entry=><EntryCard key={entry.id} entry={entry} open={open}/>)}</div>
            : <p className="player-card">{history?'Aquí aparecerán tus inscripciones anteriores.':'Aún no tienes inscripciones activas.'}</p>)}
          <button type="button" className="player-button" onClick={()=>setRevision(n=>n+1)}>Actualizar saldos</button>
        </>}
        {data && tab==='juegos' && <>
          <div className="rc-segment" role="group" aria-label="Filtrar juegos">
            {([['all','Todos'],['upcoming','Próximos'],['finished','Finalizados']] as const).map(([key,label])=>
              <button type="button" key={key} aria-pressed={gamesView===key} onClick={()=>setGamesView(key)}>{label}</button>)}
          </div>
          {games.length ? <div className="player-games">{games.map(game=><GameCard key={game.id} game={game} open={open}/>)}</div>
            : <p className="player-card">No hay partidos publicados en esta vista.</p>}
        </>}
        {tab==='perfil' && <section className="player-card rc-list">
          <h3>Foto de perfil</h3>
          <p className="player-status">Solo tú ves esta foto. Usa una imagen centrada en formato JPG, PNG o WebP de hasta 8 MB.</p>
          <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={event=>{
            const image=event.currentTarget.files?.[0];event.currentTarget.value='';if(image) void changePhoto(image);
          }}/>
          <div className="player-inline">
            <button type="button" className="player-button player-primary" disabled={photoBusy} onClick={()=>file.current?.click()}>
              <Camera size={17}/>{photoBusy?'Procesando…':photo?'Cambiar foto':'Subir foto'}</button>
            {photo && <button type="button" className="player-button" disabled={photoBusy} onClick={()=>void changePhoto()}>Quitar foto</button>}
          </div>
          <p className="player-status" role="status">{photoMessage}</p>
        </section>}
        {data && tab === 'avisos' && (data.notices.length ? <ul className="player-notices">{data.notices.map(n => <li key={n.key} className="player-card player-notice">
          <div><h3>{n.status === 'PROGRAMADO' ? 'Horario del partido' : statuses[n.status] ?? n.status} · #{n.number}</h3>
            <p>{n.tournament} · {n.category}</p><small>{gameTime(n)}{n.court && ` · ${n.court}`}</small></div>
          {n.read ? <Check size={18} aria-label="Leído" /> : <button type="button" className="player-icon" disabled={busy}
            aria-label={`Marcar aviso del partido ${n.number} como leído`} onClick={() => void markRead([n.key])}><Bell size={19} aria-hidden="true" /></button>}
        </li>)}</ul> : <p className="player-card">Aquí verás horarios publicados, cambios de cancha y novedades de tus partidos.</p>)}
        {tab === 'perfil' && <IdentityPanel db={db} first={profile.first_name} last={profile.last_name} linked />}
        {(tab === 'inicio' || tab === 'perfil' || (tab==='torneos' && !history)) && <PlayerOpenEvents db={db} onTournament={onTournament} />}
        {preferences && tab === 'perfil' && <form className="player-card player-form" onSubmit={save}>
          <fieldset disabled={busy}>
            <label>Nombre visible (apodo)<input name="display_name" placeholder={`${profile.first_name} ${profile.last_name}`} maxLength={48} defaultValue={preferences.display_name} /></label>
            <label>Ciudad<input name="city" autoComplete="address-level2" maxLength={60} defaultValue={preferences.city} /></label>
            <label>Sobre mí<textarea name="bio" rows={3} maxLength={160} defaultValue={preferences.bio} /></label>
            <fieldset className="player-colors"><legend>Color de tu perfil</legend>
              {accents.map(([value, label]) => <label key={value}><input type="radio" name="accent" value={value} defaultChecked={preferences.accent === value} /><span data-color={value}>{label}</span></label>)}
            </fieldset>
            <button type="submit" className="player-button player-primary">{busy ? 'Guardando…' : 'Guardar perfil'}</button>
          </fieldset>
        </form>}
      </div>
    </div>

    <dialog ref={dialog} aria-labelledby="player-qr-title" className="player-card player-qr" onClick={event => {
      if (event.target === event.currentTarget) event.currentTarget.close();
    }}>
      <div>
        <h2 id="player-qr-title">QR de llegada</h2>
        <p>Muéstralo en Mesa Técnica para registrar tu llegada.</p>
        <div className="player-qr__code"><QRCodeSVG value={`RAYOCERO:${profile.code}`} size={220} marginSize={4} level="Q" title="QR para Mesa Técnica" /></div>
        <p><code>{profile.code}</code></p>
        <form method="dialog"><button className="player-button">Cerrar</button></form>
      </div>
    </dialog>
  </div>;
}

const kitSizes=['XXS','XS','S','M','L','XL','2XL','3XL','4XL'];
function ShirtField({size,onChange}:{size:string;onChange:(s:string)=>void}){
  return <Field label="Talla de camisa · Welcome Kit">
    <select className="input min-h-11" name="shirt_size" required value={size} onChange={e=>onChange(e.target.value)}>
      <option value="">Selecciona tu talla</option>
      {kitSizes.map(s=><option key={s} value={s}>{s}</option>)}
    </select>
  </Field>;
}

function ShirtPreference({db}:{db:SupabaseClient}){
  const [saved,setSaved]=useState('');
  const [size,setSize]=useState('');
  const [busy,setBusy]=useState(true);
  const [message,setMessage]=useState('');
  const [retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const ctrl=new AbortController();
    async function load(){
      setBusy(true); setFailed(false);
      try {
        const {data,error}=await db.rpc('rc041b_my_shirt',{p_size:null}).abortSignal(ctrl.signal);
        if(error) throw error;
        if(!ctrl.signal.aborted){setSaved(data??'');setSize(data??'');}
      }catch{if(!ctrl.signal.aborted)setFailed(true);}
      finally{if(!ctrl.signal.aborted)setBusy(false);}
    }
    void load();
    return ()=>ctrl.abort();
  },[db,retry]);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||failed||size===saved||!kitSizes.includes(size))return;
    setBusy(true);setMessage('');
    try{
      const {data,error}=await db.rpc('rc041b_my_shirt',{p_size:size});
      if(error||data!==size)throw new Error();
      setSaved(size);setMessage('Talla guardada · '+size);
    }catch{setMessage('No se pudo guardar la talla. Intenta de nuevo.');}
    finally{setBusy(false);}
  }
  return <form className="player-card space-y-3" onSubmit={save}>
    <div className="player-inline"><h3>Welcome Kit</h3><span className="player-chip text-xs">{saved||'Por completar'}</span></div>
    {failed ? <button type="button" className="btn-ghost" onClick={()=>setRetry(v=>v+1)}>Reintentar consulta de talla</button> :
      <fieldset className="grid min-w-0 gap-3" disabled={busy}>
        <ShirtField size={size} onChange={v=>{setSize(v);setMessage('');}}/>
        <p className="text-sm text-white/70">Usaremos esta talla si el torneo aún no tiene una registrada. Puedes cambiarla sin volver a validar tu identidad.</p>
        <button className="btn-lime min-h-11" disabled={!size||size===saved}>{busy?'Consultando…':'Guardar talla'}</button>
      </fieldset>}
    {message && <p role="status">{message}</p>}
  </form>;
}

type PrivateIdentity = {
  first: string | null; last: string | null; doc: string | null; email: string;
  phone: string | null; birth: string | null; gender: string | null; state: string | null;
};

export function IdentityPanel({ db, first, last, linked = false }: {
  db: SupabaseClient; first?: unknown; last?: unknown; linked?: boolean;
}) {
  const [info, setInfo] = useState<PrivateIdentity>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    async function load() {
      try {
        const {data, error} = await db.rpc('rc_my_identity').abortSignal(ctrl.signal);
        if (error || !data) throw new Error();
        if (!ctrl.signal.aborted) setInfo(data as PrivateIdentity);
      } catch { if (!ctrl.signal.aborted) setFailed(true); }
    }
    void load();
    return () => ctrl.abort();
  }, [db, retry]);
  if (failed) return <Card><p role="alert">No se pudo consultar la ficha privada.</p>
    <button type="button" className="btn-ghost" onClick={() => { setFailed(false); setRetry(x => x+1); }}>Reintentar</button></Card>;
  if (!info) return <p role="status">Consultando tu ficha…</p>;
  if (linked && info.first) return <div className="grid min-w-0 gap-3">
    <section className="player-card space-y-3">
      <div className="player-inline"><h3>Ficha del jugador</h3>
        <span className="player-chip text-xs">{info.state==='pending'?'Cambio en revisión':info.state==='approved'?'Aprobada':'Ficha vinculada'}</span>
      </div>
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        {[
          ['Nombre completo',[info.first,info.last].filter(Boolean).join(' ')],
          ['Documento',info.doc],['Correo de acceso',info.email],['Teléfono / WhatsApp',info.phone],
          ['Nacimiento',info.birth?.split('-').reverse().join('/')],
          ['Sexo',info.gender==='F'?'Femenino':info.gender==='M'?'Masculino':null],
        ].map(([label,value])=><div key={label} className="min-w-0">
          <dt className="player-status">{label}</dt><dd className="break-words text-sm font-semibold">{value || 'Por completar'}</dd>
        </div>)}
      </dl>
      <p className="player-status">Los avisos de partidos están en la app. El envío por WhatsApp aún no está activo.</p>
    </section>
    <ShirtPreference db={db}/>
    {info.state==='pending' ? <PendingProfile db={db}/> :
      <details className="player-card" open={info.state==='rejected' || !info.doc || !info.phone || !info.birth || !info.gender}>
        <summary className="cursor-pointer py-2 font-semibold">Revisar o actualizar datos</summary>
        <IdentityForm db={db} info={info} linked first={info.first} last={info.last || last}/>
      </details>}
  </div>;
  if (info.state === 'pending') return <><PendingProfile db={db}/><ShirtPreference db={db}/></>;
  return <IdentityForm db={db} info={info} linked={linked} first={info.first || first} last={info.last || last} />;
}

function IdentityForm({db, info, linked, first, last}: {
  db: SupabaseClient; info: PrivateIdentity; linked: boolean; first: unknown; last: unknown;
}) {
  const old = (info.doc || '').toUpperCase().replace(/[\s-]/g,'');
  const cedula = old.replace(/\./g, '');
  const passport = /^P[A-Z]{2}[A-Z0-9]{4,20}$/.test(old);
  const initial = /^[VE][0-9]{8}$/.test(cedula) ? cedula[0] : passport ? 'P' : '';
  const [size,setSize]=useState('');
  const [kind, setKind] = useState(initial || '');
  const [disabled, setDisabled] = useState(false);
  async function create(params: Record<string,string>) {
    setDisabled(true);
    try {
      const {data,error} = await db.rpc(linked ? 'rc_request_identity_v2' : 'rc041b_request',linked ? params : {...params,p_size:size});
      if(error?.code==='PGRST202'){setProblem('El registro requiere la actualización de Welcome Kit. Contacta a la organización.');return false;}
      if (error || data !== 'pending') throw new Error();
      return true;
    } catch {
      setProblem('No se pudo confirmar el envío. Comprueba tu sesión y los datos o vuelve a consultar el estado.');
      return false;
    } finally { setDisabled(false); }
  }
  const [problem, setProblem] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const sending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || disabled) return;
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    const raw = value('document').toUpperCase().replace(/[\s-]/g, '');
    const digits = raw.replace(/\./g,'');
    const number = kind === 'P' ? raw : digits.startsWith(kind) ? digits.slice(1) : digits;
    const country = kind === 'P' ? value('country').toUpperCase() : 'VE';
    const phone = value('phone').replace(/[\s().-]/g, '').replace(/^0(4[0-9]{9})$/, '+58$1');
    if(!linked && !kitSizes.includes(size))return setProblem('Selecciona tu talla de camisa.');
    if (!value('first_name') || !value('last_name')) return setProblem('Completa tus nombres y apellidos.');
    if (!['V','E','P'].includes(kind)) return setProblem('Selecciona Cédula V, Cédula E o Pasaporte.');
    if (kind === 'P') {
      if (!/^[A-Z]{2}$/.test(country)) return setProblem('Escribe las dos letras del país emisor, por ejemplo CO.');
      if (!/^[A-Z0-9]{4,20}$/.test(number)) return setProblem('Escribe de 4 a 20 letras o números del pasaporte.');
    } else {
      if (/^[VE]/.test(digits) && digits[0] !== kind) return setProblem('La letra de la cédula debe coincidir con el tipo seleccionado.');
      if (!/^[0-9]{8}$/.test(number)) return setProblem('La ficha FVP requiere 8 dígitos de cédula. Puedes escribirla con puntos y guion. Si tu documento tiene otra longitud, solicita revisión a la organización.');
    }
    if (!/^[+][1-9][0-9]{7,14}$/.test(phone) || (phone.startsWith('+58') && !/^[+]584[0-9]{9}$/.test(phone))) return setProblem('Usa el prefijo internacional, por ejemplo +58 412 1234567.');
    setProblem('');
    sending.current = true;
    try {
      if (await create({ p_first: value('first_name'), p_last: value('last_name'), p_kind: kind,
        p_country: country, p_number: number, p_phone: phone, p_birth: value('birth'), p_gender: value('gender') })) setSubmitted(true);
    } finally { sending.current = false; }
  }
  if (submitted) return <><PendingProfile db={db}/>{!linked && <ShirtPreference db={db}/>}</>;

  return <Card className="max-w-lg space-y-3">
    <h2 className="h-display text-xl">{linked ? 'Datos privados de inscripción' : 'Paso 2 de 2 · Identidad del jugador'}</h2>
    <p className="break-all">Correo de acceso · {info.email}</p>
    {info.state === 'rejected' && <p role="alert">La revisión no se aprobó. Revisa los datos y envíalos de nuevo.</p>}
    {linked && <p>Tu apodo se gestiona aparte. Los cambios de identidad requieren revisión y se mantienen los datos actuales hasta la aprobación.</p>}
    <form className="space-y-3" onSubmit={submit}>
      <fieldset className="space-y-3" disabled={disabled}>
        <Field label="Nombres"><input className="input" name="first_name" autoComplete="given-name" defaultValue={typeof first === 'string' ? first : ''} required maxLength={80} /></Field>
        <Field label="Apellidos"><input className="input" name="last_name" autoComplete="family-name" defaultValue={typeof last === 'string' ? last : ''} required maxLength={80} /></Field>
        {!linked && <p>Si ya participaste, la organización verificará tu identidad y teléfono para recuperar tu historial.</p>}
        <Field label="Tipo de documento"><select className="input" required value={kind} onChange={e => setKind(e.target.value)}>
          <option value="">Selecciona el tipo</option><option value="V">Cédula V</option><option value="E">Cédula E</option><option value="P">Pasaporte</option>
        </select></Field>
        {kind === 'P' && <Field label="País emisor (dos letras, por ejemplo CO)"><input className="input" name="country" defaultValue={passport ? old.slice(1,3) : ''} required maxLength={2} /></Field>}
        <Field label={kind === 'P' ? 'Número de pasaporte' : 'Cédula (8 dígitos)'}><input className="input" name="document" defaultValue={passport ? old.slice(3) : initial ? cedula.slice(1) : old} placeholder={kind==='P' ? 'Número del pasaporte' : '12.345.678'} required maxLength={32} inputMode={kind === 'P' ? 'text' : 'numeric'} /></Field>
        <Field label="Teléfono / WhatsApp"><input className="input" type="tel" name="phone" defaultValue={info.phone ?? ''} autoComplete="tel" placeholder="+58 412 1234567" required maxLength={32} /></Field>
        <Field label="Fecha de nacimiento"><input className="input" name="birth" type="date" min="1900-01-01" max={new Date().toISOString().slice(0,10)} defaultValue={info.birth ?? ''} required /></Field>
        <Field label="Sexo para la categoría"><select className="input" name="gender" defaultValue={info.gender ?? ''} required><option value="">Selecciona</option><option value="F">Femenino</option><option value="M">Masculino</option></select></Field>
        {!linked && <ShirtField size={size} onChange={setSize}/>}
        {problem && <p role="alert" className="text-bad">{problem}</p>}
        <button type="submit" className="btn-lime">{disabled ? 'Enviando…' : linked ? 'Solicitar actualización' : 'Solicitar activación'}</button>
      </fieldset>
    </form>
  </Card>;
}


function PendingProfile({db}:{db:SupabaseClient}) {
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    const ctrl = new AbortController();
    let timer:number|undefined;
    async function poll() {
      try {
        if(!document.hidden) {
          const result=await db.rpc('rc_my_identity').abortSignal(ctrl.signal);
          if(ctrl.signal.aborted) return;
          if(result.error || !result.data) throw new Error();
          setFailed(false);
          if(['approved','rejected'].includes(result.data.state)) {
            window.location.reload(); return;
          }
        }
      } catch { if(!ctrl.signal.aborted) setFailed(true); }
      if(!ctrl.signal.aborted) timer=window.setTimeout(()=>void poll(),15000);
    }
    void poll();
    return ()=>{ctrl.abort();window.clearTimeout(timer);};
  },[db]);
  return <Card className="space-y-3">
    <h2 className="h-display text-xl">Perfil en revisión</h2>
    <p role="status">{failed?'No pudimos actualizar el estado. Reintentaremos en unos segundos.':'Guardamos tus datos. El estado se actualizará automáticamente.'}</p>
    <p className="text-sm">La inscripción a un torneo se realiza por separado.</p>
    <button type="button" className="btn-ghost" onClick={()=>window.location.reload()}>Actualizar ahora</button>
  </Card>;
}

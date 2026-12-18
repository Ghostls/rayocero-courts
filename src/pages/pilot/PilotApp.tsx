import { StaffManagement } from './StaffManagement';
import { DrawPlanner } from './DrawPlanner';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { QRCodeSVG } from 'qrcode.react';
import { Link, useHref, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowUpRight, CalendarDays, ClipboardList, Copy, Gift, LayoutDashboard, ListChecks, LogOut, Shuffle, Swords, Tv, UserRound, UserSquare2, UsersRound, Wallet } from 'lucide-react';
import { Card, Chip, Field, Logo, Modal } from '../../ui/kit';
import { cx, normDoc } from '../../lib/util';
import { ROLE_LABEL } from '../../lib/rbac';
import { TSTATUS_LABEL } from '../admin/labels';
import { ResultsDisplay } from './ResultsDisplay';
import { DrawDisplay, type Draw } from './MatchDisplay';
import { MatchOperations } from './MatchOperations';
import { DeskKitOperations } from './DeskKitOperations';
import { RegistrationCashOperations, Enrollment } from './RegistrationCashOperations';
import { TournamentManagement } from './TournamentManagement';
import { LiveDashboard } from './LiveDashboard';
import PlayerHub, { PlayerOpenEvents, IdentityPanel, type PlayerIdentityData } from './PlayerHub';
import PublicLanding, { registrationOpen, usePublicDiscipline } from './PublicLanding';
import type { Role, TStatus } from '../../types';


const DRAW_ROLES: Role[] = ['SUPERADMIN', 'DIRECTOR', 'ARBITRO_PRINCIPAL', 'ARBITRO_PADEL', 'ARBITRO_BT'];
const DESK_ROLES: Role[] = ['SUPERADMIN', 'DIRECTOR', 'MESA_TECNICA'];
const ERROR_NO_ACCOUNT = 'Esta cuenta todavía no tiene un rol asignado para este torneo.';
interface EventRow { id: string; code: string; name: string; venue: string; status: TStatus; schedule_published: boolean; reg_open_at: string | null; reg_close_at: string | null; contact_phone: string | null; tz: string; start_date: string; end_date: string; kit_rule: 'SOLO_CHECKIN' | 'CHECKIN_Y_ALGUN_PAGO' | 'CHECKIN_Y_PAGO_TOTAL' }
interface CategoryRow { id: string; name: string; sport: string; price_usd_cents: number; min_age: number | null; max_age: number | null }
interface Membership { role: Role; tournament_id: string | null }
type Profile = PlayerIdentityData;
type Module = 'panel' | 'parejas' | 'cuadros' | 'partidos' | 'resultados' | 'horarios' | 'mesa' | 'kits' | 'caja' | 'personal';
interface ModuleItem { id: Module; label: string; visible: boolean }
interface AccountAccess { userId: string; memberships: Membership[] | null }
const NO_MEMBERSHIPS: Membership[] = [];

function entryModule(roles: Role[]): Module {
  const staff = [...new Set(roles.filter(hasStaffRole))];
  if (staff.length !== 1) return 'panel';
  switch (staff[0]) {
    case 'ARBITRO_PRINCIPAL': return 'cuadros';
    case 'ARBITRO_PADEL':
    case 'ARBITRO_BT': return 'partidos';
    case 'RESULTADOS': return 'resultados';
    case 'MESA_TECNICA': return 'mesa';
    case 'CAJERO': return 'caja';
    case 'KITS': return 'kits';
    default: return 'panel';
  }
}

function accessKey(rows: Membership[]) {
  return rows.map(row => row.tournament_id + '/' + row.role).sort().join('|');
}

function hasStaffRole(role: Role) {
  return role !== 'JUGADOR' && role !== 'PUBLICO';
}

const MODULE_ICONS = {
  panel: LayoutDashboard,
  parejas: ClipboardList,
  cuadros: Shuffle,
  partidos: Swords,
  resultados: ListChecks,
  horarios: CalendarDays,
  mesa: UserSquare2,
  kits: Gift,
  caja: Wallet,
  personal: UsersRound,
} satisfies Record<Module, typeof LayoutDashboard>;
interface PilotData {
  tournament: EventRow | null; managed: EventRow[]; canCreate: boolean; isStaff: boolean; categories: CategoryRow[]; roles: Role[]; profile: Profile | null;
  courts: Map<string, string>; draws: Draw[];
  charges: { id: string; concept: string; amount_usd_cents: number }[];
  payments: { id: string; method: string; usd_equiv_cents: number; status: string }[];
}
type Result<T> = { data: T | null; error: { message: string } | null };
function read<T>(result: Result<T>): T | null {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

// El catálogo decide la disponibilidad. El reloj local solo explica la ventana prevista.
function RegistrationPanel({ db, event, disabled, edit }: {
  db: SupabaseClient; event: EventRow; disabled: boolean; edit: () => void;
}) {
  type CatalogState = 'loading'|'listed'|'absent'|'unknown';
  const [{ check, now }, setResult] = useState<{check:CatalogState; now:number}>({check:'loading', now:Date.now()});
  const published = event.status === 'INSCRIPCIONES_ABIERTAS';
  useEffect(() => {
    if (!published) return;
    let active = true;
    let request: AbortController | undefined;
    async function refresh() {
      if (request || !active || document.hidden) return;
      const current = new AbortController();
      request = current;
      const timer = window.setTimeout(() => current.abort(), 10000);
      let result: CatalogState = 'unknown';
      try {
        const { data, error } = await db.rpc('rc4_open_events').abortSignal(current.signal);
        if (!error && Array.isArray(data) && data.every(id => typeof id === 'string')) {
          result = data.includes(event.id) ? 'listed' : 'absent';
        }
      } catch {
        // Una lectura fallida no implica que la publicación haya fallado.
      } finally {
        window.clearTimeout(timer);
        request = undefined;
        if (active) setResult({check:result, now:Date.now()});
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [db, event.id, published]);

  function local(value: string | null) {
    if (!value) return 'Sin definir';
    try {
      return new Intl.DateTimeFormat('es-VE', { dateStyle:'medium', timeStyle:'medium', timeZone:event.tz }).format(new Date(value));
    } catch { return 'Revisar fecha o zona'; }
  }
  const start = event.reg_open_at, end = event.reg_close_at;
  const listed = published && check === 'listed';
  const [title, help] = event.status === 'BORRADOR'
    ? ['Pendiente de publicación', 'Guardar las fechas deja el torneo en borrador. En el editor, confirma «Publicar inscripciones».']
    : !published ? ['Inscripciones cerradas', 'Puedes revisar las fechas y volver a abrir el registro.']
    : check === 'loading' ? ['Consultando catálogo…', 'Comprobando el código del torneo.']
    : listed ? ['En el catálogo de inscripción', 'El catálogo que consulta Mi perfil incluye este torneo.']
    : check === 'unknown' ? ['Catálogo sin verificar', 'Pulsa Actualizar para repetir la consulta sin volver a guardar.']
    : start && Date.parse(start) > now ? ['Apertura programada', 'Todavía no figura en el catálogo. Comprueba la apertura a la hora de la sede.']
    : end && Date.parse(end) <= now ? ['Plazo vencido', 'Revisa la fecha de cierre antes de volver a habilitar la inscripción.']
    : ['Fuera del catálogo', 'Revisa las categorías, las fechas y la habilitación web en el editor.'];
  return <section aria-label="Inscripción web" className="min-w-0 rounded-3xl border border-white/15 bg-gradient-to-br from-[#243534] to-[#101617] p-4 sm:p-5">
    <div className="flex items-center justify-between gap-3 text-xs font-semibold uppercase tracking-wider">
      <span className="text-white/80">Inscripción web</span>
      <span className="min-w-0 truncate rounded-full border border-white/20 bg-black/20 px-3 py-1">{event.code}</span>
    </div>
    <div role="status" className="my-4">
      <h3 className={cx('text-xl font-semibold leading-tight tracking-tight sm:text-2xl',
        listed ? 'text-lime' : published && ['unknown','absent'].includes(check) ? 'text-warn' : 'text-paper')}>{title}</h3>
      <p className="mt-1 text-sm text-white/80">{help}</p>
    </div>
    <dl className="grid gap-3 border-t border-white/15 pt-3 sm:grid-cols-2">
      {([['Apertura',start],['Cierre',end]] as const).map(([key,value]) =>
        <div key={key}><dt className="text-xs text-white/70">{key}</dt>
          <dd className="text-sm font-semibold tabular-nums">{local(value)}</dd></div>)}
    </dl>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <span className="break-all text-xs text-white/75">{event.tz}</span>
      <button type="button" className="btn-lime min-h-[44px] w-full sm:w-auto" onClick={edit} disabled={disabled}>
        {published ? 'Gestionar inscripciones web' : 'Revisar y publicar'} <ArrowUpRight size={17} aria-hidden="true" />
      </button>
    </div>
  </section>;
}

async function load(db: SupabaseClient, userId: string | null, selectedModule: Module | undefined, selectedId: string, profileOnly: boolean, memberships: Membership[]): Promise<PilotData> {
  const fields = 'id,code,name,venue,status,schedule_published,tz,start_date,end_date,kit_rule,reg_open_at,reg_close_at,contact_phone';
  const eventQuery = db.from('tournaments').select(fields).eq('demo', false);
  if (!userId) eventQuery.not('status','in','(BORRADOR,ARCHIVADO)');
  const [eventResult, profileResult] = await Promise.all([
    profileOnly || !selectedId || userId ? null : eventQuery.eq('id',selectedId).maybeSingle<EventRow>(),
    userId ? db.from('players').select('id,first_name,last_name,code').eq('auth_user_id', userId).maybeSingle<Profile>() : null,
  ]);

  const defaultTournament = eventResult ? read(eventResult) : null;
  const profile = profileResult ? read(profileResult) : null;
  const manager = memberships.filter(row => hasStaffRole(row.role));
  const canCreate = manager.some(row => row.role==='SUPERADMIN' && row.tournament_id===null);
  let managed: EventRow[] = [];
  if (!profileOnly && manager.length) {
    const query=db.from('tournaments').select(fields).eq('demo',false).order('start_date',{ascending:false}).order('id');
    const managedIds=manager.flatMap(row => row.tournament_id ? [row.tournament_id] : []);
    const scope=manager.some(row => row.tournament_id===null) ? query : query.in('id',managedIds);
    managed=read(await scope.returns<EventRow[]>()) ?? [];
  }
  const tournament = selectedId ? (userId ? managed.find(row => row.id===selectedId) ?? null : defaultTournament)
    : managed.length===1 ? managed[0] : null;
  const roles = memberships
    .filter(row => row.tournament_id === null || row.tournament_id === tournament?.id)
    .map(row => row.role);
  const module = selectedModule ?? entryModule(roles);
  const cashEnabled = roles.some(role => ['SUPERADMIN', 'DIRECTOR', 'CAJERO', 'MESA_TECNICA'].includes(role)) || !!profile;
  const result: PilotData = { tournament, managed, canCreate, isStaff: memberships.some(row => hasStaffRole(row.role)), profile, roles: [...new Set(roles)], categories: [], courts: new Map(), draws: [], charges: [], payments: [] };
  if (!tournament) return result;
  const id = tournament.id;
  const [categories, courts, charges, payments, draws] = await Promise.all([
    db.from('categories').select('id,name,sport,price_usd_cents,min_age,max_age').eq('tournament_id', id).order('priority').returns<CategoryRow[]>(),
    db.from('courts').select('id,name').eq('tournament_id', id).returns<{id: string; name: string}[]>(),
    cashEnabled && module === 'caja' ? db.from('charges').select('id,concept,amount_usd_cents').eq('tournament_id', id).order('created_at', {ascending: false}).limit(50).returns<PilotData['charges']>() : null,
    cashEnabled && module === 'caja' ? db.from('payments').select('id,method,usd_equiv_cents,status').eq('tournament_id', id).order('created_at', {ascending: false}).limit(50).returns<PilotData['payments']>() : null,
    module === 'cuadros' && roles.some(role => DRAW_ROLES.includes(role))
      ? db.from('draws').select('id,category_id,phase,size,byes,version,categories!inner(tournament_id)')
        .eq('categories.tournament_id', id).eq('active', true).order('category_id').order('phase').returns<Draw[]>() : null,
  ]);
  result.categories = read(categories) ?? [];
  result.courts = new Map((read(courts) ?? []).map(row => [row.id, row.name]));
  result.charges = charges ? read(charges) ?? [] : [];
  result.payments = payments ? read(payments) ?? [] : [];
  result.draws = draws ? read(draws) ?? [] : [];

  return result;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'No se pudo completar la operación.';
}

function FloatingNav({ items, current, busy, onSelect }: {
  items: ModuleItem[]; current: Module; busy: boolean; onSelect: (id: Module) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const container = bar.current;
    const button = active.current;
    if (!container || !button) return;

    const bounds = container.getBoundingClientRect();
    const item = button.getBoundingClientRect();
    if (item.left < bounds.left || item.right > bounds.right) {
      container.scrollLeft += item.left - bounds.left - (bounds.width - item.width) / 2;
    }
  }, [current]);

  return (
    <nav aria-label="Módulos del torneo" className="no-print fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-3">
      <motion.div ref={bar} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        className="glass-strong flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1.5 shadow-2xl shadow-black/60">
        {items.filter(item => item.visible).map(item => {
          const Icon = MODULE_ICONS[item.id];
          const isActive = item.id === current;
          return (
            <button key={item.id} ref={isActive ? active : undefined} type="button" aria-label={item.label}
              aria-current={isActive ? 'page' : undefined} disabled={busy} onClick={() => onSelect(item.id)}
              className={cx('flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-full px-3.5 py-2.5 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lime',
                isActive ? 'bg-lime text-ink' : 'text-white/60 hover:bg-white/5 hover:text-paper', busy && 'opacity-60')}>
              <Icon size={16} aria-hidden="true" />
              <span className="inline">{item.label}</span>
            </button>
          );
        })}
      </motion.div>
    </nav>
  );
}

interface PilotScreen {
  view: 'event' | 'profile' | 'login' | 'signup';
  publicEvent?: { id: string; registration: boolean };
  authDestination?: 'event' | 'profile';
}

export default function PilotApp({ db }: { db: SupabaseClient }) {
  const [session, setSession] = useState<Session | null | undefined>();
  const [access, setAccess] = useState<AccountAccess>();
  const [accessRetry, retryAccess] = useState(0);
  const userId = session?.user.id;
  const currentAccess = access?.userId === userId ? access : undefined;
  const isStaff = currentAccess?.memberships?.some(row => hasStaffRole(row.role)) ?? false;
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const location = useLocation();
  const go = useNavigate();
  const discipline = usePublicDiscipline();
  const screen = location.state as PilotScreen | null;
  const screenView = screen?.view ?? 'home';
  const authDestination = screen?.authDestination ?? (screenView === 'profile' ? 'profile' : 'event');
  const requestedView = session && (screenView === 'login' || screenView === 'signup') ? authDestination : screenView;
  const publicEvent = screenView === 'event' ? screen?.publicEvent : undefined;
  const staffEntry = requestedView === 'event' && !publicEvent;
  const needsAccount = requestedView === 'profile' || staffEntry;
  const view = session === null && needsAccount ? 'login'
    : session && currentAccess?.memberships && staffEntry && !isStaff ? 'profile' : requestedView;
  const welcome = view === 'home' && !discipline;
  const main = useRef<HTMLElement>(null);
  const previousLocation = useRef(location.key);
  const [notice, setNotice] = useState('');

  // Al volver con el navegador, se recupera también la pantalla que abrió el torneo.
  function enter(next: PilotScreen, replace = false) {
    setError('');
    setNotice('');
    go(location.pathname, { state: next, replace });
  }

  useEffect(() => {
    if (previousLocation.current === location.key) return;
    previousLocation.current = location.key;
    main.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [location.key]);

  function openProfile() {
    if (publicEvent) sessionStorage.setItem('rc.pendingTournament',publicEvent.id);
    enter(session ? { view: 'profile' } : { view: 'login', authDestination: 'profile' });
  }

  function openPanel() {
    enter(session ? { view: 'event' } : { view: 'login', authDestination: 'event' });
  }

  useEffect(() => {
    const { data: { subscription } } = db.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => subscription.unsubscribe();
  }, [db]);

  useEffect(() => {
    if (!userId) { setAccess(undefined); return; }
    let disposed = false;
    let request: AbortController | undefined;
    const refresh = async () => {
      if (disposed || request) return;
      const current = new AbortController();
      request = current;
      const timeout = window.setTimeout(() => current.abort(), 15000);
      let rows: Membership[] | null = null;
      try {
        const result = await db.from('staff_members').select('role,tournament_id')
          .eq('auth_user_id', userId).abortSignal(current.signal).returns<Membership[]>();
        if (!result.error && !current.signal.aborted) rows = result.data ?? [];
      } catch {
        // Un error de red no equivale a una cuenta sin roles.
      } finally {
        window.clearTimeout(timeout);
        request = undefined;
      }
      if (disposed) return;
      const memberships = rows;
      setAccess(previous => {
        if (previous?.userId === userId && previous.memberships) {
          if (memberships && accessKey(previous.memberships) === accessKey(memberships)) return previous;
          if (!memberships && !previous.memberships.some(r => hasStaffRole(r.role))) return previous;
        }
        return { userId, memberships };
      });
    };
    const foreground = () => { if (document.visibilityState !== 'hidden') void refresh(); };
    void refresh();
    const interval = window.setInterval(foreground, 30000);
    window.addEventListener('focus', foreground);
    window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      disposed = true;
      request?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', foreground);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [db, userId, accessRetry]);

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = new FormData(form);
    const email = String(input.get('email')).trim();
    const password = String(input.get('password'));
    setPending(true);
    setError('');
    setNotice('');
    try {
      if (view === 'signup') {
        const { data, error } = await db.auth.signUp({
          email, password,
          options: {
            emailRedirectTo: window.location.origin + window.location.pathname,
            data: { courts_first_name: String(input.get('first_name')).trim(), courts_last_name: String(input.get('last_name')).trim() },
          },
        });
        if (error) throw error;
        enter({ view: data.session ? authDestination : 'login', authDestination }, true);
        if (!data.session) setNotice('Revisa tu correo para confirmar el registro. Si ya tienes cuenta, inicia sesión.');
      } else {
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
        enter({ view: authDestination }, true);
      }
    } catch (error) {
      setError(message(error));
    } finally {
      const field = form.elements.namedItem('password');
      if (field instanceof HTMLInputElement) field.value = '';
      setPending(false);
    }
  }

  async function signOut() {
    setPending(true);
    setError('');
    try {
      const { error } = await db.auth.signOut({ scope: 'local' });
      if (error) throw error;
      setNotice('');
      sessionStorage.removeItem('rc.pendingTournament');
      setAccess(undefined);
      go('/', { replace: true });
    } catch (error) { setError(message(error)); }
    finally { setPending(false); }
  }

  function openTournament(id: string, registration: boolean) {
    sessionStorage.removeItem('rc.pendingTournament');
    enter({ view: 'event', publicEvent: { id, registration } });
  }

  return (
    <div className={cx("relative min-h-screen", welcome ? "rc-welcome-shell rc-public-shell" : view==='event' ? "pb-28" : "rc-public-shell pb-8")}>
      <header className="no-print sticky top-0 z-30 border-b border-white/5 bg-ink/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3">
          <button type="button" aria-label="Inicio de Rayocero Courts" disabled={pending} onClick={() => { setError(''); setNotice(''); go('/'); }}><Logo /></button>
          {welcome && <h1 className="rc-welcome-title">Elige tu disciplina</h1>}
          {!welcome && session !== undefined && <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:gap-2">
            {view !== 'home' && !pending && <Link className="btn-ghost btn-sm" to={discipline ? location.pathname : '/'}>
              {discipline ? `Volver a ${discipline.name}` : 'Disciplinas'}
            </Link>}
            {session ? <>
              {isStaff && (view==='home' || view==='profile' || !!publicEvent) && <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={openPanel}>Panel</button>}
              {view!=='profile' && !isStaff && <button type="button" className="btn-ghost btn-sm" aria-label="Mi perfil" disabled={pending} onClick={openProfile}>
                <UserRound size={15} aria-hidden="true" /><span className="hidden sm:inline">Mi perfil</span>
              </button>}
              <button type="button" className="btn-ghost btn-sm shrink-0" aria-label="Cerrar sesión" disabled={pending} onClick={() => void signOut()}>
                <LogOut size={14} aria-hidden="true" /><span className="hidden sm:inline">Cerrar sesión</span>
              </button>
            </> : <>
              {view!=='login' && <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={openPanel}>Iniciar sesión</button>}
              {view!=='signup' && <button type="button" className="btn-lime btn-sm" disabled={pending} onClick={() => enter({ view: 'signup', authDestination: 'profile' })}>Crear cuenta</button>}
            </>}
          </div>}
        </div>
      </header>
      <main ref={main} tabIndex={-1} className={welcome ? "rc-welcome-main" : "mx-auto max-w-7xl space-y-5 px-4 py-6 focus:outline-none"}>
        {view==='profile' && sessionStorage.getItem('rc.pendingTournament') && <button className="btn-lime mb-4" type="button"
          onClick={()=>openTournament(sessionStorage.getItem('rc.pendingTournament')!,true)}>Volver a la inscripción</button>}
        {error && <p role="alert"  className="text-bad">{error}</p>}
        {notice && <p className="text-lime" role="status">{notice}</p>}
        {view==='home' ? <PublicLanding db={db} onProfile={openProfile} onTournament={openTournament} /> : session === undefined ? <p role="status">Comprobando sesión…</p> : (view==='login' || view==='signup') && !session ? (
          <Card className="mx-auto max-w-md space-y-4">
            <h1 className="h-display text-2xl">{view === 'signup' ? 'Paso 1 de 2 · Crear cuenta' : 'Iniciar sesión'}</h1>
             {view === 'signup' && <p>Confirma tu correo y completa tus datos de identidad en Mi perfil. Si ya tienes cuenta, inicia sesión.</p>}
            <form key={view} className="space-y-4" onSubmit={authenticate}>
              <fieldset className="space-y-4" disabled={pending}>
                {view === 'signup' && <>
                  <Field label="Nombres"><input className="input" name="first_name" autoComplete="given-name" maxLength={80} required /></Field>
                  <Field label="Apellidos"><input className="input" name="last_name" autoComplete="family-name" maxLength={80} required /></Field>
                </>}
                <Field label="Correo"><input className="input" name="email" type="email" autoComplete="username" required /></Field>
                <Field label="Contraseña" hint={view === 'signup' ? 'Mínimo 8 caracteres.' : undefined}><input className="input" name="password" type="password" minLength={view === 'signup' ? 8 : undefined} autoComplete={view === 'signup' ? 'new-password' : 'current-password'} required /></Field>
                <button className="btn-lime">{pending ? 'Procesando…' : view === 'signup' ? 'Registrarme' : 'Entrar'}</button>
              </fieldset>
            </form>
          </Card>
        ) : needsAccount && session && !currentAccess?.memberships ? (
          currentAccess ? <Card className="space-y-3">
            <p role="alert">No pudimos verificar el acceso de tu cuenta.</p>
            <button type="button" className="btn-ghost" onClick={() => { setAccess(undefined); retryAccess(value => value + 1); }}>Reintentar</button>
          </Card> : <p role="status">Comprobando acceso…</p>
        ) : <TournamentDesk key={`${session?.user.id ?? 'public'}:${view}:${publicEvent?.id ?? 'default'}:${publicEvent ? '' : accessKey(currentAccess?.memberships ?? [])}`}
          signedIn={!!session} db={db} user={publicEvent ? null : session?.user ?? null}
          memberships={publicEvent ? NO_MEMBERSHIPS : currentAccess?.memberships ?? NO_MEMBERSHIPS} firstTournament={view==='event' ? publicEvent?.id : undefined}
          registrationRequested={view==='event' && !!publicEvent?.registration} profileOnly={view==='profile'}
          onTournament={openTournament} onProfile={openProfile} />}
      </main>
    </div>
  );
}

function TournamentDesk({ db, signedIn, user, memberships, firstTournament, registrationRequested, profileOnly, onTournament, onProfile }: {
  db: SupabaseClient; signedIn:boolean; user: User | null; firstTournament?: string; registrationRequested: boolean; profileOnly: boolean;
  memberships: Membership[];
  onTournament: (id: string, registration: boolean) => void;
  onProfile: () => void;
}) {
  const userId = user?.id ?? null;
  const [data, setData] = useState<PilotData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedModule, setModule] = useState<Module>();
  const module = selectedModule ?? entryModule(data?.roles ?? []);
  const [revision, setRevision] = useState(0);
  const [selectedTournament, setSelectedTournament] = useState(firstTournament ?? '');
  const [management, setManagement] = useState<'create'|'edit'>();
  const [managementBusy, setManagementBusy] = useState(false);
  const [resultCategory, setResultCategory] = useState('');
  const [cashPair, setCashPair] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const roleLabel = data?.roles.map(role => ROLE_LABEL[role]).join(' · ')
    || (data?.profile ? ROLE_LABEL.JUGADOR : '');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void load(db,userId,selectedModule,selectedTournament,profileOnly,memberships)
      .then(next => { if (active) setData(next); })
      .catch(error => { if (active) { setData(null); setError(message(error)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [db,selectedModule,revision,userId,selectedTournament,profileOnly,memberships]);

  async function act(name: string, params: Record<string, unknown>, success: (result: unknown) => string): Promise<boolean> {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = read(await db.rpc(name, params));
      setNotice(success(result));
      setRevision(value => value + 1);
      return true;
    } catch (error) {
      setError(message(error));
      return false;
    } finally { setBusy(false); }
  }

  if (!data) return <div className="space-y-4">
    {loading && <p role="status">Cargando torneo…</p>}
    {error && <><p role="alert" className="text-bad">{error}</p><button className="btn-ghost" onClick={() => setRevision(value => value + 1)}>Reintentar</button></>}
  </div>;
  const t = data.tournament;
  const direct = data.roles.some(r=>r==='SUPERADMIN'||r==='DIRECTOR');
  const canEdit = !!t && t.status!=='ARCHIVADO' && direct && data.managed.some(row => row.id===t.id);
  const canManage = data.managed.length>0 || data.canCreate;
  const closeManagement = () => { if (!managementBusy) setManagement(undefined); };
  function chooseTournament(id: string) {
    setSelectedTournament(id);
    setResultCategory('');
    setCashPair('');
    setModule(undefined);
    setLoading(true);
    setData(null);
  }
  const managerDialog = <Modal open={!!management} title={management==='create'?'Crear torneo':'Editar torneo'} onClose={closeManagement} wide>
    {(management==='create' && data.canCreate || management==='edit' && t && canEdit) &&
      <TournamentManagement key={management==='edit'?t?.id:'new'} db={db} tournament={management==='edit'?t?.id:undefined}
        onClose={closeManagement} onBusy={setManagementBusy} onSaved={(id, action) => {
          setManagement(undefined);
          setNotice(management==='create' ? 'Borrador creado. Revisa las fechas para publicar.'
            : action==='open' ? 'Solicitud de publicación guardada. Consulta el estado de inscripción web.'
            : action==='close' ? 'Cierre de inscripciones guardado.'
            : t?.status==='BORRADOR' ? 'Borrador guardado. Falta publicar las inscripciones.' : 'Configuración guardada.');
          if (management==='create') chooseTournament(id);
          setRevision(value => value+1);
        }} />}
  </Modal>;
  const needsProfile = user && !data.isStaff && !data.profile;
  const onboarding = needsProfile ? <IdentityPanel key={user.id} db={db}
    first={user.user_metadata.courts_first_name} last={user.user_metadata.courts_last_name} /> : null;
  if (profileOnly && data.profile) return <PlayerHub key={data.profile.id} db={db} profile={data.profile} onTournament={onTournament} />;
  if (profileOnly) return <div className="mx-auto max-w-xl space-y-4">
    <h1 className="h-display text-3xl">Mi perfil</h1>
    {error && <p role="alert" className="text-bad">{error}</p>}
    {notice && <p role="status" className="text-lime">{notice}</p>}
    {needsProfile && <PlayerOpenEvents db={db} onTournament={onTournament} />}
    {onboarding ??
      <Card><p className="text-sm text-white/75">Esta cuenta pertenece al equipo del torneo.</p></Card>}
  </div>;
  if (!t) return <>
    {error && <p className="text-bad" role="alert">{error}</p>}
    {notice && <p className="text-lime" role="status">{notice}</p>}
    {onboarding}
    {data.profile && <PlayerIdentity profile={data.profile} />}
    {data.managed.length>0 ? <Card className="space-y-3">
      <h1 className="h-display text-2xl">Selecciona un torneo</h1>
      {data.managed.map(row=><button className="btn-ghost w-full" type="button" key={row.id} onClick={()=>chooseTournament(row.id)}>
        {row.name} · {row.start_date} · {TSTATUS_LABEL[row.status]}</button>)}
    </Card> : data.isStaff ? <Card><h1 className="h-display text-xl">Rayocero Courts</h1><p className="mt-2 text-white/70">{ERROR_NO_ACCOUNT}</p></Card>
      : <PublicLanding db={db} onTournament={onTournament} onProfile={onProfile} catalogOnly />}
    {data.canCreate && <ProfileQueue db={db} />}
    {data.canCreate && <button type="button" className="btn-lime" onClick={() => setManagement('create')}>Crear torneo</button>}
    {managerDialog}
  </>;
  const canDesk = data.roles.some(role => DESK_ROLES.includes(role));
  const canKit = data.roles.some(role => ['SUPERADMIN', 'DIRECTOR', 'KITS'].includes(role));
  const canSeePairs = canDesk || canKit || data.roles.includes('CAJERO') || data.profile;
  const cashStaff = data.roles.some(role => ['SUPERADMIN','DIRECTOR','CAJERO','MESA_TECNICA'].includes(role));
  const canSeeCash = cashStaff || data.profile;
  const canOperateCash = cashStaff && !['FINALIZADO','ARCHIVADO'].includes(t.status);
  const canSeeSchedule = (t.status !== 'BORRADOR' && t.schedule_published)
    || data.roles.some(role => [...DRAW_ROLES, 'MESA_TECNICA', 'RESULTADOS'].includes(role));
  const titles = new Map(data.categories.map(row => [row.id, row.name]));
  const preferred = data.categories.find(item => item.id === resultCategory);
  const resultCategories = preferred ? [preferred, ...data.categories.filter(item => item.id !== preferred.id)] : data.categories;
  const disabled = busy || loading;
  const modules: ModuleItem[] = [
    { id: 'panel', label: userId ? 'Panel' : 'Resumen', visible: true },
    { id: 'personal', label: 'Personal', visible: data.canCreate },
    { id: 'parejas', label: data.profile && !data.roles.length ? 'Mis inscripciones' : 'Parejas', visible: !!canSeePairs },
    { id: 'cuadros', label: 'Cuadros', visible: data.roles.some(role => DRAW_ROLES.includes(role)) },
    { id: 'partidos', label: 'Partidos', visible: true },
    { id: 'resultados', label: 'Resultados', visible: data.roles.some(role => [...DRAW_ROLES,'RESULTADOS'].includes(role)) },
    { id: 'horarios', label: 'Horarios', visible: true },
    { id: 'mesa', label: 'Mesa técnica', visible: canDesk },
    { id: 'kits', label: 'Kits', visible: canKit },
    { id: 'caja', label: 'Caja', visible: !!canSeeCash },
  ];

  const dashboardDestinations = (['mesa','kits','caja','cuadros','partidos','resultados','horarios','parejas','personal'] as const)
    .filter(id => modules.some(item => item.id===id && item.visible)
      && (!['horarios','partidos'].includes(id) || canSeeSchedule));

  function openModule(next: Module, preferred = '') {
    if (next === module || !modules.some(item => item.id===next && item.visible)) return;
    window.scrollTo(0,0);
    setResultCategory(next === 'resultados' ? preferred : '');
    setCashPair(next === 'caja' ? preferred : '');
    setLoading(true);
    setNotice('');
    setModule(next);
  }

  return <>
    <section className="space-y-2">
      <p className="label">{roleLabel || ROLE_LABEL.PUBLICO}</p>
      <h1 className="h-display text-2xl [overflow-wrap:anywhere] sm:text-4xl">{t.name}</h1>
      <p className="text-white/70">{t.venue} · {TSTATUS_LABEL[t.status]}</p>
      {module !== 'panel' && data.managed.length > 1 &&
        <button type="button" className="btn-ghost min-h-[44px]" disabled={disabled} onClick={() => chooseTournament('')}>Cambiar torneo</button>}
      {userId && !data.roles.length && !data.profile && <p className="text-white/70">Completa tu perfil para entrar como jugador.</p>}
      <button className="btn-ghost btn-sm" disabled={disabled} onClick={() => setRevision(value => value + 1)}>{loading ? 'Actualizando…' : 'Actualizar'}</button>
    </section>
    {notice && <p className="text-lime" role="status">{notice}</p>}
    {error && <p className="text-bad" role="alert">{error}</p>}
    {loading && <p role="status" className="text-sm text-white/60">Cargando módulo…</p>}
    {module === 'personal' && data.canCreate && <StaffManagement key={t.id + '-' + revision}
      db={db} tournament={t.id} title={t.name} timeZone={t.tz} />}
    {module === 'panel' && data.roles.some(role => [...DRAW_ROLES,'MESA_TECNICA','RESULTADOS','CAJERO','KITS'].includes(role)) &&
      <LiveDashboard key={`dashboard-${t.id}`} db={db} tournament={t} revision={revision} roles={data.roles} destinations={dashboardDestinations}
        canRegisterPayment={canOperateCash} open={openModule} />}
    {module === 'panel' && data.canCreate && <ProfileQueue db={db} />}
    {module === 'panel' && canManage && <Card className="space-y-3">
      <h2 className="h-display text-base">Gestión de torneos</h2>
      {data.managed.length > 0 && <Field label="Torneo seleccionado">
        <select className="input" value={t.id} disabled={disabled} onChange={event => {
          setNotice('');
          chooseTournament(event.target.value);
        }}>
          {!data.managed.some(row => row.id===t.id) && <option value={t.id}>{t.name}</option>}
          {data.managed.map(row => <option key={row.id} value={row.id}>{row.name} · {TSTATUS_LABEL[row.status]}</option>)}
        </select>
      </Field>}
      {canEdit && !loading && ['BORRADOR','INSCRIPCIONES_ABIERTAS','INSCRIPCIONES_CERRADAS'].includes(t.status) &&
        <RegistrationPanel key={t.id} db={db} event={t} disabled={disabled} edit={() => setManagement('edit')} />}
      <div className="flex flex-wrap gap-2">
        {data.canCreate && <button type="button" className="btn-ghost min-h-[44px]" disabled={disabled} onClick={() => openModule('personal')}>Gestionar personal</button>}
        {data.canCreate && <button type="button" className="btn-lime btn-sm" disabled={disabled} onClick={() => setManagement('create')}>Crear torneo</button>}
        {canEdit && <button type="button" className="btn-ghost btn-sm" disabled={disabled} onClick={() => setManagement('edit')}>Editar torneo</button>}
      </div>
    </Card>}
    {module === 'panel' && direct && data.managed.some(event => event.id === t.id) &&
      <TVShareCard key={`tv-${t.id}`} tournament={t} db={db} onPublished={() => setRevision(value => value+1)} />}
    {managerDialog}
    {module==='panel' && !userId && (registrationRequested || registrationOpen(t) || signedIn) &&
      <Enrollment key={t.id} db={db} tournament={t.id} title={t.name} categories={data.categories}
        signedIn={signedIn} onProfile={onProfile} />}
    {module==='parejas' && direct && <Enrollment key={t.id} db={db} tournament={t.id} title={t.name}
      categories={data.categories} admin signedIn onChange={()=>setRevision(x=>x+1)} />}
    {module === 'panel' && !data.isStaff && <Card className="space-y-3">
      <h2 className="h-display text-lg">Partidos y horarios</h2>
      {canSeeSchedule ? <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={() => openModule('partidos')}>Ver partidos</button>
        <button type="button" className="btn-lime btn-sm" onClick={() => openModule('horarios')}>Ver horarios</button>
      </div> : <p className="text-sm text-white/70">{registrationOpen(t) ? 'El calendario de partidos se publicará después. Puedes inscribirte y marcar tu disponibilidad desde el formulario.' : 'La organización todavía no ha publicado el calendario.'}</p>}
    </Card>}
    {module === 'panel' && onboarding}
    {module === 'panel' && data.profile && <PlayerIdentity profile={data.profile} />}
    {module === 'parejas' && canDesk && <PairForm categories={data.categories} disabled={disabled || t.status==='FINALIZADO' || t.status==='ARCHIVADO'} save={(category, players) => act(
      'courts_pilot_register_pair', { p_tournament: t.id, p_category: category, p_players: players }, code => `Inscripción registrada · ${code}`,
    )} />}
    {module === 'parejas' && canSeePairs && <RegistrationCashOperations key={t.id+"-parejas"} tournamentCode={t.code} db={db} mode="parejas"
      tournament={t.id} timeZone={t.tz} titles={titles} revision={revision} canPost={false} canConfirm={false}
      canSearchDocument={canDesk || cashStaff} openCash={cashStaff ? pairId => openModule('caja',pairId) : undefined} />}
    {((module === 'mesa' && canDesk) || (module === 'kits' && canKit)) &&
      <DeskKitOperations key={t.id + module} readOnly={['BORRADOR','FINALIZADO','ARCHIVADO'].includes(t.status)}
        openCash={cashStaff ? pairId => openModule('caja',pairId) : undefined} db={db} mode={module} tournament={t.id} timeZone={t.tz} rule={t.kit_rule}
        titles={titles} revision={revision} canManageStock={data.roles.some(role => role==='SUPERADMIN' || role==='DIRECTOR')} />}
    {module === 'cuadros' && !loading && modules.some(item => item.id === 'cuadros' && item.visible) &&
      <div className="space-y-4">
       {data.roles.some(role=>['SUPERADMIN','DIRECTOR','ARBITRO_PRINCIPAL'].includes(role)) && !['FINALIZADO','ARCHIVADO','BORRADOR'].includes(t.status) &&
         <DrawPlanner director={data.roles.some(role=>role==='SUPERADMIN'||role==='DIRECTOR')} db={db} tournament={t.id} titles={titles} refresh={()=>setRevision(v=>v+1)}/>}
       {(data.draws.length>0||!data.roles.some(role=>['SUPERADMIN','DIRECTOR','ARBITRO_PRINCIPAL'].includes(role)))&&<DrawDisplay db={db} tournamentId={t.id} draws={data.draws} titles={titles} courts={data.courts} timeZone={t.tz} revision={revision}/>}
      </div>}
    {module === 'resultados' && !loading && modules.some(item => item.id === 'resultados' && item.visible) &&
      <ResultsDisplay db={db} tournamentId={t.id} categories={resultCategories} courts={data.courts}
        timeZone={t.tz} roles={data.roles} revision={revision} />}
    {(module === 'partidos' || module === 'horarios') && (canSeeSchedule
      ? <MatchOperations key={module} mode={module} db={db} tournament={t} titles={titles} roles={data.roles}
          revision={revision} onResults={(category: string) => openModule('resultados', category)} />
      : <Card><p className="text-white/70">La organización todavía no ha publicado el calendario.</p></Card>)}
    {module === 'caja' && cashStaff && <RegistrationCashOperations key={t.id+"-caja"} tournamentCode={t.code} db={db} mode="caja"
      tournament={t.id} timeZone={t.tz} titles={titles} revision={revision} preferredPair={cashPair}
      canPost={canOperateCash} canConfirm={canOperateCash} canCreateCharge={canOperateCash && data.roles.includes('SUPERADMIN')} canSearchDocument />}
    {module === 'caja' && canSeeCash && <Card className="space-y-3">
      <h2 className="h-display text-xl">Cargos y pagos recientes</h2>
      {!(data.charges.length || data.payments.length) && <p className="text-white/60">Todavía no hay movimientos visibles para esta cuenta.</p>}
      <ul className="space-y-2">
        {data.charges.map(charge => <li key={charge.id}>{charge.concept} · USD {(charge.amount_usd_cents / 100).toFixed(2)}</li>)}
        {data.payments.map(payment => <li key={payment.id}>{payment.method.replaceAll('_',' ')} · USD {(payment.usd_equiv_cents / 100).toFixed(2)} · {payment.status}</li>)}
      </ul>
    </Card>}
    {module === 'panel' && <Card className="space-y-3">
      <h2 className="h-display text-xl">Categorías</h2>
      <p className="text-sm text-white/65">{data.categories.length} categorías · {data.courts.size} canchas</p>
      <ul className="grid gap-2 sm:grid-cols-2">{data.categories.map(category => <li key={category.id} className="text-sm text-white/80">{category.name}</li>)}</ul>
    </Card>}
    <FloatingNav items={modules} current={module} busy={busy} onSelect={openModule} />
  </>;
}

function TVShareCard({ tournament, db, onPublished }: {
  tournament: EventRow; db: SupabaseClient; onPublished: () => void;
}) {
  const href = useHref(`/tv/${encodeURIComponent(tournament.code)}`);
  const url = new URL(href, window.location.href).href;
  const [feedback, setFeedback] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const linkInput = useRef<HTMLInputElement>(null);
  const available = tournament.schedule_published && !['BORRADOR', 'ARCHIVADO'].includes(tournament.status);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

  async function publishSchedule() {
    if (publishing) return;
    setPublishing(true);
    setPublishError('');
    try {
      const { error } = await db.rpc('courts_publish_schedule',{p_tournament:tournament.id});
      if (error) throw new Error(error.code === 'PGRST202' || error.code === '42883'
        ? 'Aplica la migración 021 en Supabase para habilitar la publicación.' : error.message);
      setFeedback('Agenda publicada. El enlace de Rayocero TV ya está disponible.');
      onPublished();
    } catch (error) {
      setPublishError(message(error));
    } finally {
      setPublishing(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('Enlace copiado. Compártelo con el equipo que opera la TV.');
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setFeedback('Enlace seleccionado. Cópialo con Ctrl+C o desde el menú del navegador.');
    }
  }

  return <Card className="space-y-3 border-lime/25">
    <h2 className="h-display flex items-center gap-2 text-lg"><Tv size={20} className="text-lime" aria-hidden="true" /> Rayocero TV</h2>
    {available ? <>
      <Field label="Enlace para Smart TV">
        <input ref={linkInput} className="input font-mono text-sm" value={url} readOnly
          onFocus={event => event.currentTarget.select()} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-lime btn-sm" onClick={() => void copyLink()}><Copy size={15} aria-hidden="true" /> Copiar enlace</button>
        <a className="btn-ghost btn-sm" href={url} target="_blank" rel="noopener noreferrer">
          Abrir Rayocero TV <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </div>
      {local && <p className="text-sm text-warn">Este enlace de prueba abre en este equipo. Para la TV, copia el enlace desde el panel desplegado.</p>}
    </> : tournament.status === 'ARCHIVADO' ? <p className="text-sm text-white/70">El torneo está archivado.</p> : <>
      <p className="text-sm text-white/70">Publica la agenda para que los partidos y resultados se puedan consultar en Rayocero TV.
        {tournament.status === 'BORRADOR' && ' Al publicar, el torneo pasará a Programado.'}</p>
      <button type="button" className="btn-lime btn-sm" disabled={publishing} onClick={() => void publishSchedule()}>
        {publishing ? 'Publicando…' : 'Publicar agenda'}
      </button>
    </>}
    {feedback && <p role="status" className="text-sm text-white/75">{feedback}</p>}
    {publishError && <p role="alert" className="text-sm text-bad">{publishError}</p>}
  </Card>;
}

function PlayerIdentity({ profile }: { profile: Profile }) {
  return <Card className="space-y-3">
    <h2 className="h-display text-xl">{profile.first_name} {profile.last_name}</h2>
    <p className="label">{ROLE_LABEL.JUGADOR}</p>
    <div className="inline-block overflow-hidden rounded-lg bg-white align-top">
      <QRCodeSVG value={`RAYOCERO:${profile.code}`} size={208} marginSize={4} level="Q" title="QR para Mesa Técnica" />
    </div>
    <p className="text-sm text-white/75">Muestra este QR en Mesa Técnica para registrar tu llegada al torneo en el que estás inscrito.</p>
    <Field label="Código de jugador">
      <input className="input max-w-xs font-mono" value={profile.code} readOnly onFocus={event => event.currentTarget.select()} />
    </Field>
  </Card>;
}

function PairForm({ categories, disabled, save }: { categories: CategoryRow[]; disabled: boolean; save: (category: string, players: unknown[]) => Promise<boolean> }) {
  const [category, setCategory] = useState('');
  const [validation, setValidation] = useState('');
  const rules = categories.find(row => row.id === category);
  const master = !!rules && rules.sport==='PADEL' && ((rules.min_age ?? 0)>=35 || /m[áa]ster/i.test(rules.name));
  const needBirth = !!rules && (rules.min_age !== null || rules.max_age !== null || master);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const players = [1, 2].map(index => {
      const value = (key: string) => String(form.get(`${key}-${index}`) ?? '').trim();
      return { first_name: value('first'), last_name: value('last'), doc_id: value('doc'),
        birth_date: value('birth') || null, gender: value('gender'),
        verified_level: value('level') ? Number(value('level')) : null };
    });
    if (normDoc(players[0]?.doc_id) === normDoc(players[1]?.doc_id)) {
      setValidation('Los integrantes deben tener documentos distintos.');
      return;
    }
    setValidation('');
    if (await save(category, players)) {
      formElement.reset();
      setCategory('');
    }
  }

  return <Card className="space-y-3">
    <details>
      <summary className="cursor-pointer h-display text-xl">Registro manual de mesa</summary>
      <form className="mt-4 space-y-4" onSubmit={submit}>
        <Field label="Categoría"><select className="input" required value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">Selecciona una categoría</option>
          {categories.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></Field>
        <div className="grid gap-4 md:grid-cols-2">{[1, 2].map(index => <fieldset key={index} disabled={disabled} className="space-y-2 rounded-xl border border-white/10 p-3">
          <legend className="px-2">Jugador {index}</legend>
          <Field label="Nombres"><input required className="input" maxLength={80} name={`first-${index}`} /></Field>
          <Field label="Apellidos"><input required className="input" maxLength={80} name={`last-${index}`} /></Field>
          <Field label="Documento"><input required className="input" maxLength={24} name={`doc-${index}`} /></Field>
          <Field label="Género"><select required className="input" name={`gender-${index}`} defaultValue="">
            <option value="">Selecciona</option><option value="M">Masculino</option><option value="F">Femenino</option>
          </select></Field>
          {needBirth && <Field label="Fecha de nacimiento"><input className="input" type="date" required name={`birth-${index}`} /></Field>}
          {master && <Field label="Nivel verificado"><select className="input" required name={`level-${index}`} defaultValue="">
            <option value="">Selecciona</option><option value="5">Quinta</option><option value="6">Sexta</option>
          </select></Field>}
        </fieldset>)}</div>
        {validation && <p role="alert" className="text-sm text-bad">{validation}</p>}
        <button className="btn-lime" disabled={disabled || !category}>Guardar pareja</button>
      </form>
    </details>
  </Card>;
}

type ReviewRow = {
  id:string; name:string; email:string; phone:string; doc:string; birth:string|null;
  sex:string|null; mode:'create'|'update'|'link'|'conflict'; legacy:boolean; shared:boolean;
};
type ReviewDetail = { reason:string; matches:number; phones:number; target:string|null };
const explanations: Record<string,string> = {
  account:'La cuenta debe tener correo confirmado y ser de jugador.',
  legacy:'Faltan datos en la solicitud anterior. Revisa el registro original.',
  refresh:'Actualiza la lista para comprobar si ya se puede aprobar.',
  multiple:'Hay varias fichas posibles. Revisa los vínculos de cuenta, documento, nombre y correo antes de decidir.',
  demo:'La coincidencia corresponde a una ficha de prueba.',
  own:'La cuenta ya tiene una ficha. Verifica si el documento coincide con el de esa ficha.',
  other:'La ficha está vinculada a otra cuenta. Verifica la recuperación del acceso original.',
  document:'Hay un documento registrado. Revisa el prefijo, el número, el nombre y la cuenta original.',
  name:'Los nombres o apellidos no coinciden con la ficha anterior.',
  biography:'El nacimiento o el sexo difieren del historial.',
  mail:'El correo histórico y el de la cuenta no coinciden.',
  phone:'El teléfono no identifica una única ficha compatible. Verifica la titularidad antes de continuar.',
  proof:'La ficha sin documento carece de fecha de nacimiento y correo para corroborar la identidad.',
  recover:'Una única ficha sin cuenta ni documento coincide en nombre, teléfono y nacimiento o correo. Se conservarán sus partidos, pagos y código QR.',
};
const reviewActions = {create:'Crear perfil',update:'Aprobar actualización',link:'Vincular ficha histórica',conflict:'Revisión adicional'};
function ProfileQueue({db}:{db:SupabaseClient}) {
  const [rows,setRows] = useState<ReviewRow[]>();
  const [busy,setBusy] = useState(false);
  const [msg,setMsg] = useState('');
  const lock = useRef(false);
  const [checks,setChecks] = useState<Record<string,ReviewDetail>>({});
  async function inspect(row:ReviewRow) {
    if(lock.current) return;
    lock.current=true;
    setBusy(true);
    setMsg('');
    setChecks(old=>Object.fromEntries(Object.entries(old).filter(([k])=>k!==row.id)));
    try {
      const {data,error}=await db.rpc('rc_profile_review_02',{p_request:row.id});
      if(error || !data?.reason) {
        setMsg(error?.code==='PGRST202'?'Falta instalar el SQL de revisión 02.':'No se pudo revisar. Actualiza la lista y comprueba los permisos.');
        return;
      }
      setChecks(old=>({...old,[row.id]:data as ReviewDetail}));
    } catch { setMsg('Error de conexión. La solicitud sigue sin procesarse desde esta pantalla.'); }
    finally {lock.current=false;setBusy(false);}
  }
  async function run(row?:ReviewRow, reject=false, evidence='', target?:string) {
    if(lock.current) return;
    if(row && !window.confirm((reject?'Rechazar solicitud':target?'Aprobar y vincular a la ficha histórica':reviewActions[row.mode])+' · '+row.name+'?')) return;
    lock.current=true;
    setBusy(true);
    setMsg('');
    let done=false;
    try {
      if(row) {
        const res=target && !reject
          ? await db.rpc('rc_profile_review_02',{p_request:row.id,p_expected:target,p_ref:evidence,p_verified:true})
          : await db.rpc('rc_admin_profiles',{p_id:row.id,p_action:reject?'reject':row.mode,p_evidence:evidence});
        if(res.error || !res.data?.done) throw new Error();
        done=true;
        setRows(old=>old?.filter(x=>x.id!==row.id));
        setMsg(reject?'Solicitud rechazada.':'Perfil actualizado. Las inscripciones no cambian.');
      }
      setChecks({});
      const res=await db.rpc('rc_admin_profiles');
      if(res.error || !Array.isArray(res.data)) throw new Error();
      setRows(res.data as ReviewRow[]);
    } catch {
      setMsg(done?'Acción guardada. Actualiza la lista.':row?'No se confirmó el cambio. Actualiza la lista y revisa si hay datos incompatibles.':'No se pudo consultar la lista. Comprueba los permisos y la migración.');
    } finally { lock.current=false;setBusy(false); }
  }
  return <Card className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="h-display text-lg">Validar perfiles {rows && '('+rows.length+')'}</h2>
      <button className="btn-lime btn-sm" type="button" disabled={busy} onClick={()=>void run()}>{busy?'Procesando…':rows?'Actualizar':'Ver pendientes'}</button>
      {rows && <button type="button" disabled={busy} className="btn-ghost btn-sm" onClick={()=>setRows(undefined)}>Ocultar</button>}
    </div>
    <p className="text-sm text-white/75">Identidad de jugadores de todas las disciplinas. La inscripción y el pago de cada torneo se revisan por separado.</p>
    {msg && <p role="status">{msg}</p>}
    {rows?.length===0 && <p>Sin solicitudes pendientes.</p>}
    {rows?.map(row=>{
      const detail=checks[row.id];
      const conflict=row.mode==='conflict';
      const target=conflict && detail?.reason==='recover' ? detail.target ?? undefined : undefined;
      const allowed=!conflict || !!target;
      return <details key={row.id} className="rounded-xl border border-white/20 p-3">
      <summary className="cursor-pointer">{row.name} · {reviewActions[row.mode]}</summary>
      <form key={target ?? row.mode} className="mt-3 space-y-3 break-words" onSubmit={e=>{
        e.preventDefault();
        const intent=(e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
        if(intent!=='approve' && intent!=='reject')return;
        const reject=intent==='reject';
        const fields=new FormData(e.currentTarget);
        const ref=String(fields.get('ref')??'').trim();
        if(ref.length<5 || (!reject && (!fields.has('checked') || !allowed))) {
          setMsg('Indica una referencia válida y verifica la identidad antes de aprobar.');return;
        }
        void run(row,reject,ref,target);
      }}>
        <p>{row.doc} · {row.phone}</p><p>{row.email}</p>
        <p>{row.birth || 'Nacimiento pendiente'} · {row.sex || 'Sexo pendiente'}</p>
        {row.legacy && <p>Alta anterior. Completar los datos faltantes en Mi perfil.</p>}
        {row.shared && <p className="text-amber-300">Teléfono compartido. Verifica la titularidad por una vía independiente.</p>}
        {conflict && <div className="space-y-3 rounded-2xl border border-white/15 bg-white/5 p-3">
          <p>La aprobación está en pausa. Revisa la coincidencia antes de decidir.</p>
          <button type="button" className="btn-lime min-h-[44px]" disabled={busy} onClick={()=>void inspect(row)}>
            {detail?'Volver a comprobar':'Revisar coincidencias'}
          </button>
          {detail && <div role="status" className="space-y-2 text-sm">
            <p>Fichas posibles · {detail.matches} · Fichas con este teléfono · {detail.phones}</p>
            <p>{explanations[detail.reason] ?? 'Se requiere revisión del historial.'}</p>
          </div>}
          <button className="btn-ghost min-h-[44px]" type="button" disabled={busy} onClick={e=>{
            const item=e.currentTarget.closest('details');
            if(item)item.open=false;
          }}>Dejar pendiente</button>
        </div>}
        <Field label="Referencia interna de revisión (sin datos personales)"><input required minLength={5} maxLength={target?66:70} name="ref" className="input" /></Field>
        {allowed && <label className="block"><input type="checkbox" name="checked" /> Verifiqué documento, titularidad del teléfono por una vía independiente e historial.</label>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" hidden disabled={busy} value="ignore" aria-hidden="true" />
          {allowed && <button type="submit" value="approve" disabled={busy} className="btn-lime min-h-[44px]">{target?'Aprobar y vincular ficha':reviewActions[row.mode]}</button>}
          <button type="submit" disabled={busy} value="reject" className="btn-ghost min-h-[44px]">Rechazar</button>
        </div>
      </form>
    </details>;})}
  </Card>;
}

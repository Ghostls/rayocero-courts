import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { QRCodeSVG } from 'qrcode.react';
import { Link, useHref, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowUpRight, CalendarDays, ClipboardList, Copy, Gift, LayoutDashboard, ListChecks, LogOut, Shuffle, Swords, Tv, UserRound, UserSquare2, Wallet } from 'lucide-react';
import { Card, Chip, Field, Logo, Modal } from '../../ui/kit';
import { cx, normDoc } from '../../lib/util';
import { ROLE_LABEL } from '../../lib/rbac';
import { TSTATUS_LABEL } from '../admin/labels';
import { ResultsDisplay } from './ResultsDisplay';
import { DrawDisplay, type Draw } from './MatchDisplay';
import { MatchOperations } from './MatchOperations';
import { DeskKitOperations } from './DeskKitOperations';
import { RegistrationCashOperations } from './RegistrationCashOperations';
import { TournamentManagement } from './TournamentManagement';
import { LiveDashboard } from './LiveDashboard';
import PlayerHub, { type PlayerIdentityData } from './PlayerHub';
import PublicLanding, { registrationOpen, usePublicDiscipline } from './PublicLanding';
import type { Role, TStatus } from '../../types';

const TOURNAMENT = 'FVP1-VALENCIA-2026';
const DRAW_ROLES: Role[] = ['SUPERADMIN', 'DIRECTOR', 'ARBITRO_PRINCIPAL', 'ARBITRO_PADEL', 'ARBITRO_BT'];
const DESK_ROLES: Role[] = ['SUPERADMIN', 'DIRECTOR', 'MESA_TECNICA'];
const ERROR_NO_ACCOUNT = 'Esta cuenta todavía no tiene un rol asignado para este torneo.';
interface EventRow { id: string; code: string; name: string; venue: string; status: TStatus; schedule_published: boolean; reg_open_at: string | null; reg_close_at: string | null; contact_phone: string | null; tz: string; start_date: string; end_date: string; kit_rule: 'SOLO_CHECKIN' | 'CHECKIN_Y_ALGUN_PAGO' | 'CHECKIN_Y_PAGO_TOTAL' }
interface CategoryRow { id: string; name: string; xporty_event_id: number | null; min_age: number | null; max_age: number | null }
interface Membership { role: Role; tournament_id: string | null }
type Profile = PlayerIdentityData;
type Module = 'panel' | 'parejas' | 'cuadros' | 'partidos' | 'resultados' | 'horarios' | 'mesa' | 'kits' | 'caja';
interface ModuleItem { id: Module; label: string; visible: boolean }
interface AccountAccess { userId: string; memberships: Membership[] | null }
const NO_MEMBERSHIPS: Membership[] = [];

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

async function load(db: SupabaseClient, userId: string | null, module: Module, selectedId: string, profileOnly: boolean, memberships: Membership[]): Promise<PilotData> {
  const fields = 'id,code,name,venue,status,schedule_published,tz,start_date,end_date,kit_rule,reg_open_at,reg_close_at,contact_phone';
  const eventQuery = db.from('tournaments').select(fields).eq('demo', false);
  if (!userId) eventQuery.not('status','in','(BORRADOR,ARCHIVADO)');
  const [eventResult, profileResult] = await Promise.all([
    profileOnly ? null : (selectedId ? eventQuery.eq('id',selectedId) : eventQuery.eq('code',TOURNAMENT)).maybeSingle<EventRow>(),
    userId ? db.from('players').select('id,first_name,last_name,code').eq('auth_user_id', userId).maybeSingle<Profile>() : null,
  ]);

  const defaultTournament = eventResult ? read(eventResult) : null;
  const profile = profileResult ? read(profileResult) : null;
  const manager = memberships.filter(row => row.role==='SUPERADMIN' || (row.role==='DIRECTOR' && row.tournament_id!==null));
  const canCreate = manager.some(row => row.role==='SUPERADMIN' && row.tournament_id===null);
  let managed: EventRow[] = [];
  if (!profileOnly && manager.length) {
    const query=db.from('tournaments').select(fields).eq('demo',false).order('start_date',{ascending:false}).order('id');
    const managedIds=manager.flatMap(row => row.tournament_id ? [row.tournament_id] : []);
    const scope=manager.some(row => row.tournament_id===null) ? query : query.in('id',managedIds);
    managed=read(await scope.returns<EventRow[]>()) ?? [];
  }
  const tournament = managed.find(row => row.id===selectedId) ?? defaultTournament ?? managed[0] ?? null;
  const roles = memberships
    .filter(row => row.tournament_id === null || row.tournament_id === tournament?.id)
    .map(row => row.role);
  const cashEnabled = roles.some(role => ['SUPERADMIN', 'DIRECTOR', 'CAJERO'].includes(role)) || !!profile;
  const result: PilotData = { tournament, managed, canCreate, isStaff: memberships.some(row => hasStaffRole(row.role)), profile, roles: [...new Set(roles)], categories: [], courts: new Map(), draws: [], charges: [], payments: [] };
  if (!tournament) return result;
  const id = tournament.id;
  const [categories, courts, charges, payments, draws] = await Promise.all([
    db.from('categories').select('id,name,xporty_event_id,min_age,max_age').eq('tournament_id', id).order('priority').returns<CategoryRow[]>(),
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
    <nav aria-label="Módulos de Valencia" className="no-print fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-3">
      <motion.div ref={bar} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        className="glass-strong flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1.5 shadow-2xl shadow-black/60">
        {items.filter(item => item.visible).map(item => {
          const Icon = MODULE_ICONS[item.id];
          const isActive = item.id === current;
          return (
            <button key={item.id} ref={isActive ? active : undefined} type="button" aria-label={item.label}
              aria-current={isActive ? 'page' : undefined} disabled={busy} onClick={() => onSelect(item.id)}
              className={cx('flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2.5 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lime',
                isActive ? 'bg-lime text-ink' : 'text-white/60 hover:bg-white/5 hover:text-paper', busy && 'opacity-60')}>
              <Icon size={16} aria-hidden="true" />
              <span className={isActive ? 'inline' : 'hidden lg:inline'}>{item.label}</span>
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
    if (!userId) return;
    const request = new AbortController();
    void (async () => {
      try {
        const result = await db.from('staff_members').select('role,tournament_id')
          .eq('auth_user_id', userId).abortSignal(request.signal).returns<Membership[]>();
        if (!request.signal.aborted) setAccess({ userId, memberships: result.error ? null : result.data ?? [] });
      } catch {
        if (!request.signal.aborted) setAccess({ userId, memberships: null });
      }
    })();
    return () => request.abort();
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
      setAccess(undefined);
      go('/', { replace: true });
    } catch (error) { setError(message(error)); }
    finally { setPending(false); }
  }

  function openTournament(id: string, registration: boolean) {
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
              {isStaff && view==='home' && <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={openPanel}>Panel</button>}
              {view!=='profile' && <button type="button" className="btn-ghost btn-sm" aria-label="Mi perfil" disabled={pending} onClick={openProfile}>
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
        {error && <p role="alert" className="text-bad">{error}</p>}
        {notice && <p className="text-lime" role="status">{notice}</p>}
        {view==='home' ? <PublicLanding db={db} onProfile={openProfile} onTournament={openTournament} /> : session === undefined ? <p role="status">Comprobando sesión…</p> : (view==='login' || view==='signup') && !session ? (
          <Card className="mx-auto max-w-md space-y-4">
            <h1 className="h-display text-2xl">{view === 'signup' ? 'Crear cuenta de jugador' : 'Iniciar sesión'}</h1>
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
        ) : <TournamentDesk key={`${session?.user.id ?? 'public'}:${view}:${publicEvent?.id ?? 'default'}`}
          db={db} user={publicEvent ? null : session?.user ?? null}
          memberships={publicEvent ? NO_MEMBERSHIPS : currentAccess?.memberships ?? NO_MEMBERSHIPS} firstTournament={view==='event' ? publicEvent?.id : undefined}
          registrationRequested={view==='event' && !!publicEvent?.registration} profileOnly={view==='profile'}
          onTournament={openTournament} onProfile={openProfile} />}
      </main>
    </div>
  );
}

function TournamentDesk({ db, user, memberships, firstTournament, registrationRequested, profileOnly, onTournament, onProfile }: {
  db: SupabaseClient; user: User | null; firstTournament?: string; registrationRequested: boolean; profileOnly: boolean;
  memberships: Membership[];
  onTournament: (id: string, registration: boolean) => void;
  onProfile: () => void;
}) {
  const userId = user?.id ?? null;
  const [data, setData] = useState<PilotData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [module, setModule] = useState<Module>('panel');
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
    void load(db,userId,module,selectedTournament,profileOnly,memberships)
      .then(next => { if (active) setData(next); })
      .catch(error => { if (active) { setData(null); setError(message(error)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [db,module,revision,userId,selectedTournament,profileOnly,memberships]);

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
  const canEdit = !!t && t.status!=='ARCHIVADO' && data.managed.some(row => row.id===t.id);
  const canManage = data.managed.length>0 || data.canCreate;
  const closeManagement = () => { if (!managementBusy) setManagement(undefined); };
  function chooseTournament(id: string) {
    setSelectedTournament(id);
    setResultCategory('');
    setCashPair('');
    setModule('panel');
    setLoading(true);
    setData(null);
  }
  const managerDialog = <Modal open={!!management} title={management==='create'?'Crear torneo':'Editar torneo'} onClose={closeManagement} wide>
    {(management==='create' && data.canCreate || management==='edit' && t && canEdit) &&
      <TournamentManagement key={management==='edit'?t?.id:'new'} db={db} tournament={management==='edit'?t?.id:undefined}
        onClose={closeManagement} onBusy={setManagementBusy} onSaved={id => {
          setManagement(undefined);
          setNotice(management==='create'?'Torneo creado en borrador.':'Configuración guardada.');
          if (management==='create') chooseTournament(id);
          setRevision(value => value+1);
        }} />}
  </Modal>;
  const needsProfile = user && !data.isStaff && !data.profile;
  const onboarding = needsProfile ? <PlayerProfileForm user={user} disabled={busy || loading}
    create={(first, last) => act('courts_create_player_profile', { p_first_name: first, p_last_name: last }, () => 'Perfil de jugador creado.')} /> : null;
  if (profileOnly && data.profile) return <PlayerHub db={db} profile={data.profile} onTournament={onTournament} />;
  if (profileOnly) return <div className="mx-auto max-w-xl space-y-4">
    <h1 className="h-display text-3xl">Mi perfil</h1>
    {error && <p role="alert" className="text-bad">{error}</p>}
    {notice && <p role="status" className="text-lime">{notice}</p>}
    {onboarding ??
      <Card><p className="text-sm text-white/75">Esta cuenta pertenece al equipo del torneo.</p></Card>}
  </div>;
  if (!t) return <>
    {error && <p className="text-bad" role="alert">{error}</p>}
    {notice && <p className="text-lime" role="status">{notice}</p>}
    {onboarding}
    {data.profile && <PlayerIdentity profile={data.profile} />}
    {data.isStaff ? <Card><h1 className="h-display text-xl">Rayocero Courts</h1><p className="mt-2 text-white/70">{ERROR_NO_ACCOUNT}</p></Card>
      : <PublicLanding db={db} onTournament={onTournament} onProfile={onProfile} catalogOnly />}
    {data.canCreate && <button type="button" className="btn-lime" onClick={() => setManagement('create')}>Crear torneo</button>}
    {managerDialog}
  </>;
  const canDesk = data.roles.some(role => DESK_ROLES.includes(role));
  const canKit = data.roles.some(role => ['SUPERADMIN', 'DIRECTOR', 'KITS'].includes(role));
  const canSeePairs = canDesk || canKit || data.roles.includes('CAJERO') || data.profile;
  const cashStaff = data.roles.some(role => ['SUPERADMIN','DIRECTOR','CAJERO'].includes(role));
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
    { id: 'parejas', label: data.profile && !data.roles.length ? 'Mis inscripciones' : 'Parejas', visible: !!canSeePairs },
    { id: 'cuadros', label: 'Cuadros', visible: data.roles.some(role => DRAW_ROLES.includes(role)) },
    { id: 'partidos', label: 'Partidos', visible: true },
    { id: 'resultados', label: 'Resultados', visible: data.roles.some(role => [...DRAW_ROLES,'RESULTADOS'].includes(role)) },
    { id: 'horarios', label: 'Horarios', visible: true },
    { id: 'mesa', label: 'Mesa técnica', visible: canDesk },
    { id: 'kits', label: 'Kits', visible: canKit },
    { id: 'caja', label: 'Caja', visible: !!canSeeCash },
  ];

  const dashboardDestinations = (['horarios','partidos','mesa','caja','kits'] as const)
    .filter(id => modules.some(item => item.id===id && item.visible));

  function openModule(next: Module, preferred = '') {
    if (next === module) return;
    setResultCategory(next === 'resultados' ? preferred : '');
    setCashPair(next === 'caja' ? preferred : '');
    setLoading(true);
    setNotice('');
    setModule(next);
  }

  return <>
    <section className="space-y-2">
      <p className="label">{roleLabel || ROLE_LABEL.PUBLICO}</p>
      <h1 className="h-display text-2xl sm:text-4xl">{t.name}</h1>
      <p className="text-white/70">{t.venue} · {TSTATUS_LABEL[t.status]}</p>
      {userId && !data.roles.length && !data.profile && <p className="text-white/70">Completa tu perfil para entrar como jugador.</p>}
      <button className="btn-ghost btn-sm" disabled={disabled} onClick={() => setRevision(value => value + 1)}>{loading ? 'Actualizando…' : 'Actualizar'}</button>
    </section>
    {notice && <p className="text-lime" role="status">{notice}</p>}
    {error && <p className="text-bad" role="alert">{error}</p>}
    {loading && <p role="status" className="text-sm text-white/60">Cargando módulo…</p>}
    {module === 'panel' && canManage && <Card className="space-y-3">
      <h2 className="h-display text-base">Gestión de torneos</h2>
      {data.managed.length > 0 && <Field label="Torneo activo">
        <select className="input" value={t.id} disabled={disabled} onChange={event => {
          setNotice('');
          chooseTournament(event.target.value);
        }}>
          {!data.managed.some(row => row.id===t.id) && <option value={t.id}>{t.name}</option>}
          {data.managed.map(row => <option key={row.id} value={row.id}>{row.name} · {TSTATUS_LABEL[row.status]}</option>)}
        </select>
      </Field>}
      <div className="flex flex-wrap gap-2">
        {data.canCreate && <button type="button" className="btn-lime btn-sm" disabled={disabled} onClick={() => setManagement('create')}>Crear torneo</button>}
        {canEdit && <button type="button" className="btn-ghost btn-sm" disabled={disabled} onClick={() => setManagement('edit')}>Editar torneo</button>}
      </div>
    </Card>}
    {module === 'panel' && data.managed.some(event => event.id === t.id) &&
      <TVShareCard key={`tv-${t.id}`} tournament={t} db={db} onPublished={() => setRevision(value => value+1)} />}
    {managerDialog}
    {module==='panel' && (registrationRequested || registrationOpen(t)) &&
      <PublicRegistration tournament={t} categories={data.categories} />}
    {module === 'panel' && <Card className="space-y-3">
      <h2 className="h-display text-lg">Partidos y horarios</h2>
      {canSeeSchedule ? <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={() => openModule('partidos')}>Ver partidos</button>
        <button type="button" className="btn-lime btn-sm" onClick={() => openModule('horarios')}>Ver horarios</button>
      </div> : <p className="text-sm text-white/70">La organización todavía no ha publicado el calendario.</p>}
    </Card>}
    {module === 'panel' && onboarding}
    {module === 'panel' && data.profile && <PlayerIdentity profile={data.profile} />}
    {module === 'parejas' && canDesk && <PairForm categories={data.categories} disabled={disabled} save={(category, players) => act(
      'courts_pilot_register_pair', { p_tournament: t.id, p_category: category, p_players: players }, code => `Inscripción registrada · ${code}`,
    )} />}
    {module === 'parejas' && canSeePairs && <RegistrationCashOperations key="parejas" db={db} mode="parejas"
      tournament={t.id} timeZone={t.tz} titles={titles} revision={revision} canPost={false} canConfirm={false}
      canSearchDocument={canDesk || cashStaff} openCash={cashStaff ? pairId => openModule('caja',pairId) : undefined} />}
    {((module === 'mesa' && canDesk) || (module === 'kits' && canKit)) &&
      <DeskKitOperations key={module} db={db} mode={module} tournament={t.id} timeZone={t.tz} rule={t.kit_rule}
        titles={titles} revision={revision} canManageStock={data.roles.some(role => role==='SUPERADMIN' || role==='DIRECTOR')} />}
    {module === 'cuadros' && !loading && modules.some(item => item.id === 'cuadros' && item.visible) &&
      <DrawDisplay db={db} tournamentId={t.id} draws={data.draws} titles={titles} courts={data.courts} timeZone={t.tz} revision={revision} />}
    {module === 'resultados' && !loading && modules.some(item => item.id === 'resultados' && item.visible) &&
      <ResultsDisplay db={db} tournamentId={t.id} categories={resultCategories} courts={data.courts}
        timeZone={t.tz} roles={data.roles} revision={revision} />}
    {(module === 'partidos' || module === 'horarios') && (canSeeSchedule
      ? <MatchOperations key={module} mode={module} db={db} tournament={t} titles={titles} roles={data.roles}
          revision={revision} onResults={category => openModule('resultados', category)} />
      : <Card><p className="text-white/70">La organización todavía no ha publicado el calendario.</p></Card>)}
    {module === 'caja' && cashStaff && <RegistrationCashOperations key="caja" db={db} mode="caja"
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
    {module === 'panel' && data.roles.some(role => [...DRAW_ROLES,'MESA_TECNICA','RESULTADOS','CAJERO','KITS'].includes(role)) &&
      <LiveDashboard key={`dashboard-${t.id}`} db={db} tournament={t} revision={revision} destinations={dashboardDestinations}
        canRegisterPayment={canOperateCash} open={openModule} />}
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

function PublicRegistration({ tournament, categories }: { tournament: EventRow; categories: CategoryRow[] }) {
  const isOpen = registrationOpen(tournament);
  const entries = tournament.code===TOURNAMENT
    ? categories.filter(category => Number.isSafeInteger(category.xporty_event_id) && (category.xporty_event_id ?? 0)>0) : [];
  const tel = tournament.contact_phone?.replace(/[^+0-9]/g,'');
  return <Card className="space-y-3">
    <h2 className="h-display text-lg">Inscripción al torneo</h2>
    {!isOpen ? <p className="text-sm text-white/70">Las inscripciones de este torneo están cerradas.</p> : entries.length ?
      <ul className="grid gap-2 sm:grid-cols-2">
        {entries.map(category => <li key={category.id}>
          <a className="btn-ghost btn-sm flex w-full justify-between text-left"
            href={`https://www.xporty.com/tournaments/9914000-fvp1-rayocero-apec-inter-padel-valencia/registration/request?e_id=${category.xporty_event_id}`}
            target="_blank" rel="noopener noreferrer">{category.name} <ArrowUpRight size={14} aria-hidden="true" /></a>
        </li>)}
      </ul> : <p className="text-sm text-white/75">Para inscribirte, consulta con la organización
        {tel && /^\+?\d{6,15}$/.test(tel) ? <> al <a className="font-semibold text-lime" href={`tel:${tel}`}>{tournament.contact_phone}</a>.</> : ' en la sede.'}
      </p>}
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

function PlayerProfileForm({ user, disabled, create }: {
  user: User; disabled: boolean; create: (first: string, last: string) => Promise<boolean>;
}) {
  const first = user.user_metadata.courts_first_name;
  const last = user.user_metadata.courts_last_name;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void create(String(form.get('first_name')).trim(), String(form.get('last_name')).trim());
  }

  return <Card className="max-w-lg space-y-3">
    <h2 className="h-display text-xl">Completa tu perfil de jugador</h2>
    <form className="space-y-3" onSubmit={submit}>
      <fieldset className="space-y-3" disabled={disabled}>
        <Field label="Nombres"><input className="input" name="first_name" autoComplete="given-name" defaultValue={typeof first === 'string' ? first : ''} required maxLength={80} /></Field>
        <Field label="Apellidos"><input className="input" name="last_name" autoComplete="family-name" defaultValue={typeof last === 'string' ? last : ''} required maxLength={80} /></Field>
        <button className="btn-lime">Activar perfil</button>
      </fieldset>
    </form>
  </Card>;
}

function PairForm({ categories, disabled, save }: { categories: CategoryRow[]; disabled: boolean; save: (category: string, players: unknown[]) => Promise<boolean> }) {
  const [category, setCategory] = useState('');
  const [validation, setValidation] = useState('');
  const rules = categories.find(row => row.id === category);
  const master = rules?.xporty_event_id === 10081450;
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
      <summary className="cursor-pointer h-display text-xl">Inscribir pareja</summary>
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

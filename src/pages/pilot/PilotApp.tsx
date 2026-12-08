import { useEffect, useState, type FormEvent } from 'react';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { QRCodeSVG } from 'qrcode.react';
import { Card, Field, Logo } from '../../ui/kit';
import { ROLE_LABEL } from '../../lib/rbac';
import { REG_LABEL, TSTATUS_LABEL } from '../admin/labels';
import { ResultsDisplay } from './ResultsDisplay';
import { DrawDisplay, MatchCard, type Match, type Draw } from './MatchDisplay';
import type { RegStatus, Role, TStatus } from '../../types';

const TOURNAMENT = 'FVP1-VALENCIA-2026';
const DRAW_ROLES: Role[] = ['SUPERADMIN', 'DIRECTOR', 'ARBITRO_PRINCIPAL', 'ARBITRO_PADEL', 'ARBITRO_BT'];
const DESK_ROLES: Role[] = ['SUPERADMIN', 'DIRECTOR', 'MESA_TECNICA'];
const PUB_FIELDS = 'id,tournament_id,category_id,sport,number,round_name,status,mstatus,court_id,starts_at,sets';
const ERROR_NO_ACCOUNT = 'Esta cuenta todavía no tiene un rol asignado para Valencia.';
interface EventRow { id: string; name: string; venue: string; status: TStatus; tz: string; start_date: string; end_date: string }
interface CategoryRow { id: string; name: string; xporty_event_id: number | null; min_age: number | null; max_age: number | null }
interface Membership { role: Role; tournament_id: string | null }
interface Profile { id: string; first_name: string; last_name: string; code: string }
interface Member { player_id: string; players: Profile | null }
interface Pair { id: string; code: string; category_id: string; status: RegStatus; registration_players: Member[] }
interface PlayDay { day: string; opens: string; closes: string }
type Module = 'panel' | 'parejas' | 'cuadros' | 'partidos' | 'resultados' | 'horarios' | 'mesa' | 'kits' | 'caja';
interface PilotData {
  tournament: EventRow | null; categories: CategoryRow[]; roles: Role[]; profile: Profile | null;
  pairs: Pair[]; checkins: Set<string>; deliveries: Set<string>; matches: Match[]; courts: Map<string, string>; draws: Draw[]; days: PlayDay[]; matchError: string;
  charges: { id: string; concept: string; amount_usd_cents: number }[];
  payments: { id: string; method: string; usd_equiv_cents: number; status: string }[];
}
type Result<T> = { data: T | null; error: { message: string } | null };
function read<T>(result: Result<T>): T | null {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

async function load(db: SupabaseClient, userId: string | null, offset: number, categoryId: string, module: Module): Promise<PilotData> {
  const [eventResult, rolesResult, profileResult] = await Promise.all([
    db.from('tournaments').select('id,name,venue,status,tz,start_date,end_date').eq('code', TOURNAMENT).maybeSingle<EventRow>(),
    userId ? db.from('staff_members').select('role,tournament_id').eq('auth_user_id', userId).returns<Membership[]>() : null,
    userId ? db.from('players').select('id,first_name,last_name,code').eq('auth_user_id', userId).maybeSingle<Profile>() : null,
  ]);

  const tournament = read(eventResult);
  const profile = profileResult ? read(profileResult) : null;
  const roles = (rolesResult ? read(rolesResult) ?? [] : [])
    .filter(row => row.tournament_id === null || row.tournament_id === tournament?.id)
    .map(row => row.role);
  const matchesEnabled = roles.some(role => [...DRAW_ROLES, 'RESULTADOS'].includes(role));
  const pairsEnabled = roles.some(role => [...DESK_ROLES, 'CAJERO', 'KITS'].includes(role)) || !!profile;
  const kitsEnabled = roles.some(role => ['SUPERADMIN', 'DIRECTOR', 'MESA_TECNICA', 'KITS'].includes(role)) || !!profile;
  const cashEnabled = roles.some(role => ['SUPERADMIN', 'DIRECTOR', 'CAJERO'].includes(role)) || !!profile;
  const result: PilotData = { tournament, profile, roles: [...new Set(roles)], categories: [], pairs: [], checkins: new Set(), deliveries: new Set(), matches: [], courts: new Map(), draws: [], days: [], matchError: '', charges: [], payments: [] };
  if (!tournament) return result;
  const id = tournament.id;
  const pairsQuery = db.from('registrations')
    .select('id,code,category_id,status,registration_players(player_id,players(id,first_name,last_name,code))')
    .eq('tournament_id', id);
  if (categoryId) pairsQuery.eq('category_id', categoryId);
  const matchQuery = db.from('matches').select(PUB_FIELDS).eq('tournament_id', id).neq('status', 'BYE').neq('mstatus', 'CANCELADO');
  if (module === 'horarios') matchQuery.not('starts_at', 'is', null);
  if (categoryId) matchQuery.eq('category_id', categoryId);
  const [categories, pairs, matches, courts, charges, payments, draws, days] = await Promise.all([
    db.from('categories').select('id,name,xporty_event_id,min_age,max_age').eq('tournament_id', id).order('priority').returns<CategoryRow[]>(),
    pairsEnabled && ['parejas','mesa','kits'].includes(module) ? pairsQuery.order('created_at', { ascending: false }).order('id').range(offset, offset + 49).returns<Pair[]>() : null,
    (!userId || matchesEnabled || profile) && (module === 'partidos' || module === 'horarios')
      ? matchQuery.order(module === 'horarios' ? 'starts_at' : 'number').order('id').range(offset, offset + 49).returns<Match[]>() : null,
    db.from('courts').select('id,name').eq('tournament_id', id).returns<{id: string; name: string}[]>(),
    cashEnabled && module === 'caja' ? db.from('charges').select('id,concept,amount_usd_cents').eq('tournament_id', id).order('created_at', {ascending: false}).limit(50).returns<PilotData['charges']>() : null,
    cashEnabled && module === 'caja' ? db.from('payments').select('id,method,usd_equiv_cents,status').eq('tournament_id', id).order('created_at', {ascending: false}).limit(50).returns<PilotData['payments']>() : null,
    module === 'cuadros' && roles.some(role => DRAW_ROLES.includes(role))
      ? db.from('draws').select('id,category_id,phase,size,byes,version,categories!inner(tournament_id)')
        .eq('categories.tournament_id', id).eq('active', true).order('category_id').order('phase').returns<Draw[]>() : null,
    module === 'horarios'
      ? db.from('tournament_days').select('day,opens,closes').eq('tournament_id', id).order('day').returns<PlayDay[]>() : null,
  ]);
  result.categories = read(categories) ?? [];
  result.pairs = pairs ? read(pairs) ?? [] : [];
  result.matches = matches ? read(matches) ?? [] : [];
  if (matchesEnabled && result.matches.length) {
    const presentation = await db.rpc('courts_match_display', {
      p_tournament: id, p_ids: result.matches.map(match => match.id),
    });
    if (presentation.error) {
      result.matchError = presentation.error.message.includes('courts_match_display')
        ? 'Aplica la migración 010 para mostrar los nombres de las parejas.' : presentation.error.message;
    } else {
      const byId = new Map(((presentation.data ?? []) as Match[]).map(match => [match.id, match]));
      result.matches = result.matches.map(match => byId.get(match.id) ?? match);
    }
  }
  result.courts = new Map((read(courts) ?? []).map(row => [row.id, row.name]));
  result.charges = charges ? read(charges) ?? [] : [];
  result.payments = payments ? read(payments) ?? [] : [];
  result.draws = draws ? read(draws) ?? [] : [];
  result.days = days ? read(days) ?? [] : [];

  const ids = [...new Set(result.pairs.flatMap(pair => pair.registration_players.map(row => row.player_id)))];
  if (kitsEnabled && ids.length) {
    type PlayerId = { player_id: string };
    const [attendance, kits] = await Promise.all([
      db.from('check_ins').select('player_id').eq('tournament_id', id).in('player_id', ids).returns<PlayerId[]>(),
      db.from('kit_deliveries').select('player_id').eq('tournament_id', id).in('player_id', ids).is('reversed_at', null).returns<PlayerId[]>(),
    ]);
    result.checkins = new Set((read(attendance) ?? []).map(row => row.player_id));
    result.deliveries = new Set((read(kits) ?? []).map(row => row.player_id));
  }
  return result;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'No se pudo completar la operación.';
}

export default function PilotApp({ db }: { db: SupabaseClient }) {
  const [session, setSession] = useState<Session | null | undefined>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [view, setView] = useState<'event' | 'login' | 'signup'>('event');
  const [notice, setNotice] = useState('');

  function navigate(next: typeof view) {
    setError('');
    setNotice('');
    setView(next);
  }

  useEffect(() => {
    const { data: { subscription } } = db.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => subscription.unsubscribe();
  }, [db]);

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
        setView(data.session ? 'event' : 'login');
        if (!data.session) setNotice('Revisa tu correo para confirmar el registro. Si ya tienes cuenta, inicia sesión.');
      } else {
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
        setView('event');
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
      navigate('event');
    } catch (error) { setError(message(error)); }
    finally { setPending(false); }
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-ink/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Logo />
          {session !== undefined && (session
            ? <button className="btn-ghost btn-sm" disabled={pending} onClick={() => void signOut()}>Cerrar sesión</button>
            : <div className="flex flex-wrap justify-end gap-2">
              {view !== 'event' && <button className="btn-ghost btn-sm" disabled={pending} onClick={() => navigate('event')}>Ver torneo</button>}
              {view !== 'login' && <button className="btn-ghost btn-sm" disabled={pending} onClick={() => navigate('login')}>Iniciar sesión</button>}
              {view !== 'signup' && <button className="btn-lime btn-sm" disabled={pending} onClick={() => navigate('signup')}>Crear cuenta</button>}
            </div>)}
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        {error && <p role="alert" className="text-bad">{error}</p>}
        {notice && <p className="text-lime" role="status">{notice}</p>}
        {session === undefined ? <p role="status">Comprobando sesión…</p> : view !== 'event' && !session ? (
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
        ) : <TournamentDesk key={session?.user.id ?? 'public'} db={db} user={session?.user ?? null} />}
      </main>
    </div>
  );
}

function TournamentDesk({ db, user }: { db: SupabaseClient; user: User | null }) {
  const userId = user?.id ?? null;
  const [data, setData] = useState<PilotData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [module, setModule] = useState<Module>('panel');
  const [offset, setOffset] = useState(0);
  const [categoryId, setCategoryId] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    void load(db, userId, offset, categoryId, module)
      .then(next => { if (active) setData(next); })
      .catch(error => { if (active) { setData(null); setError(message(error)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [db, offset, categoryId, module, revision, userId]);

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
  const needsProfile = user && !data.roles.length && !data.profile;
  const onboarding = needsProfile ? <PlayerProfileForm user={user} disabled={busy || loading}
    create={(first, last) => act('courts_create_player_profile', { p_first_name: first, p_last_name: last }, () => 'Perfil de jugador creado.')} /> : null;
  if (!t) return <>
    {error && <p className="text-bad" role="alert">{error}</p>}
    {notice && <p className="text-lime" role="status">{notice}</p>}
    {onboarding}
    {data.profile && <PlayerIdentity profile={data.profile} />}
    <Card><h1 className="h-display text-xl">Valencia</h1><p className="mt-2 text-white/70">{userId && !data.profile && !onboarding ? ERROR_NO_ACCOUNT : 'El torneo todavía no está publicado.'}</p></Card>
  </>;
  const canDesk = data.roles.some(role => DESK_ROLES.includes(role));
  const canKit = data.roles.some(role => ['SUPERADMIN', 'DIRECTOR', 'KITS'].includes(role));
  const canSeePairs = canDesk || canKit || data.roles.includes('CAJERO') || data.profile;
  const canSeeCash = data.roles.some(role => ['SUPERADMIN','DIRECTOR','CAJERO'].includes(role)) || data.profile;
  const canSeeMatches = !userId || data.profile || data.roles.some(role => ['SUPERADMIN','DIRECTOR','ARBITRO_PRINCIPAL','ARBITRO_PADEL','ARBITRO_BT','RESULTADOS'].includes(role));
  const titles = new Map(data.categories.map(row => [row.id, row.name]));
  const disabled = busy || loading;
  const modules: { id: Module; label: string; visible: boolean }[] = [
    { id: 'panel', label: 'Panel', visible: true },
    { id: 'parejas', label: data.profile && !data.roles.length ? 'Mis inscripciones' : 'Parejas', visible: !!canSeePairs },
    { id: 'cuadros', label: 'Cuadros', visible: data.roles.some(role => DRAW_ROLES.includes(role)) },
    { id: 'partidos', label: 'Partidos', visible: !!canSeeMatches },
    { id: 'resultados', label: 'Resultados', visible: data.roles.some(role => [...DRAW_ROLES,'RESULTADOS'].includes(role)) },
    { id: 'horarios', label: 'Horarios', visible: !!canSeeMatches },
    { id: 'mesa', label: 'Mesa técnica', visible: canDesk },
    { id: 'kits', label: 'Kits', visible: canKit },
    { id: 'caja', label: 'Caja', visible: !!canSeeCash },
  ];

  function openModule(next: Module) {
    if (next === module) return;
    setLoading(true);
    setNotice('');
    setOffset(0);
    setCategoryId('');
    setModule(next);
  }

  const categoryFilter = <Field label="Filtrar por categoría">
    <select className="input" value={categoryId} disabled={disabled} onChange={event => {
      setLoading(true);
      setCategoryId(event.target.value);
      setOffset(0);
    }}>
      <option value="">Todas las categorías</option>
      {data.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
    </select>
  </Field>;
  const pagination = (length: number) => <div className="flex gap-3">
    {offset > 0 && <button className="btn-ghost btn-sm" disabled={disabled} onClick={() => setOffset(offset - 50)}>Anterior</button>}
    {length === 50 && <button className="btn-ghost btn-sm" disabled={disabled} onClick={() => setOffset(offset + 50)}>Siguiente</button>}
  </div>;

  return <>
    <section className="space-y-2">
      <p className="label">{data.roles.map(role => ROLE_LABEL[role]).join(' · ') || (data.profile ? ROLE_LABEL.JUGADOR : ROLE_LABEL.PUBLICO)}</p>
      <h1 className="h-display text-2xl sm:text-4xl">{t.name}</h1>
      <p className="text-white/70">{t.venue} · {TSTATUS_LABEL[t.status]}</p>
      {userId && !data.roles.length && !data.profile && <p className="text-white/70">Completa tu perfil para entrar como jugador.</p>}
      <button className="btn-ghost btn-sm" disabled={disabled} onClick={() => setRevision(value => value + 1)}>{loading ? 'Actualizando…' : 'Actualizar'}</button>
    </section>
    {notice && <p className="text-lime" role="status">{notice}</p>}
    {error && <p className="text-bad" role="alert">{error}</p>}
    <nav aria-label="Módulos de Valencia" className="sticky top-16 z-20 flex gap-1 overflow-x-auto rounded-2xl border border-white/10 bg-ink/95 p-2">
      {modules.filter(item => item.visible).map(item => <button key={item.id} type="button"
        aria-current={module === item.id ? 'page' : undefined}
        className={`shrink-0 ${module === item.id ? 'btn-lime' : 'btn-ghost'} btn-sm`}
        disabled={busy} onClick={() => openModule(item.id)}>{item.label}</button>)}
    </nav>
    {loading && <p role="status" className="text-sm text-white/60">Cargando módulo…</p>}
    {module === 'panel' && onboarding}
    {module === 'panel' && data.profile && <PlayerIdentity profile={data.profile} />}
    {module === 'parejas' && canDesk && <PairForm categories={data.categories} disabled={disabled} save={(category, players) => act(
      'courts_pilot_register_pair', { p_tournament: t.id, p_category: category, p_players: players }, code => `Pareja inscrita · ${code}`,
    ).then(saved => { if (saved) { setOffset(0); setCategoryId(category); } return saved; })} />}
    {canSeePairs && ['parejas','mesa','kits'].includes(module) && <Card className="space-y-4">
      <h2 className="h-display text-xl">{modules.find(item => item.id === module)?.label}</h2>
      {categoryFilter}
      {data.pairs.length === 0 && <p className="text-white/60">Aún no hay inscripciones en esta página.</p>}
      <ul className="space-y-3">{data.pairs.map(pair => (
        <li key={pair.id} className="rounded-xl border border-white/10 p-3">
          <p className="font-semibold">{titles.get(pair.category_id)} · {pair.code}</p>
          <p className="text-sm text-white/60">{REG_LABEL[pair.status]}</p>
          <ul className="mt-2 space-y-2">{pair.registration_players.map(member => member.players && (
            <li key={member.player_id} className="flex flex-wrap items-center gap-2">
              <span className="text-sm">{member.players.first_name} {member.players.last_name}</span>
              {module === 'mesa' && canDesk && <button className="btn-ghost btn-sm" disabled={disabled || data.checkins.has(member.player_id) || !['CONFIRMADA_SIN_PAGO','PAGO_PARCIAL','PAGADA'].includes(pair.status)}
                onClick={() => void act('courts_pilot_check_in', { p_tournament: t.id, p_player: member.player_id }, result => result ? 'Llegada registrada.' : 'La llegada ya estaba registrada.')}>
                {data.checkins.has(member.player_id) ? 'Ya llegó' : 'Registrar llegada'}
              </button>}
              {module === 'kits' && canKit && <button className="btn-ghost btn-sm" disabled={disabled || !data.checkins.has(member.player_id) || data.deliveries.has(member.player_id)}
                onClick={() => void act('rpc_deliver_kit', { p_tournament: t.id, p_player: member.player_id }, () => 'Kit entregado.')}>{data.deliveries.has(member.player_id) ? 'Kit entregado' : 'Entregar kit'}</button>}
            </li>
          ))}</ul>
        </li>
      ))}</ul>
      {pagination(data.pairs.length)}
    </Card>}
    {module === 'cuadros' && !loading && modules.some(item => item.id === 'cuadros' && item.visible) &&
      <DrawDisplay db={db} tournamentId={t.id} draws={data.draws} titles={titles} courts={data.courts} timeZone={t.tz} revision={revision} />}
    {module === 'resultados' && !loading && modules.some(item => item.id === 'resultados' && item.visible) &&
      <ResultsDisplay db={db} tournamentId={t.id} categories={data.categories} courts={data.courts}
        timeZone={t.tz} roles={data.roles} revision={revision} />}
    {canSeeMatches && (module === 'partidos' || module === 'horarios') && <Card className="space-y-3">
      <h2 className="h-display text-xl">{module === 'horarios' ? 'Horarios y canchas' : 'Partidos y marcadores'}</h2>
      {categoryFilter}
      {module === 'horarios' && data.days.length > 0 && <ul className="flex flex-wrap gap-3">
        {data.days.map(day => <li key={day.day} className="rounded-xl border border-white/10 p-2 text-sm">{day.day} · {day.opens.slice(0,5)}–{day.closes.slice(0,5)}</li>)}
      </ul>}
      {!data.matches.length && !loading && <p className="text-white/60">{module === 'horarios' ? 'Todavía no hay partidos con horario en Supabase.' : 'Aún no hay partidos para esta selección.'}</p>}
      {data.matchError && <p role="alert" className="text-sm text-warn">{data.matchError}</p>}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{data.matches.map(match => <li key={match.id}>
        <MatchCard match={match} courts={data.courts} timeZone={t.tz} category={titles.get(match.category_id)} />
      </li>)}</ul>
      {pagination(data.matches.length)}
    </Card>}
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
  </>;
}

function PlayerIdentity({ profile }: { profile: Profile }) {
  return <Card className="space-y-3">
    <h2 className="h-display text-xl">{profile.first_name} {profile.last_name}</h2>
    <p className="label">{ROLE_LABEL.JUGADOR}</p>
    <div className="inline-block rounded-xl bg-paper p-2"><QRCodeSVG value={`RAYOCERO:${profile.code}`} title="QR de jugador" /></div>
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
        <button className="btn-lime" disabled={disabled || !category}>Guardar pareja</button>
      </form>
    </details>
  </Card>;
}

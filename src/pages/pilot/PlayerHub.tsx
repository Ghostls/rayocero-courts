import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowUpRight, Bell, CalendarDays, Check, ChevronRight, House, MapPin, QrCode, Settings2, UserRound } from 'lucide-react';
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
  { id: 'juegos', label: 'Mis juegos', icon: CalendarDays },
  { id: 'avisos', label: 'Avisos', icon: Bell },
  { id: 'perfil', label: 'Perfil', icon: UserRound },
] as const;
type Tab = typeof tabs[number]['id'];

const statuses: Record<string, string> = {
  PROGRAMADO: 'Programado', LLAMADO: 'Llamado a cancha', EN_CANCHA: 'En cancha', EN_CURSO: 'En juego',
  SUSPENDIDO: 'Suspendido', CANCELADO: 'Cancelado', FINALIZADO: 'Finalizado', VALIDADO: 'Resultado validado',
  WALKOVER: 'W.O.', RETIRADO: 'Retiro',
};
const accents: Array<[Preferences['accent'], string]> = [['lime','Lima'], ['cyan','Cian'], ['sand','Arena']];

function gameTime(game: Pick<Game, 'starts_at' | 'tz'>) {
  if (!game.starts_at) return 'Horario por confirmar';
  const date = new Date(game.starts_at);
  const format: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat('es-VE', { ...format, timeZone: game.tz }).format(date);
  } catch {
    return new Intl.DateTimeFormat('es-VE', { ...format, timeZone: 'America/Caracas' }).format(date);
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

export default function PlayerHub({ db, profile, onTournament }: {
  db: SupabaseClient; profile: PlayerIdentityData; onTournament: (id: string, registration: boolean) => void;
}) {
  const [tab, setTab] = useState<Tab>('inicio');
  const [data, setData] = useState<Dashboard>();
  const [error, setError] = useState('');
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const request = new AbortController();
    let timer: number;
    async function refresh() {
      if (!document.hidden) {
        try {
          const { data: result, error: failure } = await db.rpc('courts_player_home').abortSignal(request.signal);
          if (request.signal.aborted) return;
          if (failure) throw failure;
          if (!result) throw new Error('No se encontró el perfil vinculado.');
          setData(result as Dashboard);
          setError('');
        } catch {
          if (!request.signal.aborted) setError('No pudimos actualizar tus juegos y avisos. Intenta de nuevo.');
        }
      }
      if (!request.signal.aborted) timer = window.setTimeout(() => void refresh(), 30_000);
    }
    void refresh();
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [db, profile.id, revision]);

  function selectTab(next: Tab) {
    setAction('');
    setTab(next);
    requestAnimationFrame(() => { panel.current?.focus({ preventScroll: true }); panel.current?.scrollIntoView({ block: 'start' }); });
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
  const next = data?.games[0];
  const open = (id: string) => onTournament(id, false);
  const section = tab === 'inicio' ? 'Próximo juego' : tab === 'perfil' ? 'Personaliza tu perfil' : tabs.find(item => item.id === tab)?.label;

  return <div className="player-hub" data-accent={preferences?.accent ?? 'lime'}>
    <header className="player-hero player-card">
      <div className="player-avatar" aria-hidden="true">{initials || 'R'}</div>
      <div className="player-hero__copy">
        <h1>{preferences?.display_name || `${profile.first_name} ${profile.last_name}`}</h1>
        {preferences?.city && <p><MapPin size={14} aria-hidden="true" />{preferences.city}</p>}
        {preferences?.bio && <p className="player-bio">{preferences.bio}</p>}
      </div>
      <button type="button" className="player-icon" aria-label="Editar perfil" onClick={() => selectTab('perfil')}><Settings2 aria-hidden="true" /></button>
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
          <button type="button" className="player-card" onClick={() => dialog.current?.showModal()}>
            <QrCode aria-hidden="true" /><span><strong>QR de llegada</strong><small>Mesa Técnica</small></span><ChevronRight aria-hidden="true" />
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
        {data && tab === 'inicio' && (next ? <GameCard game={next} open={open} /> : <p className="player-card">Todavía no tienes próximos juegos publicados.</p>)}
        {data && tab === 'juegos' && (data.games.length ? <div className="player-games">{data.games.map(game => <GameCard key={game.id} game={game} open={open} />)}</div>
          : <p className="player-card">Cuando se publique el calendario de tus inscripciones, tus juegos aparecerán aquí.</p>)}
        {data && tab === 'avisos' && (data.notices.length ? <ul className="player-notices">{data.notices.map(n => <li key={n.key} className="player-card player-notice">
          <div><h3>{n.status === 'PROGRAMADO' ? 'Horario del partido' : statuses[n.status] ?? n.status} · #{n.number}</h3>
            <p>{n.tournament} · {n.category}</p><small>{gameTime(n)}{n.court && ` · ${n.court}`}</small></div>
          {n.read ? <Check size={18} aria-label="Leído" /> : <button type="button" className="player-icon" disabled={busy}
            aria-label={`Marcar aviso del partido ${n.number} como leído`} onClick={() => void markRead([n.key])}><Bell size={19} aria-hidden="true" /></button>}
        </li>)}</ul> : <p className="player-card">Aquí verás horarios publicados, cambios de cancha y novedades de tus partidos.</p>)}
        {preferences && tab === 'perfil' && <form className="player-card player-form" onSubmit={save}>
          <fieldset disabled={busy}>
            <label>Nombre en el perfil<input name="display_name" placeholder={`${profile.first_name} ${profile.last_name}`} maxLength={48} defaultValue={preferences.display_name} /></label>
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

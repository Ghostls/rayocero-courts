/**
 * @file App.tsx
 * @brief Shell: barra superior (marca, modo de datos, rol activo), navegación flotante tipo píldora y rutas.
 */
import { Suspense, lazy, useMemo, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  BarChart3, Bell, CalendarDays, ClipboardList, Coins, Gift, Home, LayoutDashboard, ListChecks, Settings, Shuffle, Swords, Trophy, UserRound, UserSquare2, Wallet,
} from 'lucide-react';
import { useApp } from './data/store';
import { sessionStore, useSession } from './data/session';
import { DATA_MODE } from './lib/supabase';
import { ROLE_LABEL, STAFF_ROLES, can, type Perm } from './lib/rbac';
import { cx } from './lib/util';
import { Chip, Logo, Modal, Toaster, TournamentCtx, Field } from './ui/kit';
import type { Role } from './types';
const HomePage = lazy(() => import('./pages/public/HomePage'));
const TournamentPage = lazy(() => import('./pages/public/TournamentPage'));
const RegisterPage = lazy(() => import('./pages/public/RegisterPage'));
const PlayerPortal = lazy(() => import('./pages/player/PlayerPortal'));
const Dashboard = lazy(() => import('./pages/admin/Dashboard'));
const NewTournament = lazy(() => import('./pages/admin/NewTournament'));
const SetupPage = lazy(() => import('./pages/admin/SetupPage'));
const Registrations = lazy(() => import('./pages/admin/Registrations'));
const Draws = lazy(() => import('./pages/admin/Draws'));
const CalendarPage = lazy(() => import('./pages/admin/CalendarPage'));
const MatchesPage = lazy(() => import('./pages/admin/MatchesPage'));
const DeskPage = lazy(() => import('./pages/admin/DeskPage'));
const CashierPage = lazy(() => import('./pages/admin/CashierPage'));
const KitsPage = lazy(() => import('./pages/admin/KitsPage'));
const RankingPage = lazy(() => import('./pages/admin/RankingPage'));
const CommsPage = lazy(() => import('./pages/admin/CommsPage'));
const ReportsPage = lazy(() => import('./pages/admin/ReportsPage'));
const SettingsPage = lazy(() => import('./pages/admin/SettingsPage'));

interface NavItem { to: string; label: string; icon: typeof Home; perm?: Perm; end?: boolean }

const PUBLIC_NAV: NavItem[] = [
  { to: '/', label: 'Inicio', icon: Home, end: true },
  { to: '/jugador', label: 'Jugador', icon: UserRound },
  { to: '/admin', label: 'Gestión', icon: LayoutDashboard },
];

const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Panel', icon: LayoutDashboard, end: true },
  { to: '/admin/configuracion', label: 'Torneo', icon: ListChecks, perm: 'tournament.manage' },
  { to: '/admin/inscripciones', label: 'Parejas', icon: ClipboardList, perm: 'registration.manage' },
  { to: '/admin/sorteo', label: 'Cuadros', icon: Shuffle, perm: 'draw.manage' },
  { to: '/admin/calendario', label: 'Calendario', icon: CalendarDays, perm: 'schedule.manage' },
  { to: '/admin/partidos', label: 'Partidos', icon: Swords, perm: 'result.record' },
  { to: '/admin/mesa', label: 'Mesa', icon: UserSquare2, perm: 'checkin' },
  { to: '/admin/caja', label: 'Caja', icon: Wallet, perm: 'payment.collect' },
  { to: '/admin/kits', label: 'Kits', icon: Gift, perm: 'kit.deliver' },
  { to: '/admin/ranking', label: 'Ranking', icon: Trophy },
  { to: '/admin/avisos', label: 'Avisos', icon: Bell, perm: 'notify.send' },
  { to: '/admin/reportes', label: 'Reportes', icon: BarChart3, perm: 'report.view' },
  { to: '/admin/ajustes', label: 'Ajustes', icon: Settings, perm: 'config.manage' },
];

function RoleSwitcher() {
  const role = useSession((s) => s.role);
  const actor = useSession((s) => s.actor);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(actor);
  return (
    <>
      <button onClick={() => { setName(actor); setOpen(true); }} className="btn-ghost btn-sm max-w-[150px] sm:max-w-[220px]" title="Cambiar rol de esta pestaña">
        <Coins size={13} className="shrink-0 text-lime" />
        <span className="truncate">{ROLE_LABEL[role]}</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Rol de esta pestaña">
        <p className="mb-4 text-sm text-white/60">
          Cada pestaña tiene su propio operador sobre los mismos datos: abre dos pestañas con distintos roles para probar concurrencia (dos cajeros, dos árbitros).
          En producción el rol viene de la sesión autenticada y se aplica con RLS; esto es sólo el simulador.
        </p>
        <div className="space-y-4">
          <Field label="Nombre del operador"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-2">
            {([...STAFF_ROLES, 'JUGADOR', 'PUBLICO'] as Role[]).map((r) => (
              <button key={r} onClick={() => { sessionStore.getState().set({ role: r, actor: name.trim() || ROLE_LABEL[r] }); setOpen(false); }}
                className={cx('rounded-2xl border px-3 py-2.5 text-left text-xs font-semibold transition', r === role ? 'border-lime bg-lime/10 text-lime' : 'border-white/10 bg-white/5 hover:border-white/30')}>
                {ROLE_LABEL[r]}
              </button>
            ))}
          </div>
        </div>
      </Modal>
    </>
  );
}

function FloatingNav({ items }: { items: NavItem[] }) {
  const role = useSession((s) => s.role);
  const visible = items.filter((i) => !i.perm || can(role, i.perm));
  return (
    <nav aria-label="Navegación principal" className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-3 no-print">
      <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="glass-strong flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1.5 shadow-2xl shadow-black/60">
        {visible.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} aria-label={i.label} className={({ isActive }) => cx('flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2.5 text-xs font-semibold transition', isActive ? 'bg-lime text-ink' : 'text-white/60 hover:bg-white/5 hover:text-paper')}>
            {({ isActive }) => (
              <>
                <i.icon size={16} />
                <span className={isActive ? 'inline' : 'hidden lg:inline'}>{i.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </motion.div>
    </nav>
  );
}

function TopBar() {
  const demo = useApp((s) => s.tournaments.some((t) => t.demo));
  return (
    <header className="sticky top-0 z-30 border-b border-white/5 bg-ink/70 backdrop-blur-xl no-print">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3">
        <Link to="/" aria-label="Inicio"><Logo /></Link>
        <div className="flex items-center gap-2">
          <Chip tone={DATA_MODE === 'LOCAL_DEMO' ? 'warn' : 'info'} className="hidden sm:inline-flex" >{DATA_MODE === 'LOCAL_DEMO' ? 'Datos locales · DEMO' : 'Supabase (sin conectar)'}</Chip>
          {demo && <Chip tone="lime" className="hidden md:inline-flex">Torneo simulado</Chip>}
          <RoleSwitcher />
        </div>
      </div>
    </header>
  );
}

export default function App() {
  const loc = useLocation();
  const [tournamentId, setTournamentId] = useState<string | null>(null);
  const ctx = useMemo(() => ({ tournamentId, setTournamentId }), [tournamentId]);
  const isAdmin = loc.pathname.startsWith('/admin');
  return (
    <TournamentCtx.Provider value={ctx}>
      <div className="relative min-h-screen pb-28">
        <TopBar />
        <main className="mx-auto max-w-7xl px-4 py-6">
          <Suspense fallback={<div className="grid place-items-center py-32"><span className="live-dot" aria-label="Cargando" /></div>}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/t/:id" element={<TournamentPage />} />
            <Route path="/t/:id/inscripcion" element={<RegisterPage />} />
            <Route path="/jugador" element={<PlayerPortal />} />
            <Route path="/admin" element={<Dashboard />} />
            <Route path="/admin/nuevo" element={<NewTournament />} />
            <Route path="/admin/configuracion" element={<SetupPage />} />
            <Route path="/admin/inscripciones" element={<Registrations />} />
            <Route path="/admin/sorteo" element={<Draws />} />
            <Route path="/admin/calendario" element={<CalendarPage />} />
            <Route path="/admin/partidos" element={<MatchesPage />} />
            <Route path="/admin/mesa" element={<DeskPage />} />
            <Route path="/admin/caja" element={<CashierPage />} />
            <Route path="/admin/kits" element={<KitsPage />} />
            <Route path="/admin/ranking" element={<RankingPage />} />
            <Route path="/admin/avisos" element={<CommsPage />} />
            <Route path="/admin/reportes" element={<ReportsPage />} />
            <Route path="/admin/ajustes" element={<SettingsPage />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
          </Suspense>
        </main>
        <FloatingNav items={isAdmin ? ADMIN_NAV : PUBLIC_NAV} />
        <Toaster />
      </div>
    </TournamentCtx.Provider>
  );
}

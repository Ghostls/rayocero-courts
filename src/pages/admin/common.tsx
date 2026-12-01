/**
 * @file common.tsx
 * @brief Cabecera, compuerta de permisos y selector de torneo para pantallas de gestión.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useSession } from '../../data/session';
import { can, ROLE_LABEL, type Perm } from '../../lib/rbac';
import { useApp } from '../../data/store';
import { Empty, TournamentCtx, useTournamentId } from '../../ui/kit';
import { useActiveTournament } from '../../ui/shared';
import type { Tournament } from '../../types';
import { useContext } from 'react';

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  const tournaments = useApp((s) => s.tournaments);
  const { tournamentId, setTournamentId } = useTournamentId();
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1">
        <div className="label">Gestión</div>
        <h1 className="h-display text-3xl">{title}</h1>
        {sub && <div className="text-sm text-white/50">{sub}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {tournaments.length > 1 && (
          <select className="input !w-auto !rounded-full !py-2 text-xs" value={tournamentId ?? ''} onChange={(e) => setTournamentId(e.target.value)} aria-label="Torneo">
            {tournaments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        {actions}
      </div>
    </div>
  );
}

/** Renderiza hijos sólo si el rol activo tiene el permiso (la seguridad real es RLS/RPC en servidor). */
export function Gate({ perm, children }: { perm: Perm; children: (t: Tournament) => ReactNode }) {
  const role = useSession((s) => s.role);
  const t = useActiveTournament();
  useContext(TournamentCtx);
  if (!can(role, perm)) {
    return <Empty icon={<Lock />} title="Sin permiso para esta pantalla" hint={`El rol “${ROLE_LABEL[role]}” no puede ejecutar esta función. Cambia de rol desde la barra superior (simulador).`} />;
  }
  if (!t) {
    return (
      <Empty title="Aún no hay torneos" hint="Crea uno con el asistente o carga el torneo demo desde el inicio." icon={<Link to="/admin/nuevo" className="btn-lime">Crear torneo</Link>} />
    );
  }
  return <>{children(t)}</>;
}

/**
 * @file rbac.ts
 * @brief Matriz de permisos por rol. En producción la MISMA matriz se aplica en el servidor
 *        (RLS + funciones SECURITY DEFINER en supabase/migrations/*). Ocultar botones no es seguridad.
 */
import type { Role, Sport } from '../types';

export type Perm =
  | 'tournament.manage'
  | 'registration.manage'
  | 'draw.manage'
  | 'schedule.manage'
  | 'schedule.exception'
  | 'result.record'
  | 'result.validate'
  | 'result.correct'
  | 'checkin'
  | 'payment.collect'
  | 'payment.confirm'
  | 'payment.refund'
  | 'kit.deliver'
  | 'kit.stock'
  | 'notify.send'
  | 'config.manage'
  | 'staff.manage'
  | 'report.view';

const ALL: Perm[] = [
  'tournament.manage', 'registration.manage', 'draw.manage', 'schedule.manage', 'schedule.exception', 'result.record', 'result.validate',
  'result.correct', 'checkin', 'payment.collect', 'payment.confirm', 'payment.refund', 'kit.deliver', 'kit.stock', 'notify.send',
  'config.manage', 'staff.manage', 'report.view',
];

const REF: Perm[] = ['draw.manage', 'schedule.manage', 'result.record', 'result.validate', 'result.correct', 'report.view'];

export const ROLE_PERMS: Record<Role, Perm[]> = {
  SUPERADMIN: ALL,
  DIRECTOR: ALL.filter((p) => p !== 'staff.manage'),
  ARBITRO_PRINCIPAL: [...REF, 'schedule.exception', 'checkin'],
  ARBITRO_PADEL: REF,
  ARBITRO_BT: REF,
  MESA_TECNICA: ['checkin', 'registration.manage', 'report.view'],
  CAJERO: ['payment.collect', 'payment.confirm', 'report.view'],
  KITS: ['kit.deliver', 'kit.stock'],
  RESULTADOS: ['result.record'],
  JUGADOR: [],
  PUBLICO: [],
};

export const ROLE_LABEL: Record<Role, string> = {
  SUPERADMIN: 'Superadministrador',
  DIRECTOR: 'Director del torneo',
  ARBITRO_PRINCIPAL: 'Árbitro principal',
  ARBITRO_PADEL: 'Árbitro de pádel',
  ARBITRO_BT: 'Árbitro de beach tennis',
  MESA_TECNICA: 'Mesa técnica',
  CAJERO: 'Cajero',
  KITS: 'Encargado de kits',
  RESULTADOS: 'Operador de resultados',
  JUGADOR: 'Jugador',
  PUBLICO: 'Público',
};

/** ¿Puede `role` ejercer `perm`? Para permisos deportivos se pasa el deporte afectado. */
export function can(role: Role, perm: Perm, sport?: Sport): boolean {
  if (!ROLE_PERMS[role].includes(perm)) return false;
  if (sport) {
    if (role === 'ARBITRO_PADEL' && sport !== 'PADEL') return false;
    if (role === 'ARBITRO_BT' && sport !== 'BEACH_TENNIS') return false;
  }
  return true;
}

export const STAFF_ROLES: Role[] = ['SUPERADMIN', 'DIRECTOR', 'ARBITRO_PRINCIPAL', 'ARBITRO_PADEL', 'ARBITRO_BT', 'MESA_TECNICA', 'CAJERO', 'KITS', 'RESULTADOS'];

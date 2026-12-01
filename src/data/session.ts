/**
 * @file session.ts
 * @brief Sesión de operador (rol + nombre) POR PESTAÑA (sessionStorage).
 * Permite demostrar dos operadores distintos sobre la misma base compartida (localStorage).
 * En producción esto lo reemplaza Supabase Auth + `user_roles`.
 */
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { Role } from '../types';

export interface SessionState {
  role: Role;
  actor: string;
  playerId: string | null;
  set: (p: Partial<Pick<SessionState, 'role' | 'actor' | 'playerId'>>) => void;
}

const KEY = 'rayocero.session.v1';
function load(): Partial<SessionState> {
  try {
    if (typeof sessionStorage === 'undefined') return {};
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<SessionState>;
  } catch {
    return {};
  }
}

export const sessionStore = createStore<SessionState>((set, get) => ({
  role: 'SUPERADMIN',
  actor: 'Admin RayoCero',
  playerId: null,
  ...load(),
  set: (p) => {
    set(p);
    try {
      if (typeof sessionStorage !== 'undefined') {
        const { role, actor, playerId } = get();
        sessionStorage.setItem(KEY, JSON.stringify({ role, actor, playerId }));
      }
    } catch {
      /* almacenamiento no disponible */
    }
  },
}));

export const useSession = <T,>(sel: (s: SessionState) => T): T => useStore(sessionStore, sel);
export const getActor = (): { role: Role; actor: string } => {
  const s = sessionStore.getState();
  return { role: s.role, actor: s.actor };
};

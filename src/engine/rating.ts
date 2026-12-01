/**
 * @file rating.ts
 * @brief Nivel Elo (separado de los puntos de circuito) y tabla de puntos de circuito configurable.
 *
 *   E_A = 1 / (1 + 10^((R_B - R_A)/400))      R'_A = R_A + K · (S_A − E_A)
 *
 * El rating de pareja es el promedio de sus jugadores; cada jugador recibe el mismo delta de equipo.
 * Glicko-2 queda pendiente (ver docs/PENDIENTES.md). El Elo NO es un ranking federativo oficial.
 */

export const expectedScore = (ra: number, rb: number): number => 1 / (1 + 10 ** ((rb - ra) / 400));

export interface EloOptions {
  k?: number;
  /** Multiplicador por margen de juegos (1 = desactivado). */
  marginMultiplier?: number;
}

export function eloDelta(teamA: readonly number[], teamB: readonly number[], aWon: boolean, opts: EloOptions = {}): { deltaA: number; deltaB: number } {
  const avg = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const ra = avg(teamA);
  const rb = avg(teamB);
  const k = (opts.k ?? 32) * (opts.marginMultiplier ?? 1);
  const ea = expectedScore(ra, rb);
  const dA = k * ((aWon ? 1 : 0) - ea);
  return { deltaA: Math.round(dA * 100) / 100, deltaB: Math.round(-dA * 100) / 100 };
}

export type Placement = 'CAMPEON' | 'SUBCAMPEON' | 'SEMIFINAL' | 'CUARTOS' | 'OCTAVOS' | 'PARTICIPACION' | 'CONS_CAMPEON' | 'CONS_FINALISTA';

export interface PointsTable {
  id: string;
  version: number;
  name: string;
  points: Record<Placement, number>;
}

export const DEFAULT_POINTS: PointsTable = {
  id: 'default',
  version: 1,
  name: 'Tabla estándar RayoCero (editable)',
  points: { CAMPEON: 100, SUBCAMPEON: 70, SEMIFINAL: 45, CUARTOS: 25, OCTAVOS: 12, PARTICIPACION: 5, CONS_CAMPEON: 10, CONS_FINALISTA: 6 },
};

/** Posición final de una pareja a partir de la ronda más lejana alcanzada en el cuadro principal. */
export function placementFor(roundReached: number, totalRounds: number, won: boolean): Placement {
  if (roundReached === totalRounds) return won ? 'CAMPEON' : 'SUBCAMPEON';
  const fromEnd = totalRounds - roundReached; // 1 = semifinal
  if (fromEnd === 1) return 'SEMIFINAL';
  if (fromEnd === 2) return 'CUARTOS';
  if (fromEnd === 3) return 'OCTAVOS';
  return 'PARTICIPACION';
}

export const pointsFor = (table: PointsTable, p: Placement, bonus = 0): number => table.points[p] + bonus;

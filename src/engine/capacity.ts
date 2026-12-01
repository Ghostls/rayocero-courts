/**
 * @file capacity.ts
 * @brief Estimación de capacidad ANTES de publicar: partidos requeridos vs minutos-cancha disponibles.
 */
import type { SCourt, SSport } from './scheduler';
import { MIN } from './scheduler';

export type CapFormat = 'ELIMINACION' | 'ELIMINACION_CONSOLACION' | 'GRUPOS_ELIMINATORIA' | 'ROUND_ROBIN' | 'AMERICANO' | 'MEXICANO';

/** Cantidad estimada de partidos reales (sin BYE). */
export function estimateMatches(format: CapFormat, pairs: number, opts: { groups?: number; advancePerGroup?: number } = {}): number {
  if (pairs < 2) return 0;
  switch (format) {
    case 'ELIMINACION':
      return pairs - 1;
    case 'ELIMINACION_CONSOLACION': {
      // principal: n-1. Consolación: ~ (perdedores de primera ronda real) - 1 (cota superior razonable)
      const size = 2 ** Math.ceil(Math.log2(pairs));
      const realR1 = size / 2 - (size - pairs);
      const feeders = realR1 + (size >= 8 ? size - pairs : 0);
      return pairs - 1 + Math.max(0, feeders - 1);
    }
    case 'ROUND_ROBIN':
      return (pairs * (pairs - 1)) / 2;
    case 'GRUPOS_ELIMINATORIA': {
      const g = Math.max(1, opts.groups ?? Math.ceil(pairs / 4));
      const per = Math.ceil(pairs / g);
      const groupMatches = g * ((per * (per - 1)) / 2);
      const qualified = g * (opts.advancePerGroup ?? 2);
      return groupMatches + Math.max(0, qualified - 1);
    }
    case 'AMERICANO':
    case 'MEXICANO':
      return Math.ceil(pairs / 2) * 3; // pairs = jugadores; ~3 rondas por defecto
  }
}

export interface CapacityInput {
  categories: { id: string; name: string; sport: SSport; format: CapFormat; pairs: number; matchMinutes: number }[];
  courts: SCourt[];
}

export interface CapacityReport {
  bySport: Record<SSport, { requiredMin: number; availableMin: number; utilization: number; ok: boolean }>;
  byCategory: { id: string; name: string; matches: number; minutes: number }[];
  warnings: string[];
}

export function estimateCapacity(input: CapacityInput): CapacityReport {
  const bySport: CapacityReport['bySport'] = {
    PADEL: { requiredMin: 0, availableMin: 0, utilization: 0, ok: true },
    BEACH_TENNIS: { requiredMin: 0, availableMin: 0, utilization: 0, ok: true },
  };
  const byCategory: CapacityReport['byCategory'] = [];
  for (const c of input.courts) for (const w of c.windows) bySport[c.sport].availableMin += (w.end - w.start) / MIN;
  const courtOf = (s: SSport) => input.courts.find((c) => c.sport === s);
  for (const cat of input.categories) {
    const matches = estimateMatches(cat.format, cat.pairs);
    const co = courtOf(cat.sport)?.changeoverMin ?? 0;
    const minutes = matches * (cat.matchMinutes + co);
    byCategory.push({ id: cat.id, name: cat.name, matches, minutes });
    bySport[cat.sport].requiredMin += minutes;
  }
  const warnings: string[] = [];
  (['PADEL', 'BEACH_TENNIS'] as SSport[]).forEach((s) => {
    const r = bySport[s];
    r.utilization = r.availableMin ? r.requiredMin / r.availableMin : r.requiredMin ? Infinity : 0;
    r.ok = r.utilization <= 0.85;
    const label = s === 'PADEL' ? 'Pádel' : 'Beach tennis';
    if (r.requiredMin && !r.availableMin) warnings.push(`${label}: hay categorías pero ninguna cancha con horario disponible.`);
    else if (r.utilization > 1) warnings.push(`${label}: IMPOSIBLE — se requieren ${Math.round(r.requiredMin / 60)} h-cancha y sólo hay ${Math.round(r.availableMin / 60)} h-cancha.`);
    else if (r.utilization > 0.85) warnings.push(`${label}: capacidad ajustada (${Math.round(r.utilization * 100)}% de uso). Con descansos y dependencias es probable que no alcance.`);
  });
  return { bySport, byCategory, warnings };
}

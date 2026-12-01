/**
 * @file scheduler.ts
 * @brief Motor de programación: validador global de restricciones, planificador heurístico
 *        determinista y reprogramación incremental con vista previa de impacto.
 *
 * RESTRICCIONES (ver docs/ARCHITECTURE.md):
 *   R1 solape de JUGADOR (cualquier deporte/categoría/pareja) · R2 descanso mínimo ·
 *   R3 compatibilidad cancha-deporte · R4 solape de cancha + cambio entre partidos ·
 *   R5 dependencias · R7 ventanas del complejo/bloqueos · R9 árbitro · R10 partidos fijos.
 *
 * ALCANCE: este módulo es el planificador LOCAL (heurística voraz con validación exacta).
 * Garantiza que lo que publica pasa el validador, pero NO garantiza optimalidad. El óptimo
 * (CP-SAT) lo calcula `scheduler-service/` (OR-Tools). Estados devueltos: FEASIBLE | PARTIAL |
 * INFEASIBLE; nunca "OPTIMAL".
 */

export type SSport = 'PADEL' | 'BEACH_TENNIS';
export type MatchStatus =
  | 'PROGRAMADO'
  | 'LLAMADO'
  | 'CHECK_IN_PENDIENTE'
  | 'EN_CANCHA'
  | 'EN_CURSO'
  | 'SUSPENDIDO'
  | 'FINALIZADO'
  | 'VALIDADO'
  | 'WALKOVER'
  | 'RETIRADO'
  | 'CANCELADO';

export const MIN = 60_000;

export interface Interval {
  start: number;
  end: number;
}

export interface SCourt {
  id: string;
  sport: SSport;
  name: string;
  windows: Interval[];
  blocks: (Interval & { reason?: string })[];
  changeoverMin: number;
}

export interface SMatch {
  id: string;
  sport: SSport;
  categoryId: string;
  categoryRank: number;
  round: number;
  label: string;
  durationMin: number;
  /** Jugadores YA conocidos (parcial si sólo una pareja está determinada). */
  playerIds: string[];
  dependsOn: string[];
  restMin: number;
  locked: boolean;
  status: MatchStatus;
  courtId: string | null;
  start: number | null;
  actualStart?: number | null;
  actualEnd?: number | null;
  refereeId?: string | null;
  deadline?: number | null;
}

export type ConflictType =
  | 'PLAYER_OVERLAP'
  | 'PLAYER_REST'
  | 'COURT_OVERLAP'
  | 'COURT_SPORT'
  | 'COURT_UNAVAILABLE'
  | 'DEPENDENCY'
  | 'REFEREE_OVERLAP'
  | 'LOCKED_MOVE'
  | 'DEADLINE';

export interface Conflict {
  type: ConflictType;
  matchIds: string[];
  playerId?: string;
  message: string;
}

/** Conflictos físicamente imposibles o de integridad: NO admiten excepción (sólo descanso, árbitro y plazo son negociables). */
export const HARD_CONFLICTS: readonly ConflictType[] = ['LOCKED_MOVE', 'COURT_OVERLAP', 'COURT_SPORT', 'COURT_UNAVAILABLE', 'DEPENDENCY', 'PLAYER_OVERLAP'];

export const FIXED_STATUSES: readonly MatchStatus[] = ['EN_CANCHA', 'EN_CURSO', 'FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO', 'CANCELADO', 'SUSPENDIDO'];
export const isFixed = (m: SMatch): boolean => m.locked || FIXED_STATUSES.includes(m.status);
export const isActive = (m: SMatch): boolean => m.status !== 'CANCELADO';

export const plannedEnd = (m: SMatch): number => (m.start ?? 0) + m.durationMin * MIN;

/**
 * Fin efectivo: real si existe; si está en curso y se pasó de lo previsto, `now`
 * (recalcula con tiempos reales cuando existen, R2).
 */
export function effectiveEnd(m: SMatch, now?: number): number {
  if (m.actualEnd != null) return m.actualEnd;
  const start = m.actualStart ?? m.start ?? 0;
  const planned = start + m.durationMin * MIN;
  if (m.status === 'EN_CURSO' && now != null && now > planned) return now;
  return planned;
}

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
const key = (...ids: string[]) => ids.slice().sort().join('|');

export interface ExceptionSet {
  /** Claves `${type}:${ids ordenados}` aprobadas por un árbitro con justificación. */
  has(k: string): boolean;
}
export const conflictKey = (c: Conflict): string => `${c.type}:${key(...c.matchIds)}${c.playerId ? ':' + c.playerId : ''}`;

export interface ValidateOptions {
  now?: number;
  exceptions?: ReadonlySet<string>;
}

/** Validación exacta de todo el calendario. Un calendario sin conflictos devuelve []. */
export function validateSchedule(matches: readonly SMatch[], courts: readonly SCourt[], opts: ValidateOptions = {}): Conflict[] {
  const out: Conflict[] = [];
  const courtById = new Map(courts.map((c) => [c.id, c]));
  const byId = new Map(matches.map((m) => [m.id, m]));
  const placed = matches.filter((m) => isActive(m) && m.start != null && m.courtId);

  /** Historia inmodificable: un cruce entre partidos ya terminados no es accionable (EVOLUCIÓN). */
  const TERMINAL: readonly MatchStatus[] = ['FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO'];
  const PAIRWISE: readonly Conflict['type'][] = ['PLAYER_OVERLAP', 'PLAYER_REST', 'COURT_OVERLAP', 'DEPENDENCY', 'REFEREE_OVERLAP'];
  const add = (c: Conflict) => {
    if (opts.exceptions?.has(conflictKey(c))) return;
    if (PAIRWISE.includes(c.type) && c.matchIds.every((id) => TERMINAL.includes((byId.get(id) as SMatch).status))) return;
    out.push(c);
  };

  const iv = (m: SMatch, now?: number): Interval => ({ start: m.actualStart ?? (m.start as number), end: effectiveEnd(m, now) });

  // Por partido: cancha compatible, disponibilidad, dependencias, plazo
  for (const m of placed) {
    const court = courtById.get(m.courtId as string);
    const me = iv(m, opts.now);
    if (!court) {
      add({ type: 'COURT_UNAVAILABLE', matchIds: [m.id], message: `${m.label}: cancha inexistente` });
      continue;
    }
    if (court.sport !== m.sport) add({ type: 'COURT_SPORT', matchIds: [m.id], message: `${m.label}: ${court.name} no admite ${m.sport === 'PADEL' ? 'pádel' : 'beach tennis'}` });
    const planned: Interval = { start: m.start as number, end: plannedEnd(m) };
    if (!court.windows.some((w) => planned.start >= w.start && planned.end <= w.end)) add({ type: 'COURT_UNAVAILABLE', matchIds: [m.id], message: `${m.label}: fuera del horario de ${court.name}` });
    for (const b of court.blocks) if (overlaps(planned, b)) add({ type: 'COURT_UNAVAILABLE', matchIds: [m.id], message: `${m.label}: ${court.name} bloqueada${b.reason ? ` (${b.reason})` : ''}` });
    for (const depId of m.dependsOn) {
      const dep = byId.get(depId);
      if (dep && dep.start != null && isActive(dep) && me.start < effectiveEnd(dep, opts.now)) add({ type: 'DEPENDENCY', matchIds: [m.id, dep.id], message: `${m.label} empieza antes de que termine ${dep.label}` });
    }
    if (m.deadline != null && planned.end > m.deadline) add({ type: 'DEADLINE', matchIds: [m.id], message: `${m.label}: termina después del plazo` });
  }

  // Por cancha
  const perCourt = new Map<string, SMatch[]>();
  for (const m of placed) (perCourt.get(m.courtId as string) ?? perCourt.set(m.courtId as string, []).get(m.courtId as string) as SMatch[]).push(m);
  for (const [cid, list] of perCourt) {
    const court = courtById.get(cid);
    const co = (court?.changeoverMin ?? 0) * MIN;
    list.sort((a, b) => (a.start as number) - (b.start as number));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const x = list[i] as SMatch;
        const y = list[j] as SMatch;
        const ix = iv(x, opts.now);
        const iy = iv(y, opts.now);
        if (iy.start >= ix.end + co) break;
        add({ type: 'COURT_OVERLAP', matchIds: [x.id, y.id], message: `${court?.name ?? cid}: ${x.label} y ${y.label} se solapan` });
      }
    }
  }

  // Por jugador (cualquier deporte)
  const perPlayer = new Map<string, SMatch[]>();
  for (const m of placed) for (const p of m.playerIds) (perPlayer.get(p) ?? perPlayer.set(p, []).get(p) as SMatch[]).push(m);
  for (const [pid, list] of perPlayer) {
    list.sort((a, b) => (a.start as number) - (b.start as number));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const x = list[i] as SMatch;
        const y = list[j] as SMatch;
        const ix = iv(x, opts.now);
        const iy = iv(y, opts.now);
        const rest = Math.max(x.restMin, y.restMin) * MIN;
        if (iy.start >= ix.end + rest) break;
        if (iy.start < ix.end) add({ type: 'PLAYER_OVERLAP', matchIds: [x.id, y.id], playerId: pid, message: `Un mismo jugador tiene ${x.label} y ${y.label} al mismo tiempo` });
        else add({ type: 'PLAYER_REST', matchIds: [x.id, y.id], playerId: pid, message: `Descanso insuficiente entre ${x.label} y ${y.label} (mín. ${Math.max(x.restMin, y.restMin)} min)` });
      }
    }
  }

  // Árbitro
  const perRef = new Map<string, SMatch[]>();
  for (const m of placed) if (m.refereeId) (perRef.get(m.refereeId) ?? perRef.set(m.refereeId, []).get(m.refereeId) as SMatch[]).push(m);
  for (const [, list] of perRef) {
    list.sort((a, b) => (a.start as number) - (b.start as number));
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const x = list[i] as SMatch;
        const y = list[j] as SMatch;
        if (overlaps(iv(x, opts.now), iv(y, opts.now))) add({ type: 'REFEREE_OVERLAP', matchIds: [x.id, y.id], message: `El árbitro está asignado a ${x.label} y ${y.label} a la vez` });
      }
  }
  return dedupe(out);
}

function dedupe(cs: Conflict[]): Conflict[] {
  const seen = new Set<string>();
  return cs.filter((c) => {
    const k = conflictKey(c) + c.message;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Conflictos que implicaría colocar `matchId` en (courtId,start). No muta nada. */
export function validateMove(matches: readonly SMatch[], courts: readonly SCourt[], matchId: string, courtId: string, start: number, opts: ValidateOptions = {}): Conflict[] {
  const m = matches.find((x) => x.id === matchId);
  if (!m) return [{ type: 'LOCKED_MOVE', matchIds: [matchId], message: 'Partido inexistente' }];
  if (isFixed(m)) return [{ type: 'LOCKED_MOVE', matchIds: [matchId], message: `${m.label} está ${m.locked ? 'bloqueado' : m.status.toLowerCase().replace('_', ' ')} y no puede moverse automáticamente` }];
  const moved = matches.map((x) => (x.id === matchId ? { ...x, courtId, start } : x));
  return validateSchedule(moved, courts, opts).filter((c) => c.matchIds.includes(matchId));
}

/** Índices por cancha/jugador para colocar partidos sin recorrer todo cada vez. */
class Planner {
  private byCourt = new Map<string, SMatch[]>();
  private byPlayer = new Map<string, SMatch[]>();
  private byRef = new Map<string, SMatch[]>();
  private courtById: Map<string, SCourt>;
  private byId = new Map<string, SMatch>();
  constructor(public matches: SMatch[], public courts: readonly SCourt[], private now?: number) {
    this.courtById = new Map(courts.map((c) => [c.id, c]));
    for (const m of matches) {
      this.byId.set(m.id, m);
      if (m.start != null && m.courtId && isActive(m)) this.index(m);
    }
  }
  private index(m: SMatch) {
    (this.byCourt.get(m.courtId as string) ?? this.byCourt.set(m.courtId as string, []).get(m.courtId as string) as SMatch[]).push(m);
    for (const p of m.playerIds) (this.byPlayer.get(p) ?? this.byPlayer.set(p, []).get(p) as SMatch[]).push(m);
    if (m.refereeId) (this.byRef.get(m.refereeId) ?? this.byRef.set(m.refereeId, []).get(m.refereeId) as SMatch[]).push(m);
  }
  unindex(m: SMatch) {
    const rm = (arr?: SMatch[]) => {
      if (!arr) return;
      const i = arr.indexOf(m);
      if (i >= 0) arr.splice(i, 1);
    };
    rm(this.byCourt.get(m.courtId as string));
    for (const p of m.playerIds) rm(this.byPlayer.get(p));
    if (m.refereeId) rm(this.byRef.get(m.refereeId));
  }
  place(m: SMatch, courtId: string, start: number) {
    m.courtId = courtId;
    m.start = start;
    this.index(m);
  }
  unplace(m: SMatch) {
    this.unindex(m);
    m.courtId = null;
    m.start = null;
  }
  private ivOf(m: SMatch): Interval {
    return { start: m.actualStart ?? (m.start as number), end: effectiveEnd(m, this.now) };
  }
  depEnd(m: SMatch): number {
    let t = 0;
    for (const d of m.dependsOn) {
      const dep = this.byId.get(d);
      if (dep && dep.start != null && isActive(dep)) t = Math.max(t, effectiveEnd(dep, this.now));
    }
    return t;
  }
  /** ¿Se puede colocar `m` en (court,start)? Devuelve motivo de rechazo o null si es válido. */
  check(m: SMatch, court: SCourt, start: number): string | null {
    const end = start + m.durationMin * MIN;
    if (!court.windows.some((w) => start >= w.start && end <= w.end)) return 'ventana';
    for (const b of court.blocks) if (overlaps({ start, end }, b)) return 'bloqueo';
    if (m.deadline != null && end > m.deadline) return 'plazo';
    const co = court.changeoverMin * MIN;
    for (const o of this.byCourt.get(court.id) ?? []) {
      if (o === m) continue;
      const io = this.ivOf(o);
      if (start < io.end + co && io.start < end + co) return 'cancha';
    }
    for (const p of m.playerIds) {
      for (const o of this.byPlayer.get(p) ?? []) {
        if (o === m) continue;
        const io = this.ivOf(o);
        const rest = Math.max(m.restMin, o.restMin) * MIN;
        if (start < io.end + rest && io.start < end + rest) return 'jugador';
      }
    }
    if (m.refereeId) for (const o of this.byRef.get(m.refereeId) ?? []) if (o !== m && overlaps({ start, end }, this.ivOf(o))) return 'arbitro';
    // dependientes ya colocados no pueden quedar antes del fin de este
    for (const o of this.matches) if (o.start != null && o.dependsOn.includes(m.id) && o.start < end) return 'dependiente';
    return null;
  }
  /** Primer hueco válido ≥ `from` (alineado a `stepMin`), recorriendo ventanas de canchas compatibles. */
  findSlot(m: SMatch, from: number, stepMin: number): { courtId: string; start: number } | null {
    const step = stepMin * MIN;
    const cands: { courtId: string; start: number; load: number }[] = [];
    for (const court of this.courts) {
      if (court.sport !== m.sport) continue;
      const load = (this.byCourt.get(court.id) ?? []).length;
      for (const w of court.windows) {
        if (w.end <= from) continue;
        let t = Math.max(from, w.start);
        const r = (t - w.start) % step;
        if (r) t += step - r;
        for (; t + m.durationMin * MIN <= w.end; t += step) {
          if (this.check(m, court, t) === null) {
            cands.push({ courtId: court.id, start: t, load });
            break;
          }
        }
      }
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.start - b.start || a.load - b.load || (a.courtId < b.courtId ? -1 : 1));
    return cands[0] as { courtId: string; start: number };
  }
}

export type ScheduleStatus = 'FEASIBLE' | 'PARTIAL' | 'INFEASIBLE';

export interface AutoScheduleOptions {
  /** No colocar nada antes de este instante. */
  from: number;
  stepMin?: number;
  now?: number;
}

export interface AutoScheduleResult {
  status: ScheduleStatus;
  matches: SMatch[];
  placed: string[];
  unscheduled: { matchId: string; reason: string }[];
  /** Resultado de re-validar con el validador exacto: debe ser [] para FEASIBLE. */
  conflicts: Conflict[];
}

/**
 * Orden topológico estable (algoritmo de Kahn): un partido nunca aparece antes de sus dependencias dentro del conjunto;
 * entre los "listos" se elige por ronda, prioridad de categoría e id (determinista).
 * EVOLUCIÓN: antes sólo se ordenaba por ronda, y la consolación (que depende de rondas del cuadro principal de la
 * misma "ronda efectiva") podía colocarse antes que su alimentador, dejándolo sin franja posible.
 */
function planningOrder(ms: SMatch[]): SMatch[] {
  const cmp = (a: SMatch, b: SMatch) => a.round - b.round || a.categoryRank - b.categoryRank || (a.id < b.id ? -1 : 1);
  const inSet = new Set(ms.map((m) => m.id));
  const pending = new Map<string, number>(ms.map((m) => [m.id, m.dependsOn.filter((d) => inSet.has(d)).length]));
  const dependents = new Map<string, SMatch[]>();
  for (const m of ms) for (const d of m.dependsOn) if (inSet.has(d)) (dependents.get(d) ?? dependents.set(d, []).get(d)!).push(m);
  const ready = ms.filter((m) => pending.get(m.id) === 0).sort(cmp);
  const out: SMatch[] = [];
  while (ready.length) {
    const m = ready.shift() as SMatch;
    out.push(m);
    for (const x of dependents.get(m.id) ?? []) {
      const left = (pending.get(x.id) ?? 0) - 1;
      pending.set(x.id, left);
      if (left === 0) {
        // inserción ordenada para mantener el criterio determinista
        let i = ready.findIndex((r) => cmp(x, r) < 0);
        if (i < 0) i = ready.length;
        ready.splice(i, 0, x);
      }
    }
  }
  // Ciclos (no deberían existir): se agregan al final en orden estable para no perder partidos.
  if (out.length < ms.length) {
    const seen = new Set(out.map((m) => m.id));
    out.push(...ms.filter((m) => !seen.has(m.id)).sort(cmp));
  }
  return out;
}

/**
 * Programa todos los partidos sin horario. Los partidos fijos/bloqueados/ya colocados no se tocan (R10).
 * Los partidos cuyas dependencias no pudieron programarse quedan en `unscheduled` (no se publican a medias).
 */
export function autoSchedule(input: readonly SMatch[], courts: readonly SCourt[], opts: AutoScheduleOptions): AutoScheduleResult {
  const ms = input.map((m) => ({ ...m, playerIds: [...m.playerIds], dependsOn: [...m.dependsOn] }));
  const planner = new Planner(ms, courts, opts.now);
  const step = opts.stepMin ?? 15;
  const todo = planningOrder(ms.filter((m) => isActive(m) && (m.start == null || !m.courtId) && !isFixed(m)));
  const unscheduled: { matchId: string; reason: string }[] = [];
  const placed: string[] = [];
  const failed = new Set<string>();
  for (const m of todo) {
    if (m.dependsOn.some((d) => failed.has(d))) {
      failed.add(m.id);
      unscheduled.push({ matchId: m.id, reason: 'Depende de un partido que no pudo programarse' });
      continue;
    }
    const slot = planner.findSlot(m, Math.max(opts.from, planner.depEnd(m)), step);
    if (!slot) {
      failed.add(m.id);
      unscheduled.push({ matchId: m.id, reason: 'No hay franja válida en las ventanas disponibles (canchas/jugadores/descanso)' });
      continue;
    }
    planner.place(m, slot.courtId, slot.start);
    placed.push(m.id);
  }
  const conflicts = validateSchedule(ms, courts, { now: opts.now });
  const status: ScheduleStatus = unscheduled.length === 0 && conflicts.length === 0 ? 'FEASIBLE' : placed.length || ms.some((m) => m.start != null) ? 'PARTIAL' : 'INFEASIBLE';
  return { status, matches: ms, placed, unscheduled, conflicts };
}

export interface ScheduleChange {
  matchId: string;
  from: { courtId: string | null; start: number | null };
  to: { courtId: string | null; start: number | null };
}

export interface ReschedulePlan {
  status: ScheduleStatus;
  matches: SMatch[];
  changes: ScheduleChange[];
  unresolved: { matchId: string; reason: string }[];
  conflictsBefore: Conflict[];
  conflictsAfter: Conflict[];
}

/**
 * Reprogramación INCREMENTAL. Parte del calendario actual con los tiempos reales aplicados
 * (p.ej. un partido que terminará 60 min tarde: `actualEnd` o status EN_CURSO + now), detecta los
 * conflictos y mueve únicamente lo mínimo: sólo partidos NO fijos involucrados, y sólo hacia
 * adelante (nunca antes de su hora actual). Devuelve una PROPUESTA; no se publica sin aprobación.
 */
export function proposeReschedule(current: readonly SMatch[], courts: readonly SCourt[], opts: { now: number; stepMin?: number; exceptions?: ReadonlySet<string> }): ReschedulePlan {
  const step = opts.stepMin ?? 15;
  const before = validateSchedule(current, courts, { now: opts.now, exceptions: opts.exceptions });
  const work = current.map((m) => ({ ...m, playerIds: [...m.playerIds], dependsOn: [...m.dependsOn] }));
  const byId = new Map(work.map((m) => [m.id, m]));
  const original = new Map(current.map((m) => [m.id, { courtId: m.courtId, start: m.start }]));
  const planner = new Planner(work, courts, opts.now);
  const unresolved: { matchId: string; reason: string }[] = [];
  const stuck = new Set<string>();

  for (let iter = 0; iter < 25; iter++) {
    const conflicts = validateSchedule(work, courts, { now: opts.now, exceptions: opts.exceptions });
    const toMove = new Set<string>();
    for (const c of conflicts) {
      if (stuck.has(c.matchIds.join('|'))) continue;
      // se mueve el partido NO fijo que empieza más tarde
      const movable = c.matchIds.map((id) => byId.get(id) as SMatch).filter((m) => m && !isFixed(m)).sort((a, b) => (b.start ?? 0) - (a.start ?? 0));
      if (movable[0]) toMove.add(movable[0].id);
      else stuck.add(c.matchIds.join('|'));
    }
    if (!toMove.size) break;
    const order = planningOrder([...toMove].map((id) => byId.get(id) as SMatch));
    for (const m of order) planner.unplace(m);
    for (const m of order) {
      const o = original.get(m.id) as { courtId: string | null; start: number | null };
      const from = Math.max(opts.now, o.start ?? opts.now, planner.depEnd(m));
      const slot = planner.findSlot(m, from, step);
      if (slot) planner.place(m, slot.courtId, slot.start);
      else {
        unresolved.push({ matchId: m.id, reason: 'Sin franja válida: ampliar jornada, agregar cancha o autorizar excepción' });
        stuck.add(m.id);
        // se deja sin horario (no se publica como válido)
      }
    }
  }
  const changes: ScheduleChange[] = [];
  for (const m of work) {
    const o = original.get(m.id) as { courtId: string | null; start: number | null };
    if (o.courtId !== m.courtId || o.start !== m.start) changes.push({ matchId: m.id, from: o, to: { courtId: m.courtId, start: m.start } });
  }
  const after = validateSchedule(work, courts, { now: opts.now, exceptions: opts.exceptions });
  const status: ScheduleStatus = after.length === 0 && unresolved.length === 0 ? 'FEASIBLE' : changes.length ? 'PARTIAL' : 'INFEASIBLE';
  return { status, matches: work, changes, unresolved, conflictsBefore: before, conflictsAfter: after };
}

/** Rango de cada match planificado; útil para UI. */
export const matchInterval = (m: SMatch): Interval | null => (m.start == null ? null : { start: m.start, end: plannedEnd(m) });

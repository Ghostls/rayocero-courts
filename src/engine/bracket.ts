/**
 * @file bracket.ts
 * @brief Motor de cuadros de eliminación directa (+ consolación) con BYE, siembra y
 *        propagación determinista.
 *
 * Diseño:
 *  - El cuadro se describe por una estructura BASE inmutable (`baseA/baseB`) y un mapa de
 *    RESULTADOS (`matchId -> ganador`). El estado visible es `replay(base, results)`.
 *  - Esto hace que la propagación sea idempotente (aplicar dos veces el mismo resultado no
 *    cambia nada) y que una corrección calcule su impacto exacto sin destruir en silencio
 *    partidos dependientes: los resultados que dejan de ser compatibles se reportan en `dropped`.
 *
 * Posiciones: ver `standardOrder`. Con tamaño S=2^k el orden estándar coloca la semilla 1 arriba,
 * la 2 abajo y garantiza que 1 y 2 sólo puedan cruzarse en la final, 1-4 en semifinales, etc.
 * Los BYE ocupan los "números de semilla" n+1..S, es decir se enfrentan a las mejores semillas.
 */
import { mulberry32, seedFromString, shuffle } from './rng';

export const BYE = 'BYE' as const;
/** Plaza: id de entrante, BYE, o null (aún por determinar). */
export type Slot = string | typeof BYE | null;
export type DrawKind = 'MAIN' | 'CONS' | 'RR';
export type BStatus = 'PENDING' | 'READY' | 'BYE' | 'DONE';

export interface BMatch {
  id: string;
  draw: DrawKind;
  round: number; // 1-based dentro de su cuadro
  roundName: string;
  index: number; // posición dentro de la ronda
  a: Slot;
  b: Slot;
  baseA: Slot;
  baseB: Slot;
  /** La plaza A/B llega sin haber jugado ningún partido (vino de un BYE). */
  aFirst: boolean;
  bFirst: boolean;
  winnerTo?: { matchId: string; side: 'a' | 'b' };
  /** Destino del perdedor (consolación). `onlyIfFirst`: sólo si el perdedor no había jugado antes. */
  loserTo?: { matchId: string; side: 'a' | 'b'; onlyIfFirst: boolean };
  winner: string | null;
  loser: string | null;
  status: BStatus;
}

export interface EntrantInput {
  id: string;
  seed?: number | null;
}

export interface DrawOptions {
  entrants: EntrantInput[];
  randomSeed: string | number;
  consolation: boolean;
  prefix: string;
  /** Orden manual: la posición i recibe el "número" i+1 del cuadro (ignora sorteo aleatorio). */
  manualOrder?: string[];
}

export interface Draw {
  matches: BMatch[];
  size: number;
  byes: number;
  randomSeed: number;
  consolationSize: number;
}

export class BracketError extends Error {
  constructor(
    public code: 'MIN_ENTRANTS' | 'BAD_SEEDS' | 'NOT_READY' | 'INVALID_WINNER' | 'RESULT_EXISTS' | 'UNKNOWN_MATCH',
    message: string,
  ) {
    super(message);
    this.name = 'BracketError';
  }
}

export const nextPow2 = (n: number): number => {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
};

/** Orden estándar de semillas para un cuadro de tamaño potencia de 2: [1,16,8,9,4,13,5,12,...]. */
export function standardOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order.slice(0, size);
}

function roundLabel(draw: DrawKind, matchesInRound: number): string {
  const base =
    matchesInRound === 1
      ? 'Final'
      : matchesInRound === 2
        ? 'Semifinal'
        : matchesInRound === 4
          ? 'Cuartos de final'
          : matchesInRound === 8
            ? 'Octavos de final'
            : `Ronda de ${matchesInRound * 2}`;
  return draw === 'CONS' ? `Consolación · ${base}` : base;
}

function emptyMatch(id: string, draw: DrawKind, round: number, index: number, matchesInRound: number): BMatch {
  return {
    id,
    draw,
    round,
    roundName: roundLabel(draw, matchesInRound),
    index,
    a: null,
    b: null,
    baseA: null,
    baseB: null,
    aFirst: false,
    bFirst: false,
    winner: null,
    loser: null,
    status: 'PENDING',
  };
}

/** Crea el árbol vacío (todas las rondas) y enlaza ganador -> siguiente ronda. */
function buildTree(prefix: string, draw: DrawKind, size: number): BMatch[][] {
  const rounds: BMatch[][] = [];
  let count = size / 2;
  let r = 1;
  while (count >= 1) {
    const round: BMatch[] = [];
    for (let i = 0; i < count; i++) round.push(emptyMatch(`${prefix}-${draw === 'MAIN' ? 'M' : 'C'}-R${r}-${i}`, draw, r, i, count));
    rounds.push(round);
    count = count / 2;
    r++;
  }
  for (let r2 = 0; r2 < rounds.length - 1; r2++) {
    (rounds[r2] as BMatch[]).forEach((m, i) => {
      const next = (rounds[r2 + 1] as BMatch[])[Math.floor(i / 2)] as BMatch;
      m.winnerTo = { matchId: next.id, side: i % 2 === 0 ? 'a' : 'b' };
    });
  }
  return rounds;
}

/**
 * Genera un cuadro (principal y, opcionalmente, consolación).
 * @throws BracketError si hay < 2 entrantes o semillas inválidas.
 */
export function generateDraw(opts: DrawOptions): Draw {
  const { entrants, consolation, prefix } = opts;
  const n = entrants.length;
  if (n < 2) throw new BracketError('MIN_ENTRANTS', 'Se necesitan al menos 2 parejas para generar un cuadro');
  const size = nextPow2(n);
  const byes = size - n;
  const rs = typeof opts.randomSeed === 'number' ? opts.randomSeed >>> 0 : seedFromString(opts.randomSeed);
  const rnd = mulberry32(rs);

  const numberToSlot = new Map<number, Slot>();
  if (opts.manualOrder) {
    if (opts.manualOrder.length !== n || new Set(opts.manualOrder).size !== n) throw new BracketError('BAD_SEEDS', 'Orden manual inválido');
    opts.manualOrder.forEach((id, i) => numberToSlot.set(i + 1, id));
  } else {
    const seeded = entrants.filter((e) => e.seed != null).sort((x, y) => (x.seed as number) - (y.seed as number));
    const seen = new Set<number>();
    for (const s of seeded) {
      const v = s.seed as number;
      if (!Number.isInteger(v) || v < 1 || v > n || seen.has(v)) throw new BracketError('BAD_SEEDS', `Semilla inválida o repetida: ${v}`);
      seen.add(v);
      numberToSlot.set(v, s.id);
    }
    const rest = shuffle(entrants.filter((e) => e.seed == null), rnd);
    let u = 0;
    for (let num = 1; num <= n; num++) if (!numberToSlot.has(num)) numberToSlot.set(num, (rest[u++] as EntrantInput).id);
  }
  for (let num = n + 1; num <= size; num++) numberToSlot.set(num, BYE);

  const mainRounds = buildTree(prefix, 'MAIN', size);
  const order = standardOrder(size);
  (mainRounds[0] as BMatch[]).forEach((m, i) => {
    m.baseA = numberToSlot.get(order[2 * i] as number) ?? null;
    m.baseB = numberToSlot.get(order[2 * i + 1] as number) ?? null;
    m.a = m.baseA;
    m.b = m.baseB;
    m.aFirst = true;
    m.bFirst = true;
  });
  // Ronda 2: la plaza llega "sin jugar" si su origen fue un BYE de ronda 1.
  const r1 = mainRounds[0] as BMatch[];
  if (mainRounds[1]) {
    (mainRounds[1] as BMatch[]).forEach((m, i) => {
      m.aFirst = r1[2 * i]?.baseA === BYE || r1[2 * i]?.baseB === BYE;
      m.bFirst = r1[2 * i + 1]?.baseA === BYE || r1[2 * i + 1]?.baseB === BYE;
    });
  }

  let consRounds: BMatch[][] = [];
  let consolationSize = 0;
  if (consolation && size >= 4) {
    // Alimentadores: perdedores de R1 reales (siempre) + perdedores de R2 que llegaron sin jugar (condicional)
    const feeders: { m: BMatch; onlyIfFirst: boolean }[] = [];
    for (const m of r1) if (m.baseA !== BYE && m.baseB !== BYE) feeders.push({ m, onlyIfFirst: false });
    if (size >= 8) for (const m of mainRounds[1] as BMatch[]) if (m.aFirst || m.bFirst) feeders.push({ m, onlyIfFirst: !(m.aFirst && m.bFirst) });
    if (feeders.length >= 2) {
      consolationSize = nextPow2(feeders.length);
      consRounds = buildTree(prefix, 'CONS', consolationSize);
      const cOrder = standardOrder(consolationSize);
      const num2pos = new Map<number, { m: BMatch; side: 'a' | 'b' }>();
      (consRounds[0] as BMatch[]).forEach((cm, i) => {
        num2pos.set(cOrder[2 * i] as number, { m: cm, side: 'a' });
        num2pos.set(cOrder[2 * i + 1] as number, { m: cm, side: 'b' });
      });
      for (let num = 1; num <= consolationSize; num++) {
        const pos = num2pos.get(num) as { m: BMatch; side: 'a' | 'b' };
        const f = feeders[num - 1];
        if (f) {
          f.m.loserTo = { matchId: pos.m.id, side: pos.side, onlyIfFirst: f.onlyIfFirst };
        } else if (pos.side === 'a') {
          pos.m.baseA = BYE;
          pos.m.a = BYE;
        } else {
          pos.m.baseB = BYE;
          pos.m.b = BYE;
        }
      }
    }
  }

  const matches = [...mainRounds.flat(), ...consRounds.flat()];
  settleAll(matches);
  return { matches, size, byes, randomSeed: rs, consolationSize };
}

/** Resuelve BYE y estados READY/PENDING hasta punto fijo (muta `ms`). */
function settleAll(ms: BMatch[]): void {
  const byId = new Map(ms.map((m) => [m.id, m]));
  const push = (m: BMatch, value: Slot) => {
    if (!m.winnerTo) return;
    const t = byId.get(m.winnerTo.matchId);
    if (t) t[m.winnerTo.side] = value;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of ms) {
      if (m.status === 'DONE' || m.status === 'BYE') continue;
      const aBye = m.a === BYE;
      const bBye = m.b === BYE;
      if (aBye || bBye) {
        const other = aBye ? m.b : m.a;
        if (aBye && bBye) {
          m.status = 'BYE';
          m.winner = null;
          push(m, BYE);
          changed = true;
        } else if (other !== null) {
          m.status = 'BYE';
          m.winner = other as string;
          push(m, other);
          changed = true;
        }
        continue;
      }
      const st: BStatus = m.a !== null && m.b !== null ? 'READY' : 'PENDING';
      if (m.status !== st) {
        m.status = st;
        changed = true;
      }
    }
  }
}

export interface ReplayResult {
  matches: BMatch[];
  /** Resultados guardados que ya no son aplicables (participantes cambiaron / partido no listo). */
  dropped: string[];
}

/** Reconstruye el estado completo desde la base + resultados. Determinista e idempotente. */
export function replay(ms: readonly BMatch[], results: Readonly<Record<string, string>>): ReplayResult {
  const next: BMatch[] = ms.map((m) => ({
    ...m,
    a: m.baseA,
    b: m.baseB,
    winner: null,
    loser: null,
    status: 'PENDING' as BStatus,
  }));
  const byId = new Map(next.map((m) => [m.id, m]));
  settleAll(next);
  const pending = new Set(Object.keys(results).filter((id) => byId.has(id)));
  const dropped: string[] = Object.keys(results).filter((id) => !byId.has(id));
  let progress = true;
  while (progress && pending.size) {
    progress = false;
    for (const id of [...pending]) {
      const m = byId.get(id) as BMatch;
      if (m.status !== 'READY') continue;
      const w = results[id] as string;
      if (w !== m.a && w !== m.b) continue;
      const loserSide: 'a' | 'b' = w === m.a ? 'b' : 'a';
      const loser = m[loserSide] as string;
      m.status = 'DONE';
      m.winner = w;
      m.loser = loser;
      if (m.winnerTo) (byId.get(m.winnerTo.matchId) as BMatch)[m.winnerTo.side] = w;
      if (m.loserTo) {
        const tgt = byId.get(m.loserTo.matchId) as BMatch;
        const first = loserSide === 'a' ? m.aFirst : m.bFirst;
        tgt[m.loserTo.side] = !m.loserTo.onlyIfFirst || first ? loser : BYE;
      }
      settleAll(next);
      pending.delete(id);
      progress = true;
    }
  }
  for (const id of pending) dropped.push(id);
  return { matches: next, dropped };
}

export interface ApplyOutcome {
  matches: BMatch[];
  results: Record<string, string>;
  changed: boolean;
}

/**
 * Registra un resultado (idempotente).
 * - Mismo ganador ya registrado => `changed:false` sin cambios.
 * - Ganador distinto ya registrado => error RESULT_EXISTS (usar `correctResult`).
 */
export function applyResult(ms: readonly BMatch[], results: Readonly<Record<string, string>>, matchId: string, winnerId: string): ApplyOutcome {
  const current = replay(ms, results).matches;
  const m = current.find((x) => x.id === matchId);
  if (!m) throw new BracketError('UNKNOWN_MATCH', `Partido inexistente: ${matchId}`);
  if (m.status === 'DONE') {
    if (m.winner === winnerId) return { matches: current, results: { ...results }, changed: false };
    throw new BracketError('RESULT_EXISTS', 'El partido ya tiene un resultado distinto; use la corrección con aprobación');
  }
  if (m.status !== 'READY') throw new BracketError('NOT_READY', 'El partido aún no tiene ambos participantes');
  if (winnerId !== m.a && winnerId !== m.b) throw new BracketError('INVALID_WINNER', 'El ganador no participa en este partido');
  const nextResults = { ...results, [matchId]: winnerId };
  return { matches: replay(ms, nextResults).matches, results: nextResults, changed: true };
}

export interface CorrectionPreview {
  /** Partidos con resultado que dejarían de ser válidos si se aplica la corrección. */
  invalidated: string[];
  requiresApproval: boolean;
}

/**
 * Calcula el impacto de cambiar el ganador de `matchId` sin modificar nada.
 * EVOLUCIÓN: además de los resultados cuyo ganador deja de participar (`replay.dropped`), se invalidan los
 * resultados jugados contra un RIVAL DISTINTO al original (los participantes del partido cambian), en cascada,
 * porque un marcador contra otra pareja no es válido aunque el ganador siga presente.
 */
export function previewCorrection(ms: readonly BMatch[], results: Readonly<Record<string, string>>, matchId: string, newWinner: string): CorrectionPreview & { nextResults: Record<string, string> } {
  const pair = (m: BMatch) => [m.a, m.b].filter((x): x is string => !!x && x !== BYE).sort().join('|');
  const original = new Map(replay(ms, results).matches.map((m) => [m.id, pair(m)]));
  const cur: Record<string, string> = { ...results, [matchId]: newWinner };
  const invalidated = new Set<string>();
  for (let guard = 0; guard < ms.length + 2; guard++) {
    const r = replay(ms, cur);
    const drop = new Set(r.dropped.filter((id) => id !== matchId));
    for (const m of r.matches) {
      if (m.id !== matchId && cur[m.id] && pair(m) !== original.get(m.id)) drop.add(m.id);
    }
    if (!drop.size) break;
    for (const id of drop) {
      delete cur[id];
      invalidated.add(id);
    }
  }
  const list = [...invalidated].filter((id) => id in results);
  return { invalidated: list, requiresApproval: list.length > 0, nextResults: cur };
}

export interface CorrectionOutcome extends ApplyOutcome {
  invalidated: string[];
  applied: boolean;
  requiresApproval: boolean;
}

/**
 * Corrige un resultado. Si el cambio invalida partidos posteriores y `approved` es falso,
 * NO modifica nada y devuelve el impacto para que un árbitro autorizado lo apruebe.
 */
export function correctResult(
  ms: readonly BMatch[],
  results: Readonly<Record<string, string>>,
  matchId: string,
  newWinner: string,
  approved: boolean,
): CorrectionOutcome {
  const base = replay(ms, results).matches;
  const m = base.find((x) => x.id === matchId);
  if (!m) throw new BracketError('UNKNOWN_MATCH', `Partido inexistente: ${matchId}`);
  if (newWinner !== m.a && newWinner !== m.b) throw new BracketError('INVALID_WINNER', 'El ganador no participa en este partido');
  const prev = previewCorrection(ms, results, matchId, newWinner);
  if (prev.requiresApproval && !approved) {
    return { matches: base, results: { ...results }, changed: false, invalidated: prev.invalidated, applied: false, requiresApproval: true };
  }
  return {
    matches: replay(ms, prev.nextResults).matches,
    results: prev.nextResults,
    changed: true,
    invalidated: prev.invalidated,
    applied: true,
    requiresApproval: prev.requiresApproval,
  };
}

/** Invariantes estructurales de un sorteo (usado por tests y validación previa a publicar). */
export function validateDraw(draw: Draw): string[] {
  const errs: string[] = [];
  const r1 = draw.matches.filter((m) => m.draw === 'MAIN' && m.round === 1);
  const ids: string[] = [];
  for (const m of r1) {
    if (m.baseA === BYE && m.baseB === BYE) errs.push(`BYE vs BYE en ${m.id}`);
    for (const s of [m.baseA, m.baseB]) if (s && s !== BYE) ids.push(s);
  }
  if (new Set(ids).size !== ids.length) errs.push('Entrante repetido en ronda 1');
  if (ids.length !== draw.size - draw.byes) errs.push('Cantidad de entrantes inconsistente');
  return errs;
}

/** Cantidad de partidos reales (sin BYE) que requiere un cuadro dado. */
export function countRealMatches(draw: Draw): number {
  return draw.matches.filter((m) => m.status !== 'BYE').length;
}

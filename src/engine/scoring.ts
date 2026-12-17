/**
 * @file scoring.ts
 * @brief Motor de puntuación configurable por disciplina (pádel / beach tennis).
 *
 * IMPORTANTE: los presets son valores por defecto EDITABLES. El reglamento de cada torneo
 * decide qué modalidad aplica; verifique contra el reglamento vigente de la FIP (pádel) /
 * ITF (beach tennis) antes de usarlo en competencia oficial. No se aplican reglas de pádel
 * al beach tennis de forma automática: cada categoría referencia su propio ruleset.
 */

export type ScoringSport = 'PADEL' | 'BEACH_TENNIS';
export type GameMode = 'AD' | 'GOLDEN';

export interface Ruleset {
  id: string;
  name: string;
  sport: ScoringSport;
  /** Sets necesarios para ganar (2 = mejor de 3, 1 = set único). */
  setsToWin: number;
  gamesPerSet: number;
  /** Juegos a partir de los cuales se juega tie-break (p.ej. 6 => se juega a 6-6). null = sin tie-break. */
  tiebreakAt: number | null;
  /** Último set como super tie-break a N puntos (diferencia de 2). */
  decider: 'SET' | 'MATCH_TIEBREAK';
  matchTiebreakPoints: number;
  gameMode: GameMode;
}

export interface SetScore {
  a: number;
  b: number;
  /** true si es un super tie-break (a/b son puntos). */
  mtb?: boolean;
}

export const RULESETS: Ruleset[] = [
  { id: 'padel-bo3', name: 'Pádel · mejor de 3 sets a 6 (punto de oro)', sport: 'PADEL', setsToWin: 2, gamesPerSet: 6, tiebreakAt: 6, decider: 'SET', matchTiebreakPoints: 10, gameMode: 'GOLDEN' },
  { id: 'padel-bo3-mtb', name: 'Pádel · 2 sets a 6 + súper tie-break a 10', sport: 'PADEL', setsToWin: 2, gamesPerSet: 6, tiebreakAt: 6, decider: 'MATCH_TIEBREAK', matchTiebreakPoints: 10, gameMode: 'GOLDEN' },
  { id: 'padel-set9', name: 'Pádel · set único a 9 (social)', sport: 'PADEL', setsToWin: 1, gamesPerSet: 9, tiebreakAt: 8, decider: 'SET', matchTiebreakPoints: 10, gameMode: 'GOLDEN' },
  { id: 'bt-bo3', name: 'Beach tennis · mejor de 3 sets a 6', sport: 'BEACH_TENNIS', setsToWin: 2, gamesPerSet: 6, tiebreakAt: 6, decider: 'SET', matchTiebreakPoints: 10, gameMode: 'GOLDEN' },
  { id: 'bt-set9', name: 'Beach tennis · set único a 9', sport: 'BEACH_TENNIS', setsToWin: 1, gamesPerSet: 9, tiebreakAt: 8, decider: 'SET', matchTiebreakPoints: 10, gameMode: 'GOLDEN' },
  { id: 'bt-bo3-mtb', name: 'Beach tennis · 2 sets a 6 + súper tie-break a 10', sport: 'BEACH_TENNIS', setsToWin: 2, gamesPerSet: 6, tiebreakAt: 6, decider: 'MATCH_TIEBREAK', matchTiebreakPoints: 10, gameMode: 'GOLDEN' },
];

export const getRuleset = (id: string): Ruleset => RULESETS.find((r) => r.id === id) ?? (RULESETS[0] as Ruleset);

/** ¿(a,b) es un marcador final válido de set para este ruleset? */
export function isValidSet(rs: Ruleset, a: number, b: number): boolean {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a === b) return false;
  const w = Math.max(a, b);
  const l = Math.min(a, b);
  const g = rs.gamesPerSet;
  if (w === g && l <= g - 2) return true;
  if (w === g + 1 && l === g - 1) return true; // 7-5
  if (rs.tiebreakAt !== null && w === rs.tiebreakAt + 1 && l === rs.tiebreakAt) return true; // 7-6
  if (rs.tiebreakAt === null && w > g && w - l === 2) return true; // sets "a ventaja"
  return false;
}

/** Súper tie-break: primero a N con diferencia mínima de 2. */
export function isValidMatchTiebreak(rs: Ruleset, a: number, b: number): boolean {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a === b) return false;
  const w = Math.max(a, b);
  const l = Math.min(a, b);
  const n = rs.matchTiebreakPoints;
  if (w < n) return false;
  return w === n ? l <= n - 2 : w - l === 2;
}

export interface MatchValidation {
  ok: boolean;
  errors: string[];
  complete: boolean;
  winner: 'A' | 'B' | null;
  setsA: number;
  setsB: number;
  gamesA: number;
  gamesB: number;
}

/** Valida una secuencia de sets contra el ruleset y determina ganador. */
export function validateMatch(rs: Ruleset, sets: readonly SetScore[]): MatchValidation {
  const errors: string[] = [];
  let setsA = 0;
  let setsB = 0;
  let gamesA = 0;
  let gamesB = 0;
  let decided = false;
  sets.forEach((s, i) => {
    if (decided) {
      errors.push(`El set ${i + 1} no corresponde: el partido ya estaba decidido`);
      return;
    }
    const isDecider = setsA === rs.setsToWin - 1 && setsB === rs.setsToWin - 1 && rs.setsToWin > 1;
    const needMtb = isDecider && rs.decider === 'MATCH_TIEBREAK';
    if (needMtb !== !!s.mtb) {
      errors.push(needMtb ? `El set ${i + 1} debe registrarse como súper tie-break a ${rs.matchTiebreakPoints}` : `El set ${i + 1} no puede ser súper tie-break`);
      return;
    }
    const ok = needMtb ? isValidMatchTiebreak(rs, s.a, s.b) : isValidSet(rs, s.a, s.b);
    if (!ok) {
      errors.push(`Marcador inválido en el set ${i + 1}: ${s.a}-${s.b}`);
      return;
    }
    if (s.a > s.b) setsA++;
    else setsB++;
    if (!needMtb) {
      gamesA += s.a;
      gamesB += s.b;
    }
    if (setsA === rs.setsToWin || setsB === rs.setsToWin) decided = true;
  });
  const complete = errors.length === 0 && decided;
  return {
    ok: errors.length === 0,
    errors,
    complete,
    winner: complete ? (setsA > setsB ? 'A' : 'B') : null,
    setsA,
    setsB,
    gamesA,
    gamesB,
  };
}

export const formatSets = (sets: readonly SetScore[]): string => sets.map((s) => (s.mtb ? `[${s.a}-${s.b}]` : `${s.a}-${s.b}`)).join('  ');

/** Estado de un juego punto a punto. Devuelve etiquetas de marcador y ganador si lo hay. */
export function gameState(pa: number, pb: number, mode: GameMode): { label: [string, string]; winner: 'A' | 'B' | null } {
  const names = ['0', '15', '30', '40'];
  if (mode === 'GOLDEN') {
    if (pa >= 4 || pb >= 4) return { label: [names[Math.min(pa, 3)] as string, names[Math.min(pb, 3)] as string], winner: pa > pb ? 'A' : 'B' };
    return { label: [names[pa] as string, names[pb] as string], winner: null };
  }
  if (pa >= 4 || pb >= 4) {
    if (Math.abs(pa - pb) >= 2) return { label: ['G', 'G'], winner: pa > pb ? 'A' : 'B' };
    if (pa === pb) return { label: ['40', '40'], winner: null };
    return pa > pb ? { label: ['AD', '40'], winner: null } : { label: ['40', 'AD'], winner: null };
  }
  return { label: [names[pa] as string, names[pb] as string], winner: null };
}

// Manual FVP 2026/27, cap. 4.3, pág. 4. Activación explícita por normativa de categoría.
export type FvpMode = 'FVP75' | 'FVP60' | 'FVP1';
export type FvpScoreInput =
  | { status:'VALIDADO'; sets: readonly SetScore[] }
  | { status:'WALKOVER'; winner:'A'|'B' };

export function fvpResult(mode:FvpMode, input:FvpScoreInput) {
  if (!['FVP1','FVP75','FVP60'].includes(mode)) throw new Error('Normativa FVP desconocida.');
  const first = mode === 'FVP1';
  const pointMode = first ? 'STAR_POINT' as const : 'GOLDEN' as const;
  const rules:Ruleset = {id:mode, name:mode, sport:'PADEL', setsToWin:2, gamesPerSet:6, tiebreakAt:6,
    decider:first?'SET':'MATCH_TIEBREAK', matchTiebreakPoints:10,
    // validateMatch sólo comprueba parciales. El tanteo punto a punto usa fvpGame.
    gameMode:'GOLDEN'};
  let sets:SetScore[];
  if (input.status==='WALKOVER') {
    if (input.winner!=='A' && input.winner!=='B') throw new Error('Indica la pareja ganadora del WO.');
    sets=Array.from({length:2},()=>input.winner==='A'?{a:6,b:0}:{a:0,b:6});
  } else if (input.status==='VALIDADO') {
    sets=input.sets.map(s=>({...s}));
  } else throw new Error('Resultado sin validar.');
  const result=validateMatch(rules,sets);
  if (!result.complete || !result.winner) throw new Error(result.errors.join(' ') || 'Partido incompleto.');
  const mtb=sets.find(s=>s.mtb);
  if (mtb) {
    if (mtb.a>mtb.b) result.gamesA++; else result.gamesB++;
  }
  return {...result,winner:result.winner,sets,status:input.status,pointMode};
}

/** Primera requiere el número de ventajas establecido por el árbitro. Sin dictamen se detiene en 40 iguales. */
export function fvpGame(mode:FvpMode, points:readonly ('A'|'B')[], ruling?:{advantages:number;reference:string}) {
  if (!['FVP1','FVP75','FVP60'].includes(mode)) throw new Error('Normativa FVP desconocida.');
  if (ruling && (!Number.isSafeInteger(ruling.advantages)||ruling.advantages<1||!ruling.reference.trim()))
    throw new Error('Dictamen arbitral inválido.');
  let a=0,b=0;
  let winner:'A'|'B'|null=null;
  const pending=()=>mode==='FVP1' && !ruling && a===3 && b===3;
  const deciding=()=>a===b && a>=3 && (mode!=='FVP1'||(!!ruling && a===3+ruling.advantages));
  for (const side of points) {
    if (winner || (side!=='A' && side!=='B')) throw new Error('Secuencia de puntos inválida.');
    if (pending()) throw new Error('Falta el dictamen de Star Point.');
    const last=deciding();
    if(side==='A')a++;else b++;
    if(last || (Math.max(a,b)>=4 && Math.abs(a-b)>=2)) winner=side;
  }
  return {a,b,winner,requiresRuling:pending(),decidingPoint:!winner&&deciding(),
    receiverChoosesSide:mode!=='FVP1'&&!winner&&deciding(),reference:ruling?.reference};
}

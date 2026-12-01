/**
 * @file selectors.ts
 * @brief Funciones puras de lectura/derivación sobre el Dataset. Sin efectos secundarios.
 */
import type { Category, Court, Dataset, MatchRecord, Player, Registration, Tournament } from '../types';
import { chargeBalance, registrationPayState, type RegPayState } from '../engine/payments';
import { MIN, validateSchedule, type Conflict, type SCourt, type SMatch } from '../engine/scheduler';
import { zonedToTs } from '../lib/time';
import { BYE, type BMatch } from '../engine/bracket';
import { standings, type RRResult } from '../engine/roundrobin';
import { validateMatch, getRuleset } from '../engine/scoring';
import { DEFAULT_POINTS, eloDelta, placementFor, pointsFor, type Placement } from '../engine/rating';

export const byId = <T extends { id: string }>(arr: readonly T[]): Map<string, T> => new Map(arr.map((x) => [x.id, x]));

export const playerName = (p: Player | undefined): string => (p ? `${p.firstName} ${p.lastName}` : '—');
export const playerShort = (p: Player | undefined): string => (p ? `${p.firstName.charAt(0)}. ${p.lastName.split(' ')[0]}` : '—');

export function regLabel(ds: Dataset, regId: string | null | undefined, short = true): string {
  if (!regId) return 'Por definir';
  if (regId === BYE) return 'BYE';
  const reg = ds.registrations.find((r) => r.id === regId);
  if (!reg) return '—';
  const pm = byId(ds.players);
  return reg.playerIds.map((id) => (short ? playerShort(pm.get(id)) : playerName(pm.get(id)))).join(' / ');
}

export const slotPlayerIds = (ds: Dataset, slot: string | null): string[] => (slot && slot !== BYE ? (ds.registrations.find((r) => r.id === slot)?.playerIds ?? []) : []);

export const activeRegs = (ds: Dataset, tournamentId: string): Registration[] => ds.registrations.filter((r) => r.tournamentId === tournamentId && r.status !== 'CANCELADA' && r.status !== 'RETIRADA');

export const regsOfPlayer = (ds: Dataset, tournamentId: string, playerId: string): Registration[] => activeRegs(ds, tournamentId).filter((r) => r.playerIds.includes(playerId));

export const chargesOfReg = (ds: Dataset, regId: string) => ds.charges.filter((c) => c.registrationId === regId);
export const regBalanceUsd = (ds: Dataset, regId: string): number => chargesOfReg(ds, regId).reduce((s, c) => s + Math.max(0, chargeBalance(c, ds.payments)), 0);
export const regPayState = (ds: Dataset, regId: string): RegPayState => registrationPayState(chargesOfReg(ds, regId), ds.payments);
export const playerBalanceUsd = (ds: Dataset, tournamentId: string, playerId: string): number => regsOfPlayer(ds, tournamentId, playerId).reduce((s, r) => s + regBalanceUsd(ds, r.id), 0);

export const currentRateMicro = (ds: Dataset): number => ds.rates.slice().sort((a, b) => b.at - a.at)[0]?.rateMicro ?? 0;

export function kitEligibility(ds: Dataset, tournamentId: string, playerId: string): { eligible: boolean; reason: string } {
  const t = ds.tournaments.find((x) => x.id === tournamentId);
  if (!t) return { eligible: false, reason: 'Torneo inexistente' };
  const regs = regsOfPlayer(ds, tournamentId, playerId).filter((r) => r.status !== 'LISTA_ESPERA');
  if (!regs.length) return { eligible: false, reason: 'Sin inscripciones activas' };
  if (!ds.checkins.some((c) => c.tournamentId === tournamentId && c.playerId === playerId)) return { eligible: false, reason: 'Falta registrar llegada' };
  if (t.kitRule === 'SOLO_CHECKIN') return { eligible: true, reason: '' };
  const states = regs.map((r) => regPayState(ds, r.id));
  if (t.kitRule === 'CHECKIN_Y_ALGUN_PAGO') return states.some((s) => s !== 'SIN_PAGO') ? { eligible: true, reason: '' } : { eligible: false, reason: 'Sin pagos registrados' };
  return states.every((s) => s === 'PAGADA') ? { eligible: true, reason: '' } : { eligible: false, reason: 'Saldo pendiente' };
}

export const kitDeliveredFor = (ds: Dataset, tournamentId: string, playerId: string) => ds.kitDeliveries.find((k) => k.tournamentId === tournamentId && k.playerId === playerId && !k.reversedAt);

export function kitStockState(ds: Dataset, tournamentId: string) {
  const s = ds.kitStock.find((k) => k.tournamentId === tournamentId);
  const delivered = ds.kitDeliveries.filter((k) => k.tournamentId === tournamentId && !k.reversedAt).length;
  const total = (s?.initial ?? 0) + (s?.adjustments.reduce((a, x) => a + x.delta, 0) ?? 0);
  return { stock: s, total, delivered, available: total - delivered };
}

/** Jugadores únicos del torneo (no se suma 4 veces a quien juega 4 categorías). */
export function uniquePlayers(ds: Dataset, tournamentId: string): Player[] {
  const ids = new Set(activeRegs(ds, tournamentId).filter((r) => r.status !== 'LISTA_ESPERA').flatMap((r) => r.playerIds));
  return ds.players.filter((p) => ids.has(p.id));
}

export const tournamentCourts = (ds: Dataset, tournamentId: string): Court[] => ds.courts.filter((c) => c.tournamentId === tournamentId);

export function courtWindows(t: Tournament, court: Court) {
  return t.days
    .filter((d) => !court.closedDates.includes(d.date))
    .map((d) => ({ start: zonedToTs(d.date, d.open, t.tz), end: zonedToTs(d.date, d.close, t.tz) }));
}

export function toSCourts(ds: Dataset, t: Tournament): SCourt[] {
  return tournamentCourts(ds, t.id).map((c) => ({ id: c.id, sport: c.sport, name: c.name, windows: courtWindows(t, c), blocks: c.blocks, changeoverMin: c.changeoverMin }));
}

/** Convierte los partidos del torneo al modelo del planificador (dependencias transitivas a través de BYE). */
export function toSMatches(ds: Dataset, tournamentId: string): SMatch[] {
  const ms = ds.matches.filter((m) => m.tournamentId === tournamentId);
  const cats = byId(ds.categories);
  const feeders = new Map<string, MatchRecord[]>();
  for (const m of ms) {
    for (const tgt of [m.winnerTo?.matchId, m.loserTo?.matchId]) if (tgt) (feeders.get(tgt) ?? feeders.set(tgt, []).get(tgt) as MatchRecord[]).push(m);
  }
  const memo = new Map<string, string[]>();
  const deps = (m: MatchRecord): string[] => {
    const hit = memo.get(m.id);
    if (hit) return hit;
    const out = new Set<string>();
    for (const f of feeders.get(m.id) ?? []) {
      if (f.status === 'BYE') deps(f).forEach((x) => out.add(x));
      else out.add(f.id);
    }
    const arr = [...out];
    memo.set(m.id, arr);
    return arr;
  };
  return ms
    .filter((m) => m.status !== 'BYE')
    .map((m) => {
      const cat = cats.get(m.categoryId);
      return {
        id: m.id,
        sport: m.sport,
        categoryId: m.categoryId,
        categoryRank: cat?.priority ?? 99,
        round: m.draw === 'CONS' ? m.round + 1 : m.round,
        label: `#${String(m.number).padStart(3, '0')} ${cat?.name ?? ''} · ${m.roundName}`,
        durationMin: m.durationMin,
        playerIds: [...new Set([...slotPlayerIds(ds, m.a), ...slotPlayerIds(ds, m.b)])],
        dependsOn: deps(m),
        restMin: m.restMin,
        locked: m.locked,
        status: m.mstatus,
        courtId: m.courtId,
        start: m.start,
        actualStart: m.actualStart,
        actualEnd: m.actualEnd,
        refereeId: m.refereeId,
      };
    });
}

export const nowTs = (ds: Dataset): number => ds.simNow ?? Date.now();

export function scheduleConflicts(ds: Dataset, tournamentId: string): Conflict[] {
  const t = ds.tournaments.find((x) => x.id === tournamentId);
  if (!t) return [];
  const ex = new Set(ds.exceptions.map((e) => e.key));
  return validateSchedule(toSMatches(ds, tournamentId), toSCourts(ds, t), { now: nowTs(ds), exceptions: ex });
}

export const isLate = (m: MatchRecord, now: number): boolean => m.start != null && (m.mstatus === 'PROGRAMADO' || m.mstatus === 'LLAMADO') && now > m.start + 5 * MIN;

export function matchesOfPlayer(ds: Dataset, tournamentId: string, playerId: string): MatchRecord[] {
  const regs = new Set(regsOfPlayer(ds, tournamentId, playerId).map((r) => r.id));
  return ds.matches
    .filter((m) => m.tournamentId === tournamentId && m.status !== 'BYE' && ((m.a && regs.has(m.a)) || (m.b && regs.has(m.b))))
    .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
}

export interface PlayerStats {
  played: number;
  won: number;
  lost: number;
  setsWon: number;
  setsLost: number;
  winPct: number;
}

export function playerStats(ds: Dataset, playerId: string): PlayerStats {
  const regIds = new Set(ds.registrations.filter((r) => r.playerIds.includes(playerId)).map((r) => r.id));
  const st: PlayerStats = { played: 0, won: 0, lost: 0, setsWon: 0, setsLost: 0, winPct: 0 };
  for (const m of ds.matches) {
    if (m.status !== 'DONE' || m.mstatus === 'WALKOVER') continue;
    const inA = m.a && regIds.has(m.a);
    const inB = m.b && regIds.has(m.b);
    if (!inA && !inB) continue;
    st.played++;
    const wonIt = (inA && m.winner === m.a) || (inB && m.winner === m.b);
    if (wonIt) st.won++;
    else st.lost++;
    for (const s of m.sets) {
      if (s.mtb) continue;
      const mine = inA ? s.a : s.b;
      const theirs = inA ? s.b : s.a;
      if (mine > theirs) st.setsWon++;
      else st.setsLost++;
    }
  }
  st.winPct = st.played ? Math.round((st.won / st.played) * 100) : 0;
  return st;
}

export function groupStandings(ds: Dataset, categoryId: string, groupId: string | null) {
  const ms = ds.matches.filter((m) => m.categoryId === categoryId && m.draw === 'RR' && (m.groupId ?? null) === groupId);
  const ids = [...new Set(ms.flatMap((m) => [m.a, m.b]).filter((x): x is string => !!x && x !== BYE))];
  const cat = ds.categories.find((c) => c.id === categoryId);
  const rs = getRuleset(cat?.rulesetId ?? '');
  const results: RRResult[] = [];
  for (const m of ms) {
    if (m.status !== 'DONE' || !m.a || !m.b) continue;
    const v = validateMatch(rs, m.sets);
    const sets = m.sets.length ? v : null;
    const aWon = m.winner === m.a;
    results.push({ a: m.a, b: m.b, setsA: sets ? sets.setsA : aWon ? 1 : 0, setsB: sets ? sets.setsB : aWon ? 0 : 1, gamesA: sets ? sets.gamesA : 0, gamesB: sets ? sets.gamesB : 0 });
  }
  return standings(ids, results);
}

export interface CategoryPlacement {
  regId: string;
  placement: Placement;
}

/** Posiciones finales de un cuadro de eliminación ya finalizado (o parcial: sólo lo ya definido). */
export function categoryPlacements(ds: Dataset, categoryId: string): CategoryPlacement[] {
  const main = ds.matches.filter((m) => m.categoryId === categoryId && m.draw === 'MAIN');
  if (!main.length) return [];
  const rounds = Math.max(...main.map((m) => m.round));
  const out = new Map<string, Placement>();
  for (const m of main) {
    if (m.status !== 'DONE' || !m.winner || !m.loser) continue;
    const p = placementFor(m.round, rounds, false);
    if (!out.has(m.loser)) out.set(m.loser, p);
    if (m.round === rounds) out.set(m.winner, 'CAMPEON');
  }
  const cons = ds.matches.filter((m) => m.categoryId === categoryId && m.draw === 'CONS');
  if (cons.length) {
    const cr = Math.max(...cons.map((m) => m.round));
    const final = cons.find((m) => m.round === cr);
    if (final?.status === 'DONE' && final.winner && final.loser) {
      if (!out.has(final.winner)) out.set(final.winner, 'CONS_CAMPEON');
      if (!out.has(final.loser)) out.set(final.loser, 'CONS_FINALISTA');
    }
  }
  return [...out].map(([regId, placement]) => ({ regId, placement }));
}

export interface RankingRow {
  playerId: string;
  points: number;
  titles: number;
  played: number;
  won: number;
  elo: number;
}

/** Ranking de circuito (puntos de la tabla activa) + Elo recalculado cronológicamente (auditable, determinista). */
export function rankingFor(ds: Dataset, sport: Category['sport'], gender: Category['gender'] | null = null): RankingRow[] {
  const cats = ds.categories.filter((c) => c.sport === sport && c.rankingPoints && (gender ? c.gender === gender : true));
  const catIds = new Set(cats.map((c) => c.id));
  const rows = new Map<string, RankingRow>();
  const row = (pid: string) => rows.get(pid) ?? rows.set(pid, { playerId: pid, points: 0, titles: 0, played: 0, won: 0, elo: 1500 }).get(pid)!;
  for (const c of cats) {
    for (const pl of categoryPlacements(ds, c.id)) {
      const reg = ds.registrations.find((r) => r.id === pl.regId);
      if (!reg) continue;
      for (const pid of reg.playerIds) {
        const r = row(pid);
        r.points += pointsFor(DEFAULT_POINTS, pl.placement);
        if (pl.placement === 'CAMPEON') r.titles++;
      }
    }
  }
  const done = ds.matches.filter((m) => catIds.has(m.categoryId) && m.status === 'DONE' && m.mstatus !== 'WALKOVER' && m.winner && m.loser).sort((a, b) => (a.actualEnd ?? 0) - (b.actualEnd ?? 0));
  const rmap = byId(ds.registrations);
  for (const m of done) {
    const wa = rmap.get(m.winner as string)?.playerIds ?? [];
    const la = rmap.get(m.loser as string)?.playerIds ?? [];
    if (!wa.length || !la.length) continue;
    const d = eloDelta(wa.map((p) => row(p).elo), la.map((p) => row(p).elo), true);
    wa.forEach((p) => {
      const r = row(p);
      r.elo = Math.round((r.elo + d.deltaA) * 100) / 100;
      r.played++;
      r.won++;
    });
    la.forEach((p) => {
      const r = row(p);
      r.elo = Math.round((r.elo + d.deltaB) * 100) / 100;
      r.played++;
    });
  }
  return [...rows.values()].sort((a, b) => b.points - a.points || b.elo - a.elo);
}

export function tournamentProgress(ds: Dataset, tournamentId: string) {
  const ms = ds.matches.filter((m) => m.tournamentId === tournamentId && m.status !== 'BYE');
  const now = nowTs(ds);
  const done = ms.filter((m) => m.mstatus === 'FINALIZADO' || m.mstatus === 'VALIDADO' || m.mstatus === 'WALKOVER' || m.mstatus === 'RETIRADO').length;
  return {
    total: ms.length,
    scheduled: ms.filter((m) => m.start != null && m.mstatus === 'PROGRAMADO').length,
    running: ms.filter((m) => m.mstatus === 'EN_CURSO' || m.mstatus === 'EN_CANCHA').length,
    done,
    late: ms.filter((m) => isLate(m, now)).length,
    unscheduled: ms.filter((m) => m.start == null && m.mstatus !== 'CANCELADO').length,
    pct: ms.length ? Math.round((done / ms.length) * 100) : 0,
  };
}

export type BM = BMatch;

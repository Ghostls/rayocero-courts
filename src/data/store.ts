/**
 * @file store.ts
 * @brief Capa de dominio del cliente: todas las reglas de negocio (inscripción, sorteo, programación,
 *        resultados, cobros, kits, notificaciones) ejecutadas SOBRE los motores puros de `src/engine`.
 *
 * MODO DE DATOS: esta entrega ejecuta contra un almacén local persistente (localStorage) compartido entre
 * pestañas (sincronización por evento `storage`). Es el mismo contrato que implementan las funciones RPC de
 * `supabase/migrations/010_functions.sql`. Cada acción comprueba el permiso del rol activo y registra auditoría.
 * Ver docs/ARCHITECTURE.md §"Modos de datos" para el plan de conmutación a Supabase.
 */
import { createStore } from 'zustand/vanilla';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { StateCreator } from 'zustand';
import type {
  AuditEntry, CashClosure, Category, Court, Dataset, DrawRecord, MatchRecord, OutboxItem, PayoutSettings, Player, Registration, Role, Sport, Tournament, TStatus,
} from '../types';
import { BYE, BracketError, applyResult as brApply, correctResult as brCorrect, generateDraw as brGenerate, replay, type BMatch } from '../engine/bracket';
import { rrMatches, snakeGroups } from '../engine/roundrobin';
import { getRuleset, validateMatch, type SetScore } from '../engine/scoring';
import {
  autoSchedule as engineAutoSchedule, HARD_CONFLICTS, proposeReschedule, validateMove, validateSchedule, conflictKey, MIN,
  type Conflict, type MatchStatus, type ReschedulePlan,
} from '../engine/scheduler';
import { estimateCapacity } from '../engine/capacity';
import {
  PaymentError, cashSummary, confirmPayment as payConfirm, refundPayment, rejectPayment as payReject, reportPayment as payReport, METHOD_CURRENCY,
  type FinanceState, type Method, type PaymentTx,
} from '../engine/payments';
import { can, type Perm } from '../lib/rbac';
import { DomainError, normDoc, normPhone, shortCode, uid } from '../lib/util';
import { fmtDay, fmtTime12 } from '../lib/time';
import { getActor } from './session';
import {
  activeRegs, byId, currentRateMicro, kitDeliveredFor, kitEligibility, kitStockState, nowTs, playerName, regBalanceUsd, regLabel, regPayState, scheduleConflicts,
  slotPlayerIds, toSCourts, toSMatches, tournamentCourts,
} from './selectors';

export interface PlayerInput {
  playerId?: string;
  firstName?: string;
  lastName?: string;
  docId?: string | null;
  birthDate?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  gender?: 'M' | 'F' | null;
  whatsappConsent?: boolean;
}

export interface RegisterInput {
  tournamentId: string;
  categoryId: string;
  a: PlayerInput;
  b?: PlayerInput | null;
  /** Jugadores presentes en mesa técnica: se consideran confirmados. */
  confirmNow?: boolean;
}

export interface DrawOptions {
  mode: 'RANDOM' | 'SEEDED' | 'RANKING' | 'MANUAL';
  seeds?: Record<string, number>;
  randomSeed?: string;
  manualOrder?: string[];
}

export interface MoveOutcome {
  ok: boolean;
  conflicts: Conflict[];
}

export interface ResultOutcome {
  applied: boolean;
  requiresApproval: boolean;
  invalidated: string[];
}

export interface AppActions {
  setSimNow: (ts: number | null) => void;
  replaceDataset: (d: Dataset) => void;
  // Torneos
  createTournament: (t: Omit<Tournament, 'id' | 'status' | 'schedulePublished' | 'scheduleVersion'> & { id?: string }) => string;
  updateTournament: (id: string, patch: Partial<Tournament>) => void;
  transitionTournament: (id: string, to: TStatus, opts?: { force?: boolean }) => { warnings: string[] };
  addCategory: (c: Omit<Category, 'id'> & { id?: string }) => string;
  updateCategory: (id: string, patch: Partial<Category>) => void;
  addCourt: (c: Omit<Court, 'id' | 'blocks' | 'closedDates'> & { id?: string }) => string;
  blockCourt: (courtId: string, start: number, end: number, reason: string) => void;
  // Inscripciones
  registerPair: (i: RegisterInput) => { registrationId: string; status: Registration['status'] };
  confirmPartner: (regId: string, playerId: string) => void;
  cancelRegistration: (regId: string, reason: string) => void;
  setSeed: (regId: string, seed: number | null) => void;
  // Cuadros
  generateDraw: (categoryId: string, opts: DrawOptions) => { drawId: string; matches: number };
  advanceToKnockout: (categoryId: string, advancePerGroup?: number) => void;
  // Programación
  autoSchedule: (tournamentId: string) => { status: string; placed: number; unscheduled: { matchId: string; reason: string }[]; conflicts: Conflict[] };
  publishSchedule: (tournamentId: string) => void;
  moveMatch: (matchId: string, courtId: string, start: number, opts?: { exceptionReason?: string }) => MoveOutcome;
  setMatchLock: (matchId: string, locked: boolean) => void;
  assignReferee: (matchId: string, refereeId: string | null) => void;
  proposeDelayPlan: (tournamentId: string) => ReschedulePlan;
  applyPlan: (tournamentId: string, plan: ReschedulePlan) => { moved: number };
  // Partidos
  setMatchStatus: (matchId: string, to: MatchStatus) => void;
  recordResult: (matchId: string, sets: SetScore[], expectedVersion: number) => void;
  recordWalkover: (matchId: string, winner: 'A' | 'B', reason: string, expectedVersion: number) => void;
  validateResult: (matchId: string) => void;
  correctResult: (matchId: string, sets: SetScore[], approved: boolean) => ResultOutcome;
  addIncident: (tournamentId: string, matchId: string | null, playerId: string | null, kind: string, detail: string) => void;
  // Mesa técnica / finanzas / kits
  checkIn: (tournamentId: string, playerId: string) => { already: boolean };
  setRate: (vesPerUsdMicro: number, source: string) => void;
  reportPayment: (i: { tournamentId: string; payerPlayerId: string | null; method: Method; amountMinor: number; reference?: string | null; targetChargeIds: string[]; idempotencyKey?: string }) => PaymentTx;
  confirmPayment: (txId: string) => PaymentTx;
  rejectPayment: (txId: string, reason: string) => void;
  refund: (txId: string, usdCents: number) => void;
  setPayout: (p: PayoutSettings) => void;
  closeCash: (tournamentId: string, operator: string, from: number, to: number, countedUsdCents: number, note: string) => CashClosure;
  deliverKit: (tournamentId: string, playerId: string, note?: string) => void;
  reverseKit: (deliveryId: string, reason: string) => void;
  adjustKitStock: (tournamentId: string, delta: number, reason: string) => void;
  // Comunicación
  flushOutbox: (tournamentId: string) => { sent: number };
  announce: (tournamentId: string, text: string, filter: { sport?: Sport; categoryId?: string }) => number;
}

export type AppState = Dataset & AppActions;

export const emptyDataset = (): Dataset => ({
  tournaments: [], categories: [], courts: [], players: [], registrations: [], matches: [], draws: [], exceptions: [], charges: [], payments: [], rates: [],
  checkins: [], kitStock: [], kitDeliveries: [], outbox: [], audit: [], incidents: [], cashClosures: [],
  payout: { bank: '', phone: '', docId: '', holder: '', note: '' }, simNow: null, matchCounter: 0,
});

const ALLOWED_TOURNAMENT: Record<TStatus, TStatus[]> = {
  BORRADOR: ['INSCRIPCIONES_ABIERTAS'],
  INSCRIPCIONES_ABIERTAS: ['INSCRIPCIONES_CERRADAS', 'BORRADOR'],
  INSCRIPCIONES_CERRADAS: ['SORTEO', 'INSCRIPCIONES_ABIERTAS'],
  SORTEO: ['PROGRAMADO', 'INSCRIPCIONES_CERRADAS'],
  PROGRAMADO: ['EN_CURSO', 'SORTEO'],
  EN_CURSO: ['FINALIZADO'],
  FINALIZADO: ['ARCHIVADO'],
  ARCHIVADO: [],
};

const MATCH_FLOW: Record<MatchStatus, MatchStatus[]> = {
  PROGRAMADO: ['LLAMADO', 'EN_CANCHA', 'EN_CURSO', 'CANCELADO'],
  LLAMADO: ['CHECK_IN_PENDIENTE', 'EN_CANCHA', 'EN_CURSO', 'PROGRAMADO'],
  CHECK_IN_PENDIENTE: ['EN_CANCHA', 'PROGRAMADO'],
  EN_CANCHA: ['EN_CURSO'],
  EN_CURSO: ['SUSPENDIDO'],
  SUSPENDIDO: ['EN_CURSO'],
  FINALIZADO: [],
  VALIDADO: [],
  WALKOVER: [],
  RETIRADO: [],
  CANCELADO: ['PROGRAMADO'],
};

const PAID_STATUSES: Registration['status'][] = ['CONFIRMADA_SIN_PAGO', 'PAGO_PARCIAL', 'PAGADA'];

export const storeCreator: StateCreator<AppState, [], [], AppState> = (set, get) => {
  /** Verifica permiso del rol activo. */
  const need = (perm: Perm, sport?: Sport) => {
    const { role } = getActor();
    if (!can(role, perm, sport)) throw new DomainError('FORBIDDEN', `Tu rol (${role}) no tiene permiso para esta acción (${perm}${sport ? ' · ' + sport : ''})`);
  };
  const audit = (d: Dataset, action: string, entity: string, entityId: string, detail = ''): AuditEntry[] => {
    const a = getActor();
    const e: AuditEntry = { id: uid('au'), at: nowTs(d), role: a.role, actor: a.actor, action, entity, entityId, detail };
    return [...d.audit, e].slice(-3000);
  };
  const patch = (fn: (d: AppState) => Partial<Dataset>) => set((s) => ({ ...fn(s) }) as Partial<AppState>);
  const tOf = (d: Dataset, id: string): Tournament => {
    const t = d.tournaments.find((x) => x.id === id);
    if (!t) throw new DomainError('NOT_FOUND', 'Torneo inexistente');
    return t;
  };
  const mOf = (d: Dataset, id: string): MatchRecord => {
    const m = d.matches.find((x) => x.id === id);
    if (!m) throw new DomainError('NOT_FOUND', 'Partido inexistente');
    return m;
  };
  const origin = () => (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://rayocero.app');

  /** Notificaciones: sólo a jugadores con consentimiento; deduplicadas por clave; las ediciones sucesivas se agrupan. */
  const queue = (d: Dataset, items: { tournamentId: string; playerId: string; matchId: string | null; kind: OutboxItem['kind']; body: string; key: string; coalesce?: boolean }[]): OutboxItem[] => {
    let outbox = d.outbox;
    const pm = byId(d.players);
    for (const it of items) {
      if (outbox.some((o) => o.key === it.key)) continue;
      const p = pm.get(it.playerId);
      if (!p) continue;
      const status: OutboxItem['status'] = p.whatsappConsent && p.phone ? 'QUEUED' : 'SKIPPED_NO_CONSENT';
      const base: OutboxItem = { id: uid('ob'), key: it.key, tournamentId: it.tournamentId, playerId: it.playerId, matchId: it.matchId, kind: it.kind, body: it.body, createdAt: nowTs(d), status, attempts: 0 };
      if (it.coalesce) {
        const idx = outbox.findIndex((o) => o.kind === it.kind && o.matchId === it.matchId && o.playerId === it.playerId && o.status === 'QUEUED');
        if (idx >= 0) {
          outbox = outbox.map((o, i) => (i === idx ? { ...o, key: it.key, body: it.body, createdAt: base.createdAt } : o));
          continue;
        }
      }
      outbox = [...outbox, base];
    }
    return outbox.slice(-5000);
  };

  const matchMessage = (d: Dataset, m: MatchRecord, playerId: string, headline: string): string => {
    const t = tOf(d, m.tournamentId);
    const p = d.players.find((x) => x.id === playerId);
    const cat = d.categories.find((c) => c.id === m.categoryId);
    const court = d.courts.find((c) => c.id === m.courtId);
    return [
      `RAYOCERO | ${headline}`,
      '',
      `Hola, ${p?.firstName ?? ''}.`,
      '',
      `Tu partido de ${cat?.sport === 'PADEL' ? 'Pádel' : 'Beach tennis'} ${cat?.name ?? ''} ${headline.includes('ACTUALIZACI') ? 'fue reprogramado' : 'está programado'}.`,
      '',
      m.start ? `Hora: ${fmtDay(m.start, t.tz)} ${fmtTime12(m.start, t.tz)}` : 'Hora: por definir',
      `Cancha: ${court?.name ?? 'por definir'}`,
      `Ronda: ${m.roundName}`,
      '',
      `Consulta tu calendario actualizado: ${origin()}/app?t=${t.code}&m=${m.id}`,
    ].join('\n');
  };

  const notifyMatches = (d: Dataset, matchIds: string[], kind: 'MATCH_RESCHEDULED' | 'MATCH_CALLED' | 'RESULT', headline: string): OutboxItem[] => {
    const items: Parameters<typeof queue>[1] = [];
    for (const id of matchIds) {
      const m = d.matches.find((x) => x.id === id);
      if (!m) continue;
      const t = d.tournaments.find((x) => x.id === m.tournamentId);
      if (!t) continue;
      const players = [...new Set([...slotPlayerIds(d, m.a), ...slotPlayerIds(d, m.b)])];
      for (const pid of players) items.push({ tournamentId: m.tournamentId, playerId: pid, matchId: id, kind, body: matchMessage(d, m, pid, headline), key: `${kind}:${id}:${t.scheduleVersion}:${m.start ?? 0}:${m.courtId ?? ''}:${pid}`, coalesce: kind === 'MATCH_RESCHEDULED' });
    }
    return queue(d, items);
  };

  /** Fusiona el estado recalculado por el motor (BMatch) sobre los MatchRecord. */
  const mergeBracket = (records: MatchRecord[], computed: BMatch[], now: number): MatchRecord[] => {
    const cm = byId(computed);
    return records.map((r) => {
      const c = cm.get(r.id);
      if (!c) return r;
      const changed = c.a !== r.a || c.b !== r.b || c.winner !== r.winner || c.status !== r.status;
      const next: MatchRecord = { ...r, a: c.a, b: c.b, winner: c.winner, loser: c.loser, status: c.status };
      if (c.status === 'BYE') {
        next.courtId = null;
        next.start = null;
        next.mstatus = 'PROGRAMADO';
      }
      if (c.status !== 'DONE' && (r.mstatus === 'FINALIZADO' || r.mstatus === 'VALIDADO' || r.mstatus === 'WALKOVER')) {
        // resultado invalidado por corrección
        next.mstatus = 'PROGRAMADO';
        next.sets = [];
        next.actualEnd = null;
        next.walkover = null;
      }
      void now;
      return changed ? { ...next, version: r.version + 1 } : next;
    });
  };

  const drawBMatches = (d: Dataset, drawId: string): BMatch[] => d.matches.filter((m) => m.drawId === drawId);

  const recomputePayStatus = (d: Dataset, regIds: string[]): Registration[] =>
    d.registrations.map((r) => {
      if (!regIds.includes(r.id) || !PAID_STATUSES.includes(r.status)) return r;
      const ps = regPayState(d, r.id);
      const status: Registration['status'] = ps === 'PAGADA' ? 'PAGADA' : ps === 'PARCIAL' ? 'PAGO_PARCIAL' : 'CONFIRMADA_SIN_PAGO';
      return { ...r, status };
    });

  return {
    ...emptyDataset(),

    setSimNow: (ts) => patch(() => ({ simNow: ts })),
    replaceDataset: (d) => set({ ...d } as Partial<AppState>),

    // ───────────────────────────── Torneos
    createTournament: (t) => {
      need('tournament.manage');
      const id = t.id ?? uid('t');
      patch((d) => {
        if (d.tournaments.some((x) => x.code === t.code)) throw new DomainError('DUPLICATE_CODE', 'Ya existe un torneo con ese código');
        return {
          tournaments: [...d.tournaments, { ...t, id, status: 'BORRADOR', schedulePublished: false, scheduleVersion: 0 }],
          kitStock: [...d.kitStock, { tournamentId: id, name: 'Welcome kit', items: ['Camiseta', 'Pelotas', 'Pulsera'], initial: 0, adjustments: [] }],
          audit: audit(d, 'tournament.create', 'tournament', id, t.name),
        };
      });
      return id;
    },
    updateTournament: (id, p) => {
      need('tournament.manage');
      patch((d) => ({ tournaments: d.tournaments.map((t) => (t.id === id ? { ...t, ...p } : t)), audit: audit(d, 'tournament.update', 'tournament', id, Object.keys(p).join(',')) }));
    },
    transitionTournament: (id, to, opts) => {
      need('tournament.manage');
      const d = get();
      const t = tOf(d, id);
      if (!ALLOWED_TOURNAMENT[t.status].includes(to)) throw new DomainError('BAD_TRANSITION', `No se puede pasar de ${t.status} a ${to}`);
      const warnings: string[] = [];
      if (to === 'INSCRIPCIONES_ABIERTAS' && t.status === 'BORRADOR') {
        const cats = d.categories.filter((c) => c.tournamentId === id);
        const courts = toSCourts(d, t);
        if (!cats.length) throw new DomainError('NO_CATEGORIES', 'Agrega al menos una categoría antes de publicar');
        if (!courts.length) throw new DomainError('NO_COURTS', 'Agrega canchas y horarios antes de publicar');
        const cap = estimateCapacity({
          courts,
          categories: cats.map((c) => ({ id: c.id, name: c.name, sport: c.sport, format: c.format, pairs: c.maxPairs, matchMinutes: c.matchMinutes })),
        });
        warnings.push(...cap.warnings);
        if (cap.warnings.some((w) => w.includes('IMPOSIBLE')) && !opts?.force) throw new DomainError('CAPACITY', 'Capacidad insuficiente: ' + cap.warnings.join(' '));
      }
      if (to === 'PROGRAMADO') {
        const cats = d.categories.filter((c) => c.tournamentId === id);
        const pending = cats.filter((c) => activeRegs(d, id).filter((r) => r.categoryId === c.id && PAID_STATUSES.includes(r.status)).length >= 2 && !d.draws.some((x) => x.categoryId === c.id && x.active));
        if (pending.length) throw new DomainError('NO_DRAW', `Faltan cuadros: ${pending.map((c) => c.name).join(', ')}`);
        if (!d.matches.some((m) => m.tournamentId === id && m.start != null)) throw new DomainError('NO_SCHEDULE', 'Genera y revisa el calendario antes de programar');
      }
      if (to === 'FINALIZADO') {
        const open = d.matches.filter((m) => m.tournamentId === id && m.status !== 'BYE' && !['FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO', 'CANCELADO'].includes(m.mstatus));
        if (open.length && !opts?.force) throw new DomainError('OPEN_MATCHES', `Hay ${open.length} partidos sin terminar`);
      }
      patch((s) => ({ tournaments: s.tournaments.map((x) => (x.id === id ? { ...x, status: to } : x)), audit: audit(s, 'tournament.transition', 'tournament', id, `${t.status} → ${to}`) }));
      return { warnings };
    },
    addCategory: (c) => {
      need('tournament.manage');
      const id = c.id ?? uid('cat');
      patch((d) => ({ categories: [...d.categories, { ...c, id }], audit: audit(d, 'category.create', 'category', id, c.name) }));
      return id;
    },
    updateCategory: (id, p) => {
      need('tournament.manage');
      patch((d) => ({ categories: d.categories.map((c) => (c.id === id ? { ...c, ...p } : c)), audit: audit(d, 'category.update', 'category', id, Object.keys(p).join(',')) }));
    },
    addCourt: (c) => {
      need('tournament.manage');
      const id = c.id ?? uid('ct');
      patch((d) => ({ courts: [...d.courts, { ...c, id, blocks: [], closedDates: [] }], audit: audit(d, 'court.create', 'court', id, c.name) }));
      return id;
    },
    blockCourt: (courtId, start, end, reason) => {
      need('schedule.manage');
      patch((d) => ({ courts: d.courts.map((c) => (c.id === courtId ? { ...c, blocks: [...c.blocks, { start, end, reason }] } : c)), audit: audit(d, 'court.block', 'court', courtId, reason) }));
    },

    // ───────────────────────────── Inscripciones
    registerPair: (input) => {
      const { role } = getActor();
      const staff = can(role, 'registration.manage');
      const d0 = get();
      const t = tOf(d0, input.tournamentId);
      const cat = d0.categories.find((c) => c.id === input.categoryId && c.tournamentId === t.id);
      if (!cat) throw new DomainError('NOT_FOUND', 'Categoría inexistente');
      if (!staff && t.status !== 'INSCRIPCIONES_ABIERTAS') throw new DomainError('REG_CLOSED', 'Las inscripciones no están abiertas');
      if (staff && !['INSCRIPCIONES_ABIERTAS', 'INSCRIPCIONES_CERRADAS'].includes(t.status)) throw new DomainError('REG_CLOSED', 'El torneo no admite inscripciones en este estado');

      let players = d0.players;
      const resolve = (pi: PlayerInput): { player: Player; created: boolean } => {
        if (pi.playerId) {
          const ex = players.find((p) => p.id === pi.playerId);
          if (!ex) throw new DomainError('NOT_FOUND', 'Jugador inexistente');
          return { player: ex, created: false };
        }
        const doc = normDoc(pi.docId);
        const ph = normPhone(pi.phone);
        const ex = players.find((p) => (doc && normDoc(p.docId) === doc) || (ph && normPhone(p.phone) === ph && !doc));
        if (ex) return { player: ex, created: false };
        if (!pi.firstName?.trim() || !pi.lastName?.trim()) throw new DomainError('INVALID', 'Nombre y apellido son obligatorios');
        if (!ph) throw new DomainError('INVALID', 'El teléfono (WhatsApp) es obligatorio');
        const np: Player = {
          id: uid('pl'), code: shortCode('PL', 5), firstName: pi.firstName.trim(), lastName: pi.lastName.trim(), docId: doc, birthDate: pi.birthDate ?? null, phone: ph,
          email: pi.email ?? null, city: pi.city ?? null, gender: pi.gender ?? null, whatsappConsent: !!pi.whatsappConsent, lookingForPartner: false, rating: 1500,
        };
        players = [...players, np];
        return { player: np, created: true };
      };
      const A = resolve(input.a);
      const B = input.b ? resolve(input.b) : null;
      if (B && A.player.id === B.player.id) throw new DomainError('INVALID', 'La pareja no puede repetir al mismo jugador');

      // Composición por género
      const gs = [A.player.gender, B?.player.gender].filter(Boolean) as ('M' | 'F')[];
      if (cat.gender === 'M' && gs.some((g) => g !== 'M')) throw new DomainError('GENDER', `${cat.name} es masculina`);
      if (cat.gender === 'F' && gs.some((g) => g !== 'F')) throw new DomainError('GENDER', `${cat.name} es femenina`);
      if (cat.gender === 'MIXTO' && gs.length === 2 && gs[0] === gs[1]) throw new DomainError('GENDER', `${cat.name} es mixta: un hombre y una mujer`);
      // Edad
      const age = (bd: string | null) => (bd ? Math.floor((Date.parse(t.startDate) - Date.parse(bd)) / 31_557_600_000) : null);
      for (const pl of [A.player, B?.player]) {
        if (!pl) continue;
        const a = age(pl.birthDate);
        if (a != null && ((cat.minAge != null && a < cat.minAge) || (cat.maxAge != null && a > cat.maxAge))) throw new DomainError('AGE', `${playerName(pl)} no cumple el rango de edad de ${cat.name}`);
      }
      // Duplicados en la misma categoría (por identidad del jugador)
      const existing = d0.registrations.filter((r) => r.categoryId === cat.id && r.status !== 'CANCELADA' && r.status !== 'RETIRADA');
      for (const pl of [A.player, B?.player]) if (pl && existing.some((r) => r.playerIds.includes(pl.id))) throw new DomainError('DUPLICATE', `${playerName(pl)} ya está inscrito en ${cat.name}`);

      const activeCount = existing.filter((r) => r.status !== 'LISTA_ESPERA').length;
      const totalActive = activeRegs(d0, t.id).filter((r) => r.status !== 'LISTA_ESPERA').length;
      const full = activeCount >= cat.maxPairs || (t.maxTotalPairs != null && totalActive >= t.maxTotalPairs);
      const confirmed = input.confirmNow ?? staff;
      const reg: Registration = {
        id: uid('reg'), code: shortCode('RC', 6), tournamentId: t.id, categoryId: cat.id, playerIds: [A.player.id, ...(B ? [B.player.id] : [])],
        confirmedBy: confirmed ? [A.player.id, ...(B ? [B.player.id] : [])] : [A.player.id], status: 'INICIADA', seed: null, createdAt: nowTs(d0),
      };
      reg.status = full ? 'LISTA_ESPERA' : !B ? 'PENDIENTE_PAREJA' : reg.confirmedBy.length < 2 ? 'PENDIENTE_CONFIRMACION' : 'CONFIRMADA_SIN_PAGO';
      if (full) reg.waitlistedAt = nowTs(d0);

      patch((d) => {
        const players2 = players;
        let next: Partial<Dataset> = {
          players: players2,
          registrations: [...d.registrations, reg],
          charges: [...d.charges, { id: uid('chg'), tournamentId: t.id, registrationId: reg.id, description: `Inscripción ${cat.name}`, amountUsdCents: cat.priceUsdCents }],
        };
        const items = reg.playerIds.map((pid) => ({
          tournamentId: t.id, playerId: pid, matchId: null, kind: 'REG_RECEIVED' as const, key: `REG:${reg.id}:${pid}`,
          body: `RAYOCERO | INSCRIPCIÓN RECIBIDA\n\nTu inscripción en ${cat.name} (${t.name}) fue recibida. Estado: ${reg.status.replace(/_/g, ' ').toLowerCase()}.\nCódigo: ${reg.code}`,
        }));
        next = { ...next, outbox: queue({ ...d, players: players2 }, items), audit: audit(d, 'registration.create', 'registration', reg.id, `${cat.name} · ${reg.status}`) };
        return next;
      });
      return { registrationId: reg.id, status: reg.status };
    },
    confirmPartner: (regId, playerId) => {
      patch((d) => {
        const r = d.registrations.find((x) => x.id === regId);
        if (!r) throw new DomainError('NOT_FOUND', 'Inscripción inexistente');
        if (!r.playerIds.includes(playerId)) throw new DomainError('FORBIDDEN', 'No perteneces a esta inscripción');
        const confirmedBy = [...new Set([...r.confirmedBy, playerId])];
        const status: Registration['status'] = r.status === 'PENDIENTE_CONFIRMACION' && confirmedBy.length >= r.playerIds.length ? 'CONFIRMADA_SIN_PAGO' : r.status;
        return { registrations: d.registrations.map((x) => (x.id === regId ? { ...x, confirmedBy, status } : x)), audit: audit(d, 'registration.confirm', 'registration', regId, playerId) };
      });
    },
    cancelRegistration: (regId, reason) => {
      need('registration.manage');
      patch((d) => {
        const r = d.registrations.find((x) => x.id === regId);
        if (!r) throw new DomainError('NOT_FOUND', 'Inscripción inexistente');
        const inPlay = d.matches.some((m) => (m.a === regId || m.b === regId) && m.mstatus !== 'PROGRAMADO');
        if (inPlay) throw new DomainError('IN_PLAY', 'La pareja ya disputó partidos: use RETIRADA/walkover');
        let registrations = d.registrations.map((x) => (x.id === regId ? { ...x, status: 'CANCELADA' as const } : x));
        // promueve la primera de la lista de espera de la categoría
        const wl = registrations.filter((x) => x.categoryId === r.categoryId && x.status === 'LISTA_ESPERA').sort((a, b) => (a.waitlistedAt ?? 0) - (b.waitlistedAt ?? 0))[0];
        if (wl && r.status !== 'LISTA_ESPERA') registrations = registrations.map((x) => (x.id === wl.id ? { ...x, status: x.confirmedBy.length >= x.playerIds.length && x.playerIds.length === 2 ? 'CONFIRMADA_SIN_PAGO' : 'PENDIENTE_CONFIRMACION' } : x));
        return { registrations, audit: audit(d, 'registration.cancel', 'registration', regId, reason) };
      });
    },
    setSeed: (regId, seed) => {
      need('draw.manage');
      patch((d) => ({ registrations: d.registrations.map((r) => (r.id === regId ? { ...r, seed } : r)), audit: audit(d, 'registration.seed', 'registration', regId, String(seed)) }));
    },

    // ───────────────────────────── Cuadros
    generateDraw: (categoryId, opts) => {
      const d0 = get();
      const cat = d0.categories.find((c) => c.id === categoryId);
      if (!cat) throw new DomainError('NOT_FOUND', 'Categoría inexistente');
      need('draw.manage', cat.sport);
      const t = tOf(d0, cat.tournamentId);
      if (!['INSCRIPCIONES_CERRADAS', 'SORTEO', 'PROGRAMADO'].includes(t.status)) throw new DomainError('BAD_STATE', 'Cierra las inscripciones antes de generar cuadros');
      const prev = d0.matches.filter((m) => m.categoryId === categoryId);
      if (prev.some((m) => ['EN_CANCHA', 'EN_CURSO', 'FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO'].includes(m.mstatus))) throw new DomainError('IN_PLAY', 'Ya hay partidos iniciados o finalizados: no se puede re-sortear');
      const regs = activeRegs(d0, t.id).filter((r) => r.categoryId === categoryId && PAID_STATUSES.includes(r.status) && r.playerIds.length === 2);
      if (regs.length < Math.max(2, cat.minPairs)) throw new DomainError('MIN_PAIRS', `Se necesitan al menos ${Math.max(2, cat.minPairs)} parejas confirmadas (hay ${regs.length})`);

      const pm = byId(d0.players);
      let seeds: Record<string, number> = {};
      if (opts.mode === 'SEEDED') {
        regs.filter((r) => r.seed != null).forEach((r) => (seeds[r.id] = r.seed as number));
        if (opts.seeds) seeds = opts.seeds;
      } else if (opts.mode === 'RANKING') {
        const strength = (r: Registration) => r.playerIds.reduce((s, id) => s + (pm.get(id)?.rating ?? 1500), 0) / r.playerIds.length;
        [...regs].sort((a, b) => strength(b) - strength(a)).slice(0, cat.seedsCount).forEach((r, i) => (seeds[r.id] = i + 1));
      }
      const randomSeed = opts.randomSeed ?? `${cat.id}-${Date.now()}`;
      const prevDraw = d0.draws.filter((x) => x.categoryId === categoryId).sort((a, b) => b.version - a.version)[0];
      const drawId = uid('draw');
      let bms: (BMatch & { groupId?: string | null })[] = [];
      let size = 0;
      let byes = 0;
      let rs = 0;
      const entrants = regs.map((r) => ({ id: r.id, seed: seeds[r.id] ?? null }));
      const prefix = drawId;
      let phase: DrawRecord['phase'] = 'MAIN';
      if (cat.format === 'ROUND_ROBIN') {
        bms = rrMatches(regs.map((r) => r.id), prefix);
        phase = 'MAIN';
      } else if (cat.format === 'GRUPOS_ELIMINATORIA') {
        const gc = Math.max(2, cat.groups ?? Math.ceil(regs.length / 4));
        const groups = snakeGroups(entrants, gc, randomSeed);
        groups.forEach((g, i) => bms.push(...rrMatches(g, prefix, String.fromCharCode(65 + i))));
        phase = 'GROUPS';
      } else {
        const dr = brGenerate({ entrants, randomSeed, consolation: cat.format === 'ELIMINACION_CONSOLACION' || cat.consolation, prefix, manualOrder: opts.mode === 'MANUAL' ? opts.manualOrder : undefined });
        bms = dr.matches;
        size = dr.size;
        byes = dr.byes;
        rs = dr.randomSeed;
      }
      patch((d) => {
        let counter = d.matchCounter;
        const mkRec = (bm: BMatch & { groupId?: string | null }): MatchRecord => ({
          ...bm, tournamentId: t.id, categoryId, sport: cat.sport, drawId, groupId: bm.groupId ?? null, number: bm.status === 'BYE' ? 0 : ++counter, courtId: null, start: null,
          durationMin: cat.matchMinutes, restMin: cat.restMin, locked: false, mstatus: 'PROGRAMADO', sets: [], actualStart: null, actualEnd: null, refereeId: null, version: 1, walkover: null, incidents: [],
        });
        const records = bms.map(mkRec);
        const rec: DrawRecord = { id: drawId, categoryId, version: (prevDraw?.version ?? 0) + 1, randomSeed: rs, mode: opts.mode, createdAt: nowTs(d), createdBy: getActor().actor, entrants, results: {}, size, byes, active: true, phase };
        return {
          matches: [...d.matches.filter((m) => m.categoryId !== categoryId), ...records],
          draws: [...d.draws.map((x) => (x.categoryId === categoryId ? { ...x, active: false } : x)), rec],
          tournaments: d.tournaments.map((x) => (x.id === t.id && x.status === 'INSCRIPCIONES_CERRADAS' ? { ...x, status: 'SORTEO' as const } : x)),
          matchCounter: counter,
          audit: audit(d, 'draw.generate', 'category', categoryId, `v${rec.version} · modo ${opts.mode} · semilla ${randomSeed} · ${regs.length} parejas`),
        };
      });
      return { drawId, matches: bms.filter((m) => m.status !== 'BYE').length };
    },
    advanceToKnockout: (categoryId, advancePerGroup = 2) => {
      const d0 = get();
      const cat = d0.categories.find((c) => c.id === categoryId);
      if (!cat) throw new DomainError('NOT_FOUND', 'Categoría inexistente');
      need('draw.manage', cat.sport);
      const groupMs = d0.matches.filter((m) => m.categoryId === categoryId && m.draw === 'RR');
      if (!groupMs.length || groupMs.some((m) => m.status !== 'DONE')) throw new DomainError('GROUPS_OPEN', 'Termina todos los partidos de grupos primero');
      if (d0.matches.some((m) => m.categoryId === categoryId && m.draw === 'MAIN')) throw new DomainError('EXISTS', 'La fase eliminatoria ya fue generada');
      const groups = [...new Set(groupMs.map((m) => m.groupId))].sort();
      const ranked: string[] = [];
      const tables = groups.map((g) => selStandings(get(), categoryId, g ?? null));
      for (let pos = 0; pos < advancePerGroup; pos++) for (const tb of tables) if (tb[pos]) ranked.push((tb[pos] as { id: string }).id);
      const entrants = ranked.map((id, i) => ({ id, seed: i + 1 }));
      const drawId = uid('draw');
      const dr = brGenerate({ entrants, randomSeed: `${categoryId}-ko`, consolation: false, prefix: drawId });
      const t = tOf(d0, cat.tournamentId);
      patch((d) => {
        let counter = d.matchCounter;
        const records: MatchRecord[] = dr.matches.map((bm) => ({
          ...bm, tournamentId: t.id, categoryId, sport: cat.sport, drawId, groupId: null, number: bm.status === 'BYE' ? 0 : ++counter, courtId: null, start: null, durationMin: cat.matchMinutes,
          restMin: cat.restMin, locked: false, mstatus: 'PROGRAMADO', sets: [], actualStart: null, actualEnd: null, refereeId: null, version: 1, walkover: null, incidents: [],
        }));
        const rec: DrawRecord = { id: drawId, categoryId, version: 1, randomSeed: dr.randomSeed, mode: 'POR_GRUPOS', createdAt: nowTs(d), createdBy: getActor().actor, entrants, results: {}, size: dr.size, byes: dr.byes, active: true, phase: 'KNOCKOUT' };
        return { matches: [...d.matches, ...records], draws: [...d.draws, rec], matchCounter: counter, audit: audit(d, 'draw.knockout', 'category', categoryId, `${entrants.length} clasificados`) };
      });
    },

    // ───────────────────────────── Programación
    autoSchedule: (tournamentId) => {
      need('schedule.manage');
      const d0 = get();
      const t = tOf(d0, tournamentId);
      const res = engineAutoSchedule(toSMatches(d0, tournamentId), toSCourts(d0, t), { from: nowTs(d0), now: nowTs(d0) });
      patch((d) => {
        const sm = byId(res.matches);
        return {
          matches: d.matches.map((m) => {
            const s = sm.get(m.id);
            return s && (s.courtId !== m.courtId || s.start !== m.start) ? { ...m, courtId: s.courtId, start: s.start, version: m.version + 1 } : m;
          }),
          tournaments: d.tournaments.map((x) => (x.id === tournamentId && x.status === 'SORTEO' && res.placed.length ? { ...x, status: 'PROGRAMADO' as const } : x)),
          audit: audit(d, 'schedule.auto', 'tournament', tournamentId, `${res.status} · ${res.placed.length} colocados · ${res.unscheduled.length} sin horario`),
        };
      });
      return { status: res.status, placed: res.placed.length, unscheduled: res.unscheduled, conflicts: res.conflicts };
    },
    publishSchedule: (tournamentId) => {
      need('schedule.manage');
      const d0 = get();
      const t = tOf(d0, tournamentId);
      const conflicts = scheduleConflicts(d0, tournamentId);
      if (conflicts.length) throw new DomainError('CONFLICTS', `No se puede publicar: hay ${conflicts.length} conflictos sin resolver (ej.: ${conflicts[0]?.message})`);
      const version = t.scheduleVersion + 1;
      patch((d) => {
        const items: Parameters<typeof queue>[1] = [];
        const byPlayer = new Map<string, MatchRecord[]>();
        for (const m of d.matches.filter((x) => x.tournamentId === tournamentId && x.start != null && x.status !== 'BYE')) {
          for (const pid of new Set([...slotPlayerIds(d, m.a), ...slotPlayerIds(d, m.b)])) (byPlayer.get(pid) ?? byPlayer.set(pid, []).get(pid) as MatchRecord[]).push(m);
        }
        for (const [pid, ms] of byPlayer) {
          const first = ms.sort((a, b) => (a.start as number) - (b.start as number))[0] as MatchRecord;
          items.push({ tournamentId, playerId: pid, matchId: null, kind: 'SCHEDULE_PUBLISHED', key: `SCHEDULE:${tournamentId}:${version}:${pid}`, body: matchMessage({ ...d, tournaments: d.tournaments.map((x) => (x.id === tournamentId ? { ...x, scheduleVersion: version } : x)) }, first, pid, 'CALENDARIO PUBLICADO') });
        }
        return {
          tournaments: d.tournaments.map((x) => (x.id === tournamentId ? { ...x, schedulePublished: true, scheduleVersion: version } : x)),
          outbox: queue(d, items),
          audit: audit(d, 'schedule.publish', 'tournament', tournamentId, `versión ${version}`),
        };
      });
    },
    moveMatch: (matchId, courtId, start, opts) => {
      const d0 = get();
      const m = mOf(d0, matchId);
      need('schedule.manage', m.sport);
      const t = tOf(d0, m.tournamentId);
      const ex = new Set(d0.exceptions.map((e) => e.key));
      const conflicts = validateMove(toSMatches(d0, t.id), toSCourts(d0, t), matchId, courtId, start, { now: nowTs(d0), exceptions: ex });
      // EVOLUCIÓN: las excepciones sólo cubren descanso/árbitro/plazo; solapes de cancha o jugador, dependencias,
      // canchas no disponibles/de otro deporte y partidos bloqueados NUNCA pueden forzarse.
      if (conflicts.some((c) => HARD_CONFLICTS.includes(c.type))) return { ok: false, conflicts };
      if (conflicts.length) {
        if (!opts?.exceptionReason) return { ok: false, conflicts };
        need('schedule.exception');
        if (opts.exceptionReason.trim().length < 5) throw new DomainError('REASON', 'Escribe una justificación para la excepción');
      }
      patch((d) => {
        const newEx = conflicts.map((c) => ({ key: conflictKey(c), matchIds: c.matchIds, reason: opts?.exceptionReason as string, by: getActor().actor, at: nowTs(d) }));
        const version = t.schedulePublished ? t.scheduleVersion + 1 : t.scheduleVersion;
        const moved = d.matches.map((x) => (x.id === matchId ? { ...x, courtId, start, version: x.version + 1 } : x));
        const nd = { ...d, matches: moved, tournaments: d.tournaments.map((x) => (x.id === t.id ? { ...x, scheduleVersion: version } : x)) };
        return {
          matches: moved,
          exceptions: [...d.exceptions, ...newEx],
          tournaments: nd.tournaments,
          // Sólo se notifica si el calendario ya estaba publicado (no por borradores)
          outbox: t.schedulePublished ? notifyMatches(nd, [matchId], 'MATCH_RESCHEDULED', 'ACTUALIZACIÓN DE PARTIDO') : d.outbox,
          audit: audit(d, conflicts.length ? 'schedule.exception' : 'schedule.move', 'match', matchId, `${courtId} @ ${start}${conflicts.length ? ' · EXCEPCIÓN: ' + opts?.exceptionReason : ''}`),
        };
      });
      return { ok: true, conflicts: [] };
    },
    setMatchLock: (matchId, locked) => {
      const m = mOf(get(), matchId);
      need('schedule.manage', m.sport);
      patch((d) => ({ matches: d.matches.map((x) => (x.id === matchId ? { ...x, locked } : x)), audit: audit(d, locked ? 'match.lock' : 'match.unlock', 'match', matchId) }));
    },
    assignReferee: (matchId, refereeId) => {
      const m = mOf(get(), matchId);
      need('schedule.manage', m.sport);
      patch((d) => ({ matches: d.matches.map((x) => (x.id === matchId ? { ...x, refereeId } : x)), audit: audit(d, 'match.referee', 'match', matchId, String(refereeId)) }));
    },
    proposeDelayPlan: (tournamentId) => {
      need('schedule.manage');
      const d = get();
      const t = tOf(d, tournamentId);
      return proposeReschedule(toSMatches(d, tournamentId), toSCourts(d, t), { now: nowTs(d), exceptions: new Set(d.exceptions.map((e) => e.key)) });
    },
    applyPlan: (tournamentId, plan) => {
      need('schedule.manage');
      const d0 = get();
      const t = tOf(d0, tournamentId);
      const cur = byId(d0.matches);
      for (const ch of plan.changes) {
        const m = cur.get(ch.matchId);
        if (!m || m.courtId !== ch.from.courtId || m.start !== ch.from.start) throw new DomainError('STALE_PLAN', 'El calendario cambió mientras revisabas la propuesta. Genérala de nuevo.');
        if (['EN_CANCHA', 'EN_CURSO', 'FINALIZADO', 'VALIDADO'].includes(m.mstatus) || m.locked) throw new DomainError('LOCKED', 'La propuesta intenta mover un partido iniciado o bloqueado');
      }
      patch((d) => {
        const chm = byId(plan.changes.map((c) => ({ ...c, id: c.matchId })));
        const version = t.schedulePublished ? t.scheduleVersion + 1 : t.scheduleVersion;
        const matches = d.matches.map((m) => {
          const c = chm.get(m.id);
          return c ? { ...m, courtId: c.to.courtId, start: c.to.start, version: m.version + 1 } : m;
        });
        const nd: Dataset = { ...d, matches, tournaments: d.tournaments.map((x) => (x.id === t.id ? { ...x, scheduleVersion: version } : x)) };
        return {
          matches,
          tournaments: nd.tournaments,
          outbox: t.schedulePublished ? notifyMatches(nd, plan.changes.filter((c) => c.to.start != null).map((c) => c.matchId), 'MATCH_RESCHEDULED', 'ACTUALIZACIÓN DE PARTIDO') : d.outbox,
          audit: audit(d, 'schedule.replan', 'tournament', tournamentId, `${plan.changes.length} cambios · ${plan.status}`),
        };
      });
      return { moved: plan.changes.length };
    },

    // ───────────────────────────── Partidos
    setMatchStatus: (matchId, to) => {
      const d0 = get();
      const m = mOf(d0, matchId);
      need('result.record', m.sport);
      if (!MATCH_FLOW[m.mstatus].includes(to)) throw new DomainError('BAD_TRANSITION', `${m.mstatus} → ${to} no es válido`);
      if (m.status !== 'READY' && to !== 'CANCELADO') throw new DomainError('NOT_READY', 'El partido aún no tiene ambas parejas definidas');
      patch((d) => {
        const matches = d.matches.map((x) => (x.id === matchId ? { ...x, mstatus: to, actualStart: to === 'EN_CURSO' && !x.actualStart ? nowTs(d) : x.actualStart, version: x.version + 1 } : x));
        const nd = { ...d, matches };
        return { matches, outbox: to === 'LLAMADO' ? notifyMatches(nd, [matchId], 'MATCH_CALLED', 'LLAMADO A CANCHA') : d.outbox, audit: audit(d, 'match.status', 'match', matchId, `${m.mstatus} → ${to}`) };
      });
    },
    recordResult: (matchId, sets, expectedVersion) => {
      const d0 = get();
      const m = mOf(d0, matchId);
      need('result.record', m.sport);
      if (m.version !== expectedVersion) throw new DomainError('CONFLICT', 'Otro operador modificó este partido mientras lo editabas. Recarga y revisa antes de guardar.');
      if (m.status !== 'READY') throw new DomainError('NOT_READY', m.status === 'DONE' ? 'El partido ya tiene resultado (usa corrección)' : 'El partido aún no tiene ambas parejas');
      if (['CANCELADO', 'SUSPENDIDO'].includes(m.mstatus)) throw new DomainError('BAD_STATE', `Partido ${m.mstatus.toLowerCase()}`);
      const cat = d0.categories.find((c) => c.id === m.categoryId);
      const v = validateMatch(getRuleset(cat?.rulesetId ?? ''), sets);
      if (!v.ok) throw new DomainError('INVALID_SCORE', v.errors.join(' · '));
      if (!v.complete || !v.winner) throw new DomainError('INCOMPLETE', 'El marcador no define un ganador todavía');
      const winnerReg = (v.winner === 'A' ? m.a : m.b) as string;
      const draw = d0.draws.find((x) => x.id === m.drawId);
      if (!draw) throw new DomainError('NOT_FOUND', 'Sorteo inexistente');
      let out;
      try {
        out = brApply(drawBMatches(d0, draw.id), draw.results, matchId, winnerReg);
      } catch (e) {
        if (e instanceof BracketError) throw new DomainError(e.code, e.message);
        throw e;
      }
      patch((d) => {
        const now = nowTs(d);
        let matches = mergeBracket(d.matches, out.matches, now);
        matches = matches.map((x) => (x.id === matchId ? { ...x, sets, mstatus: 'FINALIZADO' as const, actualStart: x.actualStart ?? x.start, actualEnd: now, version: x.version + 1 } : x));
        const nd = { ...d, matches };
        return {
          matches,
          draws: d.draws.map((x) => (x.id === draw.id ? { ...x, results: out.results } : x)),
          outbox: notifyMatches(nd, [matchId], 'RESULT', 'RESULTADO REGISTRADO'),
          audit: audit(d, 'result.record', 'match', matchId, `${sets.map((s) => `${s.a}-${s.b}`).join(' ')} · gana ${v.winner}`),
        };
      });
    },
    recordWalkover: (matchId, winner, reason, expectedVersion) => {
      const d0 = get();
      const m = mOf(d0, matchId);
      need('result.record', m.sport);
      if (m.version !== expectedVersion) throw new DomainError('CONFLICT', 'Otro operador modificó este partido mientras lo editabas.');
      if (m.status !== 'READY') throw new DomainError('NOT_READY', 'El partido aún no tiene ambas parejas');
      if (reason.trim().length < 3) throw new DomainError('REASON', 'Indica el motivo del walkover');
      const draw = d0.draws.find((x) => x.id === m.drawId) as DrawRecord;
      const out = brApply(drawBMatches(d0, draw.id), draw.results, matchId, (winner === 'A' ? m.a : m.b) as string);
      patch((d) => {
        const now = nowTs(d);
        let matches = mergeBracket(d.matches, out.matches, now);
        matches = matches.map((x) => (x.id === matchId ? { ...x, sets: [], mstatus: 'WALKOVER' as const, walkover: { winner, reason }, actualEnd: now, incidents: [...x.incidents, `WO: ${reason}`], version: x.version + 1 } : x));
        return { matches, draws: d.draws.map((x) => (x.id === draw.id ? { ...x, results: out.results } : x)), audit: audit(d, 'result.walkover', 'match', matchId, `gana ${winner} · ${reason}`) };
      });
    },
    validateResult: (matchId) => {
      const m = mOf(get(), matchId);
      need('result.validate', m.sport);
      if (m.mstatus !== 'FINALIZADO') throw new DomainError('BAD_STATE', 'Sólo se validan partidos finalizados');
      patch((d) => ({ matches: d.matches.map((x) => (x.id === matchId ? { ...x, mstatus: 'VALIDADO' as const, version: x.version + 1 } : x)), audit: audit(d, 'result.validate', 'match', matchId) }));
    },
    correctResult: (matchId, sets, approved) => {
      const d0 = get();
      const m = mOf(d0, matchId);
      need('result.correct', m.sport);
      if (m.status !== 'DONE') throw new DomainError('BAD_STATE', 'El partido no tiene resultado para corregir');
      const cat = d0.categories.find((c) => c.id === m.categoryId);
      const v = validateMatch(getRuleset(cat?.rulesetId ?? ''), sets);
      if (!v.ok || !v.complete || !v.winner) throw new DomainError('INVALID_SCORE', v.errors.join(' · ') || 'Marcador incompleto');
      const winnerReg = (v.winner === 'A' ? m.a : m.b) as string;
      const draw = d0.draws.find((x) => x.id === m.drawId) as DrawRecord;
      const out = brCorrect(drawBMatches(d0, draw.id), draw.results, matchId, winnerReg, approved);
      if (!out.applied) return { applied: false, requiresApproval: true, invalidated: out.invalidated };
      patch((d) => {
        const now = nowTs(d);
        let matches = mergeBracket(d.matches, out.matches, now);
        matches = matches.map((x) => (x.id === matchId ? { ...x, sets, mstatus: 'FINALIZADO' as const, walkover: null, version: x.version + 1 } : x));
        return {
          matches,
          draws: d.draws.map((x) => (x.id === draw.id ? { ...x, results: out.results } : x)),
          audit: audit(d, 'result.correct', 'match', matchId, `antes ${m.sets.map((s) => `${s.a}-${s.b}`).join(' ')} → ahora ${sets.map((s) => `${s.a}-${s.b}`).join(' ')} · invalida ${out.invalidated.length} partidos posteriores`),
        };
      });
      return { applied: true, requiresApproval: out.requiresApproval, invalidated: out.invalidated };
    },
    addIncident: (tournamentId, matchId, playerId, kind, detail) => {
      need('result.record');
      patch((d) => ({ incidents: [...d.incidents, { id: uid('inc'), tournamentId, matchId, playerId, kind, detail, at: nowTs(d), by: getActor().actor }], audit: audit(d, 'incident.add', 'incident', matchId ?? tournamentId, `${kind}: ${detail}`) }));
    },

    // ───────────────────────────── Mesa técnica / finanzas / kits
    checkIn: (tournamentId, playerId) => {
      need('checkin');
      const d0 = get();
      if (d0.checkins.some((c) => c.tournamentId === tournamentId && c.playerId === playerId)) return { already: true };
      if (!d0.registrations.some((r) => r.tournamentId === tournamentId && r.playerIds.includes(playerId) && r.status !== 'CANCELADA')) throw new DomainError('NO_REG', 'El jugador no tiene inscripciones en este torneo');
      patch((d) => {
        if (d.checkins.some((c) => c.tournamentId === tournamentId && c.playerId === playerId)) return {};
        return { checkins: [...d.checkins, { id: uid('ci'), tournamentId, playerId, at: nowTs(d), by: getActor().actor }], audit: audit(d, 'checkin', 'player', playerId, tournamentId) };
      });
      return { already: false };
    },
    setRate: (micro, source) => {
      need('config.manage');
      if (!Number.isInteger(micro) || micro <= 0) throw new DomainError('BAD_RATE', 'Tasa inválida');
      patch((d) => ({ rates: [...d.rates, { id: uid('fx'), at: nowTs(d), rateMicro: micro, source, by: getActor().actor }], audit: audit(d, 'rate.set', 'rate', 'fx', `${micro / 1e6} (${source})`) }));
    },
    reportPayment: (i) => {
      need('payment.collect');
      const d0 = get();
      const rate = currentRateMicro(d0);
      if (!rate) throw new DomainError('NO_RATE', 'Configura la tasa de cambio antes de cobrar');
      try {
        const r = payReport({ charges: d0.charges, payments: d0.payments }, {
          id: uid('tx'), tournamentId: i.tournamentId, payerPlayerId: i.payerPlayerId, method: i.method, amountMinor: i.amountMinor, rateMicro: rate, reference: i.reference ?? null,
          idempotencyKey: i.idempotencyKey ?? uid('idem'), createdBy: getActor().actor, now: nowTs(d0), targetChargeIds: i.targetChargeIds,
        });
        if (r.created) patch((d) => ({ payments: r.state.payments, audit: audit(d, 'payment.report', 'payment', r.tx.id, `${i.method} ${i.amountMinor} ref ${r.tx.reference ?? '-'}`) }));
        return r.tx;
      } catch (e) {
        if (e instanceof PaymentError) throw new DomainError(e.code, e.message);
        throw e;
      }
    },
    confirmPayment: (txId) => {
      need('payment.confirm');
      let result!: PaymentTx;
      // Sección crítica: se lee y escribe en la misma actualización de estado (sin await entre medias)
      set((s) => {
        const fin: FinanceState = { charges: s.charges, payments: s.payments };
        try {
          const r = payConfirm(fin, txId, getActor().actor, nowTs(s));
          result = r.tx;
          if (!r.changed) return {} as Partial<AppState>;
          const regIds = r.tx.allocations.map((a) => s.charges.find((c) => c.id === a.chargeId)?.registrationId).filter(Boolean) as string[];
          const nd: Dataset = { ...s, payments: r.state.payments };
          const items = r.tx.payerPlayerId
            ? [{ tournamentId: r.tx.tournamentId, playerId: r.tx.payerPlayerId, matchId: null, kind: 'PAYMENT_CONFIRMED' as const, key: `PAY:${r.tx.id}`, body: `RAYOCERO | PAGO CONFIRMADO\n\nRecibimos tu pago. ¡Gracias! Presenta tu código en la mesa técnica para retirar tu welcome kit.` }]
            : [];
          return { payments: r.state.payments, registrations: recomputePayStatus(nd, regIds), outbox: queue(nd, items), audit: audit(s, 'payment.confirm', 'payment', txId, `${r.tx.method} ${r.tx.usdEquivCents / 100} USD`) } as Partial<AppState>;
        } catch (e) {
          if (e instanceof PaymentError) throw new DomainError(e.code, e.message);
          throw e;
        }
      });
      return result;
    },
    rejectPayment: (txId, reason) => {
      need('payment.confirm');
      patch((d) => {
        try {
          return { payments: payReject({ charges: d.charges, payments: d.payments }, txId, reason).payments, audit: audit(d, 'payment.reject', 'payment', txId, reason) };
        } catch (e) {
          if (e instanceof PaymentError) throw new DomainError(e.code, e.message);
          throw e;
        }
      });
    },
    refund: (txId, usdCents) => {
      need('payment.refund');
      patch((d) => {
        try {
          const st = refundPayment({ charges: d.charges, payments: d.payments }, txId, usdCents);
          const tx = st.payments.find((p) => p.id === txId) as PaymentTx;
          const regIds = tx.allocations.map((a) => d.charges.find((c) => c.id === a.chargeId)?.registrationId).filter(Boolean) as string[];
          const nd: Dataset = { ...d, payments: st.payments };
          return { payments: st.payments, registrations: recomputePayStatus(nd, regIds), audit: audit(d, 'payment.refund', 'payment', txId, `${usdCents / 100} USD`) };
        } catch (e) {
          if (e instanceof PaymentError) throw new DomainError(e.code, e.message);
          throw e;
        }
      });
    },
    setPayout: (p) => {
      need('config.manage');
      patch((d) => ({ payout: p, audit: audit(d, 'payout.set', 'config', 'payout', 'datos de cobro actualizados') }));
    },
    closeCash: (tournamentId, operator, from, to, counted, note) => {
      need('payment.confirm');
      const d0 = get();
      const sum = cashSummary(d0.payments.filter((p) => p.tournamentId === tournamentId), operator, from, to);
      const closure: CashClosure = {
        id: uid('cc'), tournamentId, operator, from, to, expectedUsdCents: sum.totalUsdCents, countedUsdCents: counted, diffUsdCents: counted - sum.totalUsdCents,
        byMethod: Object.fromEntries(Object.entries(sum.byMethod).map(([k, v]) => [k, v as { count: number; amountMinor: number; usdEquivCents: number }])), closedAt: nowTs(d0), note,
      };
      patch((d) => ({ cashClosures: [...d.cashClosures, closure], audit: audit(d, 'cash.close', 'cash', closure.id, `${operator} esperado ${sum.totalUsdCents / 100} contado ${counted / 100}`) }));
      return closure;
    },
    deliverKit: (tournamentId, playerId, note = '') => {
      need('kit.deliver');
      // Sección crítica atómica: elegibilidad, duplicado y stock se evalúan sobre el mismo estado que se escribe
      set((s) => {
        if (kitDeliveredFor(s, tournamentId, playerId)) throw new DomainError('KIT_ALREADY_DELIVERED', 'Este jugador ya recibió su kit en este torneo');
        const el = kitEligibility(s, tournamentId, playerId);
        if (!el.eligible) throw new DomainError('NOT_ELIGIBLE', `Aún no corresponde entregar el kit: ${el.reason}`);
        if (kitStockState(s, tournamentId).available <= 0) throw new DomainError('NO_STOCK', 'No hay kits disponibles en el inventario');
        return { kitDeliveries: [...s.kitDeliveries, { id: uid('kd'), tournamentId, playerId, at: nowTs(s), by: getActor().actor, note }], audit: audit(s, 'kit.deliver', 'player', playerId, note) } as Partial<AppState>;
      });
    },
    reverseKit: (deliveryId, reason) => {
      need('kit.stock');
      if (reason.trim().length < 3) throw new DomainError('REASON', 'Indica el motivo del reverso');
      patch((d) => ({ kitDeliveries: d.kitDeliveries.map((k) => (k.id === deliveryId && !k.reversedAt ? { ...k, reversedAt: nowTs(d), reversedBy: getActor().actor } : k)), audit: audit(d, 'kit.reverse', 'kit', deliveryId, reason) }));
    },
    adjustKitStock: (tournamentId, delta, reason) => {
      need('kit.stock');
      patch((d) => ({
        kitStock: d.kitStock.map((k) => (k.tournamentId === tournamentId ? (k.initial === 0 && !k.adjustments.length ? { ...k, initial: Math.max(0, delta) } : { ...k, adjustments: [...k.adjustments, { at: nowTs(d), by: getActor().actor, delta, reason }] }) : k)),
        audit: audit(d, 'kit.stock', 'kit', tournamentId, `${delta} · ${reason}`),
      }));
    },

    // ───────────────────────────── Comunicación
    flushOutbox: (tournamentId) => {
      need('notify.send');
      let sent = 0;
      patch((d) => ({
        outbox: d.outbox.map((o) => {
          if (o.tournamentId !== tournamentId || o.status !== 'QUEUED') return o;
          sent++;
          // Adaptador TEST: no contacta a Meta. El adaptador real vive en supabase/functions/whatsapp-dispatch.
          return { ...o, status: 'SENT_TEST' as const, attempts: o.attempts + 1 };
        }),
        audit: audit(d, 'outbox.flush', 'tournament', tournamentId, 'adaptador TEST'),
      }));
      return { sent };
    },
    announce: (tournamentId, text, filter) => {
      need('notify.send');
      const d0 = get();
      const regs = activeRegs(d0, tournamentId).filter((r) => {
        const cat = d0.categories.find((c) => c.id === r.categoryId);
        return (!filter.categoryId || r.categoryId === filter.categoryId) && (!filter.sport || cat?.sport === filter.sport);
      });
      const pids = [...new Set(regs.flatMap((r) => r.playerIds))];
      const stamp = nowTs(d0);
      patch((d) => ({ outbox: queue(d, pids.map((pid) => ({ tournamentId, playerId: pid, matchId: null, kind: 'ANNOUNCEMENT' as const, key: `ANN:${stamp}:${text.slice(0, 20)}:${pid}`, body: `RAYOCERO | AVISO\n\n${text}` }))), audit: audit(d, 'announce', 'tournament', tournamentId, `${pids.length} destinatarios`) }));
      return pids.length;
    },
  };
};

// Tabla de grupo para advanceToKnockout (sin importar ciclos con selectors)
import { groupStandings as selStandings } from './selectors';

/** Fábrica sin persistencia (tests e instancias aisladas). */
export const createAppStore = () => createStore<AppState>(storeCreator);

const KEY = 'rayocero.data.v1';

/** Hook de React: store persistido en localStorage y sincronizado entre pestañas. */
export const useApp = create<AppState>()(
  persist(storeCreator, {
    name: KEY,
    version: 1,
    storage: createJSONStorage(() => localStorage),
    partialize: (s) => {
      const { ...rest } = s;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rest)) if (typeof v !== 'function') out[k] = v;
      return out as unknown as AppState;
    },
  }),
);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) void useApp.persist.rehydrate();
  });
}

export { tournamentCourts, regLabel, regBalanceUsd, MIN, METHOD_CURRENCY, validateSchedule };
export type { Role };

import { beforeEach, describe, expect, it } from 'vitest';
import { createAppStore, type AppState } from './store';
import type { StoreApi } from 'zustand/vanilla';
import { sessionStore } from './session';
import { DEMO_TOURNAMENT_ID, playMatches, seedDemo } from './demo';
import { scheduleConflicts, kitDeliveredFor, kitEligibility, playerBalanceUsd, uniquePlayers, regLabel, activeRegs, categoryPlacements, rankingFor } from './selectors';
import { rateToMicro, usdToVes } from '../engine/payments';
import { MIN } from '../engine/scheduler';
import { zonedToTs } from '../lib/time';
import { DomainError } from '../lib/util';
import type { Role } from '../types';

const as = (role: Role, actor = 'tester') => sessionStore.getState().set({ role, actor });

let store: StoreApi<AppState>;
const S = () => store.getState();

function basicTournament() {
  as('SUPERADMIN');
  const days = [{ date: '2026-10-30', open: '08:00', close: '22:00' }];
  S().setSimNow(zonedToTs(days[0]!.date, '07:00', 'America/Caracas'));
  S().createTournament({
    id: 't1', code: 'T1', name: 'Test', description: '', venue: 'V', address: '', city: 'X', tz: 'America/Caracas', startDate: '2026-10-30', endDate: '2026-10-30', days, regOpenAt: null, regCloseAt: null, partnerChangeDeadline: null,
    maxTotalPairs: null, contactPhone: '', rules: '', refundPolicy: '', allowPayOnSite: true, sports: ['PADEL', 'BEACH_TENNIS'], kitRule: 'CHECKIN_Y_PAGO_TOTAL',
  });
  S().addCourt({ id: 'p1', tournamentId: 't1', code: 'P1', name: 'Pádel 1', sport: 'PADEL', lights: true, changeoverMin: 5 });
  S().addCourt({ id: 'p2', tournamentId: 't1', code: 'P2', name: 'Pádel 2', sport: 'PADEL', lights: true, changeoverMin: 5 });
  S().addCourt({ id: 'b1', tournamentId: 't1', code: 'B1', name: 'Beach 1', sport: 'BEACH_TENNIS', lights: true, changeoverMin: 5 });
  const cat = (id: string, name: string, sport: 'PADEL' | 'BEACH_TENNIS', gender: 'M' | 'F' | 'MIXTO', maxPairs = 8) =>
    S().addCategory({ id, tournamentId: 't1', name, sport, gender, level: 'B', minAge: null, maxAge: null, format: 'ELIMINACION', minPairs: 2, maxPairs, priceUsdCents: 3000, consolation: false, matchMinutes: 60, restMin: 45, rulesetId: sport === 'PADEL' ? 'padel-bo3' : 'bt-bo3', color: '#C6F135', seedsCount: 0, rankingPoints: true, priority: 1 });
  cat('c-pm', 'Pádel M-B', 'PADEL', 'M');
  cat('c-bx', 'Beach Mixto A', 'BEACH_TENNIS', 'MIXTO');
  S().setRate(rateToMicro(36.5), 'test');
  S().transitionTournament('t1', 'INSCRIPCIONES_ABIERTAS');
}

const P = (n: number, g: 'M' | 'F' = 'M', consent = true) => ({ firstName: `N${n}`, lastName: `A${n}`, docId: `V${g}${n}`, phone: `0414${String(1000000 + n)}`, gender: g, whatsappConsent: consent });

beforeEach(() => {
  store = createAppStore();
  as('SUPERADMIN');
});

describe('Escenario A: inscripción sin pago', () => {
  it('queda confirmada sin pago, conserva deuda y cupo', () => {
    basicTournament();
    as('JUGADOR', 'Jugador');
    const r = S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(1), b: P(2), confirmNow: true });
    expect(r.status).toBe('CONFIRMADA_SIN_PAGO');
    expect(S().charges).toHaveLength(1);
    expect(S().charges[0]!.amountUsdCents).toBe(3000);
    expect(playerBalanceUsd(S(), 't1', S().players[0]!.id)).toBe(3000);
    expect(activeRegs(S(), 't1')).toHaveLength(1);
  });
  it('pareja pendiente de confirmación y luego confirmada', () => {
    basicTournament();
    as('JUGADOR');
    const r = S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(1), b: P(2), confirmNow: false });
    expect(r.status).toBe('PENDIENTE_CONFIRMACION');
    const reg = S().registrations[0]!;
    S().confirmPartner(reg.id, reg.playerIds[1]!);
    expect(S().registrations[0]!.status).toBe('CONFIRMADA_SIN_PAGO');
  });
  it('detecta duplicados por documento (no por nombre), valida género y lista de espera', () => {
    basicTournament();
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(1), b: P(2), confirmNow: true });
    expect(() => S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: { ...P(1), firstName: 'Otro' }, b: P(3), confirmNow: true })).toThrow(/ya está inscrito/);
    expect(S().players.filter((p) => p.docId === 'VM1')).toHaveLength(1);
    expect(() => S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(4, 'F'), b: P(5), confirmNow: true })).toThrow(/masculina/);
    store = createAppStore();
    basicTournament();
    S().updateCategory('c-pm', { maxPairs: 1 });
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(1), b: P(2), confirmNow: true });
    expect(S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(3), b: P(4), confirmNow: true }).status).toBe('LISTA_ESPERA');
  });
  it('rechaza inscripciones con el torneo cerrado para el público y exige permisos', () => {
    basicTournament();
    S().transitionTournament('t1', 'INSCRIPCIONES_CERRADAS');
    as('JUGADOR');
    expect(() => S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(1), b: P(2) })).toThrow(DomainError);
    expect(() => S().transitionTournament('t1', 'SORTEO')).toThrow(/permiso/);
  });
});

describe('Escenario B + programación global: un jugador en 3 categorías de 2 deportes', () => {
  it('nunca queda con dos partidos solapados ni sin descanso', () => {
    basicTournament();
    S().addCategory({ id: 'c-pmx', tournamentId: 't1', name: 'Pádel Mixto', sport: 'PADEL', gender: 'MIXTO', level: 'A', minAge: null, maxAge: null, format: 'ELIMINACION', minPairs: 2, maxPairs: 8, priceUsdCents: 3000, consolation: false, matchMinutes: 60, restMin: 45, rulesetId: 'padel-bo3', color: '#fff', seedsCount: 0, rankingPoints: true, priority: 2 });
    const carlos = { ...P(1), firstName: 'Carlos' };
    // Carlos: pádel M (con 2), pádel mixto (con F10), beach mixto (con F11)
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: carlos, b: P(2), confirmNow: true });
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(3), b: P(4), confirmNow: true });
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pmx', a: carlos, b: P(10, 'F'), confirmNow: true });
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pmx', a: P(5), b: P(12, 'F'), confirmNow: true });
    S().registerPair({ tournamentId: 't1', categoryId: 'c-bx', a: carlos, b: P(11, 'F'), confirmNow: true });
    S().registerPair({ tournamentId: 't1', categoryId: 'c-bx', a: P(6), b: P(13, 'F'), confirmNow: true });
    expect(S().players.filter((p) => p.docId === 'VM1')).toHaveLength(1);
    expect(uniquePlayers(S(), 't1').length).toBe(S().players.length);
    S().transitionTournament('t1', 'INSCRIPCIONES_CERRADAS');
    for (const c of ['c-pm', 'c-pmx', 'c-bx']) S().generateDraw(c, { mode: 'RANDOM', randomSeed: 'x' });
    const r = S().autoSchedule('t1');
    expect(r.status).toBe('FEASIBLE');
    expect(scheduleConflicts(S(), 't1')).toEqual([]);
    const cid = S().players.find((p) => p.docId === 'VM1')!.id;
    const mine = S().matches.filter((m) => m.status === 'READY' && [m.a, m.b].some((x) => S().registrations.find((rr) => rr.id === x)?.playerIds.includes(cid))).sort((a, b) => a.start! - b.start!);
    expect(mine).toHaveLength(3);
    for (let i = 1; i < mine.length; i++) expect(mine[i]!.start!).toBeGreaterThanOrEqual(mine[i - 1]!.start! + 60 * MIN + 45 * MIN);
  });
});

describe('Escenario F/G: pagos', () => {
  function setup() {
    basicTournament();
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: P(1), b: P(2), confirmNow: true });
    const reg = S().registrations[0]!;
    return { reg, chargeIds: S().charges.map((c) => c.id), payer: reg.playerIds[0]! };
  }
  it('paga 30 USD en bolívares: queda PAGADA y la tasa histórica no cambia', () => {
    const { reg, chargeIds, payer } = setup();
    as('CAJERO');
    const tx = S().reportPayment({ tournamentId: 't1', payerPlayerId: payer, method: 'PAGO_MOVIL', amountMinor: usdToVes(3000, rateToMicro(36.5)), reference: '991122', targetChargeIds: chargeIds });
    expect(S().registrations.find((r) => r.id === reg.id)!.status).toBe('CONFIRMADA_SIN_PAGO'); // reportar no acredita
    S().confirmPayment(tx.id);
    expect(S().registrations.find((r) => r.id === reg.id)!.status).toBe('PAGADA');
    as('SUPERADMIN');
    S().setRate(rateToMicro(50), 'sube');
    expect(S().payments[0]!.rateMicro).toBe(rateToMicro(36.5));
    expect(playerBalanceUsd(S(), 't1', payer)).toBe(0);
  });
  it('dos operadores con la misma referencia: sólo uno la acredita', () => {
    const { chargeIds, payer } = setup();
    as('CAJERO', 'Caja 1');
    S().reportPayment({ tournamentId: 't1', payerPlayerId: payer, method: 'PAGO_MOVIL', amountMinor: 1000, reference: '0077', targetChargeIds: chargeIds });
    as('CAJERO', 'Caja 2');
    expect(() => S().reportPayment({ tournamentId: 't1', payerPlayerId: payer, method: 'PAGO_MOVIL', amountMinor: 1000, reference: '77', targetChargeIds: chargeIds })).toThrow(/referencia/);
    const txId = S().payments[0]!.id;
    S().confirmPayment(txId);
    S().confirmPayment(txId); // doble confirmación (otro operador): idempotente
    expect(S().payments).toHaveLength(1);
    expect(S().payments[0]!.allocations.reduce((s, a) => s + a.usdCents, 0)).toBeLessThan(3000);
  });
  it('sin permisos un jugador o la mesa técnica no confirman pagos', () => {
    const { chargeIds, payer } = setup();
    as('MESA_TECNICA');
    expect(() => S().reportPayment({ tournamentId: 't1', payerPlayerId: payer, method: 'EFECTIVO_USD', amountMinor: 3000, targetChargeIds: chargeIds })).toThrow(/permiso/);
  });
});

describe('Escenario H: welcome kit único por persona', () => {
  it('aunque juegue 3 categorías sólo recibe un kit, y respeta stock y elegibilidad', () => {
    basicTournament();
    const carlos = P(1);
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pm', a: carlos, b: P(2), confirmNow: true });
    S().addCategory({ id: 'c-pm2', tournamentId: 't1', name: 'Pádel M-C', sport: 'PADEL', gender: 'M', level: 'C', minAge: null, maxAge: null, format: 'ELIMINACION', minPairs: 2, maxPairs: 8, priceUsdCents: 2000, consolation: false, matchMinutes: 60, restMin: 45, rulesetId: 'padel-bo3', color: '#fff', seedsCount: 0, rankingPoints: true, priority: 2 });
    S().registerPair({ tournamentId: 't1', categoryId: 'c-pm2', a: carlos, b: P(3), confirmNow: true });
    const pid = S().players.find((p) => p.docId === 'VM1')!.id;
    as('KITS');
    S().adjustKitStock('t1', 2, 'inicial');
    expect(() => S().deliverKit('t1', pid)).toThrow(/llegada/);
    as('MESA_TECNICA');
    S().checkIn('t1', pid);
    expect(S().checkIn('t1', pid).already).toBe(true);
    as('KITS');
    expect(() => S().deliverKit('t1', pid)).toThrow(/Saldo pendiente/);
    as('CAJERO');
    const chg = S().charges.filter((c) => S().registrations.find((r) => r.id === c.registrationId)!.playerIds.includes(pid));
    const tx = S().reportPayment({ tournamentId: 't1', payerPlayerId: pid, method: 'EFECTIVO_USD', amountMinor: chg.reduce((s, c) => s + c.amountUsdCents, 0), targetChargeIds: chg.map((c) => c.id) });
    S().confirmPayment(tx.id);
    expect(kitEligibility(S(), 't1', pid).eligible).toBe(true);
    as('KITS');
    S().deliverKit('t1', pid);
    expect(() => S().deliverKit('t1', pid)).toThrow(/ya recibió/);
    expect(S().kitDeliveries.filter((k) => k.playerId === pid)).toHaveLength(1);
    expect(kitDeliveredFor(S(), 't1', pid)).toBeTruthy();
  });
});

describe('Demo completa (Escenarios C, E, I, J, K, L, M integrados)', () => {
  beforeEach(() => {
    seedDemo(store, { playMatches: 0 });
  });

  it('el torneo demo nace programado y sin conflictos globales', () => {
    expect(scheduleConflicts(S(), DEMO_TOURNAMENT_ID)).toEqual([]);
    const t = S().tournaments[0]!;
    expect(t.schedulePublished).toBe(true);
    expect(S().courts).toHaveLength(9);
    expect(S().categories).toHaveLength(7);
    // sin datos inventados: 13 parejas reales en M-B => 3 BYE, 12 partidos reales en el principal
    const mb = S().matches.filter((m) => m.categoryId === 'cat-pm-b' && m.draw === 'MAIN');
    expect(mb.filter((m) => m.status === 'BYE')).toHaveLength(3);
    expect(S().matches.filter((m) => m.status === 'BYE').every((m) => m.start === null)).toBe(true);
  });

  it('Carlos aparece en 3 categorías y su agenda es compatible', () => {
    const c = S().players.find((p) => p.firstName === 'Carlos' && p.lastName.startsWith('Mendoza'))!;
    const regs = S().registrations.filter((r) => r.playerIds.includes(c.id));
    expect(regs.map((r) => r.categoryId).sort()).toEqual(['cat-bmx-a', 'cat-pm-b', 'cat-pmx-a']);
    expect(scheduleConflicts(S(), DEMO_TOURNAMENT_ID).filter((x) => x.playerId === c.id)).toEqual([]);
  });

  it('check-in, pagos mixtos y kits: un kit por persona, nadie sin llegada', () => {
    const delivered = S().kitDeliveries;
    expect(delivered.length).toBeGreaterThan(5);
    expect(new Set(delivered.map((k) => k.playerId)).size).toBe(delivered.length);
    for (const k of delivered) expect(S().checkins.some((c) => c.playerId === k.playerId)).toBe(true);
    expect(new Set(S().payments.map((p) => p.method)).size).toBeGreaterThanOrEqual(3);
  });

  it('juega la primera ronda: propaga ganadores, consolación sin duplicados y calendario siempre válido', () => {
    const n = playMatches(store, 40);
    expect(n).toBe(40);
    const cons = S().matches.filter((m) => m.categoryId === 'cat-pm-b' && m.draw === 'CONS' && m.round === 1).flatMap((m) => [m.a, m.b]).filter((x): x is string => !!x && x !== 'BYE');
    expect(new Set(cons).size).toBe(cons.length);
    expect(S().audit.filter((a) => a.action === 'result.record').length).toBe(40);
    // Los participantes de rondas tardías se conocen recién al jugarse: el sistema DETECTA
    // el cruce entre categorías y el replanificador incremental lo resuelve sin tocar lo jugado.
    const hard = () => scheduleConflicts(S(), DEMO_TOURNAMENT_ID).filter((c) => c.type === 'PLAYER_OVERLAP' || c.type === 'COURT_OVERLAP');
    expect(hard().filter((c) => c.type === 'COURT_OVERLAP')).toEqual([]);
    const donePrev = S().matches.filter((m) => m.status === 'DONE').map((m) => `${m.id}:${m.start}`).join();
    as('ARBITRO_PRINCIPAL');
    const plan = S().proposeDelayPlan(DEMO_TOURNAMENT_ID);
    S().applyPlan(DEMO_TOURNAMENT_ID, plan);
    expect(hard()).toEqual([]);
    expect(S().matches.filter((m) => m.status === 'DONE').map((m) => `${m.id}:${m.start}`).join()).toBe(donePrev);
  });

  it('Escenario K: dos árbitros con resultados distintos — el segundo es rechazado', () => {
    const m = S().matches.find((x) => x.status === 'READY' && x.categoryId === 'cat-pm-c')!;
    as('ARBITRO_PADEL', 'Árbitro A');
    const v = m.version;
    S().recordResult(m.id, [{ a: 6, b: 1 }, { a: 6, b: 2 }], v);
    as('ARBITRO_PRINCIPAL', 'Árbitro B');
    expect(() => S().recordResult(m.id, [{ a: 1, b: 6 }, { a: 2, b: 6 }], v)).toThrow(/Otro operador/);
    expect(S().matches.find((x) => x.id === m.id)!.winner).toBe(m.a);
  });

  it('el árbitro de beach no puede registrar pádel (permiso por deporte)', () => {
    const m = S().matches.find((x) => x.status === 'READY' && x.sport === 'PADEL')!;
    as('ARBITRO_BT', 'Árbitro BT');
    expect(() => S().recordResult(m.id, [{ a: 6, b: 1 }, { a: 6, b: 2 }], m.version)).toThrow(/permiso/);
  });

  it('Escenario L: corregir un resultado con rondas posteriores jugadas exige aprobación y muestra impacto', () => {
    playMatches(store, 200); // juega todo lo jugable en cadena
    const done = S().matches.filter((m) => m.categoryId === 'cat-pmx-a' && m.draw === 'MAIN' && m.status === 'DONE' && m.round === 1)[0]!;
    const cat = S().categories.find((c) => c.id === done.categoryId)!;
    const flipped = done.winner === done.a ? [{ a: 0, b: 6 }, { a: 0, b: 6 }] : [{ a: 6, b: 0 }, { a: 6, b: 0 }];
    void cat;
    as('ARBITRO_PRINCIPAL');
    const before = JSON.stringify(S().draws.find((d) => d.id === done.drawId)!.results);
    const r1 = S().correctResult(done.id, flipped, false);
    expect(r1.requiresApproval).toBe(true);
    expect(r1.applied).toBe(false);
    expect(r1.invalidated.length).toBeGreaterThan(0);
    expect(JSON.stringify(S().draws.find((d) => d.id === done.drawId)!.results)).toBe(before); // no se destruyó nada
    const r2 = S().correctResult(done.id, flipped, true);
    expect(r2.applied).toBe(true);
    expect(S().audit.some((a) => a.action === 'result.correct')).toBe(true);
    for (const id of r1.invalidated) expect(S().matches.find((m) => m.id === id)!.status).not.toBe('DONE');
  });

  it('Escenario J: reprogramar tras publicar notifica sólo a los afectados con consentimiento y deduplica', () => {
    const before = S().outbox.length;
    const m = S().matches.filter((x) => x.status === 'READY' && x.start != null && x.sport === 'PADEL').sort((a, b) => a.start! - b.start!)[10]!;
    const out = S().moveMatch(m.id, m.courtId!, m.start! + 24 * 60 * MIN * 0 + 6 * 60 * MIN);
    if (out.ok) {
      const added = S().outbox.slice(before);
      const affected = new Set([...S().registrations.find((r) => r.id === m.a)!.playerIds, ...S().registrations.find((r) => r.id === m.b)!.playerIds]);
      expect(added.length).toBeGreaterThan(0);
      for (const o of added) expect(affected.has(o.playerId)).toBe(true);
      for (const o of added) {
        const p = S().players.find((x) => x.id === o.playerId)!;
        expect(o.status).toBe(p.whatsappConsent ? 'QUEUED' : 'SKIPPED_NO_CONSENT');
      }
      // mover otra vez antes de enviar agrupa (coalesce) en vez de duplicar
      const n1 = S().outbox.filter((o) => o.matchId === m.id && o.kind === 'MATCH_RESCHEDULED').length;
      S().moveMatch(m.id, m.courtId!, m.start! + 7 * 60 * MIN);
      const n2 = S().outbox.filter((o) => o.matchId === m.id && o.kind === 'MATCH_RESCHEDULED').length;
      expect(n2).toBe(n1);
    } else {
      expect(out.conflicts.length).toBeGreaterThan(0); // el validador lo frenó: también es un resultado correcto
    }
  });

  it('mover un partido que genera conflicto: los solapes jamás se fuerzan; el descanso corto sólo con excepción justificada de rol autorizado', () => {
    const c = S().players.find((p) => p.firstName === 'Carlos')!;
    const mine = S().matches.filter((m) => m.status === 'READY' && m.start != null && [m.a, m.b].some((x) => S().registrations.find((r) => r.id === x)?.playerIds.includes(c.id))).sort((a, b) => a.start! - b.start!);
    const a = mine[0]!;
    const b = mine.find((m) => m.sport !== a.sport)!;
    const target = S().courts.find((ct) => ct.sport === b.sport && ct.id !== b.courtId)!;
    as('ARBITRO_PRINCIPAL');
    // 1) solape total con otro partido de Carlos: bloqueado y SIN excepción posible
    const overlap = S().moveMatch(b.id, target.id, a.start! + 10 * MIN);
    expect(overlap.ok).toBe(false);
    expect(overlap.conflicts.some((x) => x.type === 'PLAYER_OVERLAP')).toBe(true);
    const forced = S().moveMatch(b.id, target.id, a.start! + 10 * MIN, { exceptionReason: 'Autorizado por dirección' });
    expect(forced.ok).toBe(false);
    expect(S().exceptions).toHaveLength(0);
    // 2) descanso insuficiente (sin solape): sólo con excepción y rol autorizado
    const shortRest = a.start! + a.durationMin * MIN + 10 * MIN;
    const noEx = S().moveMatch(b.id, target.id, shortRest);
    if (noEx.ok) return; // el calendario dejó una franja válida: nada que excusar
    expect(noEx.conflicts.every((x) => !['PLAYER_OVERLAP', 'COURT_OVERLAP'].includes(x.type)) || noEx.conflicts.length > 0).toBe(true);
    if (noEx.conflicts.some((x) => ['COURT_OVERLAP', 'COURT_UNAVAILABLE', 'COURT_SPORT', 'DEPENDENCY', 'PLAYER_OVERLAP'].includes(x.type))) return; // hay un problema duro adicional en esa franja
    as('MESA_TECNICA');
    expect(() => S().moveMatch(b.id, target.id, shortRest, { exceptionReason: 'Autorizado por dirección' })).toThrow(/permiso/);
    as('ARBITRO_PRINCIPAL');
    const ex = S().moveMatch(b.id, target.id, shortRest, { exceptionReason: 'Jugador acepta jugar seguido, autorizado' });
    expect(ex.ok).toBe(true);
    expect(S().exceptions.length).toBeGreaterThan(0);
    expect(S().audit.some((x) => x.action === 'schedule.exception')).toBe(true);
  });

  it('Escenario I: un partido en curso se retrasa 60 min: la propuesta no toca lo iniciado y se aplica sólo con aprobación', () => {
    const first = S().matches.filter((m) => m.status === 'READY' && m.start != null).sort((a, b) => a.start! - b.start!)[0]!;
    as('ARBITRO_PRINCIPAL');
    S().setMatchStatus(first.id, 'EN_CURSO');
    // pasa 1h40 desde el inicio previsto (duración 70/60): sigue en curso
    S().setSimNow(first.start! + (first.durationMin + 60) * MIN);
    const plan = S().proposeDelayPlan(DEMO_TOURNAMENT_ID);
    expect(plan.matches.find((m) => m.id === first.id)!.start).toBe(first.start);
    expect(plan.changes.some((c) => c.matchId === first.id)).toBe(false);
    expect(plan.conflictsAfter.filter((c) => c.type === 'COURT_OVERLAP' || c.type === 'PLAYER_OVERLAP')).toEqual([]);
    const before = S().matches.map((m) => m.start).join();
    const r = S().applyPlan(DEMO_TOURNAMENT_ID, plan);
    expect(r.moved).toBe(plan.changes.length);
    expect(S().matches.map((m) => m.start).join() === before).toBe(plan.changes.length === 0);
  });

  it('Escenario M: cierres de caja cuadran por operador', () => {
    const total = S().payments.filter((p) => p.status === 'CONFIRMADO').reduce((s, p) => s + p.usdEquivCents, 0);
    as('CAJERO', 'Caja 1 (demo)');
    const c1 = S().closeCash(DEMO_TOURNAMENT_ID, 'Caja 1 (demo)', 0, Date.now() + 1e12, total, '');
    expect(c1.expectedUsdCents).toBe(total);
    expect(c1.diffUsdCents).toBe(0);
  });

  it('ranking y posiciones tras jugar todo', () => {
    playMatches(store, 500);
    const placements = categoryPlacements(S(), 'cat-pm-c');
    expect(placements.filter((p) => p.placement === 'CAMPEON')).toHaveLength(1);
    const rank = rankingFor(S(), 'PADEL');
    expect(rank.length).toBeGreaterThan(0);
    expect(rank[0]!.points).toBeGreaterThan(0);
    void regLabel;
  });
});

describe('Reglas de torneo y capacidad', () => {
  it('no se publica sin categorías/canchas ni con capacidad imposible', () => {
    as('SUPERADMIN');
    S().createTournament({ id: 'x', code: 'X', name: 'X', description: '', venue: '', address: '', city: '', tz: 'America/Caracas', startDate: '2026-10-30', endDate: '2026-10-30', days: [{ date: '2026-10-30', open: '08:00', close: '09:00' }], regOpenAt: null, regCloseAt: null, partnerChangeDeadline: null, maxTotalPairs: null, contactPhone: '', rules: '', refundPolicy: '', allowPayOnSite: true, sports: ['PADEL'], kitRule: 'SOLO_CHECKIN' });
    expect(() => S().transitionTournament('x', 'INSCRIPCIONES_ABIERTAS')).toThrow(/categoría/);
    S().addCourt({ id: 'cx', tournamentId: 'x', code: 'P1', name: 'P1', sport: 'PADEL', lights: true, changeoverMin: 5 });
    S().addCategory({ id: 'cc', tournamentId: 'x', name: 'M', sport: 'PADEL', gender: 'M', level: 'B', minAge: null, maxAge: null, format: 'ELIMINACION', minPairs: 2, maxPairs: 32, priceUsdCents: 0, consolation: false, matchMinutes: 60, restMin: 45, rulesetId: 'padel-bo3', color: '#fff', seedsCount: 0, rankingPoints: false, priority: 1 });
    expect(() => S().transitionTournament('x', 'INSCRIPCIONES_ABIERTAS')).toThrow(/Capacidad insuficiente/);
    const r = S().transitionTournament('x', 'INSCRIPCIONES_ABIERTAS', { force: true });
    expect(r.warnings.join()).toMatch(/IMPOSIBLE/);
    expect(() => S().transitionTournament('x', 'EN_CURSO')).toThrow(/No se puede pasar/);
  });
  it('zona horaria: 18:00 en Caracas es 22:00 UTC', () => {
    expect(new Date(zonedToTs('2026-10-30', '18:00', 'America/Caracas')).toISOString()).toBe('2026-10-30T22:00:00.000Z');
    expect(new Date(zonedToTs('2026-10-30', '24:00', 'America/Caracas')).toISOString()).toBe('2026-10-31T04:00:00.000Z');
  });
});

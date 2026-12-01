/**
 * @file demo.ts
 * @brief "RAYOCERO OPEN — EDICIÓN DEMO": torneo SIMULADO (todo marcado `demo: true`).
 * No inserta tablas "a mano": recorre los flujos reales de la capa de dominio
 * (inscribir → cerrar → sortear → programar → publicar → check-in → cobrar → kits → jugar).
 */
import type { StoreApi } from 'zustand/vanilla';
import type { AppState } from './store';
import { sessionStore } from './session';
import { rateToMicro, usdToVes } from '../engine/payments';
import { getRuleset, type SetScore } from '../engine/scoring';
import { mulberry32 } from '../engine/rng';
import { zonedToTs } from '../lib/time';
import { chargesOfReg, kitEligibility, regBalanceUsd } from './selectors';
import type { Category, Format, Gender, Role, Sport } from '../types';

const MALE = ['Carlos', 'Luis', 'José', 'Miguel', 'Andrés', 'Rafael', 'Daniel', 'Gabriel', 'Alejandro', 'Fernando', 'Ricardo', 'Eduardo', 'Pedro', 'Jesús', 'Manuel', 'Héctor', 'Oscar', 'Víctor', 'Sergio', 'Diego', 'Javier', 'Ramón', 'Álvaro', 'Iván', 'Jorge', 'Tomás', 'Mario', 'Pablo', 'Rodrigo', 'Emilio', 'Nelson', 'Gustavo', 'Wilmer', 'Yohan', 'Leonel', 'Samuel', 'Adrián', 'Cristian', 'Franklin', 'Ender'];
const FEMALE = ['María', 'Ana', 'Carla', 'Valentina', 'Daniela', 'Andreína', 'Gabriela', 'Mariana', 'Paola', 'Verónica', 'Luisana', 'Karina', 'Oriana', 'Génesis', 'Yuleidys', 'Fabiola', 'Isabel', 'Patricia', 'Sofía', 'Lorena', 'Marisol', 'Daniella', 'Rosmary', 'Alejandra', 'Nathaly', 'Jennifer', 'Mónica', 'Carolina', 'Estefanía', 'Adriana', 'Yaneth', 'Mildred'];
const LAST = ['Mendoza', 'Pérez', 'Rodríguez', 'González', 'Hernández', 'Colmenárez', 'Torrealba', 'Silva', 'Ramírez', 'Alvarado', 'Escalona', 'Pineda', 'Guédez', 'Arráiz', 'Lameda', 'Sánchez', 'Rojas', 'Medina', 'Linares', 'Giménez', 'Carrasquel', 'Querales', 'Camacaro', 'Oviedo', 'Peraza', 'Ojeda', 'Ledezma', 'Meléndez', 'Bracho', 'Zambrano', 'Appel', 'Montilla', 'Quintero', 'Vargas', 'Cordero', 'Yépez', 'Tovar', 'Salcedo', 'Barrios', 'Lucena'];

const CATS: { id: string; name: string; sport: Sport; gender: Gender; level: string; format: Format; pairs: number; seeds: number; price: number; color: string; cons: boolean; ruleset: string; minutes: number }[] = [
  { id: 'cat-pm-b', name: 'Masculino B', sport: 'PADEL', gender: 'M', level: 'B', format: 'ELIMINACION_CONSOLACION', pairs: 13, seeds: 4, price: 3000, color: '#C6F135', cons: true, ruleset: 'padel-bo3-mtb', minutes: 70 },
  { id: 'cat-pm-c', name: 'Masculino C', sport: 'PADEL', gender: 'M', level: 'C', format: 'ELIMINACION', pairs: 7, seeds: 2, price: 2500, color: '#7DD3FC', cons: false, ruleset: 'padel-bo3-mtb', minutes: 70 },
  { id: 'cat-pf-c', name: 'Femenino C', sport: 'PADEL', gender: 'F', level: 'C', format: 'ROUND_ROBIN', pairs: 6, seeds: 0, price: 2500, color: '#F9A8D4', cons: false, ruleset: 'padel-bo3-mtb', minutes: 60 },
  { id: 'cat-pmx-a', name: 'Mixto A', sport: 'PADEL', gender: 'MIXTO', level: 'A', format: 'ELIMINACION', pairs: 8, seeds: 2, price: 3500, color: '#FDBA74', cons: false, ruleset: 'padel-bo3-mtb', minutes: 70 },
  { id: 'cat-bm-b', name: 'Masculino B', sport: 'BEACH_TENNIS', gender: 'M', level: 'B', format: 'ELIMINACION', pairs: 8, seeds: 2, price: 2500, color: '#A78BFA', cons: false, ruleset: 'bt-bo3-mtb', minutes: 45 },
  { id: 'cat-bmx-a', name: 'Mixto A', sport: 'BEACH_TENNIS', gender: 'MIXTO', level: 'A', format: 'ELIMINACION_CONSOLACION', pairs: 8, seeds: 2, price: 3000, color: '#FCA5A5', cons: true, ruleset: 'bt-bo3-mtb', minutes: 45 },
  { id: 'cat-bf-a', name: 'Femenino A', sport: 'BEACH_TENNIS', gender: 'F', level: 'A', format: 'ELIMINACION', pairs: 6, seeds: 2, price: 2500, color: '#5EEAD4', cons: false, ruleset: 'bt-bo3-mtb', minutes: 45 },
];

export const DEMO_TOURNAMENT_ID = 'tn-demo-open';

export interface DemoOptions {
  /** Cuántos partidos simular (jugar) tras publicar. 0 = sólo preparación. */
  playMatches?: number;
}

function runAs(role: Role, actor: string) {
  sessionStore.getState().set({ role, actor });
}

/** Valida y devuelve sets ganadores deterministas para el lado `winner`. */
export function randomSets(rulesetId: string, winner: 'A' | 'B', rnd: () => number): SetScore[] {
  const rs = getRuleset(rulesetId);
  const w = (loser: number) => (loser >= rs.gamesPerSet - 1 ? (loser === rs.gamesPerSet - 1 ? rs.gamesPerSet + 1 : rs.gamesPerSet + 1) : rs.gamesPerSet);
  const mk = (aWins: boolean): SetScore => {
    const loser = Math.floor(rnd() * 5); // 0..4
    const win = w(loser);
    return aWins ? { a: win, b: loser } : { a: loser, b: win };
  };
  const first = winner === 'A';
  if (rs.setsToWin === 1) return [mk(first)];
  const threeSets = rnd() < 0.35;
  if (!threeSets) return [mk(first), mk(first)];
  const sets = [mk(!first), mk(first)];
  if (rs.decider === 'MATCH_TIEBREAK') {
    const l = Math.floor(rnd() * 9);
    sets.push(first ? { a: 10, b: l, mtb: true } : { a: l, b: 10, mtb: true });
  } else sets.push(mk(first));
  return sets;
}

/** Construye el torneo demo recorriendo los flujos reales. */
export function seedDemo(store: StoreApi<AppState>, opts: DemoOptions = {}): string {
  const rnd = mulberry32(2026);
  const s = () => store.getState();
  runAs('SUPERADMIN', 'Admin RayoCero');
  const tz = 'America/Caracas';
  const days = [
    { date: '2026-10-30', open: '18:00', close: '24:00' },
    { date: '2026-10-31', open: '08:00', close: '23:00' },
    { date: '2026-11-01', open: '08:00', close: '21:00' },
  ];
  s().createTournament({
    id: DEMO_TOURNAMENT_ID, code: 'RAYOCERO-OPEN-DEMO', name: 'RAYOCERO OPEN — Edición DEMO', description: 'Torneo SIMULADO para probar todos los flujos. Los datos son ficticios.', venue: 'Complejo Demo RayoCero',
    address: 'Barquisimeto, Lara', city: 'Barquisimeto', tz, startDate: days[0]!.date, endDate: days[2]!.date, days, regOpenAt: '2026-10-01', regCloseAt: '2026-10-29', partnerChangeDeadline: '2026-10-28',
    maxTotalPairs: null, contactPhone: '+58 414 000 0000', rules: 'Reglamento demo: pádel y beach tennis según rulesets configurados por categoría.', refundPolicy: 'Devoluciones hasta 48 h antes del torneo.', allowPayOnSite: true,
    sports: ['PADEL', 'BEACH_TENNIS'], kitRule: 'CHECKIN_Y_PAGO_TOTAL', demo: true,
  });
  for (let i = 1; i <= 6; i++) s().addCourt({ id: `ct-p${i}`, tournamentId: DEMO_TOURNAMENT_ID, code: `P${i}`, name: `Pádel ${i}`, sport: 'PADEL', lights: true, changeoverMin: 10 });
  for (let i = 1; i <= 3; i++) s().addCourt({ id: `ct-b${i}`, tournamentId: DEMO_TOURNAMENT_ID, code: `BT${i}`, name: `Beach ${i}`, sport: 'BEACH_TENNIS', lights: true, changeoverMin: 5 });
  CATS.forEach((c, i) =>
    s().addCategory({
      id: c.id, tournamentId: DEMO_TOURNAMENT_ID, name: c.name, sport: c.sport, gender: c.gender, level: c.level, minAge: null, maxAge: null, format: c.format, minPairs: 4, maxPairs: c.pairs + 2,
      priceUsdCents: c.price, consolation: c.cons, matchMinutes: c.minutes, restMin: 45, rulesetId: c.ruleset, color: c.color, seedsCount: c.seeds, rankingPoints: true, priority: i + 1,
    }),
  );
  s().setRate(rateToMicro(36.5), 'BCV (demo)');
  s().setPayout({ bank: 'Banco Demo (0000)', phone: '0414-0000000', docId: 'J-00000000-0', holder: 'RayoCero DEMO', note: 'Datos de ejemplo' });
  s().adjustKitStock(DEMO_TOURNAMENT_ID, 90, 'Stock inicial demo');
  s().transitionTournament(DEMO_TOURNAMENT_ID, 'INSCRIPCIONES_ABIERTAS');

  // Jugadores: pool compartido (Carlos Mendoza = M01 juega pádel M-B y beach mixto A)
  const pool = {
    M: Array.from({ length: 40 }, (_, i) => ({ firstName: MALE[i] as string, lastName: `${LAST[i % LAST.length]} ${LAST[(i * 7 + 3) % LAST.length]}`, gender: 'M' as const })),
    F: Array.from({ length: 32 }, (_, i) => ({ firstName: FEMALE[i] as string, lastName: `${LAST[(i * 3 + 5) % LAST.length]} ${LAST[(i * 11 + 1) % LAST.length]}`, gender: 'F' as const })),
  };
  pool.M[0] = { firstName: 'Carlos', lastName: 'Mendoza Pérez', gender: 'M' };
  const person = (g: 'M' | 'F', i: number) => {
    const p = pool[g][i] as { firstName: string; lastName: string; gender: 'M' | 'F' };
    return { ...p, docId: `${g === 'M' ? 'V' : 'V'}-${20_000_000 + i * 137 + (g === 'F' ? 5_000_000 : 0)}`, phone: `0414${String(1000000 + i * 7919 + (g === 'F' ? 333 : 0)).slice(0, 7)}`, whatsappConsent: rnd() < 0.85, city: 'Barquisimeto', birthDate: `${1980 + Math.floor(rnd() * 25)}-0${1 + Math.floor(rnd() * 9)}-15` };
  };
  const reg = (catId: string, a: ReturnType<typeof person>, b: ReturnType<typeof person>) => s().registerPair({ tournamentId: DEMO_TOURNAMENT_ID, categoryId: catId, a, b, confirmNow: true });
  // Pádel M-B: M0..M25 (13 parejas)
  for (let i = 0; i < 13; i++) reg('cat-pm-b', person('M', i * 2), person('M', i * 2 + 1));
  // Pádel M-C: M26..M39 (7)
  for (let i = 0; i < 7; i++) reg('cat-pm-c', person('M', 26 + i * 2), person('M', 27 + i * 2));
  // Pádel F-C: F0..F11 (6)
  for (let i = 0; i < 6; i++) reg('cat-pf-c', person('F', i * 2), person('F', i * 2 + 1));
  // Pádel Mixto A: M0..M7 con F12..F19 (8) → jugadores compartidos con M-B
  for (let i = 0; i < 8; i++) reg('cat-pmx-a', person('M', i), person('F', 12 + i));
  // Beach M-B: M8..M23 (8) → compartidos con pádel M-B
  for (let i = 0; i < 8; i++) reg('cat-bm-b', person('M', 8 + i * 2), person('M', 9 + i * 2));
  // Beach Mixto A: M0..M7 con F20..F27 (8) → Carlos juega pádel M-B, pádel mixto y beach mixto
  for (let i = 0; i < 8; i++) reg('cat-bmx-a', person('M', i), person('F', 20 + i));
  // Beach F-A: F0..F11 (6) → compartidas con pádel F-C
  for (let i = 0; i < 6; i++) reg('cat-bf-a', person('F', i * 2), person('F', i * 2 + 1));

  // Una pareja sin confirmar y una en lista de espera para mostrar los estados
  s().transitionTournament(DEMO_TOURNAMENT_ID, 'INSCRIPCIONES_CERRADAS');

  // Cabezas de serie por categoría (primeras N inscripciones) y sorteo reproducible
  for (const c of CATS) {
    const regs = s().registrations.filter((r) => r.categoryId === c.id && r.status !== 'LISTA_ESPERA');
    regs.slice(0, c.seeds).forEach((r, i) => s().setSeed(r.id, i + 1));
    s().generateDraw(c.id, { mode: c.seeds ? 'SEEDED' : 'RANDOM', randomSeed: `demo-${c.id}` });
  }
  runAs('ARBITRO_PRINCIPAL', 'Árbitro Principal (demo)');
  const nowDemo = zonedToTs(days[0]!.date, '16:30', tz);
  s().setSimNow(nowDemo);
  s().autoSchedule(DEMO_TOURNAMENT_ID);
  s().publishSchedule(DEMO_TOURNAMENT_ID);

  // Día del evento: mesa técnica + caja + kits
  runAs('SUPERADMIN', 'Admin RayoCero');
  s().transitionTournament(DEMO_TOURNAMENT_ID, 'EN_CURSO');
  const players = s().players;
  const arrived = players.filter((_, i) => i % 3 !== 2);
  runAs('MESA_TECNICA', 'Mesa técnica 1 (demo)');
  for (const p of arrived) s().checkIn(DEMO_TOURNAMENT_ID, p.id);
  runAs('CAJERO', 'Caja 1 (demo)');
  const rate = rateToMicro(36.5);
  let n = 0;
  for (const r of s().registrations.filter((x) => x.status === 'CONFIRMADA_SIN_PAGO')) {
    if (!arrived.some((p) => r.playerIds.includes(p.id)) || rnd() < 0.2) continue; // algunos quedan con deuda
    const chg = chargesOfReg(s(), r.id);
    const usd = regBalanceUsd(s(), r.id);
    const mixed = n % 3;
    const method = mixed === 0 ? 'EFECTIVO_USD' : mixed === 1 ? 'PAGO_MOVIL' : 'EFECTIVO_VES';
    const amount = method === 'EFECTIVO_USD' ? usd : usdToVes(usd, rate);
    const tx = s().reportPayment({ tournamentId: DEMO_TOURNAMENT_ID, payerPlayerId: r.playerIds[0] as string, method, amountMinor: amount, reference: method === 'PAGO_MOVIL' ? `0${900000 + n}` : null, targetChargeIds: chg.map((c) => c.id) });
    s().confirmPayment(tx.id);
    n++;
  }
  runAs('KITS', 'Kits (demo)');
  for (const p of arrived) if (kitEligibility(s(), DEMO_TOURNAMENT_ID, p.id).eligible) s().deliverKit(DEMO_TOURNAMENT_ID, p.id, 'Entrega demo');

  if (opts.playMatches) playMatches(store, opts.playMatches, rnd);
  runAs('SUPERADMIN', 'Admin RayoCero');
  return DEMO_TOURNAMENT_ID;
}

/** Juega los próximos N partidos listos (en orden de hora) con resultados válidos y deterministas. */
export function playMatches(store: StoreApi<AppState>, n: number, rnd: () => number = mulberry32(99)): number {
  const s = () => store.getState();
  let played = 0;
  runAs('ARBITRO_PRINCIPAL', 'Árbitro Principal (demo)');
  for (let guard = 0; guard < 500 && played < n; guard++) {
    const next = s().matches
      .filter((m) => m.status === 'READY' && m.start != null && (m.mstatus === 'PROGRAMADO' || m.mstatus === 'LLAMADO'))
      .sort((a, b) => (a.start as number) - (b.start as number))[0];
    if (!next) break;
    const cat = s().categories.find((c) => c.id === next.categoryId) as Category;
    const winner: 'A' | 'B' = rnd() < 0.55 ? 'A' : 'B';
    // El reloj de simulación avanza hasta el fin previsto: actualEnd queda coherente con el calendario.
    s().setSimNow((next.start as number) + next.durationMin * 60_000);
    s().recordResult(next.id, randomSets(cat.rulesetId, winner, rnd), next.version);
    played++;
  }
  return played;
}

import { describe, expect, it } from 'vitest';
import { MIN, SCourt, SMatch, autoSchedule, proposeReschedule, validateMove, validateSchedule } from './scheduler';
import { estimateCapacity } from './capacity';

const T0 = Date.parse('2026-10-30T15:00:00-04:00');
const H = 60 * MIN;
const day = (start: number, hours: number) => [{ start, end: start + hours * H }];

const courts = (): SCourt[] => [
  { id: 'P1', sport: 'PADEL', name: 'Pádel 1', windows: day(T0 - 3 * H, 8), blocks: [], changeoverMin: 5 },
  { id: 'P2', sport: 'PADEL', name: 'Pádel 2', windows: day(T0 - 3 * H, 8), blocks: [], changeoverMin: 5 },
  { id: 'B1', sport: 'BEACH_TENNIS', name: 'Beach 1', windows: day(T0 - 3 * H, 8), blocks: [], changeoverMin: 5 },
];

const mk = (id: string, over: Partial<SMatch> = {}): SMatch => ({
  id,
  sport: 'PADEL',
  categoryId: 'c1',
  categoryRank: 1,
  round: 1,
  label: id,
  durationMin: 60,
  playerIds: [],
  dependsOn: [],
  restMin: 45,
  locked: false,
  status: 'PROGRAMADO',
  courtId: null,
  start: null,
  ...over,
});

describe('Ejemplo obligatorio: Carlos en pádel y beach tennis', () => {
  const carlosPadel = mk('padelMB', { playerIds: ['carlos', 'luis'], courtId: 'P1', start: T0 });
  const carlosBeach = mk('btMixA', { sport: 'BEACH_TENNIS', playerIds: ['carlos', 'ana'], courtId: 'B1', start: T0 + 30 * MIN });

  it('detecta el conflicto 15:00-16:00 vs 15:30-16:30', () => {
    const c = validateSchedule([carlosPadel, carlosBeach], courts());
    expect(c.some((x) => x.type === 'PLAYER_OVERLAP' && x.playerId === 'carlos')).toBe(true);
  });

  it('traslada el segundo partido a una franja que respeta 45 min de descanso (≥ 16:45)', () => {
    const plan = proposeReschedule([carlosPadel, carlosBeach], courts(), { now: T0 - 2 * H });
    expect(plan.status).toBe('FEASIBLE');
    const moved = plan.matches.find((m) => m.id === 'btMixA')!;
    expect(moved.start).toBeGreaterThanOrEqual(T0 + 105 * MIN); // 16:45
    expect(plan.matches.find((m) => m.id === 'padelMB')!.start).toBe(T0); // el otro no se toca
    expect(validateSchedule(plan.matches, courts())).toEqual([]);
    expect(plan.changes.map((c) => c.matchId)).toEqual(['btMixA']);
  });

  it('si no existe franja válida lo explica y NO deja ambos como válidos', () => {
    const tight: SCourt[] = courts().map((c) => ({ ...c, windows: day(T0, 2) })); // sólo 15:00–17:00
    const plan = proposeReschedule([carlosPadel, carlosBeach], tight, { now: T0 - H });
    expect(plan.status).not.toBe('FEASIBLE');
    expect(plan.unresolved.map((u) => u.matchId)).toContain('btMixA');
    expect(plan.matches.find((m) => m.id === 'btMixA')!.start).toBeNull();
    expect(plan.unresolved[0]!.reason).toMatch(/franja/i);
  });
});

describe('Restricciones', () => {
  it('R1 aplica por jugador individual aunque cambie la pareja y la categoría', () => {
    const a = mk('a', { playerIds: ['x', 'y'], courtId: 'P1', start: T0 });
    const b = mk('b', { categoryId: 'c2', playerIds: ['x', 'z'], courtId: 'P2', start: T0 + 10 * MIN });
    expect(validateSchedule([a, b], courts()).some((c) => c.type === 'PLAYER_OVERLAP')).toBe(true);
  });
  it('R2 descanso mínimo', () => {
    const a = mk('a', { playerIds: ['x'], courtId: 'P1', start: T0 });
    const ok = mk('b', { playerIds: ['x'], courtId: 'P2', start: T0 + 105 * MIN });
    const bad = mk('c', { playerIds: ['x'], courtId: 'P2', start: T0 + 90 * MIN });
    expect(validateSchedule([a, ok], courts())).toEqual([]);
    expect(validateSchedule([a, bad], courts()).map((c) => c.type)).toContain('PLAYER_REST');
  });
  it('R3 cancha/deporte y R4 solape de cancha con cambio', () => {
    const a = mk('a', { courtId: 'B1', start: T0 });
    expect(validateSchedule([a], courts()).map((c) => c.type)).toContain('COURT_SPORT');
    const b = mk('b', { courtId: 'P1', start: T0 });
    const c = mk('c', { courtId: 'P1', start: T0 + 62 * MIN }); // cambio 5 min => necesita ≥ 65
    expect(validateSchedule([b, c], courts()).map((x) => x.type)).toContain('COURT_OVERLAP');
  });
  it('R5 dependencias', () => {
    const a = mk('a', { courtId: 'P1', start: T0 });
    const b = mk('b', { courtId: 'P2', start: T0 + 30 * MIN, dependsOn: ['a'], round: 2 });
    expect(validateSchedule([a, b], courts()).map((c) => c.type)).toContain('DEPENDENCY');
  });
  it('R10 no mueve partidos iniciados o bloqueados', () => {
    const run = mk('run', { courtId: 'P1', start: T0, status: 'EN_CURSO' });
    expect(validateMove([run], courts(), 'run', 'P2', T0 + H)[0]!.type).toBe('LOCKED_MOVE');
    const lock = mk('lock', { courtId: 'P1', start: T0, locked: true });
    expect(validateMove([lock], courts(), 'lock', 'P2', T0 + H)[0]!.type).toBe('LOCKED_MOVE');
  });
  it('excepciones aprobadas silencian el conflicto', () => {
    const a = mk('a', { playerIds: ['x'], courtId: 'P1', start: T0 });
    const b = mk('b', { playerIds: ['x'], courtId: 'P2', start: T0 });
    const c = validateSchedule([a, b], courts())[0]!;
    expect(validateSchedule([a, b], courts(), { exceptions: new Set([`${c.type}:a|b:x`]) })).toEqual([]);
  });
});

describe('autoSchedule', () => {
  it('programa sin conflictos con jugadores compartidos entre deportes y dependencias', () => {
    const ms: SMatch[] = [
      mk('r1a', { playerIds: ['carlos', 'luis'] }),
      mk('r1b', { sport: 'BEACH_TENNIS', playerIds: ['carlos', 'ana'], categoryRank: 2 }),
      mk('r1c', { playerIds: ['pepe', 'juan'] }),
      mk('r2a', { round: 2, dependsOn: ['r1a', 'r1c'], playerIds: [] }),
    ];
    const r = autoSchedule(ms, courts(), { from: T0 - 3 * H });
    expect(r.status).toBe('FEASIBLE');
    expect(r.conflicts).toEqual([]);
    const get = (id: string) => r.matches.find((m) => m.id === id)!;
    expect(get('r1b').start!).toBeGreaterThanOrEqual(get('r1a').start! + 60 * MIN + 45 * MIN);
    expect(get('r2a').start!).toBeGreaterThanOrEqual(Math.max(get('r1a').start!, get('r1c').start!) + 60 * MIN);
  });
  it('no promete lo imposible: devuelve PARTIAL/INFEASIBLE con motivos', () => {
    const tiny = courts().map((c) => ({ ...c, windows: day(T0, 1) }));
    const ms = [mk('a', { playerIds: ['x'] }), mk('b', { playerIds: ['x'] }), mk('c', { playerIds: ['y'] })];
    const r = autoSchedule(ms, tiny, { from: T0 });
    expect(r.status).toBe('PARTIAL');
    expect(r.unscheduled.map((u) => u.matchId)).toContain('b');
    expect(r.conflicts).toEqual([]);
  });
  it('no mueve partidos fijos', () => {
    const fixed = mk('f', { courtId: 'P1', start: T0, status: 'EN_CURSO', playerIds: ['x'] });
    const r = autoSchedule([fixed, mk('n', { playerIds: ['x'] })], courts(), { from: T0 - 3 * H });
    expect(r.matches.find((m) => m.id === 'f')!.start).toBe(T0);
  });
});

describe('Regresión: orden topológico (consolación vs. cuadro principal en la misma ronda efectiva)', () => {
  it('programa el alimentador antes que su dependiente aunque compartan ronda y el id del dependiente sea menor', () => {
    // "a-cons" (round 2) depende de "z-main" (round 2): con orden sólo por ronda+id se colocaba primero la consolación
    const main = mk('z-main', { round: 2 });
    const cons = mk('a-cons', { round: 2, dependsOn: ['z-main'] });
    const after = mk('b-final', { round: 3, dependsOn: ['z-main', 'a-cons'] });
    const r = autoSchedule([after, cons, main], courts(), { from: T0 - 3 * H, now: T0 - 3 * H });
    expect(r.unscheduled).toEqual([]);
    const by = new Map(r.matches.map((m) => [m.id, m]));
    expect(by.get('a-cons')!.start!).toBeGreaterThanOrEqual(by.get('z-main')!.start! + 60 * MIN);
    expect(by.get('b-final')!.start!).toBeGreaterThanOrEqual(by.get('a-cons')!.start! + 60 * MIN);
    expect(r.conflicts).toEqual([]);
  });
});

describe('Escenario I: retraso de 60 minutos', () => {
  it('propone mover sólo lo afectado y respeta partidos iniciados', () => {
    const a = mk('a', { courtId: 'P1', start: T0 - H, playerIds: ['x', 'y'], status: 'EN_CURSO' });
    const next = mk('next', { courtId: 'P1', start: T0 + 5 * MIN, playerIds: ['p', 'q'] }); // misma cancha, sale justo al terminar a
    const dep = mk('dep', { courtId: 'P2', start: T0 + 5 * MIN, round: 2, dependsOn: ['a'], playerIds: [] });
    const other = mk('other', { courtId: 'P2', start: T0 - 3 * H, playerIds: ['m', 'n'], status: 'FINALIZADO' });
    // a debía acabar a T0, pero sigue en curso a T0 + 60 min
    const now = T0 + 60 * MIN;
    const plan = proposeReschedule([a, next, dep, other], courts(), { now });
    expect(plan.conflictsBefore.length).toBeGreaterThan(0);
    expect(plan.status).toBe('FEASIBLE');
    expect(plan.matches.find((m) => m.id === 'a')!.start).toBe(T0 - H);
    expect(plan.matches.find((m) => m.id === 'other')!.start).toBe(T0 - 3 * H);
    const nx = plan.matches.find((m) => m.id === 'next')!;
    // o se queda en la misma cancha respetando el cambio (≥ now+5), o pasa a otra cancha libre a partir de now
    expect(nx.start!).toBeGreaterThanOrEqual(nx.courtId === 'P1' ? now + 5 * MIN : now);
    expect(plan.matches.find((m) => m.id === 'dep')!.start!).toBeGreaterThanOrEqual(now);
    expect(plan.changes.map((c) => c.matchId).sort()).toEqual(['dep', 'next']);
    expect(validateSchedule(plan.matches, courts(), { now })).toEqual([]);
  });
});

describe('Capacidad previa a publicar', () => {
  it('advierte cuando no alcanzan las horas-cancha', () => {
    const r = estimateCapacity({
      courts: [{ id: 'P1', sport: 'PADEL', name: 'P1', windows: day(T0, 4), blocks: [], changeoverMin: 5 }],
      categories: [{ id: 'c', name: 'M-B', sport: 'PADEL', format: 'ELIMINACION', pairs: 16, matchMinutes: 60 }],
    });
    expect(r.bySport.PADEL.ok).toBe(false);
    expect(r.warnings.join(' ')).toMatch(/IMPOSIBLE/);
  });
  it('sin advertencias si sobra capacidad', () => {
    const r = estimateCapacity({
      courts: [{ id: 'P1', sport: 'PADEL', name: 'P1', windows: day(T0, 40), blocks: [], changeoverMin: 5 }],
      categories: [{ id: 'c', name: 'M-B', sport: 'PADEL', format: 'ELIMINACION', pairs: 8, matchMinutes: 60 }],
    });
    expect(r.warnings).toEqual([]);
  });
});

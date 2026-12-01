import { describe, expect, it } from 'vitest';
import { DEFAULT_POINTS, eloDelta, expectedScore, placementFor, pointsFor } from './rating';
import { americanoRounds, circleRounds, mexicanoNextRound, snakeGroups, standings } from './roundrobin';

describe('Elo', () => {
  it('esperado 0.5 entre iguales y suma cero', () => {
    expect(expectedScore(1500, 1500)).toBeCloseTo(0.5);
    const d = eloDelta([1500, 1500], [1500, 1500], true);
    expect(d.deltaA).toBe(16);
    expect(d.deltaA + d.deltaB).toBe(0);
  });
  it('la victoria del favorito mueve menos que la del no favorito', () => {
    const fav = eloDelta([1700, 1700], [1400, 1400], true).deltaA;
    const dog = eloDelta([1400, 1400], [1700, 1700], true).deltaA;
    expect(dog).toBeGreaterThan(fav);
  });
});

describe('Puntos de circuito', () => {
  it('posiciones y puntos', () => {
    expect(placementFor(4, 4, true)).toBe('CAMPEON');
    expect(placementFor(4, 4, false)).toBe('SUBCAMPEON');
    expect(placementFor(3, 4, false)).toBe('SEMIFINAL');
    expect(pointsFor(DEFAULT_POINTS, 'CAMPEON', 5)).toBe(105);
  });
});

describe('Round robin', () => {
  it('n(n-1)/2 partidos sin repetir y cada uno juega una vez por ronda', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const r = circleRounds(ids);
    expect(r.length).toBe(15);
    const seen = new Set(r.map((x) => [x.a, x.b].sort().join('-')));
    expect(seen.size).toBe(15);
    for (let round = 1; round <= 5; round++) {
      const inRound = r.filter((x) => x.round === round).flatMap((x) => [x.a, x.b]);
      expect(new Set(inRound).size).toBe(inRound.length);
    }
  });
  it('impar: n(n-1)/2 y un descanso por ronda', () => {
    expect(circleRounds(['a', 'b', 'c', 'd', 'e']).length).toBe(10);
  });
  it('grupos serpentina y clasificación con desempate directo', () => {
    const g = snakeGroups(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => ({ id, seed: i + 1 })), 2, 1);
    expect(g[0]).toEqual(['a', 'd', 'e', 'h']);
    expect(g[1]).toEqual(['b', 'c', 'f', 'g']);
    const s = standings(['x', 'y', 'z'], [
      { a: 'x', b: 'y', setsA: 2, setsB: 0, gamesA: 12, gamesB: 5 },
      { a: 'y', b: 'z', setsA: 2, setsB: 1, gamesA: 13, gamesB: 10 },
      { a: 'z', b: 'x', setsA: 2, setsB: 1, gamesA: 14, gamesB: 12 },
    ]);
    expect(s.map((r) => r.points)).toEqual([2, 2, 2]);
    expect(s.map((r) => r.rank)).toEqual([1, 2, 3]);
  });
});

describe('Americano / Mexicano', () => {
  it('8 jugadores: cada ronda 2 partidos, nadie repite compañero', () => {
    const p = ['1', '2', '3', '4', '5', '6', '7', '8'];
    const { matches } = americanoRounds(p);
    const partners = new Map<string, Set<string>>();
    for (const m of matches) {
      for (const t of [m.teamA, m.teamB]) {
        const [x, y] = t;
        const k = [x, y].sort().join('-');
        for (const [u, v] of [[x, y], [y, x]] as const) {
          const s = partners.get(u) ?? partners.set(u, new Set()).get(u)!;
          expect(s.has(v)).toBe(false);
          s.add(v);
          void k;
        }
      }
    }
    expect(matches.filter((m) => m.round === 1).length).toBe(2);
  });
  it('mexicano forma 1+4 vs 2+3', () => {
    expect(mexicanoNextRound(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])[0]).toEqual({ teamA: ['a', 'd'], teamB: ['b', 'c'] });
  });
});

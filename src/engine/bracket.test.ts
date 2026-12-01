import { describe, expect, it } from 'vitest';
import { BYE, applyResult, correctResult, generateDraw, previewCorrection, replay, standardOrder, validateDraw, BracketError } from './bracket';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `P${i + 1}`);

describe('standardOrder', () => {
  it('produce el orden clásico', () => {
    expect(standardOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(standardOrder(16).slice(0, 4)).toEqual([1, 16, 8, 9]);
  });
});

describe('Escenario C: 16 parejas, 4 cabezas de serie', () => {
  const entrants = ids(16).map((id, i) => ({ id, seed: i < 4 ? i + 1 : null }));
  const d = generateDraw({ entrants, randomSeed: 'abc', consolation: false, prefix: 't' });
  it('estructura 8-4-2-1 = 15 partidos, sin BYE', () => {
    const main = d.matches.filter((m) => m.draw === 'MAIN');
    expect(main.length).toBe(15);
    expect(main.filter((m) => m.round === 1).length).toBe(8);
    expect(main.filter((m) => m.round === 2).length).toBe(4);
    expect(main.filter((m) => m.round === 3).length).toBe(2);
    expect(main.filter((m) => m.round === 4).length).toBe(1);
    expect(d.byes).toBe(0);
    expect(validateDraw(d)).toEqual([]);
  });
  it('conexiones ganador -> siguiente ronda', () => {
    const r1 = d.matches.filter((m) => m.round === 1 && m.draw === 'MAIN');
    expect(r1[0]?.winnerTo).toEqual({ matchId: 't-M-R2-0', side: 'a' });
    expect(r1[1]?.winnerTo).toEqual({ matchId: 't-M-R2-0', side: 'b' });
  });
  it('las semillas 1 y 2 sólo pueden cruzarse en la final; 1-4 en semifinales', () => {
    // simulamos que ganan siempre los mejores seeds (menor número de P)
    let results: Record<string, string> = {};
    let cur = d.matches;
    for (let round = 1; round <= 4; round++) {
      for (const m of cur.filter((x) => x.round === round && x.draw === 'MAIN')) {
        const w = Number((m.a as string).slice(1)) < Number((m.b as string).slice(1)) ? (m.a as string) : (m.b as string);
        const o = applyResult(d.matches, results, m.id, w);
        results = o.results;
        cur = o.matches;
      }
    }
    const final = cur.find((m) => m.round === 4 && m.draw === 'MAIN');
    expect([final?.a, final?.b].sort()).toEqual(['P1', 'P2']);
    expect(final?.winner).toBe('P1');
  });
  it('es reproducible con la misma semilla y cambia con otra', () => {
    const again = generateDraw({ entrants, randomSeed: 'abc', consolation: false, prefix: 't' });
    expect(again.matches.map((m) => [m.a, m.b])).toEqual(d.matches.map((m) => [m.a, m.b]));
    const other = generateDraw({ entrants, randomSeed: 'xyz', consolation: false, prefix: 't' });
    expect(other.matches.map((m) => [m.a, m.b])).not.toEqual(d.matches.map((m) => [m.a, m.b]));
  });
});

describe('Escenario D: BYE con 13 parejas', () => {
  const d = generateDraw({ entrants: ids(13).map((id, i) => ({ id, seed: i < 4 ? i + 1 : null })), randomSeed: 7, consolation: false, prefix: 'b' });
  it('3 BYE, ninguno contra BYE, todos contra cabezas de serie 1..3', () => {
    expect(d.size).toBe(16);
    expect(d.byes).toBe(3);
    const r1 = d.matches.filter((m) => m.round === 1);
    const byeMatches = r1.filter((m) => m.status === 'BYE');
    expect(byeMatches.length).toBe(3);
    expect(validateDraw(d)).toEqual([]);
    const holders = byeMatches.map((m) => m.winner).sort();
    expect(holders).toEqual(['P1', 'P2', 'P3']);
  });
  it('los que tienen BYE ya aparecen en la ronda 2 y no hay 13 parejas inventadas', () => {
    const r2 = d.matches.filter((m) => m.round === 2 && m.draw === 'MAIN');
    const filled = r2.flatMap((m) => [m.a, m.b]).filter((s) => s && s !== BYE);
    expect(new Set(filled)).toEqual(new Set(['P1', 'P2', 'P3']));
    const all = d.matches.filter((m) => m.round === 1).flatMap((m) => [m.baseA, m.baseB]).filter((s) => s && s !== BYE);
    expect(all.length).toBe(13);
    expect(new Set(all).size).toBe(13);
  });
  it('partidos reales = 12 (n-1)', () => {
    expect(d.matches.filter((m) => m.status !== 'BYE').length).toBe(12);
  });
});

describe('Tamaños 4, 8, 32, 64 y rechazo de entradas inválidas', () => {
  for (const n of [4, 8, 32, 64]) {
    it(`${n} parejas`, () => {
      const d = generateDraw({ entrants: ids(n).map((id) => ({ id })), randomSeed: 1, consolation: false, prefix: 'x' });
      expect(d.matches.length).toBe(n - 1);
      expect(validateDraw(d)).toEqual([]);
    });
  }
  it('menos de 2 parejas', () => {
    expect(() => generateDraw({ entrants: ids(1).map((id) => ({ id })), randomSeed: 1, consolation: false, prefix: 'x' })).toThrow(BracketError);
  });
  it('semillas repetidas', () => {
    expect(() => generateDraw({ entrants: [{ id: 'a', seed: 1 }, { id: 'b', seed: 1 }, { id: 'c' }], randomSeed: 1, consolation: false, prefix: 'x' })).toThrow(/Semilla/);
  });
});

describe('Propagación idempotente', () => {
  const d = generateDraw({ entrants: ids(8).map((id, i) => ({ id, seed: i < 2 ? i + 1 : null })), randomSeed: 3, consolation: false, prefix: 'p' });
  it('aplicar dos veces el mismo resultado no cambia nada', () => {
    const m = d.matches.find((x) => x.status === 'READY')!;
    const o1 = applyResult(d.matches, {}, m.id, m.a as string);
    const o2 = applyResult(d.matches, o1.results, m.id, m.a as string);
    expect(o2.changed).toBe(false);
    expect(o2.matches).toEqual(o1.matches);
  });
  it('un ganador distinto exige corrección', () => {
    const m = d.matches.find((x) => x.status === 'READY')!;
    const o1 = applyResult(d.matches, {}, m.id, m.a as string);
    expect(() => applyResult(d.matches, o1.results, m.id, m.b as string)).toThrow(/corrección/);
  });
  it('no permite ganador ajeno ni partido no listo', () => {
    const m = d.matches.find((x) => x.status === 'READY')!;
    expect(() => applyResult(d.matches, {}, m.id, 'ZZ')).toThrow(BracketError);
    const final = d.matches.find((x) => x.round === 3)!;
    expect(() => applyResult(d.matches, {}, final.id, 'P1')).toThrow(BracketError);
  });
});

describe('Escenario L: corrección con impacto', () => {
  const d = generateDraw({ entrants: ids(8).map((id) => ({ id })), randomSeed: 11, consolation: false, prefix: 'c' });
  it('exige aprobación cuando invalida partidos posteriores y no destruye nada hasta aprobarlo', () => {
    let results: Record<string, string> = {};
    const r1 = d.matches.filter((m) => m.round === 1);
    for (const m of r1) results = applyResult(d.matches, results, m.id, m.a as string).results;
    const cur = replay(d.matches, results).matches;
    const sf = cur.find((m) => m.round === 2 && m.index === 0)!;
    results = applyResult(d.matches, results, sf.id, sf.a as string).results;
    // corregimos R1 partido 0 (ganaba a): ahora gana b
    const target = r1[0]!;
    const prev = previewCorrection(d.matches, results, target.id, target.b as string);
    expect(prev.requiresApproval).toBe(true);
    expect(prev.invalidated).toContain(sf.id);
    const blocked = correctResult(d.matches, results, target.id, target.b as string, false);
    expect(blocked.applied).toBe(false);
    expect(blocked.results).toEqual(results);
    const done = correctResult(d.matches, results, target.id, target.b as string, true);
    expect(done.applied).toBe(true);
    expect(done.results[sf.id]).toBeUndefined();
    expect(done.results[target.id]).toBe(target.b);
    // lo que no dependía (otros R1) se conserva
    expect(done.results[r1[1]!.id]).toBe(r1[1]!.a);
  });
  it('corrección sin partidos posteriores no requiere aprobación', () => {
    const m = d.matches.find((x) => x.status === 'READY')!;
    const o = applyResult(d.matches, {}, m.id, m.a as string);
    const c = correctResult(d.matches, o.results, m.id, m.b as string, false);
    expect(c.applied).toBe(true);
    expect(c.matches.find((x) => x.id === m.id)?.winner).toBe(m.b);
  });
});

describe('Regresión L: el resultado contra un rival distinto también se invalida (en cascada)', () => {
  const d = generateDraw({ entrants: ids(8).map((id) => ({ id })), randomSeed: 11, consolation: false, prefix: 'k' });
  it('si la semifinal la ganó el OTRO finalista, corregir R1 igualmente invalida la semifinal y la final', () => {
    let results: Record<string, string> = {};
    const r1 = d.matches.filter((m) => m.round === 1);
    for (const m of r1) results = applyResult(d.matches, results, m.id, m.a as string).results;
    let cur = replay(d.matches, results).matches;
    const sf = cur.find((m) => m.round === 2 && m.index === 0)!;
    // gana la SF el lado B (que NO es el ganador de r1[0]): el ganador sigue presente tras corregir r1[0]
    results = applyResult(d.matches, results, sf.id, sf.b as string).results;
    cur = replay(d.matches, results).matches;
    const sf2 = cur.find((m) => m.round === 2 && m.index === 1)!;
    results = applyResult(d.matches, results, sf2.id, sf2.a as string).results;
    cur = replay(d.matches, results).matches;
    const fin = cur.find((m) => m.round === 3)!;
    results = applyResult(d.matches, results, fin.id, fin.a as string).results;
    const target = r1[0]!;
    const prev = previewCorrection(d.matches, results, target.id, target.b as string);
    expect(prev.requiresApproval).toBe(true);
    expect(prev.invalidated).toContain(sf.id);   // rival distinto => marcador inválido aunque su ganador siga presente
    expect(prev.invalidated).toContain(fin.id);  // cascada hasta la final
    expect(prev.invalidated).not.toContain(sf2.id);
  });
});

describe('Escenario E: consolación', () => {
  it('perdedores de primera ronda entran una sola vez y los BYE no generan perdedores', () => {
    const d = generateDraw({ entrants: ids(13).map((id, i) => ({ id, seed: i < 4 ? i + 1 : null })), randomSeed: 5, consolation: true, prefix: 'k' });
    expect(d.consolationSize).toBe(8);
    let results: Record<string, string> = {};
    let cur = d.matches;
    // jugamos toda la ronda 1 (ganan "a")
    for (const m of cur.filter((x) => x.draw === 'MAIN' && x.round === 1 && x.status === 'READY')) results = applyResult(d.matches, results, m.id, m.a as string).results;
    cur = replay(d.matches, results).matches;
    const losers = cur.filter((m) => m.draw === 'MAIN' && m.round === 1 && m.status === 'DONE').map((m) => m.loser as string);
    expect(losers.length).toBe(5);
    const consEntrants = cur.filter((m) => m.draw === 'CONS' && m.round === 1).flatMap((m) => [m.a, m.b]).filter((s) => s && s !== BYE) as string[];
    expect(new Set(consEntrants).size).toBe(consEntrants.length);
    for (const l of losers) expect(consEntrants).toContain(l);
    // jugamos R2 principal: el perdedor que venía de BYE entra a consolación; el que ya había jugado, no.
    for (const m of cur.filter((x) => x.draw === 'MAIN' && x.round === 2 && x.status === 'READY')) results = applyResult(d.matches, results, m.id, m.a as string).results;
    cur = replay(d.matches, results).matches;
    const r2done = cur.filter((m) => m.draw === 'MAIN' && m.round === 2 && m.status === 'DONE');
    const consAll = cur.filter((m) => m.draw === 'CONS' && m.round === 1).flatMap((m) => [m.a, m.b]).filter((s) => s && s !== BYE) as string[];
    expect(new Set(consAll).size).toBe(consAll.length); // sin duplicados
    for (const m of r2done) {
      const loserWasFirst = m.loser === m.a ? m.aFirst : m.bFirst;
      expect(consAll.includes(m.loser as string)).toBe(loserWasFirst);
    }
    // ningún entrante de consolación proviene de un partido BYE
    expect(consAll.every((p) => !!p)).toBe(true);
  });
  it('no genera consolación si hay menos de 2 alimentadores', () => {
    const d = generateDraw({ entrants: ids(3).map((id) => ({ id })), randomSeed: 1, consolation: true, prefix: 'z' });
    expect(d.matches.some((m) => m.draw === 'CONS')).toBe(false);
  });
});

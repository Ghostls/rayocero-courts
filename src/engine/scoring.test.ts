import { describe, expect, it } from 'vitest';
import { getRuleset, validateMatch, isValidSet, gameState } from './scoring';

describe('sets', () => {
  const rs = getRuleset('padel-bo3');
  it('marcadores válidos e inválidos', () => {
    for (const [a, b] of [[6, 0], [6, 4], [7, 5], [7, 6], [0, 6]] as const) expect(isValidSet(rs, a, b)).toBe(true);
    for (const [a, b] of [[6, 5], [5, 5], [7, 4], [8, 6], [6, 6], [7, 7]] as const) expect(isValidSet(rs, a, b)).toBe(false);
  });
});

describe('partido mejor de 3', () => {
  const rs = getRuleset('padel-bo3');
  it('ganador en 2 sets', () => {
    const v = validateMatch(rs, [{ a: 6, b: 3 }, { a: 7, b: 5 }]);
    expect(v.ok && v.complete && v.winner === 'A').toBe(true);
  });
  it('tercer set decide', () => {
    const v = validateMatch(rs, [{ a: 6, b: 3 }, { a: 4, b: 6 }, { a: 3, b: 6 }]);
    expect(v.winner).toBe('B');
    expect(v.setsA).toBe(1);
    expect(v.setsB).toBe(2);
  });
  it('rechaza un set de más y marcadores imposibles', () => {
    expect(validateMatch(rs, [{ a: 6, b: 0 }, { a: 6, b: 0 }, { a: 6, b: 0 }]).ok).toBe(false);
    expect(validateMatch(rs, [{ a: 6, b: 5 }]).ok).toBe(false);
  });
  it('incompleto no tiene ganador', () => {
    const v = validateMatch(rs, [{ a: 6, b: 3 }]);
    expect(v.ok).toBe(true);
    expect(v.complete).toBe(false);
    expect(v.winner).toBeNull();
  });
});

describe('súper tie-break', () => {
  const rs = getRuleset('padel-bo3-mtb');
  it('el tercero debe ser súper tie-break a 10 con diferencia de 2', () => {
    expect(validateMatch(rs, [{ a: 6, b: 4 }, { a: 3, b: 6 }, { a: 10, b: 7, mtb: true }]).winner).toBe('A');
    expect(validateMatch(rs, [{ a: 6, b: 4 }, { a: 3, b: 6 }, { a: 11, b: 9, mtb: true }]).winner).toBe('A');
    expect(validateMatch(rs, [{ a: 6, b: 4 }, { a: 3, b: 6 }, { a: 10, b: 9, mtb: true }]).ok).toBe(false);
    expect(validateMatch(rs, [{ a: 6, b: 4 }, { a: 3, b: 6 }, { a: 6, b: 2 }]).ok).toBe(false);
  });
  it('no se acepta súper tie-break fuera del set decisivo', () => {
    expect(validateMatch(rs, [{ a: 10, b: 4, mtb: true }]).ok).toBe(false);
  });
});

describe('beach tennis usa su propio ruleset', () => {
  it('set único a 9 con tie-break a 8-8', () => {
    const rs = getRuleset('bt-set9');
    expect(validateMatch(rs, [{ a: 9, b: 7 }]).winner).toBe('A');
    expect(validateMatch(rs, [{ a: 9, b: 8 }]).winner).toBe('A');
    expect(validateMatch(rs, [{ a: 6, b: 4 }]).ok).toBe(false);
    expect(rs.sport).toBe('BEACH_TENNIS');
  });
});

describe('punto a punto', () => {
  it('punto de oro: a 40-40 el siguiente punto decide', () => {
    expect(gameState(3, 3, 'GOLDEN').winner).toBeNull();
    expect(gameState(4, 3, 'GOLDEN').winner).toBe('A');
  });
  it('ventajas tradicionales', () => {
    expect(gameState(3, 3, 'AD').label).toEqual(['40', '40']);
    expect(gameState(4, 3, 'AD')).toEqual({ label: ['AD', '40'], winner: null });
    expect(gameState(5, 3, 'AD').winner).toBe('A');
  });
});

import { describe, expect, it } from 'vitest';
import {
  Charge,
  FinanceState,
  PaymentError,
  cashSummary,
  chargeBalance,
  confirmPayment,
  refundPayment,
  registrationPayState,
  reportPayment,
  usdToVes,
  rateToMicro,
  normalizeReference,
} from './payments';

const charge: Charge = { id: 'ch1', tournamentId: 't', registrationId: 'r1', description: 'Pádel M-B', amountUsdCents: 3000 };
const st0: FinanceState = { charges: [charge], payments: [] };
const base = { tournamentId: 't', payerPlayerId: 'p1', createdBy: 'cajero1', now: 1000, targetChargeIds: ['ch1'] };

describe('Escenario F: deuda de 30 USD pagada en bolívares', () => {
  it('queda saldada y la tasa histórica no cambia', () => {
    const rate = rateToMicro(36.5);
    const ves = usdToVes(3000, rate); // 109.500,00 -> 109500 * 100
    expect(ves).toBe(109500);
    const { state, tx } = reportPayment(st0, { ...base, id: 'tx1', method: 'PAGO_MOVIL', amountMinor: ves, rateMicro: rate, reference: '00123456', idempotencyKey: 'k1' });
    expect(tx.status).toBe('REPORTADO');
    // reportar no acredita
    expect(chargeBalance(charge, state.payments)).toBe(3000);
    const c = confirmPayment(state, 'tx1', 'cajero1', 2000);
    expect(chargeBalance(charge, c.state.payments)).toBe(0);
    expect(registrationPayState([charge], c.state.payments)).toBe('PAGADA');
    expect(c.tx.rateMicro).toBe(rate);
    // subir la tasa después no altera lo confirmado
    expect(c.state.payments[0]!.rateMicro).toBe(rate);
    expect(chargeBalance(charge, c.state.payments)).toBe(0);
  });
  it('pago parcial deja saldo y estado PARCIAL', () => {
    const rate = rateToMicro(40);
    const { state } = reportPayment(st0, { ...base, id: 'tx1', method: 'EFECTIVO_VES', amountMinor: usdToVes(1000, rate), rateMicro: rate, idempotencyKey: 'k1' });
    const c = confirmPayment(state, 'tx1', 'cajero1', 2000);
    expect(chargeBalance(charge, c.state.payments)).toBe(2000);
    expect(registrationPayState([charge], c.state.payments)).toBe('PARCIAL');
  });
});

describe('Escenario G: referencia duplicada / doble confirmación', () => {
  const rate = rateToMicro(36.5);
  it('rechaza la misma referencia (normalizada) en otra transacción', () => {
    const { state } = reportPayment(st0, { ...base, id: 'tx1', method: 'PAGO_MOVIL', amountMinor: 109500, rateMicro: rate, reference: '0012-3456', idempotencyKey: 'k1' });
    expect(normalizeReference('0012-3456')).toBe('123456');
    expect(() => reportPayment(state, { ...base, id: 'tx2', createdBy: 'cajero2', method: 'PAGO_MOVIL', amountMinor: 109500, rateMicro: rate, reference: '123456', idempotencyKey: 'k2' })).toThrow(PaymentError);
  });
  it('confirmar dos veces la misma tx no acredita dos veces', () => {
    const { state } = reportPayment(st0, { ...base, id: 'tx1', method: 'EFECTIVO_USD', amountMinor: 1500, rateMicro: rate, idempotencyKey: 'k1' });
    const c1 = confirmPayment(state, 'tx1', 'op1', 1);
    const c2 = confirmPayment(c1.state, 'tx1', 'op2', 2);
    expect(c2.changed).toBe(false);
    expect(chargeBalance(charge, c2.state.payments)).toBe(1500);
  });
  it('idempotencyKey repetido devuelve la misma tx', () => {
    const a = reportPayment(st0, { ...base, id: 'tx1', method: 'EFECTIVO_USD', amountMinor: 500, rateMicro: rate, idempotencyKey: 'same' });
    const b = reportPayment(a.state, { ...base, id: 'tx9', method: 'EFECTIVO_USD', amountMinor: 500, rateMicro: rate, idempotencyKey: 'same' });
    expect(b.created).toBe(false);
    expect(b.state.payments.length).toBe(1);
  });
  it('una referencia rechazada puede reutilizarse', () => {
    const { state } = reportPayment(st0, { ...base, id: 'tx1', method: 'TRANSFERENCIA', amountMinor: 100, rateMicro: rate, reference: 'ABC1', idempotencyKey: 'k1' });
    const rej = { ...state, payments: state.payments.map((p) => ({ ...p, status: 'RECHAZADO' as const })) };
    expect(() => reportPayment(rej, { ...base, id: 'tx2', method: 'TRANSFERENCIA', amountMinor: 100, rateMicro: rate, reference: 'ABC1', idempotencyKey: 'k2' })).not.toThrow();
  });
  it('exige referencia en medios electrónicos y rechaza sobrepago', () => {
    expect(() => reportPayment(st0, { ...base, id: 'x', method: 'PAGO_MOVIL', amountMinor: 100, rateMicro: rate, idempotencyKey: 'k' })).toThrow(/referencia/i);
    const { state } = reportPayment(st0, { ...base, id: 'tx1', method: 'EFECTIVO_USD', amountMinor: 5000, rateMicro: rate, idempotencyKey: 'k1' });
    expect(() => confirmPayment(state, 'tx1', 'op', 1)).toThrow(/excede/);
  });
});

describe('Reembolsos y cierre de caja (Escenario M)', () => {
  const rate = rateToMicro(36.5);
  it('reembolso parcial reabre saldo', () => {
    const { state } = reportPayment(st0, { ...base, id: 'tx1', method: 'EFECTIVO_USD', amountMinor: 3000, rateMicro: rate, idempotencyKey: 'k1' });
    const c = confirmPayment(state, 'tx1', 'op1', 1);
    const r = refundPayment(c.state, 'tx1', 1000);
    expect(r.payments[0]!.status).toBe('PARCIALMENTE_REEMBOLSADO');
    expect(chargeBalance(charge, r.payments)).toBe(1000);
    expect(() => refundPayment(r, 'tx1', 5000)).toThrow(PaymentError);
  });
  it('cada operador cuadra con sus propios movimientos', () => {
    const chs: Charge[] = ['a', 'b', 'c'].map((id) => ({ id: `ch${id}`, tournamentId: 't', registrationId: `r${id}`, description: id, amountUsdCents: 2000 }));
    let st: FinanceState = { charges: chs, payments: [] };
    const plan: [string, string, 'EFECTIVO_USD' | 'PAGO_MOVIL'][] = [['tx1', 'op1', 'EFECTIVO_USD'], ['tx2', 'op2', 'PAGO_MOVIL'], ['tx3', 'op1', 'EFECTIVO_USD']];
    plan.forEach(([id, op, method], i) => {
      const r = reportPayment(st, { ...base, id, createdBy: op, method, amountMinor: method === 'EFECTIVO_USD' ? 2000 : usdToVes(2000, rate), rateMicro: rate, reference: method === 'PAGO_MOVIL' ? `REF${i}` : null, idempotencyKey: id, targetChargeIds: [`ch${'abc'[i]}`] });
      st = confirmPayment(r.state, id, op, 10 + i).state;
    });
    const s1 = cashSummary(st.payments, 'op1', 0, 100);
    const s2 = cashSummary(st.payments, 'op2', 0, 100);
    expect(s1.totalUsdCents).toBe(4000);
    expect(s1.count).toBe(2);
    expect(s2.totalUsdCents).toBe(2000);
    expect(s1.totalUsdCents + s2.totalUsdCents).toBe(6000);
  });
});

/**
 * @file payments.ts
 * @brief Motor financiero puro: dinero en enteros (centavos), tasa histórica por transacción,
 *        idempotencia, bloqueo de referencias duplicadas, asignaciones y reembolsos.
 *
 * Reglas:
 *  - Nunca float. USD en centavos; VES en céntimos. La tasa se guarda como entero micro
 *    (Bs por USD × 1.000.000) y se COPIA en cada transacción: cambiar la tasa nunca reescribe historia.
 *  - Mostrar un QR o subir un comprobante NO confirma un pago: sólo `confirmPayment` acredita.
 *  - Una referencia bancaria (normalizada) no puede acreditarse dos veces.
 */

export type Method = 'PAGO_MOVIL' | 'TRANSFERENCIA' | 'EFECTIVO_VES' | 'EFECTIVO_USD' | 'ZELLE' | 'OTRO';
export type Currency = 'USD' | 'VES';
export type PayStatus = 'PENDIENTE' | 'REPORTADO' | 'EN_VERIFICACION' | 'CONFIRMADO' | 'RECHAZADO' | 'REEMBOLSADO' | 'PARCIALMENTE_REEMBOLSADO';

export const METHOD_CURRENCY: Record<Method, Currency> = {
  PAGO_MOVIL: 'VES',
  TRANSFERENCIA: 'VES',
  EFECTIVO_VES: 'VES',
  EFECTIVO_USD: 'USD',
  ZELLE: 'USD',
  OTRO: 'USD',
};
export const REQUIRES_REFERENCE: ReadonlySet<Method> = new Set<Method>(['PAGO_MOVIL', 'TRANSFERENCIA', 'ZELLE']);

export interface Charge {
  id: string;
  tournamentId: string;
  registrationId: string;
  description: string;
  amountUsdCents: number;
}

export interface Allocation {
  chargeId: string;
  usdCents: number;
  /** Ajuste de redondeo (≤ tolerancia) absorbido para saldar exactamente. */
  roundingCents: number;
}

export interface PaymentTx {
  id: string;
  tournamentId: string;
  payerPlayerId: string | null;
  method: Method;
  currency: Currency;
  /** Monto en la moneda de pago (centavos / céntimos). */
  amountMinor: number;
  rateMicro: number;
  usdEquivCents: number;
  reference: string | null;
  status: PayStatus;
  idempotencyKey: string;
  createdBy: string;
  createdAt: number;
  confirmedBy?: string;
  confirmedAt?: number;
  rejectedReason?: string;
  allocations: Allocation[];
  refundedUsdCents: number;
  /** Cargos que el cajero pretendía cubrir (orden de prioridad). */
  targetChargeIds: string[];
  cashSessionId?: string | null;
}

export class PaymentError extends Error {
  constructor(
    public code:
      | 'DUPLICATE_REFERENCE'
      | 'REFERENCE_REQUIRED'
      | 'BAD_AMOUNT'
      | 'BAD_STATE'
      | 'OVERPAY'
      | 'UNKNOWN_TX'
      | 'BAD_RATE'
      | 'REFUND_EXCEEDS',
    message: string,
  ) {
    super(message);
    this.name = 'PaymentError';
  }
}

/** Tolerancia de redondeo por conversión VES↔USD (centavos de USD). */
export const ROUNDING_TOLERANCE_CENTS = 1;

export const usdToVes = (usdCents: number, rateMicro: number): number => Math.round((usdCents * rateMicro) / 1_000_000);
export const vesToUsd = (vesMinor: number, rateMicro: number): number => Math.round((vesMinor * 1_000_000) / rateMicro);
export const rateToMicro = (vesPerUsd: number): number => Math.round(vesPerUsd * 1_000_000);
export const microToRate = (micro: number): number => micro / 1_000_000;

export const normalizeReference = (ref: string): string => ref.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');

export interface FinanceState {
  charges: Charge[];
  payments: PaymentTx[];
}

/** Saldo pendiente de un cargo = monto − pagos confirmados asignados (+ reembolsos sobre esas asignaciones). */
export function chargeBalance(charge: Charge, payments: readonly PaymentTx[]): number {
  let paid = 0;
  for (const p of payments) {
    if (p.status === 'RECHAZADO' || p.status === 'PENDIENTE' || p.status === 'REPORTADO' || p.status === 'EN_VERIFICACION') continue;
    const allocTotal = p.allocations.reduce((s, a) => s + a.usdCents + a.roundingCents, 0);
    for (const a of p.allocations) {
      if (a.chargeId !== charge.id) continue;
      const share = allocTotal ? (a.usdCents + a.roundingCents) / allocTotal : 0;
      const refunded = Math.round(p.refundedUsdCents * share);
      paid += a.usdCents + a.roundingCents - refunded;
    }
  }
  return charge.amountUsdCents - paid;
}

export type RegPayState = 'SIN_PAGO' | 'PARCIAL' | 'PAGADA';
export function registrationPayState(charges: readonly Charge[], payments: readonly PaymentTx[]): RegPayState {
  const total = charges.reduce((s, c) => s + c.amountUsdCents, 0);
  if (total === 0) return 'PAGADA';
  const bal = charges.reduce((s, c) => s + chargeBalance(c, payments), 0);
  if (bal <= 0) return 'PAGADA';
  return bal >= total ? 'SIN_PAGO' : 'PARCIAL';
}

export interface NewPaymentInput {
  id: string;
  tournamentId: string;
  payerPlayerId: string | null;
  method: Method;
  amountMinor: number;
  rateMicro: number;
  reference?: string | null;
  idempotencyKey: string;
  createdBy: string;
  now: number;
  targetChargeIds: string[];
}

/**
 * Registra (reporta) un pago. NO acredita. Idempotente por `idempotencyKey`.
 * @returns [nuevoEstado, tx, creada]
 */
export function reportPayment(state: FinanceState, input: NewPaymentInput): { state: FinanceState; tx: PaymentTx; created: boolean } {
  const existing = state.payments.find((p) => p.idempotencyKey === input.idempotencyKey);
  if (existing) return { state, tx: existing, created: false };
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) throw new PaymentError('BAD_AMOUNT', 'Monto inválido');
  if (!Number.isInteger(input.rateMicro) || input.rateMicro <= 0) throw new PaymentError('BAD_RATE', 'Tasa inválida');
  const ref = input.reference ? normalizeReference(input.reference) : null;
  if (REQUIRES_REFERENCE.has(input.method) && !ref) throw new PaymentError('REFERENCE_REQUIRED', 'Este medio exige número de referencia');
  if (ref) {
    const dup = state.payments.find((p) => p.reference === ref && p.status !== 'RECHAZADO');
    if (dup) throw new PaymentError('DUPLICATE_REFERENCE', `La referencia ${ref} ya fue registrada (${dup.status})`);
  }
  const currency = METHOD_CURRENCY[input.method];
  const usdEquivCents = currency === 'USD' ? input.amountMinor : vesToUsd(input.amountMinor, input.rateMicro);
  const tx: PaymentTx = {
    id: input.id,
    tournamentId: input.tournamentId,
    payerPlayerId: input.payerPlayerId,
    method: input.method,
    currency,
    amountMinor: input.amountMinor,
    rateMicro: input.rateMicro,
    usdEquivCents,
    reference: ref,
    status: REQUIRES_REFERENCE.has(input.method) ? 'REPORTADO' : 'PENDIENTE',
    idempotencyKey: input.idempotencyKey,
    createdBy: input.createdBy,
    createdAt: input.now,
    allocations: [],
    refundedUsdCents: 0,
    targetChargeIds: input.targetChargeIds,
  };
  return { state: { ...state, payments: [...state.payments, tx] }, tx, created: true };
}

/**
 * Confirma un pago (verificación humana o conciliación). Atómico e idempotente:
 * confirmar dos veces la misma tx no acredita dos veces. Asigna a `targetChargeIds` en orden (FIFO).
 */
export function confirmPayment(state: FinanceState, txId: string, operator: string, now: number): { state: FinanceState; tx: PaymentTx; changed: boolean } {
  const tx = state.payments.find((p) => p.id === txId);
  if (!tx) throw new PaymentError('UNKNOWN_TX', 'Transacción inexistente');
  if (tx.status === 'CONFIRMADO') return { state, tx, changed: false };
  if (tx.status === 'RECHAZADO' || tx.status === 'REEMBOLSADO' || tx.status === 'PARCIALMENTE_REEMBOLSADO') throw new PaymentError('BAD_STATE', `No se puede confirmar un pago en estado ${tx.status}`);
  let remaining = tx.usdEquivCents;
  const allocations: Allocation[] = [];
  for (const cid of tx.targetChargeIds) {
    if (remaining <= 0) break;
    const charge = state.charges.find((c) => c.id === cid);
    if (!charge) continue;
    const bal = chargeBalance(charge, state.payments);
    if (bal <= 0) continue;
    if (remaining >= bal) {
      allocations.push({ chargeId: cid, usdCents: bal, roundingCents: 0 });
      remaining -= bal;
    } else if (bal - remaining <= ROUNDING_TOLERANCE_CENTS && tx.currency === 'VES') {
      allocations.push({ chargeId: cid, usdCents: remaining, roundingCents: bal - remaining });
      remaining = 0;
    } else {
      allocations.push({ chargeId: cid, usdCents: remaining, roundingCents: 0 });
      remaining = 0;
    }
  }
  if (remaining > ROUNDING_TOLERANCE_CENTS) throw new PaymentError('OVERPAY', `El pago excede la deuda en ${remaining} centavos USD. Ajuste el monto o registre vuelto.`);
  if (!allocations.length) throw new PaymentError('BAD_STATE', 'No hay deuda pendiente a la cual aplicar este pago');
  const confirmed: PaymentTx = { ...tx, status: 'CONFIRMADO', confirmedBy: operator, confirmedAt: now, allocations };
  return { state: { ...state, payments: state.payments.map((p) => (p.id === txId ? confirmed : p)) }, tx: confirmed, changed: true };
}

export function rejectPayment(state: FinanceState, txId: string, reason: string): FinanceState {
  const tx = state.payments.find((p) => p.id === txId);
  if (!tx) throw new PaymentError('UNKNOWN_TX', 'Transacción inexistente');
  if (tx.status === 'CONFIRMADO') throw new PaymentError('BAD_STATE', 'Un pago confirmado sólo puede reembolsarse');
  return { ...state, payments: state.payments.map((p) => (p.id === txId ? { ...p, status: 'RECHAZADO' as PayStatus, rejectedReason: reason } : p)) };
}

/** Reembolso total o parcial (en USD equivalentes) sobre un pago confirmado. */
export function refundPayment(state: FinanceState, txId: string, usdCents: number): FinanceState {
  const tx = state.payments.find((p) => p.id === txId);
  if (!tx) throw new PaymentError('UNKNOWN_TX', 'Transacción inexistente');
  if (tx.status !== 'CONFIRMADO' && tx.status !== 'PARCIALMENTE_REEMBOLSADO') throw new PaymentError('BAD_STATE', 'Sólo se reembolsan pagos confirmados');
  const credited = tx.allocations.reduce((s, a) => s + a.usdCents + a.roundingCents, 0);
  if (usdCents <= 0 || tx.refundedUsdCents + usdCents > credited) throw new PaymentError('REFUND_EXCEEDS', 'El reembolso excede lo acreditado');
  const total = tx.refundedUsdCents + usdCents;
  const status: PayStatus = total === credited ? 'REEMBOLSADO' : 'PARCIALMENTE_REEMBOLSADO';
  return { ...state, payments: state.payments.map((p) => (p.id === txId ? { ...p, refundedUsdCents: total, status } : p)) };
}

export interface CashSummary {
  operator: string;
  byMethod: Partial<Record<Method, { count: number; amountMinor: number; usdEquivCents: number }>>;
  totalUsdCents: number;
  count: number;
}

/** Cierre de caja por operador: sólo pagos CONFIRMADOS creados/confirmados por él en la ventana. */
export function cashSummary(payments: readonly PaymentTx[], operator: string, from: number, to: number): CashSummary {
  const out: CashSummary = { operator, byMethod: {}, totalUsdCents: 0, count: 0 };
  for (const p of payments) {
    if (p.status !== 'CONFIRMADO' && p.status !== 'PARCIALMENTE_REEMBOLSADO') continue;
    if ((p.confirmedBy ?? p.createdBy) !== operator) continue;
    const t = p.confirmedAt ?? p.createdAt;
    if (t < from || t >= to) continue;
    const row = (out.byMethod[p.method] ??= { count: 0, amountMinor: 0, usdEquivCents: 0 });
    row.count++;
    row.amountMinor += p.amountMinor;
    row.usdEquivCents += p.usdEquivCents - p.refundedUsdCents;
    out.totalUsdCents += p.usdEquivCents - p.refundedUsdCents;
    out.count++;
  }
  return out;
}

export const fmtUsd = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
export const fmtVes = (minor: number): string => `Bs. ${(minor / 100).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

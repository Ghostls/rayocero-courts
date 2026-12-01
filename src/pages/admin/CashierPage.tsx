/**
 * @file CashierPage.tsx
 * @brief RAYOCERO PAY (caja): cobro multimoneda con tasa histórica congelada, QR de pago móvil, verificación de referencias,
 *        reembolsos y cierre de caja por operador. Un QR/comprobante NO acredita: sólo la confirmación de caja.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { Banknote, Check, QrCode, RotateCcw, Smartphone, X } from 'lucide-react';
import { useApp } from '../../data/store';
import { chargesOfReg, currentRateMicro, playerBalanceUsd, playerName, regBalanceUsd, regLabel, regsOfPlayer, uniquePlayers } from '../../data/selectors';
import { useSession, getActor } from '../../data/session';
import { can } from '../../lib/rbac';
import { fmtTime12, fmtDay } from '../../lib/time';
import { cashSummary, METHOD_CURRENCY, REQUIRES_REFERENCE, usdToVes, vesToUsd, type Method } from '../../engine/payments';
import { cx } from '../../lib/util';
import type { Tournament } from '../../types';
import { Card, Chip, Empty, Field, Modal, Stat, Table, attempt, toast, useConfirm, useDebounced } from '../../ui/kit';
import { usd, ves } from '../../ui/shared';
import { Gate, PageHead } from './common';
import { METHOD_LABEL } from './labels';

/** Ventana de caja del operador: desde su último cierre hasta ahora (incluye reloj simulado). */
function cashWindow(ds: ReturnType<typeof useApp.getState>, tid: string, op: string): { from: number; to: number } {
  const last = ds.cashClosures.filter((c) => c.tournamentId === tid && c.operator === op).sort((a, b) => b.to - a.to)[0];
  return { from: last?.to ?? 0, to: Math.max(Date.now(), ds.simNow ?? 0) + 1 };
}

const METHODS: Method[] = ['PAGO_MOVIL', 'TRANSFERENCIA', 'EFECTIVO_VES', 'EFECTIVO_USD', 'ZELLE'];

export default function CashierPage() {
  return <Gate perm="payment.collect">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const role = useSession((s) => s.role);
  const [params] = useSearchParams();
  const [pid, setPid] = useState<string | null>(params.get('player'));
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 150);
  const [method, setMethod] = useState<Method>('PAGO_MOVIL');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [refund, setRefund] = useState<string | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const { ask, node } = useConfirm();
  const rate = currentRateMicro(ds);
  const players = useMemo(() => uniquePlayers(ds, t.id), [ds, t.id]);
  const found = useMemo(() => (dq.trim() ? players.filter((p) => `${p.firstName} ${p.lastName} ${p.docId ?? ''}`.toLowerCase().includes(dq.trim().toLowerCase())).slice(0, 6) : []), [players, dq]);
  const player = ds.players.find((p) => p.id === pid);
  const regs = player ? regsOfPlayer(ds, t.id, player.id).filter((r) => r.status !== 'LISTA_ESPERA') : [];
  const debt = regs.flatMap((r) => chargesOfReg(ds, r.id).map((c) => ({ c, r, bal: Math.max(0, regBalanceUsd(ds, r.id)) }))).filter((x) => x.bal > 0);
  const chosen = debt.filter((x) => sel[x.c.id] !== false);
  const chosenUsd = chosen.reduce((s, x) => s + x.bal, 0);
  const cur = METHOD_CURRENCY[method];
  const suggested = cur === 'USD' ? chosenUsd : usdToVes(chosenUsd, rate);
  const amountMinor = amount === '' ? suggested : Math.round(Number(amount.replace(',', '.')) * 100);
  const usdEq = cur === 'USD' ? amountMinor : rate ? vesToUsd(amountMinor, rate) : 0;
  const me = getActor().actor;
  const mine = ds.payments.filter((p) => p.tournamentId === t.id);
  const pending = mine.filter((p) => p.status === 'REPORTADO');
  const win = cashWindow(ds, t.id, me);
  const today = cashSummary(mine, me, win.from, win.to);
  const canConfirm = can(role, 'payment.confirm');
  const qrData = `RAYOCERO-PAY|${t.code}|${ds.payout.phone}|${ds.payout.bank}|${ds.payout.docId}|${cur === 'VES' ? (amountMinor / 100).toFixed(2) : ''}|REF:${player?.code ?? ''}`;

  const submit = (confirm: boolean) => {
    if (!player) return;
    if (!rate) { toast.err('Configura la tasa de cambio en Ajustes'); return; }
    const r = attempt(() => {
      const tx = ds.reportPayment({ tournamentId: t.id, payerPlayerId: player.id, method, amountMinor, reference: ref || null, targetChargeIds: chosen.map((x) => x.c.id) });
      if (confirm) ds.confirmPayment(tx.id);
      return tx;
    }, confirm ? 'Pago confirmado y acreditado' : 'Pago reportado: pendiente de verificación');
    if (r.ok) { setAmount(''); setRef(''); setSel({}); }
  };

  return (
    <div className="space-y-6">
      <PageHead title="RAYOCERO PAY" sub={<>Tasa vigente: <strong className="text-lime">Bs. {(rate / 1e6).toFixed(2)}</strong> por USD · cada pago guarda su propia tasa</>} actions={canConfirm && <button className="btn-ghost btn-sm" onClick={() => setCloseOpen(true)}>Cierre de caja</button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Mi caja (USD eq.)" value={usd(today.totalUsdCents)} sub={`${today.count} cobros de ${me}`} accent /><Stat label="Por verificar" value={pending.length} /><Stat label="Total torneo" value={usd(mine.filter((p) => p.status === 'CONFIRMADO' || p.status === 'PARCIALMENTE_REEMBOLSADO').reduce((s, p) => s + p.usdEquivCents - p.refundedUsdCents, 0))} /><Stat label="Deuda pendiente" value={usd(players.reduce((s, p) => s + playerBalanceUsd(ds, t.id, p.id), 0))} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <div className="relative"><input className="input !py-3.5" placeholder="Buscar jugador por nombre o cédula…" value={q} onChange={(e) => setQ(e.target.value)} />
            {found.length > 0 && <div className="glass-strong absolute inset-x-0 top-full z-10 mt-2 overflow-hidden !rounded-2xl">{found.map((p) => <button key={p.id} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm hover:bg-white/5" onClick={() => { setPid(p.id); setQ(''); setSel({}); }}><span>{playerName(p)}</span><span className="text-xs text-white/40">{usd(playerBalanceUsd(ds, t.id, p.id))}</span></button>)}</div>}</div>

          {player ? (
            <Card className="space-y-4">
              <div className="flex items-center justify-between"><div><div className="label">Cobrando a</div><div className="h-display text-xl">{playerName(player)}</div></div><button className="btn-ghost btn-sm" onClick={() => setPid(null)}><X size={13} /></button></div>
              {debt.length ? (
                <div className="space-y-2">{debt.map(({ c, r, bal }) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm">
                    <input type="checkbox" className="accent-[#C6F135]" checked={sel[c.id] !== false} onChange={(e) => setSel({ ...sel, [c.id]: e.target.checked })} />
                    <span className="flex-1"><span className="font-semibold">{c.description}</span><span className="block text-xs text-white/50">{regLabel(ds, r.id, true)}</span></span><span className="font-mono">{usd(bal)}</span>
                  </label>))}</div>
              ) : <div className="rounded-2xl bg-ok/10 p-4 text-sm text-ok">Este jugador no tiene saldo pendiente.</div>}

              {debt.length > 0 && (
                <>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{METHODS.map((m) => <button key={m} onClick={() => { setMethod(m); setAmount(''); }} className={cx('rounded-2xl border px-2 py-3 text-xs font-semibold transition', method === m ? 'border-lime bg-lime/10 text-lime' : 'border-white/10 bg-white/5 text-white/70 hover:border-white/30')}>{m.includes('EFECTIVO') ? <Banknote size={16} className="mx-auto mb-1" /> : <Smartphone size={16} className="mx-auto mb-1" />}{METHOD_LABEL[m]}</button>)}</div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={`Monto recibido (${cur === 'USD' ? 'USD' : 'Bs.'})`} hint={`Sugerido: ${cur === 'USD' ? usd(suggested) : ves(suggested)}`}><input className="input font-mono text-lg" inputMode="decimal" value={amount} placeholder={(suggested / 100).toFixed(2)} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} /></Field>
                    <Field label={REQUIRES_REFERENCE.has(method) ? 'Referencia bancaria (obligatoria)' : 'Referencia (opcional)'} hint="Se normaliza: ceros a la izquierda y símbolos no cuentan."><input className="input font-mono" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
                  </div>
                  <div className="flex items-center justify-between rounded-2xl bg-white/5 px-4 py-3 text-sm"><span className="text-white/60">Equivale a</span><span><strong className="text-lime">{usd(usdEq)}</strong> de {usd(chosenUsd)} {cur === 'VES' && <span className="text-white/40">· a Bs. {(rate / 1e6).toFixed(2)}</span>}</span></div>
                  <div className="flex flex-wrap gap-2">
                    {canConfirm && <button className="btn-lime" disabled={amountMinor <= 0 || !chosen.length} onClick={() => submit(true)}><Check size={15} />Cobrar y confirmar</button>}
                    <button className="btn-ghost" disabled={amountMinor <= 0 || !chosen.length} onClick={() => submit(false)}>Sólo reportar (verificar luego)</button>
                  </div>
                </>
              )}
            </Card>
          ) : <Empty icon={<QrCode />} title="Elige un jugador para cobrar" hint="También puedes llegar aquí desde Mesa técnica con el botón “Cobrar”." />}
        </div>

        <div className="space-y-4">
          <Card className="space-y-3 text-center">
            <div className="label">QR de pago móvil / transferencia</div>
            <div className="mx-auto w-fit rounded-3xl bg-paper p-3"><QRCodeSVG value={qrData} size={150} bgColor="#F4F4F0" fgColor="#0A0A0A" /></div>
            <div className="text-xs text-white/50">{ds.payout.bank || 'Configura los datos de cobro en Ajustes'} · {ds.payout.phone}</div>
            <p className="rounded-xl bg-warn/10 p-2 text-[11px] text-warn">El QR sólo transporta los datos del cobro. El pago se acredita cuando caja verifica la referencia. NFC y validación bancaria automática: pendientes de integración (ver PENDIENTES).</p>
          </Card>
        </div>
      </div>

      {pending.length > 0 && (
        <section className="space-y-3"><h2 className="h-display text-lg">Por verificar</h2>
          <Table head={['Hora', 'Jugador', 'Método', 'Referencia', 'Monto', 'Operador', '']}>
            {pending.map((p) => (
              <tr key={p.id}><td>{fmtTime12(p.createdAt, t.tz)}</td><td>{playerName(ds.players.find((x) => x.id === p.payerPlayerId))}</td><td>{METHOD_LABEL[p.method]}</td><td className="font-mono text-xs">{p.reference ?? '—'}</td><td>{p.currency === 'USD' ? usd(p.amountMinor) : ves(p.amountMinor)}</td><td className="text-xs text-white/50">{p.createdBy}</td>
                <td className="space-x-2 text-right">{canConfirm && <><button className="btn-lime btn-sm" onClick={() => attempt(() => ds.confirmPayment(p.id), 'Pago confirmado')}>Confirmar</button><button className="btn-danger btn-sm" onClick={() => ask('Rechazar pago', 'El pago no se acredita y queda registrado como rechazado.', () => attempt(() => ds.rejectPayment(p.id, 'Referencia no verificada'), 'Pago rechazado'), true)}>Rechazar</button></>}</td></tr>
            ))}
          </Table></section>
      )}

      <section className="space-y-3"><h2 className="h-display text-lg">Movimientos</h2>
        <Table head={['Hora', 'Jugador', 'Método', 'Monto', 'Tasa', 'USD eq.', 'Estado', '']}>
          {mine.filter((p) => p.status !== 'REPORTADO').sort((a, b) => b.createdAt - a.createdAt).slice(0, 40).map((p) => (
            <tr key={p.id}><td className="whitespace-nowrap">{fmtDay(p.createdAt, t.tz)} {fmtTime12(p.createdAt, t.tz)}</td><td>{playerName(ds.players.find((x) => x.id === p.payerPlayerId))}</td><td>{METHOD_LABEL[p.method]}</td><td>{p.currency === 'USD' ? usd(p.amountMinor) : ves(p.amountMinor)}</td><td className="font-mono text-xs">{(p.rateMicro / 1e6).toFixed(2)}</td><td>{usd(p.usdEquivCents)}</td>
              <td><Chip tone={p.status === 'CONFIRMADO' ? 'ok' : p.status === 'RECHAZADO' ? 'bad' : 'warn'}>{p.status.replace('_', ' ').toLowerCase()}</Chip></td>
              <td className="text-right">{can(role, 'payment.refund') && p.status === 'CONFIRMADO' && <button className="btn-ghost btn-sm" onClick={() => setRefund(p.id)}><RotateCcw size={12} /></button>}</td></tr>
          ))}
        </Table></section>

      <Refund id={refund} onClose={() => setRefund(null)} />
      <Close open={closeOpen} onClose={() => setCloseOpen(false)} t={t} />
      {node}
    </div>
  );
}

function Refund({ id, onClose }: { id: string | null; onClose: () => void }) {
  const ds = useApp();
  const p = ds.payments.find((x) => x.id === id);
  const [v, setV] = useState('');
  if (!p) return null;
  const max = p.usdEquivCents - p.refundedUsdCents;
  return (
    <Modal open onClose={onClose} title="Reembolso">
      <div className="space-y-3"><p className="text-sm text-white/60">Máximo reembolsable: <strong>{usd(max)}</strong>. Se descuenta de lo acreditado y reabre el saldo.</p>
        <Field label="Monto (USD)"><input className="input" inputMode="decimal" value={v} placeholder={(max / 100).toFixed(2)} onChange={(e) => setV(e.target.value)} /></Field>
        <button className="btn-danger w-full" onClick={() => { if (attempt(() => ds.refund(p.id, v ? Math.round(Number(v.replace(',', '.')) * 100) : max), 'Reembolso registrado').ok) onClose(); }}>Reembolsar</button></div>
    </Modal>
  );
}

function Close({ open, onClose, t }: { open: boolean; onClose: () => void; t: Tournament }) {
  const ds = useApp();
  const me = getActor().actor;
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const win = cashWindow(ds, t.id, me);
  const sum = cashSummary(ds.payments.filter((p) => p.tournamentId === t.id), me, win.from, win.to);
  const prev = ds.cashClosures.filter((c) => c.tournamentId === t.id).slice(-5).reverse();
  const diff = counted === '' ? null : Math.round(Number(counted.replace(',', '.')) * 100) - sum.totalUsdCents;
  return (
    <Modal open={open} onClose={onClose} title={`Cierre de caja · ${me}`} wide>
      <div className="space-y-4">
        <Table head={['Método', 'Cobros', 'Recibido', 'USD eq.']}>{Object.entries(sum.byMethod).map(([m, r]) => <tr key={m}><td>{METHOD_LABEL[m as Method]}</td><td>{r.count}</td><td>{METHOD_CURRENCY[m as Method] === 'USD' ? usd(r.amountMinor) : ves(r.amountMinor)}</td><td>{usd(r.usdEquivCents)}</td></tr>)}</Table>
        <div className="flex items-center justify-between text-sm"><span className="text-white/60">Esperado (USD eq.)</span><strong className="text-lime">{usd(sum.totalUsdCents)}</strong></div>
        <Field label="Contado en caja (USD eq.)"><input className="input font-mono" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
        {diff !== null && <div className={cx('rounded-xl px-3 py-2 text-sm', diff === 0 ? 'bg-ok/10 text-ok' : 'bg-bad/10 text-bad')}>{diff === 0 ? 'Cuadra exacto.' : `Diferencia ${diff > 0 ? '+' : ''}${usd(diff)}`}</div>}
        <Field label="Nota"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn-lime w-full" disabled={counted === ''} onClick={() => { if (attempt(() => ds.closeCash(t.id, me, win.from, win.to, Math.round(Number(counted.replace(',', '.')) * 100), note), 'Caja cerrada y auditada').ok) onClose(); }}>Cerrar caja</button>
        {prev.length > 0 && <div className="space-y-1 text-xs text-white/50">{prev.map((c) => <div key={c.id}>{c.operator} · esperado {usd(c.expectedUsdCents)} · contado {usd(c.countedUsdCents)} · dif {usd(c.diffUsdCents)}</div>)}</div>}
      </div>
    </Modal>
  );
}

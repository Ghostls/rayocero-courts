/**
 * @file ReportsPage.tsx
 * @brief Reportes y exportaciones CSV (inscripciones, caja, partidos, asistencia, kits, auditoría). Imprimible.
 */
import { Download, Printer } from 'lucide-react';
import { useApp } from '../../data/store';
import { activeRegs, chargesOfReg, playerName, regBalanceUsd, regLabel, tournamentProgress, uniquePlayers } from '../../data/selectors';
import { downloadText, toCsv } from '../../lib/util';
import { fmtDay, fmtTime12 } from '../../lib/time';
import { SPORT_LABEL, type Tournament } from '../../types';
import { Card, Stat, Table } from '../../ui/kit';
import { usd } from '../../ui/shared';
import { Gate, PageHead } from './common';
import { METHOD_LABEL, REG_LABEL } from './labels';

export default function ReportsPage() {
  return <Gate perm="report.view">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const p = tournamentProgress(ds, t.id);
  const confirmed = ds.payments.filter((x) => x.tournamentId === t.id && (x.status === 'CONFIRMADO' || x.status === 'PARCIALMENTE_REEMBOLSADO'));
  const byMethod = new Map<string, { n: number; usd: number }>();
  for (const x of confirmed) { const r = byMethod.get(x.method) ?? { n: 0, usd: 0 }; r.n++; r.usd += x.usdEquivCents - x.refundedUsdCents; byMethod.set(x.method, r); }
  const revenue = confirmed.reduce((s, x) => s + x.usdEquivCents - x.refundedUsdCents, 0);
  const billed = ds.charges.filter((c) => c.tournamentId === t.id).reduce((s, c) => s + c.amountUsdCents, 0);
  const players = uniquePlayers(ds, t.id);
  const save = (name: string, rows: (string | number | null | undefined)[][]) => downloadText(`${name}-${t.code}.csv`, toCsv(rows));
  const exportRegs = () => save('inscripciones', [['Código', 'Categoría', 'Deporte', 'Pareja', 'Estado', 'Cargo USD', 'Saldo USD'], ...activeRegs(ds, t.id).map((r) => { const c = ds.categories.find((x) => x.id === r.categoryId); return [r.code, c?.name, c && SPORT_LABEL[c.sport], regLabel(ds, r.id, false), REG_LABEL[r.status], (chargesOfReg(ds, r.id).reduce((s, x) => s + x.amountUsdCents, 0) / 100).toFixed(2), (regBalanceUsd(ds, r.id) / 100).toFixed(2)]; })]);
  const exportCash = () => save('caja', [['Fecha', 'Hora', 'Jugador', 'Método', 'Monto', 'Moneda', 'Tasa', 'USD eq.', 'Referencia', 'Estado', 'Operador'], ...ds.payments.filter((x) => x.tournamentId === t.id).map((x) => [fmtDay(x.createdAt, t.tz), fmtTime12(x.createdAt, t.tz), playerName(ds.players.find((q) => q.id === x.payerPlayerId)), METHOD_LABEL[x.method], (x.amountMinor / 100).toFixed(2), x.currency, (x.rateMicro / 1e6).toFixed(2), (x.usdEquivCents / 100).toFixed(2), x.reference, x.status, x.createdBy])]);
  const exportMatches = () => save('partidos', [['#', 'Categoría', 'Ronda', 'Pareja A', 'Pareja B', 'Cancha', 'Hora', 'Estado', 'Marcador'], ...ds.matches.filter((m) => m.tournamentId === t.id && m.status !== 'BYE').sort((a, b) => a.number - b.number).map((m) => [m.number, ds.categories.find((c) => c.id === m.categoryId)?.name, m.roundName, regLabel(ds, m.a, false), regLabel(ds, m.b, false), ds.courts.find((c) => c.id === m.courtId)?.code, m.start ? `${fmtDay(m.start, t.tz)} ${fmtTime12(m.start, t.tz)}` : '', m.mstatus, m.sets.map((s) => `${s.a}-${s.b}`).join(' ')])]);
  const exportAttendance = () => save('asistencia', [['Jugador', 'Documento', 'Llegó', 'Hora llegada', 'Kit'], ...players.map((q) => { const c = ds.checkins.find((x) => x.tournamentId === t.id && x.playerId === q.id); return [playerName(q), q.docId, c ? 'Sí' : 'No', c ? fmtTime12(c.at, t.tz) : '', ds.kitDeliveries.some((k) => k.playerId === q.id && k.tournamentId === t.id && !k.reversedAt) ? 'Entregado' : 'No']; })]);
  const exportAudit = () => save('auditoria', [['Fecha', 'Hora', 'Rol', 'Actor', 'Acción', 'Entidad', 'Id', 'Detalle'], ...ds.audit.map((a) => [fmtDay(a.at, t.tz), fmtTime12(a.at, t.tz), a.role, a.actor, a.action, a.entity, a.entityId, a.detail])]);
  return (
    <div className="space-y-6">
      <PageHead title="Reportes" actions={<button className="btn-ghost btn-sm" onClick={() => window.print()}><Printer size={14} />Imprimir</button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Recaudado" value={usd(revenue)} accent /><Stat label="Facturado" value={usd(billed)} sub={`${billed ? Math.round((revenue / billed) * 100) : 0}% cobrado`} /><Stat label="Jugadores únicos" value={players.length} sub={`${ds.checkins.filter((c) => c.tournamentId === t.id).length} llegaron`} /><Stat label="Partidos" value={`${p.done}/${p.total}`} sub={`${p.late} atrasados`} /></div>
      <Card className="space-y-3 no-print"><div className="label">Exportaciones</div><div className="flex flex-wrap gap-2">{[['Inscripciones', exportRegs], ['Caja', exportCash], ['Partidos', exportMatches], ['Asistencia y kits', exportAttendance], ['Auditoría', exportAudit]].map(([l, f]) => <button key={l as string} className="btn-ghost btn-sm" onClick={f as () => void}><Download size={13} />{l as string}</button>)}</div></Card>
      <section className="space-y-3"><h2 className="h-display text-lg">Ingresos por método</h2><Table head={['Método', 'Cobros', 'USD equivalente']}>{[...byMethod.entries()].map(([m, r]) => <tr key={m}><td>{METHOD_LABEL[m as keyof typeof METHOD_LABEL]}</td><td>{r.n}</td><td>{usd(r.usd)}</td></tr>)}</Table></section>
      <section className="space-y-3"><h2 className="h-display text-lg">Por categoría</h2><Table head={['Categoría', 'Parejas', 'Facturado', 'Cobrado']}>{ds.categories.filter((c) => c.tournamentId === t.id).map((c) => { const regs = activeRegs(ds, t.id).filter((r) => r.categoryId === c.id && r.status !== 'LISTA_ESPERA'); const bill = regs.reduce((s, r) => s + chargesOfReg(ds, r.id).reduce((a, x) => a + x.amountUsdCents, 0), 0); const owed = regs.reduce((s, r) => s + regBalanceUsd(ds, r.id), 0); return <tr key={c.id}><td>{SPORT_LABEL[c.sport]} · {c.name}</td><td>{regs.length}</td><td>{usd(bill)}</td><td>{usd(bill - owed)}</td></tr>; })}</Table></section>
    </div>
  );
}

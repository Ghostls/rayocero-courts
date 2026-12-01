/**
 * @file KitsPage.tsx
 * @brief Welcome kit: inventario con ajustes auditados, cola de entrega (llegaron y son elegibles), entrega única por persona y reversa con motivo.
 */
import { useState } from 'react';
import { Gift, Minus, Plus, Undo2 } from 'lucide-react';
import { useApp } from '../../data/store';
import { kitDeliveredFor, kitEligibility, kitStockState, playerName, uniquePlayers } from '../../data/selectors';
import { useSession } from '../../data/session';
import { can } from '../../lib/rbac';
import { fmtDay, fmtTime12 } from '../../lib/time';
import type { Tournament } from '../../types';
import { Card, Chip, Empty, Field, Modal, Progress, Stat, Table, attempt } from '../../ui/kit';
import { Gate, PageHead } from './common';

export default function KitsPage() {
  return <Gate perm="kit.deliver">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const role = useSession((s) => s.role);
  const st = kitStockState(ds, t.id);
  const [adj, setAdj] = useState(false);
  const [delta, setDelta] = useState('10');
  const [reason, setReason] = useState('Reposición');
  const [rev, setRev] = useState<string | null>(null);
  const [rreason, setRreason] = useState('');
  const players = uniquePlayers(ds, t.id);
  const queue = players.filter((p) => !kitDeliveredFor(ds, t.id, p.id) && kitEligibility(ds, t.id, p.id).eligible);
  const blocked = players.filter((p) => !kitDeliveredFor(ds, t.id, p.id) && ds.checkins.some((c) => c.tournamentId === t.id && c.playerId === p.id) && !kitEligibility(ds, t.id, p.id).eligible);
  const deliveries = ds.kitDeliveries.filter((k) => k.tournamentId === t.id).sort((a, b) => b.at - a.at);
  return (
    <div className="space-y-6">
      <PageHead title="Welcome kit" sub={`Regla: ${t.kitRule === 'SOLO_CHECKIN' ? 'sólo llegada' : t.kitRule === 'CHECKIN_Y_ALGUN_PAGO' ? 'llegada + algún pago' : 'llegada + pago total'} · un kit por persona aunque juegue varias categorías`} actions={can(role, 'kit.stock') && <button className="btn-ghost btn-sm" onClick={() => setAdj(true)}>Ajustar stock</button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Stock total" value={st.total} /><Stat label="Entregados" value={st.delivered} accent /><Stat label="Disponibles" value={st.available} sub={<Progress pct={st.total ? (st.delivered / st.total) * 100 : 0} />} /><Stat label="Listos para entregar" value={queue.length} /></div>
      {st.available < queue.length && <div className="rounded-2xl border border-warn/30 bg-warn/10 p-3 text-sm text-warn">Hay más jugadores elegibles ({queue.length}) que kits disponibles ({st.available}).</div>}
      <section className="space-y-3"><h2 className="h-display text-lg">Cola de entrega</h2>
        {queue.length ? <div className="grid gap-2 md:grid-cols-2">{queue.map((p) => <div key={p.id} className="glass flex items-center justify-between !rounded-2xl px-4 py-3"><div><div className="font-semibold">{playerName(p)}</div><div className="text-xs text-white/40">{p.docId}</div></div><button className="btn-lime btn-sm" onClick={() => attempt(() => ds.deliverKit(t.id, p.id), `Kit entregado a ${p.firstName}`)}><Gift size={13} />Entregar</button></div>)}</div> : <Empty title="Nadie en cola" hint="Aparecen aquí quienes ya llegaron y cumplen la regla de pago." />}
      </section>
      {blocked.length > 0 && <section className="space-y-3"><h2 className="h-display text-lg">Llegaron pero no son elegibles</h2><div className="flex flex-wrap gap-2">{blocked.map((p) => <Chip key={p.id} tone="warn">{playerName(p)} · {kitEligibility(ds, t.id, p.id).reason}</Chip>)}</div></section>}
      <section className="space-y-3"><h2 className="h-display text-lg">Entregas</h2>
        <Table head={['Hora', 'Jugador', 'Entregó', 'Estado', '']}>{deliveries.slice(0, 60).map((k) => (
          <tr key={k.id}><td className="whitespace-nowrap">{fmtDay(k.at, t.tz)} {fmtTime12(k.at, t.tz)}</td><td>{playerName(ds.players.find((p) => p.id === k.playerId))}</td><td className="text-xs text-white/50">{k.by}</td><td>{k.reversedAt ? <Chip tone="bad">Reversada</Chip> : <Chip tone="ok">Entregado</Chip>}</td>
            <td className="text-right">{!k.reversedAt && can(role, 'kit.stock') && <button className="btn-ghost btn-sm" onClick={() => setRev(k.id)}><Undo2 size={12} /></button>}</td></tr>))}</Table></section>
      <Modal open={adj} onClose={() => setAdj(false)} title="Ajuste de inventario">
        <div className="space-y-3"><Field label="Cantidad (negativa para restar)" group><div className="flex gap-2"><button className="btn-ghost !p-3" onClick={() => setDelta(String(Number(delta) - 1))}><Minus size={14} /></button><input className="input text-center font-mono" value={delta} onChange={(e) => setDelta(e.target.value.replace(/[^\d-]/g, ''))} /><button className="btn-ghost !p-3" onClick={() => setDelta(String(Number(delta) + 1))}><Plus size={14} /></button></div></Field>
          <Field label="Motivo"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <button className="btn-lime w-full" onClick={() => { if (attempt(() => ds.adjustKitStock(t.id, Number(delta), reason), 'Inventario ajustado').ok) setAdj(false); }}>Aplicar</button></div>
      </Modal>
      <Modal open={!!rev} onClose={() => setRev(null)} title="Reversar entrega">
        <div className="space-y-3"><p className="text-sm text-white/60">Devuelve el kit al inventario y reabre la entrega. Queda en auditoría.</p><Field label="Motivo (obligatorio)"><input className="input" value={rreason} onChange={(e) => setRreason(e.target.value)} /></Field>
          <button className="btn-danger w-full" disabled={rreason.trim().length < 3} onClick={() => { if (rev && attempt(() => ds.reverseKit(rev, rreason.trim()), 'Entrega reversada').ok) { setRev(null); setRreason(''); } }}>Reversar</button></div>
      </Modal>
    </div>
  );
}

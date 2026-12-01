/**
 * @file Registrations.tsx
 * @brief Gestión de parejas: filtros, alta en mesa (confirmada al instante), cancelación, cabezas de serie, lista de espera y jugadores en varias categorías.
 */
import { useMemo, useState } from 'react';
import { Plus, Search, UserMinus } from 'lucide-react';
import { useApp, type PlayerInput } from '../../data/store';
import { activeRegs, chargesOfReg, regBalanceUsd, regLabel, regPayState, uniquePlayers } from '../../data/selectors';
import { toCsv, downloadText } from '../../lib/util';
import { SPORT_LABEL, GENDER_LABEL, type Tournament } from '../../types';
import { Card, Chip, Empty, Field, Modal, Stat, Table, attempt, useConfirm, useDebounced } from '../../ui/kit';
import { usd } from '../../ui/shared';
import { Gate, PageHead } from './common';
import { REG_LABEL, REG_TONE } from './labels';

const blank = (): PlayerInput => ({ firstName: '', lastName: '', docId: '', phone: '', gender: null, whatsappConsent: false });

export default function Registrations() {
  return <Gate perm="registration.manage">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ categoryId: '', a: blank(), b: blank(), solo: false });
  const { ask, node } = useConfirm();
  const cats = ds.categories.filter((c) => c.tournamentId === t.id).sort((a, b) => a.priority - b.priority);
  const all = ds.registrations.filter((r) => r.tournamentId === t.id);
  const rows = useMemo(() => {
    const nq = dq.trim().toLowerCase();
    return all.filter((r) => (!cat || r.categoryId === cat) && (!status || r.status === status) && (!nq || regLabel(ds, r.id, false).toLowerCase().includes(nq) || r.code.toLowerCase().includes(nq)));
  }, [all, ds, cat, status, dq]);
  const uniq = uniquePlayers(ds, t.id);
  const multi = uniq.filter((p) => activeRegs(ds, t.id).filter((r) => r.playerIds.includes(p.id)).length > 1).length;
  const drawn = (categoryId: string) => ds.draws.some((d) => d.categoryId === categoryId && d.active);
  const seeking = ds.registrations.filter((r) => r.tournamentId === t.id && r.status === 'PENDIENTE_PAREJA');

  const submit = () => {
    const r = attempt(() => ds.registerPair({ tournamentId: t.id, categoryId: form.categoryId, a: form.a, b: form.solo ? null : form.b, confirmNow: true }));
    if (r.ok) { setOpen(false); setForm({ categoryId: form.categoryId, a: blank(), b: blank(), solo: false }); }
    return r;
  };
  const exportCsv = () => downloadText(`inscripciones-${t.code}.csv`, toCsv([['Código', 'Categoría', 'Pareja', 'Estado', 'Seed', 'Cargo USD', 'Saldo USD'], ...rows.map((r) => [r.code, ds.categories.find((c) => c.id === r.categoryId)?.name ?? '', regLabel(ds, r.id, false), REG_LABEL[r.status], r.seed ?? '', (chargesOfReg(ds, r.id).reduce((s, c) => s + c.amountUsdCents, 0) / 100).toFixed(2), (regBalanceUsd(ds, r.id) / 100).toFixed(2)])]));

  const PF = ({ k, title }: { k: 'a' | 'b'; title: string }) => (
    <div className="space-y-2"><div className="label">{title}</div>
      <div className="grid grid-cols-2 gap-2">
        <input className="input" placeholder="Nombre" value={form[k].firstName ?? ''} onChange={(e) => setForm({ ...form, [k]: { ...form[k], firstName: e.target.value } })} />
        <input className="input" placeholder="Apellido" value={form[k].lastName ?? ''} onChange={(e) => setForm({ ...form, [k]: { ...form[k], lastName: e.target.value } })} />
        <input className="input" placeholder="Cédula" value={form[k].docId ?? ''} onChange={(e) => setForm({ ...form, [k]: { ...form[k], docId: e.target.value } })} />
        <input className="input" placeholder="Teléfono" value={form[k].phone ?? ''} onChange={(e) => setForm({ ...form, [k]: { ...form[k], phone: e.target.value } })} />
        <select className="input" value={form[k].gender ?? ''} onChange={(e) => setForm({ ...form, [k]: { ...form[k], gender: (e.target.value || null) as 'M' | 'F' | null } })}><option value="">Género…</option><option value="M">Hombre</option><option value="F">Mujer</option></select>
        <label className="flex items-center gap-2 text-xs text-white/70"><input type="checkbox" className="accent-[#C6F135]" checked={!!form[k].whatsappConsent} onChange={(e) => setForm({ ...form, [k]: { ...form[k], whatsappConsent: e.target.checked } })} />Acepta WhatsApp</label>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHead title="Parejas e inscripciones" actions={<><button className="btn-ghost btn-sm" onClick={exportCsv}>Exportar CSV</button><button className="btn-lime btn-sm" onClick={() => { setForm({ ...form, categoryId: cat || cats[0]?.id || '' }); setOpen(true); }}><Plus size={14} />Inscribir en mesa</button></>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Parejas activas" value={activeRegs(ds, t.id).length} accent /><Stat label="Jugadores únicos" value={uniq.length} /><Stat label="En 2+ categorías" value={multi} /><Stat label="Lista de espera" value={all.filter((r) => r.status === 'LISTA_ESPERA').length} />
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-[220px] flex-1"><Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" /><input className="input !pl-10" placeholder="Buscar jugador o código…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="input !w-auto" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas las categorías</option>{cats.map((c) => <option key={c.id} value={c.id}>{SPORT_LABEL[c.sport]} · {c.name}</option>)}</select>
        <select className="input !w-auto" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Todos los estados</option>{Object.entries(REG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      {seeking.length > 0 && <Card className="!p-4 text-sm"><div className="label mb-2">Buscan pareja ({seeking.length})</div><div className="flex flex-wrap gap-2">{seeking.map((r) => <Chip key={r.id} tone="warn">{regLabel(ds, r.id, true)} · {ds.categories.find((c) => c.id === r.categoryId)?.name}</Chip>)}</div></Card>}
      {rows.length ? (
        <Table head={['Código', 'Categoría', 'Pareja', 'Estado', 'Pago', 'Seed', '']}>
          {rows.map((r) => {
            const c = ds.categories.find((x) => x.id === r.categoryId);
            const ps = regPayState(ds, r.id);
            const locked = drawn(r.categoryId);
            return (
              <tr key={r.id}>
                <td className="font-mono text-xs">{r.code}</td><td><span style={{ color: c?.color }}>●</span> {c && SPORT_LABEL[c.sport]} · {c?.name}</td><td className="font-semibold">{regLabel(ds, r.id, false)}</td>
                <td><Chip tone={REG_TONE[r.status]}>{REG_LABEL[r.status]}</Chip></td>
                <td>{r.status === 'LISTA_ESPERA' ? '—' : <Chip tone={ps === 'PAGADA' ? 'ok' : ps === 'PARCIAL' ? 'warn' : 'mute'}>{ps === 'PAGADA' ? 'Pagada' : `Debe ${usd(regBalanceUsd(ds, r.id))}`}</Chip>}</td>
                <td><input type="number" min={1} disabled={locked} className="input !w-16 !px-2 !py-1 text-center" value={r.seed ?? ''} onChange={(e) => attempt(() => ds.setSeed(r.id, e.target.value ? Number(e.target.value) : null))} aria-label="Cabeza de serie" /></td>
                <td className="text-right">{!['CANCELADA', 'RETIRADA'].includes(r.status) && <button className="btn-danger btn-sm" onClick={() => ask('Cancelar inscripción', <>Se cancela <strong>{regLabel(ds, r.id, false)}</strong>. Si ya hay cuadro, el retiro se gestiona como W.O. desde Partidos.</>, () => attempt(() => ds.cancelRegistration(r.id, 'Cancelada por organización'), 'Inscripción cancelada'), true)}><UserMinus size={12} /></button>}</td>
              </tr>
            );
          })}
        </Table>
      ) : <Empty title="Sin inscripciones con esos filtros" />}
      <Modal open={open} onClose={() => setOpen(false)} title="Inscribir en mesa técnica" wide>
        <div className="space-y-4">
          <Field label="Categoría"><select className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{SPORT_LABEL[c.sport]} · {GENDER_LABEL[c.gender]} {c.name} ({usd(c.priceUsdCents)})</option>)}</select></Field>
          <PF k="a" title="Jugador 1" />
          {!form.solo && <PF k="b" title="Jugador 2" />}
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-[#C6F135]" checked={form.solo} onChange={(e) => setForm({ ...form, solo: e.target.checked })} />Sin pareja todavía (queda “busca pareja”)</label>
          <p className="text-xs text-white/50">Presentes en mesa: la pareja queda confirmada sin pago. El sistema reconoce a quien ya existe por su documento y no lo duplica.</p>
          <button className="btn-lime w-full" onClick={submit}>Inscribir</button>
        </div>
      </Modal>
      {node}
    </div>
  );
}

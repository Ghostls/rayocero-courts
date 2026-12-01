/**
 * @file SetupPage.tsx
 * @brief Configuración del torneo: datos generales, jornadas, canchas (bloqueos), categorías y análisis de capacidad.
 */
import { useMemo, useState } from 'react';
import { Ban, Pencil, Plus } from 'lucide-react';
import { useApp } from '../../data/store';
import { activeRegs, toSCourts } from '../../data/selectors';
import { estimateCapacity } from '../../engine/capacity';
import { RULESETS } from '../../engine/scoring';
import { zonedToTs, fmtTime12, fmtDay } from '../../lib/time';
import { FORMAT_LABEL, GENDER_LABEL, SPORT_LABEL, type Category, type Court, type Format, type Gender, type Sport, type Tournament } from '../../types';
import { Card, Chip, Field, Modal, Progress, Segmented, Table, attempt } from '../../ui/kit';
import { usd } from '../../ui/shared';
import { Gate, PageHead } from './common';
import { FORMATS } from './labels';

type Tab = 'general' | 'canchas' | 'categorias' | 'capacidad';

export default function SetupPage() {
  return <Gate perm="tournament.manage">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const [tab, setTab] = useState<Tab>('general');
  return (
    <div className="space-y-6">
      <PageHead title="Configuración del torneo" sub="Cambios auditados. Con el calendario publicado, los cambios de canchas/horarios disparan reprogramación con aviso." />
      <Segmented<Tab> value={tab} onChange={setTab} options={[{ value: 'general', label: 'General' }, { value: 'canchas', label: 'Canchas' }, { value: 'categorias', label: 'Categorías' }, { value: 'capacidad', label: 'Capacidad' }]} />
      {tab === 'general' && <General t={t} />}
      {tab === 'canchas' && <Courts t={t} />}
      {tab === 'categorias' && <Categories t={t} />}
      {tab === 'capacidad' && <Capacity t={t} />}
    </div>
  );
}

function General({ t }: { t: Tournament }) {
  const update = useApp((s) => s.updateTournament);
  const [f, setF] = useState({ name: t.name, venue: t.venue, address: t.address, city: t.city, contactPhone: t.contactPhone, description: t.description, rules: t.rules, refundPolicy: t.refundPolicy, allowPayOnSite: t.allowPayOnSite, kitRule: t.kitRule, maxTotalPairs: t.maxTotalPairs ?? 0 });
  const [days, setDays] = useState(t.days);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="grid gap-4">
        <Field label="Nombre"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Sede"><input className="input" value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} /></Field>
          <Field label="Ciudad"><input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
        </div>
        <Field label="Dirección"><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Contacto"><input className="input" value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} /></Field>
          <Field label="Máx. parejas totales (0 = sin tope)"><input type="number" min={0} className="input" value={f.maxTotalPairs} onChange={(e) => setF({ ...f, maxTotalPairs: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Kit"><select className="input" value={f.kitRule} onChange={(e) => setF({ ...f, kitRule: e.target.value as Tournament['kitRule'] })}><option value="SOLO_CHECKIN">Sólo llegada</option><option value="CHECKIN_Y_ALGUN_PAGO">Llegada + algún pago</option><option value="CHECKIN_Y_PAGO_TOTAL">Llegada + pago total</option></select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-[#C6F135]" checked={f.allowPayOnSite} onChange={(e) => setF({ ...f, allowPayOnSite: e.target.checked })} />Permitir pago en sitio</label>
      </Card>
      <Card className="grid gap-4">
        <Field label="Descripción"><textarea className="input min-h-20" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Reglamento (público)"><textarea className="input min-h-24" value={f.rules} onChange={(e) => setF({ ...f, rules: e.target.value })} /></Field>
        <Field label="Política de devoluciones"><textarea className="input min-h-20" value={f.refundPolicy} onChange={(e) => setF({ ...f, refundPolicy: e.target.value })} /></Field>
        <div className="space-y-2"><div className="label">Jornadas (hora local {t.tz})</div>
          {days.map((d, i) => (
            <div key={d.date} className="grid grid-cols-3 gap-2"><input className="input" type="date" value={d.date} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} /><input className="input" type="time" value={d.open} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, open: e.target.value } : x)))} /><input className="input" type="time" value={d.close === '24:00' ? '23:59' : d.close} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, close: e.target.value } : x)))} /></div>
          ))}
        </div>
        <button className="btn-lime" onClick={() => attempt(() => update(t.id, { ...f, maxTotalPairs: f.maxTotalPairs > 0 ? f.maxTotalPairs : null, days, startDate: days[0]!.date, endDate: days[days.length - 1]!.date }), 'Torneo actualizado')}>Guardar cambios</button>
      </Card>
    </div>
  );
}

function Courts({ t }: { t: Tournament }) {
  const ds = useApp();
  const courts = ds.courts.filter((c) => c.tournamentId === t.id);
  const [add, setAdd] = useState(false);
  const [blk, setBlk] = useState<Court | null>(null);
  const [nc, setNc] = useState({ code: '', name: '', sport: 'PADEL' as Sport, changeoverMin: 10 });
  const [b, setB] = useState({ date: t.days[0]?.date ?? '', from: '12:00', to: '13:00', reason: 'Mantenimiento' });
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button className="btn-lime btn-sm" onClick={() => setAdd(true)}><Plus size={14} />Agregar cancha</button></div>
      <Table head={['Código', 'Nombre', 'Deporte', 'Relevo', 'Bloqueos', '']}>
        {courts.map((c) => (
          <tr key={c.id}><td className="font-mono">{c.code}</td><td>{c.name}</td><td>{SPORT_LABEL[c.sport]}</td><td>{c.changeoverMin} min</td>
            <td className="text-xs text-white/60">{c.blocks.length ? c.blocks.map((x) => `${fmtDay(x.start, t.tz)} ${fmtTime12(x.start, t.tz)}–${fmtTime12(x.end, t.tz)}`).join(' · ') : '—'}</td>
            <td className="text-right"><button className="btn-ghost btn-sm" onClick={() => setBlk(c)}><Ban size={12} />Bloquear</button></td></tr>
        ))}
      </Table>
      <Modal open={add} onClose={() => setAdd(false)} title="Nueva cancha">
        <div className="space-y-3">
          <Field label="Código"><input className="input" value={nc.code} onChange={(e) => setNc({ ...nc, code: e.target.value })} /></Field>
          <Field label="Nombre"><input className="input" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} /></Field>
          <Field label="Deporte"><select className="input" value={nc.sport} onChange={(e) => setNc({ ...nc, sport: e.target.value as Sport })}><option value="PADEL">Pádel</option><option value="BEACH_TENNIS">Beach tennis</option></select></Field>
          <Field label="Relevo (min)"><input type="number" min={0} className="input" value={nc.changeoverMin} onChange={(e) => setNc({ ...nc, changeoverMin: Number(e.target.value) })} /></Field>
          <button className="btn-lime w-full" onClick={() => { if (attempt(() => ds.addCourt({ tournamentId: t.id, code: nc.code.trim(), name: nc.name.trim() || nc.code, sport: nc.sport, lights: true, changeoverMin: nc.changeoverMin }), 'Cancha agregada').ok) setAdd(false); }}>Guardar</button>
        </div>
      </Modal>
      <Modal open={!!blk} onClose={() => setBlk(null)} title={`Bloquear ${blk?.code ?? ''}`}>
        <div className="space-y-3">
          <Field label="Fecha"><input type="date" className="input" value={b.date} onChange={(e) => setB({ ...b, date: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Desde"><input type="time" className="input" value={b.from} onChange={(e) => setB({ ...b, from: e.target.value })} /></Field><Field label="Hasta"><input type="time" className="input" value={b.to} onChange={(e) => setB({ ...b, to: e.target.value })} /></Field></div>
          <Field label="Motivo"><input className="input" value={b.reason} onChange={(e) => setB({ ...b, reason: e.target.value })} /></Field>
          <p className="text-xs text-white/50">Si hay partidos en esa franja, quedarán en conflicto y podrás reprogramarlos desde Calendario.</p>
          <button className="btn-lime w-full" onClick={() => { if (blk && attempt(() => ds.blockCourt(blk.id, zonedToTs(b.date, b.from, t.tz), zonedToTs(b.date, b.to, t.tz), b.reason), 'Cancha bloqueada').ok) setBlk(null); }}>Aplicar bloqueo</button>
        </div>
      </Modal>
    </div>
  );
}

function Categories({ t }: { t: Tournament }) {
  const ds = useApp();
  const cats = ds.categories.filter((c) => c.tournamentId === t.id).sort((a, b) => a.priority - b.priority);
  const [edit, setEdit] = useState<Partial<Category> | null>(null);
  const save = () => {
    if (!edit) return;
    const r = attempt(() => {
      if (edit.id) ds.updateCategory(edit.id, edit);
      else ds.addCategory({ tournamentId: t.id, name: edit.name ?? 'Nueva', sport: edit.sport ?? 'PADEL', gender: edit.gender ?? 'M', level: edit.level ?? '', minAge: null, maxAge: null, format: edit.format ?? 'ELIMINACION', minPairs: 4, maxPairs: edit.maxPairs ?? 16, priceUsdCents: edit.priceUsdCents ?? 0, consolation: edit.format === 'ELIMINACION_CONSOLACION', matchMinutes: edit.matchMinutes ?? 60, restMin: edit.restMin ?? 45, rulesetId: edit.rulesetId ?? 'padel-bo3', color: '#C6F135', seedsCount: edit.seedsCount ?? 0, rankingPoints: true, priority: cats.length + 1 });
    }, 'Categoría guardada');
    if (r.ok) setEdit(null);
  };
  const e = edit ?? {};
  const set = (p: Partial<Category>) => setEdit({ ...e, ...p });
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button className="btn-lime btn-sm" onClick={() => setEdit({ sport: 'PADEL', gender: 'M', format: 'ELIMINACION', maxPairs: 16, priceUsdCents: 3000, matchMinutes: 70, restMin: 45, rulesetId: 'padel-bo3-mtb', seedsCount: 0 })}><Plus size={14} />Nueva categoría</button></div>
      <Table head={['Categoría', 'Formato', 'Precio', 'Cupo', 'Inscritas', 'Reglas', '']}>
        {cats.map((c) => {
          const n = activeRegs(ds, t.id).filter((r) => r.categoryId === c.id && r.status !== 'LISTA_ESPERA').length;
          const drawn = ds.draws.some((d) => d.categoryId === c.id && d.active);
          return (
            <tr key={c.id}><td><span style={{ color: c.color }}>●</span> <strong>{SPORT_LABEL[c.sport]}</strong> · {GENDER_LABEL[c.gender]} {c.name}</td><td className="text-xs">{FORMAT_LABEL[c.format]}</td><td>{usd(c.priceUsdCents)}</td><td>{c.maxPairs}</td>
              <td><div className="w-24"><Progress pct={(n / c.maxPairs) * 100} /></div><span className="text-xs text-white/50">{n}</span></td><td className="text-xs">{RULESETS.find((r) => r.id === c.rulesetId)?.name}</td>
              <td className="text-right">{drawn ? <Chip tone="mute">Sorteada</Chip> : <button className="btn-ghost btn-sm" onClick={() => setEdit(c)}><Pencil size={12} />Editar</button>}</td></tr>
          );
        })}
      </Table>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={e.id ? 'Editar categoría' : 'Nueva categoría'} wide>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nombre"><input className="input" value={e.name ?? ''} onChange={(x) => set({ name: x.target.value })} /></Field>
          <Field label="Nivel"><input className="input" value={e.level ?? ''} onChange={(x) => set({ level: x.target.value })} /></Field>
          <Field label="Deporte"><select className="input" value={e.sport} onChange={(x) => set({ sport: x.target.value as Sport, rulesetId: x.target.value === 'PADEL' ? 'padel-bo3-mtb' : 'bt-bo3-mtb' })}><option value="PADEL">Pádel</option><option value="BEACH_TENNIS">Beach tennis</option></select></Field>
          <Field label="Género"><select className="input" value={e.gender} onChange={(x) => set({ gender: x.target.value as Gender })}><option value="M">Masculino</option><option value="F">Femenino</option><option value="MIXTO">Mixto</option></select></Field>
          <Field label="Formato"><select className="input" value={e.format} onChange={(x) => set({ format: x.target.value as Format })}>{FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select></Field>
          <Field label="Reglas de juego"><select className="input" value={e.rulesetId} onChange={(x) => set({ rulesetId: x.target.value })}>{RULESETS.filter((r) => r.sport === (e.sport ?? 'PADEL')).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          <Field label="Precio (USD)"><input type="number" min={0} className="input" value={(e.priceUsdCents ?? 0) / 100} onChange={(x) => set({ priceUsdCents: Math.round(Number(x.target.value) * 100) })} /></Field>
          <Field label="Cupo máximo (parejas)"><input type="number" min={2} className="input" value={e.maxPairs ?? 16} onChange={(x) => set({ maxPairs: Number(x.target.value) })} /></Field>
          <Field label="Minutos por partido"><input type="number" min={15} className="input" value={e.matchMinutes ?? 60} onChange={(x) => set({ matchMinutes: Number(x.target.value) })} /></Field>
          <Field label="Descanso mínimo (min)"><input type="number" min={0} className="input" value={e.restMin ?? 45} onChange={(x) => set({ restMin: Number(x.target.value) })} /></Field>
          <Field label="Cabezas de serie"><input type="number" min={0} className="input" value={e.seedsCount ?? 0} onChange={(x) => set({ seedsCount: Number(x.target.value) })} /></Field>
          <Field label="Grupos (si aplica)"><input type="number" min={0} className="input" value={e.groups ?? 0} onChange={(x) => set({ groups: Number(x.target.value) || undefined })} /></Field>
        </div>
        <button className="btn-lime mt-5 w-full" onClick={save}>Guardar categoría</button>
      </Modal>
    </div>
  );
}

function Capacity({ t }: { t: Tournament }) {
  const ds = useApp();
  const [full, setFull] = useState(false);
  const rep = useMemo(() => {
    const cats = ds.categories.filter((c) => c.tournamentId === t.id);
    return estimateCapacity({
      categories: cats.map((c) => ({ id: c.id, name: `${SPORT_LABEL[c.sport]} · ${c.name}`, sport: c.sport, format: c.format, pairs: full ? c.maxPairs : Math.max(activeRegs(ds, t.id).filter((r) => r.categoryId === c.id && r.status !== 'LISTA_ESPERA').length, 0), matchMinutes: c.matchMinutes })),
      courts: toSCourts(ds, t),
    });
  }, [ds, t, full]);
  return (
    <div className="space-y-5">
      <Segmented value={full ? 'full' : 'now'} onChange={(v) => setFull(v === 'full')} options={[{ value: 'now', label: 'Con inscritos actuales' }, { value: 'full', label: 'A cupo lleno' }]} />
      <div className="grid gap-4 md:grid-cols-2">
        {(['PADEL', 'BEACH_TENNIS'] as const).map((s) => {
          const r = rep.bySport[s];
          return (
            <Card key={s} className="space-y-3">
              <div className="flex justify-between"><div className="label">{SPORT_LABEL[s]}</div><Chip tone={r.utilization > 1 ? 'bad' : r.ok ? 'ok' : 'warn'}>{r.utilization > 1 ? 'Imposible' : r.ok ? 'Holgado' : 'Ajustado'}</Chip></div>
              <div className="font-display text-3xl font-extrabold">{Number.isFinite(r.utilization) ? Math.round(r.utilization * 100) : '∞'}%</div>
              <Progress pct={Math.min(100, r.utilization * 100)} />
              <div className="text-xs text-white/50">{Math.round(r.requiredMin / 60)} h-cancha requeridas · {Math.round(r.availableMin / 60)} h disponibles</div>
            </Card>
          );
        })}
      </div>
      {rep.warnings.map((w) => <div key={w} className="rounded-2xl border border-warn/30 bg-warn/10 p-3 text-sm text-warn">{w}</div>)}
      <Table head={['Categoría', 'Partidos estimados', 'Minutos-cancha']}>{rep.byCategory.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.matches}</td><td>{c.minutes}</td></tr>)}</Table>
      <p className="text-xs text-white/40">Estimación previa; el calendario real puede requerir más tiempo por descansos y dependencias. La viabilidad definitiva la dicta el validador al programar.</p>
    </div>
  );
}

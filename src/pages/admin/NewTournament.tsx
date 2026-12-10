/**
 * @file NewTournament.tsx
 * @brief Asistente de creación de torneo: datos → jornadas → canchas → categorías (plantillas) → revisión.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, Lock, Minus, Plus } from 'lucide-react';
import { useSession } from '../../data/session';
import { can, ROLE_LABEL } from '../../lib/rbac';
import { useApp } from '../../data/store';
import { addDays } from '../../lib/time';
import { cx, uid } from '../../lib/util';
import { RULESETS } from '../../engine/scoring';
import { FORMAT_LABEL, GENDER_LABEL, SPORT_LABEL, type Format, type Gender, type Sport } from '../../types';
import { Card, Empty, Field, attempt, toast } from '../../ui/kit';
import { PageHead } from './common';
import { FORMATS } from './labels';

interface CatDraft { key: string; name: string; sport: Sport; gender: Gender; level: string; format: Format; price: number; maxPairs: number; minutes: number; rulesetId: string; seeds: number }

const SPORT_OPTIONS: Record<'PADEL' | 'BEACH_TENNIS' | 'AMBOS', Sport[]> = {
  PADEL: ['PADEL'],
  BEACH_TENNIS: ['BEACH_TENNIS'],
  AMBOS: ['PADEL', 'BEACH_TENNIS'],
};

const PRESETS: Omit<CatDraft, 'key'>[] = [
  { name: 'Masculino A', sport: 'PADEL', gender: 'M', level: 'A', format: 'ELIMINACION_CONSOLACION', price: 35, maxPairs: 16, minutes: 70, rulesetId: 'padel-bo3-mtb', seeds: 4 },
  { name: 'Masculino B', sport: 'PADEL', gender: 'M', level: 'B', format: 'ELIMINACION_CONSOLACION', price: 30, maxPairs: 16, minutes: 70, rulesetId: 'padel-bo3-mtb', seeds: 4 },
  { name: 'Femenino C', sport: 'PADEL', gender: 'F', level: 'C', format: 'ROUND_ROBIN', price: 25, maxPairs: 8, minutes: 60, rulesetId: 'padel-bo3-mtb', seeds: 0 },
  { name: 'Mixto A', sport: 'PADEL', gender: 'MIXTO', level: 'A', format: 'ELIMINACION', price: 35, maxPairs: 16, minutes: 70, rulesetId: 'padel-bo3-mtb', seeds: 2 },
  { name: 'Masculino B', sport: 'BEACH_TENNIS', gender: 'M', level: 'B', format: 'ELIMINACION', price: 25, maxPairs: 16, minutes: 45, rulesetId: 'bt-bo3-mtb', seeds: 2 },
  { name: 'Mixto A', sport: 'BEACH_TENNIS', gender: 'MIXTO', level: 'A', format: 'ELIMINACION_CONSOLACION', price: 30, maxPairs: 16, minutes: 45, rulesetId: 'bt-bo3-mtb', seeds: 2 },
];

export default function NewTournament() {
  // No usa <Gate>: debe poder crearse el PRIMER torneo cuando aún no existe ninguno.
  const role = useSession((s) => s.role);
  if (!can(role, 'tournament.manage')) return <Empty icon={<Lock />} title="Sin permiso para crear torneos" hint={`El rol “${ROLE_LABEL[role]}” no puede crear torneos. Cambia de rol desde la barra superior.`} />;
  return <Wizard />;
}

function Wizard() {
  const nav = useNavigate();
  const ds = useApp();
  const [step, setStep] = useState(0);
  const today = new Date();
  const start = addDays(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`, 14);
  const [f, setF] = useState({ name: '', code: '', venue: '', city: '', address: '', tz: 'America/Caracas', contactPhone: '', description: '', rules: '', refundPolicy: 'Devoluciones hasta 48 h antes del inicio del torneo.', allowPayOnSite: true, kitRule: 'CHECKIN_Y_PAGO_TOTAL' as 'SOLO_CHECKIN' | 'CHECKIN_Y_ALGUN_PAGO' | 'CHECKIN_Y_PAGO_TOTAL' });
  const [days, setDays] = useState([{ date: start, open: '08:00', close: '22:00' }]);
  const [sportOption, setSportOption] = useState<keyof typeof SPORT_OPTIONS>('PADEL');
  const sports = SPORT_OPTIONS[sportOption];
  const [courts, setCourts] = useState<Record<Sport, number>>({ PADEL: 4, BEACH_TENNIS: 2 });
  const [changeover, setChangeover] = useState<Record<Sport, number>>({ PADEL: 10, BEACH_TENNIS: 5 });
  const [cats, setCats] = useState<CatDraft[]>([]);
  const upd = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const ok0 = f.name.trim().length > 2 && f.code.trim().length > 2 && f.venue.trim() && f.city.trim();
  const ok1 = days.length > 0 && days.every((d) => d.date && d.open < d.close);
  const selectedCats = cats.filter((category) => sports.includes(category.sport));
  const ok2 = sports.every((sport) => Number.isInteger(courts[sport]) && courts[sport] >= 1 && courts[sport] <= 30 &&
    Number.isInteger(changeover[sport]) && changeover[sport] >= 0 && changeover[sport] <= 60);
  const ok3 = sports.every((sport) => selectedCats.some((category) => category.sport === sport));

  const create = () => {
    const r = attempt(() => {
      const id = ds.createTournament({
        ...f, code: f.code.trim().toUpperCase().replace(/\s+/g, '-'), startDate: days[0]!.date, endDate: days[days.length - 1]!.date, days, regOpenAt: null, regCloseAt: null, partnerChangeDeadline: null,
        maxTotalPairs: null, sports: [...sports],
      });
      sports.forEach((sp) => {
        for (let i = 1; i <= courts[sp]; i++) ds.addCourt({ tournamentId: id, code: `${sp === 'PADEL' ? 'P' : 'BT'}${i}`, name: `${SPORT_LABEL[sp]} ${i}`, sport: sp, lights: true, changeoverMin: changeover[sp] });
      });
      selectedCats.forEach((c, i) => ds.addCategory({ tournamentId: id, name: c.name, sport: c.sport, gender: c.gender, level: c.level, minAge: null, maxAge: null, format: c.format, minPairs: 4, maxPairs: c.maxPairs, priceUsdCents: Math.round(c.price * 100), consolation: c.format === 'ELIMINACION_CONSOLACION', matchMinutes: c.minutes, restMin: 45, rulesetId: c.rulesetId, color: ['#C6F135', '#7DD3FC', '#F9A8D4', '#FDBA74', '#A78BFA', '#5EEAD4'][i % 6]!, seedsCount: c.seeds, rankingPoints: true, priority: i + 1 }));
      return id;
    });
    if (r.ok) { toast.ok('Torneo creado en borrador'); nav('/admin/configuracion'); }
  };

  const steps = ['Datos', 'Jornadas', 'Canchas', 'Categorías', 'Revisión'];
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHead title="Nuevo torneo" sub="Todo se puede ajustar después en “Torneo”." />
      <div className="flex gap-2">{steps.map((s, i) => <div key={s} className={cx('flex-1 rounded-full px-2 py-1.5 text-center text-[11px] font-semibold', i === step ? 'bg-lime text-ink' : i < step ? 'bg-lime/20 text-lime' : 'bg-white/5 text-white/40')}>{s}</div>)}</div>

      {step === 0 && (
        <Card className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" className="sm:col-span-2"><input className="input" value={f.name} onChange={(e) => upd({ name: e.target.value })} placeholder="RAYOCERO OPEN 2026" /></Field>
          <Field label="Código único" hint="Se usa en enlaces y reportes"><input className="input" value={f.code} onChange={(e) => upd({ code: e.target.value })} placeholder="RC-OPEN-26" /></Field>
          <Field label="Zona horaria"><input className="input" value={f.tz} onChange={(e) => upd({ tz: e.target.value })} /></Field>
          <Field label="Sede"><input className="input" value={f.venue} onChange={(e) => upd({ venue: e.target.value })} /></Field>
          <Field label="Ciudad"><input className="input" value={f.city} onChange={(e) => upd({ city: e.target.value })} /></Field>
          <Field label="Dirección" className="sm:col-span-2"><input className="input" value={f.address} onChange={(e) => upd({ address: e.target.value })} /></Field>
          <Field label="Teléfono de contacto"><input className="input" value={f.contactPhone} onChange={(e) => upd({ contactPhone: e.target.value })} /></Field>
          <Field label="Regla de entrega de kit">
            <select className="input" value={f.kitRule} onChange={(e) => upd({ kitRule: e.target.value as typeof f.kitRule })}>
              <option value="SOLO_CHECKIN">Sólo con llegada</option><option value="CHECKIN_Y_ALGUN_PAGO">Llegada + algún pago</option><option value="CHECKIN_Y_PAGO_TOTAL">Llegada + pago total</option>
            </select>
          </Field>
          <Field label="Descripción" className="sm:col-span-2"><textarea className="input min-h-20" value={f.description} onChange={(e) => upd({ description: e.target.value })} /></Field>
        </Card>
      )}

      {step === 1 && (
        <Card className="space-y-3">
          {days.map((d, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-3">
              <Field label={`Día ${i + 1}`}><input type="date" className="input" value={d.date} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} /></Field>
              <Field label="Abre"><input type="time" className="input" value={d.open} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, open: e.target.value } : x)))} /></Field>
              <Field label="Cierra"><input type="time" className="input" value={d.close} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, close: e.target.value } : x)))} /></Field>
              <button className="btn-ghost btn-sm !p-2.5" disabled={days.length === 1} onClick={() => setDays(days.filter((_, j) => j !== i))} aria-label="Quitar día"><Minus size={14} /></button>
            </div>
          ))}
          <button className="btn-ghost btn-sm" onClick={() => setDays([...days, { date: addDays(days[days.length - 1]!.date, 1), open: '08:00', close: '22:00' }])}><Plus size={14} />Agregar día</button>
        </Card>
      )}

      {step === 2 && (
        <Card className="space-y-5">
          <Field label="Deporte del torneo">
            <select className="input" value={sportOption} onChange={(event) => setSportOption(event.target.value as keyof typeof SPORT_OPTIONS)}>
              <option value="PADEL">Solo pádel</option>
              <option value="BEACH_TENNIS">Solo beach tennis</option>
              <option value="AMBOS">Pádel y beach tennis</option>
            </select>
          </Field>
          <div className={cx('grid gap-5', sports.length > 1 && 'sm:grid-cols-2')}>
            {sports.map((sp) => (
              <div key={sp} className="space-y-3 rounded-2xl border border-white/10 p-4">
                <div className="label">{SPORT_LABEL[sp]}</div>
                <Field label="Número de canchas"><input type="number" min={1} max={30} className="input" value={courts[sp]} onChange={(e) => setCourts({ ...courts, [sp]: Math.max(0, Number(e.target.value)) })} /></Field>
                <Field label="Relevo entre partidos (min)"><input type="number" min={0} max={75} className="input" value={changeover[sp]} onChange={(e) => setChangeover({ ...changeover, [sp]: Math.max(0, Number(e.target.value)) })} /></Field>
              </div>
            ))}
          </div>
          {!ok2 && <p className="text-sm text-white/60">Configura entre 1 y 30 canchas y entre 0 y 75 minutos de relevo por deporte.</p>}
        </Card>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">{PRESETS.filter((preset) => sports.includes(preset.sport)).map((p) => <button key={p.sport + p.name} className="btn-ghost btn-sm" onClick={() => setCats([...cats, { ...p, key: uid('c') }])}><Plus size={13} />{SPORT_LABEL[p.sport]} · {p.name}</button>)}</div>
          {selectedCats.map((c) => (
            <Card key={c.key} className="grid gap-3 sm:grid-cols-6">
              <Field label="Nombre" className="sm:col-span-2"><input className="input" value={c.name} onChange={(e) => setCats(cats.map((x) => (x.key === c.key ? { ...x, name: e.target.value } : x)))} /></Field>
              <Field label="Formato" className="sm:col-span-2"><select className="input" value={c.format} onChange={(e) => setCats(cats.map((x) => (x.key === c.key ? { ...x, format: e.target.value as Format } : x)))}>{FORMATS.map((fm) => <option key={fm} value={fm}>{FORMAT_LABEL[fm]}</option>)}</select></Field>
              <Field label="Precio USD"><input type="number" min={0} className="input" value={c.price} onChange={(e) => setCats(cats.map((x) => (x.key === c.key ? { ...x, price: Number(e.target.value) } : x)))} /></Field>
              <Field label="Cupo (parejas)"><input type="number" min={2} className="input" value={c.maxPairs} onChange={(e) => setCats(cats.map((x) => (x.key === c.key ? { ...x, maxPairs: Number(e.target.value) } : x)))} /></Field>
              <Field label="Reglas de juego" className="sm:col-span-3"><select className="input" value={c.rulesetId} onChange={(e) => setCats(cats.map((x) => (x.key === c.key ? { ...x, rulesetId: e.target.value } : x)))}>{RULESETS.filter((r) => r.sport === c.sport).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
              <Field label="Min/partido"><input type="number" min={15} className="input" value={c.minutes} onChange={(e) => setCats(cats.map((x) => (x.key === c.key ? { ...x, minutes: Number(e.target.value) } : x)))} /></Field>
              <Field label="Cabezas serie"><input type="number" min={0} className="input" value={c.seeds} onChange={(e) => setCats(cats.map((x) => (x.key === c.key ? { ...x, seeds: Number(e.target.value) } : x)))} /></Field>
              <div className="flex items-end"><button className="btn-danger btn-sm" onClick={() => setCats(cats.filter((x) => x.key !== c.key))}>Quitar</button></div>
            </Card>
          ))}
          {!ok3 && <p className="text-sm text-white/50">Agrega al menos una categoría por cada deporte seleccionado.</p>}
          <div className="text-[11px] text-white/40">Los rulesets son valores por defecto editables: verifica contra el reglamento FIP/ITF vigente de tu federación.</div>
        </div>
      )}

      {step === 4 && (
        <Card className="space-y-3 text-sm">
          <div className="h-display text-xl">{f.name}</div>
          <div className="text-white/60">{f.venue}, {f.city} · {days.length} día(s) desde {days[0]!.date}</div>
          <div className="text-white/60">{sports.map((sport) => `${SPORT_LABEL[sport]} · ${courts[sport]} ${courts[sport] === 1 ? 'cancha' : 'canchas'}`).join(' / ')}</div>
          <div className="space-y-1">{selectedCats.map((c) => <div key={c.key} className="flex justify-between"><span>{SPORT_LABEL[c.sport]} · {GENDER_LABEL[c.gender]} {c.name}</span><span className="text-white/50">{FORMAT_LABEL[c.format]} · ${c.price}</span></div>)}</div>
          <p className="rounded-2xl bg-white/5 p-3 text-xs text-white/60">Se crea en <strong>borrador</strong>. Antes de abrir inscripciones el sistema validará categorías, canchas y la capacidad estimada (partidos vs minutos-cancha).</p>
        </Card>
      )}

      <div className="flex justify-between">
        <button className="btn-ghost" disabled={step === 0} onClick={() => setStep(step - 1)}><ChevronLeft size={16} />Atrás</button>
        {step < 4 ? <button className="btn-lime" disabled={(step === 0 && !ok0) || (step === 1 && !ok1) || (step === 2 && !ok2) || (step === 3 && !ok3)} onClick={() => setStep(step + 1)}>Siguiente<ChevronRight size={16} /></button> : <button className="btn-lime" disabled={!ok2 || !ok3} onClick={create}><Check size={16} />Crear torneo</button>}
      </div>
    </div>
  );
}

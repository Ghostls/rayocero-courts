import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Plus } from 'lucide-react';
import { RULESETS } from '../../engine/scoring';
import { addDays, dateKey } from '../../lib/time';
import { FORMAT_LABEL, GENDER_LABEL, SPORT_LABEL, type Format, type Gender, type Sport } from '../../types';
import { Card, Chip, Field } from '../../ui/kit';

type KitRule = 'SOLO_CHECKIN' | 'CHECKIN_Y_ALGUN_PAGO' | 'CHECKIN_Y_PAGO_TOTAL';
interface Day { day: string; opens: string; closes: string }
interface Court { id?: string; name: string; code: string; sport: Sport; changeover_min: number }
interface Category {
  id?: string; name: string; sport: Sport; gender: Gender; format: Format; ruleset_id: string;
  price_usd_cents: number; max_pairs: number; match_minutes: number; rest_min: number; locked?: boolean;
}
interface Draft {
  code: string; name: string; venue: string; city: string; address: string; description: string; contact_phone: string;
  tz: string; start_date: string; end_date: string; sports: Sport[]; kit_rule: KitRule; updated_at?: string;
  days: Day[]; courts: Court[]; categories: Category[];
}

const sports = Object.keys(SPORT_LABEL) as Sport[];
const formats = Object.keys(FORMAT_LABEL) as Format[];
const genders = Object.keys(GENDER_LABEL) as Gender[];
const defaultRules = (sport: Sport) => sport === 'PADEL' ? 'padel-bo3-mtb' : 'bt-bo3-mtb';
const explain = (error: unknown) => error instanceof Error ? error.message : 'No se pudo guardar la configuración.';
const localToday = () => dateKey(Date.now(),'America/Caracas');
const fresh = (): Draft => {
  const today = localToday();
  return {
    code:'',name:'',venue:'',city:'',address:'',description:'',contact_phone:'',tz:'America/Caracas',
    start_date:today,end_date:today,sports:['PADEL'],kit_rule:'CHECKIN_Y_PAGO_TOTAL',
    days:[{day:today,opens:'09:00',closes:'22:00'}],
    courts:[{code:'P1',name:'Cancha 1',sport:'PADEL',changeover_min:5}],
    categories:[newCategory('PADEL')],
  };
};

function newCategory(sport: Sport): Category {
  return { name:'',sport,gender:'M',format:'ELIMINACION',ruleset_id:defaultRules(sport),
    price_usd_cents:0,max_pairs:16,match_minutes:75,rest_min:45 };
}

function makeDays(start: string, end: string, existing: Day[]) {
  const byDate = new Map(existing.map(day => [day.day,day]));
  for (let date=start, count=0; date<=end && count<120; date=addDays(date,1), count++) {
    if (!byDate.has(date)) byDate.set(date,{day:date,opens:'09:00',closes:'22:00'});
  }
  return [...byDate.values()].sort((a,b) => a.day.localeCompare(b.day));
}

export function TournamentManagement({ db, tournament, onSaved, onClose, onBusy }: {
  db: SupabaseClient; tournament?: string; onSaved: (id:string) => void; onClose: () => void;
  onBusy: (busy:boolean) => void;
}) {
  const [draft,setDraft] = useState<Draft | null>(() => tournament ? null : fresh());
  const [loading,setLoading] = useState(!!tournament);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const inFlight = useRef(false);
  const creating = !tournament;

  useEffect(() => {
    if (!tournament) return;
    const request = new AbortController();
    void (async () => {
      try {
        const { data,error } = await db.rpc('courts_tournament_setup',{p_tournament:tournament}).abortSignal(request.signal);
        if (error) throw new Error(error.code==='PGRST202' ? 'Aplica la migración 016 para abrir el editor.' : error.message);
        if (!request.signal.aborted) setDraft(data as Draft);
      } catch(failure) {
        if (!request.signal.aborted) setError(explain(failure));
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    })();
    return () => request.abort();
  },[db,tournament]);

  if (loading) return <p role="status">Cargando configuración…</p>;
  if (!draft) return <p role="alert" className="text-bad">{error || 'No se encontró la configuración.'}</p>;
  const update = (patch: Partial<Draft>) => setDraft(current => current ? { ...current,...patch } : current);
  const firstSport = draft.sports[0] ?? 'PADEL';
  const rangesReady = !!draft.start_date && !!draft.end_date && draft.end_date>=draft.start_date
    && draft.end_date<=addDays(draft.start_date,119);

  function updateCourt(index: number, patch: Partial<Court>) {
    update({ courts:draft!.courts.map((court,i) => i===index ? { ...court,...patch } : court) });
  }

  function updateCategory(index: number, patch: Partial<Category>) {
    update({ categories:draft!.categories.map((category,i) => i===index ? { ...category,...patch } : category) });
  }

  function addCourt() {
    if (!draft) return;
    const used = new Set(draft.courts.map(court => court.code.toUpperCase()));
    let n = draft.courts.length+1;
    while (used.has(`C${n}`)) n++;
    update({ courts:[...draft.courts,{code:`C${n}`,name:`Cancha ${n}`,sport:firstSport,changeover_min:5}] });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || inFlight.current) return;
    if (!rangesReady) { setError('El período debe ir de 1 a 120 días.'); return; }
    if (draft.days.some(day => day.day<draft.start_date || day.day>draft.end_date)) {
      setError('Revisa las jornadas que quedaron fuera de las fechas del torneo.');
      return;
    }
    inFlight.current=true;
    setSaving(true);
    onBusy(true);
    setError('');
    try {
      const response = await db.rpc('courts_save_tournament',{p_tournament:tournament ?? null,p_config:draft});
      if (response.error) throw new Error(response.error.code==='PGRST202' ? 'Aplica la migración 016 antes de guardar.' : response.error.message);
      if (typeof response.data!=='string') throw new Error('No se recibió el identificador del torneo.');
      onSaved(response.data);
    } catch(failure) {
      setError(explain(failure));
    } finally {
      onBusy(false);
      inFlight.current=false;
      setSaving(false);
    }
  }

  return <form className="space-y-4" onSubmit={submit}>
    <fieldset disabled={saving} className="space-y-4">
      <Card className="space-y-3 !p-4">
        <h3 className="h-display text-base">Datos del torneo</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nombre del torneo"><input className="input" maxLength={120} required value={draft.name} onChange={e => update({name:e.target.value})} /></Field>
          <Field label="Código"><input className="input" pattern="[A-Za-z0-9][A-Za-z0-9\-]{2,39}" maxLength={40} required readOnly={!creating}
            value={draft.code} onChange={e => update({code:e.target.value.toUpperCase()})} /></Field>
          <Field label="Sede"><input className="input" maxLength={120} required value={draft.venue} onChange={e => update({venue:e.target.value})} /></Field>
          <Field label="Ciudad"><input className="input" value={draft.city} onChange={e => update({city:e.target.value})} /></Field>
          <Field label="Dirección"><input className="input" value={draft.address} onChange={e => update({address:e.target.value})} /></Field>
          <Field label="Teléfono de contacto"><input className="input" type="tel" value={draft.contact_phone} onChange={e => update({contact_phone:e.target.value})} /></Field>
          <Field label="Fecha de inicio"><input className="input" type="date" required value={draft.start_date}
            onChange={e => {
              const start_date=e.target.value;
              const end_date=creating && start_date>draft.end_date ? start_date : draft.end_date;
              update({start_date,end_date,...(creating && start_date && end_date ? {days:makeDays(start_date,end_date,
                draft.days.filter(day => day.day>=start_date && day.day<=end_date))} : {})});
            }} /></Field>
          <Field label="Fecha de cierre"><input className="input" type="date" required min={draft.start_date} value={draft.end_date}
            onChange={e => {
              const end_date=e.target.value;
              update({end_date,...(creating && draft.start_date && end_date ? {days:makeDays(draft.start_date,end_date,
                draft.days.filter(day => day.day>=draft.start_date && day.day<=end_date))} : {})});
            }} /></Field>
          <Field label="Zona horaria"><input className="input" required readOnly={!creating} value={draft.tz} onChange={e => update({tz:e.target.value})} /></Field>
          <Field label="Regla de entrega de kits"><select className="input" value={draft.kit_rule} onChange={e => update({kit_rule:e.target.value as KitRule})}>
            <option value="SOLO_CHECKIN">Llegada registrada</option><option value="CHECKIN_Y_ALGUN_PAGO">Llegada y algún pago</option>
            <option value="CHECKIN_Y_PAGO_TOTAL">Llegada y pago total</option>
          </select></Field>
        </div>
        <Field label="Deportes" group><div className="flex flex-wrap gap-4">{sports.map(sport => <label key={sport} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.sports.includes(sport)} disabled={!creating} onChange={e => {
            if (e.target.checked) update({sports:[...draft.sports,sport]});
            else if (draft.sports.length>1) update({sports:draft.sports.filter(item => item!==sport)});
          }} /> {SPORT_LABEL[sport]}
        </label>)}</div></Field>
        <Field label="Descripción"><textarea className="input" value={draft.description} onChange={e => update({description:e.target.value})} /></Field>
      </Card>

      <Card className="space-y-3 !p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="h-display text-base">Jornadas</h3>
          <button type="button" className="btn-ghost btn-sm" disabled={!rangesReady}
            onClick={() => update({days:makeDays(draft.start_date,draft.end_date,draft.days)})}><Plus size={14} /> Completar fechas</button>
        </div>
        {!draft.days.length && <p className="text-sm text-white/65">Agrega las jornadas para definir sus ventanas de juego.</p>}
        {draft.days.map((day,index) => <div key={day.day} className="grid items-end gap-2 rounded-xl bg-white/5 p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <p className="text-sm font-mono">{day.day}</p>
          <Field label="Desde"><input className="input" type="time" required value={day.opens.slice(0,5)} onChange={e =>
            update({days:draft.days.map((item,i) => i===index ? { ...item,opens:e.target.value } : item)})} /></Field>
          <div className="space-y-1">
            <Field label="Hasta"><input className="input" type="time" required disabled={day.closes.startsWith('24:00')}
              value={day.closes.startsWith('24:00') ? '23:59' : day.closes.slice(0,5)} onChange={e =>
              update({days:draft.days.map((item,i) => i===index ? { ...item,closes:e.target.value } : item)})} /></Field>
            <label className="flex items-center gap-2 text-xs text-white/65">
              <input type="checkbox" checked={day.closes.startsWith('24:00') || day.closes >= '23:59:59'}
                onChange={e => update({days:draft.days.map((item,i) => i===index ? { ...item,closes:e.target.checked?'24:00':'22:00' } : item)})} />
              Hasta medianoche
            </label>
          </div>
          {creating && <button type="button" className="btn-ghost btn-sm" onClick={() => update({days:draft.days.filter((_,i) => i!==index)})}>Quitar</button>}
        </div>)}
      </Card>

      <Card className="space-y-3 !p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="h-display text-base">Canchas</h3>
          <button type="button" className="btn-ghost btn-sm" onClick={addCourt}><Plus size={14} /> Agregar cancha</button>
        </div>
        {draft.courts.map((court,index) => <div key={court.id ?? index} className="space-y-2 rounded-xl bg-white/5 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Código de cancha"><input className="input" required maxLength={20} readOnly={!!court.id} value={court.code}
              onChange={e => updateCourt(index,{code:e.target.value})} /></Field>
            <Field label="Nombre de cancha"><input className="input" required maxLength={100} value={court.name}
              onChange={e => updateCourt(index,{name:e.target.value})} /></Field>
            <Field label="Deporte"><select className="input" required disabled={!!court.id} value={court.sport}
              onChange={e => updateCourt(index,{sport:e.target.value as Sport})}>
              {!draft.sports.includes(court.sport) && <option value={court.sport}>{SPORT_LABEL[court.sport]} · fuera del torneo</option>}
              {draft.sports.map(sport => <option key={sport} value={sport}>{SPORT_LABEL[sport]}</option>)}
            </select></Field>
            <Field label="Relevo en minutos"><input className="input" type="number" min={0} max={120} required value={court.changeover_min}
              onChange={e => updateCourt(index,{changeover_min:e.target.valueAsNumber})} /></Field>
          </div>
          {!court.id && <button type="button" className="btn-ghost btn-sm" onClick={() => update({courts:draft.courts.filter((_,i) => i!==index)})}>Quitar cancha</button>}
        </div>)}
      </Card>

      <Card className="space-y-3 !p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="h-display text-base">Categorías</h3>
          <button type="button" className="btn-ghost btn-sm" onClick={() => update({categories:[...draft.categories,newCategory(firstSport)]})}>
            <Plus size={14} /> Agregar categoría
          </button>
        </div>
        {draft.categories.map((category,index) => <details key={category.id ?? index} open={creating || !category.id} className="rounded-xl bg-white/5 p-3">
          <summary className="cursor-pointer font-semibold">{category.name || 'Nueva categoría'} {category.locked && <Chip>Reglas bloqueadas</Chip>}</summary>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Field label="Nombre de categoría"><input className="input" required maxLength={120} value={category.name} onChange={e => updateCategory(index,{name:e.target.value})} /></Field>
            <Field label="Deporte"><select className="input" disabled={!!category.id} value={category.sport} onChange={e => {
              const sport=e.target.value as Sport;
              updateCategory(index,{sport,ruleset_id:defaultRules(sport)});
            }}>
              {!draft.sports.includes(category.sport) && <option value={category.sport}>{SPORT_LABEL[category.sport]} · fuera del torneo</option>}
              {draft.sports.map(sport => <option key={sport} value={sport}>{SPORT_LABEL[sport]}</option>)}
            </select></Field>
            <Field label="Género"><select className="input" disabled={!!category.id} value={category.gender} onChange={e => updateCategory(index,{gender:e.target.value as Gender})}>
              {genders.map(gender => <option key={gender} value={gender}>{GENDER_LABEL[gender]}</option>)}
            </select></Field>
            <Field label="Formato"><select className="input" disabled={category.locked} value={category.format} onChange={e => updateCategory(index,{format:e.target.value as Format})}>
              {formats.map(format => <option key={format} value={format}>{FORMAT_LABEL[format]}</option>)}
            </select></Field>
            <Field label="Reglamento"><select className="input" disabled={category.locked} value={category.ruleset_id} onChange={e => updateCategory(index,{ruleset_id:e.target.value})}>
              {!RULESETS.some(x => x.id===category.ruleset_id) && <option value={category.ruleset_id}>{category.ruleset_id}</option>}
              {RULESETS.filter(x => x.sport===category.sport).map(rule => <option key={rule.id} value={rule.id}>{rule.name}</option>)}
            </select></Field>
            <Field label="Precio de inscripción (USD)"><input className="input" type="number" min={0} step={0.01} max={1000000} required
              value={category.price_usd_cents/100 || 0} onChange={e => updateCategory(index,{price_usd_cents:Math.round(e.target.valueAsNumber*100)})} /></Field>
            <Field label="Cupo de parejas"><input className="input" type="number" min={2} max={512} required value={category.max_pairs}
              onChange={e => updateCategory(index,{max_pairs:e.target.valueAsNumber})} /></Field>
            <Field label="Minutos por partido"><input className="input" disabled={category.locked} type="number" min={15} max={240} required
              value={category.match_minutes} onChange={e => updateCategory(index,{match_minutes:e.target.valueAsNumber})} /></Field>
            <Field label="Descanso mínimo"><input className="input" disabled={category.locked} type="number" min={0} max={240} required
              value={category.rest_min} onChange={e => updateCategory(index,{rest_min:e.target.valueAsNumber})} /></Field>
          </div>
          {!category.id && <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => update({categories:draft.categories.filter((_,i) => i!==index)})}>Quitar categoría</button>}
        </details>)}
      </Card>
    </fieldset>
    {error && <p role="alert" className="text-sm text-bad">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
      <button type="submit" className="btn-lime" disabled={saving}>{saving ? 'Guardando…' : creating ? 'Crear torneo en borrador' : 'Guardar cambios'}</button>
    </div>
  </form>;
}

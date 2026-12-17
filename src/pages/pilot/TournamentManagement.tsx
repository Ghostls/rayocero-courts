import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ArrowDown, CalendarDays, ChevronDown, ClipboardList, Layers3, Plus, Swords, type LucideIcon } from 'lucide-react';
import { RULESETS } from '../../engine/scoring';
import { addDays, dateKey } from '../../lib/time';
import { FORMAT_LABEL, GENDER_LABEL, SPORT_LABEL, type Format, type Gender, type Sport } from '../../types';
import { Chip, Field } from '../../ui/kit';
import './TournamentManagement.css';

type KitRule = 'SOLO_CHECKIN' | 'CHECKIN_Y_ALGUN_PAGO' | 'CHECKIN_Y_PAGO_TOTAL';
interface Day { day: string; opens: string; closes: string }
interface Court { id?: string; name: string; code: string; sport: Sport; changeover_min: number }
type Mode='LEGACY'|'CUSTOM'|'FVP75'|'FVP60'|'FVP1';
interface Category {
  mode:Mode;
  id?: string; name: string; sport: Sport; gender: Gender; format: Format; ruleset_id: string;
  price_usd_cents: number; max_pairs: number; match_minutes: number; rest_min: number; locked?: boolean;
}
type SaveAction = 'keep' | 'open' | 'close';
interface Draft {
  opening:string;closing:string;allow_pay_on_site:boolean;status:string;
  code: string; name: string; venue: string; city: string; address: string; description: string; contact_phone: string;
  tz: string; start_date: string; end_date: string; sports: Sport[]; kit_rule: KitRule; updated_at?: string;
  days: Day[]; courts: Court[]; categories: Category[];
}

const sports = Object.keys(SPORT_LABEL) as Sport[];
const formats = Object.keys(FORMAT_LABEL) as Format[];
const genders = Object.keys(GENDER_LABEL) as Gender[];
const dayLabel = new Intl.DateTimeFormat('es-VE', { dateStyle: 'medium', timeZone: 'UTC' });
const isMidnight = (time: string) => time.startsWith('24:00') || time === '23:59:59';
const clockSeconds = (time: string) => {
  const [hours, minutes, seconds = 0] = time.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
};
const defaultRules = (sport: Sport) => sport === 'PADEL' ? 'padel-bo3-mtb' : 'bt-bo3-mtb';
const explain = (error: unknown) => error instanceof Error ? error.message : 'No se pudo guardar la configuración.';
const localToday = () => dateKey(Date.now(),'America/Caracas');
const fresh = (): Draft => {
  const today = localToday();
  return {
    status:'BORRADOR',opening:'',closing:'',allow_pay_on_site:true,code:'',name:'',venue:'',city:'',address:'',description:'',contact_phone:'',tz:'America/Caracas',
    start_date:today,end_date:today,sports:['PADEL'],kit_rule:'CHECKIN_Y_PAGO_TOTAL',
    days:[{day:today,opens:'09:00',closes:'22:00'}],
    courts:[{code:'P1',name:'Cancha 1',sport:'PADEL',changeover_min:5}],
    categories:[newCategory('PADEL')],
  };
};

function newCategory(sport: Sport): Category {
  return { mode:'CUSTOM',name:'',sport,gender:'M',format:'ELIMINACION',ruleset_id:defaultRules(sport),
    price_usd_cents:0,max_pairs:16,match_minutes:75,rest_min:45 };
}

function makeDays(start: string, end: string, existing: Day[]) {
  const byDate = new Map(existing.map(day => [day.day,day]));
  for (let date=start, count=0; date<=end && count<120; date=addDays(date,1), count++) {
    if (!byDate.has(date)) byDate.set(date,{day:date,opens:'09:00',closes:'22:00'});
  }
  return [...byDate.values()].sort((a,b) => a.day.localeCompare(b.day));
}

const sections = [
  { id: 'datos', label: 'Datos', title: 'Datos del torneo', icon: ClipboardList },
  { id: 'jornadas', label: 'Jornadas', title: 'Jornadas', icon: CalendarDays },
  { id: 'canchas', label: 'Canchas', title: 'Canchas', icon: Swords },
  { id: 'categorias', label: 'Categorías', title: 'Categorías', icon: Layers3 },
] as const;

function Surface({ section, actions, children }: {
  section: { id: string; title: string; icon: LucideIcon }; actions?: ReactNode; children: ReactNode;
}) {
  const { id, title, icon: Icon } = section;
  return <section className="tm-surface" aria-labelledby={`tm-${id}`}>
    <div className="tm-section-head">
      <span className="tm-lens" aria-hidden="true"><Icon size={19} /></span>
      <h3 id={`tm-${id}`} tabIndex={-1}>{title}</h3>
      {actions}
    </div>
    {children}
  </section>;
}

const numberField = (value: number) => Number.isFinite(value) ? value : '';

export function TournamentManagement({ db, tournament, onSaved, onClose, onBusy }: {
  db: SupabaseClient; tournament?: string; onSaved: (id:string, action:SaveAction) => void; onClose: () => void;
  onBusy: (busy:boolean) => void;
}) {
  const [draft,setDraft] = useState<Draft | null>(() => tournament ? null : fresh());
  const [loading,setLoading] = useState(!!tournament);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [retry,setRetry] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const initialWindow = useRef<Pick<Draft,'opening'|'closing'>>({opening:'',closing:''});
  const creating = !tournament;

  useEffect(() => {
    if (!tournament) return;
    const request = new AbortController();
    void (async () => {
      try {
        const { data,error } = await db.rpc('rc5_setup',{p_tournament:tournament}).abortSignal(request.signal);
        if (error) throw new Error(error.code==='PGRST202' ? 'Aplica la migración v5 para abrir el editor.' : error.message);
        if (!data) throw new Error('No se encontró la configuración del torneo.');
        if (!request.signal.aborted) {
          initialWindow.current = {opening:data.opening, closing:data.closing};
          setDraft(data as Draft);
        }
      } catch(failure) {
        if (!request.signal.aborted) setError(explain(failure));
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    })();
    return () => request.abort();
  },[db,tournament,retry]);

  useEffect(() => { if (error) alert.current?.focus(); }, [error]);

  if (loading) return <p className="tm-editor tm-state" role="status">Cargando configuración…</p>;
  if (!draft) return <div className="tm-editor tm-state">
    <p role="alert" className="tm-alert" ref={alert} tabIndex={-1}>{error || 'No se encontró la configuración.'}</p>
    <button type="button" className="btn-ghost" onClick={() => { setLoading(true); setError(''); setRetry(value => value + 1); }}>Reintentar</button>
  </div>;
  const update = (patch: Partial<Draft>) => setDraft(current => current ? { ...current,...patch } : current);
  const firstSport = draft.sports[0] ?? 'PADEL';
  const rangesReady = !!draft.start_date && !!draft.end_date && draft.end_date>=draft.start_date
    && draft.end_date<=addDays(draft.start_date,119);

  const canPublish = !creating && ['BORRADOR','INSCRIPCIONES_CERRADAS','INSCRIPCIONES_ABIERTAS'].includes(draft.status);
  const open = draft.status === 'INSCRIPCIONES_ABIERTAS';
  const historical = ['FINALIZADO','ARCHIVADO'].includes(draft.status);

  function jumpTo(id: string) {
    const heading = form.current?.querySelector<HTMLElement>(`#tm-${id}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  }

  function updateCourt(index: number, patch: Partial<Court>) {
    update({ courts:draft!.courts.map((court,i) => i===index ? { ...court,...patch } : court) });
  }

  function updateCategory(index: number, patch: Partial<Category>) {
    update({ categories:draft!.categories.map((category,i) => i===index ? { ...category,...patch } : category) });
  }

  function changeMode(i:number,mode:Mode) {
    if(!draft)return;
    const c=draft.categories[i];
    if(mode==='CUSTOM'){updateCategory(i,{mode});return;}
    updateCategory(i,{mode,rest_min:Math.max(90,c.rest_min||0),match_minutes:mode==='FVP1'?90:mode==='FVP60'?60:75,
      ruleset_id:mode==='FVP1'?'padel-bo3':'padel-bo3-mtb',
      format:c.format==='GRUPOS_ELIMINATORIA'?c.format:'ELIMINACION'});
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
    const invalidHours = draft.days.find(day => !(clockSeconds(day.opens) < clockSeconds(day.closes)));
    if (invalidHours) { setError(`Revisa la jornada del ${invalidHours.day}. La hora de cierre debe ser posterior a la apertura.`); return; }
    const codes = draft.courts.map(court => court.code.trim().toUpperCase());
    if (codes.some(code => !code) || new Set(codes).size !== codes.length) {
      setError('Cada cancha debe tener un código distinto.'); return;
    }
    if ([...draft.courts,...draft.categories].some(item => !draft.sports.includes(item.sport))) {
      setError('Revisa el deporte seleccionado en cada cancha y categoría.'); return;
    }
    if (!draft.name.trim() || !draft.venue.trim() || draft.courts.some(court => !court.name.trim())
      || draft.categories.some(category => !category.name.trim())) {
      setError('Completa el nombre del torneo, la sede y los nombres de las canchas y categorías.'); return;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    // Enter y Guardar conservan el estado. Solo un botón explícito permite una transición.
    const action = submitter instanceof HTMLButtonElement ? submitter.value : '';
    const transition: SaveAction = action==='open' || action==='close' ? action : 'keep';
    if (historical || (transition==='open' && !canPublish) || (transition==='close' && !open)) return;
    const { opening, closing, end_date } = draft;
    const changed = opening !== initialWindow.current.opening || closing !== initialWindow.current.closing;
    const withSeconds = (v: string) => v.length === 16 ? v + ':00' : v;
    if ((changed || transition==='open') && (!!opening !== !!closing ||
        (opening && (withSeconds(opening) >= withSeconds(closing) || closing.slice(0,10) > end_date)))) {
      setError('Completa ambas fechas de inscripción en orden. El cierre no puede superar el último día del torneo.'); return;
    }
    if (transition==='open') {
      if (!opening || !closing) { setError('Indica cuándo abren y cierran las inscripciones en la hora de la sede.'); return; }
      if (!draft.categories.length || !draft.days.length) {
        setError('Agrega al menos una categoría y una jornada antes de publicar.'); return;
      }
      if (draft.categories.some(c => !draft.courts.some(k => k.sport === c.sport))) {
        setError('Cada disciplina con categorías necesita al menos una cancha.'); return;
      }
      if (!window.confirm('¿Guardar y publicar las inscripciones de '+draft.name+' ('+draft.code+')?\n'
        + opening.replace('T',' ')+' — '+closing.replace('T',' ')+' · '+draft.tz)) return;
    }
    if (transition==='close' && !window.confirm('¿Guardar y cerrar las inscripciones de '+draft.name+' ('+draft.code+')?')) return;
    inFlight.current=true;
    setSaving(true);
    onBusy(true);
    setError('');
    try {
      const response = await db.rpc('rc5_save',{p_tournament:tournament ?? null,p_config:{ ...draft, transition }});
      if (response.error) throw new Error(response.error.code==='PGRST202' ? 'Aplica la migración v5 antes de guardar.' : response.error.message);
      if (typeof response.data!=='string') throw new Error('No se recibió el identificador del torneo.');
      window.dispatchEvent(new Event('rayocero:catalogo'));
      onSaved(response.data, transition);
    } catch(failure) {
      setError(explain(failure));
    } finally {
      onBusy(false);
      inFlight.current=false;
      setSaving(false);
    }
  }

  return <form ref={form} className="tm-editor" onSubmit={submit} onInvalidCapture={event => {
    const detail = (event.target as HTMLElement).closest('details');
    if (detail) detail.open = true;
  }}>
    <nav className="tm-sections" aria-label="Secciones del torneo">
      {sections.map(({ id, label, icon: Icon }) => <button key={id} type="button" className="tm-tab"
        disabled={saving} onClick={() => jumpTo(id)}><Icon size={17} aria-hidden="true" /><span>{label}</span><ArrowDown className="tm-tab-arrow" size={14} aria-hidden="true" /></button>)}
    </nav>
    <fieldset disabled={saving || historical} className="tm-stack">
      <Surface section={sections[0]}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nombre del torneo"><input className="input" maxLength={120} required value={draft.name} onChange={e => update({name:e.target.value})} /></Field>
          <Field label="Código" hint={creating ? 'Entre 3 y 40 caracteres. Usa letras, números o guiones.' : 'Código asignado al crear el torneo.'}><input className="input" pattern="[A-Za-z0-9][A-Za-z0-9\-]{2,39}" maxLength={40} required readOnly={!creating}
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
        <div className="grid gap-3 rounded-xl bg-white/5 p-3 sm:grid-cols-2">
          <h3 className="font-semibold sm:col-span-2">Inscripciones · hora local de {draft.tz}</h3>
          <Field label="Apertura"><input className="input" type="datetime-local" step={1} value={draft.opening} onChange={e=>update({opening:e.target.value})}/></Field>
          <Field label="Cierre"><input className="input" type="datetime-local" step={1} value={draft.closing} onChange={e=>update({closing:e.target.value})}/></Field>
          <label className="flex gap-2 items-center"><input type="checkbox" checked={draft.allow_pay_on_site} onChange={e=>update({allow_pay_on_site:e.target.checked})}/>Permitir pago en sede</label>
          <p className="text-sm text-white/80 sm:col-span-2">
            {historical ? 'Torneo histórico en modo de consulta.'
              : creating ? 'El torneo se creará en borrador. Para publicarlo, selecciona «Revisar y publicar» en el panel.'
              : draft.status==='BORRADOR' ? 'Este borrador es privado. Para habilitar el registro, pulsa «Publicar inscripciones» y confirma las fechas.'
              : open ? 'Guardar cambios mantiene la publicación y aplica las fechas que indiques.'
              : draft.status==='INSCRIPCIONES_CERRADAS' ? 'Las inscripciones seguirán cerradas hasta que confirmes la reapertura.'
              : 'La fase actual del torneo no permite abrir inscripciones.'}
          </p>
        </div>
        <Field label="Deportes"  group><div className="tm-choice-list">{sports.map(sport => <label key={sport} className="tm-choice">
          <input type="checkbox" checked={draft.sports.includes(sport)} disabled={!creating || (draft.sports.length === 1 && draft.sports.includes(sport))} onChange={e => {
            if (e.target.checked) update({sports:[...draft.sports,sport]});
            else if (draft.sports.length>1) update({sports:draft.sports.filter(item => item!==sport)});
          }} /> {SPORT_LABEL[sport]}
        </label>)}</div></Field>
        <Field label="Descripción"><textarea rows={3} className="input" value={draft.description} onChange={e => update({description:e.target.value})} /></Field>
      </Surface>

      <Surface section={sections[1]} actions={<button type="button" className="btn-ghost btn-sm" disabled={!rangesReady}
            onClick={() => update({days:makeDays(draft.start_date,draft.end_date,draft.days)})}><Plus size={14} /> Completar fechas</button>}>
        {!draft.days.length && <p className="text-sm text-white/65">Agrega las jornadas para definir sus ventanas de juego.</p>}
        {draft.days.map((day,index) => <div key={day.day} className="tm-row tm-day">
          <p className="tm-date"><time dateTime={day.day}>{dayLabel.format(new Date(`${day.day}T00:00:00Z`))}</time></p>
          <Field label="Desde"><input className="input" type="time" required value={day.opens.slice(0,5)} onChange={e =>
            update({days:draft.days.map((item,i) => i===index ? { ...item,opens:e.target.value } : item)})} /></Field>
          <div className="space-y-1">
            <Field label="Hasta"><input className="input" type="time" required disabled={isMidnight(day.closes)}
              value={isMidnight(day.closes) ? '23:59' : day.closes.slice(0,5)} onChange={e =>
              update({days:draft.days.map((item,i) => i===index ? { ...item,closes:e.target.value } : item)})} /></Field>
            <label className="tm-midnight">
              <input type="checkbox" checked={isMidnight(day.closes)}
                onChange={e => update({days:draft.days.map((item,i) => i===index ? { ...item,closes:e.target.checked?'24:00':'22:00' } : item)})} />
              Hasta medianoche
            </label>
          </div>
          {creating && <button type="button" className="btn-ghost btn-sm" onClick={() => update({days:draft.days.filter((_,i) => i!==index)})}>Quitar</button>}
        </div>)}
      </Surface>

      <Surface section={sections[2]} actions={<button type="button" className="btn-ghost btn-sm" onClick={addCourt}><Plus size={14} /> Agregar cancha</button>}>
        {draft.courts.map((court,index) => <div key={court.id ?? index} className="tm-row tm-stack">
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
            <Field label="Relevo en minutos"><input className="input" type="number" min={0} max={120} required value={numberField(court.changeover_min)}
              onChange={e => updateCourt(index,{changeover_min:e.target.valueAsNumber})} /></Field>
          </div>
          {!court.id && <button type="button" className="btn-ghost btn-sm" onClick={() => update({courts:draft.courts.filter((_,i) => i!==index)})}>Quitar cancha</button>}
        </div>)}
      </Surface>

      <Surface section={sections[3]} actions={<button type="button" className="btn-ghost btn-sm" onClick={() => update({categories:[...draft.categories,newCategory(firstSport)]})}>
            <Plus size={14} /> Agregar categoría
          </button>}>
        {draft.categories.map((category,index) => <details key={category.id ?? index} open={creating || !category.id} className="tm-row tm-category">
          <summary><strong>{category.name || 'Nueva categoría'}</strong>{category.locked && <Chip>Reglas bloqueadas</Chip>}<ChevronDown size={19} aria-hidden="true" /></summary>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Field label="Nombre de categoría"><input className="input" required maxLength={120} value={category.name} onChange={e => updateCategory(index,{name:e.target.value})} /></Field>
            <Field label="Deporte"><select className="input" disabled={!!category.id} value={category.sport} onChange={e => {
              const sport=e.target.value as Sport;
              updateCategory(index,{sport,mode:'CUSTOM',ruleset_id:defaultRules(sport)});
            }}>
              {!draft.sports.includes(category.sport) && <option value={category.sport}>{SPORT_LABEL[category.sport]} · fuera del torneo</option>}
              {draft.sports.map(sport => <option key={sport} value={sport}>{SPORT_LABEL[sport]}</option>)}
            </select></Field>
            <Field label="Género"><select className="input" disabled={!!category.id} value={category.gender} onChange={e => updateCategory(index,{gender:e.target.value as Gender})}>
              {genders.map(gender => <option key={gender} value={gender}>{GENDER_LABEL[gender]}</option>)}
            </select></Field>
            <Field label="Normativa de categoría"><select className="input" disabled={category.locked} value={category.mode} onChange={e=>changeMode(index,e.target.value as Mode)}>
              {category.mode==='LEGACY'&&<option value="LEGACY">Mantener configuración anterior</option>}
              <option value="CUSTOM">Personalizada · plantilla del club</option>
              {category.sport==='PADEL'&&<>
                <option value="FVP75">FVP · 2ª a 6ª, Máster y Menores</option>
                <option value="FVP1">FVP · Primera (borrador)</option>
                <option value="FVP60">FVP · previa reducida con súper desempate</option>
              </>}
            </select></Field>
            {category.mode==='FVP1'&&<p role="status">Tercer set completo y Star Point. Publicación pendiente del motor de puntuación.</p>}
            <Field label="Formato"><select className="input" disabled={category.locked} value={category.format} onChange={e => updateCategory(index,{format:e.target.value as Format})}>
              {formats.filter(f=>!category.mode.startsWith('FVP')||f==='ELIMINACION'||f==='GRUPOS_ELIMINATORIA').map(format => <option key={format} value={format}>{FORMAT_LABEL[format]}</option>)}
            </select></Field>
            <Field label="Reglamento"><select className="input" disabled={category.locked || category.mode.startsWith('FVP')} value={category.ruleset_id} onChange={e => updateCategory(index,{ruleset_id:e.target.value})}>
              {!RULESETS.some(x => x.id===category.ruleset_id) && <option value={category.ruleset_id}>{category.ruleset_id}</option>}
              {RULESETS.filter(x => x.sport===category.sport).map(rule => <option key={rule.id} value={rule.id}>{rule.name}</option>)}
            </select></Field>
            <Field label="Precio de inscripción (USD)"><input className="input" type="number" disabled={category.locked} min={0} step={0.01} max={1000000} required
              value={numberField(category.price_usd_cents/100)} onChange={e => updateCategory(index,{price_usd_cents:Math.round(e.target.valueAsNumber*100)})} /></Field>
            <Field label="Cupo de parejas"><input className="input" type="number" min={2} max={512} required value={numberField(category.max_pairs)}
              onChange={e => updateCategory(index,{max_pairs:e.target.valueAsNumber})} /></Field>
            <Field label="Minutos por partido"><input className="input" disabled={category.locked||category.mode==='FVP75'||category.mode==='FVP60'} type="number" min={category.mode==='FVP1'?90:15} max={category.mode==='FVP1'?105:240} required
              value={numberField(category.match_minutes)} onChange={e => updateCategory(index,{match_minutes:e.target.valueAsNumber})} /></Field>
            <Field label="Descanso mínimo"><input className="input" disabled={category.locked} type="number" min={category.mode.startsWith('FVP')?90:0} max={240} required
              value={numberField(category.rest_min)} onChange={e => updateCategory(index,{rest_min:e.target.valueAsNumber})} /></Field>
          </div>
          {!category.id && <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => update({categories:draft.categories.filter((_,i) => i!==index)})}>Quitar categoría</button>}
        </details>)}
      </Surface>
    </fieldset>
    <div className="tm-footer">
      {error && <p ref={alert} tabIndex={-1} role="alert" className="tm-alert">{error}</p>}
      <div className="tm-actions">
        <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>{historical ? 'Volver' : 'Cancelar'}</button>
        {!historical && <button type="submit" value="keep" className={canPublish && !open ? 'btn-ghost' : 'btn-lime'} disabled={saving}>
          {saving ? 'Guardando…' : creating ? 'Crear borrador' : draft.status==='BORRADOR' ? 'Guardar borrador' : 'Guardar cambios'}
        </button>}
        {canPublish && <button type="submit" value="open" className={open ? 'btn-ghost' : 'btn-lime col-span-2'} disabled={saving}>
          {open ? 'Habilitar web' : draft.status==='INSCRIPCIONES_CERRADAS' ? 'Reabrir inscripciones' : 'Publicar inscripciones'}
        </button>}
        {open && <button type="submit" value="close" className="btn-ghost" disabled={saving}>Cerrar inscripciones</button>}
      </div>
    </div>
  </form>;
}

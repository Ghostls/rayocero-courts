import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Card,Field} from '../../ui/kit';

type Pair={id:string;name:string;people:string[];ok:boolean;sportOk?:boolean;sportSource?:string;sportPoints?:number;pendingCard?:boolean};
type Info={days:{day:string;opens:string;closes:string}[];startDate:string;endDate:string;hasGroups:boolean;hasKnockout:boolean;pairs:Pair[];pending:number;minimum:number;format:string;status:string;published:boolean;existing:boolean;groups:number|null;minutes:number;rest:number;zone:string;cut:string|null;blocks:number};
type Job={label:string;teams:string[];a:string|null;b:string|null;bye?:boolean;next?:number|null;round:number};
type Slot={start:string;day:string;court:string;name:string;sun:boolean};
type Data=Info & {jobs:Job[];slots:Slot[];rr:boolean;stamp:string;busy:{people:string[];start:string;end:string;rest:number;rr:boolean;day:string}[];unavailable:{player:string;start:string;end:string}[]};
type Options={close:boolean;seed:number;cut:string;sizes:number[];points:Record<string,number>};
const minute=60000;
export function schedule042(d:Data){
 const members=new Map(d.pairs.map(p=>[p.id,p.people]));
 const starts=d.slots.map(s=>Date.parse(s.start));
 const length=d.minutes*minute;
 const gap=d.rest*minute;
 const people=d.jobs.map(j=>new Set(j.teams.flatMap(t=>members.get(t)??[])));
 const rules=d.jobs.map((j,i)=>{
   const set=people[i]!;
   const events=d.busy.filter(b=>b.people.some(p=>set.has(p)));
   const stops=d.unavailable.filter(b=>set.has(b.player)).map(b=>[Date.parse(b.start),Date.parse(b.end)] as const);
   const allowed:number[]=[];
   if(!j.bye)d.slots.forEach((s,k)=>{
     if(s.sun&&(d.rr||!['Final','Semifinal'].includes(j.label)))return;
     const a=starts[k]!,b=a+length;
     if(stops.some(([x,y])=>a<y&&b>x))return;
     if(events.some(e=>{const rest=Math.max(gap,e.rest*minute);return a<Date.parse(e.end)+rest&&b+rest>Date.parse(e.start);}))return;
     allowed.push(k);
   });
   return allowed;
 });
 const days=new Map<string,number>();
 const change=(p:string,day:string,n:number)=>days.set(p+day,(days.get(p+day)??0)+n);
 for(const b of d.busy)if(b.rr)for(const p of b.people)change(p,b.day,1);
 const times:(number|null)[]=d.jobs.map(()=>null);
 const used=new Set<number>();
 const active=d.jobs.map((_,i)=>i).filter(i=>!d.jobs[i]!.bye);
 const neighbors=active.map(i=>[i,active.filter(k=>k!==i&&[...people[k]!].some(p=>people[i]!.has(p)))] as const);
 const related=new Map(neighbors);
 const sorted=active.sort((a,b)=>(d.rr?0:d.jobs[a]!.round-d.jobs[b]!.round)||rules[a]!.length-rules[b]!.length||d.jobs[a]!.round-d.jobs[b]!.round);
 let steps=0,deep=-1,failed=-1;
 function place(pos:number):boolean{
   if(pos===sorted.length)return true;
   const i=sorted[pos]!;
   if(pos>deep){deep=pos;failed=i;}
   for(const k of rules[i]!){
     if(++steps>250000)return false;
     if(used.has(k))continue;
     const s=d.slots[k]!,start=starts[k]!;
     if(d.rr&&[...people[i]!].some(p=>(days.get(p+s.day)??0)>=2))continue;
     if(related.get(i)!.some(j=>{
       const t=times[j];if(t==null)return false;
       return (d.rr?Math.abs(start-starts[t]!):start-starts[t]!)<length+gap;
     }))continue;
     times[i]=k;used.add(k);
     for(const p of people[i]!)change(p,s.day,1);
     if(place(pos+1))return true;
     for(const p of people[i]!)change(p,s.day,-1);
     times[i]=null;used.delete(k);
   }
   return false;
 }
 if(!place(0)){
   const j=d.jobs[failed]!;
   throw new Error('No se encontró un calendario completo. Revisa '+j.label+' · '+j.teams.map(id=>d.pairs.find(p=>p.id===id)?.name).join(' / ')+'. Amplía jornadas o revisa la separación de fases. No se guardaron partidos.');
 }
 return times;
}
export function DrawPlanner({db,tournament,titles,refresh,director}:{db:SupabaseClient;tournament:string;titles:ReadonlyMap<string,string>;refresh:()=>void;director:boolean}){
 const [cat,setCat]=useState('');
 const [data,setData]=useState<Info>();
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [cut,setCut]=useState('');
 const [sizes,setSizes]=useState('');
 const [points,setPoints]=useState<Record<string,number>>({});
 const [closing,close]=useState(false);
 const [checked,check]=useState(false);
 const [preview,setPreview]=useState<{options:Options;d:Data;times:(number|null)[]}>();
 const [retry,reload]=useState(0);
 useEffect(()=>{
   const ctrl=new AbortController();
   setData(undefined);setPreview(undefined);setPoints({});close(false);check(false);setError('');
   if(!cat)return;
   async function load(){
    try{
     const {data:x,error:e}=await db.rpc('rc042',{p_t:tournament,p_c:cat}).abortSignal(ctrl.signal);
     if(ctrl.signal.aborted)return;
     if(e)throw new Error(e.code==='PGRST202'?'Instala primero el SQL de Cuadros 04.2.':e.message);
     const a=x as Info, n=a.pairs.length;
     const g=a.format==='ROUND_ROBIN'?1:Math.max(1,Math.min(Math.floor(n/2),a.groups||Math.ceil(n/4)));
     if(!Array.isArray(a.days))throw new Error('Ejecuta el SQL 04.2.1 y actualiza la categoría.');
     const first=a.days[0],last=a.days[a.days.length-1];
     const suggested=first&&!a.hasGroups?first.day+'T'+first.opens:last&&!a.hasKnockout?last.day+'T'+last.closes:'';
     setData(a);setCut(a.cut??suggested);setSizes(Array.from({length:g},(_,i)=>Math.floor(n/g)+(i<n%g?1:0)).join(', '));
     setPoints(Object.fromEntries(a.pairs.map(p=>[p.id,p.sportPoints??0])));
    }catch(e){if(!ctrl.signal.aborted)setError(e instanceof Error?e.message:'No se pudo consultar la categoría.');}
   }
   void load();return()=>ctrl.abort();
 },[cat,tournament,db,retry]);
 async function run(save:boolean){
   if(busy||!data||invalid)return;
   setBusy(true);setError('');
   try{
     const options=save?preview!.options:{close:closing,points,cut,sizes:sizes.split(',').map(Number),seed:crypto.getRandomValues(new Uint32Array(1))[0]!};
     if(!save)setPreview(undefined);
     const {data:x,error:e}=await db.rpc('rc042',{p_t:tournament,p_c:cat,p_options:options,
       p_plan:save?{stamp:preview!.d.stamp,times:preview!.times}:null});
     if(e)throw new Error(e.message);
     if(save){if(!x?.saved)throw new Error('Actualiza para comprobar el estado del cuadro.');setPreview(undefined);refresh();}
     else {
       if(!x.slots.length)throw new Error('No hay turnos disponibles '+(x.rr?'antes':'a partir')+' del corte '+cut.replace('T',' ')+'. Revisa las jornadas, canchas y duración.');
       setPreview({d:x,times:schedule042(x),options});
     }
   }catch(e){setError(e instanceof Error?e.message:'Revisa la conexión y actualiza los cuadros.');}
   finally{setBusy(false);}
 }
 const day=cut.split('T')[0]??'';
 const time=cut.split('T')[1]??'';
 const invalid=!!data&&(day<data.startDate||day>data.endDate||!time||(!data.cut&&!data.days.some(j=>j.day===day)));
 function updateCut(value:string){setCut(value);setPreview(undefined);setError('');}
 const rr=data?.format==='GRUPOS_ELIMINATORIA'||data?.format==='ROUND_ROBIN';
 const pair=(id:string|null)=>data?.pairs.find(p=>p.id===id)?.name??'Por definir';
 const open=data?.status==='INSCRIPCIONES_ABIERTAS';
 const closed=(open&&director&&closing)||data&&['INSCRIPCIONES_CERRADAS','SORTEO','PROGRAMADO'].includes(data.status);
 return <Card className="space-y-4 border-lime/20 !p-4">
  <h2 className="h-display text-xl">Sorteo y horarios</h2>
  <p className="text-sm text-white/75">Puedes cerrar solo la categoría que vas a sortear o cerrar todas desde Panel → Editar torneo → Cerrar inscripciones.</p>
  <fieldset disabled={busy} className="min-w-0 space-y-4">
   <Field label="Categoría"><select className="input min-h-11" value={cat} onChange={e=>{setCat(e.target.value);setData(undefined);setPreview(undefined);}}>
    <option value="">Selecciona una categoría</option>{[...titles].map(([id,name])=><option key={id} value={id}>{name}</option>)}
   </select></Field>
   {cat&&!data&&!error&&<p role="status">Consultando inscripciones…</p>}
   {data&&<>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[['Parejas',data.pairs.length],['Mínimo',data.minimum],['Por revisar',data.pending],['Franjas bloqueadas',data.blocks]].map(([k,v])=><div key={k} className="rounded-2xl bg-white/5 p-3"><div className="text-2xl font-bold text-lime">{v}</div><div className="text-xs">{k}</div></div>)}</div>
    <p>{rr?'Todos contra todos · Fase regular':'Eliminación directa'} · {data.minutes} min · Descanso {data.rest} min</p>
    {data.existing?<p>Esta categoría ya tiene un cuadro activo.</p>:data.published?<p>La agenda ya está publicada. Se conserva sin cambios.</p>:<>
     {open&&director&&<label className="flex items-center gap-3 rounded-xl bg-white/5 p-3"><input type="checkbox" checked={closing} onChange={e=>{close(e.target.checked);check(false);setPreview(undefined);}}/>Cerrar solo esta categoría al guardar el cuadro. Las demás seguirán abiertas.</label>}
     {!closed&&<p className="text-warn">El sorteo se habilita al cerrar las inscripciones.</p>}
     {data.pairs.length>0&&<details className="space-y-2" open={!!closed}>
      <summary className="cursor-pointer py-2 font-semibold">Parejas y puntos de siembra</summary>
      <p className="text-sm text-white/75">{data.pairs[0]?.sportSource?'Puntos de inscripción · '+data.pairs[0].sportSource+'. La suma se verifica en el servidor. Los empates se sortean.':'Siembra manual. Ingresa los puntos comprobados de cada pareja. Los empates se sortean.'}</p>
      {data.pairs.map(p=><div key={p.id} className="flex items-center justify-between gap-2 border-b border-white/10 py-2">
       <div className="min-w-0 break-words text-sm">{p.name}{p.sportOk===false?<p className="text-warn">Revisar nivel o vigencia de la ficha</p>:!p.ok&&<p className="text-warn">Revisar integrantes o saldo en Caja</p>}
         {p.pendingCard&&<p className="text-warn">Solvencia FVP pendiente antes de salir a cancha</p>}</div>
       <input readOnly={p.sportPoints!==undefined} aria-label={'Puntos de '+p.name} className="input !w-24" type="number" min="0" value={points[p.id]??0} onChange={e=>{setPoints({...points,[p.id]:Number(e.target.value)});check(false);setPreview(undefined);}}/>
      </div>)}
     </details>}
     {closed&&(data.pending>0||data.pairs.length<data.minimum||data.pairs.some(p=>!p.ok))?<p className="text-warn">Resuelve las solicitudes pendientes, el mínimo y los saldos antes de sortear.</p>:closed&&<>
      {rr&&<Field label="Parejas por grupo, separadas por comas"><input className="input" value={sizes} disabled={data.format==='ROUND_ROBIN'} onChange={e=>{setSizes(e.target.value);setPreview(undefined);}}/></Field>}
      <section className="space-y-3 rounded-2xl border border-white/15 bg-white/5 p-4">
       <h3 className="font-bold">{data.hasKnockout?'Inicio de eliminatorias':'Fin de la fase regular'}</h3>
       <p className="text-sm text-white/80">{data.startDate} al {data.endDate} · {data.zone}</p>
       {data.cut?<p className="text-sm">Corte común fijado por otro cuadro · <strong>{data.cut.replace('T',' ')}</strong></p>:
        data.days.length?<div className="grid gap-3 sm:grid-cols-2">
         <Field label="Jornada"><select className="input min-h-11" value={day} onChange={e=>{const j=data.days.find(x=>x.day===e.target.value);updateCut(j?j.day+'T'+(data.hasGroups&&data.hasKnockout?'':data.hasGroups?j.closes:j.opens):'');}}>
          <option value="">Selecciona una jornada</option>
          {data.days.map(j=><option key={j.day} value={j.day}>{j.day} · {j.opens} – {j.closes}</option>)}
         </select></Field>
         <Field label="Hora de la sede"><input className="input min-h-11" type="time" value={time} disabled={!day} onChange={e=>updateCut(day+'T'+e.target.value)}/></Field>
        </div>:<p role="alert" className="text-warn">Faltan jornadas de juego. Revisa Panel → Editar torneo → Jornadas.</p>}
       {data.cut&&invalid&&<p role="alert" className="text-warn">El corte guardado quedó fuera de las fechas del torneo. Revisa las fechas en Panel.</p>}
       <p className="text-sm text-white/70">{data.hasGroups&&data.hasKnockout?'Los grupos deben terminar antes del corte y las eliminatorias empiezan a partir de esa hora.':data.hasGroups?'Los partidos de grupo deben terminar antes del cierre.':'Para eliminación directa puedes empezar desde la primera apertura.'} El corte se comparte entre categorías. El domingo se reserva para semifinales y finales.</p>
      </section>
      <label className="flex gap-3 text-sm"><input type="checkbox" checked={checked} onChange={e=>{check(e.target.checked);setPreview(undefined);}}/>Revisé los puntos y las parejas habilitadas.</label>
      <button type="button" className="btn-lime min-h-11 w-full" disabled={!checked||!cut||invalid} onClick={()=>void run(false)}>{busy?'Procesando…':'Sortear y previsualizar horarios'}</button>
     </>}
    </>}
   </>}
   {preview&&<div className="space-y-3">
    <h3 className="font-semibold text-lime">Vista previa · {preview.times.filter(x=>x!==null).length} partidos</h3>
    <div className="max-h-96 space-y-2 overflow-y-auto">{preview.d.jobs.map((j,i)=>{
     const k=preview.times[i],s=k==null?undefined:preview.d.slots[k];
     const side=(a:string|null,index:number)=>a?pair(a):j.bye?'Pase directo':'Ganador del cruce '+(1+preview.d.jobs.findIndex(x=>x.next===i&&preview.d.jobs.filter(y=>y.next===i).indexOf(x)===index));
     return <div key={i} className="rounded-xl bg-white/5 p-3 text-sm"><b>#{i+1} · {j.label}</b>
      <p>{side(j.a,0)} · {side(j.b,1)}</p>
      {s&&<p className="text-lime">{new Date(s.start).toLocaleString('es-VE',{timeZone:preview.d.zone,dateStyle:'medium',timeStyle:'short'})} · {s.name}</p>}</div>;
    })}</div>
    <button type="button" className="btn-lime min-h-11 w-full" onClick={()=>void run(true)}>{open?'Cerrar categoría y guardar sin publicar':'Guardar cuadro y horarios sin publicar'}</button>
   </div>}
   {error&&<p role="alert" className="text-warn">{error}</p>}
   {cat&&<button type="button" className="btn-ghost min-h-11" onClick={()=>reload(x=>x+1)}>Actualizar categoría</button>}
  </fieldset>
 </Card>;
}

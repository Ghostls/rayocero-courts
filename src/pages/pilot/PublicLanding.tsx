import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Link, useMatch } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, MapPin, Trophy, UserRound } from 'lucide-react';
import { SPORT_LABEL, type Sport, type TStatus } from '../../types';
import { Card, Chip } from '../../ui/kit';
import { TSTATUS_LABEL } from '../admin/labels';
// Fotos de Pexels: khezez (34079409), Eduardo Holanda (31359585) y ENIO ENGENHEIRO (36824304).
import padelPhoto from '../../assets/landing/padel.webp';
import runningPhoto from '../../assets/landing/running.webp';
import beachPhoto from '../../assets/landing/beach-tennis.webp';
import padelSmall from '../../assets/landing/padel-640.webp';
import runningSmall from '../../assets/landing/running-640.webp';
import beachSmall from '../../assets/landing/beach-tennis-640.webp';
import './PublicLanding.css';

export interface PublicTournament {
  id: string; name: string; city: string; venue: string; status: TStatus; sports: Sport[];
  start_date: string; end_date: string; reg_open_at: string | null; reg_close_at: string | null;
}

const FIELDS = 'id,name,city,venue,status,sports,start_date,end_date,reg_open_at,reg_close_at';
const FILTERS = [
  ['all','Todos los torneos'], ['registration','Inscripciones abiertas'], ['live','En juego'], ['finished','Finalizados'],
] as const;
type Filter = typeof FILTERS[number][0];
// Running se presenta en portada hasta que exista su catálogo.
const DISCIPLINES = [
  { name: 'Pádel', slug: 'padel', sport: 'PADEL', photo: padelPhoto, small: padelSmall },
  { name: 'Running', slug: 'running', sport: null, photo: runningPhoto, small: runningSmall },
  { name: 'Beach Tennis', slug: 'beach-tennis', sport: 'BEACH_TENNIS', photo: beachPhoto, small: beachSmall },
] as const satisfies ReadonlyArray<{ name: string; slug: string; sport: Sport | null; photo: string; small: string }>;

type Discipline = typeof DISCIPLINES[number];

export function usePublicDiscipline() {
  const match = useMatch('/disciplina/:slug');
  return DISCIPLINES.find(d => d.slug === match?.params.slug);
}

function BannerPhoto({ discipline }: { discipline: Discipline }) {
  return <>
    <img className="rc-banner__photo" src={discipline.photo}
      srcSet={`${discipline.small} 640w, ${discipline.photo} 1120w`}
      sizes="(max-width: 40rem) 100vw, 78vw" alt="" decoding="async" />
    <span className="rc-banner__lines" aria-hidden="true" />
  </>;
}

const PAGE = 100;
const dates = new Intl.DateTimeFormat('es-VE',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

export function registrationOpen(tournament: Pick<PublicTournament,'status'|'reg_open_at'|'reg_close_at'>, now = Date.now()) {
  return tournament.status==='INSCRIPCIONES_ABIERTAS'
    && (!tournament.reg_open_at || Date.parse(tournament.reg_open_at)<=now)
    && (!tournament.reg_close_at || Date.parse(tournament.reg_close_at)>now);
}

function dateRange(t: PublicTournament) {
  const start = new Date(t.start_date+'T00:00:00Z');
  if(t.start_date===t.end_date) return dates.format(start);
  return dates.formatRange(start,new Date(t.end_date+'T00:00:00Z'));
}

async function readCatalog(db: SupabaseClient, signal: AbortSignal, sport?: Sport) {
  const result: PublicTournament[] = [];
  let offset = 0;
  while (!signal.aborted) {
    const query = db.from('tournaments').select(FIELDS,{count:'exact'})
      .eq('demo',false).not('status','in','(BORRADOR,ARCHIVADO)');
    if (sport) query.contains('sports', [sport]);
    const { data,error,count } = await query.order('start_date',{ascending:false}).order('id')
      .range(offset,offset+PAGE-1).abortSignal(signal).returns<PublicTournament[]>();
    if (error) throw new Error(error.message);
    const rows=data ?? [];
    result.push(...rows.filter(t => t.status!=='BORRADOR' && t.status!=='ARCHIVADO'));
    offset += rows.length;
    if (!rows.length || (count===null ? rows.length<PAGE : offset>=count)) break;
  }
  return result;
}

interface LandingProps {
  db: SupabaseClient;
  onTournament: (id: string, registration: boolean) => void;
  onProfile: () => void;
  catalogOnly?: boolean;
}

export default function PublicLanding({ db, onTournament, onProfile, catalogOnly = false }: LandingProps) {
  const discipline = usePublicDiscipline();
  if (catalogOnly) return <TournamentCatalog db={db} onTournament={onTournament} sport={discipline?.sport ?? undefined} />;

  if (!discipline) return <nav className="rc-welcome" aria-label="Disciplinas deportivas">
    <ul className="rc-welcome__list">
      {DISCIPLINES.map(d => <li key={d.slug}>
        <Link to={`/disciplina/${d.slug}`} className={`rc-banner rc-banner--${d.slug}`}>
          <BannerPhoto discipline={d} />
          <span className="rc-banner__name">{d.name}</span>
          <span className="rc-lens rc-banner__arrow" aria-hidden="true"><ArrowUpRight /></span>
        </Link>
      </li>)}
    </ul>
  </nav>;

  return <div className="rc-hub space-y-6">
    <div className={`rc-banner rc-banner--hero rc-banner--${discipline.slug}`}>
      <BannerPhoto discipline={discipline} />
      <Link className="rc-lens rc-hub__back" to="/"><ArrowLeft size={16} aria-hidden="true" /> Cambiar disciplina</Link>
      <h1 className="rc-banner__name">{discipline.name}</h1>
    </div>
    {discipline.sport ? <>
      <TournamentCatalog key={discipline.sport} db={db} onTournament={onTournament} sport={discipline.sport} />
      <section className="glass flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="rc-lens rc-hub__icon"><UserRound size={22} aria-hidden="true" /></span>
          <div>
            <h2 className="font-display text-xl font-bold">Mi perfil de jugador</h2>
            <p className="text-sm text-white/70">Consulta tu ficha y tu código QR de jugador.</p>
          </div>
        </div>
        <button type="button" className="btn-ghost" onClick={onProfile}>Ir a mi perfil <ArrowRight size={16} aria-hidden="true" /></button>
      </section>
    </> : <section className="glass flex items-center gap-4 p-5">
      <span className="rc-lens rc-hub__icon"><CalendarDays size={22} aria-hidden="true" /></span>
      <div><h2 className="font-display text-xl font-bold">Calendario de carreras</h2>
        <p className="text-sm text-white/75">Próximamente podrás consultar aquí las carreras de Rayocero.</p></div>
    </section>}
  </div>;
}

function TournamentCatalog({ db, onTournament, sport }: Pick<LandingProps, 'db' | 'onTournament'> & { sport?: Sport }) {
  const [events,setEvents] = useState<PublicTournament[]>();
  const [filter,setFilter] = useState<Filter>('all');
  const [error,setError] = useState('');
  const [retry,setRetry] = useState(0);
  const [limit,setLimit] = useState(9);

  useEffect(() => {
    const request = new AbortController();
    setError('');
    void readCatalog(db,request.signal,sport)
      .then(rows => { if (!request.signal.aborted) setEvents(rows); })
      .catch(reason => { if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : 'Catálogo no disponible.'); });
    return () => request.abort();
  },[db,retry,sport]);

  const visible = (events ?? []).filter(t => filter==='all' || (filter==='registration' && registrationOpen(t))
    || (filter==='live' && t.status==='EN_CURSO') || (filter==='finished' && t.status==='FINALIZADO'));

  return <section aria-labelledby="courts-catalog" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="courts-catalog" className="h-display scroll-mt-28 text-3xl focus:outline-none sm:text-5xl">
          Torneos
        </h2>
        {events && <p className="text-sm text-white/65">{visible.length} {visible.length===1?'torneo':'torneos'}</p>}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar torneos">
        {FILTERS.map(([id,label]) => <button key={id} type="button" aria-pressed={filter===id}
          className={`btn-sm ${filter===id?'btn-lime':'btn-ghost'}`} onClick={()=>{setFilter(id);setLimit(9);}}>{label}</button>)}
      </div>
      {!events && !error && <Card><p role="status" className="text-sm text-white/70">Cargando torneos…</p></Card>}
      {error && <Card className="space-y-3">
        <p role="alert" className="text-sm text-warn">No se pudo consultar el catálogo. Intenta actualizarlo.</p>
        <button type="button" className="btn-ghost btn-sm" onClick={()=>setRetry(value=>value+1)}>Volver a cargar</button>
      </Card>}
      {events && !error && !visible.length && <Card className="flex items-center gap-3">
        <Trophy size={22} className="shrink-0 text-lime" aria-hidden="true" />
        <p className="text-white/75">{filter==='registration'?'No hay inscripciones abiertas en este momento.'
          : filter==='all'?(sport ? 'Aún no hay torneos publicados para esta disciplina.' : 'Aún no hay torneos publicados.'):'No hay torneos para el filtro seleccionado.'}</p>
      </Card>}
      {visible.length>0 && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {visible.slice(0,limit).map(tournament => {
          const open = registrationOpen(tournament);
          const live = tournament.status==='EN_CURSO';
          return <article key={tournament.id} className="glass flex min-w-0 flex-col overflow-hidden transition hover:border-lime/40">
            <div className="h-1.5 bg-gradient-to-r from-lime via-lime/30 to-transparent" aria-hidden="true" />
            <div className="flex flex-1 flex-col gap-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-white/65">
                  {tournament.sports.map(sport => SPORT_LABEL[sport]).join(' / ')}
                </span>
                <Chip tone={open || live?'lime':'mute'}>{open || tournament.status!=='INSCRIPCIONES_ABIERTAS'
                  ? TSTATUS_LABEL[tournament.status] : 'Fuera del plazo de inscripción'}</Chip>
              </div>
              <h3 className="h-display break-words text-2xl">{tournament.name}</h3>
              <ul className="flex-1 space-y-2 text-sm text-white/70">
                <li className="flex items-start gap-2"><CalendarDays size={16} className="mt-0.5 shrink-0 text-lime" aria-hidden="true" />{dateRange(tournament)}</li>
                {(tournament.venue || tournament.city) && <li className="flex items-start gap-2">
                  <MapPin size={16} className="mt-0.5 shrink-0 text-lime" aria-hidden="true" />{[tournament.venue,tournament.city].filter(Boolean).join(' · ')}
                </li>}
              </ul>
              <div className="flex flex-wrap gap-2 border-t border-white/10 pt-4">
                <button type="button" className={`btn-sm ${open?'btn-ghost':'btn-lime'}`} onClick={()=>onTournament(tournament.id,false)}>
                  Ver torneo <ArrowRight size={14} aria-hidden="true" />
                </button>
                {open && <button type="button" className="btn-lime btn-sm" onClick={()=>onTournament(tournament.id,true)}>Ver inscripción</button>}
              </div>
            </div>
          </article>;
        })}
      </div>}
      {visible.length>limit && <button type="button" className="btn-ghost" onClick={()=>setLimit(value=>value+9)}>Ver más torneos</button>}
    </section>;
}

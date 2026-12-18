import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Link, useMatch } from 'react-router-dom';
import { ArrowDown, ArrowUp, Play, Image as ImageIcon, ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, MapPin, Trophy, UserRound, Search, X } from 'lucide-react';
import { SPORT_LABEL, type Sport, type TStatus } from '../../types';
import { Card } from '../../ui/kit';
import { TSTATUS_LABEL } from '../admin/labels';
// Fotos de Pexels: khezez (34079409), Eduardo Holanda (31359585) y ENIO ENGENHEIRO (36824304).
import padelPhoto from '../../assets/landing/padel.webp';
import runningPhoto from '../../assets/landing/running.webp';
import beachPhoto from '../../assets/landing/beach-tennis.webp';
import padelSmall from '../../assets/landing/padel-640.webp';
import runningSmall from '../../assets/landing/running-640.webp';
import beachSmall from '../../assets/landing/beach-tennis-640.webp';
import './PublicLanding.css';
import './CourtLanding.css';
import boxingPhoto from '../../assets/rc056l/boxeo.webp';
import boxingSmall from '../../assets/rc056l/boxeo-640.webp';
import courtMobile from '../../assets/rc056l/mobile.webp';
import courtDesktop from '../../assets/rc056l/desktop.webp';
import wordmark from '../../assets/rc056l/wordmark.png';
import ballImage from '../../assets/rc056l/ball.webp';
import '@fontsource/anton/latin-400.css';

export interface PublicTournament {
  id: string; code:string; name: string; city: string; venue: string; status: TStatus; sports: Sport[];
  start_date: string; end_date: string; reg_open_at: string | null; reg_close_at: string | null;
}

type CatalogRow = PublicTournament & { categories: { sport: Sport }[] };
const FIELDS = 'id,code,name,city,venue,status,sports,start_date,end_date,reg_open_at,reg_close_at,categories(sport)';
const FILTERS = [
  ['all','Todos los torneos'], ['registration','Inscripciones abiertas'], ['live','En juego'], ['finished','Finalizados'],
] as const;
type Filter = typeof FILTERS[number][0];
// Slugs and public content are independent of the transactional Sport enum.
const DISCIPLINES = [
  {name:'Pádel',slug:'padel',sport:'PADEL',source:'PADEL',photo:padelPhoto,small:padelSmall,
    intro:'Dos parejas, una red y paredes que mantienen la pelota en juego.',
    info:'En una cancha cerrada, los rebotes en el cristal cambian la dirección de la pelota. Una buena pareja sabe cuándo defender desde el fondo y cuándo subir a la red para cerrar el punto.'},
  {name:'Running',slug:'running',sport:null,source:'RUNNING',photo:runningPhoto,small:runningSmall,
    intro:'Carreras a pie en las que cada atleta elige su ritmo hasta la meta.',
    info:'En una carrera de ruta, cada corredor completa un recorrido señalizado. El desnivel, la distancia y el ritmo de cada tramo cambian la forma de preparar la carrera.'},
  {name:'Beach Tennis',slug:'beach-tennis',sport:'BEACH_TENNIS',source:'BEACH_TENNIS',photo:beachPhoto,small:beachSmall,
    intro:'Sobre la arena, la pelota se juega en el aire y el punto termina cuando toca el suelo.',
    info:'Las parejas usan palas para devolver la pelota por encima de la red antes de que toque la arena. La cobertura de los espacios y los cambios de dirección son clave en cada volea.'},
  {name:'Boxeo',slug:'boxeo',sport:null,source:'BOXEO',photo:boxingPhoto,small:boxingSmall,
    intro:'Dos rivales miden distancia, defensa y precisión a lo largo de varios asaltos.',
    info:'En el ring, dos boxeadores de una misma división compiten por asaltos. El juego de pies permite encontrar ángulos de ataque y volver a una posición defensiva.'},
] as const satisfies ReadonlyArray<{name:string;slug:string;sport:Sport|null;source:Sport|'RUNNING'|'BOXEO';photo:string;small:string;intro:string;info:string}>;

type Discipline = typeof DISCIPLINES[number];

export function usePublicDiscipline() {
  const match = useMatch('/disciplina/:slug');
  return DISCIPLINES.find(d => d.slug === match?.params.slug);
}

const landingCSS = `
.rc-welcome-shell{background:radial-gradient(ellipse at 89% 0%,#1b241a,transparent 42%),#090c0c}
.rc-welcome-shell>header{background:#090c0cec;backdrop-filter:blur(16px)}
.rc-welcome-shell>header>div,.rc52-home{max-width:96rem;width:100%;margin:auto;padding-inline:clamp(1rem,4vw,4rem)}
.rc-welcome-shell .rc-welcome-title{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
.rc52-home,.rc52-hub,.rc52-catalog{--acid:#cefa42;color:#fafbf6;min-width:0;overflow-wrap:anywhere}
.rc52-home{margin:0 auto;display:flex;flex-direction:column;gap:clamp(.8rem,2.2vh,1.5rem);padding-block:clamp(1rem,3vh,2rem) max(1rem,env(safe-area-inset-bottom));flex:1}
.rc52-top,.rc52-line,.rc52-row,.rc52-caption,.rc52-tag,.rc52-tool,.rc52-heading,.rc52-pass,.rc52-search,.rc52-cta,.rc52-state{display:flex;align-items:center;gap:.72rem}
.rc52-top,.rc52-row,.rc52-heading,.rc52-pass,.rc52-caption,.rc52-cta{justify-content:space-between}
.rc52-line,.rc52-tag,.rc52-state{font:750 .68rem/1.35 system-ui;letter-spacing:.12em;text-transform:uppercase}
.rc52-line{color:var(--acid);gap:.55rem}
.rc52-bars{width:1.42rem;height:.85rem;display:inline-block;transform:skewX(-26deg);background:repeating-linear-gradient(90deg,currentColor 0 21%,transparent 21% 36%)}
.rc52-title{font:850 clamp(1.9rem,7.6vw,4.6rem)/1.03 system-ui;letter-spacing:-.065em;margin:.4rem 0 0;text-wrap:balance}
.rc52-title em{color:var(--acid);font-weight:800}
.rc52-tool,.rc52-cta button,.rc52-pass button,.rc52-filter button,.rc52-search button{min-height:46px;justify-content:center;font-size:.84rem;font-weight:700;border-radius:999px;cursor:pointer}
.rc52-tool,.rc52-pass button{background:#ffffff0e;border:1px solid #ffffff30;padding:.65rem 1rem;box-shadow:inset 0 1px 0 #ffffff24;color:white;flex-shrink:0}
.rc52-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:.7rem;flex:1}
.rc52-cover,.rc52-photo{isolation:isolate;overflow:hidden;position:relative;display:flex;flex-direction:column;justify-content:space-between;border-radius:1.45rem;min-width:0;min-height:clamp(9.4rem,21svh,16rem);padding:clamp(1rem,2.2vw,2rem);background:#22413e;color:#fff}
.rc52-cover[data-d="running"],.rc52-photo[data-d="running"]{background:#313843;--focus:50% 35%}
.rc52-cover[data-d="beach-tennis"],.rc52-photo[data-d="beach-tennis"]{background:#754632;--focus:44% 32%}
.rc52-cover::before,.rc52-photo::before,.rc52-cover::after,.rc52-photo::after{content:'';position:absolute;inset:0;pointer-events:none;border-radius:inherit}
.rc52-cover::before,.rc52-photo::before{z-index:-1;background:linear-gradient(0deg,#04080ae8,transparent 69%),linear-gradient(110deg,#05131373,transparent 58%)}
.rc52-cover::after,.rc52-photo::after{box-shadow:inset 0 0 0 1px #ffffff33,inset 0 2px 0 #ffffff17}
.rc52-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:var(--focus,54% 48%);z-index:-2;filter:saturate(.92) contrast(1.08)}
.rc52-tag,.rc52-arrow{background:#0b1213a8;backdrop-filter:blur(14px);border:1px solid #ffffff55;box-shadow:inset 0 1px 1px #ffffff40;border-radius:50px}
.rc52-tag{align-self:flex-start;padding:.45rem .72rem;gap:.48rem;font-size:.62rem}
.rc52-tag i,.rc52-state i{width:7px;height:7px;border-radius:100%;background:currentColor;flex:none}
.rc52-tag[data-active=true] i{color:var(--acid);box-shadow:0 0 9px #cefa42af}
.rc52-caption{align-items:flex-end;margin-top:1.4rem}
.rc52-index{display:block;color:#fffe;font:600 .64rem/1.4 ui-monospace,monospace;letter-spacing:.1em;margin-bottom:.33rem}
.rc52-sport{font:950 italic clamp(1.85rem,8.6vw,4.3rem)/.97 Arial,system-ui,sans-serif;letter-spacing:-.065em;text-transform:uppercase;display:block;text-shadow:0 2px 14px #0003}
.rc52-arrow{width:clamp(2.9rem,4.6vw,4.5rem);aspect-ratio:1;display:grid;place-items:center;flex:none}
.rc52-arrow svg{width:52%;height:52%}
.rc52-cover:first-child .rc52-arrow,.rc52-cover:hover .rc52-arrow,.rc52-cover:focus-visible .rc52-arrow{background:var(--acid);color:#11180d;border-color:var(--acid)}
.rc52-pick{border:1px solid #ffffff25;padding:.9rem 1rem;background:linear-gradient(105deg,#1c2420,#111616);border-radius:1.35rem;display:grid;gap:.8rem;grid-template-columns:auto minmax(0,1fr);align-items:center}
.rc52-date{padding:.48rem;display:grid;place-items:center;min-width:3.6rem;border:1px solid #d5f99844;border-radius:1rem;color:var(--acid);font:800 .7rem/1.3 system-ui;text-transform:uppercase;background:#d7ff5509}
.rc52-date b{font-size:1.54rem;letter-spacing:-.05em;line-height:1.1}
.rc52-pick h2{font-size:1.08rem;font-weight:750;line-height:1.18;margin:.18rem 0}
.rc52-meta{color:#c3ccca;font-size:.85rem;line-height:1.45}
.rc52-pick>.rc52-tool,.rc52-primary{grid-column:1/-1;background:var(--acid);color:#101509;border:0}
.rc52-hub{display:grid;gap:1.4rem}
.rc52-photo{min-height:clamp(14rem,25vw,22rem);--focus:65% 51%}
.rc52-photo .rc52-sport{font-size:clamp(2.7rem,8.5vw,7.9rem)}
.rc52-photo .rc52-tool{background:#060b0bd1;backdrop-filter:blur(12px)}
.rc52-catalog{display:grid;gap:1rem;grid-template-columns:minmax(0,1fr)}
.rc52-heading{flex-wrap:wrap}
.rc52-heading h2{font-size:clamp(1.65rem,4vw,2.5rem);font-weight:820;letter-spacing:-.045em;line-height:1.1}
.rc52-search{border:1px solid #ffffff2e;background:#ffffff0a;border-radius:1rem;padding:0 .9rem;color:#c6cdca}
.rc52-search:focus-within{border-color:var(--acid)}
.rc52-search input{background:transparent;flex:1;min-width:0;color:white;padding:.85rem 0;outline:none;font-size:1rem}
.rc52-search input::-webkit-search-cancel-button{display:none}
.rc52-filter{display:flex;gap:.4rem;flex-wrap:wrap}
.rc52-filter button{background:#ffffff06;color:#d6dfdb;border:1px solid #ffffff27;padding:.6rem .85rem;display:flex;align-items:center;gap:.5rem}
.rc52-filter button[aria-pressed=true]{color:#101509;background:var(--acid);border-color:transparent}
.rc52-filter small{font-size:.74rem;font-weight:700;opacity:.8}
.rc52-cards{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr))}
.rc52-event{display:flex;flex-direction:column;gap:1rem;min-width:0;border-radius:1.5rem;border:1px solid #ffffff27;background:linear-gradient(128deg,#1a2225,#101414);padding:clamp(1rem,2vw,1.55rem)}
.rc52-event[data-open=true]{background:radial-gradient(ellipse at 105% -20%,#cafa4224,transparent 68%),#131a17;border-color:#bde54870}
.rc52-event h3{font:800 clamp(1.31rem,2.25vw,1.85rem)/1.08 system-ui;letter-spacing:-.045em;text-wrap:balance}
.rc52-state{color:#ced6d3;letter-spacing:.035em;font-size:.7rem;gap:.42rem}
.rc52-event[data-open=true] .rc52-state{color:var(--acid)}
.rc52-event[data-live=true] .rc52-state{color:#ffb596}
.rc52-row,.rc52-pass,.rc52-cta{flex-wrap:wrap}
.rc52-cta{margin-top:auto;border-top:1px solid #ffffff1f;padding-top:1rem;justify-content:flex-start}
.rc52-cta button{flex:1 1 8rem;display:flex;gap:.55rem;max-width:18rem}
.rc52-pass{border-radius:1.5rem;border:1px solid #ffffff23;padding:1.3rem;background:#151b1b}
.rc52-pass h2{font-size:1.1rem;font-weight:740}
.rc52-home :is(button,a):focus-visible,.rc52-hub :is(button,a):focus-visible{outline:3px solid var(--acid);outline-offset:3px}
@media(max-width:34rem){
.rc52-top .rc52-tool{flex-direction:column;gap:.12rem;font-size:.68rem;border-radius:1.05rem;padding:.52rem .72rem}
.rc52-line{font-size:.61rem}
.rc52-filter{display:grid;grid-template-columns:auto auto}
.rc52-filter button{padding:.48rem .3rem;font-size:.74rem;gap:.26rem}
.rc52-pass button{width:100%}
.rc52-home .rc52-title{max-width:10ch}
.rc52-grid{gap:.62rem}
}
@media(min-width:36rem){.rc52-pick{grid-template-columns:auto minmax(0,1fr) auto}.rc52-pick>.rc52-tool{grid-column:auto}}
@media(min-width:53rem){
.rc52-grid{grid-template-columns:1.22fr 1fr;grid-template-rows:repeat(2,minmax(13rem,1fr));min-height:clamp(28rem,55svh,48rem);gap:1rem}
.rc52-cover{border-radius:1.9rem}
.rc52-cover:first-child{grid-row:1/3;--focus:60% 46%}
.rc52-cover .rc52-sport{font-size:clamp(2.2rem,4.3vw,4.3rem)}
.rc52-cover:first-child .rc52-sport{font-size:clamp(4rem,8.8vw,8rem)}
.rc52-cover[data-d="beach-tennis"] .rc52-sport{font-size:clamp(2rem,3.95vw,3.9rem)}
.rc52-cover .rc52-tag{font-size:.7rem}
.rc52-pick{padding:1.1rem 1.4rem;gap:1.15rem}
.rc52-pick h2{font-size:1.28rem}
}
@media(prefers-reduced-motion:no-preference){
.rc52-img,.rc52-arrow,.rc52-tool{transition:transform .48s cubic-bezier(.15,.72,.26,1)}
.rc52-cover:hover .rc52-img{transform:scale(1.055)}
.rc52-cover:hover .rc52-arrow{transform:rotate(10deg)}
.rc52-tool:hover{transform:translateY(-2px)}
}
.rc53{--acid:#d2fa42;--ink:#0b0f10;--g:clamp(1rem,5vw,6rem);color:#f6f7ef;min-width:0;background:radial-gradient(ellipse at 0% 55%,#18211f,transparent 55%),#0a0e0f}
.rc53 :where(a,button,select,input):focus-visible,.rc53-block :focus-visible{outline:3px solid #d2fa42;outline-offset:3px}
.rc53-k{display:flex;align-items:center;gap:.7rem;text-transform:uppercase;letter-spacing:.125em;font:600 .666rem/1.45 ui-monospace,monospace;letter-spacing:.12em}
.rc53-k b{color:var(--acid);font-weight:700}
.rc53-action{display:inline-flex;align-items:center;justify-content:space-between;gap:1.45rem;border-radius:100vw;background:var(--acid);color:#12160e;padding:.9rem 1.15rem;font:bold .875rem/1.2 system-ui;min-height:50px}
.rc53-action svg{transition:transform .45s cubic-bezier(.17,1,.25,1)}
.rc53-action:hover svg{transform:translate(3px,-3px)}
.rc53-links{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem 1.3rem}
.rc53-flat{display:inline-flex;align-items:center;gap:.45rem;font-size:.84rem;font-weight:650;min-height:44px}
.rc53-flat:hover{color:var(--acid)}
.rc53-inner{padding:0 var(--g);width:100%;max-width:108rem;margin:auto}
.rc53-section,.rc53-block{padding:clamp(2.8rem,7vw,7rem) 0;scroll-margin-top:5rem;border-top:1px solid #ffffff26;min-width:0;--acid:#d2fa42;overflow-wrap:anywhere}
.rc53-block h2,.rc53-section>h2,.rc53 .rc52-heading h2{font:400 clamp(2.5rem,7.4vw,6.9rem)/1.07 'Anton',Impact,sans-serif;letter-spacing:-.033em;text-transform:uppercase;margin:.18em 0 .3em}
.rc53-inner .rc52-cards,.rc52-hub .rc52-cards{display:flex;flex-direction:column;gap:0}
:is(.rc53-inner,.rc52-hub) .rc52-event{border:0;border-top:1px solid #ffffff29;border-radius:0;background:transparent;padding:1.6rem 0}
.rc53-block .rc52-filter{display:flex;margin:1rem 0;gap:.5rem}
.rc53-block .rc52-filter button{padding:.5rem 1rem;min-height:44px}
.rc53-block select{max-width:100%;color:#fff;background:#191f21;border:1px solid #ffffff36;border-radius:.7rem;padding:.67rem .9rem;margin:.6rem 0;font-size:1rem}
.rc53-block table{font-variant-numeric:tabular-nums;margin:1rem 0;width:100%;text-align:left;font-size:clamp(.87rem,1.45vw,1.15rem);line-height:1.3}
.rc53-block thead{font:.7rem/1.2 ui-monospace,monospace;text-transform:uppercase;color:#c2c9c7;letter-spacing:.09em}
.rc53-block :is(th,td){border-bottom:1px solid #ffffff25;padding:.96rem .35rem}
.rc53-block td:first-child{color:var(--acid);width:15%;font-weight:700}
.rc53-block :is(th,td):last-child{text-align:right}
.rc53-block button:disabled{opacity:.45}
.rc53-strip{display:flex;align-items:flex-start;gap:1rem;overflow-x:auto;scroll-snap-type:x mandatory;padding:.25rem .2rem 1.3rem;overscroll-behavior-x:contain;margin-top:1.4rem}
.rc53-strip button{flex:none;width:min(69vw,20rem);position:relative;scroll-snap-align:start;text-align:left}
.rc53-strip button:first-child{width:min(81vw,34rem)}
.rc53-strip img{display:block;background:#152020;aspect-ratio:4/5;width:100%;object-fit:cover;border-radius:.6rem;margin-bottom:.85rem;transition:transform .5s cubic-bezier(.16,1,.3,1)}
.rc53-strip button:first-child img{aspect-ratio:1.14}
.rc53-strip button:hover img{transform:scale(.98)}
.rc53-strip .rc53-k{position:absolute;top:1rem;left:1rem;border:1px solid #ffffff40;border-radius:3rem;background:#091011cc;padding:.6rem .85rem}
.rc53-dialog{background:#101616;color:#fff;border:1px solid #ffffff38;margin:auto;padding:1rem;width:fit-content;max-width:94vw;border-radius:1.15rem;max-height:94dvh}
.rc53-dialog::backdrop{background:#030606ee}
.rc53-dialog :is(img,video){max-width:100%;max-height:72dvh;object-fit:contain;margin:auto}
.rc53-dialog>div{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding-bottom:.8rem}
.rc53-out{display:flex;align-items:center;gap:.8rem;flex-wrap:wrap;padding:2.3rem 0 3rem;border-top:1px solid #ffffff26}
.rc53-out button:last-child{margin-left:auto}
.rc52-hub{grid-template-columns:minmax(0,1fr)}
.rc52-hub .rc52-photo .rc52-sport{font:400 clamp(3rem,11vw,9rem)/1.1 'Anton',Impact,sans-serif;letter-spacing:-.04em;transform:skew(-5deg)}
@media(min-width:50rem){
.rc53-action{font-size:.96rem;gap:2.4rem;min-height:56px;padding-inline:1.5rem}
.rc53-links{gap:2rem}
.rc53-inner .rc52-event,.rc52-hub .rc52-event{display:grid;grid-template-columns:minmax(11rem,1fr) minmax(15rem,2fr);align-items:center;column-gap:2rem}
.rc52-event .rc52-row,.rc52-event .rc52-cta{justify-content:flex-start;border-top:none;margin:0;padding:0}
.rc53-block[data-layout=board]{display:grid;grid-template-columns:37% minmax(0,1fr);column-gap:5vw}
.rc53-block[data-layout=board] h2{font-size:clamp(3rem,6.3vw,6.2rem)}
}
@media(prefers-reduced-motion:reduce){.rc53 *,.rc52-hub *,.rc53-block *{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;

function SportPhoto({discipline:d,hero=false}:{discipline:Discipline;hero?:boolean}) {
  return <img className="rc52-img" src={d.photo} srcSet={d.small+' 640w, '+d.photo+' '+(d.slug==='boxeo'?1536:1120)+'w'}
    sizes={hero?'100vw':'(min-width: 53rem) 54vw, 100vw'} decoding="async" alt=""/>;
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
  const result: CatalogRow[] = [];
  let offset = 0;
  while (!signal.aborted) {
    const query = db.from('tournaments').select(FIELDS,{count:'exact'})
      .eq('demo',false).not('status','in','(BORRADOR,ARCHIVADO)');
    if (sport) query.contains('sports', [sport]);
    const { data,error,count } = await query.order('start_date',{ascending:false}).order('id')
      .range(offset,offset+PAGE-1).abortSignal(signal).returns<CatalogRow[]>();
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

const reduced53 = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
type Smooth = { go: (top:number)=>void };
const clamp = (x:number) => Math.min(1,Math.max(0,x));
const ease = (x:number) => x*x*(3-2*x);

/** The net is the seam. Pinning is native CSS, so a touch gesture is never intercepted. */
function useCourt() {
  const scene = useRef<HTMLElement>(null);
  const smooth = useRef<Smooth>();
  const travel = useRef<() => number>(()=>0);
  useEffect(()=>{
    const root=scene.current!;
    const gate=root.querySelector<HTMLElement>('.rcL-gate')!;
    const deck=root.querySelector<HTMLElement>('.rcL-deck')!;
    const pin=root.querySelector<HTMLElement>('.rcL-pin')!;
    const upper=root.querySelector<HTMLElement>('.rcL-high')!;
    const lower=root.querySelector<HTMLElement>('.rcL-low')!;
    const label=root.querySelector<HTMLElement>('.rcL-brand')!;
    const ball=root.querySelector<HTMLElement>('.rcL-ball')!;
    const cue=root.querySelector<HTMLElement>('.rcL-foot')!;
    const photos=Array.from(root.querySelectorAll<HTMLElement>('.rcL-film'));
    const pieces=[upper,lower,label,ball,cue,...photos];
    const reduce=matchMedia('(prefers-reduced-motion:reduce)');
    const desktop=matchMedia('(pointer:fine) and (min-width:56rem) and (min-height:34rem)');
    const header=root.closest('.rc-welcome-shell')?.querySelector('header');
    let start=0,span=1,frame=0,last=-1,version=0,stop=()=>{};
    const draw=(p:number)=>{
      if(p===last || reduce.matches)return;
      last=p;
      const t=ease(clamp((p-.04)/.86));
      const exit=clamp(p*3);
      const zoom=1+.19*t;
      upper.style.transform='translate3d(0,'+(-64*t)+'%,0) scale('+zoom+')';
      lower.style.transform='translate3d(0,'+(40*t)+'%,0) scale('+zoom+')';
      label.style.transform='translate3d(0,'+(-p*54)+'%,0) scale('+(1+p*.2)+')';
      label.style.opacity=String(1-clamp(p*2.3));
      cue.style.transform='translate3d(0,'+(exit*55)+'%,0)';
      cue.style.opacity=String(1-exit);
      ball.style.transform='translate3d('+(-p*180)+'%,'+(-p*(1-p)*410)+'%,0) rotate('+(-p*245)+'deg) scale('+(1+5*p*p)+')';
      ball.style.opacity=String(1-clamp((p-.12)*3.1));
      photos.forEach((photo,i)=>{
        const s=1-ease(clamp((p-.1-i*.055)/.71));
        photo.style.transform='translate3d(0,'+(s*(i%2===0?5:-5))+'%,0) scale('+(1+s*.17)+')';
      });
      const open=p>=.68;
      cue.inert=p>.3;
      gate.inert=open;
      deck.inert=!open;
      if(open && root.dataset.focus==='deck'){
        deck.focus({preventScroll:true});
      }
      if(open||p===0)delete root.dataset.focus;
      gate.style.visibility=p>=.97?'hidden':'visible';
    };
    const update=()=>{ frame=0;draw(clamp((window.scrollY-start)/span)); };
    const onScroll=()=>{ if(!reduce.matches&&!frame)frame=requestAnimationFrame(update); };
    const measure=()=>{
      const bar=header?.offsetHeight??0;
      root.style.setProperty('--bar',bar+'px');
      start=root.getBoundingClientRect().top+window.scrollY-bar;
      span=Math.max(1,root.offsetHeight-pin.offsetHeight);
      travel.current=()=>reduce.matches?deck.getBoundingClientRect().top+window.scrollY-bar:start+span;
      last=-1;
      if(!reduce.matches)update();
    };
    // Desktop enhancement. If the optional chunks fail, scroll remains native.
    async function boot(){
      const ticket=++version;
      stop();stop=()=>{};
      root.classList.toggle('rcL-moving',!reduce.matches);
      if(reduce.matches){
        pieces.forEach(el=>{el.style.removeProperty('opacity');el.style.removeProperty('transform');});
        gate.style.visibility='visible';
        gate.inert=deck.inert=cue.inert=false;
      }
      measure();
      if(reduce.matches||!desktop.matches)return;
      const [{gsap},{ScrollTrigger},{default:Lenis}]=await Promise.all([
        import('gsap'),import('gsap/ScrollTrigger'),import('lenis')
      ]);
      if(version!==ticket)return;
      gsap.registerPlugin(ScrollTrigger);
      const lenis=new Lenis({autoRaf:false,lerp:.14,smoothWheel:true,syncTouch:false,
        prevent:el=>!!el.closest('[data-lenis-prevent],dialog,select,textarea')});
      const tick=(s:number)=>lenis.raf(s*1000);
      stop=()=>{smooth.current=undefined;gsap.ticker.remove(tick);lenis.destroy();};
      lenis.on('scroll',ScrollTrigger.update);
      gsap.ticker.add(tick);
      smooth.current={go:top=>{lenis.resize();lenis.scrollTo(top,{duration:.88});}};
      const context=gsap.context(()=>{
        gsap.utils.toArray<HTMLElement>('.rcL-name',root).forEach((el,i)=>{
          gsap.fromTo(el,{yPercent:46,opacity:.2},{yPercent:0,opacity:1,ease:'none',
            scrollTrigger:{trigger:root,start:()=>start+span*(.27+.05*i),end:()=>start+span*(.68+.05*i),scrub:true,invalidateOnRefresh:true}});
        });
      },root);
      const dispose=stop;
      stop=()=>{context.revert();dispose();};
    }
    const run=()=>{void boot().catch(()=>{stop();measure();});};
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null;
    observer?.observe(root);if(header)observer?.observe(header);
    window.addEventListener('resize',measure);
    window.addEventListener('scroll',onScroll,{passive:true});
    reduce.addEventListener('change',run);
    desktop.addEventListener('change',run);
    run();
    return ()=>{
      version++;stop();observer?.disconnect();cancelAnimationFrame(frame);
      reduce.removeEventListener('change',run);desktop.removeEventListener('change',run);
      window.removeEventListener('resize',measure);window.removeEventListener('scroll',onScroll);
    };
  },[]);
  function jump(id:string){
    const el=document.getElementById(id);
    if(!el)return;
    const isDeck=id==='rcL-disciplines';
    const top=isDeck?travel.current():Math.max(0,el.getBoundingClientRect().top+window.scrollY-84);
    if(isDeck&&scene.current&&!reduced53()&&el.inert)scene.current.dataset.focus='deck';
    else el.focus({preventScroll:true});
    if(smooth.current&&!reduced53())smooth.current.go(top);
    else window.scrollTo({top,behavior:reduced53()?'instant':'smooth'});
  }
  return {scene,jump};
}

type Board53={divisions:string[];division:string;more:boolean;rows:{name:string;place:number|null;points:number;asof:string}[]};
const stamp53=new Intl.DateTimeFormat('es-VE',{dateStyle:'medium',timeZone:'America/Caracas'});
function useData53<T>(db:SupabaseClient,rpc:string,params:Record<string,string|number>){
  const key=JSON.stringify(params);
  const [attempt,again]=useState(0);
  useEffect(()=>{
    const refresh=()=>{if(!document.hidden)again(n=>n+1);};
    document.addEventListener('visibilitychange',refresh);
    return ()=>document.removeEventListener('visibilitychange',refresh);
  },[]);
  const [result,set]=useState<{key:string;error:boolean;data?:T}>();
  useEffect(()=>{
    const ctrl=new AbortController();
    async function load(){
      const {data,error}=await db.rpc(rpc,JSON.parse(key)).abortSignal(ctrl.signal);
      if(!ctrl.signal.aborted){
        const invalid=rpc==='rc053_board'?(!Array.isArray(data?.divisions)||!Array.isArray(data?.rows)):!Array.isArray(data);
        set({key,error:!!error||invalid,data:invalid?undefined:data});
      }
    }
    void load().catch(()=>{if(!ctrl.signal.aborted)set({key,error:true});});
    return ()=>ctrl.abort();
  },[db,rpc,key,attempt]);
  return {...(result?.key===key?result:{}),retry:()=>{set(undefined);again(v=>v+1);}};
}
function Ranking53({db,d}:{db:SupabaseClient;d:Discipline}){
  return d.slug==='boxeo'?<section className="rcL-coming"><h2>Próximamente</h2>
    <p>Rayocero prepara su llegada al ring junto al Consejo Mundial de Boxeo (WBC). Las carteleras y clasificaciones se publicarán cuando estén confirmadas.</p>
  </section>:<ActiveBoard db={db} d={d}/>;
}
function ActiveBoard({db,d}:{db:SupabaseClient;d:Discipline}){
  const [source,setSource]=useState('RAYOCERO');
  const [div,select]=useState('');
  const [page,go]=useState(0);
  const {data:board,error,retry}=useData53<Board53>(db,'rc053_board',{p_sport:d.source,p_source:source,p_div:div,p_page:page});
  return <section className="rc53-block" data-layout="board" aria-label="Clasificación de atletas">
    <div>
      <span className="rc53-k">{d.name}</span><h2>Ranking</h2>
      <div className="rc52-filter" role="group" aria-label="Fuente de clasificación">
        {['RAYOCERO','FVP'].map(s=>s==='FVP'&&d.sport!=='PADEL'?null:
          <button key={s} aria-pressed={source===s} onClick={()=>{setSource(s);go(0);select('');}}>{s==='FVP'?s:'Rayocero'}</button>)}
      </div>
      <p className="rc52-meta">{source==='FVP'?'Federación Venezolana de Pádel · Último registro verificado por atleta. La selección local puede ser parcial.':
        'Rayocero · Puntos acumulados en competencias finalizadas de la misma disciplina, categoría y rama.'}</p>
      {board&&board.divisions.length>0&&<select aria-label="División del ranking" value={board.division} onChange={e=>{select(e.target.value);go(0);}}>
        {board.divisions.map(v=><option key={v}>{v}</option>)}</select>}
    </div>
    <div className="py-4 min-w-0" aria-live="polite">
      {error?<><p>No pudimos consultar esta clasificación.</p><button className="rc53-flat" onClick={retry}>Reintentar <ArrowRight size={16}/></button></>:
      !board?<p>Consultando puntos…</p>:!board.rows.length?<p className="rc52-meta">{source==='FVP'?'Aún no hay registros FVP vigentes publicados en esta división.':'Todavía no hay puntos publicados para esta división.'}</p>:
      <table aria-label={'Clasificación '+source+' '+board.division}>
        <thead><tr><th scope="col">Pos.</th><th scope="col">Atleta</th><th scope="col">Puntos</th></tr></thead>
        <tbody>{board.rows.map((r,i)=><tr key={i}>
          <td>{r.place??'—'}</td><td>{r.name}<small className="block text-xs text-white/65 mt-1">{stamp53.format(new Date(r.asof))}</small></td>
          <td className="font-semibold">{r.points.toLocaleString('es-VE')}</td>
        </tr>)}</tbody>
      </table>}
      {board&&(page>0||board.more)&&<div className="flex justify-between">
        <button className="rc53-flat" disabled={!page} onClick={()=>go(page-1)}>Anterior</button>
        <button className="rc53-flat" disabled={!board.more} onClick={()=>{select(board.division);go(page+1);}}>Siguiente</button>
      </div>}
    </div>
  </section>;
}
type Media53={kind:'foto'|'video';src:string;poster:string;title:string;event:string;caption?:string};
function Archive53({db,d}:{db:SupabaseClient;d:Discipline}){
  const {data,error,retry}=useData53<Media53[]>(db,'rc053_archive',{p_sport:d.source});
  const [selected,open]=useState<Media53>();
  const [failedMedia,broken]=useState(false);
  const track=useRef<HTMLDivElement>(null), modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(selected)modal.current?.showModal();},[selected]);
  const list:Media53[]=[...(data??[]),{kind:'foto',src:d.photo,poster:d.small,title:d.name,event:d.slug==='boxeo'?'Imagen de presentación':'Colección Rayocero'}];
  if(d.slug==='padel')for(const [i,id] of ['0085','0185','0557','0668'].entries()){
    list.push({kind:'video',src:'/highlights/DSC_'+id+'-tv10.mp4',poster:'/rc053/DSC_'+id+'-tv10.webp',
      title:['El saque','Desde el fondo','En defensa','Punto a punto'][i],event:'Pádel · Archivo Rayocero'});
  }
  function shift(dir:number){
    const el=track.current!;
    const slides=Array.from(el.children) as HTMLElement[];
    const limit=el.scrollWidth-el.clientWidth;
    const next=slides.map(item=>item.offsetLeft-slides[0].offsetLeft).filter(x=>dir*(x-el.scrollLeft)>3);
    const target=dir>0?next[0]??0:next.at(-1)??limit;
    el.scrollTo({left:dir>0&&el.scrollLeft>=limit-3?0:target,behavior:reduced53()?'instant':'smooth'});
  }
  return <section className="rc53-block" aria-label="Fotos y videos">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="rc53-k">{d.slug==='boxeo'&&list.length===1?'Fotografía':'Fotos y videos'} · {d.name}</span>
      {list.length>1&&<div className="flex gap-2">{[-1,1].map(dir=><button key={dir} type="button" className="rc52-tool"
        aria-label={dir>0?'Siguiente imagen':'Imagen anterior'} onClick={()=>shift(dir)}>{dir>0?<ArrowRight size={18}/>:<ArrowLeft size={18}/>}</button>)}</div>}
    </div>
    <h2>{d.slug==='running'?'Nuestras carreras':d.slug==='boxeo'?'En el ring':'Nuestros torneos'}</h2>
    {error&&<button className="rc53-flat" onClick={retry}>Reintentar la carga del archivo <ArrowRight size={16}/></button>}
    <div ref={track} className="rc53-strip" data-lenis-prevent-touch>
      {list.map((m,i)=><button key={m.src+i} onClick={()=>{broken(false);open(m);}}>
        <img loading="lazy" decoding="async" src={m.poster||m.src} onError={e=>{if(e.currentTarget.getAttribute('src')!==d.small)e.currentTarget.src=d.small;}} alt=""/>
        <span className="rc53-k">{m.kind==='video'?<Play size={14}/>:<ImageIcon size={14}/>} {m.kind}</span>
        <b className="block text-lg">{m.title}</b><span className="rc52-meta">{m.event}</span>
      </button>)}
    </div>
    <dialog ref={modal} data-lenis-prevent className="rc53-dialog" aria-label={selected?.title} onClose={()=>open(undefined)}>
      {selected&&<><div><b>{selected.title}</b><button autoFocus className="rc52-tool" onClick={()=>modal.current?.close()} aria-label="Cerrar archivo"><X size={18}/></button></div>
        {failedMedia?<p role="alert">Este archivo no está disponible.</p>:selected.kind==='video'?
          <video src={selected.src} controls playsInline preload="metadata" poster={selected.poster} onError={()=>broken(true)}>
            {selected.caption&&<track kind="captions" srcLang="es" src={selected.caption} label="Español"/>}
          </video>:<img src={selected.src} alt={selected.title} onError={()=>broken(true)}/>}
        <p className="rc52-meta pt-2">{selected.event}</p></>}
    </dialog>
  </section>;
}
function Cover({db,onTournament,onProfile}:LandingProps) {
  const {scene,jump}=useCourt();
  const catalog=useCatalog(db);
  const featured=catalog.error?undefined:catalog.events?.filter(t=>catalog.isOpen(t)||t.status==='EN_CURSO').sort(orderEvents(catalog.isOpen))[0];
  const [sport,setSport]=useState<Discipline>(DISCIPLINES[0]);
  const calendar=()=>jump('rc53-calendar');
  const rankings=()=>jump('rc53-ranking');
  const explore=()=>jump('rcL-disciplines');
  return <div className="rc53 rcL" id="rcL-start" tabIndex={-1}>
    <nav className="rcL-nav" aria-label="Accesos rápidos">
      <button type="button" onClick={explore}>Disciplinas</button>
      <button type="button" onClick={calendar}>Calendario</button>
      <button type="button" onClick={rankings}>Ranking</button>
      <button type="button" className="rcL-profile" onClick={onProfile}><UserRound size={16} aria-hidden/>Mi perfil</button>
    </nav>
    <section className="rcL-scene" ref={scene} aria-label="Deportes Rayocero">
      <div className="rcL-pin">
        <div className="rcL-gate">
          {['high','low'].map(side=><picture key={side} aria-hidden="true" className={'rcL-part rcL-'+side}>
            <source media="(max-aspect-ratio: 1/1)" srcSet={courtMobile}/>
            <img src={courtDesktop} alt="" decoding="async"/>
          </picture>)}
          <div className="rcL-brand"><img src={wordmark} width="1043" height="185" alt="Rayocero"/></div>
          <div className="rcL-orbit" aria-hidden><img src={ballImage} alt="" className="rcL-ball"/></div>
          <div className="rcL-foot">
            <button type="button" className="rcL-enter" onClick={explore}>
              <span><ArrowDown size={19} strokeWidth={2.25} aria-hidden/></span>Explorar disciplinas
            </button>
            <nav aria-label="Acceso directo a disciplinas" className="rcL-rail">
              {DISCIPLINES.map(d=><Link key={d.slug} to={'/disciplina/'+d.slug}>
                {d.name}<ArrowUpRight size={16} aria-hidden/></Link>)}
            </nav>
          </div>
        </div>
        <div className="rcL-deck" id="rcL-disciplines" tabIndex={-1} role="region" aria-label="Elige tu disciplina">
          {DISCIPLINES.map(d=>{
            const open=!catalog.error&&catalog.events?.some(t=>d.sport&&t.sports.includes(d.sport)&&
              t.categories.some(c=>c.sport===d.sport)&&catalog.isOpen(t));
            return <Link to={'/disciplina/'+d.slug} className="rcL-lane" data-sport={d.slug} key={d.slug}>
              <div className="rcL-film"><img alt="" src={d.slug==='padel'?'/courts-hero-v1.webp':d.photo}
                srcSet={d.slug==='padel'?undefined:d.small+' 640w, '+d.photo+' '+(d.slug==='boxeo'?1536:1120)+'w'}
                sizes="(min-width: 60rem) 28vw, (min-width: 38rem) 50vw, 100vw" decoding="async" loading="lazy"/></div>
              <span className="rcL-arrow"><ArrowUpRight size={23} aria-hidden/></span>
              <div className="rcL-description">
                {open?<span className="rcL-tag">Inscripciones abiertas</span>:d.slug==='boxeo'?<span className="rcL-tag">Próximamente</span>:null}
                <h2 className="rcL-name">{d.name}</h2>
                <p>{d.intro}</p>
              </div>
            </Link>;
          })}
        </div>
      </div>
    </section>
    <div className="rc53-inner">
      <div className="rc53-section" tabIndex={-1} id="rc53-calendar">
        <span className="rc53-k">Calendario deportivo</span>
        {featured&&<article className="rc52-pick my-6">
          <div className="rc52-date"><b>{featured.start_date.slice(-2)}</b>
            {new Date(featured.start_date+'T12:00:00Z').toLocaleDateString('es-VE',{month:'short',timeZone:'UTC'})}</div>
          <div><span className="rc52-line">{catalog.isOpen(featured)?'Inscripciones abiertas':'En juego'} · {featured.sports.map(s=>SPORT_LABEL[s]).join(' / ')}</span>
            <h2>{featured.name}</h2><p className="rc52-meta">{[featured.city,dateRange(featured)].filter(Boolean).join(' · ')}</p></div>
          <button type="button" className="rc52-tool" onClick={()=>onTournament(featured.id,catalog.isOpen(featured))}>
            {catalog.isOpen(featured)?'Inscribirme':'Ver torneo'} <ArrowRight size={17} aria-hidden/></button>
        </article>}
        <EventList53 catalog={catalog} onTournament={onTournament}/>
      </div>
      <div tabIndex={-1} id="rc53-ranking" className="scroll-mt-24">
        <div className="rc52-filter pb-5" role="group" aria-label="Disciplina del ranking y archivo">
          {DISCIPLINES.map(d=><button key={d.slug} aria-pressed={sport===d} onClick={()=>setSport(d)}>{d.name}</button>)}
        </div>
        <Ranking53 key={sport.slug} db={db} d={sport}/>
        <Archive53 key={'archive-'+sport.slug} db={db} d={sport}/>
      </div>
      <footer className="rc53-out"><button className="rc53-action" onClick={onProfile}>Mi perfil <ArrowUpRight size={20}/></button>
        <button className="rc52-tool" onClick={calendar}>Competencias</button>
        <button aria-label="Volver arriba" className="rc52-tool" onClick={()=>jump('rcL-start')}><ArrowUp size={17}/></button>
      </footer>
    </div>
  </div>;
}

export default function PublicLanding(props:LandingProps) {
  const discipline=usePublicDiscipline();
  const {db,onTournament,onProfile,catalogOnly}=props;
  useEffect(()=>{if(!catalogOnly)window.scrollTo({top:0,behavior:'instant'});},[discipline,catalogOnly]);
  return <><style>{landingCSS}</style>
    {catalogOnly ? <TournamentCatalog db={db} onTournament={onTournament} sport={discipline?.sport ?? undefined}/>
      : !discipline ? <Cover {...props}/> : <div className="rc52-hub">
        <div className="rc52-photo" data-d={discipline.slug}>
          <SportPhoto discipline={discipline} hero/>
          <Link className="rc52-tool self-start" to="/"><ArrowLeft size={16} aria-hidden/>Disciplinas</Link>
          <h1 className="rc52-sport">{discipline.name}</h1>
        </div>
        <div className="rcL-story"><p>{discipline.info}</p>
          {discipline.sport&&<button type="button" className="rc53-action" onClick={()=>{
            const section=document.getElementById('rcL-events');
            section?.focus({preventScroll:true});
            section?.scrollIntoView({behavior:reduced53()?'instant':'smooth'});
          }}>Ver torneos <ArrowDown size={18} aria-hidden/></button>}
        </div>
        {discipline.sport ? <div tabIndex={-1} id="rcL-events" className="scroll-mt-24"><TournamentCatalog key={discipline.sport} db={db} onTournament={onTournament} sport={discipline.sport}/></div>
          : discipline.slug==='boxeo' ? null
          : <section className="rc52-pass"><div><h2>Calendario de carreras</h2><p className="rc52-meta">Próximamente publicaremos las carreras de Rayocero.</p></div></section>}
        <Ranking53 key={discipline.slug} db={db} d={discipline}/>
        <Archive53 key={'archive-'+discipline.slug} db={db} d={discipline}/>
        <section className="rc52-pass"><div><h2>Mi perfil de atleta</h2>
          <p className="rc52-meta">Consulta tu código QR, tus inscripciones y tus avisos.</p></div>
          <button type="button" className="rc52-tool" onClick={onProfile}><UserRound size={17} aria-hidden/>Ir a mi perfil</button>
        </section>
      </div>}
  </>;
}

function orderEvents(isOpen:(t:CatalogRow)=>boolean) {
  const group=(t:CatalogRow)=>isOpen(t)?0:t.status==='EN_CURSO'?1:t.status==='FINALIZADO'?3:2;
  return (a:CatalogRow,b:CatalogRow)=>group(a)-group(b) ||
    (group(a)===3 ? b.start_date.localeCompare(a.start_date) : a.start_date.localeCompare(b.start_date)) || a.name.localeCompare(b.name);
}

function useCatalog(db:SupabaseClient, sport?:Sport) {
  const [events,setEvents] = useState<CatalogRow[]>();
  const [enabled,setEnabled] = useState(new Set<string>());
  const [unavailable,setUnavailable] = useState(false);
  const [error,setError] = useState('');
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    let loading = false;
    async function refresh() {
      if (request.signal.aborted || loading) return;
      loading = true;
      try {
        const [rows, availability] = await Promise.allSettled([
          readCatalog(db,request.signal,sport),
          db.rpc('rc4_open_events').abortSignal(request.signal),
        ]);
        if (request.signal.aborted) return;
        if (rows.status === 'rejected') {
          setError('No se pudo actualizar el catálogo.');
          setEnabled(new Set());
          return;
        }
        setEvents(rows.value.map(t=>({...t,categories:t.categories ?? []})));
        setError('');
        const result = availability.status === 'fulfilled' ? availability.value : null;
        const verified = result && !result.error && Array.isArray(result.data);
        setEnabled(new Set<string>(verified ? result.data : []));
        setUnavailable(!verified);
      } finally { loading = false; }
    }
    const onVisible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = window.setInterval(onVisible, 30000);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange',onVisible);
    window.addEventListener('rayocero:catalogo',onVisible);
    return () => {
      request.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus',onVisible);
      document.removeEventListener('visibilitychange',onVisible);
      window.removeEventListener('rayocero:catalogo',onVisible);
    };
  },[db,retry,sport]);
  const isOpen = (t: CatalogRow) => t.status === 'INSCRIPCIONES_ABIERTAS' && enabled.has(t.id)
    && t.categories.some(category => sport ? category.sport===sport : t.sports.includes(category.sport));

  return {events,error,unavailable,isOpen,retry:()=>setRetry(v=>v+1)};
}

function TournamentCatalog({ db, onTournament, sport }: Pick<LandingProps, 'db' | 'onTournament'> & { sport?: Sport }) {
  const catalog=useCatalog(db,sport);
  return <EventList53 catalog={catalog} onTournament={onTournament} sport={sport}/>;
}
function EventList53({catalog,onTournament,sport}:{catalog:ReturnType<typeof useCatalog>;onTournament:LandingProps['onTournament'];sport?:Sport}) {
  const {events,error,unavailable,isOpen,retry}=catalog;
  const [filter,setFilter]=useState<Filter>('all');
  const [search,setSearch]=useState('');
  const [limit,setLimit]=useState(9);
  const fold=(value:string)=>value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
  const searched=(events ?? []).filter(t=>fold([t.code,t.name,t.city,t.venue].join(' ')).includes(fold(search.trim())));
  const matches=(t:CatalogRow,f:Filter)=>f==='all'||(f==='registration'&&isOpen(t))||
    (f==='live'&&t.status==='EN_CURSO')||(f==='finished'&&t.status==='FINALIZADO');
  const visible=searched.filter(t=>matches(t,filter)).sort(orderEvents(isOpen));
  return <section aria-labelledby="courts-catalog" className="rc52-catalog">
    <div className="rc52-heading"><h2 id="courts-catalog">{sport?'Torneos':'Competencias'}</h2>
      {events && !error && <p className="rc52-meta" role="status">{visible.length} {visible.length===1?'torneo':'torneos'}</p>}
    </div>
    <div className="rc52-search"><Search aria-hidden size={19}/>
      <input type="search" aria-label="Buscar torneos" placeholder="Torneo, ciudad, código o sede" value={search} onChange={e=>{setSearch(e.target.value);setLimit(9)}}/>
      {search && <button type="button" aria-label="Limpiar búsqueda" onClick={()=>{setSearch('');setLimit(9)}}><X size={18}/></button>}
    </div>
    <div className="rc52-filter" role="group" aria-label="Filtrar torneos">
      {FILTERS.map(([id,label])=><button key={id} type="button" aria-pressed={filter===id} onClick={()=>{setFilter(id);setLimit(9)}}>
        {label}{events && !error && !(id==='registration'&&unavailable) && <small aria-hidden>{searched.filter(t=>matches(t,id)).length}</small>}
      </button>)}
    </div>
    {unavailable && !error && <p role="status">No pudimos comprobar las inscripciones. <button className="btn-ghost" onClick={retry}>Reintentar</button></p>}
    {!events && !error && <p role="status">Cargando torneos…</p>}
    {error && <Card><p role="alert">{error}</p><button type="button" className="btn-ghost" onClick={retry}>Volver a cargar</button></Card>}
    {events && !error && !visible.length && !(unavailable && filter==='registration') && <div className="rc52-pass">
      <p>{search.trim()?'No encontramos torneos con esos datos.':filter==='registration'?'No hay inscripciones abiertas en este momento.':
        filter==='all'?'Aún no hay torneos publicados.':'No hay torneos para este filtro.'}</p>
      {(search || filter!=='all') && <button type="button" onClick={()=>{setSearch('');setFilter('all');setLimit(9)}}>Ver todos</button>}
    </div>}
    {!error && <div className="rc52-cards">
      {visible.slice(0,limit).map(t=>{
        const open=isOpen(t);
        const count=t.categories.filter(c=>!sport || c.sport===sport).length;
        return <article key={t.id} className="rc52-event" data-open={open} data-live={t.status==='EN_CURSO'}>
          <div className="rc52-row"><span className="rc52-state"><i aria-hidden/>{open || t.status!=='INSCRIPCIONES_ABIERTAS'?
            TSTATUS_LABEL[t.status] : unavailable?'Disponibilidad por verificar':'Inscripción web no disponible'}</span>
            <span className="rc52-meta">{t.sports.map(s=>SPORT_LABEL[s]).join(' / ')}</span></div>
          <h3>{t.name}</h3>
          <ul className="rc52-meta space-y-2">
            <li className="flex gap-2"><CalendarDays size={17} className="shrink-0 text-lime" aria-hidden/>{dateRange(t)}</li>
            {(t.venue||t.city) && <li className="flex gap-2"><MapPin size={17} className="shrink-0 text-lime" aria-hidden/>{[t.venue,t.city].filter(Boolean).join(' · ')}</li>}
            {count>0 && <li className="flex gap-2"><Trophy size={17} className="shrink-0 text-lime" aria-hidden/>{count} {count===1?'categoría':'categorías'}</li>}
          </ul>
          <div className="rc52-cta">
            {open && <button type="button" className="rc52-primary" onClick={()=>onTournament(t.id,true)}>Inscribirme <ArrowUpRight size={16}/></button>}
            <button type="button" className="rc52-tool" onClick={()=>onTournament(t.id,false)}>Ver torneo <ArrowRight size={15}/></button>
          </div>
        </article>;
      })}
    </div>}
    {!error && visible.length>limit && <button type="button" className="btn-ghost" onClick={()=>setLimit(n=>n+9)}>Ver más torneos</button>}
  </section>;
}

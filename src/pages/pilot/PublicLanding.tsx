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
.rc53-bar{position:fixed;z-index:36;right:var(--g);top:.5rem;display:flex;align-items:center;gap:1.5rem}
.rc53-bar>button:not(:last-child){display:none}
.rc53-bar .rc52-tool{min-height:44px;font-size:.8rem}
.rc53-stage{position:relative;isolation:isolate}
.rc53-panel{position:relative;isolation:isolate;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-end;min-height:clamp(28rem,72svh,46rem);padding:var(--g);padding-bottom:max(2.4rem,6svh);overflow:hidden;background:#10181b;border-bottom:1px solid #ffffff40}
.rc53-panel:first-of-type{min-height:max(30rem,calc(100svh - 6.8rem))}
.rc53-pic,.rc53-pic>img,.rc53-panel:after,.rc53-stage:after{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.rc53-pic{z-index:-3}
.rc53-pic>img{object-fit:cover;object-position:80% 50%}
.rc53-panel[data-i="1"] img{object-position:49% 49%}
.rc53-panel[data-i="2"] img{object-position:34% 50%}
.rc53-panel:after{content:"";z-index:-2;background:linear-gradient(0deg,#060a0bf7,#060b0c68 48%,transparent 80%),linear-gradient(120deg,#07101165,transparent 60%)}
.rc53-stage:after{content:"";z-index:3;opacity:.105;background:url("data:image/svg+xml,%3Csvg viewBox='0 0 140 140' width='140' height='140' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.82' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Cpath fill='%23fff' filter='url(%23n)' d='M0 0h140v140H0z'/%3E%3C/svg%3E")}
.rc53-k{display:flex;align-items:center;gap:.7rem;text-transform:uppercase;letter-spacing:.125em;font:600 .666rem/1.45 ui-monospace,monospace;letter-spacing:.12em}
.rc53-k b{color:var(--acid);font-weight:700}
.rc53-id{position:absolute;inset:1.5rem var(--g) auto;justify-content:space-between;text-shadow:0 1px 7px #000}
.rc53-stroke{color:var(--acid);height:1px;width:3rem;background:currentColor}
.rc53-type{font:400 clamp(5rem,31vw,12rem)/1.1 'Anton',Impact,sans-serif;display:block;letter-spacing:-.018em;margin:.15em 0 .17em -.012em;transform:skew(-6deg);text-transform:uppercase}
.rc53-type>span{display:block;overflow:hidden;padding-inline:.03em .1em}
.rc53-type i{display:block;font-style:normal}
.rc53-type strong{font-weight:inherit;color:var(--acid)}
.rc53-panel[data-i="1"] .rc53-type{font-size:clamp(4.4rem,25vw,10.5rem)}
.rc53-panel[data-i="2"] .rc53-type{font-size:clamp(4rem,23vw,9.5rem);line-height:1.03}
.rc53-action{display:inline-flex;align-items:center;justify-content:space-between;gap:1.45rem;border-radius:100vw;background:var(--acid);color:#12160e;padding:.9rem 1.15rem;font:bold .875rem/1.2 system-ui;min-height:50px}
.rc53-action svg{transition:transform .45s cubic-bezier(.17,1,.25,1)}
.rc53-action:hover svg{transform:translate(3px,-3px)}
.rc53-links{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem 1.3rem}
.rc53-flat{display:inline-flex;align-items:center;gap:.45rem;font-size:.84rem;font-weight:650;min-height:44px}
.rc53-flat:hover{color:var(--acid)}
.rc53-dock{position:absolute;inset:auto 0 0;z-index:4;display:flex;align-items:center;padding:0 var(--g);background:#0a1010b0;backdrop-filter:blur(14px);border-top:1px solid #ffffff3b;gap:4vw}
.rc53-dock a{position:relative;display:flex;flex:1;align-items:center;gap:.6rem;padding:1.3rem 0;min-height:5.5rem;font:600 clamp(.95rem,1.5vw,1.3rem)/1.1 system-ui;letter-spacing:-.02em;white-space:nowrap;color:#e3e7e5}
.rc53-dock small{font:500 .65rem/1 ui-monospace,monospace;color:var(--acid);align-self:flex-start}
.rc53-dock a:hover,.rc53-dock a[aria-current]{color:var(--acid)}
.rc53-dock a svg{margin-left:auto}
.rc53-dock a:before{content:"";height:3px;position:absolute;background:var(--acid);inset:-2px 0 auto;transform:scaleX(0);transform-origin:0 50%;transition:transform .5s cubic-bezier(.16,1,.3,1)}
.rc53-dock :is(a:hover,a[aria-current]):before{transform:scaleX(1)}
.rc53-dock button{display:none}
.rc53-stage:not(.is-pinned) .rc53-dock{position:sticky;top:3.75rem;gap:.7rem;justify-content:space-between;background:#0b1111f5}
.rc53-stage:not(.is-pinned) .rc53-dock a{font-size:.8rem;min-height:3rem;padding:.9rem 0;flex:0 1 auto}
.rc53-stage:not(.is-pinned) .rc53-dock svg,.rc53-stage:not(.is-pinned) .rc53-dock small{display:none}
.rc53-stage.is-pinned{height:calc(100svh - 4.25rem);min-height:30rem;overflow:hidden}
.rc53-stage.is-pinned .rc53-panel{position:absolute;inset:0;min-height:0;padding-bottom:6.3rem;justify-content:center}
.rc53-stage.is-pinned .rc53-dock button{display:flex}
.rc53-stage.is-pinned .rc53-panel:not(:first-of-type){clip-path:inset(0 0 100% 0)}
.rc53-progress{position:absolute;right:var(--g);bottom:7rem;z-index:2;width:2px;height:7rem;background:#ffffff42;display:none}
.is-pinned .rc53-progress{display:block}
.rc53-progress i{display:block;height:100%;background:var(--acid);transform-origin:top}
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
.rc53-bar{top:.75rem}
.rc53-bar>button:not(:last-child){display:inline-flex}
.rc53-id{top:2rem}
.rc53-panel:after{background:linear-gradient(90deg,#030909d9,transparent 78%),linear-gradient(0deg,#05080ad9,transparent 35%,transparent 80%,#080c0e66)}
.rc53-panel{justify-content:center;min-height:84svh}
.rc53-panel[data-i="1"] img{object-position:50% 33%;margin-left:19%;mask-image:linear-gradient(90deg,transparent,#000 26%)}
.rc53-panel[data-i="2"] img{object-position:50% 44%;transform:scaleX(-1)}
.rc53-type{font-size:min(23vw,37svh)}
.rc53-panel[data-i="1"] .rc53-type{font-size:min(18.5vw,34svh)}
.rc53-panel[data-i="2"] .rc53-type{font-size:min(14vw,21svh)}
.rc53-action{font-size:.96rem;gap:2.4rem;min-height:56px;padding-inline:1.5rem}
.rc53-links{gap:2rem}
.rc53-stage:not(.is-pinned) .rc53-dock{top:4.25rem;justify-content:space-around}
.rc53-stage:not(.is-pinned) .rc53-dock a{font-size:1rem}
.rc53-inner .rc52-event,.rc52-hub .rc52-event{display:grid;grid-template-columns:minmax(11rem,1fr) minmax(15rem,2fr);align-items:center;column-gap:2rem}
.rc52-event .rc52-row,.rc52-event .rc52-cta{justify-content:flex-start;border-top:none;margin:0;padding:0}
.rc53-block[data-layout=board]{display:grid;grid-template-columns:37% minmax(0,1fr);column-gap:5vw}
.rc53-block[data-layout=board] h2{font-size:clamp(3rem,6.3vw,6.2rem)}
}
@media(prefers-reduced-motion:reduce){.rc53 *,.rc52-hub *,.rc53-block *{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
@media(min-width:22rem) and (max-width:49.99rem){.rc53-bar{gap:.96rem}.rc53-bar>button:nth-child(2){display:flex;font-size:.78rem}}
@media(max-width:22rem){.rc53-links{gap:.3rem .65rem}.rc53-action{gap:.5rem;padding-inline:.8rem}.rc53-links .rc53-flat{font-size:.75rem}}
`;

function SportPhoto({discipline:d,hero=false}:{discipline:Discipline;hero?:boolean}) {
  return <img className="rc52-img" src={d.photo} srcSet={`${d.small} 640w, ${d.photo} 1120w`}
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

const reduced53=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
function jump53(id:string){
  const target=document.getElementById(id);
  target?.focus({preventScroll:true});
  target?.scrollIntoView({behavior:reduced53()?'instant':'smooth',block:'start'});
}
function useStory53(){
  const stage=useRef<HTMLDivElement>(null);
  const [chapter,change]=useState(-1);
  useEffect(()=>{
    const root=stage.current!;
    const desktop=matchMedia('(min-width:56rem) and (min-height:39rem) and (prefers-reduced-motion:no-preference) and (pointer:fine)');
    const reduced=matchMedia('(prefers-reduced-motion:reduce)');
    let revision=0,stop=()=>{};
    async function mount(){
      const version=++revision;
      stop();stop=()=>{};change(-1);
      if(reduced.matches)return;
      const panels=Array.from(root.querySelectorAll<HTMLElement>('.rc53-panel'));
      if(!desktop.matches){
        const observer=new IntersectionObserver(entries=>entries.forEach(e=>{
          if(!e.isIntersecting)return;
          observer.unobserve(e.target);
          e.target.querySelectorAll('h2 i').forEach((word,i)=>word.animate([
            {transform:'translateY(65%)',opacity:.2},{transform:'translateY(0)',opacity:1}
          ],{duration:470,delay:i*60,easing:'cubic-bezier(.2,.8,.2,1)'}));
        }),{threshold:.2});
        panels.forEach(p=>observer.observe(p));
        stop=()=>{observer.disconnect();root.getAnimations({subtree:true}).forEach(a=>a.cancel());};
        return;
      }
      const [{gsap},{ScrollTrigger},{default:Lenis}]=await Promise.all([import('gsap'),import('gsap/ScrollTrigger'),import('lenis')]);
      if(revision!==version)return;
      gsap.registerPlugin(ScrollTrigger);
      root.classList.add('is-pinned');
      const lenis=new Lenis({autoRaf:false,lerp:.115,smoothWheel:true,syncTouch:false,prevent:el=>!!el.closest('[data-lenis-prevent]')});
      const tick=(sec:number)=>lenis.raf(sec*1000);
      lenis.on('scroll',ScrollTrigger.update);
      gsap.ticker.add(tick);
      const ctx=gsap.context(()=>{},root);
      stop=()=>{
        gsap.ticker.remove(tick);lenis.destroy();ctx.revert();
        root.classList.remove('is-pinned');
        panels.forEach(p=>{p.inert=false;});
      };
      ctx.add(()=>{
        let last=-1;
        function pick(idx:number){
          if(idx===last)return;
          last=idx;change(idx);
          panels.forEach((p,i)=>{p.inert=i!==idx;});
        }
        pick(0);
        gsap.fromTo(panels[0].querySelectorAll('h2 i'),{yPercent:100},{yPercent:0,ease:'expo.out',duration:.8,stagger:.08});
        const tl=gsap.timeline({defaults:{ease:'none'},scrollTrigger:{trigger:root,start:'top 68px',end:()=>'+='+Math.round(innerHeight*2.25),
          pin:true,scrub:.32,invalidateOnRefresh:true,anticipatePin:1}});
        tl.eventCallback('onUpdate',()=>pick(tl.time()<.98?0:tl.time()<2.28?1:2));
        tl.fromTo('.rc53-progress i',{scaleY:.025},{scaleY:1,duration:3.35},0);
        panels.forEach((p,i)=>{
          const start=i*1.3;
          if(i){
            tl.fromTo(p,{clipPath:'inset(0% 0% 100% 0%)'},{clipPath:'inset(0% 0% 0% 0%)',duration:.65},start-.65);
            tl.fromTo(p.querySelectorAll('h2 i'),{yPercent:108},{yPercent:0,duration:.44,stagger:.055,ease:'power2.out'},start-.31);
          }
          tl.fromTo(p.querySelector('.rc53-pic'),{scale:1.04,yPercent:1},{scale:1.16,yPercent:-5,duration:i===2?1.4:1.95},i?start-.65:0);
          if(i!==2)tl.to(p.querySelector('.rc53-copy'),{yPercent:-17,opacity:.12,duration:.57},start+.65);
        });
      });
      lenis.resize();
    }
    const run=()=>{const job=mount(),token=revision;void job.catch(()=>{if(token===revision){stop();root.classList.remove('is-pinned');change(-1);}});};
    run();
    desktop.addEventListener('change',run);reduced.addEventListener('change',run);
    return ()=>{revision++;stop();desktop.removeEventListener('change',run);reduced.removeEventListener('change',run);};
  },[]);
  return {stage,chapter};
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
  const [source,setSource]=useState('RAYOCERO');
  const [div,select]=useState('');
  const [page,go]=useState(0);
  const {data:board,error,retry}=useData53<Board53>(db,'rc053_board',{p_sport:d.sport??'RUNNING',p_source:source,p_div:div,p_page:page});
  return <section className="rc53-block" data-layout="board" aria-label="Clasificación de atletas">
    <div>
      <span className="rc53-k"><b>02 /</b> {d.name}</span><h2>Ranking</h2>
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
  const {data,error,retry}=useData53<Media53[]>(db,'rc053_archive',{p_sport:d.sport??'RUNNING'});
  const [selected,open]=useState<Media53>();
  const [failedMedia,broken]=useState(false);
  const track=useRef<HTMLDivElement>(null), modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(selected)modal.current?.showModal();},[selected]);
  const list:Media53[]=[...(data??[]),{kind:'foto',src:d.photo,poster:d.small,title:d.name,event:'Colección Rayocero'}];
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
      <span className="rc53-k"><b>03 /</b> Fotos y videos · {d.name}</span>
      {list.length>1&&<div className="flex gap-2">{[-1,1].map(dir=><button key={dir} type="button" className="rc52-tool"
        aria-label={dir>0?'Siguiente imagen':'Imagen anterior'} onClick={()=>shift(dir)}>{dir>0?<ArrowRight size={18}/>:<ArrowLeft size={18}/>}</button>)}</div>}
    </div>
    <h2>{d.slug==='running'?'Nuestras carreras':'Nuestros torneos'}</h2>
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
  const {stage,chapter}=useStory53();
  const catalog=useCatalog(db);
  const featured=catalog.error?undefined:catalog.events?.filter(t=>catalog.isOpen(t)||t.status==='EN_CURSO').sort(orderEvents(catalog.isOpen))[0];
  const [sport,setSport]=useState<Discipline>(DISCIPLINES[0]);
  const calendar=()=>jump53('rc53-calendar');
  const rankings=()=>jump53('rc53-ranking');
  return <div className="rc53">
    <nav className="rc53-bar" aria-label="Accesos rápidos">
      <button className="rc53-flat" onClick={calendar}>Competencias</button>
      <button className="rc53-flat" onClick={rankings}>Ranking</button>
      <button type="button" className="rc52-tool" onClick={onProfile}><UserRound size={16}/>Mi perfil</button>
    </nav>
    <div ref={stage} className="rc53-stage">
      <nav className="rc53-dock" aria-label="Elige tu disciplina">
        {DISCIPLINES.map((d,i)=><Link key={d.slug} aria-current={chapter===i?'step':undefined} to={'/disciplina/'+d.slug}>
          <small aria-hidden>0{i+1}</small>{d.name}<ArrowUpRight size={19} aria-hidden/></Link>)}
        <button onClick={calendar} className="rc53-k">Calendario <ArrowDown size={16}/></button>
      </nav>
      {DISCIPLINES.map((d,i)=><section className="rc53-panel" key={d.slug} data-i={i} aria-label={d.name}>
        <div className="rc53-pic">{i===0?<img src="/courts-hero-v1.webp" alt="" decoding="async"/>:
          <img alt="" loading="lazy" src={d.photo} srcSet={d.small+' 640w, '+d.photo+' 1120w'} sizes="100vw" decoding="async"/>}</div>
        <div className="rc53-id rc53-k"><span className="flex items-center gap-3"><i className="rc52-bars"/>Rayocero Sports</span>
          <span><b>0{i+1}</b> / 03</span></div>
        <div className="rc53-copy">
          <div className="rc53-k"><span className="rc53-stroke"/>{!catalog.error&&catalog.events?.some(t=>d.sport&&t.sports.includes(d.sport)&&t.categories.some(c=>c.sport===d.sport)&&catalog.isOpen(t))?'Inscripciones abiertas':['En cancha','En ruta','En la arena'][i]}</div>
          <h2 className="rc53-type" aria-label={d.name}>{d.name.split(' ').map((w,j,all)=>
            <span key={w} aria-hidden><i>{w}{j===all.length-1&&<strong>.</strong>}</i></span>)}</h2>
          <div className="rc53-links">
            <Link to={'/disciplina/'+d.slug} className="rc53-action">Explorar {d.name.toLowerCase()}<ArrowUpRight size={20} aria-hidden/></Link>
            <button onClick={calendar} className="rc53-flat">Ver eventos <ArrowDown size={16}/></button>
          </div>
        </div>
      </section>)}
      <div className="rc53-progress" aria-hidden><i/></div>
    </div>
    <div className="rc53-inner">
      <div className="rc53-section" tabIndex={-1} id="rc53-calendar">
        <span className="rc53-k"><b>01 /</b> Calendario deportivo</span>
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
        <button aria-label="Volver arriba" className="rc52-tool" onClick={()=>window.scrollTo({top:0,behavior:reduced53()?'instant':'smooth'})}><ArrowUp size={17}/></button>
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
        {discipline.sport ? <TournamentCatalog key={discipline.sport} db={db} onTournament={onTournament} sport={discipline.sport}/>
          : <section className="rc52-pass"><div><h2>Calendario de carreras</h2><p className="rc52-meta">Próximamente publicaremos las carreras de Rayocero.</p></div></section>}
        <Ranking53 key={discipline.slug} db={db} d={discipline}/>
        <Archive53 key={'archive-'+discipline.slug} db={db} d={discipline}/>
        <section className="rc52-pass"><div><h2>Mi perfil de atleta</h2>
          <p className="rc52-meta">Tu QR de llegada, tus próximos juegos y el saldo de tu pareja.</p></div>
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

import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Maximize, Pause, Play, Tv } from 'lucide-react';
import { standings, type RRResult } from '../../engine/roundrobin';
import { validateMatch, type Ruleset, type SetScore } from '../../engine/scoring';
import { dateKey, fmtDateLong, fmtTime12 } from '../../lib/time';
import { Logo } from '../../ui/kit';
import { OfficialResultCard, readOfficialResults, type OfficialResult } from './OfficialResults';
import './RayoceroTV.css';

interface Game {
  id: string; draw_id: string; category_id: string; number: number; round_name: string;
  group_id: string | null; draw_kind: string; status: string; mstatus: string;
  slot_a: string | null; slot_b: string | null; winner: string | null;
  home: string | null; away: string | null; court: string | null;
  sets: SetScore[]; starts_at: string | null; actual_end: string | null;
}
interface Category { id: string; name: string; rules: Ruleset }
interface Feed { name: string; tz: string; as_of: string; categories: Category[]; matches: Game[]; official?: OfficialResult[] }
interface Board {
  id: string; title: string; subtitle: string; duration: number;
  games?: Game[]; official?: OfficialResult[]; upcoming?: boolean;
  table?: ReturnType<typeof standings>; names?: Map<string, string>;
}

const LIVE = new Set(['EN_CANCHA','EN_CURSO']);
const ENDED = new Set(['FINALIZADO','VALIDADO','WALKOVER','RETIRADO']);
const RESULT_DURATION = 5_000;
const UPCOMING_DURATION = 7_000;
const DEFAULT_DURATION = 12_000;
const VALKYRON_RESOURCE = 2;
const LAST_SPONSOR_RESOURCE = 23;
const TV_LOGO_RESOURCE = 24;

const tvResourceFiles = import.meta.glob<string>('../../assets/sponsors/recurso-*.{webp,png,jpg,jpeg,svg}', {
  eager: true, query: '?url', import: 'default',
});
const tvResources = new Map<number, string>();
for (const [path, url] of Object.entries(tvResourceFiles).sort(([a], [b]) => a.localeCompare(b))) {
  const number = Number(path.match(/\/recurso-([1-9]\d*)\./)?.[1]);
  if (number <= TV_LOGO_RESOURCE && !tvResources.has(number)) tvResources.set(number, url);
}

function chunks<T>(rows: T[], size: number) {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_,index) => rows.slice(index*size,(index+1)*size));
}

const sponsorPages = chunks(Array.from({ length: LAST_SPONSOR_RESOURCE }, (_, index) => index + 1)
  .filter(number => number !== VALKYRON_RESOURCE), 5);

function SponsorCarousel({ paused }: { paused: boolean }) {
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => setPage(value => (value + 1) % sponsorPages.length), 6_000);
    return () => window.clearInterval(timer);
  }, [paused]);

  const valkyronLogo = tvResources.get(VALKYRON_RESOURCE);
  return <footer className="rayocero-tv-sponsors">
    <section aria-label="Patrocinadores" className="rayocero-tv-sponsor-track">
      <ul className="rayocero-tv-sponsor-list">
        {sponsorPages[page].map(number => <li key={number} className="rayocero-tv-sponsor">
          {tvResources.has(number)
            ? <img src={tvResources.get(number)} alt={`Patrocinador ${number}`} />
            : <span>Recurso {number}</span>}
        </li>)}
      </ul>
    </section>
    <div className="rayocero-tv-credit">
      <span>Ingeniería de Software by</span>
      {valkyronLogo ? <img src={valkyronLogo} alt="Valkyron Group" /> : <strong>Valkyron Group</strong>}
    </div>
  </footer>;
}

function makeBoards(feed: Feed) {
  const officialByDay = new Map<string, OfficialResult[]>();
  const published = new Set<string>();
  for (const result of feed.official ?? []) {
    if (result.match_id) published.add(result.match_id);
    const day = dateKey(Date.parse(result.played_at), feed.tz);
    const rows = officialByDay.get(day) ?? [];
    rows.push(result);
    officialByDay.set(day, rows);
  }
  const live = feed.matches.filter(game=>LIVE.has(game.mstatus) && !published.has(game.id));
  const results = feed.matches.filter(game=>(ENDED.has(game.mstatus) || game.status==='DONE') && !published.has(game.id))
    .sort((a,b)=>(b.actual_end ?? b.starts_at ?? '').localeCompare(a.actual_end ?? a.starts_at ?? '') || b.number-a.number);
  const upcomingByDay = new Map<string, Game[]>();
  const serverTime = Date.parse(feed.as_of);
  const now = Number.isFinite(serverTime) ? serverTime : Date.now();
  const upcoming = feed.matches
    .filter(game => !published.has(game.id) && (game.status === 'READY' || game.status === 'PENDING')
      && (game.mstatus === 'PROGRAMADO' || game.mstatus === 'LLAMADO'))
    .map(game => ({ game, start: Date.parse(game.starts_at ?? '') }))
    .filter(({ start }) => start >= now)
    .sort((a, b) => a.start - b.start || a.game.number - b.game.number);
  for (const { game, start } of upcoming) {
    const day = dateKey(start, feed.tz);
    const games = upcomingByDay.get(day) ?? [];
    games.push(game);
    upcomingByDay.set(day, games);
  }
  const officialBoards = [...officialByDay.entries()]
    .map(([day, rows]) => ({ day, rows, hasScores: rows.some(row => row.result_kind === 'SETS') }))
    .sort((a, b) => Number(b.hasScores) - Number(a.hasScores) || b.day.localeCompare(a.day))
    .flatMap(({ day, rows }) => chunks(rows, 4).map((official, index) => ({
      id: `excel-${day}-${index}`, title: 'Resultados oficiales', subtitle: fmtDateLong(day), official, duration: RESULT_DURATION,
    })));
  const boards: Board[] = [
    ...chunks(live,4).map((games,i)=>({ id:`live-${i}`,title:'Ahora en cancha',subtitle:'Partidos en juego o en cancha',games, duration: DEFAULT_DURATION })),
    ...officialBoards,
    ...chunks(results.slice(0,16),4).map((games,i)=>({ id:`results-${i}`,title:'Últimos resultados',subtitle:'Marcadores registrados',games, duration: RESULT_DURATION })),
    ...[...upcomingByDay].flatMap(([day, matches]) => chunks(matches, 4).map((games, index) => ({
      id: `upcoming-${day}-${index}`, title: 'Próximos partidos', subtitle: fmtDateLong(day), games,
      upcoming: true, duration: UPCOMING_DURATION,
    }))),
  ];
  for (const category of feed.categories) {
    const groups = new Map<string, { label: string; games: Game[] }>();
    for (const game of feed.matches) {
      if (game.category_id!==category.id || game.draw_kind!=='RR') continue;
      const groupName = game.group_id?.trim() || game.round_name.match(/grupo\s+[^·|]+/i)?.[0]?.trim() || 'Fase de grupos';
      const label = /^(grupo\b|fase de grupos$)/i.test(groupName) ? groupName : `Grupo ${groupName}`;
      const id = `${game.draw_id}:${label}`;
      const group = groups.get(id) ?? { label,games:[] };
      group.games.push(game);
      groups.set(id,group);
    }
    for (const [id,group] of groups) {
      const names = new Map<string,string>();
      const fixtures = new Map<string,Game[]>();
      for (const game of group.games) {
        const {slot_a:a,slot_b:b} = game;
        if (a) names.set(a,game.home ?? names.get(a) ?? 'Pareja por definir');
        if (b) names.set(b,game.away ?? names.get(b) ?? 'Pareja por definir');
        if (!a || !b || a===b) continue;
        const pair = JSON.stringify([a,b].sort());
        const matches = fixtures.get(pair) ?? [];
        matches.push(game);
        fixtures.set(pair,matches);
      }
      const counted: RRResult[] = [];
      for (const matches of fixtures.values()) {
        const game = matches[0];
        if (matches.length!==1 || !game?.slot_a || !game.slot_b || !ENDED.has(game.mstatus)) continue;
        const score = validateMatch(category.rules,game.sets);
        const winner = score.winner==='A' ? game.slot_a : game.slot_b;
        if (!score.complete || (game.winner && game.winner!==winner)) continue;
        counted.push({a:game.slot_a,b:game.slot_b,setsA:score.setsA,setsB:score.setsB,gamesA:score.gamesA,gamesB:score.gamesB});
      }
      if (!counted.length) continue;
      for (const [page,table] of chunks(standings([...names.keys()],counted),7).entries()) {
        boards.push({id:`${id}:${page}`,title:category.name,subtitle:`${group.label} · Clasificación provisional`,table,names,duration:DEFAULT_DURATION});
      }
    }
  }
  return boards;
}

export default function RayoceroTV({ db }: { db: SupabaseClient }) {
  const { code = '' } = useParams();
  const [feed,setFeed] = useState<Feed | null>();
  const [issue,setIssue] = useState('');
  const [paused,setPaused] = useState(false);
  const [index,setIndex] = useState(0);

  useEffect(()=>{
    let busy = false;
    const request = new AbortController();
    setFeed(undefined);
    setIssue('');
    setIndex(0);
    async function refresh() {
      if(busy || request.signal.aborted) return;
      busy=true;
      try {
        const [{ data, error }, official] = await Promise.all([
          db.rpc('courts_tv',{p_code:code}).abortSignal(request.signal),
          readOfficialResults(db, { p_code: code }, request.signal),
        ]);
        if(request.signal.aborted) return;
        if(error) { setIssue(error.code==='PGRST202' ? 'La pantalla TV requiere la migración 020.' : 'Sin conexión. Reintentando…'); return; }
        const current = data as Feed | null;
        setFeed(previous => current && { ...current, official: official.unavailable ? previous?.official : official.rows });
        setIssue(official.unavailable ? 'Resultados oficiales temporalmente sin actualizar.' : '');
      } catch {
        if(!request.signal.aborted) setIssue('Sin conexión. Reintentando…');
      } finally { busy=false; }
    }
    void refresh();
    const timer=window.setInterval(()=>void refresh(),15_000);
    return ()=>{ request.abort(); window.clearInterval(timer); };
  },[db,code]);

  const boards=useMemo(()=>feed ? makeBoards(feed) : [],[feed]);
  const total=boards.length;
  const board=boards[index % Math.max(1,total)];
  const boardId = board?.id;
  const duration = board?.duration ?? DEFAULT_DURATION;
  const titles=useMemo(()=>new Map(feed?.categories.map(category=>[category.id,category.name])),[feed]);
  useEffect(()=>{
    if(paused || total<2 || !boardId) return;
    const timer=window.setTimeout(()=>setIndex(value=>(value+1)%total),duration);
    return ()=>window.clearTimeout(timer);
  },[paused,total,boardId,duration]);

  const rotationLabel = paused ? 'Reanudar rotación' : 'Pausar rotación';
  const tvLogo = tvResources.get(TV_LOGO_RESOURCE);
  return <main className="rayocero-tv bg-[#10130f] text-paper">
    <header className="rayocero-tv-header border-b border-lime/25">
      <div className="rayocero-tv-brand">
        {tvLogo ? <img src={tvLogo} alt="Rayocero TV" className="rayocero-tv-brand-image" /> : <>
          <Logo className="rayocero-tv-logo" />
          <span className="rounded-lg bg-lime px-2 py-1 font-bold text-ink">TV</span>
        </>}
      </div>
      <div className="rayocero-tv-controls">
        <button type="button" className="btn-ghost btn-sm" aria-label={rotationLabel} onClick={()=>setPaused(value=>!value)}>
          {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
          <span className="rayocero-tv-control-caption">{rotationLabel}</span>
        </button>
        {typeof document.documentElement.requestFullscreen==='function' && <button type="button" className="btn-ghost btn-sm" aria-label="Pantalla completa" onClick={()=>{
          void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(()=>{});
        }}><Maximize size={15} aria-hidden="true" /><span className="rayocero-tv-control-caption">Pantalla completa</span></button>}
        <Link className="btn-ghost btn-sm" to="/">Torneos</Link>
      </div>
    </header>
    <div className="rayocero-tv-stage">
      <div className="rayocero-tv-event text-white/70">
        <p>{feed?.name ?? code.toUpperCase()}</p>
        {feed && <p>Actualizado {new Intl.DateTimeFormat('es-VE',{timeZone:feed.tz,hour:'2-digit',minute:'2-digit'}).format(new Date(feed.as_of))}</p>}
      </div>
      {issue && <p role="status" className="rayocero-tv-issue text-warn">{issue}</p>}
      {board ? <section className="rayocero-tv-board">
        <div className="rayocero-tv-heading">
          <div className="min-w-0">
            <p className="rayocero-tv-date font-bold text-lime">{board.subtitle}</p>
            <h1 className="rayocero-tv-title h-display">{board.title}</h1>
          </div>
          {total>1 && <nav className="rayocero-tv-pages" aria-label="Pantallas de Rayocero TV">
            <button type="button" className="btn-ghost btn-sm" aria-label="Pantalla anterior" onClick={()=>{setPaused(true);setIndex(value=>(value+total-1)%total);}}><ChevronLeft size={18} aria-hidden="true" /></button>
            <span className="font-mono">{index%total+1} / {total}</span>
            <button type="button" className="btn-ghost btn-sm" aria-label="Pantalla siguiente" onClick={()=>{setPaused(true);setIndex(value=>(value+1)%total);}}><ChevronRight size={18} aria-hidden="true" /></button>
          </nav>}
        </div>
        {board.official && <div className="rayocero-tv-grid">
          {board.official.map(result => <OfficialResultCard key={result.source_row} result={result} timeZone={feed?.tz ?? 'America/Caracas'} tv />)}
        </div>}
        {board.games && <div className="rayocero-tv-grid">{board.games.map(game=><article key={game.id} className="rayocero-tv-result rayocero-tv-game rounded-2xl border border-white/10 bg-white/5">
          <p className="rayocero-tv-result-meta font-semibold">
            <span>{[titles.get(game.category_id),game.round_name,game.court || (board.upcoming ? 'Cancha por asignar' : null)].filter(Boolean).join(' · ')}</span>
            {board.upcoming && game.starts_at && feed && <time className="text-lime" dateTime={game.starts_at}>{fmtTime12(Date.parse(game.starts_at), feed.tz)}</time>}
          </p>
          {([[game.home,'a',game.slot_a],[game.away,'b',game.slot_b]] as const).map(([label,side,slot])=><div key={side}
            className="rayocero-tv-side">
            <span className={slot && game.winner===slot ? 'font-bold text-lime' : 'font-semibold'}>{label ?? 'Pareja por definir'}</span>
            <div className="flex gap-1 font-mono tabular-nums">{game.sets.map((set,i)=><span key={i} className="min-w-[2ch] text-center">{set[side]}</span>)}</div>
          </div>)}
          {!board.upcoming && !game.sets.length && <p className="mt-1 text-sm text-white/65">{game.mstatus==='WALKOVER'?'Walkover':game.mstatus==='RETIRADO'?'Retiro':'Sin marcador registrado'}</p>}
        </article>)}</div>}
        {board.table && <div className="rayocero-tv-table rounded-2xl border border-white/10 bg-white/5">
          <table className="w-full text-left">
            <thead className="bg-lime/10 text-lime"><tr>{['Pos.','Pareja','PJ','PG','Pts.'].map(column=><th key={column} scope="col" className="px-3 py-3 sm:px-5">{column}</th>)}</tr></thead>
            <tbody>{board.table.map(row=><tr key={row.id} className="border-t border-white/10">
              <td className="px-3 py-3 sm:px-5">{row.played ? row.rank : '—'}</td>
              <th scope="row" className="px-3 py-3 sm:px-5">{board.names?.get(row.id)}</th>
              <td className="px-3 py-3 sm:px-5">{row.played}</td><td className="px-3 py-3 sm:px-5">{row.won}</td>
              <td className="px-3 py-3 font-bold text-lime sm:px-5">{row.points}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section> : <section className="rayocero-tv-empty">
        <Tv className="text-lime" size={38} aria-hidden="true"/>
        <h1 className="h-display text-4xl">Rayocero TV</h1>
        <p className="text-xl text-white/75">{feed===null ? 'Este torneo todavía no tiene una agenda pública.' : feed ? 'Aún no hay resultados ni partidos en cancha.' : issue || 'Cargando torneo…'}</p>
      </section>}
    </div>
    <SponsorCarousel paused={paused} />
  </main>;
}

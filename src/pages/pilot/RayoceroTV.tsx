import { useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Maximize, Pause, Play, Tv } from 'lucide-react';
import { standings, type RRResult } from '../../engine/roundrobin';
import { validateMatch, type Ruleset, type SetScore } from '../../engine/scoring';
import { dateKey, fmtDateLong, fmtTime12 } from '../../lib/time';
import { Logo } from '../../ui/kit';
import { OfficialResultCard, readOfficialResults, type OfficialResult } from './OfficialResults';
import { TV_HIGHLIGHTS } from './rayoceroTVHighlights';
import { finalesValencia, TarjetaFinal, type FinalValencia } from './FinalesValencia';
import './RayoceroTV.css';

interface Game {
  id: string; draw_id: string; category_id: string; number: number; round_name: string;
  group_id: string | null; draw_kind: string; status: string; mstatus: string;
  slot_a: string | null; slot_b: string | null; winner: string | null;
  home: string | null; away: string | null; court: string | null;
  sets: SetScore[]; starts_at: string | null; actual_end: string | null;
}
interface Category { id: string; name: string; rules: Ruleset }
interface AgendaOficial {
  starts_at: string; court_no: number; category_label: string; phase_label: string;
  home_label: string | null; away_label: string | null;
}
interface Feed { agendaOficial?: AgendaOficial[]; name: string; tz: string; as_of: string; categories: Category[]; matches: Game[]; official?: OfficialResult[] }
type Result = { id: string; version: string; time: number; game: Game } |
  { id: string; version: string; time: number; official: OfficialResult };

interface Board {
  final?: FinalValencia;
  id: string; title: string; subtitle: string; duration: number;
  franjas?: AgendaOficial[]; games?: Game[]; results?: Result[]; agenda?: boolean; now?: number;
  highlights?: readonly string[];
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

function normalized(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

function groupLabel(game: Game) {
  const label = game.group_id?.trim() || game.round_name.match(/grupo\s+[^·|]+/i)?.[0]?.trim();
  return label && !/^grupo\b/i.test(label) ? `Grupo ${label}` : label || (game.draw_kind === 'RR' ? 'Fase de grupos' : game.round_name);
}

function fixtureKey(category: string, phase: string, home: string | null, away: string | null) {
  if (!home || !away) return null;
  const key = (pair: string) => pair.split('/').map(normalized).sort().join('/');
  return JSON.stringify([category, normalized(phase), ...[key(home),key(away)].sort()]);
}

function makeBoards(feed: Feed, code: string, previewFinals: boolean) {
  const serverTime = Date.parse(feed.as_of);
  const now = Number.isFinite(serverTime) ? serverTime : Date.now();
  const today = dateKey(now, feed.tz);
  const dateCache = new Map<string, string>();
  function dayOf(value: string | null) {
    if (!value) return '';
    if (!dateCache.has(value)) {
      const instant = Date.parse(value);
      dateCache.set(value, Number.isFinite(instant) ? dateKey(instant, feed.tz) : '');
    }
    return dateCache.get(value) ?? '';
  }
  const official = feed.official ?? [];
  const matches = new Map(feed.matches.map(game => [game.id, game]));
  const officialKeys = new Map<string, number>();
  const scheduledKeys = new Map<string, Game[]>();
  for (const game of feed.matches) {
    const key = fixtureKey(game.category_id,groupLabel(game),game.home,game.away);
    if (key) scheduledKeys.set(key,[...(scheduledKeys.get(key) ?? []),game]);
  }
  for (const row of official) {
    const key = fixtureKey(row.category_id,row.phase_label,row.home_label,row.away_label);
    if (key) officialKeys.set(key,(officialKeys.get(key) ?? 0)+1);
  }
  const covered = new Set<string>();
  const resultsByDay = new Map<string, Result[]>();
  function addResult(day: string, result: Result) {
    if (!day) return;
    const rows = resultsByDay.get(day) ?? [];
    rows.push(result);
    resultsByDay.set(day,rows);
  }
  const ended = (game: Game) => ENDED.has(game.mstatus) || game.status === 'DONE';
  for (const row of official) {
    const day = dayOf(row.played_at);
    const key = fixtureKey(row.category_id,row.phase_label,row.home_label,row.away_label);
    const candidates = key && officialKeys.get(key) === 1 ? scheduledKeys.get(key) : undefined;
    const game = (row.match_id ? matches.get(row.match_id) : undefined) ?? (candidates?.length === 1 ? candidates[0] : undefined);
    // Un marcador por sets guardado en el panel reemplaza un W.O. de la planilla para el mismo cruce.
    if (game && row.result_kind === 'WO' && ended(game) && game.sets.length) continue;
    if (game) covered.add(game.id);
    addResult(day,{ id: `excel-${row.source_row}`,
      version: JSON.stringify([row.result_label,row.result_kind,row.home_label,row.away_label]),
      time: Date.parse(row.played_at), official: row });
  }

  const live = feed.matches.filter(game => LIVE.has(game.mstatus) && !covered.has(game.id));
  const agendaByDay = new Map<string, Game[]>();
  for (const game of feed.matches) {
    if (covered.has(game.id)) continue;
    const date = game.starts_at ?? game.actual_end;
    const day = dayOf(date);
    if (!day) continue;
    if (ended(game) && (game.sets.length || game.winner || game.mstatus === 'WALKOVER' || game.mstatus === 'RETIRADO')) {
      addResult(day,{ id: game.id, version: JSON.stringify([game.sets,game.winner,game.mstatus]),
        time: Date.parse(game.actual_end ?? date ?? ''), game });
    } else if (game.starts_at && Date.parse(game.starts_at) >= now
      && (game.status === 'READY' || game.status === 'PENDING')
      && ['PROGRAMADO','LLAMADO','SUSPENDIDO'].includes(game.mstatus)) {
      const rows = agendaByDay.get(day) ?? [];
      rows.push(game);
      agendaByDay.set(day,rows);
    }
  }
  const usaAgendaOficial = code.trim().toUpperCase() === 'FVP1-VALENCIA-2026';
  const franjas = (feed.agendaOficial ?? []).filter(row => Date.parse(row.starts_at) >= now);
  const diasAgenda = usaAgendaOficial ? new Set(franjas.map(row => dayOf(row.starts_at))) : new Set(agendaByDay.keys());
  const nextDay = [...diasAgenda].filter(day => day > today).sort()[0];
  const latestResult = [...resultsByDay.keys()].filter(day => day < today).sort().at(-1);
  const day = live.length || diasAgenda.has(today) || resultsByDay.has(today) ? today : nextDay ?? latestResult ?? today;
  const dateLabel = fmtDateLong(day);
  const agenda = (agendaByDay.get(day) ?? []).sort((a,b) =>
    Date.parse(a.starts_at ?? '') - Date.parse(b.starts_at ?? '') || a.number-b.number);
  const agendaBoards: Board[] = usaAgendaOficial
    ? chunks(franjas.filter(row => dayOf(row.starts_at) === day), 4).map((rows,index) => ({
        id: `agenda-oficial-${day}-${index}`, title: 'Próximos partidos', subtitle: dateLabel,
        franjas: rows, duration: UPCOMING_DURATION,
      }))
    : chunks(agenda,4).map((games,index) => ({
    id: `agenda-${day}-${index}`, title: 'Próximos partidos',
    subtitle: dateLabel, games, agenda: true, now, duration: UPCOMING_DURATION,
  }));
  const resultRows = (resultsByDay.get(day) ?? []).sort((a,b) => b.time-a.time || a.id.localeCompare(b.id));
  const resultBoards: Board[] = chunks(resultRows,4).map((results,index) => ({
    id: `results-${day}-${index}`, title: day === today ? 'Resultados de hoy' : 'Resultados oficiales',
    subtitle: dateLabel, results, duration: RESULT_DURATION,
  }));
  const highlights = TV_HIGHLIGHTS[code.trim().toUpperCase()];
  const highlightBoards: Board[] = highlights
    ? chunks([...highlights.files],4).map((files,page) => ({
      id: `highlights-${page}`, title: 'Highlights', subtitle: '',
      highlights: files, duration: highlights.secondsPerPage * 1_000,
    })) : [];
  const boards: Board[] = [
    ...chunks(live,4).map((games,i)=>({ id:`live-${i}`,title:'Ahora en cancha',subtitle:'Partidos en juego o en cancha',games, duration: DEFAULT_DURATION })),
    ...resultBoards,
    ...highlightBoards,
    ...agendaBoards,
    ...(code.trim().toUpperCase() === 'FVP1-VALENCIA-2026' && (today === '2026-12-13' || previewFinals)
      ? finalesValencia.filter(final => final.visible).map(final => ({
          id: `final-valencia-${final.id}`, title: final.categoria ? `Final · ${final.categoria}` : `Final · Espacio ${final.id}`,
          subtitle: 'Domingo, 13 de diciembre', duration: 8_000, final,
        })) : []),
  ];
  for (const category of feed.categories) {
    const groups = new Map<string, { label: string; games: Game[] }>();
    for (const game of feed.matches) {
      if (game.category_id!==category.id || game.draw_kind!=='RR') continue;
      const label = groupLabel(game) || 'Fase de grupos';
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
      if (!counted.length || !group.games.some(game => dayOf(game.starts_at ?? game.actual_end) === day)) continue;
      for (const [page,table] of chunks(standings([...names.keys()],counted),7).entries()) {
        boards.push({id:`${id}:${page}`,title:category.name,subtitle:`${group.label} · Clasificación provisional`,table,names,duration:DEFAULT_DURATION});
      }
    }
  }
  if (previewFinals && code.trim().toUpperCase() === 'FVP1-VALENCIA-2026') {
    const finals = boards.filter(board => board.final);
    if (finals.length) return finals;
  }
  return boards;
}

function GameCard({ game, title, timeZone, agenda, now, result }: {
  game: Game; title?: string; timeZone?: string; agenda?: boolean; now?: number; result?: boolean;
}) {
  const time = game.starts_at ?? (result ? game.actual_end : null);
  const status = game.mstatus === 'SUSPENDIDO' ? 'Suspendido' : game.mstatus === 'LLAMADO' ? 'Llamado a cancha'
    : game.starts_at && now !== undefined && Date.parse(game.starts_at) < now ? 'Pendiente de resultado' : 'Programado';
  return <article className="rayocero-tv-result rayocero-tv-game rounded-2xl border border-white/10 bg-white/5">
    <p className="rayocero-tv-result-meta font-semibold">
      <span>{[title,game.round_name,game.court || (agenda ? 'Cancha por asignar' : null)].filter(Boolean).join(' · ')}</span>
      {time && timeZone && <time className="text-lime" dateTime={time}>{fmtTime12(Date.parse(time),timeZone)}</time>}
    </p>
    {([[game.home,'a',game.slot_a],[game.away,'b',game.slot_b]] as const).map(([label,side,slot])=><div key={side}
      className="rayocero-tv-side">
      <span className={slot && game.winner===slot ? 'font-bold text-lime' : 'font-semibold'}>{label ?? 'Pareja por definir'}</span>
      {!agenda && <div className="flex gap-1 font-mono tabular-nums">{game.sets.map((set,i)=><span key={i} className="min-w-[2ch] text-center">{set[side]}</span>)}</div>}
    </div>)}
    {agenda && <p className="mt-1 text-sm text-white/65">{status}</p>}
    {!agenda && !game.sets.length && <p className="mt-1 text-sm text-white/65">{game.mstatus==='WALKOVER'?'Walkover':game.mstatus==='RETIRADO'?'Retiro':'Sin marcador registrado'}</p>}
  </article>;
}

function HighlightGrid({ files, visible }: { files: readonly string[]; visible: boolean }) {
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!visible) return;
    const clips = grid.current?.querySelectorAll('video');
    clips?.forEach(clip => { void clip.play().catch(() => {}); });
    return () => clips?.forEach(clip => clip.pause());
  }, [visible]);

  return <div ref={grid} className={visible ? 'rayocero-tv-highlights' : 'hidden'} aria-hidden={!visible}>
    {files.map((file,index) => <video key={`${index}-${file}`} className="rayocero-tv-highlight"
      src={`${import.meta.env.BASE_URL}highlights/${encodeURIComponent(file)}`}
      aria-label={`Jugada destacada ${index + 1}`} muted playsInline loop preload="auto" />)}
  </div>;
}

export default function RayoceroTV({ db }: { db: SupabaseClient }) {
  const { code = '' } = useParams();
  const [feed,setFeed] = useState<Feed | null>();
  const [issue,setIssue] = useState('');
  const [paused,setPaused] = useState(false);
  const [selectedBoard,setSelectedBoard] = useState<string>();
  const resultVersions = useRef<Map<string, string>>();

  useEffect(()=>{
    let busy = false;
    const request = new AbortController();
    setFeed(undefined);
    setIssue('');
    setSelectedBoard(undefined);
    resultVersions.current = undefined;
    async function refresh() {
      if(busy || request.signal.aborted) return;
      busy=true;
      try {
        const [{ data, error }, official, calendario] = await Promise.all([
          db.rpc('courts_tv',{p_code:code}).abortSignal(request.signal),
          readOfficialResults(db, { p_code: code }, request.signal),
          code.trim().toUpperCase() === 'FVP1-VALENCIA-2026'
            ? db.from('courts_valencia_calendar')
              .select('starts_at,court_no,category_label,phase_label,home_label,away_label')
              .eq('tournament_id','51fa8b3c-b17d-4842-ba2d-8740ebfda0ff').is('result_label',null)
              .order('starts_at').order('court_no').limit(1000).abortSignal(request.signal).returns<AgendaOficial[]>()
            : null,
        ]);
        if(request.signal.aborted) return;
        if(error) { setIssue(error.code==='PGRST202' ? 'La pantalla TV requiere la migración 020.' : 'Sin conexión. Reintentando…'); return; }
        const current = data as Feed | null;
        setFeed(previous => current && { ...current, agendaOficial: calendario?.error ? previous?.agendaOficial : calendario?.data ?? [], official: official.unavailable ? previous?.official : official.rows });
        setIssue([official.unavailable && 'Resultados oficiales temporalmente sin actualizar.', calendario?.error && 'Agenda oficial temporalmente sin actualizar.'].filter(Boolean).join(' '));
      } catch {
        if(!request.signal.aborted) setIssue('Sin conexión. Reintentando…');
      } finally { busy=false; }
    }
    void refresh();
    const timer=window.setInterval(()=>void refresh(),15_000);
    return ()=>{ request.abort(); window.clearInterval(timer); };
  },[db,code]);

  const [query] = useSearchParams();
  const previewFinals = query.get('preview') === 'finales';
  const boards=useMemo(()=>feed ? makeBoards(feed,code,previewFinals) : [],[feed,code,previewFinals]);
  const total = boards.length;
  const index = Math.max(0,boards.findIndex(item => item.id === selectedBoard));
  const board = boards[index];
  const nextBoard = boards[(index+1) % total];
  const next = nextBoard?.id;
  const highlightBoard = board?.highlights ? board : nextBoard?.highlights ? nextBoard : undefined;
  const boardId = board?.id;
  const duration = board?.duration ?? DEFAULT_DURATION;
  const titles=useMemo(()=>new Map(feed?.categories.map(category=>[category.id,category.name])),[feed]);
  useEffect(()=>{
    if (!feed) return;
    const current = new Map(boards.flatMap(item => (item.results ?? []).map(row => [row.id,row.version] as const)));
    const previous = resultVersions.current;
    resultVersions.current = current;
    if (!previous || paused) return;
    const changed = boards.find(item => item.results?.some(row => previous.get(row.id) !== row.version));
    if (changed) setSelectedBoard(changed.id);
  },[feed,boards,paused]);
  useEffect(()=>{
    if(paused || total<2 || !boardId || !next) return;
    const timer=window.setTimeout(()=>setSelectedBoard(next),duration);
    return ()=>window.clearTimeout(timer);
  },[paused,total,boardId,next,duration]);

  function step(offset: number) {
    setPaused(true);
    setSelectedBoard(boards[(index+offset+total)%total]?.id);
  }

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
            {board.subtitle && <p className="rayocero-tv-date font-bold text-lime">{board.subtitle}</p>}
            <h1 className="rayocero-tv-title h-display">{board.title}</h1>
          </div>
          {total>1 && <nav className="rayocero-tv-pages" aria-label="Pantallas de Rayocero TV">
            <button type="button" className="btn-ghost btn-sm" aria-label="Pantalla anterior" onClick={()=>step(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
            <span className="font-mono">{index+1} / {total}</span>
            <button type="button" className="btn-ghost btn-sm" aria-label="Pantalla siguiente" onClick={()=>step(1)}><ChevronRight size={18} aria-hidden="true" /></button>
          </nav>}
        </div>
        {board.final && <TarjetaFinal key={board.final.id} final={board.final} />}
        {(board.results || board.games || board.franjas) && <div className="rayocero-tv-grid">
          {board.franjas?.map(row => <article key={row.starts_at + '/' + row.court_no}
            className="rayocero-tv-result rayocero-tv-game rounded-2xl border border-white/10 bg-white/5">
            <p className="rayocero-tv-result-meta font-semibold"><span>{row.category_label} · {row.phase_label} · Cancha {row.court_no}</span>
              <time className="text-lime" dateTime={row.starts_at}>{fmtTime12(Date.parse(row.starts_at), feed?.tz ?? 'America/Caracas')}</time></p>
            <div className="rayocero-tv-side font-semibold">{row.home_label || 'Pareja por definir'}</div>
            <div className="rayocero-tv-side font-semibold">{row.away_label || 'Pareja por definir'}</div>
          </article>)}
          {board.results?.map(row => 'official' in row
            ? <OfficialResultCard key={row.id} result={row.official} timeZone={feed?.tz ?? 'America/Caracas'} tv />
            : <GameCard key={row.id} game={row.game} title={titles.get(row.game.category_id)} timeZone={feed?.tz} result />)}
          {board.games?.map(game => <GameCard key={game.id} game={game} title={titles.get(game.category_id)}
            timeZone={feed?.tz} agenda={board.agenda} now={board.now} />)}
        </div>}
        {highlightBoard?.highlights && <HighlightGrid key={highlightBoard.id}
          files={highlightBoard.highlights} visible={highlightBoard.id === boardId} />}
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

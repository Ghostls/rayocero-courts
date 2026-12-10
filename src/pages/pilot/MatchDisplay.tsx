import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CalendarDays, Check, ChevronLeft, ChevronRight, MapPin, RefreshCw } from 'lucide-react';
import type { SetScore } from '../../engine/scoring';
import { Card, Chip, Field } from '../../ui/kit';

export interface Match {
  id: string;
  category_id: string;
  number: number;
  round_name: string;
  status: string;
  mstatus: string;
  starts_at: string | null;
  court_id: string | null;
  sets: SetScore[];
  home_label?: string | null;
  away_label?: string | null;
  home_unlinked?: boolean;
  away_unlinked?: boolean;
  winner_side?: 'a' | 'b' | null;
}

interface DrawMatch extends Match {
  draw_id: string;
  round: number;
  idx: number;
  draw_kind: string;
  next_match_id: string | null;
}

export interface Draw { id: string; category_id: string; phase: string; size: number; byes: number; version: number }
const OFFICIAL_MODE = 'FVP1_VALENCIA_2026_PRIMERA';
type DrawSeed = { position: number; seed: number | null };
type OfficialDraw = { id: string; entrants: DrawSeed[] };

const MATCH_STATE = {
  PROGRAMADO: ['Programado', 'mute'],
  LLAMADO: ['Llamado a cancha', 'info'],
  EN_CANCHA: ['En cancha', 'info'],
  EN_CURSO: ['En juego', 'lime'],
  FINALIZADO: ['Finalizado', 'ok'],
  VALIDADO: ['Validado', 'ok'],
  WALKOVER: ['Walkover', 'warn'],
  RETIRADO: ['Retiro', 'warn'],
  SUSPENDIDO: ['Suspendido', 'warn'],
  CANCELADO: ['Cancelado', 'bad'],
} as const;

export function isClosedMatch(match: Match) {
  return match.status === 'DONE' || ['FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO'].includes(match.mstatus);
}

export function matchGroupName(roundName: string) {
  const label = roundName.split(' · ')[0];
  return label && /^Grupo\s/i.test(label) ? label : '';
}

interface MatchContext {
  courts: ReadonlyMap<string, string>;
  timeZone: string;
}

export function MatchCard({ match, courts, timeZone, category, showRound = false, seeds }: MatchContext & {
  match: Match; category?: string; showRound?: boolean; seeds?: { a?: number; b?: number };
}) {
  const bye = match.status === 'BYE';
  const [state, tone] = bye ? ['Pase directo', 'info'] as const
    : MATCH_STATE[match.mstatus as keyof typeof MATCH_STATE] ?? [match.mstatus.replaceAll('_', ' '), 'mute'] as const;
  const court = match.court_id ? courts.get(match.court_id) : undefined;
  const hasPairData = match.home_label !== undefined || match.away_label !== undefined;
  const sides = [
    { id: 'a', name: hasPairData ? match.home_label : 'Pareja A', unlinked: match.home_unlinked },
    { id: 'b', name: hasPairData ? match.away_label : 'Pareja B', unlinked: match.away_unlinked },
  ] as const;

  return <article className="w-full min-w-0 overflow-hidden rounded-xl border border-white/10 bg-ink/80" aria-label={`Partido #${match.number}`}>
    <div className="flex flex-wrap items-center justify-between gap-1 px-3 py-2 text-xs text-white/65">
      <span>{match.number > 0 && <span className="font-mono">#{match.number}</span>}{category && ` · ${category}`}</span>
      <Chip tone={tone}>{state}</Chip>
    </div>
    {(hasPairData || match.sets.length > 0) && <table className="w-full table-fixed border-y border-white/10 text-sm">
      <caption className="sr-only">Parejas y marcador por set</caption>
      <colgroup><col />{match.sets.map((_, index) => <col key={index} className="w-9" />)}</colgroup>
      <thead className="sr-only"><tr>
        <th scope="col">Pareja</th>
        {match.sets.map((set, index) => <th key={index} scope="col">{set.mtb ? 'Súper tie-break' : `Set ${index + 1}`}</th>)}
      </tr></thead>
      <tbody className="divide-y divide-white/10">
        {sides.map(side => {
          const winner = match.winner_side === side.id;
          return <tr key={side.id} className={winner ? 'bg-lime/10' : undefined}>
            <th scope="row" className="px-3 py-2 text-left font-normal">
              <span className={`flex items-start gap-1.5 ${winner ? 'font-bold text-lime' : side.name ? 'font-semibold text-paper' : 'italic text-white/55'}`}>
                {winner && <><Check size={14} className="mt-0.5 shrink-0" aria-hidden="true" /><span className="sr-only">Ganadora </span></>}
                {!!seeds?.[side.id] && <span className="shrink-0 rounded border border-lime/35 bg-lime/10 px-1 text-xs font-bold text-lime">
                  <span className="sr-only">Siembra </span>#{seeds[side.id]}
                </span>}
                <span className="min-w-0 break-words">{side.name ?? 'Por definir'}</span>
              </span>
              {side.unlinked && <span className="block text-xs text-warn">Pareja pendiente de vincular</span>}
            </th>
            {match.sets.map((set, index) => <td key={index} className={`w-9 px-0.5 py-2 text-center font-mono text-xs tabular-nums ${set.mtb ? 'text-sky-300' : 'text-paper'}`}
              title={set.mtb ? 'Súper tie-break' : `Set ${index + 1}`}>{set[side.id]}</td>)}
          </tr>;
        })}
      </tbody>
    </table>}
    {!bye && <footer className="space-y-1 px-3 py-2 text-xs text-white/65">
      {(category || showRound) && <p>{match.round_name}</p>}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1">
          <CalendarDays size={13} aria-hidden="true" />
          {match.starts_at ? <time dateTime={match.starts_at}>
            {new Date(match.starts_at).toLocaleString('es-VE', { timeZone, dateStyle: 'short', timeStyle: 'short' })}
          </time> : 'Por programar'}
        </span>
        {court && <span className="inline-flex items-center gap-1"><MapPin size={13} aria-hidden="true" />{court}</span>}
      </div>
    </footer>}
  </article>;
}

interface DrawSection {
  id: string;
  label: string;
  matches: DrawMatch[];
  seeds?: ReadonlyMap<number, number>;
}

function drawSections(draws: Draw[], matches: DrawMatch[], official: OfficialDraw[]) {
  const groups: DrawSection[] = [];
  const brackets: DrawSection[] = [];
  for (const draw of draws) {
    const inDraw = matches.filter(match => match.draw_id === draw.id);
    const roundRobin = inDraw.filter(match => match.draw_kind === 'RR');
    const groupLabel = matchGroupName(draw.phase);
    const groupMatches = new Map<string, DrawMatch[]>();
    for (const match of roundRobin) {
      const label = matchGroupName(match.round_name) || groupLabel || 'Fase de grupos';
      const items = groupMatches.get(label) ?? [];
      items.push(match);
      groupMatches.set(label, items);
    }
    if (groupLabel && inDraw.length === 0) groupMatches.set(groupLabel, []);
    for (const [label, items] of groupMatches) {
      groups.push({ id: `${draw.id}:${label}`, label, matches: items });
    }
    const byKind = inDraw.filter(match => match.draw_kind !== 'RR');
    for (const kind of new Set(byKind.map(match => match.draw_kind))) {
      const label = kind === 'CONS' ? 'Consolación' : draw.phase === 'KNOCKOUT' ? 'Fase eliminatoria' : 'Llave principal';
      const placements = kind === 'MAIN' ? official.find(item => item.id === draw.id)?.entrants : undefined;
      const seeds = Array.isArray(placements) ? new Map(placements.flatMap(item =>
        item && Number.isInteger(item.position) && item.seed && Number.isInteger(item.seed) ? [[item.position, item.seed] as const] : [])) : undefined;
      brackets.push({ id: `${draw.id}:${kind}`, label, seeds, matches: byKind.filter(match => match.draw_kind === kind) });
    }
    if (!inDraw.length && !groupLabel) {
      const label = draw.phase === 'CONS' ? 'Consolación' : draw.phase === 'MAIN' ? 'Llave principal' : draw.phase;
      (draw.phase === 'GROUPS' ? groups : brackets).push({ id: draw.id, label, matches: [] });
    }
  }
  groups.sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));
  return { groups, brackets };
}

export function DrawDisplay({ db, tournamentId, draws, titles, courts, timeZone, revision }: MatchContext & {
  db: SupabaseClient; tournamentId: string; draws: Draw[];
  titles: ReadonlyMap<string, string>; revision: number;
}) {
  const [selected, setSelected] = useState('');
  const [view, setView] = useState<'groups' | 'brackets'>();
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; matches: DrawMatch[]; official: OfficialDraw[]; error: string }>();
  const choices = [...titles].filter(([id]) => draws.some(draw => draw.category_id === id));
  const category = choices.some(([id]) => id === selected) ? selected : choices[0]?.[0];
  const key = `${tournamentId}:${category}:${revision}:${refresh}`;
  useEffect(() => {
    if (!category) return;
    const request = new AbortController();
    async function load() {
      try {
        const [{ data, error }, official] = await Promise.all([
          db.rpc('courts_match_display', { p_tournament: tournamentId, p_category: category }).abortSignal(request.signal),
          db.from('draws').select('id,entrants').eq('category_id', category).eq('active', true).eq('mode', OFFICIAL_MODE)
            .abortSignal(request.signal).returns<OfficialDraw[]>(),
        ]);
        if (error) throw new Error(error.message);
        if (!request.signal.aborted) setResult({ key, matches: (data ?? []) as DrawMatch[], official: official.data ?? [], error: '' });
      } catch (error) {
        if (!request.signal.aborted) setResult({ key, matches: [], official: [], error: error instanceof Error ? error.message : 'No se pudieron cargar los cruces.' });
      }
    }
    void load();
    return () => request.abort();
  }, [db, tournamentId, category, key]);

  if (!category) return <Card><h2 className="h-display text-xl">Cuadros de competición</h2><p className="mt-2 text-white/65">No hay cuadros activos.</p></Card>;
  const current = result?.key === key ? result : undefined;
  const { groups, brackets } = current && !current.error
    ? drawSections(draws.filter(draw => draw.category_id === category), current.matches, current.official)
    : { groups: [], brackets: [] };
  const phases = [
    { id: 'groups', label: 'Grupos', sections: groups },
    { id: 'brackets', label: 'Llaves', sections: brackets },
  ] as const;
  const visiblePhases = phases.filter(phase => phase.sections.length);
  const phase = visiblePhases.find(item => item.id === view) ?? visiblePhases[0];

  return <div className="min-w-0 space-y-4">
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="h-display text-xl">Cuadros de competición</h2>
        <button type="button" className="btn-ghost btn-sm min-h-11 w-full sm:w-auto" onClick={() => setRefresh(value => value + 1)} disabled={!current}>
          <RefreshCw size={14} aria-hidden="true" /> Actualizar cuadros
        </button>
      </div>
      <Field label="Categoría del cuadro">
        <select className="input" value={category} onChange={event => {
          setSelected(event.target.value);
          setResult(undefined);
          setView(undefined);
        }}>
          {choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
      {!current && <p role="status" className="text-sm text-white/65">Cargando cruces…</p>}
      {current?.error && <p role="alert" className="text-bad">{current.error.includes('courts_match_display')
        ? 'Aplica la migración 010 en Supabase para mostrar los cruces.' : current.error}</p>}
      {current && !current.error && current.matches.length === 0 && <p className="text-sm text-white/65">No hay partidos visibles en esta categoría.</p>}
      {visiblePhases.length > 1 && <div className="flex flex-wrap gap-2" role="group" aria-label="Fase de competición">
        {visiblePhases.map(item => <button key={item.id} type="button" aria-pressed={phase?.id === item.id}
          className={`btn-sm min-h-11 ${phase?.id === item.id ? 'btn-lime' : 'btn-ghost'}`} onClick={() => setView(item.id)}>
          {item.label} ({item.sections.length})
        </button>)}
      </div>}
    </Card>
    {phase?.id === 'groups' && <div className="grid gap-4 lg:grid-cols-2">
      {groups.map(group => <Card key={group.id} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="h-display text-lg">{group.label}</h3>
          {group.matches.length > 0 && <Chip>{group.matches.filter(isClosedMatch).length}/{group.matches.length} finalizados</Chip>}
        </div>
        {group.matches.length ? <div className="grid gap-2">
          {group.matches.map(match => <MatchCard key={match.id} match={match} courts={courts} timeZone={timeZone} showRound />)}
        </div> : <p className="text-sm text-white/65">Sin cruces visibles para este grupo.</p>}
      </Card>)}
    </div>}
    {phase?.id === 'brackets' && brackets.map(bracket => <Bracket key={bracket.id} section={bracket} courts={courts} timeZone={timeZone} />)}
  </div>;
}

function Bracket({ section, courts, timeZone }: MatchContext & { section: DrawSection }) {
  const board = useRef<HTMLDivElement>(null);
  const [selectedRound, setSelectedRound] = useState<number>();
  const [lines, setLines] = useState<{ id: string; path: string; winner: boolean }[]>([]);
  const rounds = new Map<number, DrawMatch[]>();
  for (const match of section.matches) {
    const round = rounds.get(match.round) ?? [];
    round.push(match);
    rounds.set(match.round, round);
  }
  const columns = [...rounds].sort(([a], [b]) => a - b).map(([number, matches]) => {
    matches.sort((a, b) => a.idx - b.idx || a.number - b.number);
    return { number, label: matches[0]?.round_name || `Ronda ${number}`, matches };
  });
  const currentIndex = Math.max(0, columns.findIndex(round => round.number === selectedRound));
  const currentRound = columns[currentIndex];

  function renderMatch(match: DrawMatch) {
    const seeds = section.seeds && match.round === 1 ? {
      a: section.seeds.get(match.idx * 2 + 1), b: section.seeds.get(match.idx * 2 + 2),
    } : undefined;
    return <MatchCard match={match} courts={courts} timeZone={timeZone} seeds={seeds} />;
  }

  useLayoutEffect(() => {
    const element = board.current;
    if (!element) return;
    const boxes = new Map(Array.from(element.querySelectorAll<HTMLElement>('[data-bracket-match]'))
      .map(node => [node.dataset.bracketMatch, node]));
    const matches = new Map(section.matches.map(match => [match.id, match]));
    function measure() {
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      if (!bounds.width) { setLines([]); return; }
      const paths = section.matches.flatMap(match => {
        const next = match.next_match_id && matches.get(match.next_match_id);
        if (!next || next.round <= match.round) return [];
        const from = boxes.get(match.id)?.getBoundingClientRect();
        const to = boxes.get(next.id)?.getBoundingClientRect();
        if (!from || !to) return [];
        const x1 = from.right - bounds.left;
        const x2 = to.left - bounds.left;
        const y1 = from.top + from.height / 2 - bounds.top;
        const y2 = to.top + to.height / 2 - bounds.top;
        const mid = (x1 + x2) / 2;
        return [{ id: match.id, path: `M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`, winner: !!match.winner_side }];
      });
      setLines(paths);
    }
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const box of boxes.values()) observer.observe(box);
    return () => observer.disconnect();
  }, [section.matches]);

  return <Card className="min-w-0 space-y-3">
    <h3 className="h-display text-lg">{section.label}</h3>
    {currentRound ? <>
    <section className="space-y-4 lg:hidden" aria-label={`Llave por rondas · ${section.label}`}>
      {columns.length > 1 && <Field label="Ronda">
        <select className="input min-h-11" value={currentRound.number} onChange={event => setSelectedRound(Number(event.target.value))}>
          {columns.map(round => <option key={round.number} value={round.number}>{round.label}</option>)}
        </select>
      </Field>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="label" aria-live="polite">{currentRound.label}</h4>
        {columns.length > 1 && <div className="flex gap-2">
          <button type="button" aria-label="Ronda anterior" className="btn-ghost min-h-11 min-w-11 !p-2"
            disabled={currentIndex === 0} onClick={() => setSelectedRound(columns[currentIndex - 1].number)}><ChevronLeft size={18} aria-hidden="true" /></button>
          <button type="button" aria-label="Ronda siguiente" className="btn-ghost min-h-11 min-w-11 !p-2"
            disabled={currentIndex + 1 >= columns.length} onClick={() => setSelectedRound(columns[currentIndex + 1].number)}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {currentRound.matches.map(match => <div key={match.id} className="min-w-0">{renderMatch(match)}</div>)}
      </div>
    </section>
    <div role="region" tabIndex={0} aria-label={`Cuadro completo · ${section.label}`}
      className="hidden overflow-x-auto pb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime lg:block">
      <div ref={board} className="relative grid w-max auto-cols-[15rem] grid-flow-col gap-8">
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
          {lines.map(line => <path key={line.id} d={line.path} fill="none" stroke="currentColor" strokeWidth={1.5}
            className={line.winner ? 'text-lime/75' : 'text-white/35'} />)}
        </svg>
        {columns.map(round => <section key={round.number} className="relative flex min-w-0 flex-col gap-3">
          <h4 className="label text-center">{round.label}</h4>
          <div className="flex flex-1 flex-col justify-around gap-3">
            {round.matches.map(match => <div key={match.id} data-bracket-match={match.id}>
              {renderMatch(match)}
            </div>)}
          </div>
        </section>)}
      </div>
    </div></> : <p className="text-sm text-white/65">Sin cruces visibles para esta llave.</p>}
  </Card>;
}

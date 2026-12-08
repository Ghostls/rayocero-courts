import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Card, Field } from '../../ui/kit';

export interface Match {
  id: string;
  category_id: string;
  number: number;
  round_name: string;
  status: string;
  mstatus: string;
  starts_at: string | null;
  court_id: string | null;
  sets: { a: number; b: number }[];
  home_label?: string | null;
  away_label?: string | null;
  home_unlinked?: boolean;
  away_unlinked?: boolean;
  winner_side?: 'a' | 'b' | null;
}

interface DrawMatch extends Match { draw_id: string; round: number; idx: number; draw_kind: string; next_match_id: string | null }
export interface Draw { id: string; category_id: string; phase: string; size: number; byes: number; version: number }

export function MatchCard({ match, courts, timeZone, category }: {
  match: Match; courts: ReadonlyMap<string, string>; timeZone: string; category?: string;
}) {
  const state = match.status === 'BYE' ? 'Pase directo' : match.mstatus.replaceAll('_',' ');
  return <article className="w-full min-w-0 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
    <div className="flex flex-wrap items-center justify-between gap-1 px-3 py-2 text-[11px] text-white/65">
      <span className="font-mono">#{match.number}{category && ` · ${category}`}</span>
      {match.sets.length > 0 ? <span className="font-mono text-lime">{match.sets.map(set => `${set.a}-${set.b}`).join(' / ')}</span> : <span>{state}</span>}
    </div>
    {(match.home_label !== undefined || match.away_label !== undefined) && <div className="divide-y divide-white/10 border-y border-white/10">
      {([['a', match.home_label, match.home_unlinked], ['b', match.away_label, match.away_unlinked]] as const).map(([side, name, unlinked]) =>
        <div key={side} className="px-3 py-2">
          <p className={`break-words text-sm ${match.winner_side === side ? 'font-bold text-lime' : name ? 'font-semibold text-paper' : 'italic text-white/55'}`}>{name ?? 'Por definir'}</p>
          {unlinked && <p className="text-xs text-warn">Pareja pendiente de vincular</p>}
        </div>
      )}
    </div>}
    {match.status !== 'BYE' && <footer className="space-y-0.5 px-3 py-2 text-xs text-white/65">
      {category && <p>{match.round_name}</p>}
      <p>{match.starts_at ? new Date(match.starts_at).toLocaleString('es-VE', { timeZone, dateStyle: 'short', timeStyle: 'short' }) : 'Por programar'}
        {match.court_id && courts.has(match.court_id) ? ` · ${courts.get(match.court_id)}` : ''}</p>
    </footer>}
  </article>;
}

export function DrawDisplay({ db, tournamentId, draws, titles, courts, timeZone, revision }: {
  db: SupabaseClient; tournamentId: string; draws: Draw[];
  titles: ReadonlyMap<string, string>; courts: ReadonlyMap<string, string>;
  timeZone: string; revision: number;
}) {
  const [selected, setSelected] = useState('');
  const [result, setResult] = useState<{ category: string; revision: number; matches: DrawMatch[]; error: string }>();
  const choices = [...titles].filter(([id]) => draws.some(draw => draw.category_id === id));
  const category = choices.some(([id]) => id === selected) ? selected : choices[0]?.[0];
  useEffect(() => {
    if (!category) return;
    let active = true;
    void db.rpc('courts_match_display', { p_tournament: tournamentId, p_category: category })
      .then(({ data, error }) => {
        if (active) setResult({ category, revision, matches: (data ?? []) as DrawMatch[], error: error?.message ?? '' });
      });
    return () => { active = false; };
  }, [db, tournamentId, category, revision]);

  if (!category) return <Card>No hay cuadros activos.</Card>;
  const current = result?.category === category && result.revision === revision ? result : null;
  const categoryDraws = draws.filter(draw => draw.category_id === category);
  const main = categoryDraws.filter(draw => !draw.phase.startsWith('Grupo'));
  const groups = categoryDraws.filter(draw => draw.phase.startsWith('Grupo'));
  const cards = (draw: Draw) => current?.matches.filter(match => match.draw_id === draw.id) ?? [];

  return <div className="space-y-4">
    <Card className="space-y-3">
      <h2 className="h-display text-xl">Cuadros de competición</h2>
      <Field label="Categoría del cuadro">
        <select className="input" value={category} onChange={event => setSelected(event.target.value)}>
          {choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
      {!current && <p role="status" className="text-sm text-white/65">Cargando cruces…</p>}
      {current?.error && <p role="alert" className="text-bad">{current.error.includes('courts_match_display')
        ? 'Aplica la migración 010 en Supabase para mostrar los cruces.' : current.error}</p>}
      {current && !current.error && current.matches.length === 0 && <p className="text-white/65">No hay partidos visibles en esta categoría.</p>}
    </Card>
    {current && !current.error && groups.length > 0 && <div className="grid gap-4 lg:grid-cols-2">
      {groups.map(draw => <Card key={draw.id} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="h-display text-lg">{draw.phase}</h3>
          <span className="text-xs text-white/60">{draw.size} parejas</span>
        </div>
        <div className="grid gap-2">{cards(draw).map(match => <MatchCard key={match.id} match={match} courts={courts} timeZone={timeZone} />)}</div>
      </Card>)}
    </div>}
    {current && !current.error && main.map(draw => {
      const matches = cards(draw);
      const rounds = [...new Set(matches.map(match => match.round))].sort((a,b) => a-b)
        .map(round => matches.filter(match => match.round === round).sort((a,b) => a.idx-b.idx));
      const cardWidth = 224;
      const gap = 32;
      const boardWidth = rounds.length * (cardWidth + gap) - gap;
      const boardHeight = Math.max(1, ...rounds.map(column => column.length)) * 178;
      const xAt = (column: number) => column * (cardWidth + gap);
      const placements = rounds.flatMap((column, index) => column.map((match, position) => ({
        match, column: index, y: boardHeight * (position + 0.5) / column.length,
      })));
      const byId = new Map(placements.map(item => [item.match.id, item]));

      return rounds.length > 0 && <Card key={draw.id} className="space-y-4">
        <h3 className="h-display text-lg">{draw.phase === 'MAIN' ? 'Llave principal' : draw.phase === 'CONS' ? 'Consolación' : draw.phase}</h3>
        <div className="overflow-x-auto pb-3" aria-label="Llave por rondas">
          <div style={{ width: boardWidth }}>
            <div className="mb-3 flex" style={{ gap }}>
              {rounds.map(column => <h4 key={column[0]!.round} className="label shrink-0 text-center" style={{ width: cardWidth }}>
                {column[0]?.round_name}
              </h4>)}
            </div>
            <div className="relative" style={{ height: boardHeight }}>
              <svg aria-hidden="true" className="pointer-events-none absolute inset-0 text-white/30" width={boardWidth} height={boardHeight}>
                {placements.map(item => {
                  const next = item.match.next_match_id ? byId.get(item.match.next_match_id) : null;
                  if (!next || next.column <= item.column) return null;
                  const from = xAt(item.column) + cardWidth;
                  const to = xAt(next.column);
                  const mid = (from + to) / 2;
                  return <path key={item.match.id} d={`M ${from} ${item.y} H ${mid} V ${next.y} H ${to}`} fill="none" stroke="currentColor" />;
                })}
              </svg>
              {placements.map(({ match, column, y }) => <div key={match.id} className="absolute -translate-y-1/2"
                style={{ width: cardWidth, left: xAt(column), top: y }}>
                <MatchCard match={match} courts={courts} timeZone={timeZone} />
              </div>)}
            </div>
          </div>
        </div>
      </Card>;
    })}
  </div>;
}

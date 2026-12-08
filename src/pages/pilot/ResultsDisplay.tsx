import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { standings, type RRResult, type StandingRow } from '../../engine/roundrobin';
import { validateMatch, type Ruleset, type SetScore } from '../../engine/scoring';
import { Card, Field } from '../../ui/kit';
import { MatchCard, type Match } from './MatchDisplay';

interface ResultMatch extends Match {
  draw_id: string;
  draw_kind: string;
  group_id: string | null;
  slot_a: string | null;
  slot_b: string | null;
  version: number;
  locked: boolean;
  has_loser_destination: boolean;
  sets: SetScore[];
}
interface ResultData {
  rules: Ruleset;
  places: number;
  draws: { id: string; phase: string; size: number }[];
  matches: ResultMatch[];
}
const reviewRoles = new Set(['SUPERADMIN','DIRECTOR','ARBITRO_PRINCIPAL']);

function groupTable(matches: ResultMatch[], rules: Ruleset, expectedSize: number) {
  const labels = new Map<string,string>();
  const games: RRResult[] = [];
  const fixtures = new Set<string>();
  for (const match of matches) {
    const a = match.slot_a ?? (match.home_label ? `unlinked:${match.home_label}` : null);
    const b = match.slot_b ?? (match.away_label ? `unlinked:${match.away_label}` : null);
    if (a) labels.set(a,match.home_label ?? 'Pareja A');
    if (b) labels.set(b,match.away_label ?? 'Pareja B');
    if (!match.slot_a || !match.slot_b || !a || !b) continue;
    fixtures.add([a,b].sort().join('/'));
    if (match.status !== 'DONE') continue;
    const score = validateMatch(rules, match.sets);
    if (score.complete) games.push({ a,b,setsA:score.setsA,setsB:score.setsB,gamesA:score.gamesA,gamesB:score.gamesB });
  }
  const rows = standings([...labels.keys()],games);
  const complete = expectedSize > 1 && rows.length === expectedSize
    && matches.length === expectedSize * (expectedSize - 1) / 2
    && fixtures.size === matches.length && games.length === matches.length;
  return { labels, rows, games, complete };
}

function tied(a: StandingRow,b: StandingRow,rows: StandingRow[],games: RRResult[]) {
  if (a.id === b.id) return true;
  if (a.points !== b.points) return false;
  if (rows.filter(row => row.points === a.points).length === 2 &&
      games.some(game => [game.a,game.b].includes(a.id) && [game.a,game.b].includes(b.id))) return false;
  return a.setsFor-a.setsAgainst === b.setsFor-b.setsAgainst &&
    a.gamesFor-a.gamesAgainst === b.gamesFor-b.gamesAgainst && a.gamesFor === b.gamesFor;
}

export function ResultsDisplay({ db, tournamentId, categories, courts, timeZone, roles, revision }: {
  db: SupabaseClient; tournamentId: string; categories: {id: string; name: string}[];
  courts: ReadonlyMap<string,string>; timeZone: string; roles: string[]; revision: number;
}) {
  const [selected,setSelected] = useState('');
  const [refresh,setRefresh] = useState(0);
  const [current,setCurrent] = useState<{ key: string; data: ResultData|null; error: string }>();
  const [filter,setFilter] = useState('todos');
  const [saving,setSaving] = useState(false);
  const [alert,setAlert] = useState({ error: false, text: '' });
  const category = selected || categories[0]?.id || '';
  const key = `${category}:${revision}:${refresh}`;
  const supervisor = roles.some(role => reviewRoles.has(role));

  useEffect(() => {
    if (!category) return;
    let active = true;
    void db.rpc('courts_category_results',{ p_tournament:tournamentId,p_category:category })
      .then(({ data,error }) => {
        if (active) setCurrent({ key,data:data as ResultData|null,error:error?.message ?? '' });
      });
    return () => { active = false; };
  },[db,tournamentId,category,key]);

  const loaded = current?.key === key ? current : null;
  const data = loaded?.data;
  const groups = new Map<string,ResultMatch[]>();
  const elimination: ResultMatch[] = [];
  for (const match of data?.matches ?? []) {
    if (match.status === 'BYE') continue;
    if (match.draw_kind === 'RR') {
      const group = groups.get(match.draw_id) ?? [];
      group.push(match);
      groups.set(match.draw_id,group);
    } else elimination.push(match);
  }

  async function save(name: string, params: Record<string,unknown>, notice: string) {
    setSaving(true);
    setAlert({ error:false,text:'' });
    try {
      const { error } = await db.rpc(name,params);
      if (error) throw new Error(error.message);
      setAlert({ error:false,text:notice });
      setRefresh(value => value+1);
    } catch(error) {
      setAlert({ error:true,text:error instanceof Error ? error.message : 'No se pudo guardar.' });
    } finally { setSaving(false); }
  }

  function matchList(matches: ResultMatch[], rules: Ruleset) {
    const visible = matches.filter(match => filter === 'todos' || (match.status === 'DONE') === (filter === 'finalizados'));
    return visible.length ? <div className="grid gap-3 md:grid-cols-2">{visible.map(match => (
      <div key={match.id} className="space-y-2 rounded-xl bg-black/20 p-2">
        <MatchCard match={match} courts={courts} timeZone={timeZone} category={match.round_name} />
        {match.draw_kind !== 'RR' && match.status === 'DONE' && match.winner_side &&
          <p className="px-1 text-xs text-white/70"><span className="font-semibold text-lime">Ganó </span>
            {match.winner_side === 'a' ? match.home_label : match.away_label}
            {' · Eliminada '}{match.winner_side === 'a' ? match.away_label : match.home_label}
          </p>}
        {match.slot_a && match.slot_b && (match.status === 'READY' || (match.status === 'DONE' && supervisor))
          && !match.locked && !match.has_loser_destination && !['CANCELADO','WALKOVER','RETIRADO','SUSPENDIDO'].includes(match.mstatus) &&
          <ScoreForm key={match.version} match={match} rules={rules} saving={saving} onSave={sets => save(
            'courts_save_result',{ p_match:match.id,p_expected_version:match.version,p_sets:sets },'Resultado guardado.',
          )} />}
      </div>
    ))}</div> : <p className="text-sm text-white/65">No hay partidos para este filtro.</p>;
  }

  return <div className="space-y-4">
    <Card className="space-y-4">
      <h2 className="h-display text-xl">Resultados y clasificación</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Categoría de resultados"><select className="input" value={category} disabled={saving}
          onChange={e => { setSelected(e.target.value); setAlert({ error:false,text:'' }); }}>
          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></Field>
        <Field label="Estado del partido"><select className="input" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="todos">Todos</option><option value="pendientes">Pendientes</option><option value="finalizados">Finalizados</option>
        </select></Field>
      </div>
      {alert.text && <p role={alert.error ? 'alert' : 'status'} className={alert.error ? 'text-bad' : 'text-lime'}>{alert.text}</p>}
      {category && !loaded && <p role="status">Cargando resultados…</p>}
      {loaded?.error && <p role="alert" className="text-bad">{loaded.error.includes('courts_category_results')
        ? 'Aplica la migración 011 para habilitar Resultados.' : loaded.error}</p>}
      {loaded && !loaded.error && !data && <p>Sin acceso a los resultados de esta categoría.</p>}
      {data && !data.matches.length && <p>Esta categoría aún no tiene partidos activos.</p>}
      {groups.size > 0 && data && <>
        <p className="text-sm text-white/65">Orden de Courts: victorias, duelo directo si empatan dos, diferencia de sets, diferencia de juegos y juegos a favor.</p>
        <p className="text-sm text-white/65">{data.places ? `Cupos por grupo: ${data.places}.` : 'Faltan los cupos oficiales. La tabla se muestra sin declarar clasificados.'}</p>
        {supervisor && <form key={key} className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          const places = Number(new FormData(event.currentTarget).get('places'));
          void save('courts_set_advancement',{p_category:category,p_places:places},'Cupos guardados para esta categoría.');
        }}>
          <Field label="Cupos por grupo"><input className="input" type="number" name="places" min={1} max={32} required defaultValue={data.places || ''} /></Field>
          <button className="btn-ghost btn-sm" disabled={saving}>Guardar cupos</button>
        </form>}
      </>}
    </Card>
    {data && [...groups].map(([drawId,matches]) => {
      const draw = data.draws.find(item => item.id === drawId);
      const { labels,rows,games,complete } = groupTable(matches,data.rules,draw?.size ?? 0);
      const boundary = data.places > 0 ? rows[data.places-1] : undefined;
      const next = data.places > 0 ? rows[data.places] : undefined;
      const cutoffTie = complete && boundary && next && tied(boundary,next,rows,games);
      return <Card key={drawId} className="space-y-3">
        <h3 className="h-display text-lg">{draw?.phase === 'MAIN' ? matches[0]?.group_id ?? 'Fase de grupos' : draw?.phase ?? 'Grupo'}</h3>
        <p className="text-sm text-white/65">{complete ? `${games.length} resultados registrados · Grupo completo`
          : `${games.length}/${matches.length} resultados del calendario · Revisa si faltan cruces, vínculos o marcadores`}</p>
        <div className="overflow-x-auto">
          <table className="tbl w-full min-w-[34rem]">
            <thead><tr><th>#</th><th>Pareja</th><th>PJ</th><th>PG</th><th>Sets</th><th>Juegos</th><th>Clasificación</th></tr></thead>
            <tbody>{rows.map(row => {
              const disputed = cutoffTie && boundary && tied(row,boundary,rows,games);
              const status = !complete ? 'En juego' : !data.places ? 'Sin cupos definidos'
                : disputed ? 'Desempate pendiente' : row.rank <= data.places ? 'Clasifica' : 'No clasifica';
              return <tr key={row.id}><td>{row.rank}</td><td className="font-semibold">{labels.get(row.id)}</td>
                <td>{row.played}</td><td>{row.won}</td><td>{row.setsFor}–{row.setsAgainst}</td>
                <td>{row.gamesFor}–{row.gamesAgainst}</td><td className={status === 'Clasifica' ? 'font-semibold text-lime' : disputed ? 'text-warn' : ''}>{status}</td></tr>;
            })}</tbody>
          </table>
        </div>
        {matchList(matches,data.rules)}
      </Card>;
    })}
    {data && elimination.length > 0 && <Card className="space-y-3">
      <h3 className="h-display text-lg">Eliminación y resultados</h3>
      {matchList(elimination,data.rules)}
    </Card>}
  </div>;
}

function ScoreForm({ match, rules, saving, onSave }: {
  match: ResultMatch; rules: Ruleset; saving: boolean; onSave: (sets: SetScore[])=>Promise<void>;
}) {
  const [error,setError] = useState('');
  const count = 2*rules.setsToWin-1;
  const isSuper = (i:number) => i === count-1 && count>1 && rules.decider === 'MATCH_TIEBREAK';
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const sets: SetScore[] = [];
    for (let i=0;i<count;i++) {
      const a = String(input.get(`a-${i}`));
      const b = String(input.get(`b-${i}`));
      if (a === '' && b === '') continue;
      if (!a || !b || sets.length !== i) { setError('Completa ambos valores de cada set en orden.'); return; }
      sets.push({ a:Number(a),b:Number(b),mtb:isSuper(i) });
    }
    const result = validateMatch(rules,sets);
    if (!result.complete || sets.some(s => s.a === s.b)) {
      setError(result.errors.join(' · ') || 'Completa un marcador que defina al ganador.');
      return;
    }
    setError('');
    void onSave(sets);
  }
  return <details className="rounded-xl border border-white/10 p-2">
    <summary className="cursor-pointer text-sm font-semibold">{match.status === 'DONE' ? 'Corregir marcador' : 'Cargar marcador'}</summary>
    <form className="mt-3 space-y-2" onSubmit={submit}>
      {Array.from({length:count},(_,i) => <div key={i} className="grid grid-cols-[1fr_4rem_4rem] items-center gap-2 text-xs">
        <span>{isSuper(i) ? `Súper tie-break a ${rules.matchTiebreakPoints}` : `Set ${i+1}`}</span>
        {(['a','b'] as const).map(side => <input key={side} className="input !p-2" name={`${side}-${i}`} disabled={saving}
          aria-label={`Pareja ${side.toUpperCase()}, ${isSuper(i) ? 'súper tie-break' : `set ${i+1}`}`}
          defaultValue={match.sets[i]?.[side] ?? ''} type="number" min={0} max={999} step={1} />)}
      </div>)}
      <p className="text-xs text-white/60">Columnas A y B en el mismo orden que las parejas de arriba.</p>
      {error && <p role="alert" className="text-bad">{error}</p>}
      <button className="btn-lime btn-sm" disabled={saving}>{saving ? 'Guardando…' : 'Guardar resultado'}</button>
    </form>
  </details>;
}

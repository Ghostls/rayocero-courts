import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RefreshCw } from 'lucide-react';
import { standings, type RRResult, type StandingRow } from '../../engine/roundrobin';
import { validateMatch, type Ruleset, type SetScore } from '../../engine/scoring';
import { dateKey, fmtDateLong } from '../../lib/time';
import { Card, Chip, Field } from '../../ui/kit';
import { isClosedMatch, matchGroupName, MatchCard, type Match } from './MatchDisplay';
import { OfficialResultCard, readOfficialResults, type OfficialResult } from './OfficialResults';

interface ResultMatch extends Match {
  draw_id: string;
  draw_kind: string;
  group_id: string | null;
  slot_a: string | null;
  slot_b: string | null;
  version: number;
  locked: boolean;
  has_loser_destination: boolean;
  next_match_id: string | null;
}

interface ResultData {
  rules: Ruleset;
  places: number;
  draws: { id: string; phase: string; size: number }[];
  matches: ResultMatch[];
  official?: OfficialResult[];
  officialUnavailable?: boolean;
}

interface Group {
  id: string;
  label: string;
  expectedSize: number;
  matches: ResultMatch[];
}

type MatchFilter = 'todos' | 'pendientes' | 'finalizados';
const REVIEW_ROLES = new Set(['SUPERADMIN', 'DIRECTOR', 'ARBITRO_PRINCIPAL']);
const UNDATED = 'sin-fecha';
type DayFixture = ResultMatch | OfficialResult;
const fixtureId = (match: DayFixture) => 'source_row' in match ? `excel-${match.source_row}` : match.id;
const resultClosed = (match: DayFixture) => 'source_row' in match || isClosedMatch(match);

function matchDays(matches: DayFixture[], timeZone: string) {
  const days = new Map<string, DayFixture[]>();
  const sorted = matches.map(match => {
    const official = 'source_row' in match;
    const start = official ? match.played_at : match.starts_at;
    const time = start ? Date.parse(start) : NaN;
    return { match, time: Number.isFinite(time) ? time : Infinity, number: official ? match.source_row : match.number };
  }).sort((a, b) => a.time - b.time || a.number - b.number);
  for (const { match, time } of sorted) {
    const day = Number.isFinite(time) ? dateKey(time, timeZone) : UNDATED;
    const fixtures = days.get(day) ?? [];
    fixtures.push(match);
    days.set(day, fixtures);
  }
  return days;
}

function groupResults(draws: ResultData['draws'], matches: ResultMatch[]) {
  const groups: Group[] = [];
  const elimination: ResultMatch[] = [];
  const byDraw = new Map<string, Map<string, ResultMatch[]>>();
  for (const match of matches) {
    if (match.status === 'BYE' || match.mstatus === 'CANCELADO') continue;
    if (match.draw_kind !== 'RR') {
      elimination.push(match);
      continue;
    }
    const name = match.group_id?.trim();
    const label = name ? matchGroupName(name) || `Grupo ${name}` : matchGroupName(match.round_name);
    const portions = byDraw.get(match.draw_id) ?? new Map<string, ResultMatch[]>();
    const fixtures = portions.get(label) ?? [];
    fixtures.push(match);
    portions.set(label, fixtures);
    byDraw.set(match.draw_id, portions);
  }

  for (const [drawId, portions] of byDraw) {
    const draw = draws.find(item => item.id === drawId);
    const slots = [...portions.values()].map(fixtures => new Set(fixtures.flatMap(match =>
      [match.slot_a, match.slot_b].filter((slot): slot is string => !!slot))));
    const known = slots.flatMap(ids => [...ids]);
    const verifiedSharedDraw = draw && known.length === draw.size && new Set(known).size === draw.size;
    [...portions].forEach(([label, fixtures], index) => {
      const expectedSize = portions.size === 1 ? draw?.size ?? 0 : verifiedSharedDraw ? slots[index]?.size ?? 0 : 0;
      groups.push({ id: `${drawId}:${label}`, label: label || matchGroupName(draw?.phase ?? '') || 'Fase de grupos', expectedSize, matches: fixtures });
    });
  }

  groups.sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));
  return { groups, elimination };
}

function usesSuperTiebreak(rules: Ruleset, index: number) {
  return rules.decider === 'MATCH_TIEBREAK' && rules.setsToWin > 1 && index === 2 * (rules.setsToWin - 1);
}

function groupTable(group: Group, rules: Ruleset) {
  const labels = new Map<string, string>();
  const games: RRResult[] = [];
  const fixtures = new Map<string, ResultMatch[]>();
  let unlinked = 0;

  for (const match of group.matches) {
    const sides = [[match.slot_a, match.home_label], [match.slot_b, match.away_label]] as const;
    for (const [slot, name] of sides) {
      const id = slot ?? (name ? `unlinked:${name}` : null);
      if (id && (name || !labels.has(id))) labels.set(id, name ?? 'Pareja sin nombre');
    }
    if (!match.slot_a || !match.slot_b || match.slot_a === match.slot_b) {
      unlinked++;
      continue;
    }
    const key = JSON.stringify([match.slot_a, match.slot_b].sort());
    const sameFixture = fixtures.get(key) ?? [];
    sameFixture.push(match);
    fixtures.set(key, sameFixture);
  }

  let duplicates = 0;
  let unresolved = 0;
  for (const sameFixture of fixtures.values()) {
    const [match] = sameFixture;
    if (sameFixture.length !== 1) {
      duplicates += sameFixture.length;
      continue;
    }
    if (!match?.slot_a || !match.slot_b || !isClosedMatch(match)) continue;
    const score = validateMatch(rules, match.sets);
    const winner = score.winner?.toLowerCase();
    if (!score.complete || (match.winner_side && winner !== match.winner_side)) {
      unresolved++;
      continue;
    }
    games.push({ a: match.slot_a, b: match.slot_b, setsA: score.setsA, setsB: score.setsB, gamesA: score.gamesA, gamesB: score.gamesB });
  }

  const { expectedSize } = group;
  const expected = expectedSize > 1 ? expectedSize * (expectedSize - 1) / 2 : null;
  const rows = standings([...labels.keys()], games);
  const complete = expected !== null && rows.length === expectedSize && group.matches.length === expected && games.length === expected;
  return { labels, rows, games, complete, expected, unlinked, duplicates, unresolved };
}

function tied(a: StandingRow, b: StandingRow, rows: StandingRow[], games: RRResult[]) {
  if (a.id === b.id) return true;
  if (a.points !== b.points) return false;
  if (rows.filter(row => row.points === a.points).length === 2 &&
      games.some(game => (game.a === a.id && game.b === b.id) || (game.a === b.id && game.b === a.id))) return false;
  return a.setsFor - a.setsAgainst === b.setsFor - b.setsAgainst
    && a.gamesFor - a.gamesAgainst === b.gamesFor - b.gamesAgainst && a.gamesFor === b.gamesFor;
}

function scoreRestriction(match: ResultMatch, supervisor: boolean) {
  if (match.mstatus === 'SUSPENDIDO') return 'Partido suspendido.';
  if (['WALKOVER', 'RETIRADO', 'CANCELADO'].includes(match.mstatus)) return 'Cerrado por decisión arbitral.';
  if (match.locked) return 'Marcador bloqueado.';
  if (!match.slot_a || !match.slot_b) return match.draw_kind === 'RR' ? 'Vincula ambas parejas para cargar el marcador.' : 'Cruce por definir.';
  if (match.slot_a === match.slot_b) return 'Revisa el cruce: se repite la misma pareja.';
  if (match.has_loser_destination) return 'Este cruce tiene destino de consolación y requiere gestión del cuadro.';
  if (match.status === 'DONE' && !supervisor) return 'La corrección corresponde a dirección o arbitraje principal.';
  return match.status === 'READY' || match.status === 'DONE' ? '' : 'Marcador pendiente de habilitación.';
}

export function ResultsDisplay({ db, tournamentId, categories, courts, timeZone, roles, revision }: {
  db: SupabaseClient; tournamentId: string; categories: { id: string; name: string }[];
  courts: ReadonlyMap<string, string>; timeZone: string; roles: string[]; revision: number;
}) {
  const [selected, setSelected] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [current, setCurrent] = useState<{ key: string; data: ResultData | null; error: string }>();
  const [filter, setFilter] = useState<MatchFilter>('todos');
  const [dayChoice, setDayChoice] = useState<{ tournamentId: string; day: string }>();
  const [saving, setSaving] = useState<string | null>(null);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState('');
  const [placesError, setPlacesError] = useState('');
  const category = categories.some(item => item.id === selected) ? selected : categories[0]?.id;
  const key = `${tournamentId}:${category}:${revision}:${refresh}`;
  const supervisor = roles.some(role => REVIEW_ROLES.has(role));

  useEffect(() => {
    if (!category) return;
    const request = new AbortController();
    async function load() {
      try {
        const params = { p_tournament: tournamentId, p_category: category };
        const [{ data: response, error }, official] = await Promise.all([
          db.rpc('courts_category_results', params).abortSignal(request.signal),
          readOfficialResults(db, params, request.signal),
        ]);
        if (error) throw new Error(error.message);
        const raw = response as ResultData | null;
        const data = raw && { ...raw, official: official.rows, officialUnavailable: official.unavailable, matches: raw.matches.map(match => ({
          ...match, sets: match.sets.map((set, index) => ({ ...set, mtb: set.mtb ?? usesSuperTiebreak(raw.rules, index) })),
        })) };
        if (!request.signal.aborted) setCurrent({ key, data, error: '' });
      } catch (error) {
        if (!request.signal.aborted) setCurrent({ key, data: null, error: error instanceof Error ? error.message : 'No se pudieron cargar los resultados.' });
      }
    }
    void load();
    return () => request.abort();
  }, [db, tournamentId, category, key]);

  const loaded = current?.key === key ? current : undefined;
  const data = loaded?.data;
  const { groups, elimination } = useMemo(() => data ? groupResults(data.draws, data.matches) : { groups: [], elimination: [] }, [data]);
  const sections = useMemo<{ id: string; label: string; matches: DayFixture[] }[]>(() => {
    const official = data?.official ?? [];
    const published = new Set(official.map(result => result.match_id));
    return [
      { id: 'official', label: 'Resultados oficiales', matches: official },
      ...groups.map(group => ({ id: group.id, label: group.label, matches: group.matches.filter(match => !published.has(match.id)) })),
      { id: 'elimination', label: 'Eliminación', matches: elimination.filter(match => !published.has(match.id)) },
    ];
  }, [data, groups, elimination]);
  const days = useMemo(() => matchDays(sections.flatMap(section => section.matches), timeZone), [sections, timeZone]);
  const matchSections = useMemo(() => new Map(sections.flatMap(section => section.matches.map(match => [fixtureId(match), section.id]))), [sections]);
  const dated = [...days.keys()].filter(day => day !== UNDATED).sort().reverse();
  const dayOptions = days.has(UNDATED) ? [...dated, UNDATED] : dated;
  const today = dateKey(Date.now(), timeZone);
  const defaultDay = dated.find(day => days.get(day)?.some(match => resultClosed(match) && (!('source_row' in match) || match.result_kind === 'SETS')))
    ?? dated.find(day => days.get(day)?.some(resultClosed))
    ?? (days.get(UNDATED)?.some(resultClosed) ? UNDATED : undefined)
    ?? [...dated].reverse().find(day => day >= today) ?? dated[0] ?? UNDATED;
  const requestedDay = dayChoice?.tournamentId === tournamentId ? dayChoice.day : 'auto';
  const selectedDay = requestedDay === 'all' || days.has(requestedDay) ? requestedDay : defaultDay;
  const shownDays = selectedDay === 'all' ? dayOptions : dayOptions.filter(day => day === selectedDay);
  const scoped = shownDays.flatMap(day => days.get(day) ?? []);
  const closed = scoped.filter(resultClosed).length;
  const hasMatches = dayOptions.length > 0;

  async function save(id: string, name: string, params: Record<string, unknown>, success: string) {
    if (inFlight.current) return 'Hay un guardado en curso.';
    inFlight.current = true;
    setSaving(id);
    setNotice('');
    try {
      const { error } = await db.rpc(name, params);
      if (error) throw new Error(error.message);
      setNotice(success);
      setRefresh(value => value + 1);
      return '';
    } catch (error) {
      return error instanceof Error ? error.message : 'No se pudo guardar.';
    } finally {
      inFlight.current = false;
      setSaving(null);
    }
  }

  function matchList(matches: DayFixture[], rules: Ruleset) {
    return <div className="grid min-w-0 gap-3 md:grid-cols-2">{matches.map(match => {
      if ('source_row' in match) return <OfficialResultCard key={fixtureId(match)} result={match} timeZone={timeZone} />;
      const restriction = scoreRestriction(match, supervisor);
      const winner = match.winner_side === 'a' ? match.home_label : match.winner_side === 'b' ? match.away_label : null;
      const loser = match.winner_side === 'a' ? match.away_label : match.winner_side === 'b' ? match.home_label : null;
      const next = elimination.find(item => item.id === match.next_match_id);
      const final = match.draw_kind === 'MAIN' && !match.next_match_id && /^final$/i.test(match.round_name.trim());
      return <div key={match.id} className="min-w-0 space-y-2 rounded-xl bg-black/20 p-2">
        <MatchCard match={match} courts={courts} timeZone={timeZone} showRound />
        {match.draw_kind !== 'RR' && winner && isClosedMatch(match) && <div className="space-y-0.5 px-1 text-sm text-white/70">
          <p><span className="font-semibold text-lime">{final ? 'Campeona' : 'Ganó'} </span>{winner}{next && ` · Siguiente partido #${next.number}`}</p>
          {loser && <p className="text-xs">{final ? 'Subcampeona' : match.has_loser_destination ? 'Perdió' : 'Quedó fuera de esta llave'} · {loser}</p>}
        </div>}
        {restriction ? <p className="px-1 text-xs text-white/65">{restriction}</p>
          : <ScoreForm key={match.version} match={match} rules={rules} disabled={saving !== null} saving={saving === match.id}
            onSave={sets => save(match.id, 'courts_save_result', { p_match: match.id, p_expected_version: match.version, p_sets: sets },
              `Resultado del partido #${match.number} guardado.`)} />}
      </div>;
    })}</div>;
  }

  return <div className="min-w-0 space-y-4">
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="h-display text-xl">Resultados y clasificación</h2>
        {category && <button type="button" className="btn-ghost btn-sm min-h-11 w-full sm:w-auto" disabled={saving !== null || !loaded} onClick={() => {
          setNotice('');
          setPlacesError('');
          setRefresh(value => value + 1);
        }}><RefreshCw size={14} aria-hidden="true" /> Actualizar resultados</button>}
      </div>
      {category ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Categoría de resultados" className="min-w-0"><select className="input min-h-11" value={category} disabled={saving !== null}
          onChange={event => {
            setSelected(event.target.value);
            setCurrent(undefined);
            setFilter('todos');
            setNotice('');
            setPlacesError('');
          }}>
          {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></Field>
        <Field label="Jornada" className="min-w-0"><select aria-label="Jornada" className="input min-h-11" value={hasMatches ? selectedDay : ''}
          disabled={saving !== null || !hasMatches}
          onChange={event => setDayChoice({ tournamentId, day: event.target.value })}>
          {!hasMatches && <option value="">Sin jornadas disponibles</option>}
          {hasMatches && <option value="all">Todas las jornadas</option>}
          {dayOptions.map(day => <option key={day} value={day}>{day === UNDATED ? 'Sin fecha programada' : fmtDateLong(day)}</option>)}
        </select></Field>
        <Field label="Estado del partido" className="min-w-0"><select className="input min-h-11" value={filter} disabled={saving !== null}
          onChange={event => setFilter(event.target.value as MatchFilter)}>
          <option value="todos">Todos</option>
          <option value="pendientes">Pendientes ({scoped.length - closed})</option>
          <option value="finalizados">Finalizados ({closed})</option>
        </select></Field>
      </div> : <p className="text-white/65">No hay categorías para consultar.</p>}
      {notice && <p role="status" className="text-lime">{notice}</p>}
      {category && !loaded && <p role="status">Cargando resultados…</p>}
      {loaded?.error && <p role="alert" className="text-bad">{loaded.error.includes('courts_category_results')
        ? 'Aplica la migración 011 para habilitar Resultados.' : loaded.error}</p>}
      {loaded && !loaded.error && !data && <p className="text-white/65">Sin acceso a los resultados de esta categoría.</p>}
      {data?.officialUnavailable && <p role="status" className="text-sm text-warn">No se pudieron actualizar los resultados oficiales del Excel.</p>}
      {data && !hasMatches && <p className="text-white/65">Esta categoría aún no tiene partidos activos.</p>}
      {data && hasMatches && <div className="flex flex-wrap gap-2">
        <Chip tone="ok">{closed} de {scoped.length} finalizados</Chip>
        <Chip>{data.rules.name}</Chip>
        {data.rules.gameMode === 'GOLDEN' && <Chip>Punto de oro</Chip>}
      </div>}
      {groups.length > 0 && data && <div className="space-y-3 border-t border-white/10 pt-3">
        <p className="text-sm text-white/65">
          {data.places ? `${data.places} ${data.places === 1 ? 'cupo' : 'cupos'} por grupo.` : 'La clasificación está pendiente de definir los cupos por grupo.'}
          {' '}Orden de Courts por victorias, duelo directo si empatan dos, diferencia de sets, diferencia de juegos y juegos a favor.
        </p>
        {supervisor && <form key={key} className="space-y-2" onSubmit={async event => {
          event.preventDefault();
          const places = Number(new FormData(event.currentTarget).get('places'));
          setPlacesError(await save('places', 'courts_set_advancement', { p_category: category, p_places: places }, 'Cupos guardados para esta categoría.'));
        }}>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Cupos por grupo"><input className="input" type="number" name="places" min={1} max={32}
              required disabled={saving !== null} defaultValue={data.places || ''} /></Field>
            <button type="submit" className="btn-ghost btn-sm" disabled={saving !== null}>{saving === 'places' ? 'Guardando cupos…' : 'Guardar cupos'}</button>
          </div>
          {placesError && <p role="alert" className="text-sm text-bad">{placesError}</p>}
        </form>}
      </div>}
    </Card>
    {data && shownDays.map(day => {
      const visible = (days.get(day) ?? []).filter(match => filter === 'todos' || resultClosed(match) === (filter === 'finalizados'));
      const bySection = new Map<string, DayFixture[]>();
      for (const match of visible) {
        const id = matchSections.get(fixtureId(match));
        if (!id) continue;
        const matches = bySection.get(id) ?? [];
        matches.push(match);
        bySection.set(id, matches);
      }
      return <Card key={day} className="min-w-0 space-y-4 !p-4 sm:!p-5">
        <h3 className="h-display text-lg first-letter:uppercase">{day === UNDATED ? 'Sin fecha programada' : fmtDateLong(day)}</h3>
        {visible.length === 0 && <p className="text-sm text-white/65">No hay partidos con este estado en la jornada.</p>}
        {sections.map(section => {
          const matches = bySection.get(section.id);
          return matches && <section key={section.id} className="min-w-0 space-y-2">
            <h4 className="label">{section.label}</h4>
            {matchList(matches, data.rules)}
          </section>;
        })}
      </Card>;
    })}
    {data && groups.length > 0 && <section aria-label="Clasificación general" className="space-y-3">
      <h3 className="h-display text-lg">Clasificación general</h3>
      {groups.map(group => <GroupResults key={group.id} group={group} rules={data.rules} places={data.places} />)}
    </section>}
  </div>;
}

function GroupResults({ group, rules, places }: {
  group: Group; rules: Ruleset; places: number;
}) {
  const { labels, rows, games, complete, expected, unlinked, duplicates, unresolved } = groupTable(group, rules);
  const boundary = places > 0 ? rows[places - 1] : undefined;
  const next = places > 0 ? rows[places] : undefined;
  const cutoffTie = !!(complete && boundary && next && tied(boundary, next, rows, games));
  const issues = [
    expected === null ? 'Tamaño del grupo por confirmar' : expected !== group.matches.length ? 'Calendario del grupo por revisar' : '',
    unlinked === 1 ? '1 cruce con parejas por revisar' : unlinked > 1 ? `${unlinked} cruces con parejas por revisar` : '',
    duplicates ? `${duplicates} cruces duplicados` : '',
    unresolved === 1 ? '1 resultado por validar' : unresolved > 1 ? `${unresolved} resultados por validar` : '',
  ].filter(Boolean);

  return <Card className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="h-display text-lg">{group.label}</h3>
      <Chip tone={complete ? 'ok' : 'info'}>{complete ? 'Grupo completo' : 'Tabla provisional'}</Chip>
    </div>
    <p className="text-sm text-white/65">{games.length} de {expected ?? group.matches.length} resultados computados</p>
    {issues.length > 0 && <p className="text-sm text-warn">{issues.join(' · ')}</p>}
    {cutoffTie && <p className="text-sm text-warn">Hay un empate por el último cupo. Esas parejas quedan pendientes de desempate.</p>}
    {rows.length > 0 && <div role="region" tabIndex={0} aria-label={`Tabla de clasificación · ${group.label}`}
      className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-lime">
      <table className="tbl w-full min-w-[35rem]">
        <thead><tr>
          <th scope="col">Pos.</th><th scope="col">Pareja</th><th scope="col" title="Partidos jugados">PJ</th>
          <th scope="col" title="Partidos ganados">PG</th><th scope="col" title="Partidos perdidos">PP</th>
          <th scope="col">Sets</th><th scope="col">Juegos</th><th scope="col">Clasificación</th>
        </tr></thead>
        <tbody>{rows.map(row => {
          const disputed = cutoffTie && boundary && tied(row, boundary, rows, games);
          const status = !complete ? 'Pendiente' : !places ? 'Sin cupos definidos'
            : disputed ? 'Desempate pendiente' : row.rank <= places ? 'Clasifica' : 'No clasifica';
          return <tr key={row.id}>
            <td className="tabular-nums">{disputed ? '—' : row.rank}</td>
            <th scope="row" className="border-t border-white/5 !whitespace-normal !text-sm !normal-case !tracking-normal text-paper">{labels.get(row.id)}</th>
            <td>{row.played}</td><td>{row.won}</td><td>{row.lost}</td><td>{row.setsFor}–{row.setsAgainst}</td>
            <td>{row.gamesFor}–{row.gamesAgainst}</td>
            <td><Chip tone={status === 'Clasifica' ? 'lime' : disputed ? 'warn' : 'mute'}>{status}</Chip></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </Card>;
}

export function CalendarScoreEditor({ db, tournamentId, matchId, categoryId, roles, disabled, onSaving, onSaved }: {
  db: SupabaseClient; tournamentId: string; matchId: string; categoryId: string; roles: readonly string[];
  disabled: boolean; onSaving: (saving: boolean) => void; onSaved: () => void;
}) {
  const [loaded, setLoaded] = useState<{ match: ResultMatch; rules: Ruleset }>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const writing = useRef(false);
  const supervisor = roles.some(role => REVIEW_ROLES.has(role));

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const { data, error } = await db.rpc('courts_category_results', { p_tournament: tournamentId, p_category: categoryId })
          .abortSignal(request.signal);
        if (error) throw new Error(error.code === 'PGRST202' || error.code === '42883'
          ? 'Aplica la migración 011 para cargar resultados.' : error.message);
        const result = data as ResultData | null;
        const match = result?.matches.find(item => item.id === matchId);
        if (!match || !result) throw new Error('No hay un marcador editable para este partido.');
        if (!request.signal.aborted) setLoaded({ match, rules: result.rules });
      } catch (failure) {
        if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'No se pudo consultar el partido.');
      }
    })();
    return () => request.abort();
  }, [db, tournamentId, matchId, categoryId, refresh]);

  function reload() {
    setError('');
    setStale(false);
    setLoaded(undefined);
    setRefresh(value => value + 1);
  }

  async function save(sets: SetScore[]) {
    if (!loaded || disabled || stale || writing.current || scoreRestriction(loaded.match, supervisor)) {
      return 'Actualiza el partido antes de guardar el marcador.';
    }
    writing.current = true;
    setSaving(true);
    onSaving(true);
    try {
      const { error } = await db.rpc('courts_save_result', {
        p_match: loaded.match.id, p_expected_version: loaded.match.version, p_sets: sets,
      });
      if (error) {
        if (error.code === '40001') setStale(true);
        return error.message;
      }
      onSaved();
      return '';
    } catch (failure) {
      return failure instanceof Error ? failure.message : 'No se pudo guardar el resultado.';
    } finally {
      writing.current = false;
      setSaving(false);
      onSaving(false);
    }
  }

  const restriction = loaded ? scoreRestriction(loaded.match, supervisor) : '';
  return <section className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-3" aria-label="Edición del marcador">
    <h4 className="font-semibold">{loaded?.match.status === 'DONE' ? 'Corregir marcador' : 'Cargar marcador'}</h4>
    {error && <p role="alert" className="text-sm text-warn">{error}</p>}
    {!loaded && !error && <p role="status" className="text-sm text-white/65">Cargando reglamento y marcador…</p>}
    {restriction && <p className="text-sm text-warn">{restriction}</p>}
    {loaded && !restriction && <ScoreForm key={loaded.match.version} match={loaded.match} rules={loaded.rules}
      disabled={disabled || saving || stale} saving={saving} onSave={save} inline />}
    {(stale || error) && <button type="button" className="btn-ghost btn-sm" onClick={reload}>Actualizar marcador</button>}
  </section>;
}

function ScoreForm({ match, rules, disabled, saving, onSave, inline = false }: {
  match: ResultMatch; rules: Ruleset; disabled: boolean; saving: boolean;
  onSave: (sets: SetScore[]) => Promise<string>; inline?: boolean;
}) {
  const [error, setError] = useState('');
  const count = 2 * rules.setsToWin - 1;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const input = new FormData(event.currentTarget);
    const sets: SetScore[] = [];
    for (let index = 0; index < count; index++) {
      const a = input.get(`a-${index}`);
      const b = input.get(`b-${index}`);
      if (a === '' && b === '') continue;
      if (!a || !b || sets.length !== index) {
        setError('Completa ambos valores de cada set en orden.');
        return;
      }
      sets.push({ a: Number(a), b: Number(b), mtb: usesSuperTiebreak(rules, index) });
    }
    const result = validateMatch(rules, sets);
    if (!result.complete) {
      setError(result.errors.join(' · ') || 'Completa un marcador que defina a la pareja ganadora.');
      return;
    }
    setError('');
    const failure = await onSave(sets);
    if (failure) setError(failure);
  }

  const form = <form className="mt-3 space-y-2" onSubmit={submit}>
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="sr-only">Marcador del partido #{match.number}</legend>
      <div className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] gap-2 px-0.5 text-center text-xs text-white/70">
        <span /><span>{inline ? 'Local (A)' : 'Pareja A'}</span><span>{inline ? 'Visitante (B)' : 'Pareja B'}</span>
      </div>
      {Array.from({ length: count }, (_, index) => {
        const superTiebreak = usesSuperTiebreak(rules, index);
        return <div key={index} className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-2 text-xs">
          <span>{superTiebreak ? `Súper tie-break a ${rules.matchTiebreakPoints}` : `Set ${index + 1}`}</span>
          {(['a', 'b'] as const).map(side => <input key={side} className="input !p-2" name={`${side}-${index}`}
            aria-label={`Pareja ${side.toUpperCase()}, ${superTiebreak ? 'súper tie-break' : `set ${index + 1}`}`}
            defaultValue={match.sets[index]?.[side] ?? ''} type="number" min={0} max={999} step={1} />)}
        </div>;
      })}
    </fieldset>
    <p className="text-xs text-white/65">A y B siguen el orden del partido.</p>
    {error && <p role="alert" className="text-sm text-bad">{error}</p>}
    <button type="submit" className="btn-lime btn-sm" disabled={disabled}>{saving ? 'Guardando…' : 'Guardar resultado'}</button>
  </form>;
  if (inline) return form;
  return <details className="rounded-xl border border-white/10 p-2">
    <summary className="cursor-pointer text-sm font-semibold">{match.status === 'DONE' ? 'Corregir marcador' : 'Cargar marcador'}</summary>
    {form}
  </details>;
}

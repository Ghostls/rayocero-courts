/**
 * @file MatchesPage.tsx
 * @brief Operación de partidos para árbitros: llamado, inicio, captura de marcador con validación en vivo,
 *        W.O., validación, correcciones con análisis de impacto/aprobación e incidencias. Bloqueo optimista por versión.
 */
import { useMemo, useState } from 'react';
import { Check, Flag, Megaphone, Play, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { useApp } from '../../data/store';
import { regLabel, nowTs, isLate } from '../../data/selectors';
import { useSession } from '../../data/session';
import { can } from '../../lib/rbac';
import { fmtTime12 } from '../../lib/time';
import { getRuleset, validateMatch, formatSets, type SetScore } from '../../engine/scoring';
import { SPORT_LABEL, type MatchRecord, type Tournament } from '../../types';
import { Chip, Empty, Field, Modal, ScoreVenn, Segmented, attempt, toast } from '../../ui/kit';
import { MSTATUS_LABEL, MSTATUS_TONE } from '../../ui/shared';
import { Gate, PageHead } from './common';

type Filter = 'activos' | 'proximos' | 'finalizados' | 'todos';

export default function MatchesPage() {
  return <Gate perm="result.record">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const role = useSession((s) => s.role);
  const [f, setF] = useState<Filter>('activos');
  const [sport, setSport] = useState<'ALL' | 'PADEL' | 'BEACH_TENNIS'>('ALL');
  const [q, setQ] = useState('');
  const [score, setScore] = useState<{ m: MatchRecord; version: number; correct: boolean } | null>(null);
  const [wo, setWo] = useState<{ m: MatchRecord; version: number } | null>(null);
  const now = nowTs(ds);
  const list = useMemo(() => {
    const nq = q.trim().toLowerCase();
    return ds.matches
      .filter((m) => m.tournamentId === t.id && m.status !== 'BYE' && (sport === 'ALL' || m.sport === sport))
      .filter((m) => (f === 'activos' ? ['LLAMADO', 'EN_CANCHA', 'EN_CURSO'].includes(m.mstatus) || isLate(m, now) : f === 'proximos' ? m.mstatus === 'PROGRAMADO' && m.start != null : f === 'finalizados' ? ['FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO'].includes(m.mstatus) : true))
      .filter((m) => !nq || `${regLabel(ds, m.a, false)} ${regLabel(ds, m.b, false)} #${m.number}`.toLowerCase().includes(nq))
      .sort((a, b) => (a.start ?? 9e15) - (b.start ?? 9e15))
      .slice(0, 80);
  }, [ds, t.id, f, sport, q, now]);

  return (
    <div className="space-y-5">
      <PageHead title="Partidos" sub="Resultados con validación de reglas y bloqueo ante ediciones simultáneas." />
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<Filter> value={f} onChange={setF} options={[{ value: 'activos', label: 'Activos' }, { value: 'proximos', label: 'Próximos' }, { value: 'finalizados', label: 'Finalizados' }, { value: 'todos', label: 'Todos' }]} />
        <Segmented value={sport} onChange={setSport} options={[{ value: 'ALL', label: 'Todos' }, { value: 'PADEL', label: 'Pádel' }, { value: 'BEACH_TENNIS', label: 'Beach' }]} />
        <input className="input !w-64" placeholder="Buscar jugador o #…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!list.length && <Empty title="Sin partidos en esta vista" hint="Cambia el filtro o avanza el reloj de simulación desde el Panel." />}
      <div className="grid gap-3 lg:grid-cols-2">
        {list.map((m) => {
          const court = ds.courts.find((c) => c.id === m.courtId);
          const cat = ds.categories.find((c) => c.id === m.categoryId);
          const canRec = can(role, 'result.record', m.sport);
          const setsA = m.sets.filter((s) => s.a > s.b).length;
          const setsB = m.sets.filter((s) => s.b > s.a).length;
          const late = isLate(m, now);
          const set = (to: Parameters<typeof ds.setMatchStatus>[1], msg: string) => attempt(() => ds.setMatchStatus(m.id, to), msg);
          return (
            <div key={m.id} className="glass space-y-3 !rounded-2xl p-4">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/50">
                <span className="font-mono">#{String(m.number).padStart(3, '0')}</span><span style={{ color: cat?.color }}>●</span><span>{SPORT_LABEL[m.sport]} · {cat?.name} · {m.roundName}</span>
                <Chip tone={MSTATUS_TONE[m.mstatus]}>{MSTATUS_LABEL[m.mstatus]}</Chip>{late && <Chip tone="bad">Atrasado</Chip>}{m.locked && <Chip tone="mute">Bloqueado</Chip>}
                <span className="ml-auto">{court?.code ?? 'Sin cancha'} · {m.start ? fmtTime12(m.start, t.tz) : 'Sin hora'}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-1 text-sm font-semibold"><div className={`truncate ${m.winner === m.a && m.a ? 'text-lime' : ''}`}>{regLabel(ds, m.a, false) || 'Por definir'}</div><div className={`truncate ${m.winner === m.b && m.b ? 'text-lime' : ''}`}>{regLabel(ds, m.b, false) || 'Por definir'}</div></div>
                {m.status === 'DONE' && <ScoreVenn a={m.mstatus === 'WALKOVER' ? (m.winner === m.a ? 'W' : 0) : setsA} b={m.mstatus === 'WALKOVER' ? (m.winner === m.b ? 'W' : 0) : setsB} size={46} win={m.winner === m.a ? 'A' : 'B'} />}
              </div>
              {m.sets.length > 0 && <div className="font-mono text-xs text-white/60">{formatSets(m.sets)}</div>}
              <div className="flex flex-wrap gap-2">
                {m.status === 'READY' && m.mstatus === 'PROGRAMADO' && canRec && <button className="btn-ghost btn-sm" onClick={() => set('LLAMADO', 'Pareja llamada')}><Megaphone size={12} />Llamar</button>}
                {m.status === 'READY' && ['PROGRAMADO', 'LLAMADO'].includes(m.mstatus) && canRec && <button className="btn-ghost btn-sm" onClick={() => set('EN_CANCHA', 'En cancha')}>En cancha</button>}
                {m.status === 'READY' && ['PROGRAMADO', 'LLAMADO', 'EN_CANCHA'].includes(m.mstatus) && canRec && <button className="btn-lime btn-sm" onClick={() => set('EN_CURSO', 'Partido iniciado')}><Play size={12} />Iniciar</button>}
                {m.status === 'READY' && !['CANCELADO', 'SUSPENDIDO'].includes(m.mstatus) && canRec && <button className="btn-lime btn-sm" onClick={() => setScore({ m, version: m.version, correct: false })}><Check size={12} />Resultado</button>}
                {m.status === 'READY' && canRec && <button className="btn-ghost btn-sm" onClick={() => setWo({ m, version: m.version })}><Flag size={12} />W.O.</button>}
                {m.mstatus === 'FINALIZADO' && can(role, 'result.validate', m.sport) && <button className="btn-ghost btn-sm" onClick={() => attempt(() => ds.validateResult(m.id), 'Resultado validado')}>Validar</button>}
                {m.status === 'DONE' && m.mstatus !== 'WALKOVER' && can(role, 'result.correct', m.sport) && <button className="btn-danger btn-sm" onClick={() => setScore({ m, version: m.version, correct: true })}><ShieldAlert size={12} />Corregir</button>}
              </div>
            </div>
          );
        })}
      </div>
      {score && <ScoreModal key={score.m.id + score.version} {...score} onClose={() => setScore(null)} />}
      {wo && <WoModal {...wo} onClose={() => setWo(null)} />}
    </div>
  );
}

function ScoreModal({ m, version, correct, onClose }: { m: MatchRecord; version: number; correct: boolean; onClose: () => void }) {
  const ds = useApp();
  const cat = ds.categories.find((c) => c.id === m.categoryId);
  const rs = getRuleset(cat?.rulesetId ?? '');
  const [sets, setSets] = useState<{ a: string; b: string }[]>(m.sets.length ? m.sets.map((s) => ({ a: String(s.a), b: String(s.b) })) : [{ a: '', b: '' }]);
  const [impact, setImpact] = useState<{ invalidated: string[]; pending: SetScore[] } | null>(null);
  const parsed: SetScore[] = [];
  let a = 0, b = 0;
  sets.forEach((s) => {
    const isDecider = a === rs.setsToWin - 1 && b === rs.setsToWin - 1 && rs.setsToWin > 1;
    const mtb = isDecider && rs.decider === 'MATCH_TIEBREAK';
    const sc: SetScore = { a: Number(s.a), b: Number(s.b), ...(mtb ? { mtb: true } : {}) };
    parsed.push(sc);
    if (sc.a > sc.b) a++; else if (sc.b > sc.a) b++;
  });
  const empty = sets.some((s) => s.a === '' || s.b === '');
  const v = validateMatch(rs, parsed);
  const canSave = !empty && v.ok && v.complete;

  const save = () => {
    if (correct) {
      const r = attempt(() => ds.correctResult(m.id, parsed, false));
      if (!r.ok) return;
      if (r.value.requiresApproval) { setImpact({ invalidated: r.value.invalidated, pending: parsed }); return; }
      toast.ok('Resultado corregido'); onClose();
    } else {
      const r = attempt(() => ds.recordResult(m.id, parsed, version), 'Resultado guardado');
      if (r.ok) onClose();
    }
  };
  return (
    <Modal open onClose={onClose} title={correct ? `Corregir #${m.number}` : `Resultado #${m.number}`}>
      <div className="space-y-4">
        <div className="text-sm font-semibold"><div>{regLabel(ds, m.a, false)}</div><div className="text-white/50">vs</div><div>{regLabel(ds, m.b, false)}</div></div>
        <div className="text-[11px] text-white/40">{rs.name}. Pon los games de cada set; el súper tie-break se pide solo cuando corresponde.</div>
        <div className="space-y-2">
          {sets.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-16 text-xs text-white/50">{parsed[i]?.mtb ? 'Súper TB' : `Set ${i + 1}`}</span>
              <input inputMode="numeric" className="input !w-16 text-center" value={s.a} onChange={(e) => setSets(sets.map((x, j) => (j === i ? { ...x, a: e.target.value.replace(/\D/g, '') } : x)))} aria-label={`Set ${i + 1} pareja A`} />
              <span className="text-white/30">–</span>
              <input inputMode="numeric" className="input !w-16 text-center" value={s.b} onChange={(e) => setSets(sets.map((x, j) => (j === i ? { ...x, b: e.target.value.replace(/\D/g, '') } : x)))} aria-label={`Set ${i + 1} pareja B`} />
              {sets.length > 1 && <button className="btn-ghost btn-sm !p-2" onClick={() => setSets(sets.filter((_, j) => j !== i))} aria-label="Quitar set"><Trash2 size={12} /></button>}
            </div>
          ))}
          <button className="btn-ghost btn-sm" onClick={() => setSets([...sets, { a: '', b: '' }])}><Plus size={12} />Agregar set</button>
        </div>
        {!empty && !v.ok && <div className="space-y-1">{v.errors.map((e) => <div key={e} className="rounded-xl bg-bad/10 px-3 py-2 text-xs text-bad">{e}</div>)}</div>}
        {!empty && v.ok && !v.complete && <div className="rounded-xl bg-warn/10 px-3 py-2 text-xs text-warn">Faltan sets para definir un ganador.</div>}
        {canSave && <div className="rounded-xl bg-lime/10 px-3 py-2 text-xs text-lime">Ganador: {v.winner === 'A' ? regLabel(ds, m.a, false) : regLabel(ds, m.b, false)} ({v.setsA}-{v.setsB} en sets)</div>}
        {impact ? (
          <div className="space-y-3 rounded-2xl border border-bad/30 bg-bad/10 p-4 text-sm">
            <div className="font-semibold text-bad">Esta corrección cambia al ganador y afecta {impact.invalidated.length} partido(s) posteriores.</div>
            <p className="text-white/70">Los resultados de rondas siguientes se invalidan y quedan en auditoría. Requiere aprobación explícita.</p>
            <button className="btn-danger w-full" onClick={() => { const r = attempt(() => ds.correctResult(m.id, impact.pending, true), 'Corrección aplicada'); if (r.ok) onClose(); }}>Aprobar y aplicar</button>
          </div>
        ) : <button className="btn-lime w-full" disabled={!canSave} onClick={save}>{correct ? 'Analizar corrección' : 'Guardar resultado'}</button>}
      </div>
    </Modal>
  );
}

function WoModal({ m, version, onClose }: { m: MatchRecord; version: number; onClose: () => void }) {
  const ds = useApp();
  const [winner, setWinner] = useState<'A' | 'B'>('A');
  const [reason, setReason] = useState('No presentación');
  return (
    <Modal open onClose={onClose} title={`W.O. #${m.number}`}>
      <div className="space-y-4">
        <Field label="Gana por W.O." group><Segmented value={winner} onChange={setWinner} options={[{ value: 'A', label: regLabel(ds, m.a, true) || 'A' }, { value: 'B', label: regLabel(ds, m.b, true) || 'B' }]} /></Field>
        <Field label="Motivo"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <button className="btn-danger w-full" disabled={reason.trim().length < 3} onClick={() => { if (attempt(() => ds.recordWalkover(m.id, winner, reason.trim(), version), 'W.O. registrado').ok) onClose(); }}>Confirmar W.O.</button>
      </div>
    </Modal>
  );
}

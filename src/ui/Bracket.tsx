/**
 * @file Bracket.tsx
 * @brief Visualización de cuadros (principal, consolación, round robin) por rondas. Sólo lectura + callback de selección.
 */
import { useMemo } from 'react';
import { useApp } from '../data/store';
import { regLabel, groupStandings } from '../data/selectors';
import { BYE } from '../engine/bracket';
import { formatSets } from '../engine/scoring';
import { cx } from '../lib/util';
import type { MatchRecord } from '../types';
import { Chip } from './kit';
import { MSTATUS_LABEL, MSTATUS_TONE } from './shared';

function Slot({ id, win, seed }: { id: string | null; win: boolean; seed?: number | null }) {
  const label = useApp((s) => (id === BYE ? 'BYE' : id ? regLabel(s, id, true) : 'Por definir'));
  return (
    <div className={cx('flex items-center justify-between gap-2 px-3 py-1.5 text-xs', win ? 'font-bold text-lime' : id === BYE ? 'text-white/30' : !id ? 'italic text-white/35' : 'text-paper')}>
      <span className="truncate">{label}</span>
      {seed ? <span className="font-mono text-[10px] text-white/40">#{seed}</span> : null}
    </div>
  );
}

function MCell({ m, onPick, selected }: { m: MatchRecord; onPick?: (m: MatchRecord) => void; selected?: boolean }) {
  const seedOf = useApp((s) => (id: string | null) => s.registrations.find((r) => r.id === id)?.seed ?? null);
  return (
    <button onClick={() => onPick?.(m)} disabled={!onPick} className={cx('w-[190px] overflow-hidden rounded-xl border bg-white/[0.03] text-left transition', selected ? 'border-lime' : 'border-white/10', onPick && 'hover:border-lime/50')}>
      <Slot id={m.a} win={m.winner != null && m.winner === m.a} seed={seedOf(m.a)} />
      <div className="h-px bg-white/10" />
      <Slot id={m.b} win={m.winner != null && m.winner === m.b} seed={seedOf(m.b)} />
      <div className="flex items-center justify-between gap-1 border-t border-white/5 bg-black/20 px-3 py-1">
        {m.status === 'BYE' ? <span className="text-[10px] italic text-white/40">Pasa directo (BYE)</span> : (
          <>
            <span className="font-mono text-[10px] text-white/40">#{String(m.number).padStart(3, '0')}</span>
            {m.sets.length ? <span className="font-mono text-[10px] text-white/60">{formatSets(m.sets)}</span> : <Chip tone={MSTATUS_TONE[m.mstatus]} className="!px-1.5 !py-0 !text-[9px]">{MSTATUS_LABEL[m.mstatus]}</Chip>}
          </>
        )}
      </div>
    </button>
  );
}

export function BracketView({ categoryId, kind = 'MAIN', onPick, selectedId }: { categoryId: string; kind?: 'MAIN' | 'CONS'; onPick?: (m: MatchRecord) => void; selectedId?: string | null }) {
  const matches = useApp((s) => s.matches);
  const rounds = useMemo(() => {
    const ms = matches.filter((m) => m.categoryId === categoryId && m.draw === kind).sort((a, b) => a.round - b.round || a.index - b.index);
    const by = new Map<number, MatchRecord[]>();
    for (const m of ms) (by.get(m.round) ?? by.set(m.round, []).get(m.round)!).push(m);
    return [...by.entries()];
  }, [matches, categoryId, kind]);
  if (!rounds.length) return null;
  return (
    <div className="overflow-x-auto pb-3">
      <div className="flex min-w-max items-stretch gap-8">
        {rounds.map(([round, ms]) => (
          <div key={round} className="flex flex-col">
            <div className="label mb-3 text-center">{ms[0]?.roundName}</div>
            <div className="flex flex-1 flex-col justify-around gap-3">
              {ms.map((m) => <MCell key={m.id} m={m} onPick={onPick} selected={selectedId === m.id} />)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function GroupView({ categoryId, onPick }: { categoryId: string; onPick?: (m: MatchRecord) => void }) {
  const ds = useApp();
  const groups = useMemo(() => [...new Set(ds.matches.filter((m) => m.categoryId === categoryId && m.draw === 'RR').map((m) => m.groupId ?? null))], [ds.matches, categoryId]);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {groups.map((g) => {
        const rows = groupStandings(ds, categoryId, g);
        const ms = ds.matches.filter((m) => m.categoryId === categoryId && m.draw === 'RR' && (m.groupId ?? null) === g);
        return (
          <div key={g ?? 'liga'} className="glass space-y-4 !p-4">
            <div className="label">{g ? `Grupo ${g}` : 'Tabla general'}</div>
            <table className="tbl w-full">
              <thead><tr><th>#</th><th>Pareja</th><th>PJ</th><th>PG</th><th>Sets</th><th>Games</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id}><td className="font-mono text-white/50">{i + 1}</td><td className={cx('font-semibold', i === 0 && r.played > 0 && 'text-lime')}>{regLabel(ds, r.id, true)}</td><td>{r.played}</td><td>{r.won}</td><td className="font-mono">{r.setsFor}-{r.setsAgainst}</td><td className="font-mono">{r.gamesFor}-{r.gamesAgainst}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="grid gap-2 sm:grid-cols-2">{ms.filter((m) => m.status !== 'BYE').map((m) => <MCell key={m.id} m={m} onPick={onPick} />)}</div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * @file RankingPage.tsx
 * @brief Ranking del circuito (puntos por posición) y Elo auditable, por deporte y género; campeones por categoría.
 */
import { useState } from 'react';
import { useApp } from '../../data/store';
import { categoryPlacements, playerName, rankingFor, regLabel } from '../../data/selectors';
import { DEFAULT_POINTS } from '../../engine/rating';
import { SPORT_LABEL, GENDER_LABEL, type Gender, type Sport } from '../../types';
import { Card, Chip, Empty, Segmented, Table } from '../../ui/kit';
import { PageHead } from './common';

export default function RankingPage() {
  const ds = useApp();
  const [sport, setSport] = useState<Sport>('PADEL');
  const [g, setG] = useState<Gender | 'ALL'>('ALL');
  const rows = rankingFor(ds, sport, g === 'ALL' ? null : g);
  const cats = ds.categories.filter((c) => c.sport === sport && (g === 'ALL' || c.gender === g));
  return (
    <div className="space-y-6">
      <PageHead title="Ranking" sub="Puntos por posición final + Elo recalculado cronológicamente (reproducible, sin editar a mano)." />
      <div className="flex flex-wrap gap-3"><Segmented value={sport} onChange={setSport} options={[{ value: 'PADEL', label: 'Pádel' }, { value: 'BEACH_TENNIS', label: 'Beach tennis' }]} /><Segmented value={g} onChange={setG} options={[{ value: 'ALL', label: 'Todos' }, { value: 'M', label: 'Masc.' }, { value: 'F', label: 'Fem.' }, { value: 'MIXTO', label: 'Mixto' }]} /></div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cats.map((c) => { const pl = categoryPlacements(ds, c.id).filter((x) => x.placement === 'CAMPEON' || x.placement === 'SUBCAMPEON' || x.placement === 'CONS_CAMPEON'); return (
          <Card key={c.id}><div className="label" style={{ color: c.color }}>{SPORT_LABEL[c.sport]} · {GENDER_LABEL[c.gender]} {c.name}</div>
            {pl.length ? pl.map((x) => <div key={x.regId + x.placement} className="mt-2 flex items-center gap-2 text-sm"><Chip tone={x.placement === 'CAMPEON' ? 'lime' : 'mute'}>{x.placement === 'CAMPEON' ? 'Campeón' : x.placement === 'SUBCAMPEON' ? 'Subcampeón' : 'Consolación'}</Chip><span className="truncate">{regLabel(ds, x.regId, false)}</span></div>) : <div className="mt-2 text-xs text-white/40">En disputa…</div>}</Card>); })}
      </div>
      {rows.length ? <Table head={['#', 'Jugador', 'Puntos', 'Elo', 'Títulos', 'PJ', 'PG']}>{rows.slice(0, 50).map((r, i) => <tr key={r.playerId}><td className="font-mono text-white/40">{i + 1}</td><td className="font-semibold">{playerName(ds.players.find((p) => p.id === r.playerId))}</td><td className="font-bold text-lime">{r.points}</td><td className="font-mono">{Math.round(r.elo)}</td><td>{r.titles}</td><td>{r.played}</td><td>{r.won}</td></tr>)}</Table> : <Empty title="Aún no hay posiciones finales" hint="Los puntos se asignan cuando una categoría define sus posiciones." />}
      <Card className="!p-4 text-xs text-white/50"><div className="label mb-2">Tabla de puntos activa (editable en código: engine/rating.ts)</div>{Object.entries(DEFAULT_POINTS.points).map(([k, v]) => <span key={k} className="mr-4 inline-block">{k}: <strong className="text-paper">{v}</strong></span>)}</Card>
    </div>
  );
}

/**
 * @file Draws.tsx
 * @brief Sorteo y cuadros: cabezas de serie, modos de sorteo, semilla reproducible, vista de cuadro y avance de grupos a eliminatoria.
 */
import { useState } from 'react';
import { Dices, Shuffle, Wand2 } from 'lucide-react';
import { useApp } from '../../data/store';
import { activeRegs, regLabel } from '../../data/selectors';
import { SPORT_LABEL, FORMAT_LABEL, type Category, type Tournament } from '../../types';
import { Card, Chip, Empty, Field, Segmented, attempt, toast, useConfirm } from '../../ui/kit';
import { BracketView, GroupView } from '../../ui/Bracket';
import { Gate, PageHead } from './common';

type Mode = 'SEEDED' | 'RANDOM' | 'RANKING';

export default function Draws() {
  return <Gate perm="draw.manage">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const cats = ds.categories.filter((c) => c.tournamentId === t.id).sort((a, b) => a.priority - b.priority);
  const [sel, setSel] = useState('');
  const cat = cats.find((c) => c.id === sel) ?? cats[0];
  const { ask, node } = useConfirm();

  const drawAll = () => ask('Sortear todas las categorías pendientes', 'Se sortean las categorías sin cuadro con cabezas de serie (si las hay). Después podrás programar el calendario.', () => {
    let n = 0;
    for (const c of cats) {
      if (ds.draws.some((d) => d.categoryId === c.id && d.active)) continue;
      const seeded = activeRegs(ds, t.id).some((r) => r.categoryId === c.id && r.seed != null);
      const r = attempt(() => ds.generateDraw(c.id, { mode: seeded ? 'SEEDED' : 'RANDOM' }));
      if (r.ok) n++;
    }
    toast.ok(`${n} categoría(s) sorteadas`);
  });

  return (
    <div className="space-y-6">
      <PageHead title="Sorteo y cuadros" sub="El sorteo es reproducible: la misma semilla genera el mismo cuadro." actions={<button className="btn-lime btn-sm" onClick={drawAll}><Shuffle size={14} />Sortear pendientes</button>} />
      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <div className="space-y-2">
          {cats.map((c) => {
            const d = ds.draws.find((x) => x.categoryId === c.id && x.active);
            const n = activeRegs(ds, t.id).filter((r) => r.categoryId === c.id && r.status !== 'LISTA_ESPERA').length;
            return (
              <button key={c.id} onClick={() => setSel(c.id)} className={`glass w-full !rounded-2xl p-3 text-left transition ${cat?.id === c.id ? '!border-lime' : 'hover:border-white/30'}`}>
                <div className="flex items-center justify-between"><span className="text-sm font-semibold"><span style={{ color: c.color }}>●</span> {SPORT_LABEL[c.sport]} · {c.name}</span>{d ? <Chip tone="ok">v{d.version}</Chip> : <Chip tone="mute">Pendiente</Chip>}</div>
                <div className="mt-1 text-xs text-white/50">{n} parejas · {FORMAT_LABEL[c.format]}</div>
              </button>
            );
          })}
        </div>
        {cat ? <CategoryDraw key={cat.id} cat={cat} t={t} ask={ask} /> : <Empty title="Sin categorías" />}
      </div>
      {node}
    </div>
  );
}

function CategoryDraw({ cat, t, ask }: { cat: Category; t: Tournament; ask: ReturnType<typeof useConfirm>['ask'] }) {
  const ds = useApp();
  const draw = ds.draws.find((d) => d.categoryId === cat.id && d.active);
  const [mode, setMode] = useState<Mode>(cat.seedsCount ? 'SEEDED' : 'RANDOM');
  const [seed, setSeed] = useState('');
  const regs = activeRegs(ds, t.id).filter((r) => r.categoryId === cat.id && r.status !== 'LISTA_ESPERA');
  const started = ds.matches.some((m) => m.categoryId === cat.id && ['EN_CANCHA', 'EN_CURSO', 'FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO'].includes(m.mstatus));
  const run = () => {
    const go = () => { const r = attempt(() => ds.generateDraw(cat.id, { mode, randomSeed: seed.trim() || undefined })); if (r.ok) toast.ok(`Cuadro generado · ${r.value.matches} partidos`); };
    if (draw) ask('Re-sortear categoría', 'Se reemplaza el cuadro actual (queda en el historial como versión anterior) y los horarios de esta categoría se borran. Sólo es posible si no hay partidos iniciados.', go, true);
    else go();
  };
  return (
    <div className="space-y-5">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><div className="label">{SPORT_LABEL[cat.sport]}</div><div className="h-display text-xl">{cat.name}</div></div>
          {draw && <div className="text-right text-xs text-white/50"><div>Versión {draw.version} · tamaño {draw.size} · {draw.byes} BYE</div><div className="font-mono">semilla {draw.randomSeed}</div></div>}
        </div>
        {cat.format !== 'ROUND_ROBIN' && <Segmented<Mode> value={mode} onChange={setMode} options={[{ value: 'SEEDED', label: 'Con cabezas de serie' }, { value: 'RANDOM', label: 'Aleatorio' }, { value: 'RANKING', label: 'Por rating' }]} />}
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Semilla aleatoria (opcional, para reproducir un sorteo)"><input className="input font-mono" value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="automática" /></Field>
          <button className="btn-lime" disabled={started} onClick={run}><Dices size={15} />{draw ? 'Re-sortear' : 'Sortear'}</button>
        </div>
        {started && <p className="text-xs text-warn">Hay partidos iniciados: el sorteo está bloqueado. Las correcciones se hacen por resultado con aprobación.</p>}
        {!draw && <div className="text-xs text-white/50">{regs.length} parejas confirmadas · mínimo {Math.max(2, cat.minPairs)}. Cabezas de serie asignadas: {regs.filter((r) => r.seed).length}/{cat.seedsCount}.</div>}
      </Card>

      {draw ? (
        <div className="space-y-5">
          {cat.format === 'GRUPOS_ELIMINATORIA' && draw.phase === 'GROUPS' && (
            <div className="flex justify-end"><button className="btn-ghost btn-sm" onClick={() => ask('Avanzar a eliminatoria', 'Los mejores de cada grupo pasan al cuadro final. Todos los partidos de grupo deben estar finalizados.', () => attempt(() => ds.advanceToKnockout(cat.id, 2), 'Eliminatoria generada'))}><Wand2 size={14} />Avanzar a eliminatoria</button></div>
          )}
          {(cat.format === 'ROUND_ROBIN' || cat.format === 'GRUPOS_ELIMINATORIA') && <GroupView categoryId={cat.id} />}
          {cat.format !== 'ROUND_ROBIN' && <BracketView categoryId={cat.id} />}
          {cat.consolation && <div className="space-y-2"><div className="label">Consolación</div><BracketView categoryId={cat.id} kind="CONS" /></div>}
        </div>
      ) : (
        <Card>
          <div className="label mb-3">Parejas ({regs.length})</div>
          <div className="grid gap-2 sm:grid-cols-2">{regs.map((r) => <div key={r.id} className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-sm"><span className="truncate">{regLabel(ds, r.id, false)}</span>{r.seed && <Chip tone="lime">Seed {r.seed}</Chip>}</div>)}</div>
        </Card>
      )}
    </div>
  );
}

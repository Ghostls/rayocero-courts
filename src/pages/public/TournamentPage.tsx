/**
 * @file TournamentPage.tsx
 * @brief Vista pública del torneo: resumen, horarios/en vivo, categorías, cuadros, posiciones y ranking. Sin datos sensibles.
 */
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Calendar, MapPin, Phone, Search } from 'lucide-react';
import { useApp } from '../../data/store';
import { activeRegs, categoryPlacements, currentRateMicro, nowTs, playerName, rankingFor, regLabel, tournamentProgress } from '../../data/selectors';
import { fmtDateLong, dateKey, fmtDay } from '../../lib/time';
import { SPORT_LABEL, GENDER_LABEL, FORMAT_LABEL } from '../../types';
import { Card, Chip, Empty, GlowBg, Progress, Segmented, Stat } from '../../ui/kit';
import { MatchCard, usd, ves } from '../../ui/shared';
import { BracketView, GroupView } from '../../ui/Bracket';
import { usdToVes } from '../../engine/payments';
import { TSTATUS_LABEL } from '../admin/labels';

type Tab = 'resumen' | 'horarios' | 'categorias' | 'cuadros' | 'ranking';

export default function TournamentPage() {
  const { id } = useParams();
  const ds = useApp();
  const t = ds.tournaments.find((x) => x.id === id);
  const [tab, setTab] = useState<Tab>('resumen');
  const [q, setQ] = useState('');
  const [day, setDay] = useState<string>('all');
  const [catId, setCatId] = useState<string>('');
  const cats = ds.categories.filter((c) => c.tournamentId === id).sort((a, b) => a.priority - b.priority);
  const cat = cats.find((c) => c.id === catId) ?? cats[0];

  const matches = useMemo(() => {
    if (!t) return [];
    const nq = q.trim().toLowerCase();
    return ds.matches
      .filter((m) => m.tournamentId === t.id && m.status !== 'BYE' && m.start != null && t.schedulePublished)
      .filter((m) => day === 'all' || dateKey(m.start as number, t.tz) === day)
      .filter((m) => !nq || `${regLabel(ds, m.a, false)} ${regLabel(ds, m.b, false)}`.toLowerCase().includes(nq))
      .sort((a, b) => (a.start as number) - (b.start as number));
  }, [ds, t, q, day]);

  if (!t) return <Empty title="Torneo no encontrado" hint="Vuelve al inicio y elige un torneo." />;
  const prog = tournamentProgress(ds, t.id);
  const rate = currentRateMicro(ds);
  const days = [...new Set(t.days.map((d) => d.date))];

  return (
    <div className="space-y-6">
      <section className="glass relative overflow-hidden !rounded-[2.5rem] p-6 sm:p-10">
        <GlowBg />
        <div className="relative space-y-4">
          <div className="flex flex-wrap gap-2"><Chip tone="lime">{TSTATUS_LABEL[t.status]}</Chip>{t.demo && <Chip tone="warn">Torneo simulado</Chip>}</div>
          <h1 className="h-display text-3xl sm:text-5xl">{t.name}</h1>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/60">
            <span className="flex items-center gap-1.5"><Calendar size={14} className="text-lime" />{fmtDateLong(t.startDate)} → {fmtDateLong(t.endDate)}</span>
            <span className="flex items-center gap-1.5"><MapPin size={14} className="text-lime" />{t.venue}, {t.city}</span>
            {t.contactPhone && <span className="flex items-center gap-1.5"><Phone size={14} className="text-lime" />{t.contactPhone}</span>}
          </div>
          {t.status === 'INSCRIPCIONES_ABIERTAS' && <Link to={`/t/${t.id}/inscripcion`} className="btn-lime">Inscribirme ahora</Link>}
        </div>
      </section>

      <div className="flex justify-center overflow-x-auto"><Segmented<Tab> value={tab} onChange={setTab} options={[
        { value: 'resumen', label: 'Resumen' }, { value: 'horarios', label: 'Horarios' }, { value: 'categorias', label: 'Categorías' }, { value: 'cuadros', label: 'Cuadros' }, { value: 'ranking', label: 'Ranking' },
      ]} /></div>

      {tab === 'resumen' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Parejas" value={activeRegs(ds, t.id).length} accent />
            <Stat label="Categorías" value={cats.length} />
            <Stat label="Partidos" value={prog.total} sub={`${prog.done} jugados`} />
            <Stat label="Avance" value={`${prog.pct}%`} sub={<Progress pct={prog.pct} />} />
          </div>
          {t.description && <Card><p className="text-white/70">{t.description}</p></Card>}
          <div className="grid gap-4 md:grid-cols-2">
            <Card><div className="label mb-2">Reglamento</div><p className="whitespace-pre-line text-sm text-white/70">{t.rules || 'Pendiente de publicar.'}</p></Card>
            <Card><div className="label mb-2">Pagos y devoluciones</div><p className="whitespace-pre-line text-sm text-white/70">{t.refundPolicy || 'Pendiente de publicar.'}</p>
              {rate > 0 && <p className="mt-3 text-xs text-white/40">Tasa de referencia: Bs. {(rate / 1e6).toFixed(2)} por USD. La inscripción no requiere pago anticipado.</p>}</Card>
          </div>
        </div>
      )}

      {tab === 'horarios' && (
        <div className="space-y-4">
          {!t.schedulePublished ? <Empty title="Horarios aún no publicados" hint="Se avisará por WhatsApp a los jugadores con consentimiento cuando se publiquen." /> : (
            <>
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <div className="relative"><Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" /><input className="input !pl-10" placeholder="Busca tu nombre o tu pareja…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
                <Segmented value={day} onChange={setDay} options={[{ value: 'all', label: 'Todos' }, ...days.map((d) => ({ value: d, label: fmtDay(Date.parse(d + 'T12:00:00Z'), 'UTC') }))]} />
              </div>
              <div className="grid gap-3 lg:grid-cols-2">{matches.slice(0, 120).map((m) => <MatchCard key={m.id} m={m} tz={t.tz} />)}</div>
              {!matches.length && <Empty title="Sin resultados" hint="Prueba con otro nombre o día." />}
            </>
          )}
        </div>
      )}

      {tab === 'categorias' && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {cats.map((c) => {
            const n = activeRegs(ds, t.id).filter((r) => r.categoryId === c.id && r.status !== 'LISTA_ESPERA').length;
            return (
              <Card key={c.id}>
                <div className="flex items-start justify-between gap-2">
                  <div><div className="label" style={{ color: c.color }}>{SPORT_LABEL[c.sport]}</div><div className="h-display mt-1 text-lg">{GENDER_LABEL[c.gender]} {c.level}</div></div>
                  <Chip tone="lime">{usd(c.priceUsdCents)}</Chip>
                </div>
                <div className="mt-3 text-xs text-white/50">{FORMAT_LABEL[c.format]} · {c.matchMinutes} min</div>
                <div className="mt-4 flex items-center justify-between text-xs"><span>{n}/{c.maxPairs} parejas</span>{rate > 0 && <span className="text-white/40">{ves(usdToVes(c.priceUsdCents, rate))}</span>}</div>
                <Progress pct={(n / c.maxPairs) * 100} className="mt-2" />
              </Card>
            );
          })}
        </div>
      )}

      {tab === 'cuadros' && (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            {cats.map((c) => <button key={c.id} onClick={() => setCatId(c.id)} className={`chip ${cat?.id === c.id ? 'border-lime bg-lime text-ink' : 'border-white/10 bg-white/5 text-white/70'}`}>{SPORT_LABEL[c.sport]} · {c.name}</button>)}
          </div>
          {cat && <>
            {cat.format === 'ROUND_ROBIN' || cat.format === 'GRUPOS_ELIMINATORIA' ? <GroupView categoryId={cat.id} /> : <BracketView categoryId={cat.id} />}
            {cat.format === 'GRUPOS_ELIMINATORIA' && <BracketView categoryId={cat.id} />}
            {cat.consolation && <div className="space-y-2"><div className="label">Cuadro de consolación</div><BracketView categoryId={cat.id} kind="CONS" /></div>}
            {!ds.matches.some((m) => m.categoryId === cat.id) && <Empty title="Cuadro aún no sorteado" />}
          </>}
        </div>
      )}

      {tab === 'ranking' && <PublicRanking />}
    </div>
  );
}

function PublicRanking() {
  const ds = useApp();
  const [sport, setSport] = useState<'PADEL' | 'BEACH_TENNIS'>('PADEL');
  const rows = rankingFor(ds, sport).slice(0, 30);
  const placements = ds.categories.length ? ds.categories.filter((c) => c.sport === sport).map((c) => ({ c, p: categoryPlacements(ds, c.id).filter((x) => x.placement === 'CAMPEON' || x.placement === 'SUBCAMPEON') })) : [];
  return (
    <div className="space-y-5">
      <div className="flex justify-center"><Segmented value={sport} onChange={setSport} options={[{ value: 'PADEL', label: 'Pádel' }, { value: 'BEACH_TENNIS', label: 'Beach tennis' }]} /></div>
      <div className="grid gap-4 md:grid-cols-2">
        {placements.filter((x) => x.p.length).map(({ c, p }) => (
          <Card key={c.id}><div className="label">{c.name}</div>{p.map((x) => <div key={x.regId} className="mt-2 flex items-center gap-2 text-sm"><Chip tone={x.placement === 'CAMPEON' ? 'lime' : 'mute'}>{x.placement === 'CAMPEON' ? 'Campeón' : 'Finalista'}</Chip>{regLabel(ds, x.regId, false)}</div>)}</Card>
        ))}
      </div>
      {rows.length ? (
        <Card className="!p-0 overflow-hidden"><table className="tbl w-full"><thead><tr><th>#</th><th>Jugador</th><th>Pts</th><th>Elo</th><th>Títulos</th></tr></thead><tbody>
          {rows.map((r, i) => <tr key={r.playerId}><td className="font-mono text-white/40">{i + 1}</td><td className="font-semibold">{playerName(ds.players.find((p) => p.id === r.playerId))}</td><td className="font-bold text-lime">{r.points}</td><td className="font-mono">{Math.round(r.elo)}</td><td>{r.titles}</td></tr>)}
        </tbody></table></Card>
      ) : <Empty title="El ranking se llenará cuando haya categorías finalizadas" />}
    </div>
  );
}

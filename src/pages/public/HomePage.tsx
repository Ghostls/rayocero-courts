/**
 * @file HomePage.tsx
 * @brief Portada pública: hero, torneos, partidos en vivo / próximos.
 */
import { Link } from 'react-router-dom';
import { ArrowUpRight, Play, Sparkles } from 'lucide-react';
import type { StoreApi } from 'zustand/vanilla';
import { motion } from 'framer-motion';
import { useApp, type AppState } from '../../data/store';
import { seedDemo } from '../../data/demo';
import { nowTs, tournamentProgress, activeRegs } from '../../data/selectors';
import { fmtDateLong } from '../../lib/time';
import { Card, Chip, GlowBg, TennisBall, attempt, toast, Progress } from '../../ui/kit';
import { MatchCard } from '../../ui/shared';
import { TSTATUS_LABEL } from '../admin/labels';

export default function HomePage() {
  const ds = useApp();
  const tournaments = ds.tournaments.filter((t) => t.status !== 'BORRADOR');
  const loadDemo = () => {
    const r = attempt(() => seedDemo(useApp as unknown as StoreApi<AppState>), undefined);
    if (r.ok) toast.ok('Torneo demo cargado (datos simulados)');
  };
  const t0 = tournaments[0];
  const now = nowTs(ds);
  const live = t0 ? ds.matches.filter((m) => m.tournamentId === t0.id && m.status !== 'BYE' && ['EN_CURSO', 'EN_CANCHA', 'LLAMADO'].includes(m.mstatus)) : [];
  const next = t0 ? ds.matches.filter((m) => m.tournamentId === t0.id && m.start != null && m.mstatus === 'PROGRAMADO' && m.start >= now - 15 * 60_000).sort((a, b) => (a.start as number) - (b.start as number)).slice(0, 5) : [];
  return (
    <div className="space-y-10">
      <section className="glass relative overflow-hidden !rounded-[2.5rem] px-6 py-10 sm:px-12 sm:py-16">
        <GlowBg />
        <motion.div initial={{ opacity: 0, scale: 0.8, rotate: -20 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} transition={{ type: 'spring', damping: 14 }} className="absolute -right-6 top-6 hidden sm:block lg:right-14">
          <TennisBall size={220} className="drop-shadow-[0_30px_60px_rgba(198,241,53,.35)]" />
        </motion.div>
        <div className="relative max-w-2xl space-y-6">
          <Chip tone="lime"><Sparkles size={11} /> Pádel · Beach tennis</Chip>
          <h1 className="h-display text-4xl sm:text-6xl">Tu torneo,<br />a ritmo de <span className="text-lime">rayo</span>.</h1>
          <p className="max-w-lg text-white/60">Inscripciones sin fricción, cuadros transparentes, calendario sin choques de cancha ni de jugador, cobros y kits en una sola plataforma.</p>
          <div className="flex flex-wrap gap-3">
            {t0 && <Link to={`/t/${t0.id}`} className="btn-lime">Ver torneo <ArrowUpRight size={16} /></Link>}
            {t0 && t0.status === 'INSCRIPCIONES_ABIERTAS' && <Link to={`/t/${t0.id}/inscripcion`} className="btn-ghost">Inscribirme</Link>}
            <Link to="/admin" className="btn-ghost">Panel de gestión</Link>
          </div>
        </div>
      </section>

      {!ds.tournaments.length && (
        <Card className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between" glow>
          <div>
            <div className="font-display text-lg font-extrabold uppercase">Empieza con el torneo demo</div>
            <p className="mt-1 max-w-xl text-sm text-white/60">Crea “RAYOCERO OPEN — Edición DEMO”: 9 canchas, 7 categorías, 56 parejas simuladas, calendario publicado, pagos y kits de ejemplo. Todo marcado como simulado.</p>
          </div>
          <button className="btn-lime shrink-0" onClick={loadDemo}><Play size={15} /> Cargar torneo demo</button>
        </Card>
      )}

      {tournaments.length > 0 && (
        <section className="space-y-4">
          <h2 className="h-display text-xl">Torneos</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {tournaments.map((t) => {
              const p = tournamentProgress(ds, t.id);
              return (
                <Link key={t.id} to={`/t/${t.id}`} className="glass group relative block overflow-hidden p-6 transition hover:border-lime/40">
                  <div className="blob -right-10 -top-10 h-40 w-40 opacity-[.15] transition group-hover:opacity-30" />
                  <div className="relative space-y-3">
                    <div className="flex items-center gap-2"><Chip tone="lime">{TSTATUS_LABEL[t.status]}</Chip>{t.demo && <Chip tone="warn">Simulado</Chip>}</div>
                    <div className="h-display text-2xl">{t.name}</div>
                    <div className="text-sm text-white/60">{fmtDateLong(t.startDate)} → {fmtDateLong(t.endDate)} · {t.venue}, {t.city}</div>
                    <div className="flex items-center gap-4 pt-2 text-xs text-white/50"><span>{activeRegs(ds, t.id).length} parejas</span><span>{p.total} partidos</span><span>{p.pct}% jugado</span></div>
                    <Progress pct={p.pct} />
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {t0 && (live.length > 0 || next.length > 0) && (
        <section className="space-y-4">
          <div className="flex items-center gap-3"><h2 className="h-display text-xl">{live.length ? 'En vivo' : 'Próximos partidos'}</h2>{live.length > 0 && <span className="live-dot" />}</div>
          <div className="grid gap-3 lg:grid-cols-2">{(live.length ? live : next).map((m) => <MatchCard key={m.id} m={m} tz={t0.tz} />)}</div>
        </section>
      )}
    </div>
  );
}

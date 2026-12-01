/**
 * @file PlayerPortal.tsx
 * @brief Portal del jugador: identificación por documento (demo), agenda propia sin choques, saldo y datos de pago, QR personal de check-in.
 */
import { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Link } from 'react-router-dom';
import { BellRing, CheckCircle2, Clock, Wallet } from 'lucide-react';
import { useApp } from '../../data/store';
import { useSession, sessionStore } from '../../data/session';
import { currentRateMicro, kitDeliveredFor, matchesOfPlayer, nowTs, playerBalanceUsd, playerName, playerStats, regLabel, regPayState, regsOfPlayer, chargesOfReg, regBalanceUsd } from '../../data/selectors';
import { usdToVes } from '../../engine/payments';
import { normDoc } from '../../lib/util';
import { SPORT_LABEL } from '../../types';
import { Card, Chip, Empty, Field, GlowBg, Stat, attempt } from '../../ui/kit';
import { MatchCard, usd, ves } from '../../ui/shared';
import { REG_LABEL, REG_TONE } from '../admin/labels';

export default function PlayerPortal() {
  const ds = useApp();
  const confirmPartner = useApp((s) => s.confirmPartner);
  const playerId = useSession((s) => s.playerId);
  const [doc, setDoc] = useState('');
  const t = ds.tournaments.find((x) => x.status !== 'BORRADOR');
  const player = ds.players.find((p) => p.id === playerId);
  const regs = useMemo(() => (t && player ? regsOfPlayer(ds, t.id, player.id) : []), [ds, t, player]);

  if (!t) return <Empty title="No hay torneos activos" hint="Carga el torneo demo desde el inicio." />;
  if (!player) {
    const login = () => {
      const p = ds.players.find((x) => normDoc(x.docId) === normDoc(doc));
      if (!p) { attempt(() => { throw new Error('No encontramos ese documento. Prueba con una cédula inscrita.'); }); return; }
      sessionStore.getState().set({ playerId: p.id, role: 'JUGADOR', actor: playerName(p) });
    };
    const sample = ds.players.slice(0, 3);
    return (
      <div className="mx-auto max-w-md space-y-6">
        <Card glow className="space-y-4">
          <h1 className="h-display text-2xl">Mi portal</h1>
          <p className="text-sm text-white/60">Entra con tu documento para ver tus partidos, tu saldo y tu QR de llegada.</p>
          <Field label="Cédula / documento"><input className="input" value={doc} onChange={(e) => setDoc(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && login()} /></Field>
          <button className="btn-lime w-full" onClick={login}>Entrar</button>
          <p className="text-[11px] text-white/40">Modo demo: sin contraseña. En producción: OTP por WhatsApp/SMS o correo mediante Supabase Auth.</p>
        </Card>
        {sample.length > 0 && <Card><div className="label mb-2">Documentos de prueba</div>{sample.map((p) => <button key={p.id} className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-white/5" onClick={() => setDoc(p.docId ?? '')}>{playerName(p)} · <span className="font-mono text-white/50">{p.docId}</span></button>)}</Card>}
      </div>
    );
  }

  const now = nowTs(ds);
  const mine = matchesOfPlayer(ds, t.id, player.id).filter((m) => m.start != null).sort((a, b) => (a.start as number) - (b.start as number));
  const upcoming = mine.filter((m) => !['FINALIZADO', 'VALIDADO', 'WALKOVER', 'RETIRADO', 'CANCELADO'].includes(m.mstatus));
  const next = upcoming[0];
  const balance = playerBalanceUsd(ds, t.id, player.id);
  const rate = currentRateMicro(ds);
  const stats = playerStats(ds, player.id);
  const arrived = ds.checkins.some((c) => c.tournamentId === t.id && c.playerId === player.id);
  const kit = kitDeliveredFor(ds, t.id, player.id);

  return (
    <div className="space-y-6">
      <section className="glass relative overflow-hidden !rounded-[2.5rem] p-6 sm:p-8">
        <GlowBg />
        <div className="relative flex flex-wrap items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="label">Hola</div>
            <h1 className="h-display text-3xl">{player.firstName}</h1>
            <div className="flex flex-wrap gap-2">
              <Chip tone={arrived ? 'ok' : 'mute'}>{arrived ? 'Llegada registrada' : 'Aún no llegas'}</Chip>
              <Chip tone={kit ? 'ok' : 'mute'}>{kit ? 'Kit entregado' : 'Kit pendiente'}</Chip>
              <Chip tone={player.whatsappConsent ? 'lime' : 'warn'}><BellRing size={11} />{player.whatsappConsent ? 'WhatsApp activo' : 'Sin WhatsApp'}</Chip>
            </div>
            <button className="text-xs text-white/40 underline" onClick={() => sessionStore.getState().set({ playerId: null, role: 'PUBLICO', actor: 'Público' })}>Salir</button>
          </div>
          <div className="rounded-3xl bg-paper p-3" aria-label="QR personal para check-in"><QRCodeSVG value={`RAYOCERO:${player.code}`} size={112} bgColor="#F4F4F0" fgColor="#0A0A0A" /><div className="mt-1 text-center font-mono text-[10px] text-ink">{player.code}</div></div>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Mis categorías" value={regs.length} accent />
        <Stat label="Saldo" value={balance > 0 ? usd(balance) : 'Al día'} sub={balance > 0 && rate ? ves(usdToVes(balance, rate)) : undefined} />
        <Stat label="Partidos" value={`${stats.won}-${stats.lost}`} sub={`${stats.played} jugados`} />
        <Stat label="Efectividad" value={`${stats.winPct}%`} />
      </div>

      {next && (
        <Card glow className="space-y-3">
          <div className="flex items-center gap-2 label"><Clock size={13} className="text-lime" />Tu próximo partido</div>
          <MatchCard m={next} tz={t.tz} />
          {next.start && next.start - now < 90 * 60_000 && next.start > now && <div className="text-sm text-lime">Empieza en {Math.max(0, Math.round((next.start - now) / 60_000))} min · preséntate en mesa técnica.</div>}
        </Card>
      )}

      <section className="space-y-3">
        <h2 className="h-display text-lg">Mis inscripciones</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {regs.map((r) => {
            const cat = ds.categories.find((c) => c.id === r.categoryId);
            const pending = r.status === 'PENDIENTE_CONFIRMACION' && !r.confirmedBy.includes(player.id);
            const state = regPayState(ds, r.id);
            return (
              <Card key={r.id} className="space-y-3">
                <div className="flex items-start justify-between gap-2"><div><div className="label">{cat && SPORT_LABEL[cat.sport]}</div><div className="font-semibold">{cat?.name}</div></div><Chip tone={REG_TONE[r.status]}>{REG_LABEL[r.status]}</Chip></div>
                <div className="text-sm text-white/70">{regLabel(ds, r.id, false)}</div>
                <div className="flex items-center justify-between text-xs"><span className="text-white/50">Cargo {usd(chargesOfReg(ds, r.id).reduce((s, c) => s + c.amountUsdCents, 0))}</span><Chip tone={state === 'PAGADA' ? 'ok' : state === 'PARCIAL' ? 'warn' : 'mute'}>{state === 'PAGADA' ? <><CheckCircle2 size={11} />Pagada</> : `Debe ${usd(regBalanceUsd(ds, r.id))}`}</Chip></div>
                {pending && <button className="btn-lime btn-sm w-full" onClick={() => attempt(() => confirmPartner(r.id, player.id), 'Participación confirmada')}>Confirmar que juego con esta pareja</button>}
              </Card>
            );
          })}
        </div>
        {!regs.length && <Empty title="Sin inscripciones" hint="Inscríbete desde la página del torneo." />}
      </section>

      {balance > 0 && (
        <Card className="space-y-3">
          <div className="flex items-center gap-2 label"><Wallet size={13} className="text-lime" />Cómo pagar</div>
          <p className="text-sm text-white/70">Paga cuando quieras (no hay pago anticipado). Pagos por pago móvil/transferencia se acreditan cuando caja verifica la referencia; mostrar un comprobante no acredita por sí solo.</p>
          <div className="grid gap-2 rounded-2xl bg-white/5 p-4 text-sm sm:grid-cols-2">
            <div><span className="text-white/50">Banco:</span> {ds.payout.bank || '—'}</div><div><span className="text-white/50">Teléfono:</span> {ds.payout.phone || '—'}</div>
            <div><span className="text-white/50">Documento:</span> {ds.payout.docId || '—'}</div><div><span className="text-white/50">Titular:</span> {ds.payout.holder || '—'}</div>
          </div>
          <div className="text-sm">Monto a pagar: <strong className="text-lime">{usd(balance)}</strong>{rate > 0 && <> ≈ <strong>{ves(usdToVes(balance, rate))}</strong></>}</div>
        </Card>
      )}

      <section className="space-y-3">
        <h2 className="h-display text-lg">Mi calendario</h2>
        <div className="grid gap-3 lg:grid-cols-2">{mine.map((m) => <MatchCard key={m.id} m={m} tz={t.tz} />)}</div>
        {!mine.length && <Empty title="Aún no tienes partidos programados" hint="El calendario se publica cuando se cierra el sorteo." />}
      </section>
      <Link to={`/t/${t.id}`} className="btn-ghost">Ver torneo completo</Link>
    </div>
  );
}

/**
 * @file DeskPage.tsx
 * @brief Mesa técnica: búsqueda instantánea (nombre / documento / código / QR), llegada (check-in idempotente),
 *        estado de pago y kit, agenda del jugador e incidencias. Escáner por teclado (lector) o cámara (BarcodeDetector si existe).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, Gift, QrCode, Search, TriangleAlert, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../../data/store';
import { kitDeliveredFor, kitEligibility, matchesOfPlayer, playerBalanceUsd, playerName, regLabel, regsOfPlayer, uniquePlayers } from '../../data/selectors';
import { useSession } from '../../data/session';
import { can } from '../../lib/rbac';
import { normDoc, normPhone } from '../../lib/util';
import { fmtDay, fmtTime12 } from '../../lib/time';
import type { Player, Tournament } from '../../types';
import { Card, Chip, Empty, Field, Modal, Stat, attempt, toast, useDebounced } from '../../ui/kit';
import { usd } from '../../ui/shared';
import { MSTATUS_LABEL } from '../../ui/shared';
import { Gate, PageHead } from './common';

export default function DeskPage() {
  return <Gate perm="checkin">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const role = useSession((s) => s.role);
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 120);
  const [pid, setPid] = useState<string | null>(null);
  const [cam, setCam] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const players = useMemo(() => uniquePlayers(ds, t.id), [ds, t.id]);
  const arrivals = ds.checkins.filter((c) => c.tournamentId === t.id).length;

  const results = useMemo(() => {
    const n = dq.trim().toLowerCase();
    if (!n) return [];
    const code = n.startsWith('rayocero:') ? n.slice(9) : n;
    const nd = normDoc(n);
    const np = normPhone(n);
    return players.filter((p) => p.code.toLowerCase() === code || `${p.firstName} ${p.lastName}`.toLowerCase().includes(n) || (nd && normDoc(p.docId) === nd) || (np && p.phone && normPhone(p.phone) === np)).slice(0, 8);
  }, [dq, players]);

  // Un lector de QR/código escribe y envía Enter: si hay exactamente un resultado exacto por código, se abre directo.
  useEffect(() => {
    const n = dq.trim().toLowerCase().replace(/^rayocero:/, '');
    const exact = players.find((p) => p.code.toLowerCase() === n);
    if (exact) { setPid(exact.id); setQ(''); }
  }, [dq, players]);

  const player = ds.players.find((p) => p.id === pid);
  return (
    <div className="space-y-6">
      <PageHead title="Mesa técnica" sub="Llegadas, pagos y kits en una sola pantalla." />
      <div className="grid grid-cols-3 gap-3"><Stat label="Llegadas" value={arrivals} accent sub={`de ${players.length} jugadores`} /><Stat label="Kits" value={ds.kitDeliveries.filter((k) => k.tournamentId === t.id && !k.reversedAt).length} /><Stat label="Con deuda" value={players.filter((p) => playerBalanceUsd(ds, t.id, p.id) > 0).length} /></div>
      <div className="flex gap-2">
        <div className="relative flex-1"><Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30" /><input ref={inputRef} autoFocus className="input !py-4 !pl-11 text-base" placeholder="Nombre, cédula, teléfono o escanea el QR…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <button className="btn-ghost" onClick={() => setCam(true)} aria-label="Escanear con cámara"><Camera size={16} /></button>
      </div>
      {results.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{results.map((p) => <button key={p.id} className="glass flex items-center justify-between !rounded-2xl px-4 py-3 text-left transition hover:border-lime/50" onClick={() => { setPid(p.id); setQ(''); }}><span className="font-semibold">{playerName(p)}</span><span className="font-mono text-xs text-white/40">{p.docId}</span></button>)}</div>}
      {dq && !results.length && <Empty title="Sin coincidencias" hint="Verifica el documento. Si no está inscrito, usa “Parejas → Inscribir en mesa”." icon={<Link to="/admin/inscripciones" className="btn-ghost btn-sm">Inscribir en mesa</Link>} />}
      {player ? <PlayerPanel key={player.id} p={player} t={t} canKit={can(role, 'kit.deliver')} canPay={can(role, 'payment.collect')} /> : !dq && <Empty icon={<QrCode />} title="Busca o escanea a un jugador" hint="Verás su llegada, saldo, kit y próximos partidos." />}
      <Modal open={cam} onClose={() => setCam(false)} title="Escanear QR">{cam && <CameraScan onCode={(c) => { setQ(c); setCam(false); }} />}</Modal>
    </div>
  );
}

function PlayerPanel({ p, t, canKit, canPay }: { p: Player; t: Tournament; canKit: boolean; canPay: boolean }) {
  const ds = useApp();
  const [inc, setInc] = useState(false);
  const [txt, setTxt] = useState('');
  const arrived = ds.checkins.find((c) => c.tournamentId === t.id && c.playerId === p.id);
  const bal = playerBalanceUsd(ds, t.id, p.id);
  const kit = kitDeliveredFor(ds, t.id, p.id);
  const elig = kitEligibility(ds, t.id, p.id);
  const regs = regsOfPlayer(ds, t.id, p.id);
  const ms = matchesOfPlayer(ds, t.id, p.id).filter((m) => m.start != null).sort((a, b) => (a.start as number) - (b.start as number));
  return (
    <Card glow className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="h-display text-2xl">{playerName(p)}</h2><div className="mt-1 text-sm text-white/50">{p.docId} · {p.phone}</div></div>
        <div className="flex flex-wrap gap-2"><Chip tone={arrived ? 'ok' : 'warn'}>{arrived ? `Llegó ${fmtTime12(arrived.at, t.tz)}` : 'No ha llegado'}</Chip><Chip tone={bal > 0 ? 'bad' : 'ok'}>{bal > 0 ? `Debe ${usd(bal)}` : 'Al día'}</Chip><Chip tone={kit ? 'ok' : 'mute'}>{kit ? 'Kit entregado' : 'Kit pendiente'}</Chip>{!p.whatsappConsent && <Chip tone="warn">Sin WhatsApp</Chip>}</div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-lime" disabled={!!arrived} onClick={() => attempt(() => ds.checkIn(t.id, p.id), 'Llegada registrada')}><Check size={15} />{arrived ? 'Llegada registrada' : 'Registrar llegada'}</button>
        {canPay && bal > 0 && <Link to={`/admin/caja?player=${p.id}`} className="btn-ghost"><Wallet size={15} />Cobrar {usd(bal)}</Link>}
        {canKit && !kit && <button className="btn-ghost" disabled={!elig.eligible} title={elig.reason} onClick={() => attempt(() => ds.deliverKit(t.id, p.id), 'Kit entregado')}><Gift size={15} />Entregar kit</button>}
        <button className="btn-ghost" onClick={() => setInc(true)}><TriangleAlert size={15} />Incidencia</button>
      </div>
      {!kit && !elig.eligible && <p className="text-xs text-warn">Kit bloqueado: {elig.reason}.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2"><div className="label">Categorías</div>{regs.map((r) => <div key={r.id} className="rounded-xl bg-white/5 px-3 py-2 text-sm">{ds.categories.find((c) => c.id === r.categoryId)?.name} · <span className="text-white/60">{regLabel(ds, r.id, true)}</span></div>)}</div>
        <div className="space-y-2"><div className="label">Partidos</div>{ms.map((m) => <div key={m.id} className="flex justify-between rounded-xl bg-white/5 px-3 py-2 text-sm"><span>{fmtDay(m.start as number, t.tz)} {fmtTime12(m.start as number, t.tz)} · {ds.courts.find((c) => c.id === m.courtId)?.code}</span><span className="text-white/50">{MSTATUS_LABEL[m.mstatus]}</span></div>)}{!ms.length && <div className="text-xs text-white/40">Sin partidos asignados.</div>}</div>
      </div>
      <Modal open={inc} onClose={() => setInc(false)} title="Registrar incidencia">
        <div className="space-y-3"><Field label="Detalle"><textarea className="input min-h-24" value={txt} onChange={(e) => setTxt(e.target.value)} /></Field><button className="btn-lime w-full" disabled={txt.trim().length < 3} onClick={() => { if (attempt(() => ds.addIncident(t.id, null, p.id, 'MESA', txt.trim()), 'Incidencia registrada').ok) { setInc(false); setTxt(''); } }}>Guardar</button></div>
      </Modal>
    </Card>
  );
}

/** Escaneo por cámara con BarcodeDetector (Chromium/Android). Si no existe, informa y se usa lector/teclado. */
function CameraScan({ onCode }: { onCode: (c: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let stop = false;
    let stream: MediaStream | null = null;
    const Det = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Det) { setErr('Este navegador no incluye escáner QR. Usa un lector USB/Bluetooth (escribe el código) o escribe el documento.'); return; }
    const det = new Det({ formats: ['qr_code'] });
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(async (s) => {
      stream = s;
      if (!ref.current) return;
      ref.current.srcObject = s;
      await ref.current.play();
      const tick = async () => {
        if (stop || !ref.current) return;
        try { const r = await det.detect(ref.current); if (r[0]) { onCode(r[0].rawValue); return; } } catch { /* frame no listo */ }
        requestAnimationFrame(tick);
      };
      tick();
    }).catch(() => { setErr('No se pudo abrir la cámara (permiso denegado o sin cámara).'); toast.warn('Cámara no disponible'); });
    return () => { stop = true; stream?.getTracks().forEach((x) => x.stop()); };
  }, [onCode]);
  return err ? <p className="text-sm text-warn">{err}</p> : <video ref={ref} className="w-full rounded-2xl bg-black" muted playsInline />;
}

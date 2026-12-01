/**
 * @file CommsPage.tsx
 * @brief Cola de WhatsApp (outbox): consentimiento, deduplicación, estado de envío y anuncios segmentados.
 *        HONESTO: sin credenciales de WhatsApp Business el "envío" es simulado (SENT_TEST); ver docs/PENDIENTES.md.
 */
import { useState } from 'react';
import { Megaphone, Send } from 'lucide-react';
import { useApp } from '../../data/store';
import { playerName } from '../../data/selectors';
import { fmtDay, fmtTime12 } from '../../lib/time';
import { SPORT_LABEL, type Sport, type Tournament } from '../../types';
import { Card, Chip, Field, Segmented, Stat, Table, attempt, toast } from '../../ui/kit';
import { Gate, PageHead } from './common';

const TONE = { QUEUED: 'info', SENT_TEST: 'lime', SKIPPED_NO_CONSENT: 'warn', FAILED: 'bad' } as const;
const LABEL = { QUEUED: 'En cola', SENT_TEST: 'Enviado (simulado)', SKIPPED_NO_CONSENT: 'Sin consentimiento', FAILED: 'Fallido' } as const;

export default function CommsPage() {
  return <Gate perm="notify.send">{(t) => <Inner t={t} />}</Gate>;
}

function Inner({ t }: { t: Tournament }) {
  const ds = useApp();
  const [text, setText] = useState('');
  const [sport, setSport] = useState<Sport | 'ALL'>('ALL');
  const [cat, setCat] = useState('');
  const items = ds.outbox.filter((o) => o.tournamentId === t.id).sort((a, b) => b.createdAt - a.createdAt);
  const count = (s: string) => items.filter((o) => o.status === s).length;
  const cats = ds.categories.filter((c) => c.tournamentId === t.id);
  const consent = ds.players.filter((p) => p.whatsappConsent).length;
  return (
    <div className="space-y-6">
      <PageHead title="Avisos y WhatsApp" sub="Sólo se escribe a quien dio consentimiento. Cada aviso tiene clave de deduplicación; las reprogramaciones se consolidan." actions={<button className="btn-lime btn-sm" onClick={() => { const r = attempt(() => ds.flushOutbox(t.id)); if (r.ok) toast.ok(`${r.value.sent} mensajes procesados (modo simulado)`); }}><Send size={14} />Procesar cola</button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5"><Stat label="En cola" value={count('QUEUED')} accent /><Stat label="Simulados" value={count('SENT_TEST')} /><Stat label="Sin consentimiento" value={count('SKIPPED_NO_CONSENT')} /><Stat label="Fallidos" value={count('FAILED')} /><Stat label="Con consentimiento" value={`${consent}/${ds.players.length}`} /></div>
      <div className="rounded-2xl border border-warn/30 bg-warn/10 p-3 text-xs text-warn">Integración real pendiente: el despacho a WhatsApp Business Cloud API vive en <code>supabase/functions/whatsapp-dispatch</code> y requiere credenciales y plantillas aprobadas por Meta. Aquí el estado “Enviado” es una simulación.</div>
      <Card className="space-y-4"><div className="flex items-center gap-2 label"><Megaphone size={13} className="text-lime" />Anuncio masivo</div>
        <div className="flex flex-wrap gap-3"><Segmented value={sport} onChange={setSport} options={[{ value: 'ALL', label: 'Todos' }, { value: 'PADEL', label: 'Pádel' }, { value: 'BEACH_TENNIS', label: 'Beach' }]} />
          <select className="input !w-auto" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas las categorías</option>{cats.map((c) => <option key={c.id} value={c.id}>{SPORT_LABEL[c.sport]} · {c.name}</option>)}</select></div>
        <Field label="Mensaje"><textarea className="input min-h-24" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ej.: Se adelanta el inicio del sábado a las 8:00 am." /></Field>
        <button className="btn-lime" disabled={text.trim().length < 5} onClick={() => { const r = attempt(() => ds.announce(t.id, text.trim(), { sport: sport === 'ALL' ? undefined : sport, categoryId: cat || undefined })); if (r.ok) { toast.ok(`${r.value} destinatarios en cola`); setText(''); } }}>Encolar anuncio</button></Card>
      <Table head={['Hora', 'Jugador', 'Tipo', 'Mensaje', 'Estado']}>{items.slice(0, 60).map((o) => (
        <tr key={o.id}><td className="whitespace-nowrap">{fmtDay(o.createdAt, t.tz)} {fmtTime12(o.createdAt, t.tz)}</td><td>{playerName(ds.players.find((p) => p.id === o.playerId))}</td><td className="text-xs">{o.kind.replace('_', ' ').toLowerCase()}</td><td className="max-w-md truncate text-xs text-white/60" title={o.body}>{o.body}</td><td><Chip tone={TONE[o.status]}>{LABEL[o.status]}</Chip></td></tr>))}</Table>
    </div>
  );
}

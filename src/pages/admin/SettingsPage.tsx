/**
 * @file SettingsPage.tsx
 * @brief Tasa de cambio, datos de cobro, matriz de permisos, auditoría, respaldo/restauración y modo de datos.
 */
import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { useApp } from '../../data/store';
import { currentRateMicro } from '../../data/selectors';
import { DATA_MODE } from '../../lib/supabase';
import { ROLE_LABEL, ROLE_PERMS } from '../../lib/rbac';
import { downloadText } from '../../lib/util';
import { fmtDay, fmtTime12 } from '../../lib/time';
import { rateToMicro } from '../../engine/payments';
import type { Dataset } from '../../types';
import { Card, Chip, Field, Table, attempt, toast } from '../../ui/kit';
import { Gate, PageHead } from './common';

export default function SettingsPage() {
  return <Gate perm="config.manage">{(t) => <Inner tz={t.tz} />}</Gate>;
}

function Inner({ tz }: { tz: string }) {
  const ds = useApp();
  const rate = currentRateMicro(ds);
  const [r, setR] = useState((rate / 1e6 || 36.5).toFixed(2));
  const [src, setSrc] = useState('BCV');
  const [po, setPo] = useState(ds.payout);
  const file = useRef<HTMLInputElement>(null);
  const backup = () => {
    const d: Dataset = Object.fromEntries(Object.entries(ds).filter(([, v]) => typeof v !== 'function')) as unknown as Dataset;
    downloadText(`rayocero-respaldo-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(d, null, 2), 'application/json');
  };
  const restore = async (f: File) => {
    try {
      const d = JSON.parse(await f.text()) as Dataset;
      if (!Array.isArray(d.tournaments) || !Array.isArray(d.matches)) throw new Error('Archivo no válido');
      ds.replaceDataset(d); toast.ok('Respaldo restaurado');
    } catch (e) { toast.err(e instanceof Error ? e.message : 'No se pudo leer el respaldo'); }
  };
  return (
    <div className="space-y-6">
      <PageHead title="Ajustes" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="space-y-4"><div className="label">Tasa de cambio (Bs. por USD)</div>
          <div className="grid grid-cols-2 gap-3"><Field label="Tasa"><input className="input font-mono" inputMode="decimal" value={r} onChange={(e) => setR(e.target.value)} /></Field><Field label="Fuente"><input className="input" value={src} onChange={(e) => setSrc(e.target.value)} /></Field></div>
          <button className="btn-lime" onClick={() => attempt(() => ds.setRate(rateToMicro(Number(r.replace(',', '.'))), src), 'Tasa actualizada: los pagos anteriores conservan la suya')}>Guardar tasa</button>
          <div className="space-y-1 text-xs text-white/50">{ds.rates.slice().sort((a, b) => b.at - a.at).slice(0, 4).map((x) => <div key={x.id}>{fmtDay(x.at, tz)} {fmtTime12(x.at, tz)} · Bs. {(x.rateMicro / 1e6).toFixed(2)} · {x.source} · {x.by}</div>)}</div></Card>
        <Card className="space-y-3"><div className="label">Datos de cobro (pago móvil / transferencia)</div>
          {(['bank', 'phone', 'docId', 'holder', 'note'] as const).map((k) => <Field key={k} label={{ bank: 'Banco', phone: 'Teléfono', docId: 'Documento', holder: 'Titular', note: 'Nota' }[k]}><input className="input" value={po[k]} onChange={(e) => setPo({ ...po, [k]: e.target.value })} /></Field>)}
          <button className="btn-lime" onClick={() => attempt(() => ds.setPayout(po), 'Datos de cobro guardados')}>Guardar</button></Card>
      </div>
      <Card className="space-y-3"><div className="label">Modo de datos</div>
        <div className="flex flex-wrap items-center gap-3"><Chip tone={DATA_MODE === 'LOCAL_DEMO' ? 'warn' : 'info'}>{DATA_MODE === 'LOCAL_DEMO' ? 'Almacén local del navegador (DEMO)' : 'Supabase configurado, sin conectar a la UI'}</Chip>
          <button className="btn-ghost btn-sm" onClick={backup}><Download size={13} />Respaldo JSON</button><button className="btn-ghost btn-sm" onClick={() => file.current?.click()}><Upload size={13} />Restaurar</button><input ref={file} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} /></div>
        <p className="text-xs text-white/50">Esta entrega guarda datos en este navegador. El esquema SQL, las RLS y las funciones RPC están listos en <code>supabase/</code>, pero la interfaz aún no los consume (ver docs/PENDIENTES.md).</p></Card>
      <section className="space-y-3"><h2 className="h-display text-lg">Permisos por rol</h2>
        <Table head={['Rol', 'Permisos']}>{Object.entries(ROLE_PERMS).map(([role, perms]) => <tr key={role}><td className="whitespace-nowrap font-semibold">{ROLE_LABEL[role as keyof typeof ROLE_LABEL]}</td><td className="text-xs text-white/60">{perms.length ? perms.join(' · ') : 'Solo lectura pública'}</td></tr>)}</Table></section>
      <section className="space-y-3"><h2 className="h-display text-lg">Auditoría reciente</h2>
        <Table head={['Hora', 'Rol', 'Actor', 'Acción', 'Detalle']}>{ds.audit.slice(-40).reverse().map((a) => <tr key={a.id}><td className="whitespace-nowrap text-xs">{fmtDay(a.at, tz)} {fmtTime12(a.at, tz)}</td><td className="text-xs">{a.role}</td><td className="text-xs">{a.actor}</td><td className="font-mono text-xs">{a.action}</td><td className="max-w-sm truncate text-xs text-white/60" title={a.detail}>{a.detail}</td></tr>)}</Table></section>
    </div>
  );
}

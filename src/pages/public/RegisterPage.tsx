/**
 * @file RegisterPage.tsx
 * @brief Inscripción pública en 3 pasos, SIN pago anticipado. Soporta varias categorías, pareja por categoría,
 *        "busco pareja", consentimiento de WhatsApp y detección de duplicados por documento (en el dominio).
 */
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, Info, Plus } from 'lucide-react';
import { useApp, type PlayerInput } from '../../data/store';
import { activeRegs, currentRateMicro } from '../../data/selectors';
import { usdToVes } from '../../engine/payments';
import { cx } from '../../lib/util';
import { GENDER_LABEL, SPORT_LABEL, type Category } from '../../types';
import { Card, Chip, Empty, Field, Segmented, attempt, toast } from '../../ui/kit';
import { usd, ves } from '../../ui/shared';
import { sessionStore } from '../../data/session';

const blank = (): PlayerInput & { gender: 'M' | 'F' | null } => ({ firstName: '', lastName: '', docId: '', phone: '', gender: null, whatsappConsent: false });

function PlayerFields({ v, onChange, title, cat }: { v: PlayerInput; onChange: (p: PlayerInput) => void; title: string; cat?: Category }) {
  const set = (p: Partial<PlayerInput>) => onChange({ ...v, ...p });
  const hint = cat?.gender === 'M' ? 'Categoría masculina' : cat?.gender === 'F' ? 'Categoría femenina' : '';
  return (
    <div className="space-y-3">
      <div className="label">{title}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nombre"><input className="input" value={v.firstName ?? ''} onChange={(e) => set({ firstName: e.target.value })} autoComplete="given-name" /></Field>
        <Field label="Apellido"><input className="input" value={v.lastName ?? ''} onChange={(e) => set({ lastName: e.target.value })} autoComplete="family-name" /></Field>
        <Field label="Cédula / documento" hint="Evita duplicados: la misma persona no se inscribe dos veces en una categoría."><input className="input" inputMode="text" value={v.docId ?? ''} onChange={(e) => set({ docId: e.target.value })} /></Field>
        <Field label="Teléfono (WhatsApp)"><input className="input" inputMode="tel" value={v.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} autoComplete="tel" /></Field>
        <Field label="Género" hint={hint} group>
          <Segmented value={(v.gender ?? '') as 'M' | 'F' | ''} onChange={(g) => set({ gender: g === '' ? null : g })} options={[{ value: 'M', label: 'Hombre' }, { value: 'F', label: 'Mujer' }]} />
        </Field>
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/5 p-3 text-xs text-white/70">
        <input type="checkbox" className="mt-0.5 accent-[#C6F135]" checked={!!v.whatsappConsent} onChange={(e) => set({ whatsappConsent: e.target.checked })} />
        <span>Acepto recibir avisos oficiales del torneo por WhatsApp (horarios, cambios, resultados). Puedo retirar mi consentimiento cuando quiera.</span>
      </label>
    </div>
  );
}

export default function RegisterPage() {
  const { id } = useParams();
  const ds = useApp();
  const registerPair = useApp((s) => s.registerPair);
  const t = ds.tournaments.find((x) => x.id === id);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [me, setMe] = useState(blank());
  const [partners, setPartners] = useState<Record<string, PlayerInput | 'BUSCO'>>({});
  const [sport, setSport] = useState<'ALL' | 'PADEL' | 'BEACH_TENNIS'>('ALL');
  const [done, setDone] = useState<{ cat: string; status: string; code: string }[] | null>(null);
  const cats = useMemo(() => ds.categories.filter((c) => c.tournamentId === id && (sport === 'ALL' || c.sport === sport)).sort((a, b) => a.priority - b.priority), [ds.categories, id, sport]);
  if (!t) return <Empty title="Torneo no encontrado" />;
  if (t.status !== 'INSCRIPCIONES_ABIERTAS') return <Empty title="Las inscripciones no están abiertas" hint="Consulta con la organización si necesitas inscribirte en mesa técnica." />;
  const rate = currentRateMicro(ds);
  const total = picked.reduce((s, c) => s + (ds.categories.find((x) => x.id === c)?.priceUsdCents ?? 0), 0);
  const chosen = ds.categories.filter((c) => picked.includes(c.id));

  const valid0 = picked.length > 0;
  const valid1 = !!(me.firstName?.trim() && me.lastName?.trim() && me.docId?.trim() && me.gender && me.phone?.trim()) &&
    chosen.every((c) => { const p = partners[c.id]; return p === 'BUSCO' || (p && p.firstName?.trim() && p.lastName?.trim() && p.docId?.trim() && (p as PlayerInput).gender); });

  const submit = () => {
    const out: { cat: string; status: string; code: string }[] = [];
    sessionStore.getState().set({ role: 'JUGADOR', actor: `${me.firstName} ${me.lastName}` });
    for (const c of chosen) {
      const p = partners[c.id];
      const r = attempt(() => registerPair({ tournamentId: t.id, categoryId: c.id, a: me, b: p === 'BUSCO' ? null : (p as PlayerInput), confirmNow: false }));
      if (!r.ok) { if (out.length) setDone(out); return; }
      const reg = useApp.getState().registrations.find((x) => x.id === r.value.registrationId);
      out.push({ cat: `${SPORT_LABEL[c.sport]} · ${c.name}`, status: r.value.status, code: reg?.code ?? '' });
    }
    setDone(out);
    toast.ok('¡Inscripción recibida!');
  };

  if (done) {
    return (
      <div className="mx-auto max-w-xl space-y-5">
        <Card glow className="space-y-4 text-center">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-lime text-ink"><Check size={28} /></div>
          <h1 className="h-display text-2xl">Inscripción recibida</h1>
          <p className="text-sm text-white/60">No pagaste nada todavía. Tu cupo queda reservado; podrás pagar desde tu portal o en mesa técnica el día del torneo.</p>
          <div className="space-y-2 text-left">{done.map((d) => <div key={d.code} className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm"><span>{d.cat}</span><Chip tone={d.status === 'LISTA_ESPERA' ? 'warn' : 'lime'}>{d.status === 'LISTA_ESPERA' ? 'Lista de espera' : d.status === 'PENDIENTE_PAREJA' ? 'Falta pareja' : d.status === 'PENDIENTE_CONFIRMACION' ? 'Tu pareja debe confirmar' : 'Confirmada'}</Chip></div>)}</div>
          <div className="flex justify-center gap-3"><Link to="/jugador" className="btn-lime">Ir a mi portal</Link><Link to={`/t/${t.id}`} className="btn-ghost">Volver al torneo</Link></div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2"><div className="label">Inscripción</div><h1 className="h-display text-3xl">{t.name}</h1></div>
      <div className="flex items-center gap-2">{['Categorías', 'Tus datos y pareja', 'Confirmar'].map((l, i) => <div key={l} className={cx('flex-1 rounded-full px-3 py-1.5 text-center text-[11px] font-semibold', i === step ? 'bg-lime text-ink' : i < step ? 'bg-lime/20 text-lime' : 'bg-white/5 text-white/40')}>{i + 1}. {l}</div>)}</div>

      {step === 0 && (
        <div className="space-y-4">
          <Segmented value={sport} onChange={setSport} options={[{ value: 'ALL', label: 'Todas' }, { value: 'PADEL', label: 'Pádel' }, { value: 'BEACH_TENNIS', label: 'Beach tennis' }]} />
          <div className="grid gap-3 sm:grid-cols-2">
            {cats.map((c) => {
              const n = activeRegs(ds, t.id).filter((r) => r.categoryId === c.id && r.status !== 'LISTA_ESPERA').length;
              const sel = picked.includes(c.id);
              return (
                <button key={c.id} onClick={() => setPicked(sel ? picked.filter((x) => x !== c.id) : [...picked, c.id])} className={cx('glass relative p-4 text-left transition', sel ? 'border-lime bg-lime/10' : 'hover:border-white/30')}>
                  <div className="flex items-start justify-between"><div><div className="label" style={{ color: c.color }}>{SPORT_LABEL[c.sport]}</div><div className="h-display mt-1 text-base">{GENDER_LABEL[c.gender]} {c.level}</div></div>{sel ? <Check className="text-lime" size={18} /> : <Plus className="text-white/30" size={18} />}</div>
                  <div className="mt-3 flex items-center justify-between text-xs text-white/60"><span>{usd(c.priceUsdCents)}{rate > 0 && ` · ${ves(usdToVes(c.priceUsdCents, rate))}`}</span><span>{n}/{c.maxPairs}</span></div>
                  {n >= c.maxPairs && <div className="mt-2"><Chip tone="warn">Cupo lleno · entras a lista de espera</Chip></div>}
                </button>
              );
            })}
          </div>
          {picked.length > 1 && <div className="flex items-start gap-2 rounded-2xl bg-white/5 p-3 text-xs text-white/60"><Info size={14} className="mt-0.5 shrink-0 text-lime" />Puedes jugar varias categorías: el calendario se arma para que nunca tengas dos partidos a la vez ni sin descanso.</div>}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-6">
          <Card><PlayerFields v={me} onChange={(p) => setMe({ ...me, ...p, gender: (p.gender ?? null) as 'M' | 'F' | null })} title="Tus datos" /></Card>
          {chosen.map((c, i) => {
            const p = partners[c.id];
            const prev = chosen.slice(0, i).map((x) => partners[x.id]).find((x) => x && x !== 'BUSCO') as PlayerInput | undefined;
            return (
              <Card key={c.id} className="space-y-4">
                <div className="flex items-center justify-between"><div className="h-display text-base">{SPORT_LABEL[c.sport]} · {GENDER_LABEL[c.gender]} {c.level}</div>
                  <div className="flex gap-2">
                    {prev && <button className="btn-ghost btn-sm" onClick={() => setPartners({ ...partners, [c.id]: { ...prev } })}>Misma pareja</button>}
                    <button className={cx('btn-sm', p === 'BUSCO' ? 'btn-lime' : 'btn-ghost')} onClick={() => setPartners({ ...partners, [c.id]: p === 'BUSCO' ? blank() : 'BUSCO' })}>Busco pareja</button>
                  </div></div>
                {p === 'BUSCO' ? <p className="text-sm text-white/60">Quedarás visible como “busca pareja” para la organización, que podrá emparejarte. No se genera cobro hasta tener pareja.</p> :
                  <PlayerFields v={(p as PlayerInput) ?? blank()} onChange={(x) => setPartners({ ...partners, [c.id]: x })} title="Tu pareja" cat={c} />}
              </Card>
            );
          })}
        </div>
      )}

      {step === 2 && (
        <Card className="space-y-4">
          <div className="label">Resumen</div>
          {chosen.map((c) => <div key={c.id} className="flex justify-between text-sm"><span>{SPORT_LABEL[c.sport]} · {c.name}</span><span className="font-semibold">{usd(c.priceUsdCents)}</span></div>)}
          <div className="flex items-end justify-between border-t border-white/10 pt-4"><span className="label">Total por pareja</span><div className="text-right"><div className="font-display text-3xl font-extrabold text-lime">{usd(total)}</div>{rate > 0 && <div className="text-xs text-white/50">≈ {ves(usdToVes(total, rate))} a Bs. {(rate / 1e6).toFixed(2)}</div>}</div></div>
          <p className="rounded-2xl bg-lime/10 p-3 text-xs text-lime">No pagas ahora. Pagas cuando quieras: pago móvil, transferencia, efectivo o en mesa técnica. Los avisos de pago llegan sólo si aceptaste WhatsApp.</p>
          <p className="text-xs text-white/50">{t.refundPolicy}</p>
        </Card>
      )}

      <div className="flex justify-between">
        <button className="btn-ghost" disabled={step === 0} onClick={() => setStep(step - 1)}><ChevronLeft size={16} />Atrás</button>
        {step < 2 ? <button className="btn-lime" disabled={step === 0 ? !valid0 : !valid1} onClick={() => setStep(step + 1)}>Siguiente<ChevronRight size={16} /></button> :
          <button className="btn-lime" onClick={submit}>Confirmar inscripción</button>}
      </div>
    </div>
  );
}

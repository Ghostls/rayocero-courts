import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { History, ShieldCheck, UserPlus } from 'lucide-react';
import type { Role } from '../../types';
import { ROLE_LABEL } from '../../lib/rbac';
import { Card, Field } from '../../ui/kit';

type Member = {
  id: string; account: string; name: string; email: string | null;
  role: Role; locked: string | null;
};
type Entry = {
  event_id: number; name: string; role: Role; operation: 'assign' | 'remove';
  recorded_at: string; actor: string | null;
};
type Team = {
  tournament: string; globals: number; roles: Role[]; closed: boolean;
  members: Member[]; history: Entry[]; message: string | null;
};
type Preview = Pick<Member, 'name' | 'account' | 'role'> & { email: string; existing: Role[] };
type Props = { db: SupabaseClient; tournament: string; title: string; timeZone: string };
const note: Partial<Record<Role, string>> = {
  DIRECTOR: 'Administra la operación del torneo. La gestión del personal queda en Superadmin.',
  MESA_TECNICA: 'Llegadas por QR, inscripciones y cobros. Para entregar kits, asigna también el rol de kits.',
  CAJERO: 'Registra y confirma cobros de las parejas.',
  KITS: 'Gestiona la entrega de kits a los participantes.',
  ARBITRO_PRINCIPAL: 'Coordina cuadros, horarios y partidos.',
  ARBITRO_PADEL: 'Arbitraje de pádel y registro de marcadores.',
  ARBITRO_BT: 'Arbitraje de beach tennis y registro de marcadores.',
  RESULTADOS: 'Opera los resultados del torneo.',
};
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function StaffManagement({ db, tournament, title, timeZone }: Props) {
  const [team, setTeam] = useState<Team>();
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState<Role | ''>('');
  const [preview, setPreview] = useState<Preview>();
  const [remove, setRemove] = useState<Member>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const active = useRef<AbortController | null>(null);

  const request = useCallback(async (action: 'list' | 'preview' | 'assign' | 'remove', payload: object = {}) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError('');
    setMessage('');
    try {
      const { data, error: failure } = await db.rpc('rc043_staff', {
        p_tournament: tournament, p_action: action, p_data: payload,
      }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (failure) {
        if (failure.code === '42501') {
          setTeam(undefined);
          setEditing(false);
          setRemove(undefined);
          setPreview(undefined);
        }
        throw new Error(failure.code === 'PGRST202' ? 'Falta instalar RC043.sql en Supabase.'
          : ['P0001', '42501'].includes(failure.code) ? failure.message
          : 'No pudimos comprobar la operación. Actualiza el listado antes de repetirla.');
      }
      if (action === 'preview' && data?.account && Array.isArray(data.existing)) {
        setPreview(data as Preview);
        return;
      }
      if (data?.tournament !== tournament || !Array.isArray(data.members) || !Array.isArray(data.history)
        || !Array.isArray(data.roles)) throw new Error('Respuesta inesperada. Actualiza el listado.');
      setTeam(data as Team);
      setMessage(data.message || '');
      setEditing(false);
      setRole('');
      setPreview(undefined);
      setRemove(undefined);
      if (action === 'assign') { setSearch(''); setFilter(''); }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Revisa tu conexión.');
    } finally {
      if (active.current === controller) { active.current = null; setPending(false); }
    }
  }, [db, tournament]);

  useEffect(() => {
    void request('list');
    return () => { active.current?.abort(); active.current = null; };
  }, [request]);

  const people = new Set(team?.members.map(m => m.account)).size;
  const rows = team?.members.filter(m => (!filter || filter === m.role)
    && fold([m.name, m.email, ROLE_LABEL[m.role]].join(' ')).includes(fold(search))) ?? [];
  const duplicate = preview?.existing.includes(preview.role);
  return <section aria-label="Personal del torneo" aria-busy={pending}
    className="min-w-0 space-y-4 pb-28 [overflow-wrap:anywhere]">
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="h-display flex items-center gap-2 text-lg sm:text-2xl">
          <ShieldCheck className="shrink-0 text-lime" aria-hidden />Personal del torneo
        </h2>
        {team && !team.closed && !editing && <button type="button" className="btn-lime min-h-[44px] w-full sm:w-auto"
          disabled={pending} onClick={() => { setEditing(true); setRemove(undefined); setMessage(''); setError(''); }}>
          <UserPlus size={18} aria-hidden />Asignar rol
        </button>}
      </div>
      {team && <>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {([['Personas locales', people], ['Roles asignados', team.members.length],
            ['Superadmins globales', team.globals]] as const).map(([label, count], i) =>
            <div key={label} className={'rounded-2xl border border-white/10 bg-white/5 p-3 ' + (i===2 ? 'col-span-2 sm:col-span-1' : '')}>
              <dt className="text-xs text-white/75">{label}</dt>
              <dd className="mt-1 text-2xl font-bold tabular-nums text-lime">{count}</dd>
            </div>)}
        </dl>
        <p className="text-sm text-white/75">{team.closed ? 'Torneo cerrado para nuevas asignaciones.' :
          'Una persona puede asumir varios roles en este torneo.'} Los accesos globales se gestionan por separado.</p>
      </>}
      {editing && team && <form className="space-y-4 border-t border-white/10 pt-4" onSubmit={e => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        if (!preview) void request('preview', { name: values.get('name'), email: values.get('email'), role });
      }}>
        <p className="text-sm">Usa una cuenta de personal con correo confirmado. El nombre será la etiqueta visible en el torneo.</p>
        <fieldset disabled={pending || !!preview} className="grid min-w-0 gap-3 md:grid-cols-3">
          <Field label="Nombre visible"><input name="name" required minLength={2} maxLength={80} autoComplete="off" className="input min-h-[44px] text-base" /></Field>
          <Field label="Correo de la cuenta"><input name="email" type="email" autoComplete="off" required maxLength={254} className="input min-h-[44px] text-base" /></Field>
          <Field label="Rol del torneo"><select required className="input min-h-[44px] text-base" value={role}
            onChange={e => setRole(e.target.value as Role | '')}>
            <option value="">Seleccionar rol</option>
            {team.roles.map(r => <option value={r} key={r}>{ROLE_LABEL[r]}</option>)}
          </select></Field>
        </fieldset>
        {role && <p className="text-sm text-white/75">{note[role]}</p>}
        {preview && <div role="status" className="space-y-1 rounded-2xl border border-lime/30 bg-lime/5 p-4 text-sm">
          <strong>{preview.name} · {preview.email}</strong>
          <p>{ROLE_LABEL[preview.role]} en {title}</p>
          {!!preview.existing.length && <p>Roles actuales · {preview.existing.map(r => ROLE_LABEL[r]).join(' · ')}</p>}
          <p className="text-lime">{duplicate ? 'Ya tiene este rol.' : 'Al confirmar, la cuenta tendrá acceso a este torneo.'}</p>
        </div>}
        <div className="grid gap-2 sm:flex sm:flex-wrap">
          {!preview ? <button type="submit" className="btn-lime min-h-[44px]" disabled={pending}>Verificar cuenta</button>
            : !duplicate && <button type="button" className="btn-lime min-h-[44px]" disabled={pending}
              onClick={() => void request('assign', preview)}>Confirmar asignación</button>}
          {preview && <button type="button" className="btn-ghost min-h-[44px]" disabled={pending}
            onClick={() => { setPreview(undefined); setError(''); }}>Editar</button>}
          <button type="button" className="btn-ghost min-h-[44px]" disabled={pending}
            onClick={() => { setEditing(false); setRole(''); setPreview(undefined); setError(''); }}>Cancelar</button>
        </div>
      </form>}
      <div role="status" className="text-sm text-lime">{pending ? 'Consultando personal…' : message}</div>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {!team && !pending && <button type="button" className="btn-ghost" onClick={() => void request('list')}>Reintentar</button>}
    </Card>
    {team && <Card className="space-y-4">
      <h3 className="h-display text-base">Equipo local</h3>
      {team.members.length ? <>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Field label="Buscar"><input type="search" className="input min-h-[44px] text-base" placeholder="Nombre o correo"
            value={search} onChange={e => { setSearch(e.target.value); setRemove(undefined); }} /></Field>
          <Field label="Filtrar por rol"><select className="input min-h-[44px] text-base" value={filter}
            onChange={e => { setFilter(e.target.value); setRemove(undefined); }}>
            <option value="">Todos los roles</option>
            {[...new Set(team.members.map(m => m.role))].map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select></Field>
        </div>
        {!rows.length && <p>Sin coincidencias con estos filtros.</p>}
        <ul className="divide-y divide-white/10">{rows.map(m =>
          <li key={m.id} className="grid min-w-0 items-center gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-lime">{ROLE_LABEL[m.role]}</p>
              <p className="font-semibold">{m.name}</p>
              <p className="text-sm text-white/70">{m.email || 'Cuenta sin correo disponible'}</p>
            </div>
            {m.locked ? <span className="text-sm text-white/70">{m.locked}</span> :
              remove?.id === m.id ? <div className="grid gap-2 sm:col-span-2 sm:flex sm:flex-wrap sm:items-center">
                <p className="text-sm">¿Retirar solo este rol en {title}?</p>
                <button type="button" disabled={pending} className="btn-ghost min-h-[44px] text-bad"
                  onClick={() => void request('remove', { id: m.id, role: m.role, account: m.account })}>Confirmar retiro</button>
                <button type="button" disabled={pending} className="btn-ghost min-h-[44px]" onClick={() => setRemove(undefined)}>Cancelar</button>
              </div> : <button type="button" disabled={pending || editing} className="btn-ghost min-h-[44px]"
                aria-label={'Retirar ' + ROLE_LABEL[m.role] + ' de ' + m.name} onClick={() => setRemove(m)}>Retirar rol</button>}
          </li>)}</ul>
      </> : <p className="text-sm text-white/70">Todavía no hay personal asignado a {title}.</p>}
    </Card>}
    {team && <Card><details>
      <summary className="min-h-[44px] cursor-pointer py-2 font-semibold"><History className="mr-2 inline" size={18} aria-hidden />Últimos cambios</summary>
      {!team.history.length && <p className="text-sm text-white/70">Aún no hay cambios registrados desde la instalación.</p>}
      <ol className="divide-y divide-white/10">{team.history.map(h =>
        <li key={h.event_id} className="py-3 text-sm">
          <p>{h.operation === 'assign' ? 'Alta' : 'Retiro'} · {ROLE_LABEL[h.role]} · {h.name}</p>
          <p className="text-white/65">{new Date(h.recorded_at).toLocaleString('es-VE', { timeZone })} · {h.actor || 'Superadmin'}</p>
        </li>)}</ol>
    </details></Card>}
  </section>;
}

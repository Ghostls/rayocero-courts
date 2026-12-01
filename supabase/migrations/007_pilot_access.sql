-- Rayocero Courts. Acceso inicial para un proyecto dedicado al piloto.
begin;
set local search_path = public, extensions;

-- Los auxiliares evalúan al usuario de la sesión y evitan la recursión entre políticas.
create or replace function public.app_owns_registration(p_registration uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.registration_players rp
    where rp.registration_id = p_registration and rp.player_id = public.app_player_id()
  );
$$;

create or replace function public.app_staff_reads_registration(p_registration uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.registrations r
    where r.id = p_registration
      and public.app_has_role(r.tournament_id, '{SUPERADMIN,DIRECTOR,MESA_TECNICA,CAJERO,KITS}')
  );
$$;

drop policy regs_read on public.registrations;
create policy regs_read on public.registrations for select to authenticated using (
  public.app_owns_registration(id)
  or public.app_has_role(tournament_id, '{SUPERADMIN,DIRECTOR,MESA_TECNICA,CAJERO,KITS}')
);

drop policy regp_read on public.registration_players;
create policy regp_read on public.registration_players for select to authenticated using (
  player_id = public.app_player_id()
  or public.app_staff_reads_registration(registration_id)
);

drop policy pub_draws on public.draws;
create policy draws_staff_read on public.draws for select to authenticated using (
  exists (
    select 1 from public.categories c where c.id = category_id
    and public.app_has_role(c.tournament_id, case c.sport
      when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL}'::public.role_t[]
      else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT}'::public.role_t[] end)
  )
);

drop policy pub_matches on public.matches;
create policy matches_read on public.matches for select using (
  exists (
    select 1 from public.tournaments t
    where t.id = tournament_id and t.status <> 'BORRADOR' and t.schedule_published
  )
  or public.app_has_role(tournament_id, case sport
    when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,MESA_TECNICA,RESULTADOS}'::public.role_t[]
    else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT,MESA_TECNICA,RESULTADOS}'::public.role_t[] end)
);

-- Los árbitros y resultados necesitan sus torneos privados y sus categorías.
drop policy pub_tournaments on public.tournaments;
create policy tournaments_read on public.tournaments for select using (
  status <> 'BORRADOR'
  or public.app_has_role(id, '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,ARBITRO_BT,MESA_TECNICA,CAJERO,KITS,RESULTADOS}')
);

drop policy pub_days on public.tournament_days;
create policy days_read on public.tournament_days for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)
);

drop policy pub_categories on public.categories;
create policy categories_read on public.categories for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)
);

drop policy pub_courts on public.courts;
create policy courts_read on public.courts for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)
);

drop policy pub_ranking on public.ranking_events;
create policy ranking_read on public.ranking_events for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id and t.status = 'FINALIZADO')
  or public.app_has_role(tournament_id, '{SUPERADMIN,DIRECTOR}')
);

drop policy payout_read on public.payout_settings;
create policy payout_read on public.payout_settings for select to authenticated using (
  public.app_has_role(tournament_id, '{SUPERADMIN,DIRECTOR,CAJERO}')
  or exists (
    select 1 from public.registrations r
    where r.tournament_id = payout_settings.tournament_id and public.app_owns_registration(r.id)
  )
);

-- Limita la proyección de jugadores a competidores publicados.
create or replace view public.public_players as
  select p.id, p.first_name, left(p.last_name, 1) || '.' as last_initial, p.rating
  from public.players p
  where exists (
    select 1 from public.registration_players rp
    join public.registrations r on r.id = rp.registration_id
    join public.tournaments t on t.id = r.tournament_id
    where rp.player_id = p.id and t.status <> 'BORRADOR' and t.schedule_published
      and r.status in ('CONFIRMADA_SIN_PAGO','PAGO_PARCIAL','PAGADA')
  );

-- Revocaciones explícitas por objeto, sin afectar tablas ajenas a Courts.
revoke all on public.tournaments, public.tournament_days, public.rulesets, public.categories,
  public.courts, public.court_blocks, public.players, public.staff_members, public.registrations,
  public.registration_players, public.draws, public.matches, public.schedule_exceptions,
  public.match_incidents, public.exchange_rates, public.payout_settings, public.charges,
  public.payments, public.payment_allocations, public.cash_closures, public.check_ins,
  public.kit_stock, public.kit_adjustments, public.kit_deliveries, public.notification_outbox,
  public.audit_log, public.ranking_events, public.public_players from public, anon, authenticated;

grant select on public.tournaments, public.tournament_days, public.rulesets, public.categories,
  public.courts, public.public_players to anon, authenticated;
grant select (id, tournament_id, category_id, sport, number, round_name, slot_a, slot_b,
  winner, status, mstatus, court_id, starts_at, ends_at, sets) on public.matches to anon;

grant select on public.players, public.staff_members, public.registrations, public.registration_players,
  public.draws, public.matches, public.ranking_events, public.exchange_rates, public.payout_settings,
  public.charges, public.payments, public.payment_allocations, public.cash_closures,
  public.check_ins, public.kit_stock, public.kit_adjustments, public.kit_deliveries
to authenticated;

grant select on public.players to service_role;
grant select, update on public.notification_outbox to service_role;

revoke execute on function public.log_audit(uuid,text,text,text,text), public.rpc_claim_outbox(integer),
  public.rpc_report_payment(uuid,uuid,public.pay_method_t,bigint,text,text,uuid[]),
  public.rpc_confirm_payment(uuid,uuid[]), public.rpc_deliver_kit(uuid,uuid,text),
  public.rpc_record_result(uuid,jsonb,integer), public.app_owns_registration(uuid),
  public.app_staff_reads_registration(uuid), public.app_has_role(uuid,public.role_t[]),
  public.app_player_id()
from public, anon, authenticated;

grant execute on function public.rpc_claim_outbox(integer) to service_role;
grant execute on function public.app_has_role(uuid,public.role_t[]) to anon, authenticated;
grant execute on function public.app_player_id(), public.app_owns_registration(uuid),
  public.app_staff_reads_registration(uuid), public.rpc_deliver_kit(uuid,uuid,text)
to authenticated;

-- Los RPC de caja y resultados se habilitarán al completar su validación de negocio.
commit;

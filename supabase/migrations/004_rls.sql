-- RAYOCERO COURTS · 004 · Seguridad: RLS por rol y por torneo (aislamiento entre torneos)
create or replace function app_has_role(t uuid, roles role_t[]) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff_members s where s.auth_user_id = auth.uid() and s.role = any(roles) and (s.tournament_id is null or s.tournament_id = t))
$$;
create or replace function app_player_id() returns uuid language sql stable security definer set search_path = public as $$
  select id from players where auth_user_id = auth.uid()
$$;

do $$ declare t text; begin
  foreach t in array array['tournaments','tournament_days','rulesets','categories','courts','court_blocks','players','staff_members','registrations','registration_players','draws','matches','schedule_exceptions','match_incidents','exchange_rates','payout_settings','charges','payments','payment_allocations','cash_closures','check_ins','kit_stock','kit_adjustments','kit_deliveries','notification_outbox','audit_log','ranking_events']
  loop execute format('alter table %I enable row level security', t); end loop;
end $$;

-- Lectura pública de lo publicado (sin datos personales sensibles: vistas públicas abajo)
create policy pub_tournaments on tournaments for select using (status <> 'BORRADOR' or app_has_role(id, '{SUPERADMIN,DIRECTOR}'));
create policy pub_days on tournament_days for select using (true);
create policy pub_rulesets on rulesets for select using (true);
create policy pub_categories on categories for select using (true);
create policy pub_courts on courts for select using (true);
create policy pub_matches on matches for select using (exists (select 1 from tournaments t where t.id = tournament_id and t.schedule_published) or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,ARBITRO_BT,MESA_TECNICA,RESULTADOS}'));
create policy pub_draws on draws for select using (true);
create policy pub_ranking on ranking_events for select using (true);
create policy pub_rates on exchange_rates for select using (true);

-- Escritura sólo staff autorizado (cada rol): la lógica fina vive en RPC security definer
create policy adm_tournaments_w on tournaments for all using (app_has_role(id,'{SUPERADMIN,DIRECTOR}')) with check (app_has_role(id,'{SUPERADMIN,DIRECTOR}'));
create policy adm_categories_w on categories for all using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}')) with check (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy adm_courts_w on courts for all using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}')) with check (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy staff_matches_w on matches for update using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL}'));

-- Jugadores: cada quien ve lo suyo; staff ve su torneo
create policy player_self on players for select using (id = app_player_id() or app_has_role(null,'{SUPERADMIN}') or exists (select 1 from registration_players rp join registrations r on r.id = rp.registration_id where rp.player_id = players.id and app_has_role(r.tournament_id,'{DIRECTOR,MESA_TECNICA,CAJERO,KITS}')));
create policy player_self_u on players for update using (id = app_player_id());
create policy regs_read on registrations for select using (exists (select 1 from registration_players rp where rp.registration_id = registrations.id and rp.player_id = app_player_id()) or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,MESA_TECNICA,CAJERO,KITS}'));
create policy regp_read on registration_players for select using (player_id = app_player_id() or app_has_role(null,'{SUPERADMIN}') or exists (select 1 from registrations r where r.id = registration_id and app_has_role(r.tournament_id,'{DIRECTOR,MESA_TECNICA,CAJERO,KITS}')));

-- Dinero: sólo caja/dirección; el jugador ve sus propios cargos y pagos
create policy charges_read on charges for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO,MESA_TECNICA}'));
create policy payments_read on payments for select using (payer_player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO}'));
create policy alloc_read on payment_allocations for select using (exists (select 1 from payments p where p.id = payment_id and (p.payer_player_id = app_player_id() or app_has_role(p.tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO}'))));
create policy cash_read on cash_closures for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO}'));
create policy payout_read on payout_settings for select using (true);
create policy checkin_read on check_ins for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,MESA_TECNICA,KITS}'));
create policy kit_read on kit_deliveries for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,MESA_TECNICA,KITS}'));
create policy kitstock_read on kit_stock for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,KITS}'));
create policy kitadj_read on kit_adjustments for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,KITS}'));
create policy outbox_read on notification_outbox for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy audit_read on audit_log for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy inc_read on match_incidents for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,ARBITRO_BT,MESA_TECNICA}'));
create policy exc_read on schedule_exceptions for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL}'));
create policy staff_read on staff_members for select using (auth_user_id = auth.uid() or app_has_role(tournament_id,'{SUPERADMIN}'));
create policy bl_read on court_blocks for select using (true);

-- Vista pública sin datos personales (nombre corto, sin documento/teléfono)
create or replace view public_players as
  select id, first_name, left(last_name, 1) || '.' as last_initial, rating from players;
grant select on public_players to anon, authenticated;

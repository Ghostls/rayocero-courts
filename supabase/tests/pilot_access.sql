-- Ejecutar con psql como propietario en una BD limpia con schema_completo.sql instalado.
-- Los datos de prueba se revierten. La identidad usa el mismo claim que Supabase Auth.
\set ON_ERROR_STOP on
begin;

insert into tournaments(id, code, name, start_date, end_date, status, schedule_published) values
 ('10000000-0000-0000-0000-000000000001','P1','Piloto A','2026-12-07','2026-12-07','EN_CURSO',true),
 ('10000000-0000-0000-0000-000000000002','P2','Piloto B','2026-12-07','2026-12-07','BORRADOR',false);
insert into categories(id, tournament_id, name, sport, gender, ruleset_id) values
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Piloto A','PADEL','M','padel-bo3'),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','Piloto B','PADEL','M','padel-bo3');
insert into players(id, auth_user_id, first_name, last_name) values
 ('30000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Jugador','Uno'),
 ('30000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000002','Jugador','Dos');
insert into staff_members(auth_user_id, tournament_id, role, display_name) values
 ('60000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','CAJERO','Caja A'),
 ('60000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000002','ARBITRO_BT','Árbitro B');
insert into registrations(id, tournament_id, category_id, status) values
 ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','CONFIRMADA_SIN_PAGO'),
 ('40000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','CONFIRMADA_SIN_PAGO');
insert into registration_players(registration_id, player_id, category_id) values
 ('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001'),
 ('40000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002');
insert into draws(id, category_id, random_seed, mode, entrants, size, byes) values
 ('50000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002',1,'RANDOM','[]',2,0);
insert into matches(tournament_id, category_id, draw_id, sport, number, draw_kind, round, round_name, idx, duration_min, rest_min) values
 ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002','PADEL',1,'MAIN',1,'Final',0,60,45);
insert into charges(tournament_id, registration_id, player_id, concept, amount_usd_cents) values
 ('10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','Inscripción',1000);

set local role anon;
do $$ begin
  if (select array_agg(code order by code) from tournaments where code in ('P1','P2')) is distinct from array['P1'] then
    raise exception 'Público: visibilidad incorrecta de torneos';
  end if;
  if (select count(*) from public_players where id::text like '30000000-%') <> 1 then
    raise exception 'Público: visibilidad incorrecta de jugadores';
  end if;
  if has_table_privilege(current_user,'players','SELECT') or
     has_function_privilege(current_user,'rpc_claim_outbox(integer)','EXECUTE') then
    raise exception 'Público: privilegio privado';
  end if;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','60000000-0000-0000-0000-000000000001',true);
do $$ begin
  if (select count(*) from registrations where id::text like '40000000-%') <> 1
     or (select count(*) from registration_players where registration_id::text like '40000000-%') <> 1
     or (select count(*) from charges where tournament_id::text like '10000000-%') <> 1 then
    raise exception 'Jugador: visibilidad incorrecta de datos propios';
  end if;
  if has_function_privilege(current_user,'log_audit(uuid,text,text,text,text)','EXECUTE')
     or has_table_privilege(current_user,'staff_members','INSERT') then
    raise exception 'Jugador: permiso interno';
  end if;
end $$;

select set_config('request.jwt.claim.sub','60000000-0000-0000-0000-000000000003',true);
do $$ begin
  if (select count(*) from registrations where id::text like '40000000-%') <> 1
     or (select count(*) from players where id::text like '30000000-%') <> 1
     or not exists (select 1 from registrations where id = '40000000-0000-0000-0000-000000000001') then
    raise exception 'Cajero: alcance incorrecto de inscripciones o jugadores';
  end if;
end $$;

select set_config('request.jwt.claim.sub','60000000-0000-0000-0000-000000000004',true);
do $$ begin
  if not exists (select 1 from tournaments where code = 'P2')
     or exists (select 1 from draws where id = '50000000-0000-0000-0000-000000000002')
     or exists (select 1 from matches where tournament_id = '10000000-0000-0000-0000-000000000002')
     or exists (select 1 from charges where tournament_id::text like '10000000-%') then
    raise exception 'Árbitro: alcance incorrecto por torneo, deporte o caja';
  end if;
end $$;
reset role;

do $$ begin
  if not has_function_privilege('service_role','rpc_claim_outbox(integer)','EXECUTE') then
    raise exception 'Servicio: falta permiso de la cola';
  end if;
end $$;
rollback;

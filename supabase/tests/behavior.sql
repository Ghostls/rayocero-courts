-- Pruebas de comportamiento del esquema (ejecutar con psql sobre una BD con schema_completo.sql + stub auth.uid()).
-- Cada bloque DO falla con excepción si la garantía no se cumple.
\set ON_ERROR_STOP on
set request.uid = '00000000-0000-0000-0000-0000000000aa';
insert into staff_members(auth_user_id, tournament_id, role, display_name) values ('00000000-0000-0000-0000-0000000000aa', null, 'SUPERADMIN', 'root');
insert into tournaments(id, code, name, start_date, end_date, status) values ('11111111-1111-1111-1111-111111111111','T','Test','2026-10-30','2026-10-30','EN_CURSO');
insert into exchange_rates(rate_micro, source, by_actor) values (36500000, 'test', 'x');
insert into courts(id, tournament_id, code, name, sport) values ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111','P1','P1','PADEL');
insert into categories(id, tournament_id, name, sport, gender, ruleset_id, price_usd_cents) values ('33333333-3333-3333-3333-333333333333','11111111-1111-1111-1111-111111111111','M-B','PADEL','M','padel-bo3',3000);
insert into players(id, first_name, last_name, doc_id) values ('44444444-4444-4444-4444-444444444441','A','A','V-1'),('44444444-4444-4444-4444-444444444442','B','B','V-2');
insert into draws(id, category_id, random_seed, mode, entrants, size, byes) values ('55555555-5555-5555-5555-555555555555','33333333-3333-3333-3333-333333333333',1,'RANDOM','[]',4,0);

do $$ begin  -- R1: la cancha no admite solapes (tampoco en BD)
  insert into matches(tournament_id, category_id, draw_id, sport, number, draw_kind, round, round_name, idx, court_id, starts_at, duration_min, rest_min) values
   ('11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555','PADEL',1,'MAIN',1,'SF',0,'22222222-2222-2222-2222-222222222222','2026-10-30 22:00+00',60,45);
  begin
    insert into matches(tournament_id, category_id, draw_id, sport, number, draw_kind, round, round_name, idx, court_id, starts_at, duration_min, rest_min) values
     ('11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','55555555-5555-5555-5555-555555555555','PADEL',2,'MAIN',1,'SF',1,'22222222-2222-2222-2222-222222222222','2026-10-30 22:30+00',60,45);
    raise exception 'FALLO: permitió solape de cancha';
  exception when exclusion_violation then null; end;
end $$;

do $$ begin  -- documento único (misma persona no se duplica aunque cambie el formato)
  begin insert into players(first_name,last_name,doc_id) values ('X','Y','v 1'); raise exception 'FALLO: documento duplicado';
  exception when unique_violation then null; end;
end $$;

do $$ declare p payments; c uuid; p2 payments; begin  -- pagos: 30 USD en VES, idempotencia, referencia única
  insert into registrations(id, tournament_id, category_id, status) values ('66666666-6666-6666-6666-666666666666','11111111-1111-1111-1111-111111111111','33333333-3333-3333-3333-333333333333','CONFIRMADA_SIN_PAGO');
  insert into registration_players(registration_id, player_id, category_id) values ('66666666-6666-6666-6666-666666666666','44444444-4444-4444-4444-444444444441','33333333-3333-3333-3333-333333333333');
  insert into charges(tournament_id, registration_id, player_id, concept, amount_usd_cents) values ('11111111-1111-1111-1111-111111111111','66666666-6666-6666-6666-666666666666','44444444-4444-4444-4444-444444444441','Inscripción',3000) returning id into c;
  p := rpc_report_payment('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444441','PAGO_MOVIL', 109500, '000123', 'idem-1', array[c]);
  if p.usd_equiv_cents <> 3000 then raise exception 'FALLO: equivalente USD %', p.usd_equiv_cents; end if;
  if (rpc_report_payment('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444441','PAGO_MOVIL', 109500, '000123', 'idem-1', array[c])).id <> p.id then raise exception 'FALLO: idempotencia'; end if;
  begin perform rpc_report_payment('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444441','PAGO_MOVIL', 109500, '123', 'idem-2', array[c]); raise exception 'FALLO: referencia duplicada';
  exception when unique_violation then null; end;
  p2 := rpc_confirm_payment(p.id, array[c]); p2 := rpc_confirm_payment(p.id, array[c]);   -- doble confirmación
  if (select count(*) from payment_allocations where payment_id = p.id) <> 1 or (select sum(usd_cents) from payment_allocations) <> 3000 then raise exception 'FALLO: doble acreditación'; end if;
  if (select status from registrations where id='66666666-6666-6666-6666-666666666666') <> 'PAGADA' then raise exception 'FALLO: estado de inscripción'; end if;
  insert into exchange_rates(rate_micro, source, by_actor) values (50000000,'sube','x');
  if (select rate_micro from payments where id = p.id) <> 36500000 then raise exception 'FALLO: tasa histórica'; end if;
end $$;

do $$ begin  -- kits: exige llegada, un kit por persona, stock
  insert into kit_stock(tournament_id, initial) values ('11111111-1111-1111-1111-111111111111', 1);
  begin perform rpc_deliver_kit('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444441'); raise exception 'FALLO: kit sin llegada';
  exception when others then if sqlerrm not like 'ELEGIBILIDAD%' then raise; end if; end;
  insert into check_ins(tournament_id, player_id, by_actor) values ('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444441','t');
  perform rpc_deliver_kit('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444441');
  begin perform rpc_deliver_kit('11111111-1111-1111-1111-111111111111','44444444-4444-4444-4444-444444444441'); raise exception 'FALLO: doble kit';
  exception when others then if sqlerrm not like 'STOCK%' and sqlerrm not like 'DUPLICADO%' then raise; end if; end;
end $$;

do $$ declare m matches; id uuid; begin  -- resultados: bloqueo optimista
  select matches.id into id from matches where number = 1;
  m := rpc_record_result(id, '[{"a":6,"b":1},{"a":6,"b":2}]', 1);
  begin perform rpc_record_result(id, '[{"a":1,"b":6},{"a":2,"b":6}]', 1); raise exception 'FALLO: aceptó versión vieja';
  exception when others then if sqlerrm not like 'CONFLICTO%' then raise; end if; end;
end $$;

do $$ begin  -- auditoría inmutable
  begin delete from audit_log; raise exception 'FALLO: borró auditoría';
  exception when others then if sqlerrm not like 'audit_log es inmutable%' then raise; end if; end;
end $$;
select 'TODAS LAS PRUEBAS SQL OK' as resultado;

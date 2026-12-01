-- RAYOCERO COURTS · 005 · RPC atómicas (security definer). Toda mutación sensible pasa por aquí.
create or replace function norm_ref(r text) returns text language sql immutable as $$
  select nullif(regexp_replace(ltrim(upper(coalesce(r,'')), '0'), '[^0-9A-Z]', '', 'g'), '')
$$;

create or replace function log_audit(t uuid, a text, e text, eid text, d text default '') returns void language sql security definer set search_path = public as $$
  insert into audit_log(tournament_id, role, actor, action, entity, entity_id, detail)
  values (t, null, coalesce(auth.uid()::text,'system'), a, e, eid, d)
$$;

-- Registrar pago (reportado: NO acredita hasta confirmar). Idempotente por idempotency_key.
create or replace function rpc_report_payment(p_tournament uuid, p_payer uuid, p_method pay_method_t, p_amount bigint, p_reference text, p_idem text, p_charges uuid[])
returns payments language plpgsql security definer set search_path = public as $$
declare v_rate bigint; v_cur char(3); v_usd bigint; v_pay payments;
begin
  if not app_has_role(p_tournament,'{SUPERADMIN,DIRECTOR,CAJERO}') then raise exception 'PERMISO: sin permiso de caja'; end if;
  select * into v_pay from payments where idempotency_key = p_idem; if found then return v_pay; end if;
  select rate_micro into v_rate from exchange_rates order by at desc limit 1;
  if v_rate is null then raise exception 'TASA: no hay tasa de cambio vigente'; end if;
  v_cur := case when p_method in ('EFECTIVO_USD','ZELLE','SALDO_FAVOR') then 'USD' else 'VES' end;
  v_usd := case when v_cur = 'USD' then p_amount else round(p_amount::numeric * 1000000 / v_rate) end;
  insert into payments(tournament_id, payer_player_id, method, amount_minor, currency, rate_micro, usd_equiv_cents, reference, reference_norm, idempotency_key, operator)
  values (p_tournament, p_payer, p_method, p_amount, v_cur, v_rate, v_usd, p_reference, norm_ref(p_reference), p_idem, coalesce(auth.uid()::text,'system'))
  returning * into v_pay;       -- unique(payments_ref_uniq) rechaza referencia duplicada
  perform log_audit(p_tournament,'payment.report','payment',v_pay.id::text, p_method::text);
  return v_pay;
end $$;

-- Confirmar pago: atómico, idempotente, asigna a cargos más antiguos primero; tolerancia de 1 centavo por redondeo.
create or replace function rpc_confirm_payment(p_payment uuid, p_charges uuid[])
returns payments language plpgsql security definer set search_path = public as $$
declare v_pay payments; v_left bigint; c record; v_paid bigint; v_take bigint;
begin
  select * into v_pay from payments where id = p_payment for update;
  if not found then raise exception 'NO_EXISTE: pago'; end if;
  if not app_has_role(v_pay.tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO}') then raise exception 'PERMISO: sin permiso de caja'; end if;
  if v_pay.status = 'CONFIRMADO' then return v_pay; end if;          -- idempotente
  if v_pay.status <> 'REPORTADO' then raise exception 'ESTADO: el pago está %', v_pay.status; end if;
  v_left := v_pay.usd_equiv_cents;
  for c in select * from charges where id = any(p_charges) order by created_at for update loop
    select coalesce(sum(a.usd_cents),0) into v_paid from payment_allocations a join payments p on p.id = a.payment_id where a.charge_id = c.id and p.status = 'CONFIRMADO';
    v_take := least(v_left, c.amount_usd_cents - v_paid);
    if v_take > 0 then insert into payment_allocations(payment_id, charge_id, usd_cents) values (p_payment, c.id, v_take); v_left := v_left - v_take; end if;
  end loop;
  update payments set status = 'CONFIRMADO', confirmed_by = coalesce(auth.uid()::text,'system'), confirmed_at = now() where id = p_payment returning * into v_pay;
  -- recalcular estado de inscripciones afectadas
  update registrations r set status = case
      when (select coalesce(sum(a.usd_cents),0) from payment_allocations a join payments p on p.id=a.payment_id and p.status='CONFIRMADO' join charges ch on ch.id=a.charge_id where ch.registration_id=r.id)
           >= (select coalesce(sum(amount_usd_cents),0) - 1 from charges where registration_id=r.id) then 'PAGADA'::regstatus_t
      else 'PAGO_PARCIAL'::regstatus_t end
    where r.id in (select registration_id from charges where id = any(p_charges)) and r.status in ('CONFIRMADA_SIN_PAGO','PAGO_PARCIAL','PAGADA');
  perform log_audit(v_pay.tournament_id,'payment.confirm','payment',p_payment::text);
  return v_pay;
end $$;

-- Entrega de kit: valida llegada, saldo según kit_rule, stock; la restricción única impide doble entrega concurrente.
create or replace function rpc_deliver_kit(p_tournament uuid, p_player uuid, p_note text default '')
returns kit_deliveries language plpgsql security definer set search_path = public as $$
declare v_rule kit_rule_t; v_owed bigint; v_paid bigint; v_stock int; v_out int; v_row kit_deliveries;
begin
  if not app_has_role(p_tournament,'{SUPERADMIN,DIRECTOR,KITS}') then raise exception 'PERMISO: sin permiso de kits'; end if;
  perform 1 from tournaments where id = p_tournament for update;                -- serializa entregas del torneo
  if not exists (select 1 from check_ins where tournament_id = p_tournament and player_id = p_player) then raise exception 'ELEGIBILIDAD: el jugador no ha registrado llegada'; end if;
  select kit_rule into v_rule from tournaments where id = p_tournament;
  select coalesce(sum(c.amount_usd_cents),0) into v_owed from charges c join registration_players rp on rp.registration_id = c.registration_id where rp.player_id = p_player and c.tournament_id = p_tournament;
  select coalesce(sum(a.usd_cents),0) into v_paid from payment_allocations a join payments p on p.id=a.payment_id and p.status='CONFIRMADO' join charges c on c.id=a.charge_id join registration_players rp on rp.registration_id=c.registration_id where rp.player_id=p_player and c.tournament_id=p_tournament;
  if v_rule = 'CHECKIN_Y_PAGO_TOTAL' and v_paid < v_owed - 1 then raise exception 'ELEGIBILIDAD: Saldo pendiente'; end if;
  if v_rule = 'CHECKIN_Y_ALGUN_PAGO' and v_paid <= 0 and v_owed > 0 then raise exception 'ELEGIBILIDAD: sin ningún pago'; end if;
  select coalesce(initial,0) + (select coalesce(sum(delta),0) from kit_adjustments where tournament_id = p_tournament) into v_stock from kit_stock where tournament_id = p_tournament;
  select count(*) into v_out from kit_deliveries where tournament_id = p_tournament and reversed_at is null;
  if coalesce(v_stock,0) - v_out <= 0 then raise exception 'STOCK: sin kits disponibles'; end if;
  insert into kit_deliveries(tournament_id, player_id, by_actor, note) values (p_tournament, p_player, coalesce(auth.uid()::text,'system'), p_note) returning * into v_row;
  perform log_audit(p_tournament,'kit.deliver','player',p_player::text);
  return v_row;
exception when unique_violation then raise exception 'DUPLICADO: el jugador ya recibió su kit';
end $$;

-- Resultado con bloqueo optimista: si otro operador ya cambió el partido, se rechaza.
create or replace function rpc_record_result(p_match uuid, p_sets jsonb, p_expected_version int)
returns matches language plpgsql security definer set search_path = public as $$
declare m matches;
begin
  select * into m from matches where id = p_match for update;
  if not found then raise exception 'NO_EXISTE: partido'; end if;
  if not app_has_role(m.tournament_id, case m.sport when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,RESULTADOS}'::role_t[] else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT,RESULTADOS}'::role_t[] end) then raise exception 'PERMISO: sin permiso para este deporte'; end if;
  if m.version <> p_expected_version then raise exception 'CONFLICTO: Otro operador modificó este partido'; end if;
  update matches set sets = p_sets, mstatus = 'FINALIZADO', actual_end = now(), actual_start = coalesce(actual_start, starts_at), version = version + 1 where id = p_match returning * into m;
  perform log_audit(m.tournament_id,'result.record','match',p_match::text);
  -- La propagación del cuadro (idempotente) se recalcula en la capa de aplicación con el motor determinista
  -- y se persiste vía draws.results; ver docs/ARCHITECTURE.md.
  return m;
end $$;

-- Cola de WhatsApp: toma lote con SKIP LOCKED (múltiples workers sin duplicar envíos)
create or replace function rpc_claim_outbox(p_limit int default 20)
returns setof notification_outbox language sql security definer set search_path = public as $$
  update notification_outbox o set status = 'SENDING', attempts = attempts + 1
  where o.id in (select id from notification_outbox where status in ('QUEUED','FAILED') and next_attempt_at <= now() order by created_at for update skip locked limit p_limit)
  returning o.*
$$;

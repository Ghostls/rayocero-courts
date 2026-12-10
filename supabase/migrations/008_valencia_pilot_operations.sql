begin;

create or replace function public.courts_pilot_check_in(p_tournament uuid, p_player uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_tournament is null or not public.app_has_role(p_tournament, '{SUPERADMIN,DIRECTOR,MESA_TECNICA}') then
    raise exception 'Tu cuenta no tiene permiso de mesa para este torneo.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.registrations r join public.registration_players rp on rp.registration_id = r.id
    where r.tournament_id = p_tournament and rp.player_id = p_player
      and r.status in ('CONFIRMADA_SIN_PAGO','PAGO_PARCIAL','PAGADA')
  ) then
    raise exception 'El jugador no tiene una inscripción confirmada en este torneo.';
  end if;
  insert into public.check_ins(tournament_id, player_id, by_actor)
  values (p_tournament, p_player, auth.uid()::text)
  on conflict (tournament_id, player_id) do nothing;
  if not found then return false; end if;
  perform public.log_audit(p_tournament,'checkin','player',p_player::text);
  return true;
end;
$$;

create or replace function public.courts_pilot_register_pair(
  p_tournament uuid, p_category uuid, p_players jsonb
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_tournament public.tournaments%rowtype;
  v_category public.categories%rowtype;
  v_registration public.registrations%rowtype;
  v_player public.players%rowtype;
  v_input record;
  v_ids uuid[] := '{}';
  v_count integer;
  v_status public.regstatus_t := 'CONFIRMADA_SIN_PAGO';
begin
  if p_tournament is null or not public.app_has_role(p_tournament,'{SUPERADMIN,DIRECTOR,MESA_TECNICA}') then
    raise exception 'Tu cuenta no tiene permiso para inscribir en este torneo.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_players) is distinct from 'array' then raise exception 'Envía los datos de ambos jugadores.'; end if;
  if jsonb_array_length(p_players) <> 2 then raise exception 'Cada inscripción requiere dos jugadores.'; end if;

  select * into v_tournament from public.tournaments where id = p_tournament for update;
  if not found or v_tournament.status in ('FINALIZADO','ARCHIVADO') then raise exception 'El torneo no admite inscripciones de mesa.'; end if;
  select * into v_category from public.categories where id = p_category and tournament_id = p_tournament;
  if not found then raise exception 'La categoría no pertenece al torneo.'; end if;

  for v_input in
    select btrim(x.first_name) first_name, btrim(x.last_name) last_name,
      upper(regexp_replace(x.doc_id,'[^0-9A-Za-z]','','g')) doc_id,
      x.birth_date, x.gender, x.verified_level
    from jsonb_to_recordset(p_players) as x(first_name text,last_name text,doc_id text,birth_date date,gender text,verified_level smallint)
    order by upper(regexp_replace(x.doc_id,'[^0-9A-Za-z]','','g'))
  loop
    if coalesce(length(v_input.first_name),0) not between 1 and 80 or coalesce(length(v_input.last_name),0) not between 1 and 80
       or coalesce(length(v_input.doc_id),0) not between 4 and 24
       or coalesce(v_input.gender,'') not in ('M','F') then
      raise exception 'Faltan nombres, documento válido o género de un jugador.';
    end if;
    if v_input.birth_date is not null and v_input.birth_date > v_tournament.start_date then
      raise exception 'La fecha de nacimiento debe ser anterior al torneo.';
    end if;
    if v_category.min_age is not null or v_category.max_age is not null then
      if v_input.birth_date is null or
         extract(year from age(v_tournament.start_date::timestamp,v_input.birth_date::timestamp))
           not between coalesce(v_category.min_age,0) and coalesce(v_category.max_age,150) then
        raise exception 'Uno de los jugadores no cumple el rango de edad.';
      end if;
    end if;
    if v_category.gender <> 'MIXTO' and v_category.gender::text <> v_input.gender then
      raise exception 'El género de los jugadores debe coincidir con la categoría.';
    end if;
    insert into public.players(first_name,last_name,doc_id,birth_date,gender)
    values (v_input.first_name,v_input.last_name,v_input.doc_id,v_input.birth_date,v_input.gender)
    on conflict (doc_norm) where doc_norm is not null do nothing;

    select * into strict v_player from public.players where doc_norm = v_input.doc_id;
    if lower(v_player.first_name) <> lower(v_input.first_name) or lower(v_player.last_name) <> lower(v_input.last_name)
       or v_player.gender is distinct from v_input.gender or
       (v_input.birth_date is not null and v_player.birth_date is distinct from v_input.birth_date) then
      raise exception 'Los datos de un documento existente no coinciden. Revisa la ficha con Dirección.';
    end if;
    v_ids := array_append(v_ids,v_player.id);
  end loop;
  if v_ids[1] = v_ids[2] then raise exception 'La pareja debe tener dos jugadores distintos.'; end if;
  if v_category.gender = 'MIXTO' and (select count(distinct gender) from public.players where id = any(v_ids)) <> 2 then
    raise exception 'La categoría mixta requiere un jugador y una jugadora.';
  end if;

  select count(*) into v_count from public.registrations
  where category_id = p_category and status not in ('LISTA_ESPERA','CANCELADA','RETIRADA');
  if v_count >= v_category.max_pairs or
     (v_tournament.max_total_pairs is not null and v_tournament.max_total_pairs <= (
       select count(*) from public.registrations where tournament_id = p_tournament
       and status not in ('LISTA_ESPERA','CANCELADA','RETIRADA')
     )) then v_status := 'LISTA_ESPERA';
  end if;

  insert into public.registrations(tournament_id,category_id,status,waitlisted_at)
  values (p_tournament,p_category,v_status,case when v_status = 'LISTA_ESPERA' then now() end)
  returning * into v_registration;
  insert into public.registration_players(registration_id,player_id,category_id,confirmed,verified_padel_level)
  select v_registration.id, p.id, p_category, true, x.verified_level
  from jsonb_to_recordset(p_players) as x(doc_id text,verified_level smallint)
  join public.players p on p.doc_norm = upper(regexp_replace(x.doc_id,'[^0-9A-Za-z]','','g'));
  if v_status <> 'LISTA_ESPERA' and v_category.price_usd_cents > 0 then
    insert into public.charges(tournament_id,registration_id,player_id,concept,amount_usd_cents)
    values (p_tournament,v_registration.id,v_ids[1],'Inscripción de pareja',v_category.price_usd_cents);
  end if;
  perform public.log_audit(p_tournament,'registration.create','registration',v_registration.id::text);
  return v_registration.code;
exception when unique_violation then
  raise exception 'Al menos uno de los jugadores ya está inscrito en esta categoría.' using errcode = '23505';
end;
$$;

revoke execute on function public.courts_pilot_register_pair(uuid,uuid,jsonb), public.courts_pilot_check_in(uuid,uuid)
from public, anon, authenticated;
grant execute on function public.courts_pilot_register_pair(uuid,uuid,jsonb), public.courts_pilot_check_in(uuid,uuid)
to authenticated;

commit;

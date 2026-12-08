begin;

create table if not exists public.courts_advancement_config (
  category_id uuid primary key references public.categories(id) on delete cascade,
  places_per_group int not null check (places_per_group between 1 and 32)
);
alter table public.courts_advancement_config enable row level security;
revoke all on public.courts_advancement_config from public, anon, authenticated;

create or replace function public.courts_category_results(p_tournament uuid, p_category uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'rules', jsonb_build_object('id', r.id, 'name', r.name, 'sport', r.sport, 'setsToWin', r.sets_to_win,
      'gamesPerSet', r.games_per_set, 'tiebreakAt', r.tiebreak_at, 'decider', r.decider,
      'matchTiebreakPoints',10,'gameMode',r.advantage),
    'places', coalesce(cfg.places_per_group,0),
    'draws', coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'phase',d.phase,'size',d.size) order by d.phase)
      from public.draws d where d.category_id=c.id and d.active),'[]'::jsonb),
    'matches', coalesce((
      select jsonb_agg(to_jsonb(v) || jsonb_build_object('slot_a',m.slot_a,'slot_b',m.slot_b,'version',m.version,
        'locked',m.locked,'group_id',m.group_id,'has_loser_destination',m.loser_to is not null) order by v.number)
      from public.courts_match_display(p_tournament,null,p_category) v
      join public.matches m on m.id=v.id
    ),'[]'::jsonb)
  )
  from public.categories c
  join public.rulesets r on r.id=c.ruleset_id
  left join public.courts_advancement_config cfg on cfg.category_id=c.id
  where c.id=p_category and c.tournament_id=p_tournament and auth.uid() is not null
    and public.app_has_role(c.tournament_id,case c.sport
      when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,RESULTADOS}'::public.role_t[]
      else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT,RESULTADOS}'::public.role_t[] end);
$$;

create or replace function public.courts_set_advancement(p_category uuid, p_places int)
returns void language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  select c.tournament_id into t from public.categories c where c.id=p_category;
  if t is null or auth.uid() is null or not public.app_has_role(t,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL}') then
    raise exception 'No tienes permiso para configurar la clasificación.' using errcode='42501';
  end if;
  if p_places is null or p_places not between 1 and 32 then raise exception 'Indica entre 1 y 32 cupos.'; end if;
  if not exists(select 1 from public.matches where category_id=p_category and draw_kind='RR' and mstatus<>'CANCELADO') then
    raise exception 'La categoría no tiene fase de grupos.';
  end if;
  insert into public.courts_advancement_config(category_id,places_per_group) values(p_category,p_places)
  on conflict(category_id) do update set places_per_group=excluded.places_per_group
  where courts_advancement_config.places_per_group<>excluded.places_per_group;
  if found then perform public.log_audit(t,'qualification.configure','category',p_category::text,p_places::text); end if;
end;
$$;

create or replace function public.courts_save_result(p_match uuid, p_expected_version int, p_sets jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m public.matches%rowtype;
  next_game public.matches%rowtype;
  rules public.rulesets%rowtype;
  item jsonb;
  clean_sets jsonb := '[]'::jsonb;
  wins_a int := 0;
  wins_b int := 0;
  sa int;
  sb int;
  hi int;
  lo int;
  is_mtb boolean;
  winner_id uuid;
  next_side text;
begin
  select pm.* into m from public.matches pm join public.draws d on d.id=pm.draw_id and d.active
  where pm.id=p_match for update of pm;
  if not found or auth.uid() is null or not public.app_has_role(m.tournament_id,case m.sport
    when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,RESULTADOS}'::public.role_t[]
    else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT,RESULTADOS}'::public.role_t[] end)
  then raise exception 'No tienes permiso para registrar este resultado.' using errcode='42501'; end if;
  if m.version is distinct from p_expected_version then
    raise exception 'El partido cambió desde que lo abriste. Actualiza antes de guardar.' using errcode='40001';
  end if;
  if m.status='DONE' and not public.app_has_role(m.tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL}') then
    raise exception 'Solo dirección o arbitraje principal pueden corregir resultados.' using errcode='42501';
  end if;
  if m.status not in ('READY','DONE') or m.locked or m.slot_a is null or m.slot_b is null or m.slot_a=m.slot_b
    or m.mstatus in ('CANCELADO','WALKOVER','RETIRADO','SUSPENDIDO') then
    raise exception 'Este partido debe estar habilitado y tener ambas parejas vinculadas.';
  end if;
  if m.loser_to is not null then
    raise exception 'Este partido tiene un destino de consolación. La edición de ese flujo aún no está habilitada.';
  end if;
  select r.* into strict rules from public.rulesets r join public.categories c on c.ruleset_id=r.id where c.id=m.category_id;
  if jsonb_typeof(p_sets) is distinct from 'array' then raise exception 'Envía los sets del partido.'; end if;
  if jsonb_array_length(p_sets) not between rules.sets_to_win and 2*rules.sets_to_win-1 then
    raise exception 'Cantidad de sets inválida.';
  end if;

  for item in select value from jsonb_array_elements(p_sets)
  loop
    if wins_a=rules.sets_to_win or wins_b=rules.sets_to_win then raise exception 'El partido ya estaba definido.'; end if;
    if coalesce(item->>'a','') !~ '^[0-9]{1,3}$' or coalesce(item->>'b','') !~ '^[0-9]{1,3}$'
       or jsonb_typeof(item->'a')<>'number' or jsonb_typeof(item->'b')<>'number' then raise exception 'Introduce puntos enteros.'; end if;
    sa := (item->>'a')::int;
    sb := (item->>'b')::int;
    hi := greatest(sa,sb);
    lo := least(sa,sb);
    is_mtb := rules.decider='MATCH_TIEBREAK' and rules.sets_to_win>1
      and wins_a=rules.sets_to_win-1 and wins_b=rules.sets_to_win-1;
    if is_mtb then
      if hi<10 or (hi=10 and lo>8) or (hi>10 and hi-lo<>2) then
        raise exception 'Súper tie-break inválido. Debe cerrar a 10 con diferencia de dos.';
      end if;
    elsif not (
      (hi=rules.games_per_set and lo<=rules.games_per_set-2) or
      (hi=rules.games_per_set+1 and lo=rules.games_per_set-1) or
      (rules.tiebreak_at is not null and hi=rules.tiebreak_at+1 and lo=rules.tiebreak_at) or
      (rules.tiebreak_at is null and hi>rules.games_per_set and hi-lo=2)
    ) then raise exception 'Marcador de set inválido: %–%.',sa,sb;
    end if;
    wins_a := wins_a + case when sa>sb then 1 else 0 end;
    wins_b := wins_b + case when sb>sa then 1 else 0 end;
    clean_sets := clean_sets || jsonb_build_array(jsonb_build_object('a',sa,'b',sb,'mtb',is_mtb));
  end loop;
  if greatest(wins_a,wins_b)<>rules.sets_to_win then raise exception 'El marcador todavía no define un ganador.'; end if;
  winner_id := case when wins_a>wins_b then m.slot_a else m.slot_b end;

  if m.winner_to is not null and m.winner is distinct from winner_id then
    next_side := m.winner_to->>'side';
    select * into next_game from public.matches where id=(m.winner_to->>'matchId')::uuid
      and draw_id=m.draw_id and category_id=m.category_id and tournament_id=m.tournament_id for update;
    if not found or coalesce(next_side,'') not in ('a','b')
      or next_game.round <= m.round or next_game.draw_kind<>m.draw_kind then
      raise exception 'La llave contiene un destino inválido.';
    end if;
    if next_game.status in ('DONE','BYE') or next_game.mstatus<>'PROGRAMADO'
      or next_game.locked or next_game.actual_start is not null or next_game.sets<>'[]' then
      raise exception 'El siguiente partido ya tiene actividad. Se requiere una corrección de cuadro.';
    end if;
    if next_side='a' then
      if next_game.slot_a is not null and next_game.slot_a is distinct from m.winner then
        raise exception 'La plaza siguiente ya la ocupa otra pareja.';
      end if;
      next_game.slot_a := winner_id;
    else
      if next_game.slot_b is not null and next_game.slot_b is distinct from m.winner then
        raise exception 'La plaza siguiente ya la ocupa otra pareja.';
      end if;
      next_game.slot_b := winner_id;
    end if;
    if next_game.slot_a=next_game.slot_b then raise exception 'El destino repetiría una pareja.'; end if;
    update public.matches set slot_a=next_game.slot_a,slot_b=next_game.slot_b,
      status=case when next_game.slot_a is not null and next_game.slot_b is not null then 'READY' else 'PENDING' end,
      version=version+1 where id=next_game.id;
  end if;

  update public.matches set sets=clean_sets,winner=winner_id,status='DONE',
    mstatus=case when m.mstatus='VALIDADO' then 'VALIDADO'::public.mstatus_t else 'FINALIZADO'::public.mstatus_t end,
    actual_end=coalesce(m.actual_end,now()),version=version+1 where id=m.id;
  perform public.log_audit(m.tournament_id,case when m.status='DONE' then 'result.correct' else 'result.record' end,
    'match',m.id::text,jsonb_build_object('previous',m.sets,'current',clean_sets,'winner',winner_id)::text);
end;
$$;

revoke execute on function public.courts_category_results(uuid,uuid),public.courts_set_advancement(uuid,int),
  public.courts_save_result(uuid,int,jsonb) from public, anon, authenticated;
grant execute on function public.courts_category_results(uuid,uuid),public.courts_set_advancement(uuid,int),
  public.courts_save_result(uuid,int,jsonb) to authenticated;
commit;

-- Rayocero Courts: asigna diez cuentas existentes de Supabase Auth.
-- Cambia solo el correo base. Ejemplo: tu.correo@gmail.com.
-- Las cuentas deben existir como tu.correo+courts-rol@gmail.com.

begin;
do $$
declare
  v_email_base constant text := 'CAMBIA_ESTE_CORREO';
  v_torneo constant uuid := '51fa8b3c-b17d-4842-ba2d-8740ebfda0ff';
  v_email text;
  v_uid uuid;
  v_scope uuid;
  v_member record;
begin
  if btrim(v_email_base) !~ '^[^@[:space:]+]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Cambia v_email_base por el correo base, sin alias +.';
  end if;

  if not exists (
    select 1 from public.tournaments
    where id = v_torneo and code = 'FVP1-VALENCIA-2026'
  ) then
    raise exception 'No se encontró el torneo de Valencia en este proyecto.';
  end if;

  -- Serializa las ejecuciones de esta asignación, incluido el rol global.
  perform pg_advisory_xact_lock(hashtext('rayocero-courts:asignar-roles-valencia'));

  for v_member in
    select * from (values
      ('superadmin',        'SUPERADMIN',        'Superadmin de prueba'),
      ('director',          'DIRECTOR',          'Director de prueba'),
      ('arbitro-principal', 'ARBITRO_PRINCIPAL', 'Árbitro principal de prueba'),
      ('arbitro-padel',     'ARBITRO_PADEL',     'Árbitro de pádel de prueba'),
      ('arbitro-bt',        'ARBITRO_BT',        'Árbitro de beach tennis de prueba'),
      ('mesa',              'MESA_TECNICA',     'Mesa técnica de prueba'),
      ('cajero',            'CAJERO',           'Cajero de prueba'),
      ('kits',              'KITS',             'Kits de prueba'),
      ('resultados',        'RESULTADOS',       'Resultados de prueba'),
      ('jugador',           'JUGADOR',          'Jugador de prueba')
    ) as cuentas(alias, role, display_name)
  loop
    v_email := lower(split_part(btrim(v_email_base), '@', 1)
      || '+courts-' || v_member.alias || '@' || split_part(btrim(v_email_base), '@', 2));

    begin
      select id into strict v_uid from auth.users
      where lower(email) = v_email and email_confirmed_at is not null;
    exception
      when no_data_found then
        raise exception 'Falta crear o confirmar en Supabase Auth: %', v_email;
      when too_many_rows then
        raise exception 'Hay varias cuentas confirmadas para: %', v_email;
    end;

    if v_member.role = 'JUGADOR' then
      insert into public.players(auth_user_id, first_name, last_name, email)
      values (v_uid, 'Jugador', 'De prueba', v_email)
      on conflict (auth_user_id) do nothing;
    else
      v_scope := case when v_member.role = 'SUPERADMIN' then null else v_torneo end;
      insert into public.staff_members(auth_user_id, tournament_id, role, display_name)
      select v_uid, v_scope, v_member.role::public.role_t, v_member.display_name
      where not exists (
        select 1 from public.staff_members s
        where s.auth_user_id = v_uid and s.tournament_id is not distinct from v_scope
          and s.role = v_member.role::public.role_t
      )
      on conflict (auth_user_id, tournament_id, role) do nothing;
    end if;

    raise notice '% → %', v_email, v_member.role;
  end loop;
end;
$$;
commit;

-- Verifica cuentas de prueba y sus alcances.
select u.email, s.role::text as rol,
  case when s.tournament_id is null then 'GLOBAL' else 'VALENCIA' end as alcance
from public.staff_members s
join auth.users u on u.id = s.auth_user_id
where split_part(u.email, '@', 1) like '%+courts-%'
  and (s.tournament_id is null or s.tournament_id = '51fa8b3c-b17d-4842-ba2d-8740ebfda0ff')
union all
select u.email, 'JUGADOR', 'PERFIL PROPIO'
from public.players p
join auth.users u on u.id = p.auth_user_id
where split_part(u.email, '@', 1) like '%+courts-jugador'
order by rol, email;

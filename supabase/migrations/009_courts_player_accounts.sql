begin;

create or replace function public.courts_create_player_profile(p_first_name text, p_last_name text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_email text;
  v_player uuid;
  v_first text := btrim(p_first_name);
  v_last text := btrim(p_last_name);
begin
  select u.email into v_email
  from auth.users u
  where u.id = v_user and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'Confirma tu correo e inicia sesión.' using errcode = '42501';
  end if;

  select id into v_player from public.players where auth_user_id = v_user;
  if found then return v_player; end if;

  if exists (select 1 from public.staff_members where auth_user_id = v_user) then
    raise exception 'Esta cuenta ya tiene acceso como personal.' using errcode = '42501';
  end if;
  if coalesce(char_length(v_first), 0) not between 1 and 80
    or coalesce(char_length(v_last), 0) not between 1 and 80 then
    raise exception 'Escribe nombres y apellidos de hasta 80 caracteres.' using errcode = '22023';
  end if;

  insert into public.players(auth_user_id, first_name, last_name, email)
  values (v_user, v_first, v_last, v_email)
  on conflict (auth_user_id) do nothing
  returning id into v_player;
  if v_player is null then
    select id into strict v_player from public.players where auth_user_id = v_user;
  end if;
  return v_player;
end;
$$;

revoke execute on function public.courts_create_player_profile(text,text) from public, anon, authenticated;
grant execute on function public.courts_create_player_profile(text,text) to authenticated;

commit;

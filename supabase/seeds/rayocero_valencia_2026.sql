-- Ejecutar después de rayocero_courts_piloto.sql en el proyecto de Courts.
begin;
set local search_path = public, extensions;

alter table public.categories
  add column if not exists xporty_event_id bigint;
create unique index if not exists categories_xporty_event_id_uidx
  on public.categories(xporty_event_id) where xporty_event_id is not null;

-- Nivel de cada atleta en esta inscripción, para que dirección registre su verificación.
alter table public.registration_players
  add column if not exists verified_padel_level smallint
    check (verified_padel_level between 1 and 7);

insert into public.tournaments (
  code, name, venue, city, tz, start_date, end_date, reg_open_at,
  reg_close_at, status, sports, contact_phone, rules
) values (
  'FVP1-VALENCIA-2026', 'FVP1 RAYOCERO | APEC | INTER PÁDEL VALENCIA',
  'Hotel & Casino Internacional Valencia', 'Valencia', 'America/Caracas',
  date '2026-12-07', date '2026-12-14',
  timestamp '2026-10-23 17:00:00' at time zone 'America/Caracas',
  timestamp '2026-12-03 00:00:00' at time zone 'America/Caracas',
  'BORRADOR', '{PADEL}', '+584245169254',
  'Máster +40 masculino: ambos jugadores deben acreditar quinta o sexta. Para el piloto, el corte es 41 años cumplidos al inicio del torneo.'
)
on conflict (code) do nothing;

with catalog(priority, name, gender, level, xporty_event_id) as (
  values
    (1, 'PRIMERA MASCULINO', 'M', 'Primera', 9914239),
    (2, 'SEGUNDA MASCULINO', 'M', 'Segunda', 9914241),
    (3, 'TERCERA MASCULINO', 'M', 'Tercera', 9914245),
    (4, 'CUARTA MASCULINO', 'M', 'Cuarta', 9914247),
    (5, 'QUINTA MASCULINO', 'M', 'Quinta', 9914253),
    (6, 'SEXTA MASCULINO', 'M', 'Sexta', 9914259),
    (7, 'SEPTIMA MASCULINO', 'M', 'Séptima', 9914263),
    (8, 'PRIMERA FEMENINA', 'F', 'Primera', 9914238),
    (9, 'SEGUNDA FEMENINA', 'F', 'Segunda', 9914243),
    (10, 'TERCERA FEMENINA', 'F', 'Tercera', 9914246),
    (11, 'CUARTA FEMENINA', 'F', 'Cuarta', 9914250),
    (12, 'QUINTA FEMENINA', 'F', 'Quinta', 9914255),
    (13, 'SEXTA FEMENINA', 'F', 'Sexta', 9914262),
    (14, 'SEPTIMA FEMENINA', 'F', 'Séptima', 9914264),
    (15, 'JUNIOR SUB12 MASCULINO', 'M', 'Junior Sub12', 9914335),
    (16, 'JUNIOR SUB14 MASCULINO', 'M', 'Junior Sub14', 9914414),
    (17, 'JUNIOR SUB16 MASCULINO', 'M', 'Junior Sub16', 9914415),
    (18, 'JUNIOR SUB12 FEMENINA', 'F', 'Junior Sub12', 9925174),
    (19, 'JUNIOR SUB14 FEMENINA', 'F', 'Junior Sub14', 9925175),
    (20, 'JUNIOR SUB16 FEMENINA', 'F', 'Junior Sub16', 9925176),
    (21, 'MASTER +40 MASCULINO 5TA/6TA', 'M', 'Máster +40 · 5ta/6ta', 10081450)
)
insert into public.categories (
  tournament_id, name, sport, gender, level, min_age, ruleset_id, priority, xporty_event_id
)
select t.id, c.name, 'PADEL', c.gender::public.gender_t, c.level,
  case when c.xporty_event_id = 10081450 then 41 end,
  'padel-bo3', c.priority, c.xporty_event_id
from catalog c
cross join public.tournaments t
where t.code = 'FVP1-VALENCIA-2026'
on conflict (tournament_id, name, sport, gender) do update
set xporty_event_id = excluded.xporty_event_id
where categories.xporty_event_id is null;

-- Limita cada inscripción de Valencia a dos jugadores y valida la elegibilidad de Máster.
create or replace function public.courts_validate_valencia_pair_player()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_category public.categories%rowtype;
  v_start date;
  v_birth date;
  v_gender char(1);
begin
  select c.* into v_category
  from public.registrations r
  join public.categories c on c.id = r.category_id
  join public.tournaments t on t.id = r.tournament_id
  where r.id = new.registration_id and t.code = 'FVP1-VALENCIA-2026'
  for update of r;

  if not found then
    return new;
  end if;

  if new.category_id <> v_category.id then
    raise exception 'La categoría del jugador debe coincidir con la inscripción' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' or new.registration_id is distinct from old.registration_id then
    if (select count(*) from public.registration_players rp where rp.registration_id = new.registration_id) >= 2 then
      raise exception 'La inscripción de Valencia admite un máximo de dos jugadores' using errcode = '23514';
    end if;
  end if;

  if v_category.xporty_event_id is distinct from 10081450 then
    return new;
  end if;

  select t.start_date into strict v_start from public.tournaments t where t.id = v_category.tournament_id;
  select p.birth_date, p.gender into strict v_birth, v_gender from public.players p where p.id = new.player_id;

  if v_gender is distinct from 'M' then
    raise exception 'Máster Valencia requiere dos jugadores de la categoría masculina' using errcode = '23514';
  end if;
  if v_birth is null or extract(year from age(v_start::timestamp, v_birth::timestamp)) < coalesce(v_category.min_age, 41) then
    raise exception 'Máster Valencia requiere la edad mínima al inicio del torneo' using errcode = '23514';
  end if;
  if new.verified_padel_level is null or new.verified_padel_level not in (5, 6) then
    raise exception 'Máster Valencia requiere nivel verificado de quinta o sexta' using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_courts_validate_valencia_pair_player on public.registration_players;
create trigger trg_courts_validate_valencia_pair_player
before insert or update on public.registration_players
for each row execute function public.courts_validate_valencia_pair_player();

revoke execute on function public.courts_validate_valencia_pair_player() from public, anon, authenticated;

-- Protege el mapeo del catálogo y evita una instalación parcial.
do $$
begin
  if (
    select count(*)
    from public.categories c join public.tournaments t on t.id = c.tournament_id
    where t.code = 'FVP1-VALENCIA-2026' and c.sport = 'PADEL'
      and c.xporty_event_id in (
        9914239, 9914241, 9914245, 9914247, 9914253, 9914259, 9914263,
        9914238, 9914243, 9914246, 9914250, 9914255, 9914262, 9914264,
        9914335, 9914414, 9914415, 9925174, 9925175, 9925176, 10081450
      )
  ) <> 21 then
    raise exception 'No se pudieron asociar las 21 categorías de Valencia';
  end if;
end;
$$;

commit;

select t.id as torneo_id, t.code, t.status, count(c.id) as categorias_vinculadas
from public.tournaments t
join public.categories c on c.tournament_id = t.id and c.xporty_event_id is not null
where t.code = 'FVP1-VALENCIA-2026'
group by t.id;

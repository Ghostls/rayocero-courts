-- RAYOCERO COURTS · 002 · Inscripciones, cuadros, partidos
create table registrations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(encode(gen_random_bytes(4),'hex')),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  status regstatus_t not null default 'INICIADA',
  seed int check (seed is null or seed > 0),
  waitlisted_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create trigger trg_regs_touch before update on registrations for each row execute function touch_updated_at();

create table registration_players (
  registration_id uuid not null references registrations(id) on delete cascade,
  player_id uuid not null references players(id),
  category_id uuid not null references categories(id),
  confirmed boolean not null default false,
  primary key (registration_id, player_id)
);
-- Un jugador no puede estar dos veces en la misma categoría (con inscripción activa).
create unique index regplayers_one_per_category on registration_players(category_id, player_id);

create table draws (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references categories(id) on delete cascade,
  version int not null default 1,
  random_seed bigint not null,           -- sorteo reproducible
  mode text not null,
  entrants jsonb not null,                -- [{id, seed}]
  results jsonb not null default '{}',   -- matchId -> regId ganador (base de re-juego determinista)
  size int not null, byes int not null,
  phase text not null default 'MAIN',
  active boolean not null default true,
  created_by text, created_at timestamptz not null default now(),
  unique (category_id, version)
);
create unique index draws_one_active on draws(category_id, phase) where active;

create table matches (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  draw_id uuid not null references draws(id) on delete cascade,
  sport sport_t not null,
  number int not null,
  draw_kind draw_kind_t not null, round int not null, round_name text not null, idx int not null,
  slot_a uuid references registrations(id), slot_b uuid references registrations(id),
  base_a text, base_b text,
  winner uuid references registrations(id),
  winner_to jsonb, loser_to jsonb,
  status text not null default 'PENDING' check (status in ('PENDING','READY','BYE','DONE')),
  mstatus mstatus_t not null default 'PROGRAMADO',
  court_id uuid references courts(id),
  starts_at timestamptz, duration_min int not null, rest_min int not null,
  locked boolean not null default false,
  actual_start timestamptz, actual_end timestamptz,
  referee_id uuid references staff_members(id),
  sets jsonb not null default '[]', walkover jsonb,
  group_id text,
  version int not null default 1,         -- bloqueo optimista
  updated_at timestamptz not null default now(),
  unique (tournament_id, number)
);
create index matches_sched on matches(tournament_id, starts_at);
create trigger trg_matches_touch before update on matches for each row execute function touch_updated_at();

-- Regla dura R1: una cancha no puede tener dos partidos solapados (incluye relevo). Se aplica en BD.
-- ends_at se mantiene por trigger (timestamptz + interval no es IMMUTABLE, no admite columna generada).
alter table matches add column ends_at timestamptz;
create or replace function matches_set_end() returns trigger language plpgsql as $$
begin new.ends_at := case when new.starts_at is null then null else new.starts_at + make_interval(mins => new.duration_min) end; return new; end $$;
create trigger trg_matches_end before insert or update of starts_at, duration_min on matches for each row execute function matches_set_end();
alter table matches add constraint matches_court_no_overlap
  exclude using gist (court_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
  where (court_id is not null and starts_at is not null and mstatus not in ('CANCELADO'));

-- Excepciones aprobadas al validador (clave = tipo:ids ordenados)
create table schedule_exceptions (
  key text primary key, tournament_id uuid not null references tournaments(id) on delete cascade,
  match_ids uuid[] not null, reason text not null check (length(reason) >= 5), approved_by text not null, approved_at timestamptz not null default now()
);

create table match_incidents (
  id uuid primary key default gen_random_uuid(), tournament_id uuid not null references tournaments(id) on delete cascade,
  match_id uuid references matches(id), player_id uuid references players(id),
  kind text not null, detail text not null default '', by_actor text not null, at timestamptz not null default now()
);

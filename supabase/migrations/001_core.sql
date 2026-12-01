-- RAYOCERO COURTS · 001 · Núcleo: extensiones, enums, torneos, categorías, canchas, jugadores
-- Convenciones: dinero en centavos (bigint); tasa en micro (VES/USD × 1e6); tiempos en timestamptz (UTC);
-- cada torneo tiene su zona horaria (tournaments.tz) para mostrar horas locales.
create extension if not exists pgcrypto;
create extension if not exists btree_gist;
create extension if not exists pg_trgm;

create type sport_t        as enum ('PADEL','BEACH_TENNIS');
create type gender_t       as enum ('M','F','MIXTO');
create type format_t       as enum ('ELIMINACION','ELIMINACION_CONSOLACION','ROUND_ROBIN','GRUPOS_ELIMINATORIA');
create type tstatus_t      as enum ('BORRADOR','INSCRIPCIONES_ABIERTAS','INSCRIPCIONES_CERRADAS','SORTEO','PROGRAMADO','EN_CURSO','FINALIZADO','ARCHIVADO');
create type regstatus_t    as enum ('INICIADA','PENDIENTE_PAREJA','PENDIENTE_CONFIRMACION','CONFIRMADA_SIN_PAGO','PAGO_PARCIAL','PAGADA','LISTA_ESPERA','CANCELADA','RETIRADA');
create type role_t         as enum ('SUPERADMIN','DIRECTOR','ARBITRO_PRINCIPAL','ARBITRO_PADEL','ARBITRO_BT','MESA_TECNICA','CAJERO','KITS','RESULTADOS','JUGADOR','PUBLICO');
create type mstatus_t      as enum ('PROGRAMADO','LLAMADO','EN_CANCHA','EN_CURSO','FINALIZADO','VALIDADO','WALKOVER','RETIRADO','SUSPENDIDO','CANCELADO');
create type draw_kind_t    as enum ('MAIN','CONS','RR');
create type kit_rule_t     as enum ('SOLO_CHECKIN','CHECKIN_Y_ALGUN_PAGO','CHECKIN_Y_PAGO_TOTAL');

-- Utilidad: updated_at automático
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create table tournaments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text not null default '',
  venue text not null default '', address text not null default '', city text not null default '',
  tz text not null default 'America/Caracas',
  start_date date not null, end_date date not null,
  status tstatus_t not null default 'BORRADOR',
  reg_open_at timestamptz, reg_close_at timestamptz, partner_change_deadline timestamptz,
  max_total_pairs int check (max_total_pairs is null or max_total_pairs > 0),
  contact_phone text not null default '', rules text not null default '', refund_policy text not null default '',
  allow_pay_on_site boolean not null default true,
  sports sport_t[] not null default '{PADEL,BEACH_TENNIS}',
  kit_rule kit_rule_t not null default 'CHECKIN_Y_PAGO_TOTAL',
  schedule_published boolean not null default false,
  schedule_version int not null default 0,
  demo boolean not null default false,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create trigger trg_tournaments_touch before update on tournaments for each row execute function touch_updated_at();

-- Jornadas (ventanas diarias de juego)
create table tournament_days (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  day date not null, opens time not null, closes time not null,   -- closes = 24:00 se guarda como 23:59:59.999 (ver app)
  unique (tournament_id, day)
);

create table rulesets (
  id text primary key, name text not null, sport sport_t not null,
  sets_to_win int not null check (sets_to_win in (1,2,3)), games_per_set int not null check (games_per_set between 4 and 9),
  tiebreak_at int, tiebreak_to int not null default 7, decider text not null default 'SET' check (decider in ('SET','MATCH_TIEBREAK')),
  advantage text not null default 'AD' check (advantage in ('AD','GOLDEN')),
  editable boolean not null default true,
  note text not null default 'Valores por defecto editables: verificar contra reglamento FIP/ITF vigente'
);

create table categories (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  name text not null, sport sport_t not null, gender gender_t not null, level text not null default '',
  min_age int, max_age int,
  format format_t not null default 'ELIMINACION',
  min_pairs int not null default 4 check (min_pairs >= 2), max_pairs int not null default 16 check (max_pairs >= min_pairs),
  price_usd_cents bigint not null default 0 check (price_usd_cents >= 0),
  consolation boolean not null default false,
  match_minutes int not null default 60 check (match_minutes between 15 and 240),
  rest_min int not null default 45 check (rest_min >= 0),
  ruleset_id text not null references rulesets(id),
  color text not null default '#C6F135',
  seeds_count int not null default 0 check (seeds_count >= 0),
  ranking_points boolean not null default true,
  priority int not null default 99,
  groups_count int,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tournament_id, name, sport, gender)
);
create trigger trg_categories_touch before update on categories for each row execute function touch_updated_at();

create table courts (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  code text not null, name text not null, sport sport_t not null,
  lights boolean not null default false, changeover_min int not null default 5 check (changeover_min >= 0),
  closed_dates date[] not null default '{}',
  unique (tournament_id, code)
);
create table court_blocks (
  id uuid primary key default gen_random_uuid(),
  court_id uuid not null references courts(id) on delete cascade,
  during tstzrange not null, reason text not null default '',
  exclude using gist (court_id with =, during with &&)
);

-- Jugadores: identidad única por documento (normalizado) para evitar duplicados entre categorías.
create table players (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default encode(gen_random_bytes(5),'hex'),   -- QR personal
  auth_user_id uuid unique,
  first_name text not null, last_name text not null,
  doc_id text, doc_norm text generated always as (nullif(upper(regexp_replace(coalesce(doc_id,''),'[^0-9A-Za-z]','','g')),'')) stored,
  birth_date date, phone text, phone_norm text, email text, city text,
  gender char(1) check (gender in ('M','F')),
  whatsapp_consent boolean not null default false,
  looking_for_partner boolean not null default false,
  rating numeric(7,2) not null default 1000,
  demo boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index players_doc_uniq on players(doc_norm) where doc_norm is not null;
create index players_name_trgm on players using gin ((first_name || ' ' || last_name) gin_trgm_ops);
create trigger trg_players_touch before update on players for each row execute function touch_updated_at();

create table staff_members (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null,
  tournament_id uuid references tournaments(id) on delete cascade,   -- null = global
  role role_t not null, display_name text not null,
  created_at timestamptz not null default now(),
  unique (auth_user_id, tournament_id, role)
);

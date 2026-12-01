begin;
set local search_path = public, extensions;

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
-- RAYOCERO COURTS · 003 · RAYOCERO PAY, tasas, caja, check-in, kits, notificaciones, auditoría, ranking
create type pay_method_t as enum ('PAGO_MOVIL','TRANSFERENCIA','EFECTIVO_VES','EFECTIVO_USD','ZELLE','POS','QR','NFC','SALDO_FAVOR');
create type pay_status_t as enum ('REPORTADO','CONFIRMADO','RECHAZADO','REEMBOLSADO');

create table exchange_rates (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(), rate_micro bigint not null check (rate_micro > 0), source text not null, by_actor text not null
);
create index exchange_rates_at on exchange_rates(at desc);

create table payout_settings (tournament_id uuid primary key references tournaments(id) on delete cascade, bank text, phone text, doc_id text, holder text, note text);

create table charges (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  registration_id uuid not null references registrations(id) on delete cascade,
  player_id uuid references players(id),
  concept text not null, amount_usd_cents bigint not null check (amount_usd_cents >= 0),
  created_at timestamptz not null default now()
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  payer_player_id uuid references players(id),
  method pay_method_t not null,
  amount_minor bigint not null check (amount_minor > 0),       -- en la moneda del método (VES o USD) en centavos
  currency char(3) not null check (currency in ('VES','USD')),
  rate_micro bigint not null check (rate_micro > 0),            -- tasa HISTÓRICA congelada al registrar
  usd_equiv_cents bigint not null check (usd_equiv_cents >= 0),
  reference text, reference_norm text,
  idempotency_key text unique,
  status pay_status_t not null default 'REPORTADO',
  operator text not null, confirmed_by text, confirmed_at timestamptz,
  refund_of uuid references payments(id),
  created_at timestamptz not null default now()
);
-- Una referencia bancaria no puede acreditarse dos veces (por método, torneo y referencia normalizada)
create unique index payments_ref_uniq on payments(tournament_id, method, reference_norm)
  where reference_norm is not null and status in ('REPORTADO','CONFIRMADO');

create table payment_allocations (
  payment_id uuid not null references payments(id) on delete cascade,
  charge_id uuid not null references charges(id),
  usd_cents bigint not null check (usd_cents > 0),
  primary key (payment_id, charge_id)
);

create table cash_closures (
  id uuid primary key default gen_random_uuid(), tournament_id uuid not null references tournaments(id) on delete cascade,
  operator text not null, period tstzrange not null,
  expected_usd_cents bigint not null, counted_usd_cents bigint not null, diff_usd_cents bigint generated always as (counted_usd_cents - expected_usd_cents) stored,
  by_method jsonb not null default '{}', note text not null default '', closed_at timestamptz not null default now()
);

create table check_ins (
  id uuid primary key default gen_random_uuid(), tournament_id uuid not null references tournaments(id) on delete cascade,
  player_id uuid not null references players(id), at timestamptz not null default now(), by_actor text not null,
  unique (tournament_id, player_id)
);

create table kit_stock (tournament_id uuid primary key references tournaments(id) on delete cascade, name text not null default 'Welcome kit', items text[] not null default '{}', initial int not null default 0 check (initial >= 0));
create table kit_adjustments (id uuid primary key default gen_random_uuid(), tournament_id uuid not null references tournaments(id) on delete cascade, delta int not null, reason text not null, by_actor text not null, at timestamptz not null default now());
create table kit_deliveries (
  id uuid primary key default gen_random_uuid(), tournament_id uuid not null references tournaments(id) on delete cascade,
  player_id uuid not null references players(id), by_actor text not null, note text not null default '', at timestamptz not null default now(),
  reversed_at timestamptz, reversed_by text
);
-- Un kit por persona y torneo (aunque juegue 3 categorías); reversible sólo con auditoría.
create unique index kit_one_per_player on kit_deliveries(tournament_id, player_id) where reversed_at is null;

create table notification_outbox (
  id uuid primary key default gen_random_uuid(), key text not null unique,    -- deduplicación
  tournament_id uuid not null references tournaments(id) on delete cascade, player_id uuid not null references players(id),
  match_id uuid references matches(id),
  kind text not null, body text not null,
  status text not null default 'QUEUED' check (status in ('QUEUED','SENDING','SENT','DELIVERED','READ','FAILED','SKIPPED_NO_CONSENT')),
  attempts int not null default 0, next_attempt_at timestamptz not null default now(), provider_message_id text, last_error text,
  created_at timestamptz not null default now()
);
create index outbox_pending on notification_outbox(next_attempt_at) where status in ('QUEUED','FAILED');

create table audit_log (
  id bigint generated always as identity primary key, at timestamptz not null default now(),
  tournament_id uuid, role role_t, actor text not null, action text not null, entity text not null, entity_id text not null, detail text not null default ''
);
create index audit_entity on audit_log(entity, entity_id);
-- Auditoría inmutable
create or replace function audit_immutable() returns trigger language plpgsql as $$ begin raise exception 'audit_log es inmutable'; end $$;
create trigger trg_audit_no_update before update or delete on audit_log for each row execute function audit_immutable();

create table ranking_events (
  id uuid primary key default gen_random_uuid(), player_id uuid not null references players(id), tournament_id uuid not null references tournaments(id),
  category_id uuid not null references categories(id), sport sport_t not null, placement text not null, points int not null default 0,
  elo_before numeric(7,2), elo_after numeric(7,2), at timestamptz not null default now(),
  unique (player_id, category_id)
);
-- RAYOCERO COURTS · 004 · Seguridad: RLS por rol y por torneo (aislamiento entre torneos)
create or replace function app_has_role(t uuid, roles role_t[]) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from staff_members s where s.auth_user_id = auth.uid() and s.role = any(roles) and (s.tournament_id is null or s.tournament_id = t))
$$;
create or replace function app_player_id() returns uuid language sql stable security definer set search_path = public as $$
  select id from players where auth_user_id = auth.uid()
$$;

do $$ declare t text; begin
  foreach t in array array['tournaments','tournament_days','rulesets','categories','courts','court_blocks','players','staff_members','registrations','registration_players','draws','matches','schedule_exceptions','match_incidents','exchange_rates','payout_settings','charges','payments','payment_allocations','cash_closures','check_ins','kit_stock','kit_adjustments','kit_deliveries','notification_outbox','audit_log','ranking_events']
  loop execute format('alter table %I enable row level security', t); end loop;
end $$;

-- Lectura pública de lo publicado (sin datos personales sensibles: vistas públicas abajo)
create policy pub_tournaments on tournaments for select using (status <> 'BORRADOR' or app_has_role(id, '{SUPERADMIN,DIRECTOR}'));
create policy pub_days on tournament_days for select using (true);
create policy pub_rulesets on rulesets for select using (true);
create policy pub_categories on categories for select using (true);
create policy pub_courts on courts for select using (true);
create policy pub_matches on matches for select using (exists (select 1 from tournaments t where t.id = tournament_id and t.schedule_published) or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,ARBITRO_BT,MESA_TECNICA,RESULTADOS}'));
create policy pub_draws on draws for select using (true);
create policy pub_ranking on ranking_events for select using (true);
create policy pub_rates on exchange_rates for select using (true);

-- Escritura sólo staff autorizado (cada rol): la lógica fina vive en RPC security definer
create policy adm_tournaments_w on tournaments for all using (app_has_role(id,'{SUPERADMIN,DIRECTOR}')) with check (app_has_role(id,'{SUPERADMIN,DIRECTOR}'));
create policy adm_categories_w on categories for all using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}')) with check (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy adm_courts_w on courts for all using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}')) with check (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy staff_matches_w on matches for update using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL}'));

-- Jugadores: cada quien ve lo suyo; staff ve su torneo
create policy player_self on players for select using (id = app_player_id() or app_has_role(null,'{SUPERADMIN}') or exists (select 1 from registration_players rp join registrations r on r.id = rp.registration_id where rp.player_id = players.id and app_has_role(r.tournament_id,'{DIRECTOR,MESA_TECNICA,CAJERO,KITS}')));
create policy player_self_u on players for update using (id = app_player_id());
create policy regs_read on registrations for select using (exists (select 1 from registration_players rp where rp.registration_id = registrations.id and rp.player_id = app_player_id()) or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,MESA_TECNICA,CAJERO,KITS}'));
create policy regp_read on registration_players for select using (player_id = app_player_id() or app_has_role(null,'{SUPERADMIN}') or exists (select 1 from registrations r where r.id = registration_id and app_has_role(r.tournament_id,'{DIRECTOR,MESA_TECNICA,CAJERO,KITS}')));

-- Dinero: sólo caja/dirección; el jugador ve sus propios cargos y pagos
create policy charges_read on charges for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO,MESA_TECNICA}'));
create policy payments_read on payments for select using (payer_player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO}'));
create policy alloc_read on payment_allocations for select using (exists (select 1 from payments p where p.id = payment_id and (p.payer_player_id = app_player_id() or app_has_role(p.tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO}'))));
create policy cash_read on cash_closures for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,CAJERO}'));
create policy payout_read on payout_settings for select using (true);
create policy checkin_read on check_ins for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,MESA_TECNICA,KITS}'));
create policy kit_read on kit_deliveries for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,MESA_TECNICA,KITS}'));
create policy kitstock_read on kit_stock for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,KITS}'));
create policy kitadj_read on kit_adjustments for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,KITS}'));
create policy outbox_read on notification_outbox for select using (player_id = app_player_id() or app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy audit_read on audit_log for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR}'));
create policy inc_read on match_incidents for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,ARBITRO_BT,MESA_TECNICA}'));
create policy exc_read on schedule_exceptions for select using (app_has_role(tournament_id,'{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL}'));
create policy staff_read on staff_members for select using (auth_user_id = auth.uid() or app_has_role(tournament_id,'{SUPERADMIN}'));
create policy bl_read on court_blocks for select using (true);

-- Vista pública sin datos personales (nombre corto, sin documento/teléfono)
create or replace view public_players as
  select id, first_name, left(last_name, 1) || '.' as last_initial, rating from players;
grant select on public_players to anon, authenticated;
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
-- RAYOCERO COURTS · 006 · Rulesets por defecto (EDITABLES; verificar contra reglamento FIP/ITF vigente)
insert into rulesets(id,name,sport,sets_to_win,games_per_set,tiebreak_at,tiebreak_to,decider,advantage) values
 ('padel-bo3','Pádel · mejor de 3 sets','PADEL',2,6,6,7,'SET','AD'),
 ('padel-bo3-mtb','Pádel · 2 sets + súper tie-break a 10','PADEL',2,6,6,7,'MATCH_TIEBREAK','GOLDEN'),
 ('padel-set9','Pádel · 1 set a 9 games','PADEL',1,9,8,7,'SET','AD'),
 ('bt-bo3','Beach tennis · mejor de 3 sets (a 6)','BEACH_TENNIS',2,6,6,7,'SET','GOLDEN'),
 ('bt-set9','Beach tennis · 1 set a 9','BEACH_TENNIS',1,9,8,7,'SET','GOLDEN'),
 ('bt-bo3-mtb','Beach tennis · 2 sets + súper tie-break a 10','BEACH_TENNIS',2,6,6,7,'MATCH_TIEBREAK','GOLDEN')
on conflict (id) do nothing;
-- Rayocero Courts. Acceso inicial para un proyecto dedicado al piloto.
set local search_path = public, extensions;

-- Los auxiliares evalúan al usuario de la sesión y evitan la recursión entre políticas.
create or replace function public.app_owns_registration(p_registration uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.registration_players rp
    where rp.registration_id = p_registration and rp.player_id = public.app_player_id()
  );
$$;

create or replace function public.app_staff_reads_registration(p_registration uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.registrations r
    where r.id = p_registration
      and public.app_has_role(r.tournament_id, '{SUPERADMIN,DIRECTOR,MESA_TECNICA,CAJERO,KITS}')
  );
$$;

drop policy regs_read on public.registrations;
create policy regs_read on public.registrations for select to authenticated using (
  public.app_owns_registration(id)
  or public.app_has_role(tournament_id, '{SUPERADMIN,DIRECTOR,MESA_TECNICA,CAJERO,KITS}')
);

drop policy regp_read on public.registration_players;
create policy regp_read on public.registration_players for select to authenticated using (
  player_id = public.app_player_id()
  or public.app_staff_reads_registration(registration_id)
);

drop policy pub_draws on public.draws;
create policy draws_staff_read on public.draws for select to authenticated using (
  exists (
    select 1 from public.categories c where c.id = category_id
    and public.app_has_role(c.tournament_id, case c.sport
      when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL}'::public.role_t[]
      else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT}'::public.role_t[] end)
  )
);

drop policy pub_matches on public.matches;
create policy matches_read on public.matches for select using (
  exists (
    select 1 from public.tournaments t
    where t.id = tournament_id and t.status <> 'BORRADOR' and t.schedule_published
  )
  or public.app_has_role(tournament_id, case sport
    when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,MESA_TECNICA,RESULTADOS}'::public.role_t[]
    else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT,MESA_TECNICA,RESULTADOS}'::public.role_t[] end)
);

-- Los árbitros y resultados necesitan sus torneos privados y sus categorías.
drop policy pub_tournaments on public.tournaments;
create policy tournaments_read on public.tournaments for select using (
  status <> 'BORRADOR'
  or public.app_has_role(id, '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,ARBITRO_BT,MESA_TECNICA,CAJERO,KITS,RESULTADOS}')
);

drop policy pub_days on public.tournament_days;
create policy days_read on public.tournament_days for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)
);

drop policy pub_categories on public.categories;
create policy categories_read on public.categories for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)
);

drop policy pub_courts on public.courts;
create policy courts_read on public.courts for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id)
);

drop policy pub_ranking on public.ranking_events;
create policy ranking_read on public.ranking_events for select using (
  exists (select 1 from public.tournaments t where t.id = tournament_id and t.status = 'FINALIZADO')
  or public.app_has_role(tournament_id, '{SUPERADMIN,DIRECTOR}')
);

drop policy payout_read on public.payout_settings;
create policy payout_read on public.payout_settings for select to authenticated using (
  public.app_has_role(tournament_id, '{SUPERADMIN,DIRECTOR,CAJERO}')
  or exists (
    select 1 from public.registrations r
    where r.tournament_id = payout_settings.tournament_id and public.app_owns_registration(r.id)
  )
);

-- Limita la proyección de jugadores a competidores publicados.
create or replace view public.public_players as
  select p.id, p.first_name, left(p.last_name, 1) || '.' as last_initial, p.rating
  from public.players p
  where exists (
    select 1 from public.registration_players rp
    join public.registrations r on r.id = rp.registration_id
    join public.tournaments t on t.id = r.tournament_id
    where rp.player_id = p.id and t.status <> 'BORRADOR' and t.schedule_published
      and r.status in ('CONFIRMADA_SIN_PAGO','PAGO_PARCIAL','PAGADA')
  );

-- Revocaciones explícitas por objeto, sin afectar tablas ajenas a Courts.
revoke all on public.tournaments, public.tournament_days, public.rulesets, public.categories,
  public.courts, public.court_blocks, public.players, public.staff_members, public.registrations,
  public.registration_players, public.draws, public.matches, public.schedule_exceptions,
  public.match_incidents, public.exchange_rates, public.payout_settings, public.charges,
  public.payments, public.payment_allocations, public.cash_closures, public.check_ins,
  public.kit_stock, public.kit_adjustments, public.kit_deliveries, public.notification_outbox,
  public.audit_log, public.ranking_events, public.public_players from public, anon, authenticated;

grant select on public.tournaments, public.tournament_days, public.rulesets, public.categories,
  public.courts, public.public_players to anon, authenticated;
grant select (id, tournament_id, category_id, sport, number, round_name, slot_a, slot_b,
  winner, status, mstatus, court_id, starts_at, ends_at, sets) on public.matches to anon;

grant select on public.players, public.staff_members, public.registrations, public.registration_players,
  public.draws, public.matches, public.ranking_events, public.exchange_rates, public.payout_settings,
  public.charges, public.payments, public.payment_allocations, public.cash_closures,
  public.check_ins, public.kit_stock, public.kit_adjustments, public.kit_deliveries
to authenticated;

grant select on public.players to service_role;
grant select, update on public.notification_outbox to service_role;

revoke execute on function public.log_audit(uuid,text,text,text,text), public.rpc_claim_outbox(integer),
  public.rpc_report_payment(uuid,uuid,public.pay_method_t,bigint,text,text,uuid[]),
  public.rpc_confirm_payment(uuid,uuid[]), public.rpc_deliver_kit(uuid,uuid,text),
  public.rpc_record_result(uuid,jsonb,integer), public.app_owns_registration(uuid),
  public.app_staff_reads_registration(uuid), public.app_has_role(uuid,public.role_t[]),
  public.app_player_id()
from public, anon, authenticated;

grant execute on function public.rpc_claim_outbox(integer) to service_role;
grant execute on function public.app_has_role(uuid,public.role_t[]) to anon, authenticated;
grant execute on function public.app_player_id(), public.app_owns_registration(uuid),
  public.app_staff_reads_registration(uuid), public.rpc_deliver_kit(uuid,uuid,text)
to authenticated;

-- Los RPC de caja y resultados se habilitarán al completar su validación de negocio.
commit;

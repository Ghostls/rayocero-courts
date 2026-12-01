-- RAYOCERO COURTS · 003 · RAYOCERO PAY, tasas, caja, check-in, kits, notificaciones, auditoría, ranking
create type pay_method_t as enum ('PAGO_MOVIL','TRANSFERENCIA','EFECTIVO_VES','EFECTIVO_USD','ZELLE','OTRO','POS','QR','NFC','SALDO_FAVOR');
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

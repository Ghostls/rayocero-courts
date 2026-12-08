begin;

-- Same import structure as the Valencia calendar. Older databases can use
-- this migration before importing any group fixtures.
create table if not exists public.valencia_xporty_group_rows (
  source_key text primary key,
  match_id uuid not null unique references public.matches(id) on delete restrict,
  source_row int not null,
  source_when timestamptz not null,
  source_court uuid not null references public.courts(id),
  home_label text not null,
  away_label text not null
);
alter table public.valencia_xporty_group_rows enable row level security;
revoke all on public.valencia_xporty_group_rows from public, anon, authenticated;

create or replace function public.courts_match_display(
  p_tournament uuid, p_ids uuid[] default null, p_category uuid default null
)
returns table(
  id uuid, draw_id uuid, category_id uuid, number int, round_name text,
  round int, idx int, draw_kind text, status text, mstatus text,
  court_id uuid, starts_at timestamptz, sets jsonb,
  home_label text, away_label text, home_unlinked boolean, away_unlinked boolean,
  winner_side text, next_match_id text
)
language sql stable security definer set search_path = ''
as $$
  select
    m.id, m.draw_id, m.category_id, m.number, m.round_name,
    m.round, m.idx, m.draw_kind::text, m.status, m.mstatus::text,
    m.court_id, m.starts_at, m.sets,
    coalesce(a.label, src.home_label, case when m.base_a = 'BYE' then 'Pase directo' end),
    coalesce(b.label, src.away_label, case when m.base_b = 'BYE' then 'Pase directo' end),
    m.slot_a is null and src.home_label is not null,
    m.slot_b is null and src.away_label is not null,
    case when m.winner = m.slot_a then 'a' when m.winner = m.slot_b then 'b' end,
    m.winner_to->>'matchId'
  from public.matches m
  join public.draws d on d.id = m.draw_id and d.active
  left join public.valencia_xporty_group_rows src on src.match_id = m.id
  left join lateral (
    select string_agg(concat_ws(' ',p.first_name,nullif(p.last_name,'')), ' / ' order by p.first_name,p.last_name,p.id) as label
    from public.registration_players rp join public.players p on p.id = rp.player_id
    where rp.registration_id = m.slot_a and rp.category_id = m.category_id
  ) a on true
  left join lateral (
    select string_agg(concat_ws(' ',p.first_name,nullif(p.last_name,'')), ' / ' order by p.first_name,p.last_name,p.id) as label
    from public.registration_players rp join public.players p on p.id = rp.player_id
    where rp.registration_id = m.slot_b and rp.category_id = m.category_id
  ) b on true
  where auth.uid() is not null
    and m.tournament_id = p_tournament
    and m.mstatus <> 'CANCELADO'
    and (p_category is not null or p_ids is not null)
    and (p_category is null or m.category_id = p_category)
    and (p_ids is null or (cardinality(p_ids) <= 50 and m.id = any(p_ids)))
    and public.app_has_role(m.tournament_id, case m.sport
      when 'PADEL' then '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_PADEL,RESULTADOS}'::public.role_t[]
      else '{SUPERADMIN,DIRECTOR,ARBITRO_PRINCIPAL,ARBITRO_BT,RESULTADOS}'::public.role_t[] end)
  order by m.round,m.idx,m.number;
$$;

revoke execute on function public.courts_match_display(uuid,uuid[],uuid) from public, anon, authenticated;
grant execute on function public.courts_match_display(uuid,uuid[],uuid) to authenticated;
commit;

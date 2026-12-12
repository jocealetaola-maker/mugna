-- Stock counts: one row per count (weekly key items, or the full monthly count).
-- Additive only: a new table, nothing else changes. Same café rule as ingredients.
create table if not exists public.stock_counts (
  id           uuid primary key default gen_random_uuid(),
  cafe_id      uuid not null default public.buhat_default_cafe(),
  count_date   date not null,
  kind         text not null check (kind in ('weekly','full')),
  counted_by   text,
  note         text,
  lines        jsonb not null default '[]'::jsonb,  -- [{ingredient_id,name,unit,expected,counted,diff,cost_per_unit,value_diff,reason}]
  items_counted integer not null default 0,
  items_off    integer not null default 0,
  value_diff   numeric(12,2) not null default 0,
  books_txn    uuid,
  books_matched_at timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists stock_counts_cafe_date on public.stock_counts (cafe_id, count_date desc);
alter table public.stock_counts enable row level security;
drop policy if exists "buhat café rows" on public.stock_counts;
create policy "buhat café rows" on public.stock_counts for all to anon, authenticated
  using (cafe_id = (select public.current_cafe_id()))
  with check (cafe_id = (select public.current_cafe_id()));
grant select, insert, update, delete on public.stock_counts to anon, authenticated;

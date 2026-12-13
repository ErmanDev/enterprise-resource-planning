-- =====================================================================
-- Profit smoke test: product costs, profit per branch and per product.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/profit_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
--
-- Seeded: raw balut and penoy cost ₱9.6277 (BAT-0004: ₱4,525 over 470
-- good); cooking turned 120 raw into 116 cooked at ₱0.40 a piece, so cooked
-- balut costs ₱9.6277 × 120 / 116 + ₱0.40 = ₱10.3597.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as finsup from auth.users where email = 'finance.supervisor@demo.local' \gset
select id as prodsup from auth.users where email = 'production.supervisor@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
create function pg_temp.row(n text) returns record language sql as $$
  select (line, revenue, goods_cost, stock_lost, gross_profit, expenses, profit) from core.branch_profit(pg_temp.today() - 30, pg_temp.today()) where name = n
$$;
grant execute on all functions in schema pg_temp to authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  r record;
  p record;
begin
  if (select unit_cost from core.unit_costs(pg_temp.today()) where product_name = 'Cooked balut') <> 10.3597 then
    raise exception 'FAIL: cooked balut costs ₱10.3597; got %', (select unit_cost from core.unit_costs(pg_temp.today()) where product_name = 'Cooked balut');
  end if;

  -- Valencia: ₱164 of sales less ₱18 refunded; 5 cooked + 2 penoy sold (one more penoy came back damaged: its cost stays);
  -- 3 cooked + 1 penoy damaged and 2 cooked short at the count = 5 × 10.3597 + 9.6277 lost
  select * into r from core.branch_profit(pg_temp.today() - 30, pg_temp.today()) where name = 'Valencia';
  if (r.revenue, r.goods_cost, r.stock_lost, r.expenses) is distinct from (146.00, 80.68, 61.43, 0::numeric) or r.gross_profit <> 146 - 80.68 - 61.43 then
    raise exception 'FAIL: Valencia ₱146 − ₱80.68 goods − ₱61.43 lost = ₱3.89; got %', r;
  end if;
  select * into r from core.branch_profit(pg_temp.today() - 30, pg_temp.today()) where name = 'Kalilangan';
  if (r.revenue, r.goods_cost, r.stock_lost) is distinct from (644.00, 336.01, 10.36) then
    raise exception 'FAIL: Kalilangan kiosk ₱644: 25 cooked × ₱10.3597 + 8 penoy × ₱9.6277 = ₱336.01, 1 cooked damaged = ₱10.36; got %', r;
  end if;
  select * into r from core.branch_profit(pg_temp.today() - 30, pg_temp.today()) where line = 'wholesale';
  if (r.revenue, r.goods_cost, r.expenses, r.profit) is distinct from (1620.00, 1155.32, 36.00, 428.68) then
    raise exception 'FAIL: wholesale ₱1,560 + ₱60 fee − ₱1,155.32 − ₱36 delivery = ₱428.68; got %', r;
  end if;
  select * into r from core.branch_profit(pg_temp.today() - 30, pg_temp.today()) where line = 'head_office';
  if (r.expenses, r.profit) is distinct from (3250.00, -3250.00) then
    raise exception 'FAIL: head office carries the ₱3,250 electricity; got %', r;
  end if;

  select * into p from core.product_profit(pg_temp.today() - 30, pg_temp.today()) where product_name = 'Penoy' and channel = 'store';
  if (p.units, p.revenue, p.goods_cost) is distinct from (2, 36.00, 28.88) then
    raise exception 'FAIL: penoy at the store: 3 sold, 1 back damaged = 2 units, ₱36, cost of 3 = ₱28.88; got %', p;
  end if;
  select * into p from core.product_profit(pg_temp.today() - 30, pg_temp.today()) where product_name = 'Raw balut' and channel = 'wholesale';
  if (p.units, p.revenue, p.gross_profit) is distinct from (120, 1560.00, 404.68) then
    raise exception 'FAIL: raw balut wholesale 120 units, ₱1,560, ₱404.68 gross; got %', p;
  end if;
  if exists (select 1 from core.product_profit(pg_temp.today() - 30, pg_temp.today()) where channel not in ('store', 'outlets', 'wholesale')) then
    raise exception 'FAIL: three channels only';
  end if;
end $$;
reset role;

-- Approving Valencia's firewood lands on Valencia
select set_config('request.jwt.claims', json_build_object('sub', :'finsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare r record;
begin
  perform core.decide_expense((select id from core.expenses where description = 'Firewood for the cooking pot'), true);
end $$;
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
do $$
declare r record;
begin
  select * into r from core.branch_profit(pg_temp.today() - 30, pg_temp.today()) where name = 'Valencia';
  if (r.expenses, r.profit) is distinct from (450.00, 146 - 80.68 - 61.43 - 450) then
    raise exception 'FAIL: Valencia''s ₱450 firewood comes off its profit; got %', r;
  end if;
  -- A month with nothing in it
  if exists (select 1 from core.branch_profit(pg_temp.today() - 400, pg_temp.today() - 370) where revenue <> 0 or expenses <> 0) then
    raise exception 'FAIL: a quiet month shows zeros';
  end if;
end $$;
reset role;

-- Who sees profit
select set_config('request.jwt.claims', json_build_object('sub', :'prodsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.branch_profit(pg_temp.today() - 30, pg_temp.today())) or exists (select 1 from core.product_profit(pg_temp.today() - 30, pg_temp.today()))
     or exists (select 1 from core.unit_costs(pg_temp.today()) where unit_cost is not null) then
    raise exception 'FAIL: the production supervisor sees no costs or profit';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.branch_profit(pg_temp.today() - 30, pg_temp.today())) then
    raise exception 'FAIL: a branch manager doesn''t see profit';
  end if;
  if not pg_temp.refused('select * from core.sales_with_cost(pg_temp.today(), pg_temp.today())') then
    raise exception 'FAIL: the internal sales list isn''t callable';
  end if;
end $$;
reset role;

\echo ALL PROFIT SMOKE CHECKS PASSED
rollback;

-- =====================================================================
-- Products and prices smoke test. Run against the seeded local DB
-- (npx supabase db reset && pnpm seed:demo), as the demo CEO and manager:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/products_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo from auth.users where email = 'ceo@demo.local' \gset
select id as mgr from auth.users where email = 'valencia.manager@demo.local' \gset
select id as valencia from core.branches where name = 'Valencia' \gset
select set_config('test.valencia', :'valencia', false);
select (core.manila_now())::date as today \gset
select set_config('test.today', :'today', false);

-- 1. CEO adds a product and sets prices
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;

insert into core.products (name, category, unit) values ('Test balut', 'cooked_balut', 'piece')
returning id as prd, ref_no as prd_ref \gset
\echo Product created: :prd_ref
select set_config('test.prd', :'prd', false);

do $$ begin
  insert into core.products (name, category) values ('  test BALUT ', 'penoy');
  raise exception 'FAIL: duplicate product name (case/space-insensitive) should be refused';
exception when unique_violation then null;
end $$;

select core.set_price(:'prd', 'retail', 20, :'today');
select core.set_price(:'prd', 'retail', 19, :'today', null, 'typo fix, same day');   -- same day: last entered wins
select core.set_price(:'prd', 'retail', 22, (:'today'::date + 7));                  -- scheduled
select core.set_price(:'prd', 'retail', 18, :'today', :'valencia', 'Valencia promo');
select core.set_price(:'prd', 'wholesale', 15.555, :'today');

do $$
declare
  prd uuid := current_setting('test.prd')::uuid;
  val uuid := current_setting('test.valencia')::uuid;
  d   date := current_setting('test.today')::date;
begin
  if core.price_on(prd, 'retail', null, d) <> 19 then raise exception 'FAIL: same-day correction should win'; end if;
  if core.price_on(prd, 'retail', null, d + 7) <> 22 then raise exception 'FAIL: scheduled price should apply from its date'; end if;
  if core.price_on(prd, 'retail', null, d - 1) is not null then raise exception 'FAIL: no price before the first one'; end if;
  if core.price_on(prd, 'retail', val, d) <> 18 then raise exception 'FAIL: branch price should beat company-wide'; end if;
  if core.price_on(prd, 'wholesale', val, d) <> 15.56 then raise exception 'FAIL: wholesale falls back to company-wide, rounded'; end if;
  if (select retail_price from core.v_products where id = prd) <> 19 then raise exception 'FAIL: v_products current retail'; end if;
  if (select next_change_on from core.v_products where id = prd) <> d + 7 then raise exception 'FAIL: v_products next change'; end if;
  if (select count(*) from core.v_product_prices where product_id = prd and state = 'current') <> 3 then
    raise exception 'FAIL: one current price per channel/branch (retail all, retail Valencia, wholesale)';
  end if;
  if (select state from core.v_product_prices where product_id = prd and price = 20) <> 'replaced' then
    raise exception 'FAIL: the corrected price should show as replaced';
  end if;
end $$;

-- 2. Refusals: the past, negative prices, edits and deletes of history
do $$
declare prd uuid := current_setting('test.prd')::uuid;
begin
  begin
    perform core.set_price(prd, 'retail', 25, current_setting('test.today')::date - 1);
    raise exception 'FAIL: backdated price should be refused';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  begin
    perform core.set_price(prd, 'retail', -1, current_setting('test.today')::date);
    raise exception 'FAIL: negative price should be refused';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  begin
    update core.product_prices set price = 1 where product_id = prd;
    raise exception 'FAIL: prices must not be editable';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from core.product_prices where product_id = prd;
    raise exception 'FAIL: prices must not be deletable';
  exception when insufficient_privilege then null;
  end;
  begin
    update core.products set category = 'penoy' where id = prd;
    raise exception 'FAIL: category must not change after creation';
  exception when insufficient_privilege then null;
  end;
end $$;

update core.products set is_active = false where id = :'prd';
do $$ begin
  perform core.set_price(current_setting('test.prd')::uuid, 'retail', 30, current_setting('test.today')::date);
  raise exception 'FAIL: inactive product should not get prices';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;
update core.products set is_active = true where id = :'prd';
reset role;

-- 3. Branch manager: can read prices, cannot add products or set prices
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select retail_price from core.v_products where id = current_setting('test.prd')::uuid) <> 19 then
    raise exception 'FAIL: staff should see current prices';
  end if;
  begin
    perform core.set_price(current_setting('test.prd')::uuid, 'retail', 1, current_setting('test.today')::date, current_setting('test.valencia')::uuid);
    raise exception 'FAIL: branch manager should not set prices';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  begin
    insert into core.products (name, category) values ('Manager product', 'other');
    raise exception 'FAIL: branch manager should not add products';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 4. Every price change is in the audit log
do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'product_prices'
        and record_id in (select id::text from core.product_prices where product_id = current_setting('test.prd')::uuid)) <> 5 then
    raise exception 'FAIL: each price change should be audited';
  end if;
end $$;

\echo ALL PRODUCTS SMOKE CHECKS PASSED
rollback;

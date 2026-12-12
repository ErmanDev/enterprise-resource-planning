-- =====================================================================
-- Production output smoke test: final candling, recovery rate, cooking losses.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/production_output_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as prodstaff from auth.users where email = 'production.staff@demo.local' \gset
select id as cook      from auth.users where email = 'cooking.staff@demo.local' \gset
select id as whsup     from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as b1        from core.incubation_batches where ref_no = 'BAT-0001' \gset
select id as b2        from core.incubation_batches where ref_no = 'BAT-0002' \gset
select id as prodarea  from core.inventory_locations where name = 'Production area' \gset
select id as cookarea  from core.inventory_locations where name = 'Cooking area' \gset
select id as valstore  from core.inventory_locations where name = 'Valencia store' \gset
select set_config('test.b1', :'b1', false), set_config('test.b2', :'b2', false), set_config('test.prodarea', :'prodarea', false),
       set_config('test.cookarea', :'cookarea', false), set_config('test.valstore', :'valstore', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.qty(loc text, product text) returns integer language sql security definer as $$
  select coalesce((select b.qty from core.stock_balances b join core.products p on p.id = b.product_id
                   where b.location_id = current_setting(loc)::uuid and p.name = product), 0)
$$;
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Final candling of BAT-0001 (1000 loaded; first candling: 903 balut, 85 penoy, 12 rejected)
select set_config('request.jwt.claims', json_build_object('sub', :'prodstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  raw0 integer := pg_temp.qty('test.prodarea', 'Raw balut');
  pen0 integer := pg_temp.qty('test.prodarea', 'Penoy');
  h core.harvests;
  v record;
begin
  if not pg_temp.refused(format('select core.final_candling(%L, %L, 904, 0, 0, %L)', current_setting('test.b1'), pg_temp.today(), current_setting('test.prodarea'))) then
    raise exception 'FAIL: more balut than the first candling left should be refused';
  end if;
  -- Counting the first candling's 85 penoy and 12 rejects again must not work
  if not pg_temp.refused(format('select core.final_candling(%L, %L, 875, 85, 40, %L)', current_setting('test.b1'), pg_temp.today(), current_setting('test.prodarea'))) then
    raise exception 'FAIL: eggs taken out at the first candling can''t be deducted again';
  end if;
  if not pg_temp.refused(format('select core.final_candling(%L, %L, 875, 10, 18, %L)', current_setting('test.b1'), pg_temp.today(), current_setting('test.valstore'))) then
    raise exception 'FAIL: output goes to production, cooking or a warehouse, not a store';
  end if;

  h := core.final_candling(current_setting('test.b1')::uuid, pg_temp.today(), 875, 10, 18, current_setting('test.prodarea')::uuid, 'Day 17');
  if (h.balut, h.penoy, h.rejects) is distinct from (875, 95, 30)
     or pg_temp.qty('test.prodarea', 'Raw balut') <> raw0 + 875 or pg_temp.qty('test.prodarea', 'Penoy') <> pen0 + 10 then
    raise exception 'FAIL: 875 balut and only the 10 new penoy into stock; 95 penoy and 30 rejects in all; got %', h;
  end if;
  select * into v from core.v_batches where id = current_setting('test.b1')::uuid;
  if (v.first_recovery, v.recovery, v.left_after_first, v.lost_since_first, v.in_incubator, v.next_candling_on, v.balut, v.uncooked)
     is distinct from (90.3, 97.0, 903, 28, 0, null::date, 875, 875) then
    raise exception 'FAIL: 90.3%% at the first candling, (875 + 95) / 1000 = 97.0%% in all, 28 lost since the first; got %', v;
  end if;
  if not pg_temp.refused(format('select core.final_candling(%L, %L, 875, 10, 18, %L)', current_setting('test.b1'), pg_temp.today(), current_setting('test.prodarea'))) then
    raise exception 'FAIL: a batch has one final candling';
  end if;

  -- A batch with nothing usable: no stock movement, all rejects.
  perform core.first_candling(current_setting('test.b2')::uuid, pg_temp.today(), 0, 0, 400, null, 'Power cut');
  h := core.final_candling(current_setting('test.b2')::uuid, pg_temp.today(), 0, 0, 0, current_setting('test.prodarea')::uuid, 'Power cut');
  if h.movement_id is not null or h.rejects <> 400 then
    raise exception 'FAIL: nothing usable: no stock, 400 rejects; got %', h;
  end if;
end $$;
reset role;

-- 2. Cooking staff cook raw balut
select set_config('request.jwt.claims', json_build_object('sub', :'cook', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  raw0 integer := pg_temp.qty('test.prodarea', 'Raw balut');
  ckd0 integer := pg_temp.qty('test.cookarea', 'Cooked balut');
  k core.cookings;
  t record;
  t0 record;
begin
  select * into t0 from core.cooking_totals(pg_temp.today(), pg_temp.today());
  if not pg_temp.refused(format('select core.first_candling(id, %L, 300, 0, 0) from core.incubation_batches where ref_no = ''BAT-0003''', pg_temp.today())) then
    raise exception 'FAIL: cooking staff don''t candle';
  end if;
  k := core.record_cooking(current_setting('test.prodarea')::uuid, current_setting('test.cookarea')::uuid, pg_temp.today(), 500, 488, current_setting('test.b1')::uuid, 'Morning pot');
  if k.ref_no !~ '^CKG-\d{4,}$' or k.losses <> 12 or pg_temp.qty('test.prodarea', 'Raw balut') <> raw0 - 500 or pg_temp.qty('test.cookarea', 'Cooked balut') <> ckd0 + 488 then
    raise exception 'FAIL: 500 raw in, 488 cooked out, 12 lost; got %', k;
  end if;
  select * into t from core.cooking_totals(pg_temp.today(), pg_temp.today());
  if (t.cookings - t0.cookings, t.raw_in - t0.raw_in, t.cooked_out - t0.cooked_out, t.losses - t0.losses) is distinct from (1, 500, 488, 12) then
    raise exception 'FAIL: cooking totals today gain 1, 500, 488, 12; got % (before %)', t, t0;
  end if;
  if not pg_temp.refused(format('select core.record_cooking(%L, %L, %L, 10, 11)', current_setting('test.prodarea'), current_setting('test.cookarea'), pg_temp.today())) then
    raise exception 'FAIL: more cooked out than raw in should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_cooking(%L, %L, %L, %s, 1)', current_setting('test.prodarea'), current_setting('test.cookarea'), pg_temp.today(),
                                pg_temp.qty('test.prodarea', 'Raw balut') + 1)) then
    raise exception 'FAIL: cooking more raw balut than on hand should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_cooking(%L, %L, %L, 10, 10)', current_setting('test.prodarea'), current_setting('test.prodarea'), pg_temp.today())) then
    raise exception 'FAIL: cooking is recorded at a cooking area';
  end if;
  if not pg_temp.refused(format('select core.record_cooking(%L, %L, %L, 10, 10, %L)', current_setting('test.prodarea'), current_setting('test.cookarea'), pg_temp.today(),
                                (select id from core.incubation_batches where ref_no = 'BAT-0003'))) then
    raise exception 'FAIL: a cooking can only name a batch after its final candling';
  end if;
  if not pg_temp.refused(format('select core.record_cooking(%L, %L, %L, 376, 370, %L)', current_setting('test.prodarea'), current_setting('test.cookarea'), pg_temp.today(), current_setting('test.b1'))) then
    raise exception 'FAIL: only 375 of the batch''s 875 balut are not yet cooked';
  end if;
end $$;
reset role;

-- 3. Recovery per supplier; who may do what
select set_config('request.jwt.claims', json_build_object('sub', :'prodstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare v record;
begin
  -- By loading date: BAT-0001 (candled twice) and BAT-0003 (not yet)
  select * into v from core.candling_recovery(pg_temp.today() - 30, pg_temp.today(), 'supplier') where label = 'Dalisay Duck Farm';
  if (v.batches, v.eggs, v.first_eggs, v.first_balut, v.first_penoy, v.first_rejected, v.final_eggs, v.final_balut, v.penoy, v.rejected)
     is distinct from (2, 1300, 1000, 903, 85, 12, 1000, 875, 95, 30) then
    raise exception 'FAIL: Dalisay: 2 batches, 1300 eggs, 903 of 1000 at the first candling, 875 at the final; got %', v;
  end if;
  if (select sum(eggs) from core.candling_recovery(pg_temp.today() - 30, pg_temp.today(), 'date')) <> (select sum(eggs) from core.candling_recovery(pg_temp.today() - 30, pg_temp.today(), 'person')) then
    raise exception 'FAIL: the same eggs whichever way they are grouped';
  end if;
  if not exists (select 1 from core.v_cookings where batch_ref = 'BAT-0001' and losses = 12) then
    raise exception 'FAIL: production staff see the cooking with its losses';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'whsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare k text;
begin
  if exists (select 1 from core.v_cookings) or exists (select 1 from core.harvests) then
    raise exception 'FAIL: the warehouse supervisor sees no harvests or cooking';
  end if;
  if not pg_temp.refused(format('select core.record_cooking(%L, %L, %L, 1, 1)', current_setting('test.prodarea'), current_setting('test.cookarea'), pg_temp.today())) then
    raise exception 'FAIL: the warehouse supervisor doesn''t record cooking';
  end if;
  foreach k in array array['harvest', 'cooking'] loop
    if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, jsonb_build_array(jsonb_build_object(''product_id'', (select id from core.products where name = ''Raw balut''), ''qty'', 5)))',
                                  k, current_setting('test.prodarea'), pg_temp.today())) then
      raise exception 'FAIL: % can''t be posted by hand through record_stock', k;
    end if;
  end loop;
end $$;
reset role;

do $$
declare s record;
begin
  select * into s from core.stock_day_summary(current_setting('test.prodarea')::uuid, (core.manila_now())::date) where product_name = 'Raw balut';
  if s.received < 880 or s.moved_out < 500 then
    raise exception 'FAIL: the day summary counts the harvest as received and the cooking as moved out; got %', s;
  end if;
  if (select count(*) from audit.activity_log where table_name in ('harvests', 'cookings') and action = 'INSERT') < 3 then
    raise exception 'FAIL: harvests and cooking should be audited';
  end if;
end $$;

\echo ALL PRODUCTION OUTPUT SMOKE CHECKS PASSED
rollback;

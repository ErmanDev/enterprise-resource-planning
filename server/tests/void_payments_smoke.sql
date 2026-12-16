-- =====================================================================
-- Voiding payments and taking down announcements smoke test.
-- Run against the seeded local DB, any day after pnpm seed:demo:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/void_payments_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
-- Work as this demo login from here on.
create function pg_temp.be(p_login text) returns void language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = p_login || '@demo.local'), 'role', 'authenticated')::text, false);
end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select current_setting('test.' || p)::uuid $$;
grant execute on all functions in schema pg_temp to authenticated;

select set_config('test.report', r.id::text, false), set_config('test.kiosk', r.location_id::text, false), set_config('test.day', r.report_date::text, false)
from core.vendor_reports r join core.inventory_locations l on l.id = r.location_id
where l.name = 'Kalilangan public market kiosk' order by r.report_date limit 1 \gset
select set_config('test.valencia', (select id::text from core.branches where name = 'Valencia'), false) \gset
select set_config('test.closing', (select id::text from core.branch_reports order by report_date limit 1), false) \gset
select set_config('test.order', (select id::text from core.v_wholesale_orders where status = 'delivered' and balance > 200 order by ref_no limit 1), false) \gset

-- ---------------------------------------------------------------------
-- 1. Vendor and kiosk collections
-- ---------------------------------------------------------------------
select pg_temp.be('finance.supervisor');
set role authenticated;
do $$
declare
  rep     uuid := pg_temp.id('report');
  day     date := current_setting('test.day')::date;
  today   date := (core.manila_now())::date;
  before  numeric := (select balance from core.v_collections where report_id = pg_temp.id('report'));
  perf    numeric := (select collected from core.vendor_performance(day, day) where location_id = pg_temp.id('kiosk'));
  actual  numeric := (select p.actual from core.performance_report(day, day) p where p.id = pg_temp.id('kiosk'));
  owed    numeric := (select balance from core.outlet_statement(pg_temp.id('kiosk'), today + 1, today + 1));
  entries integer := (select count(*) from core.outlet_statement(pg_temp.id('kiosk'), day, today));
  c       core.collections;
  v       record;
begin
  if before <> 64 then
    raise exception 'FAIL: the seeded kiosk report starts ₱64 short, got %', before;
  end if;
  c := core.record_collection(rep, 5000, 0);   -- meant ₱50
  perform set_config('test.col', c.id::text, false);
  if (select balance from core.v_collections where report_id = rep) <> before - 5000 then
    raise exception 'FAIL: the mistyped payment counts until it is voided';
  end if;
  if not pg_temp.refused(format('select core.void_collection(%L, %L)', c.id, '  ')) then
    raise exception 'FAIL: voiding needs a reason';
  end if;

  perform core.void_collection(c.id, ' Typed 5,000 for 50 ');
  select * into v from core.v_collections where report_id = rep;
  if (v.balance, v.status) is distinct from (before, 'short'::text) then
    raise exception 'FAIL: the report is ₱64 short again, got %', v;
  end if;
  if not exists (select 1 from jsonb_array_elements(v.payments) p
                 where p ->> 'id' = c.id::text and p ->> 'void_reason' = 'Typed 5,000 for 50' and p ->> 'voided_by' is not null and p ->> 'voided_at' is not null) then
    raise exception 'FAIL: the voided payment stays listed, with who and why; got %', v.payments;
  end if;
  if (select collected from core.vendor_performance(day, day) where location_id = pg_temp.id('kiosk')) <> perf
     or (select p.actual from core.performance_report(day, day) p where p.id = pg_temp.id('kiosk')) <> actual then
    raise exception 'FAIL: performance leaves the voided payment out';
  end if;
  if (select balance from core.outlet_statement(pg_temp.id('kiosk'), today + 1, today + 1)) <> owed
     or (select count(*) from core.outlet_statement(pg_temp.id('kiosk'), day, today)) <> entries then
    raise exception 'FAIL: the statement leaves the voided payment out';
  end if;
  if not pg_temp.refused(format('select core.void_collection(%L, %L)', c.id, 'Again')) then
    raise exception 'FAIL: a payment is voided once';
  end if;
  if not pg_temp.refused(format('update core.collections set voided_at = null where id = %L', c.id))
     or not pg_temp.refused(format('delete from core.collections where id = %L', c.id)) then
    raise exception 'FAIL: payments must not be edited or deleted';
  end if;
end $$;
reset role;

-- The kiosk attendant's own page agrees
do $$
declare v_user uuid;
begin
  select e.auth_user_id into v_user from core.inventory_locations l join hr.employees e on e.id = coalesce(l.employee_id, l.attendant_id) where l.id = pg_temp.id('kiosk');
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, false);
end $$;
set role authenticated;
do $$ begin
  if (select balance from core.my_remittance(current_setting('test.day')::date, current_setting('test.day')::date) where report_id = pg_temp.id('report')) is distinct from 64 then
    raise exception 'FAIL: the attendant still owes ₱64';
  end if;
end $$;
reset role;

-- Recording money isn't enough to void it
select pg_temp.be('finance.staff');
set role authenticated;
do $$
declare c core.collections := core.record_collection(pg_temp.id('report'), 10, 0);
begin
  perform set_config('test.col2', c.id::text, false);
  if not pg_temp.refused(format('select core.void_collection(%L, %L)', c.id, 'x')) then
    raise exception 'FAIL: finance staff should not void';
  end if;
end $$;
reset role;
select pg_temp.be('valencia.manager');
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.void_collection(%L, %L)', pg_temp.id('col2'), 'x')) then
    raise exception 'FAIL: a branch manager should not void';
  end if;
end $$;
reset role;

-- A driver's pick-up: ₱54 is open after the voided ₱5,000 and the ₱10
select pg_temp.be('delivery.driver');
set role authenticated;
do $$
declare d core.driver_collections;
begin
  if not pg_temp.refused(format('select core.record_driver_collection(%L, 55, 0)', pg_temp.id('report'))) then
    raise exception 'FAIL: only ₱54 is open';
  end if;
  d := core.record_driver_collection(pg_temp.id('report'), 54, 0);
  perform set_config('test.pickup', d.id::text, false);
end $$;
reset role;
select pg_temp.be('finance.supervisor');
set role authenticated;
do $$
declare
  d core.driver_collections := core.turn_over_collection(pg_temp.id('pickup'), 54, 0);
begin
  if (select balance from core.v_collections where report_id = pg_temp.id('report')) <> 0 then
    raise exception 'FAIL: the hand-over settles the report';
  end if;
  perform core.void_collection(d.collection_id, 'Counted from the wrong kiosk');
  if (select void_reason from core.v_driver_collections where id = d.id) is distinct from 'Counted from the wrong kiosk' then
    raise exception 'FAIL: the driver''s pick-up shows its payment was voided';
  end if;

  -- Settling uses the balance without voided payments, and closes the door on voiding
  perform core.settle_collection(pg_temp.id('report'), 'write_off', 54, 'Accepted');
  if (select status from core.v_collections where report_id = pg_temp.id('report')) <> 'settled' then
    raise exception 'FAIL: ₱54 was left to write off';
  end if;
  if not pg_temp.refused(format('select core.void_collection(%L, %L)', pg_temp.id('col2'), 'Too late')) then
    raise exception 'FAIL: a settled report keeps its payments';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Branch remittances and wholesale payments
-- ---------------------------------------------------------------------
do $$
declare
  before numeric := (select received from core.v_branch_remittances where report_id = pg_temp.id('closing'));
  x      core.branch_remittances := core.record_branch_remittance(pg_temp.id('closing'), 700, 0);
  v      record;
begin
  perform core.void_branch_remittance(x.id, 'Wrong store');
  select * into v from core.v_branch_remittances where report_id = pg_temp.id('closing');
  if v.received <> before or not exists (select 1 from jsonb_array_elements(v.payments) p where p ->> 'void_reason' = 'Wrong store') then
    raise exception 'FAIL: the voided remittance is listed but not counted, got %', v;
  end if;
  if not pg_temp.refused(format('select core.void_branch_remittance(%L, %L)', x.id, 'Again')) then
    raise exception 'FAIL: a remittance is voided once';
  end if;
end $$;
do $$
declare
  o  core.v_wholesale_orders;
  o2 core.v_wholesale_orders;
  p  core.wholesale_payments;
begin
  select * into o from core.v_wholesale_orders where id = pg_temp.id('order');
  p := core.record_wholesale_payment(o.id, o.balance, 'cash');
  perform set_config('test.pay', p.id::text, false);
  perform core.void_wholesale_payment(p.id, 'Cheque bounced');
  select * into o2 from core.v_wholesale_orders where id = o.id;
  if (o2.paid, o2.balance) is distinct from (o.paid, o.balance)
     or not exists (select 1 from jsonb_array_elements(o2.payments) x where x ->> 'void_reason' = 'Cheque bounced') then
    raise exception 'FAIL: the order is owed again, got %', o2;
  end if;
  if core.record_wholesale_payment(o.id, o.balance, 'cash') is null then   -- the whole balance can be paid again
    raise exception 'FAIL: the right payment is recorded after voiding';
  end if;
end $$;
reset role;
select pg_temp.be('finance.staff');
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.void_wholesale_payment(%L, %L)', pg_temp.id('pay'), 'x')) then
    raise exception 'FAIL: finance staff should not void wholesale payments';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 3. Announcements
-- ---------------------------------------------------------------------
select pg_temp.be('ceo');
set role authenticated;
select set_config('test.all', (core.post_announcement('announcement', 'Old price list', 'Raw balut at 18.')).id::text, false) \gset
reset role;
select pg_temp.be('valencia.manager');
set role authenticated;
do $$
declare own uuid := (core.post_announcement('announcement', 'Store meeting', 'Monday, 7 am.', pg_temp.id('valencia'))).id;
begin
  perform core.take_down_announcement(own);   -- their own post
  if exists (select 1 from core.v_announcements where id = own and for_me) then
    raise exception 'FAIL: the manager takes down their own announcement';
  end if;
end $$;
do $$ begin
  if not exists (select 1 from core.v_announcements where id = pg_temp.id('all') and for_me and not can_take_down) then
    raise exception 'FAIL: the manager sees the CEO''s announcement but can''t take it down';
  end if;
  if not pg_temp.refused(format('select core.take_down_announcement(%L)', pg_temp.id('all'))) then
    raise exception 'FAIL: a branch manager can''t take down the CEO''s announcement';
  end if;
  perform core.acknowledge_announcement(pg_temp.id('all'));
end $$;
reset role;
select pg_temp.be('ceo');
set role authenticated;
do $$ begin
  perform core.take_down_announcement(pg_temp.id('all'));
  if not exists (select 1 from core.v_announcements where id = pg_temp.id('all') and not for_me and taken_down_by_name is not null and not can_take_down and ack_count >= 1) then
    raise exception 'FAIL: the poster still sees it, taken down, with its acknowledgements';
  end if;
  if not pg_temp.refused(format('select core.take_down_announcement(%L)', pg_temp.id('all'))) then
    raise exception 'FAIL: it is taken down once';
  end if;
end $$;
reset role;
select pg_temp.be('vendor');
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_announcements where id = pg_temp.id('all')) or exists (select 1 from core.announcements where id = pg_temp.id('all')) then
    raise exception 'FAIL: staff no longer see an announcement that was taken down';
  end if;
  perform core.acknowledge_announcement(pg_temp.id('all'));   -- read offline before it was taken down: still recorded
end $$;
reset role;

-- 4. All of it is in the audit trail
do $$ begin
  if (select count(distinct table_name) from audit.activity_log
      where action = 'UPDATE' and ('voided_at' = any (changed_columns) or 'taken_down_at' = any (changed_columns))
        and table_name in ('collections', 'branch_remittances', 'wholesale_payments', 'announcements') and occurred_at >= now()) <> 4 then
    raise exception 'FAIL: voids and take-downs are audited';
  end if;
end $$;

\echo ALL VOID AND TAKE-DOWN SMOKE CHECKS PASSED
rollback;

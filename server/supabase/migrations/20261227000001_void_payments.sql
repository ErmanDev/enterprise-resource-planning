-- =====================================================================
-- Voiding a payment, and taking down an announcement.
--
-- A mistyped payment couldn't be corrected: payments are never edited or
-- deleted, and negative amounts are refused. Now whoever may settle
-- (remittance.settle: CEO, COO, finance supervisor) can void one, with a
-- reason. The row stays, marked voided, and no total counts it any more.
-- The right amount is then recorded as a new payment.
--
-- A payment of a report that was already settled can't be voided: the
-- settlement was worked out from it.
--
-- An announcement that is wrong or out of date can be taken down by whoever
-- posted it or by a company-wide announcer. Its audience stops seeing it;
-- those who follow it still do, with who had acknowledged it.
-- =====================================================================

create or replace function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare
  v_src text := replace(pg_get_functiondef(p_fn), E'\r', '');
  v_old text := replace(p_old, E'\r', '');
begin
  if strpos(v_src, v_old) = 0 then
    raise exception 'Nothing to patch in %', p_fn;
  end if;
  execute replace(v_src, v_old, replace(p_new, E'\r', ''));
end $$;

-- ---------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------
alter table core.collections
  add column voided_at   timestamptz,
  add column voided_by   uuid references hr.employees (id),
  add column void_reason text,
  add constraint collections_void_check check (num_nulls(voided_at, voided_by, void_reason) in (0, 3));
alter table core.branch_remittances
  add column voided_at   timestamptz,
  add column voided_by   uuid references hr.employees (id),
  add column void_reason text,
  add constraint branch_remittances_void_check check (num_nulls(voided_at, voided_by, void_reason) in (0, 3));
alter table core.wholesale_payments
  add column voided_at   timestamptz,
  add column voided_by   uuid references hr.employees (id),
  add column void_reason text,
  add constraint wholesale_payments_void_check check (num_nulls(voided_at, voided_by, void_reason) in (0, 3));
create index collections_voided_by_idx        on core.collections (voided_by)        where voided_by is not null;
create index branch_remittances_voided_by_idx on core.branch_remittances (voided_by) where voided_by is not null;
create index wholesale_payments_voided_by_idx on core.wholesale_payments (voided_by) where voided_by is not null;

-- ---------------------------------------------------------------------
-- Void
-- ---------------------------------------------------------------------
create function core.void_collection(p_id uuid, p_reason text)
returns core.collections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_col core.collections;
  v_loc core.inventory_locations;
begin
  select * into v_col from core.collections where id = p_id;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;
  select * into v_loc from core.inventory_locations where id = v_col.location_id;
  if v_me is null or not hr.has_permission('remittance.settle', v_loc.branch_id) then
    raise exception 'You are not allowed to void payments for %', v_loc.name using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Say why it is voided';
  end if;
  -- The same lock as settle_collection, so a report can't be settled while one of its payments is voided.
  perform 1 from core.vendor_reports where id = v_col.report_id for update;
  if exists (select 1 from core.settlements where report_id = v_col.report_id) then
    raise exception 'This report was already settled, so its payments can''t be voided';
  end if;
  update core.collections set voided_at = clock_timestamp(), voided_by = v_me, void_reason = btrim(p_reason)
  where id = p_id and voided_at is null
  returning * into v_col;
  if not found then
    raise exception 'This payment was already voided';
  end if;
  return v_col;
end;
$$;

create function core.void_branch_remittance(p_id uuid, p_reason text)
returns core.branch_remittances
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.branch_remittances;
begin
  -- Company-wide only, like recording it.
  if v_me is null or not hr.has_permission('remittance.settle') then
    raise exception 'You are not allowed to void what branches remit' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Say why it is voided';
  end if;
  update core.branch_remittances set voided_at = clock_timestamp(), voided_by = v_me, void_reason = btrim(p_reason)
  where id = p_id and voided_at is null
  returning * into v_row;
  if not found then
    raise exception 'Payment not found, or it was already voided';
  end if;
  return v_row;
end;
$$;

create function core.void_wholesale_payment(p_id uuid, p_reason text)
returns core.wholesale_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.wholesale_payments;
begin
  if v_me is null or not hr.has_permission('remittance.settle') then
    raise exception 'You are not allowed to void wholesale payments' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Say why it is voided';
  end if;
  update core.wholesale_payments set voided_at = clock_timestamp(), voided_by = v_me, void_reason = btrim(p_reason)
  where id = p_id and voided_at is null
  returning * into v_row;
  if not found then
    raise exception 'Payment not found, or it was already voided';
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Every total leaves voided payments out
-- ---------------------------------------------------------------------
select pg_temp.patch('core.settle_collection(uuid, core.settlement_kind, numeric, text)',
  $q$from core.collections where report_id = v_rep.id$q$, $q$from core.collections where report_id = v_rep.id and voided_at is null$q$);
select pg_temp.patch('core.report_open_balance(uuid)',
  $q$from core.collections c where c.report_id = r.id$q$, $q$from core.collections c where c.report_id = r.id and c.voided_at is null$q$);
select pg_temp.patch('core.my_remittance(date, date)',
  $q$from core.collections c where c.report_id = r.id$q$, $q$from core.collections c where c.report_id = r.id and c.voided_at is null$q$);
select pg_temp.patch('core.vendor_performance(date, date)',
  $q$join core.collections c on c.report_id = r.id$q$, $q$join core.collections c on c.report_id = r.id and c.voided_at is null$q$);
select pg_temp.patch('core.outlet_statement(uuid, date, date)',
  $q$where c.location_id = p_location_id and c.received_on <= p_to$q$, $q$where c.location_id = p_location_id and c.received_on <= p_to and c.voided_at is null$q$);
select pg_temp.patch('core.performance_report(date, date)',
  $q$from core.collections c where c.report_id = r.id$q$, $q$from core.collections c where c.report_id = r.id and c.voided_at is null$q$);
select pg_temp.patch('core.performance_report(date, date)',
  $q$from core.branch_remittances x where x.report_id = r.id$q$, $q$from core.branch_remittances x where x.report_id = r.id and x.voided_at is null$q$);
select pg_temp.patch('core.performance_report(date, date)',
  $q$from core.wholesale_payments p where p.order_id = o.id$q$, $q$from core.wholesale_payments p where p.order_id = o.id and p.voided_at is null$q$);
select pg_temp.patch('core.wholesale_order_paid(uuid)',
  $q$where order_id = p_order_id$q$, $q$where order_id = p_order_id and voided_at is null$q$);

-- The views list voided payments too, marked, but don't count them.
create or replace view core.v_collections with (security_invoker = true) as
select r.id as report_id, r.ref_no as report_ref, r.report_date,
       r.location_id, l.name as location_name, l.kind as location_kind, l.branch_id, coalesce(br.name, 'Central') as branch_name,
       coalesce(s.full_name, l.name) as reported_by,
       d.expected::numeric(12, 2) as expected,
       r.cash_sales + r.gcash_sales + m.pos as declared,
       coalesce(c.cash, 0::numeric) as collected_cash,
       coalesce(c.gcash, 0::numeric) as collected_gcash,
       coalesce(c.cash, 0::numeric) + coalesce(c.gcash, 0::numeric) as collected,
       d.expected - coalesce(c.cash, 0::numeric) - coalesce(c.gcash, 0::numeric) - coalesce(st.effect, 0::numeric) as balance,
       core.remittance_status(d.expected, coalesce(c.cash, 0::numeric) + coalesce(c.gcash, 0::numeric), st.effect) as status,
       coalesce(c.payments, '[]'::jsonb) as payments,
       coalesce(st.settlements, '[]'::jsonb) as settlements,
       (r.accounted_value + m.pos)::numeric(12, 2) as sales,
       m.split as sales_split,
       m.salary as salary_deductions,
       m.other as other_deductions,
       m.pending as pending_deductions,
       r.reviewed_at is null and exists (select 1 from core.vendor_report_lines vl where vl.report_id = r.id and vl.damaged + vl.returned > 0) as review_pending
from core.vendor_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches br on br.id = l.branch_id
left join hr.v_staff_names s on s.id = r.created_by
cross join lateral core.outlet_day_money(r.location_id, r.report_date) m
cross join lateral (select r.accounted_value + m.pos - m.salary - m.other as expected) d
left join lateral (
  select sum(cc.cash) filter (where cc.voided_at is null) as cash, sum(cc.gcash) filter (where cc.voided_at is null) as gcash,
         jsonb_agg(jsonb_build_object('id', cc.id, 'ref_no', cc.ref_no, 'received_on', cc.received_on, 'cash', cc.cash, 'gcash', cc.gcash, 'note', cc.note,
                                      'received_by', rb.full_name, 'voided_at', cc.voided_at, 'voided_by', vb.full_name, 'void_reason', cc.void_reason)
                   order by cc.created_at) as payments
  from core.collections cc
  left join hr.v_staff_names rb on rb.id = cc.received_by
  left join hr.v_staff_names vb on vb.id = cc.voided_by
  where cc.report_id = r.id
) c on true
left join lateral (
  select sum(core.settlement_effect(ss.kind, ss.amount)) as effect,
         jsonb_agg(jsonb_build_object('ref_no', ss.ref_no, 'kind', ss.kind, 'amount', ss.amount, 'reason', ss.reason, 'settled_on', ss.settled_on,
                                      'settled_by', sb.full_name) order by ss.created_at) as settlements
  from core.settlements ss
  left join hr.v_staff_names sb on sb.id = ss.settled_by
  where ss.report_id = r.id
) st on true
where r.location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]);

create or replace view core.v_branch_remittances with (security_invoker = true) as
select r.id as report_id, r.ref_no as report_ref, r.report_date, r.location_id, l.name as location_name, l.branch_id, b.name as branch_name,
       n.full_name as closed_by, r.cash_expected, r.gcash as gcash_expected, r.cash_expected + r.gcash as expected, r.cash_counted,
       coalesce(m.paid, 0) as received, coalesce(m.paid, 0) - r.cash_expected - r.gcash as difference,
       core.remittance_status(r.cash_expected + r.gcash, coalesce(m.paid, 0), null) as status,
       coalesce(m.payments, '[]'::jsonb) as payments, r.stock, r.concerns
from core.branch_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names n on n.id = r.created_by
left join lateral (
  select sum(x.cash + x.gcash) filter (where x.voided_at is null) as paid,
         jsonb_agg(jsonb_build_object('id', x.id, 'ref_no', x.ref_no, 'received_on', x.received_on, 'cash', x.cash, 'gcash', x.gcash, 'note', x.note,
                                      'received_by', rn.full_name, 'voided_at', x.voided_at, 'voided_by', vn.full_name, 'void_reason', x.void_reason)
                   order by x.created_at) as payments
  from core.branch_remittances x
  left join hr.v_staff_names rn on rn.id = x.received_by
  left join hr.v_staff_names vn on vn.id = x.voided_by
  where x.report_id = r.id
) m on true
where r.location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]);

create or replace view core.v_wholesale_orders with (security_invoker = true) as
select o.id, o.ref_no, o.status, o.ordered_on, o.deliver_on, o.delivered_on, o.due_on,
       o.customer_id, c.name as customer_name, o.location_id, l.name as location_name,
       o.subtotal, o.delivery_fee, o.total, o.note,
       pay.paid,
       case when o.status = 'delivered' then o.total - pay.paid else 0 end as balance,
       case when o.status = 'delivered' and o.total - pay.paid > 0 and o.due_on < (core.manila_now())::date
            then (core.manila_now())::date - o.due_on else 0 end as days_overdue,
       (select jsonb_agg(jsonb_build_object('product_id', ol.product_id, 'product_name', p.name, 'qty', ol.qty, 'unit_price', ol.unit_price) order by p.name)
        from core.wholesale_order_lines ol join core.products p on p.id = ol.product_id where ol.order_id = o.id) as lines,
       (select sum(ol.qty) from core.wholesale_order_lines ol where ol.order_id = o.id)::integer as units,
       (select jsonb_agg(jsonb_build_object('id', wp.id, 'ref_no', wp.ref_no, 'paid_on', wp.paid_on, 'amount', wp.amount, 'method', wp.method,
                                            'reference', wp.reference, 'note', wp.note, 'by', n.full_name,
                                            'voided_at', wp.voided_at, 'voided_by', vn.full_name, 'void_reason', wp.void_reason) order by wp.created_at)
        from core.wholesale_payments wp
        left join hr.v_staff_names n on n.id = wp.created_by
        left join hr.v_staff_names vn on vn.id = wp.voided_by
        where wp.order_id = o.id) as payments,
       cb.full_name as taken_by, db.full_name as delivered_by, o.cancel_reason, o.created_at
from core.wholesale_orders o
join core.wholesale_customers c on c.id = o.customer_id
join core.inventory_locations l on l.id = o.location_id
cross join lateral (select coalesce(sum(wp.amount), 0) as paid from core.wholesale_payments wp where wp.order_id = o.id and wp.voided_at is null) pay
left join hr.v_staff_names cb on cb.id = o.created_by
left join hr.v_staff_names db on db.id = o.delivered_by;

-- A driver's pick-up becomes a payment once handed over; show when that payment was voided.
create or replace view core.v_driver_collections with (security_invoker = true) as
select d.id, d.ref_no, d.collected_on, d.created_at, d.driver_id, dn.full_name as driver_name,
       d.report_id, r.ref_no as report_ref, r.report_date, d.location_id, l.name as location_name, l.branch_id,
       d.cash, d.gcash, d.cash + d.gcash as collected, d.note,
       d.turned_over_at, tn.full_name as turned_over_by, d.turned_cash, d.turned_gcash,
       case when d.turned_over_at is null then null else d.cash + d.gcash - d.turned_cash - d.turned_gcash end as driver_short,
       d.turnover_note, c.voided_at, c.void_reason
from core.driver_collections d
left join core.vendor_reports r on r.id = d.report_id   -- left: a driver can't read reports, but sees their own pickups
join core.inventory_locations l on l.id = d.location_id
left join hr.v_staff_names dn on dn.id = d.driver_id
left join hr.v_staff_names tn on tn.id = d.turned_over_by
left join core.collections c on c.id = d.collection_id;

-- ---------------------------------------------------------------------
-- Announcements
-- ---------------------------------------------------------------------
alter table core.announcements
  add column taken_down_at timestamptz,
  add column taken_down_by uuid references hr.employees (id),
  add constraint announcements_taken_down_check check ((taken_down_at is null) = (taken_down_by is null));
create index announcements_taken_down_by_idx on core.announcements (taken_down_by) where taken_down_by is not null;

alter policy announcements_read on core.announcements
  using ((taken_down_at is null and core.in_audience(branch_id, department_id)) or core.can_follow_announcement(posted_by, branch_id));

create function core.take_down_announcement(p_id uuid)
returns core.announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := hr.current_employee_id();
  v_a  core.announcements;
begin
  select * into v_a from core.announcements where id = p_id;
  if not found or v_me is null or not (v_a.posted_by = v_me or hr.has_permission('comms.announce')) then
    raise exception 'Only the person who posted it or a company-wide announcer can take it down' using errcode = '42501';
  end if;
  update core.announcements set taken_down_at = clock_timestamp(), taken_down_by = v_me
  where id = p_id and taken_down_at is null
  returning * into v_a;
  if not found then
    raise exception 'It was already taken down';
  end if;
  return v_a;
end;
$$;

-- acknowledge_announcement is unchanged on purpose: someone who read it offline
-- before it was taken down can still have that recorded.
create or replace view core.v_announcements with (security_invoker = true) as
select a.id, a.ref_no, a.kind, a.title, a.body, a.branch_id, a.department_id,
       case when a.branch_id is not null then b.name when a.department_id is not null then d.name else 'Everyone' end as audience,
       a.requires_ack, a.posted_by, p.full_name as posted_by_name, a.posted_at,
       mine.acknowledged_at as acknowledged_at,
       a.taken_down_at is null and core.in_audience(a.branch_id, a.department_id) as for_me,
       core.can_follow_announcement(a.posted_by, a.branch_id) as can_follow,
       case when core.can_follow_announcement(a.posted_by, a.branch_id) then (select count(*) from core.announcement_acks k where k.announcement_id = a.id) end::integer as ack_count,
       case when core.can_follow_announcement(a.posted_by, a.branch_id) then core.announcement_audience_size(a.branch_id, a.department_id) end as audience_size,
       a.taken_down_at, t.full_name as taken_down_by_name,
       a.taken_down_at is null and (a.posted_by = hr.current_employee_id() or hr.has_permission('comms.announce')) as can_take_down
from core.announcements a
left join core.branches b on b.id = a.branch_id
left join core.departments d on d.id = a.department_id
left join hr.v_staff_names p on p.id = a.posted_by
left join hr.v_staff_names t on t.id = a.taken_down_by
left join core.announcement_acks mine on mine.announcement_id = a.id and mine.employee_id = hr.current_employee_id();

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
revoke all on function core.void_collection(uuid, text), core.void_branch_remittance(uuid, text), core.void_wholesale_payment(uuid, text),
                       core.take_down_announcement(uuid) from public, anon;
grant execute on function core.void_collection(uuid, text), core.void_branch_remittance(uuid, text), core.void_wholesale_payment(uuid, text),
                          core.take_down_announcement(uuid) to authenticated, service_role;

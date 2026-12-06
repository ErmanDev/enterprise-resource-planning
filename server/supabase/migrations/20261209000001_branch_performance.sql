-- =====================================================================
-- Branch performance (sprint plan M4, Sprint 19): compare branches over a
-- period. Runs as the caller, so each figure only counts what they may see
-- (a branch manager gets their own branch).
--
--   counter_sales  store and kiosk POS sales, net of returns
--   outlet_sales   accounted sales from vendor and kiosk daily reports
--   damaged        units recorded as damaged at the branch's locations
--   count_diff     units found missing (−) or extra (+) at physical counts
--   cash_diff      cash counted − cash expected on the store's daily reports
--   days_closed    store daily reports sent
-- =====================================================================

create function core.branch_performance(p_from date, p_to date)
returns table (
  branch_id     uuid,
  branch_name   text,
  counter_sales numeric,
  outlet_sales  numeric,
  damaged       integer,
  count_diff    integer,
  cash_diff     numeric,
  days_closed   integer
)
language sql
stable
set search_path = ''
as $$
  with locs as (
    select l.id, l.branch_id from core.inventory_locations l where l.branch_id is not null
  ),
  pos as (
    select l.branch_id, sum(s.total) as amount from core.sales s join locs l on l.id = s.location_id
    where s.sold_on between p_from and p_to group by l.branch_id
  ),
  refunds as (
    select l.branch_id, sum(r.total) as amount from core.sale_returns r join locs l on l.id = r.location_id
    where r.returned_on between p_from and p_to group by l.branch_id
  ),
  outlets as (
    select l.branch_id, sum(v.accounted_value) as amount from core.vendor_reports v join locs l on l.id = v.location_id
    where v.report_date between p_from and p_to group by l.branch_id
  ),
  stock as (
    select l.branch_id,
           -sum(sl.qty) filter (where m.kind::text = 'damage') as damaged,
           sum(sl.qty) filter (where m.kind::text = 'count') as count_diff
    from core.stock_movement_lines sl
    join core.stock_movements m on m.id = sl.movement_id
    join locs l on l.id = sl.location_id
    where sl.occurred_on between p_from and p_to and m.kind::text in ('damage', 'count')
    group by l.branch_id
  ),
  closing as (
    select l.branch_id, sum(r.cash_counted - r.cash_expected) as cash_diff, count(*) as days
    from core.branch_reports r join locs l on l.id = r.location_id
    where r.report_date between p_from and p_to group by l.branch_id
  )
  select b.id, b.name,
         coalesce(pos.amount, 0) - coalesce(refunds.amount, 0),
         coalesce(outlets.amount, 0),
         coalesce(stock.damaged, 0)::integer,
         coalesce(stock.count_diff, 0)::integer,
         coalesce(closing.cash_diff, 0),
         coalesce(closing.days, 0)::integer
  from core.branches b
  left join pos on pos.branch_id = b.id
  left join refunds on refunds.branch_id = b.id
  left join outlets on outlets.branch_id = b.id
  left join stock on stock.branch_id = b.id
  left join closing on closing.branch_id = b.id
  where b.is_active
    and (pos.branch_id is not null or outlets.branch_id is not null or stock.branch_id is not null or closing.branch_id is not null
         or b.id in (select l.branch_id from core.inventory_locations l where l.id = any (core.permitted_location_ids('sales.view'))))
  order by b.name
$$;

revoke all on function core.branch_performance(date, date) from public, anon;
grant execute on function core.branch_performance(date, date) to authenticated, service_role;

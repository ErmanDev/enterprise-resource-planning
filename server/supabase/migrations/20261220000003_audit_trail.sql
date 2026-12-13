-- =====================================================================
-- Audit trail page (management's additional requirements, section 2.5):
-- who, in which role, when, what kind of record, which one, and what
-- changed. Only holders of audit.view see it (RLS on audit.activity_log).
--
-- Quantities live on lines that are never edited, so for stock movements
-- and dispatches the lines are added here.
-- =====================================================================
create view hr.v_audit_trail with (security_invoker = true) as
select a.id, a.occurred_at, a.actor_employee_id,
       case when e.id is not null then e.first_name || ' ' || e.last_name else 'System' end as actor_name,
       e.ref_no as actor_ref, a.actor_roles as active_role,
       a.table_name, a.action, a.record_id,
       coalesce(a.new_data ->> 'ref_no', a.old_data ->> 'ref_no', a.new_data ->> 'name', a.old_data ->> 'name') as record_ref,
       a.changed_columns, a.old_data, a.new_data,
       case a.table_name
         when 'stock_movements' then (
           select jsonb_agg(jsonb_build_object('place', l.name, 'product', p.name, 'qty', sl.qty) order by p.name, sl.qty)
           from core.stock_movement_lines sl
           join core.products p on p.id = sl.product_id
           join core.inventory_locations l on l.id = sl.location_id
           where sl.movement_id = a.record_id::uuid)
         when 'dispatches' then (
           select jsonb_agg(jsonb_build_object('place', null, 'product', p.name, 'qty', dl.qty) order by p.name)
           from core.dispatch_lines dl join core.products p on p.id = dl.product_id
           where dl.dispatch_id = a.record_id::uuid)
       end as lines
from audit.activity_log a
left join hr.employees e on e.id = a.actor_employee_id;

revoke all on hr.v_audit_trail from public, anon;
grant select on hr.v_audit_trail to authenticated, service_role;

-- Filtering by kind of record within a period.
create index activity_log_table_idx on audit.activity_log (table_name, occurred_at desc);

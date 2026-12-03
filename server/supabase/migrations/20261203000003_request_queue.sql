-- =====================================================================
-- Approvals screen: one read model for pending, decided and "my" requests.
-- security_invoker => each viewer only sees requests (and employees)
-- their RLS policies allow.
-- =====================================================================

-- History is listed newest decision first.
create index change_requests_decided_idx on hr.change_requests (decided_at desc)
  where status <> 'pending';

create view hr.v_request_queue with (security_invoker = true) as
select cr.id,
       cr.ref_no,
       cr.request_type,
       cr.payload,
       cr.reason,
       cr.status,
       cr.requested_at,
       cr.decided_at,
       cr.decision_note,
       cr.requested_by,
       rq.first_name || ' ' || rq.last_name  as requested_by_name,
       cr.decided_by,
       dc.first_name || ' ' || dc.last_name  as decided_by_name,
       e.id                                   as employee_id,
       e.ref_no                               as employee_ref_no,
       e.first_name || ' ' || e.last_name     as employee_name,
       e.position_title,
       e.status                               as employee_status,
       e.branch_id,
       coalesce(b.name, 'Head office')        as branch_name
from hr.change_requests cr
join hr.employees e        on e.id = cr.employee_id
left join core.branches b  on b.id = e.branch_id
left join hr.employees rq  on rq.id = cr.requested_by
left join hr.employees dc  on dc.id = cr.decided_by;

grant select on hr.v_request_queue to authenticated;
grant all    on hr.v_request_queue to service_role;

-- =====================================================================
-- decide_request: (1) a role can't be granted to a rejected or deactivated
-- employee; (2) rejecting a new account closes that person's other pending
-- requests, so nothing is left in the queue for someone who was turned down.
-- =====================================================================
create or replace function hr.decide_request(
  p_request_id uuid,
  p_approve    boolean,
  p_note       text default null
)
returns hr.change_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_req hr.change_requests;
begin
  if v_me is null then
    raise exception 'Only active employees can decide requests' using errcode = '42501';
  end if;
  if not hr.has_permission('hr.request.approve') then
    raise exception 'You are not allowed to approve or reject requests' using errcode = '42501';
  end if;

  select * into v_req from hr.change_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'Request % is already %', v_req.ref_no, v_req.status;
  end if;
  if v_req.employee_id = v_me then
    raise exception 'You cannot decide a request about yourself' using errcode = '42501';
  end if;
  if v_req.requested_by = v_me and not hr.has_permission('hr.request.approve_own') then
    raise exception 'You cannot approve your own request' using errcode = '42501';
  end if;

  if p_approve then
    case v_req.request_type
      when 'new_account' then
        update hr.employees
           set status = 'active', approved_at = now(), approved_by = v_me
         where id = v_req.employee_id and status = 'pending';
        if not found then raise exception 'Employee is no longer pending'; end if;

      when 'role_grant' then
        if exists (select 1 from hr.employees
                   where id = v_req.employee_id and status in ('rejected', 'deactivated')) then
          raise exception 'Roles cannot be granted to a rejected or deactivated employee';
        end if;
        insert into hr.employee_roles (employee_id, role_id, branch_id, granted_by, request_id)
        values (v_req.employee_id,
                (v_req.payload ->> 'role_id')::uuid,
                (v_req.payload ->> 'branch_id')::uuid,
                v_me,
                v_req.id);

      when 'role_revoke' then
        update hr.employee_roles
           set revoked_at = now(), revoked_by = v_me
         where id = (v_req.payload ->> 'employee_role_id')::uuid
           and employee_id = v_req.employee_id
           and revoked_at is null;
        if not found then raise exception 'Role assignment not found or already revoked'; end if;

      when 'branch_transfer' then
        update hr.employees
           set branch_id = (v_req.payload ->> 'branch_id')::uuid
         where id = v_req.employee_id;

      when 'suspension' then
        update hr.employees set status = 'suspended'
         where id = v_req.employee_id and status = 'active';
        if not found then raise exception 'Only active employees can be suspended'; end if;

      when 'reactivation' then
        update hr.employees set status = 'active', date_separated = null, separation_reason = null
         where id = v_req.employee_id and status in ('suspended', 'deactivated');
        if not found then raise exception 'Only suspended or deactivated employees can be reactivated'; end if;

      when 'deactivation' then
        update hr.employees
           set status = 'deactivated',
               date_separated = coalesce((v_req.payload ->> 'date_separated')::date, current_date),
               separation_reason = v_req.payload ->> 'reason'
         where id = v_req.employee_id and status in ('active', 'suspended');
        if not found then raise exception 'Only active or suspended employees can be deactivated'; end if;
    end case;
  elsif v_req.request_type = 'new_account' then
    update hr.employees set status = 'rejected'
     where id = v_req.employee_id and status = 'pending';
    -- Nothing else can apply to someone who was not approved.
    update hr.change_requests
       set status = 'rejected', decided_by = v_me, decided_at = now(),
           decision_note = 'Closed automatically: account not approved'
     where employee_id = v_req.employee_id and status = 'pending' and id <> v_req.id;
  end if;

  update hr.change_requests
     set status        = case when p_approve then 'approved'::hr.request_status else 'rejected'::hr.request_status end,
         decided_by    = v_me,
         decided_at    = now(),
         decision_note = p_note
   where id = v_req.id
  returning * into v_req;

  return v_req;
end;
$$;

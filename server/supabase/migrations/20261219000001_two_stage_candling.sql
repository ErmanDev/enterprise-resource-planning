-- =====================================================================
-- Two-stage candling (management's pilot feedback, section 2).
--
-- A batch is candled twice, and every egg is accounted for each time:
--
--   first   eggs loaded           = balut + penoy + damaged or rejected
--   final   balut after the first = balut + more penoy + more damaged
--
-- The final candling only takes what changed since the first, so the same
-- damaged egg is never deducted twice. Penoy goes into stock at the candling
-- that found it; balut goes into stock at the final candling, ready for
-- cooking or dispatch, and closes the batch.
--
--   First-candling recovery = balut at the first candling ÷ eggs loaded
--   Recovery                = (final balut + all penoy) ÷ eggs loaded
--
-- Replaces record_candling and harvest_batch. The harvests table stays: the
-- final candling writes it (costing reads it). Candlings recorded before this
-- keep their numbers: the earliest of a batch is its first candling, any
-- later one is an extra check ('check').
-- =====================================================================

alter table core.candlings add column stage text not null default 'check' check (stage in ('first', 'final', 'check'));
alter table core.candlings add column balut integer check (balut >= 0);
alter table core.candlings add column movement_id uuid references core.stock_movements (id);  -- the stock this candling added
alter table core.candlings alter column stage drop default;
comment on column core.candlings.infertile is 'Penoy found at this candling';
comment on column core.candlings.dead is 'Damaged or rejected at this candling';

update core.candlings c
set stage = 'first', balut = b.eggs - c.infertile - c.dead
from core.incubation_batches b
where b.id = c.batch_id
  and c.id = (select x.id from core.candlings x where x.batch_id = c.batch_id order by x.candled_on, x.created_at, x.id limit 1);

create unique index candlings_batch_stage_key on core.candlings (batch_id, stage) where stage <> 'check';
create index candlings_movement_idx on core.candlings (movement_id);

drop function core.record_candling(uuid, date, integer, integer, text);
drop function core.harvest_batch(uuid, date, integer, integer, uuid, text);

-- Where candled output goes, and whether the caller may record there.
create function core.check_candling(p_batch core.incubation_batches, p_day date, p_location_id uuid, p_needs_location boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_loc core.inventory_locations;
begin
  if hr.current_employee_id() is null or not hr.has_permission('production.record') then
    raise exception 'You are not allowed to record candling' using errcode = '42501';
  end if;
  if p_batch.id is null then
    raise exception 'Batch not found';
  end if;
  if p_day is null or p_day < p_batch.loaded_on or p_day > (core.manila_now())::date then
    raise exception 'Candling is between the loading day and today';
  end if;
  if p_day < (core.manila_now())::date - 7 then
    raise exception 'Candling older than a week can''t be added';
  end if;
  if p_needs_location then
    select * into v_loc from core.inventory_locations where id = p_location_id;
    if not found or not v_loc.is_active or v_loc.kind not in ('production', 'cooking', 'warehouse') then
      raise exception 'Choose where the balut and penoy go: an open production area, cooking area or warehouse';
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- First candling: every egg loaded is balut, penoy or rejected.
-- ---------------------------------------------------------------------
create function core.first_candling(
  p_batch_id    uuid,
  p_candled_on  date,
  p_balut       integer,
  p_penoy       integer,
  p_rejected    integer,
  p_location_id uuid default null,   -- where the penoy goes; needed when there is any
  p_note        text default null
)
returns core.candlings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch core.incubation_batches;
  v_mov   core.stock_movements;
  v_row   core.candlings;
begin
  -- Locked so two people candling the same batch can't both record it.
  select * into v_batch from core.incubation_batches where id = p_batch_id for update;
  perform core.check_candling(v_batch, p_candled_on, p_location_id, coalesce(p_penoy, 0) > 0);
  if exists (select 1 from core.candlings where batch_id = p_batch_id) then
    raise exception '% already has its first candling', v_batch.ref_no;
  end if;
  if p_balut is null or p_penoy is null or p_rejected is null or p_balut < 0 or p_penoy < 0 or p_rejected < 0 then
    raise exception 'Enter the balut, penoy and damaged eggs (0 if none)';
  end if;
  if p_balut + p_penoy + p_rejected <> v_batch.eggs then
    raise exception '% eggs were loaded in %, but balut + penoy + damaged is %. Count again.', v_batch.eggs, v_batch.ref_no, p_balut + p_penoy + p_rejected;
  end if;

  if p_penoy > 0 then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('harvest', p_candled_on, 'First candling of ' || v_batch.ref_no, hr.current_employee_id()) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    values (v_mov.id, p_location_id, (core.product_of('penoy')).id, p_penoy, p_candled_on);
  end if;
  insert into core.candlings (batch_id, stage, candled_on, balut, infertile, dead, movement_id, note, created_by)
  values (p_batch_id, 'first', p_candled_on, p_balut, p_penoy, p_rejected, v_mov.id, nullif(btrim(p_note), ''), hr.current_employee_id())
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Final candling: the balut left after the first is balut, more penoy or
-- more rejects. The balut goes into stock and the batch is closed.
-- ---------------------------------------------------------------------
create function core.final_candling(
  p_batch_id    uuid,
  p_candled_on  date,
  p_balut       integer,
  p_penoy       integer,    -- found since the first candling
  p_rejected    integer,    -- damaged or rejected since the first candling
  p_location_id uuid,
  p_note        text default null
)
returns core.harvests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_batch   core.incubation_batches;
  v_left    integer;
  v_penoy   integer;   -- all penoy of the batch before this candling
  v_unstock integer;   -- of that, not yet in stock (candled before penoy was stocked at candling)
  v_last    date;
  v_mov     core.stock_movements;
  v_row     core.harvests;
begin
  select * into v_batch from core.incubation_batches where id = p_batch_id for update;
  perform core.check_candling(v_batch, p_candled_on, p_location_id, true);
  if exists (select 1 from core.harvests where batch_id = p_batch_id) then
    raise exception '% already has its final candling', v_batch.ref_no;
  end if;
  select v_batch.eggs - sum(infertile + dead), sum(infertile), coalesce(sum(infertile) filter (where movement_id is null), 0), max(candled_on)
  into v_left, v_penoy, v_unstock, v_last
  from core.candlings where batch_id = p_batch_id;
  if v_last is null then
    raise exception 'Record the first candling of % before the final one', v_batch.ref_no;
  end if;
  if p_candled_on < v_last then
    raise exception 'The final candling can''t be before the first (%)', to_char(v_last, 'Mon DD');
  end if;
  if p_balut is null or p_penoy is null or p_rejected is null or p_balut < 0 or p_penoy < 0 or p_rejected < 0 then
    raise exception 'Enter the balut, and the penoy and damaged eggs found since the first candling (0 if none)';
  end if;
  if p_balut + p_penoy + p_rejected <> v_left then
    raise exception '% had % balut left after the first candling, but balut + penoy + damaged is %. Count only what changed since then.',
      v_batch.ref_no, v_left, p_balut + p_penoy + p_rejected;
  end if;

  if p_balut + p_penoy + v_unstock > 0 then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('harvest', p_candled_on, 'Final candling of ' || v_batch.ref_no, v_me) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, p_location_id, x.product_id, x.qty, p_candled_on
    from (values ((core.product_of('raw_balut')).id, p_balut), ((core.product_of('penoy')).id, p_penoy + v_unstock)) as x (product_id, qty)
    where x.qty > 0
    order by x.product_id;
  end if;

  insert into core.candlings (batch_id, stage, candled_on, balut, infertile, dead, movement_id, note, created_by)
  values (p_batch_id, 'final', p_candled_on, p_balut, p_penoy, p_rejected, v_mov.id, nullif(btrim(p_note), ''), v_me);
  insert into core.harvests (batch_id, harvested_on, balut, penoy, rejects, location_id, movement_id, note, created_by)
  values (p_batch_id, p_candled_on, p_balut, v_penoy + p_penoy, v_batch.eggs - p_balut - v_penoy - p_penoy, p_location_id, v_mov.id,
          nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function core.check_candling(core.incubation_batches, date, uuid, boolean) from public, anon, authenticated;
revoke all on function core.first_candling(uuid, date, integer, integer, integer, uuid, text),
                       core.final_candling(uuid, date, integer, integer, integer, uuid, text) from public, anon;
grant execute on function core.first_candling(uuid, date, integer, integer, integer, uuid, text),
                          core.final_candling(uuid, date, integer, integer, integer, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Cooking from a batch can't use more balut than the batch gave.
-- ---------------------------------------------------------------------
-- Rewrites part of an existing function, whichever line endings it was saved with.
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

select pg_temp.patch('core.record_cooking(uuid, uuid, date, integer, integer, uuid, text)', $q$    raise exception 'That batch has not been harvested';
  end if;$q$, $q$    raise exception 'That batch has not had its final candling';
  end if;
  if p_batch_id is not null then
    -- Locked so two cookings of the same batch can't both take what is left.
    select h.balut - coalesce((select sum(c.raw_in) from core.cookings c where c.batch_id = p_batch_id), 0) into v_on
    from (select balut from core.harvests where batch_id = p_batch_id for update) h;
    if p_raw_in > v_on then
      raise exception 'That batch has only % balut not yet cooked', v_on;
    end if;
  end if;$q$);

-- ---------------------------------------------------------------------
-- Per-batch report (new columns at the end). Final numbers come from the
-- harvest, so batches harvested before this still show them.
-- ---------------------------------------------------------------------
create or replace view core.v_batches with (security_invoker = true) as
select b.id, b.ref_no, b.loaded_on, b.created_at, b.eggs, b.note,
       b.incubator_id, i.name as incubator_name, b.supplier_id, s.name as supplier_name,
       b.location_id, l.name as location_name,
       c.candlings, c.infertile, c.dead,
       case when h.batch_id is null then b.eggs - c.infertile - c.dead else 0 end as in_incubator,
       ((core.manila_now())::date - b.loaded_on) as day,
       case when h.batch_id is null then case when f.id is null then b.loaded_on + 7 else b.loaded_on + 14 end end as next_candling_on,
       b.loaded_on + 17 as ready_on,
       c.results, n.full_name as loaded_by,
       h.harvested_on, h.balut, h.penoy, h.rejects,
       round((h.balut + h.penoy) * 100.0 / b.eggs, 1) as recovery,
       f.candled_on as first_on, f.balut as first_balut, f.infertile as first_penoy, f.dead as first_rejected, fn.full_name as first_by,
       round(f.balut * 100.0 / b.eggs, 1) as first_recovery,
       b.eggs - c.before_final as left_after_first,
       case when h.batch_id is not null then b.eggs - c.before_final - h.balut end as lost_since_first,
       hn.full_name as final_by,
       case when h.batch_id is not null then k.cooked end as cooked,
       h.balut - k.raw_used as uncooked
from core.incubation_batches b
join core.incubators i on i.id = b.incubator_id
join core.suppliers s on s.id = b.supplier_id
join core.inventory_locations l on l.id = b.location_id
cross join lateral (
  select count(*)::integer as candlings, coalesce(sum(x.infertile), 0)::integer as infertile, coalesce(sum(x.dead), 0)::integer as dead,
         coalesce(sum(x.infertile + x.dead) filter (where x.stage <> 'final'), 0)::integer as before_final,
         coalesce(jsonb_agg(jsonb_build_object('stage', x.stage, 'candled_on', x.candled_on, 'day', x.candled_on - b.loaded_on, 'balut', x.balut,
                                               'infertile', x.infertile, 'dead', x.dead, 'note', x.note, 'by', cn.full_name)
                            order by x.candled_on, x.created_at), '[]') as results
  from core.candlings x
  left join hr.v_staff_names cn on cn.id = x.created_by
  where x.batch_id = b.id
) c
left join core.candlings f on f.batch_id = b.id and f.stage = 'first'
left join hr.v_staff_names fn on fn.id = f.created_by
left join core.harvests h on h.batch_id = b.id
left join hr.v_staff_names hn on hn.id = h.created_by
left join hr.v_staff_names n on n.id = b.created_by
cross join lateral (
  select coalesce(sum(x.cooked_out), 0)::integer as cooked, coalesce(sum(x.raw_in), 0)::integer as raw_used
  from core.cookings x where x.batch_id = b.id
) k;

-- ---------------------------------------------------------------------
-- Recovery by supplier, loading date or the person who did the first
-- candling, over batches loaded in the period (runs as the caller).
-- The per-batch view of the same thing is v_batches.
-- ---------------------------------------------------------------------
drop function core.recovery_by_supplier(date, date);
create function core.candling_recovery(p_from date, p_to date, p_by text default 'supplier')
returns table (
  label          text,
  batches        integer,
  eggs           integer,   -- eggs loaded
  first_eggs     integer,   -- of those, in batches that had their first candling
  first_balut    integer,
  first_penoy    integer,
  first_rejected integer,
  final_eggs     integer,   -- of those loaded, in batches that had their final candling
  final_balut    integer,
  penoy          integer,   -- both candlings
  rejected       integer
)
language sql
stable
set search_path = ''
as $$
  select case p_by when 'date' then to_char(b.loaded_on, 'YYYY-MM-DD') when 'person' then coalesce(n.full_name, 'Not candled yet') else s.name end,
         count(*)::integer, sum(b.eggs)::integer,
         coalesce(sum(b.eggs) filter (where f.id is not null), 0)::integer,
         coalesce(sum(f.balut), 0)::integer, coalesce(sum(f.infertile), 0)::integer, coalesce(sum(f.dead), 0)::integer,
         coalesce(sum(b.eggs) filter (where h.batch_id is not null), 0)::integer,
         coalesce(sum(h.balut), 0)::integer, coalesce(sum(h.penoy), 0)::integer, coalesce(sum(h.rejects), 0)::integer
  from core.incubation_batches b
  join core.suppliers s on s.id = b.supplier_id
  left join core.candlings f on f.batch_id = b.id and f.stage = 'first'
  left join hr.v_staff_names n on n.id = f.created_by
  left join core.harvests h on h.batch_id = b.id
  where b.loaded_on between p_from and p_to
  group by 1
  order by 1
$$;
revoke all on function core.candling_recovery(date, date, text) from public, anon;
grant execute on function core.candling_recovery(date, date, text) to authenticated, service_role;

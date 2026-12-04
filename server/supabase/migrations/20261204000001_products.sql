-- =====================================================================
-- Products and selling prices (concept paper, Phase 1: "Establish products").
--
-- Prices are a history, never edited: a change is a new row with the date it
-- takes effect. A sale can therefore always be priced as of its own date, and
-- changing today's price never changes yesterday's records.
-- =====================================================================

create type core.product_category as enum ('cooked_balut', 'raw_balut', 'penoy', 'fresh_egg', 'other');
create type core.price_channel    as enum ('retail', 'wholesale');

create table core.products (
  id         uuid primary key default gen_random_uuid(),
  ref_no     text not null unique,
  name       text not null check (btrim(name) <> ''),
  category   core.product_category not null,
  unit       text not null default 'piece' check (btrim(unit) <> ''),
  is_active  boolean not null default true,
  created_by uuid references hr.employees (id),
  updated_by uuid references hr.employees (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index products_name_key      on core.products (lower(btrim(name)));
create index        products_created_by_idx on core.products (created_by);
create index        products_updated_by_idx on core.products (updated_by);

create table core.product_prices (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references core.products (id),
  channel        core.price_channel not null,
  branch_id      uuid references core.branches (id),  -- null = company-wide
  price          numeric(12, 2) not null check (price >= 0),
  effective_from date not null,
  note           text,
  created_by     uuid references hr.employees (id),
  created_at     timestamptz not null default clock_timestamp()  -- orders same-day corrections, even within one transaction
);
-- Serves "price of X on day D": newest row at or before D wins (same day: last entered).
create index product_prices_lookup_idx     on core.product_prices (product_id, channel, branch_id, effective_from desc, created_at desc);
create index product_prices_branch_idx     on core.product_prices (branch_id);
create index product_prices_created_by_idx on core.product_prices (created_by);

create trigger products_ref_no before insert on core.products for each row execute function core.assign_ref_no('PRD');
create trigger products_stamp  before insert or update on core.products for each row execute function core.stamp();
create trigger products_audit       after insert or update or delete on core.products       for each row execute function audit.log_change();
create trigger product_prices_audit after insert or update or delete on core.product_prices for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('product.manage',       'Add products, rename them, change their unit, deactivate them'),
  ('product.price.manage', 'Set selling prices (company-wide, or for an assigned branch)');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
cross join (values ('product.manage'), ('product.price.manage')) as p (code)
where r.code = 'ceo'
   or (r.code in ('coo', 'system_admin') and p.code = 'product.manage');

-- ---------------------------------------------------------------------
-- Price of a product on a day. A branch's own price beats the company-wide one.
-- shortcut: a branch price stays until a newer branch price replaces it; to follow
-- the company price again, set the branch price to the same amount.
-- ---------------------------------------------------------------------
create function core.price_on(p_product_id uuid, p_channel core.price_channel, p_branch_id uuid, p_day date)
returns numeric
language sql
stable
set search_path = ''
as $$
  select pp.price
  from core.product_prices pp
  where pp.product_id = p_product_id
    and pp.channel = p_channel
    and pp.effective_from <= p_day
    and (pp.branch_id = p_branch_id or pp.branch_id is null)
  order by (pp.branch_id is not null) desc, pp.effective_from desc, pp.created_at desc
  limit 1
$$;

-- ---------------------------------------------------------------------
-- Set a price from a date on. Today or later only: the past stays as it was.
-- ---------------------------------------------------------------------
create function core.set_price(
  p_product_id     uuid,
  p_channel        core.price_channel,
  p_price          numeric,
  p_effective_from date,
  p_branch_id      uuid default null,
  p_note           text default null
)
returns core.product_prices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.product_prices;
begin
  if v_me is null then
    raise exception 'Only active employees can set prices' using errcode = '42501';
  end if;
  if not hr.has_permission('product.price.manage', p_branch_id) then
    raise exception 'You are not allowed to set this price' using errcode = '42501';
  end if;
  if not exists (select 1 from core.products where id = p_product_id and is_active) then
    raise exception 'Product not found or no longer active' using errcode = 'P0002';
  end if;
  if p_branch_id is not null and not exists (select 1 from core.branches where id = p_branch_id and is_active) then
    raise exception 'Branch not found or no longer active' using errcode = 'P0002';
  end if;
  if p_price is null or p_price < 0 then
    raise exception 'Enter a price of zero or more';
  end if;
  if p_effective_from is null or p_effective_from < (core.manila_now())::date then
    raise exception 'A price can start today or later, not in the past';
  end if;

  insert into core.product_prices (product_id, channel, branch_id, price, effective_from, note, created_by)
  values (p_product_id, p_channel, p_branch_id, round(p_price, 2), p_effective_from, nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Read models (security_invoker: RLS decides)
-- ---------------------------------------------------------------------
create view core.v_products with (security_invoker = true) as
select p.id, p.ref_no, p.name, p.category, p.unit, p.is_active,
       core.price_on(p.id, 'retail', null, (core.manila_now())::date)    as retail_price,
       core.price_on(p.id, 'wholesale', null, (core.manila_now())::date) as wholesale_price,
       (select count(distinct (pp.channel, pp.branch_id)) from core.product_prices pp
         where pp.product_id = p.id and pp.branch_id is not null)          as branch_prices,
       (select min(pp.effective_from) from core.product_prices pp
         where pp.product_id = p.id and pp.effective_from > (core.manila_now())::date) as next_change_on
from core.products p;

-- Every price ever set, with whether it is in force today, scheduled, or replaced.
create view core.v_product_prices with (security_invoker = true) as
select pp.id, pp.product_id, pp.channel, pp.branch_id,
       coalesce(b.name, 'All branches') as branch_name,
       pp.price, pp.effective_from, pp.note, pp.created_at,
       s.full_name as set_by_name,
       case
         when pp.effective_from > (core.manila_now())::date then 'scheduled'
         when row_number() over (
                partition by pp.product_id, pp.channel, pp.branch_id, (pp.effective_from <= (core.manila_now())::date)
                order by pp.effective_from desc, pp.created_at desc) = 1 then 'current'
         else 'replaced'
       end as state
from core.product_prices pp
left join core.branches b on b.id = pp.branch_id
left join hr.v_staff_names s on s.id = pp.created_by;

-- ---------------------------------------------------------------------
-- RLS and grants: products like branches; prices only through set_price.
-- ---------------------------------------------------------------------
alter table core.products       enable row level security;
alter table core.product_prices enable row level security;

create policy products_read  on core.products for select to authenticated
  using ((select hr.current_employee_id()) is not null);
create policy products_write on core.products for insert to authenticated
  with check ((select hr.has_permission('product.manage')));
create policy products_edit  on core.products for update to authenticated
  using ((select hr.has_permission('product.manage')))
  with check ((select hr.has_permission('product.manage')));

create policy product_prices_read on core.product_prices for select to authenticated
  using ((select hr.current_employee_id()) is not null);

revoke all on core.products, core.product_prices, core.v_products, core.v_product_prices from anon, authenticated;
grant select on core.products, core.product_prices, core.v_products, core.v_product_prices to authenticated;
grant insert (name, category, unit, is_active) on core.products to authenticated;
grant update (name, unit, is_active)           on core.products to authenticated;

revoke all on function core.price_on(uuid, core.price_channel, uuid, date),
  core.set_price(uuid, core.price_channel, numeric, date, uuid, text) from public, anon;
grant execute on function core.price_on(uuid, core.price_channel, uuid, date),
  core.set_price(uuid, core.price_channel, numeric, date, uuid, text) to authenticated, service_role;

grant all on core.products, core.product_prices, core.v_products, core.v_product_prices to service_role;

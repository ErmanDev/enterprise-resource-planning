-- =====================================================================
-- Employee IDs: the National ID (PhilSys) as its own document type, and
-- photos of the front and back of an ID.
--
-- A photo of an ID shows the number, birth date and address at once, so
-- it is restricted like the rest of the government ID details (RA 10173):
--   * HR and the CEO (hr.document.manage) add photos.
--   * Only the employee, and people with hr.sensitive.view, open them.
--     Opening goes through hr.open_id_photos(), which asks others for a
--     reason and writes it to the log the employee can see. Storage only
--     hands over the photo within 10 minutes of that log entry.
--   * A replaced photo stays in storage but nobody can open it any more.
--
-- Photos are for national_id, government_id and drivers_license. The type
-- is compared as text: a value added to an enum can't be used in the same
-- transaction.
-- =====================================================================

alter type hr.document_type add value if not exists 'national_id' before 'government_id';

-- file_path (there since the start, never used) is the front.
alter table hr.employee_documents add column back_path text;
comment on column hr.employee_documents.file_path is 'Front photo of an ID, in the employee-ids bucket. Set by hr.attach_id_photo()';
comment on column hr.employee_documents.back_path is 'Back photo of an ID, in the employee-ids bucket. Set by hr.attach_id_photo()';
revoke insert (file_path), update (file_path) on hr.employee_documents from authenticated;

-- A National ID, number included, is for the employee, HR and the CEO, not for every document viewer.
alter policy employee_documents_read on hr.employee_documents
  using (
    employee_id = (select hr.current_employee_id())
    or (
      (doc_type::text <> 'national_id' or (select hr.has_permission('hr.sensitive.view')))
      and (
        (select hr.has_permission('hr.document.view'))
        or employee_id in (
          select e.id from hr.employees e
          where e.branch_id = any ((select hr.permitted_branch_ids('hr.document.view'))::uuid[])
        )
      )
    )
  );

-- The audit trail says that a National ID was added or changed, never its number.
drop trigger employee_documents_audit on hr.employee_documents;
create trigger employee_documents_audit after insert or update on hr.employee_documents
  for each row when (new.doc_type::text <> 'national_id') execute function audit.log_change();
create trigger employee_documents_audit_restricted after insert or update on hr.employee_documents
  for each row when (new.doc_type::text = 'national_id') execute function audit.log_change('redact');
create trigger employee_documents_audit_delete after delete on hr.employee_documents
  for each row execute function audit.log_change('redact');

-- Which ID was opened; empty for the restricted HR record itself.
alter table audit.sensitive_access_log add column document_id uuid;

create function hr.has_id_photos(p_type hr.document_type)
returns boolean
language sql
stable
set search_path = ''
as $$ select p_type::text in ('national_id', 'government_id', 'drivers_license') $$;

-- ---------------------------------------------------------------------
-- Opening: logged first, then the number and where the photos are
-- ---------------------------------------------------------------------
create function hr.open_id_photos(p_document_id uuid, p_purpose text default null)
returns table (doc_number text, front_path text, back_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_doc hr.employee_documents;
begin
  if v_me is null then
    raise exception 'Only active employees can view HR records' using errcode = '42501';
  end if;
  select * into v_doc from hr.employee_documents d where d.id = p_document_id;
  if not found or (v_doc.employee_id <> v_me and not hr.has_permission('hr.sensitive.view')) then
    raise exception 'You are not allowed to open this ID' using errcode = '42501';
  end if;
  if not hr.has_id_photos(v_doc.doc_type) then
    raise exception 'This kind of document has no photos';
  end if;
  if v_doc.employee_id <> v_me and coalesce(btrim(p_purpose), '') = '' then
    raise exception 'Say why you are opening this ID';
  end if;

  insert into audit.sensitive_access_log (viewer_employee_id, employee_id, purpose, document_id)
  values (v_me, v_doc.employee_id,
          (case v_doc.doc_type::text when 'national_id' then 'National ID' when 'drivers_license' then 'Driver''s license' else 'Government ID' end)
            || coalesce(': ' || nullif(btrim(p_purpose), ''), ''),
          p_document_id);

  return query select v_doc.doc_number, v_doc.file_path, v_doc.back_path;
end;
$$;

-- ---------------------------------------------------------------------
-- Adding or replacing a side, after the upload to <document id>/
-- ---------------------------------------------------------------------
create function hr.attach_id_photo(p_document_id uuid, p_side text, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_doc hr.employee_documents;
begin
  if not hr.has_permission('hr.document.manage') then
    raise exception 'You are not allowed to add ID photos' using errcode = '42501';
  end if;
  select * into v_doc from hr.employee_documents where id = p_document_id for update;
  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if not hr.has_id_photos(v_doc.doc_type) then
    raise exception 'This kind of document has no photos';
  end if;
  if not v_doc.is_active then
    raise exception '% is archived. Restore it first.', v_doc.ref_no;
  end if;
  if p_side is null or p_side not in ('front', 'back') then
    raise exception 'A photo is the front or the back';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> p_document_id::text
     or not exists (select 1 from storage.objects where bucket_id = 'employee-ids' and name = p_path) then
    raise exception 'The photo didn''t upload. Try again.';
  end if;
  if p_path in (v_doc.file_path, v_doc.back_path) then
    raise exception 'That photo is already on this ID';
  end if;

  if p_side = 'front' then
    update hr.employee_documents set file_path = p_path where id = p_document_id;
  else
    update hr.employee_documents set back_path = p_path where id = p_document_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('employee-ids', 'employee-ids', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

-- A current photo, whose ID this person opened (and so logged) in the last 10 minutes.
create function hr.can_read_id_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from audit.sensitive_access_log l
    join hr.employee_documents d on d.id = l.document_id
    where l.viewer_employee_id = hr.current_employee_id()
      and l.occurred_at > now() - interval '10 minutes'
      and p_name in (d.file_path, d.back_path)
      and (d.employee_id = l.viewer_employee_id or hr.has_permission('hr.sensitive.view'))
  )
$$;

create function hr.can_add_id_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select hr.has_permission('hr.document.manage') and exists (
    select 1 from hr.employee_documents d
    where d.id::text = split_part(p_name, '/', 1) and d.is_active and hr.has_id_photos(d.doc_type)
  )
$$;

create policy employee_ids_read on storage.objects for select to authenticated
  using (bucket_id = 'employee-ids' and hr.can_read_id_photo(name));
create policy employee_ids_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'employee-ids' and hr.can_add_id_photo(name));

revoke all on function hr.has_id_photos(hr.document_type), hr.open_id_photos(uuid, text), hr.attach_id_photo(uuid, text, text),
                       hr.can_read_id_photo(text), hr.can_add_id_photo(text) from public, anon;
grant execute on function hr.has_id_photos(hr.document_type), hr.open_id_photos(uuid, text), hr.attach_id_photo(uuid, text, text),
                          hr.can_read_id_photo(text), hr.can_add_id_photo(text) to authenticated, service_role;

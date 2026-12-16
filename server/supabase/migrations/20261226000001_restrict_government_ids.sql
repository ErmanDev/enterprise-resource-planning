-- =====================================================================
-- Government IDs (SSS / UMID, PhilHealth, Pag-IBIG, TIN, passport...) are
-- as restricted as the National ID: only the employee, HR and the CEO see
-- them, and the audit trail never holds their number. The same numbers
-- were already restricted in hr.employee_sensitive (RA 10173).
--
-- A driver's license stays visible to document viewers of the branch:
-- a manager has to know that a driver's license is valid.
-- =====================================================================

alter policy employee_documents_read on hr.employee_documents
  using (
    employee_id = (select hr.current_employee_id())
    or (
      (doc_type not in ('national_id', 'government_id') or (select hr.has_permission('hr.sensitive.view')))
      and (
        (select hr.has_permission('hr.document.view'))
        or employee_id in (
          select e.id from hr.employees e
          where e.branch_id = any ((select hr.permitted_branch_ids('hr.document.view'))::uuid[])
        )
      )
    )
  );

drop trigger employee_documents_audit on hr.employee_documents;
create trigger employee_documents_audit after insert or update on hr.employee_documents
  for each row when (new.doc_type not in ('national_id', 'government_id')) execute function audit.log_change();
drop trigger employee_documents_audit_restricted on hr.employee_documents;
create trigger employee_documents_audit_restricted after insert or update on hr.employee_documents
  for each row when (new.doc_type in ('national_id', 'government_id')) execute function audit.log_change('redact');

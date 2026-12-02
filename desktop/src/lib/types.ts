// Row types for the views and functions the desktop app reads.
// Replace with `supabase gen types` output once the local stack is running.

export type EmployeeStatus = "pending" | "active" | "suspended" | "deactivated" | "rejected";

export type RequestType =
  | "new_account"
  | "role_grant"
  | "role_revoke"
  | "branch_transfer"
  | "suspension"
  | "reactivation"
  | "deactivation";

export interface MyProfile {
  employee_id: string;
  ref_no: string;
  first_name: string;
  last_name: string;
  position_title: string;
  status: EmployeeStatus;
  branch_id: string | null;
  branch_name: string | null;
}

export interface MyPermission {
  permission_code: string;
  branch_id: string | null;
}

export interface DashboardCounts {
  employees_active: number;
  employees_pending: number;
  employees_suspended: number;
  requests_pending: number;
  documents_expiring: number;
  accounts_without_login: number;
}

export interface PendingRequest {
  id: string;
  ref_no: string;
  request_type: RequestType;
  payload: Record<string, string | null>;
  reason: string | null;
  requested_at: string;
  employee_id: string;
  employee_ref_no: string;
  employee_name: string;
  position_title: string;
  branch_id: string | null;
  branch_name: string | null;
  requested_by_name: string;
}

export interface HeadcountRow {
  business_unit_id: string;
  branch_id: string | null;
  branch_name: string;
  status: EmployeeStatus;
  employees: number;
}

export interface ExpiringDocument {
  id: string;
  ref_no: string;
  doc_type: string;
  doc_number: string | null;
  expires_on: string;
  days_left: number;
  employee_id: string;
  employee_ref_no: string;
  employee_name: string;
  branch_id: string | null;
}

export interface ActivityRow {
  id: number;
  occurred_at: string;
  table_name: string;
  action: "INSERT" | "UPDATE" | "DELETE";
  record_id: string | null;
  changed_columns: string[] | null;
  actor_employee_id: string | null;
  actor_name: string;
}

export interface AccountWithoutLogin {
  id: string;
  ref_no: string;
  employee_name: string;
  position_title: string;
  mobile: string;
  email: string | null;
  approved_at: string | null;
  branch_name: string;
}

export interface Lookup {
  id: string;
  name: string;
}

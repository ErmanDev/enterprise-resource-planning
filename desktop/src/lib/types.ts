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

/** A role assigned to me. With several, one is chosen per sign-in and only its permissions apply. */
export interface MyRole {
  role_id: string;
  code: string;
  name: string;
  description: string | null;
  /** Where the role applies; null = company-wide. */
  branches: string | null;
  is_chosen: boolean;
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
  /** The roles the person held at that moment. */
  actor_roles: string | null;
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
  branch_id: string | null;
  first_name: string;
}

export interface Lookup {
  id: string;
  name: string;
}

export type EmploymentType = "regular" | "probationary" | "contractual" | "commission_based" | "part_time";
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";
export type DocumentType =
  | "government_id"
  | "health_certificate"
  | "drivers_license"
  | "contract"
  | "nda"
  | "accountability_form"
  | "training_certificate"
  | "other";

export interface EmployeeRow {
  id: string;
  ref_no: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  suffix: string | null;
  nickname: string | null;
  full_name: string;
  mobile: string;
  email: string | null;
  photo_path: string | null;
  position_title: string;
  employment_type: EmploymentType;
  status: EmployeeStatus;
  date_hired: string | null;
  date_separated: string | null;
  separation_reason: string | null;
  business_unit_id: string;
  branch_id: string | null;
  branch_name: string;
  department_id: string | null;
  department_name: string | null;
  supervisor_id: string | null;
  supervisor_name: string | null;
  has_login: boolean;
  privacy_consent_version: string | null;
  privacy_consent_at: string | null;
  approved_at: string | null;
  created_at: string;
  roles: string[];
}

export interface RoleAssignment {
  id: string;
  employee_id: string;
  role_id: string;
  role_name: string;
  role_tier: string;
  branch_id: string | null;
  branch_name: string | null;
  granted_at: string;
  granted_by_name: string | null;
  revoked_at: string | null;
  revoked_by_name: string | null;
}

export interface RequestRow {
  id: string;
  ref_no: string;
  employee_id: string;
  request_type: RequestType;
  payload: Record<string, string | null>;
  reason: string | null;
  status: RequestStatus;
  requested_at: string;
  decided_at: string | null;
  decision_note: string | null;
  requested_by: string;
  requested_by_name: string | null;
  decided_by_name: string | null;
}

export interface DocumentRow {
  id: string;
  ref_no: string;
  employee_id: string;
  doc_type: DocumentType;
  doc_number: string | null;
  issued_on: string | null;
  expires_on: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
}

export interface SensitiveRecord {
  employee_id: string;
  birth_date: string | null;
  sex: string | null;
  home_address: string | null;
  barangay: string | null;
  town: string | null;
  province: string | null;
  emergency_contact_name: string | null;
  emergency_contact_relationship: string | null;
  emergency_contact_mobile: string | null;
  gov_id_type: string | null;
  gov_id_number: string | null;
  tin: string | null;
  sss_no: string | null;
  philhealth_no: string | null;
  pagibig_no: string | null;
  pay_basis: string | null;
  pay_rate: number | null;
  payout_method: string | null;
  payout_account: string | null;
  updated_at: string;
}

export interface Option {
  id: string;
  name: string;
}

export interface RoleOption extends Option {
  code: string;
  tier: string;
}

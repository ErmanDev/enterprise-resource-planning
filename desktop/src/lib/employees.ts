import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core, hr } from "./supabase";
import type {
  DocumentRow,
  DocumentType,
  EmployeeRow,
  EmployeeStatus,
  EmploymentType,
  Option,
  RequestRow,
  RequestType,
  RoleAssignment,
  RoleOption,
  SensitiveRecord,
} from "./types";
import { hideNumber, isRestricted } from "./idPhotos";
import { PAGE_SIZE } from "./paging";

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}


// ---------------------------------------------------------------- lists

export interface EmployeeFilters {
  search: string;
  branch: string; // "" = all, "head-office" = no branch, else branch id
  status: EmployeeStatus | "";
  page: number;
}

export const useEmployees = (f: EmployeeFilters) =>
  useQuery({
    queryKey: ["employees", "list", f],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = hr()
        .from("v_employee_directory")
        .select("*", { count: "exact" })
        .order("last_name")
        .order("first_name")
        .range(f.page * PAGE_SIZE, f.page * PAGE_SIZE + PAGE_SIZE - 1);

      // Strip characters that have meaning in PostgREST filter syntax, then quote the pattern.
      const term = f.search.trim().replace(/[%,()"\\*]/g, " ").replace(/\s+/g, " ").trim();
      if (term) {
        const like = `"%${term}%"`;
        q = q.or(`full_name.ilike.${like},ref_no.ilike.${like},mobile.ilike.${like},position_title.ilike.${like}`);
      }
      if (f.branch === "head-office") q = q.is("branch_id", null);
      else if (f.branch) q = q.eq("branch_id", f.branch);
      if (f.status) q = q.eq("status", f.status);

      const res = await q;
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as EmployeeRow[], total: res.count ?? 0 };
    },
  });

export const useEmployee = (id: string | undefined) =>
  useQuery({
    queryKey: ["employees", "one", id],
    enabled: Boolean(id),
    queryFn: async () =>
      unwrap<EmployeeRow | null>(await hr().from("v_employee_directory").select("*").eq("id", id!).maybeSingle()),
  });

export const useRoleAssignments = (employeeId: string) =>
  useQuery({
    queryKey: ["employees", "roles", employeeId],
    queryFn: async () =>
      unwrap<RoleAssignment[]>(
        await hr()
          .from("v_role_assignments")
          .select("*")
          .eq("employee_id", employeeId)
          .order("revoked_at", { ascending: false, nullsFirst: true })
          .order("granted_at", { ascending: false }),
      ),
  });

export const useEmployeeRequests = (employeeId: string) =>
  useQuery({
    queryKey: ["employees", "requests", employeeId],
    queryFn: async () =>
      unwrap<RequestRow[]>(
        await hr().from("v_requests").select("*").eq("employee_id", employeeId).order("requested_at", { ascending: false }),
      ),
  });

export const useDocuments = (employeeId: string) =>
  useQuery({
    queryKey: ["employees", "documents", employeeId],
    queryFn: async () => {
      const rows = unwrap<DocumentRow[]>(
        await hr()
          .from("employee_documents")
          .select("*")
          .eq("employee_id", employeeId)
          .order("is_active", { ascending: false })
          .order("expires_on", { ascending: true, nullsFirst: false }),
      );
      // This list is saved on the computer for offline use: never with a whole National ID number.
      return rows.map((d) => (isRestricted(d.doc_type) ? { ...d, doc_number: hideNumber(d.doc_number) } : d));
    },
  });

// ---------------------------------------------------------------- options

export const useOptions = () =>
  useQuery({
    queryKey: ["options"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [bu, branches, departments, roles] = await Promise.all([
        core().from("business_units").select("id, name").eq("is_active", true).order("name"),
        core().from("branches").select("id, name").eq("is_active", true).order("name"),
        core().from("departments").select("id, name").eq("is_active", true).order("name"),
        hr().from("roles").select("id, name, code, tier").eq("is_active", true).order("name"),
      ]);
      return {
        businessUnits: unwrap<Option[]>(bu),
        branches: unwrap<Option[]>(branches),
        departments: unwrap<Option[]>(departments),
        roles: unwrap<RoleOption[]>(roles),
      };
    },
  });

/** Active employees the user can see, for the supervisor picker. */
export const useSupervisorOptions = () =>
  useQuery({
    queryKey: ["employees", "supervisors"],
    staleTime: 60_000,
    queryFn: async () =>
      unwrap<{ id: string; full_name: string; position_title: string }[]>(
        await hr()
          .from("v_employee_directory")
          .select("id, full_name, position_title")
          .eq("status", "active")
          .order("last_name")
          .limit(500),
      ),
  });

// ---------------------------------------------------------------- mutations

export interface NewEmployee {
  business_unit_id: string;
  branch_id: string | null;
  department_id: string | null;
  supervisor_id: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  suffix: string | null;
  nickname: string | null;
  mobile: string;
  email: string | null;
  position_title: string;
  employment_type: EmploymentType;
  date_hired: string | null;
  privacy_consent_version: string;
  privacy_consent_at: string;
}

export const PRIVACY_NOTICE_VERSION = "2026-12";

/** Registers an employee (starts as pending) and optionally requests a role. */
export const useRegisterEmployee = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { employee: NewEmployee; role?: { role_id: string; branch_id: string | null } }) => {
      const row = unwrap<{ id: string }>(
        await hr().from("employees").insert(args.employee).select("id").single(),
      );
      if (args.role) {
        unwrap(
          await hr().rpc("submit_request", {
            p_employee_id: row.id,
            p_type: "role_grant",
            p_payload: args.role,
            p_reason: "Role for new employee",
          }),
        );
      }
      return row.id;
    },
    onSuccess: () => qc.invalidateQueries(),
  });
};

export type EditableProfile = Pick<
  NewEmployee,
  | "first_name"
  | "middle_name"
  | "last_name"
  | "suffix"
  | "nickname"
  | "mobile"
  | "email"
  | "position_title"
  | "employment_type"
  | "date_hired"
  | "department_id"
  | "supervisor_id"
>;

export const useUpdateEmployee = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: EditableProfile) =>
      unwrap(await hr().from("employees").update(patch).eq("id", id).select("id").single()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employees"] }),
  });
};

export const useSubmitRequest = (employeeId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { type: RequestType; payload?: Record<string, string | null>; reason?: string }) =>
      unwrap(
        await hr().rpc("submit_request", {
          p_employee_id: employeeId,
          p_type: args.type,
          p_payload: args.payload ?? {},
          p_reason: args.reason?.trim() || null,
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["employees"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
};

export const useCancelRequest = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await hr().rpc("cancel_request", { p_request_id: id })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["employees"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
};

export interface NewDocument {
  employee_id: string;
  doc_type: DocumentType;
  doc_number: string | null;
  issued_on: string | null;
  expires_on: string | null;
  notes: string | null;
}

/** Adds a document and gives back its id. Call `refresh` once its photos are on it too. */
export const useAddDocument = () => {
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: async (doc: NewDocument) => unwrap<{ id: string }>(await hr().from("employee_documents").insert(doc).select("id").single()).id,
  });
  const refresh = async () => {
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    await qc.invalidateQueries({ queryKey: ["employees", "documents"] });
  };
  return { ...add, refresh };
};

export const useSetDocumentActive = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; is_active: boolean }) =>
      unwrap(await hr().from("employee_documents").update({ is_active: args.is_active }).eq("id", args.id)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["employees", "documents"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
};

/** Reads restricted HR data. Every call is logged by the database. */
export async function fetchSensitive(employeeId: string, purpose: string | null): Promise<SensitiveRecord | null> {
  const rows = unwrap<SensitiveRecord[]>(
    await hr().rpc("get_employee_sensitive", { p_employee_id: employeeId, p_purpose: purpose }),
  );
  return rows[0] ?? null;
}

export async function saveSensitive(employeeId: string, data: Partial<SensitiveRecord>): Promise<void> {
  unwrap(await hr().rpc("upsert_employee_sensitive", { p_employee_id: employeeId, p_data: data }));
}

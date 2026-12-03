import { formatDate } from "./format";
import type { RequestType } from "./types";

interface Describable {
  request_type: RequestType;
  payload: Record<string, string | null>;
  branch_name: string | null;
}

interface Names {
  roles?: Map<string, string>;
  branches?: Map<string, string>;
}

/** One line saying what a request will change, e.g. "Role: Vendor at Valencia". */
export function describeRequest(r: Describable, names: Names): string | null {
  const branch = (id: string | null | undefined) => (id ? names.branches?.get(id) ?? "branch" : null);
  switch (r.request_type) {
    case "role_grant": {
      const role = names.roles?.get(r.payload.role_id ?? "") ?? "role";
      const where = branch(r.payload.branch_id);
      return `Role: ${role} ${where ? `at ${where}` : "for all branches"}`;
    }
    case "branch_transfer":
      return `${r.branch_name ?? "Head office"} → ${branch(r.payload.branch_id)}`;
    case "deactivation":
      return r.payload.date_separated ? `Last working day ${formatDate(r.payload.date_separated)}` : null;
    default:
      return null;
  }
}

/** The order requests for one person should be decided in: the account first. */
export const decisionOrder: Record<RequestType, number> = {
  new_account: 0,
  reactivation: 1,
  branch_transfer: 2,
  role_grant: 3,
  role_revoke: 4,
  suspension: 5,
  deactivation: 6,
};

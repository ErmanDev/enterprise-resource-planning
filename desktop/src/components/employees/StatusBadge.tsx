import { statusLabel } from "../../lib/format";
import type { EmployeeStatus } from "../../lib/types";
import { Badge } from "../ui";

const tone = {
  active: "green",
  pending: "amber",
  suspended: "red",
  deactivated: "stone",
  rejected: "stone",
} as const;

export default function StatusBadge({ status }: { status: EmployeeStatus }) {
  return <Badge tone={tone[status]}>{statusLabel[status]}</Badge>;
}

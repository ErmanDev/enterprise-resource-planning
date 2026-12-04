import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export interface KioskAttendant {
  id: string;
  full_name: string;
  branch_id: string;
}

export const useKioskAttendants = () =>
  useQuery({
    queryKey: ["vendors", "kiosk-attendants"],
    queryFn: async () => unwrap<KioskAttendant[]>(await core().from("v_kiosk_attendants").select("*").order("full_name")),
  });

export const useUpdateOutlet = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { locationId: string; area: string; attendantId: string | null }) =>
      unwrap(await core().rpc("update_outlet", { p_location_id: v.locationId, p_area: v.area, p_attendant_id: v.attendantId })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setup", "locations"] }),
  });
};

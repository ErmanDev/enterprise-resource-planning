import { cached } from "./cached";
import { core } from "./supabase";

export interface Outlet {
  id: string;
  name: string;
  kind: "vendor" | "kiosk";
}

const BOTH: Outlet["kind"][] = ["vendor", "kiosk"];
const VENDOR: Outlet["kind"][] = ["vendor"];
const KIOSK: Outlet["kind"][] = ["kiosk"];
const NONE: Outlet["kind"][] = [];

/**
 * What the active role works with: own vendor stock as Vendor, kiosks as Kiosk
 * Attendant, neither as anything else (same rule as core.my_outlet_ids()).
 */
export const outletKinds = (role: { code: string } | null | undefined) =>
  role === undefined ? BOTH : role?.code === "vendor" ? VENDOR : role?.code === "kiosk_attendant" ? KIOSK : NONE;

/** The person's own vendor stock or kiosks; empty for everyone else. Kept on the phone for offline use. */
export const myOutlets = (me: string) =>
  cached<Outlet[]>("my-outlets", () =>
    core()
      .from("v_inventory_locations")
      .select("id,name,kind")
      .eq("is_active", true)
      .in("kind", ["vendor", "kiosk"])
      .or(`employee_id.eq.${me},attendant_id.eq.${me}`)
      .order("name"),
  );

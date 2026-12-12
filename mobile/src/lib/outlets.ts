import { cached } from "./cached";
import { core } from "./supabase";

export interface Outlet {
  id: string;
  name: string;
  kind: "vendor" | "kiosk";
}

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

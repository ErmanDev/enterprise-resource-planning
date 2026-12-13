import { Plus, Route } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Input } from "../components/form";
import { Deliveries } from "../components/logistics/Deliveries";
import { DispatchReport } from "../components/logistics/DispatchReport";
import { WholesaleOrders } from "../components/logistics/WholesaleOrders";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAddVehicle, useSetVehicleActive, useVehicles } from "../lib/logistics";

const allTabs = [
  { key: "deliveries", label: "Dispatches" },
  { key: "orders", label: "Wholesale orders to release" },
  { key: "report", label: "Dispatch report" },
  { key: "vehicles", label: "Vehicles" },
];

export default function Logistics() {
  const { can } = useAuth();
  const tabs = allTabs.filter((t) => t.key !== "orders" || can("logistics.dispatch"));
  const [tab, setTab] = useTab(tabs);
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Route className="size-6 text-stone-500" /> Logistics
        </h1>
        <p className="text-sm text-stone-500">
          Dispatches from the warehouse, production and stores to branches, vendors, kiosks, wholesale and retail. Goods stay In transit until someone at
          the destination confirms them.
        </p>
      </header>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "deliveries" && <Deliveries />}
      {tab === "orders" && <WholesaleOrders />}
      {tab === "report" && <DispatchReport />}
      {tab === "vehicles" && <Vehicles />}
    </div>
  );
}

function Vehicles() {
  const { canGlobally } = useAuth();
  const canManage = canGlobally("logistics.dispatch");
  const q = useVehicles();
  const add = useAddVehicle();
  const setActive = useSetVehicleActive();
  const [plate, setPlate] = useState("");
  const [description, setDescription] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await add.mutateAsync({ plate: plate.trim().toUpperCase(), description: blankToNull(description) });
    setPlate("");
    setDescription("");
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      {canManage && (
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Add vehicle" className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2">
          <Input aria-label="Plate number" required placeholder="Plate number, e.g. MAB 1234" className="w-56!" value={plate} onChange={(e) => setPlate(e.target.value)} />
          <Input aria-label="Description" placeholder="e.g. Multicab, motorcycle with box" className="w-72!" value={description} onChange={(e) => setDescription(e.target.value)} />
          <Button type="submit" variant="primary" busy={add.isPending}>
            <Plus className="size-4" /> Add vehicle
          </Button>
        </form>
      )}
      {(add.error || setActive.error) && (
        <div className="px-4 pt-2">
          <ErrorNote error={add.error ?? setActive.error} />
        </div>
      )}
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No vehicles yet.">
        {(rows) => (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="px-4 py-2">Plate number</th>
                <th className="px-3 py-2">Description</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((v) => (
                <tr key={v.id} className={v.is_active ? "" : "text-stone-400"}>
                  <td className="px-4 py-2 font-medium">
                    {v.plate_no} {!v.is_active && <Badge>Not in use</Badge>}
                  </td>
                  <td className="px-3 py-2">{v.description}</td>
                  <td className="px-4 py-2 text-right">
                    {canManage && (
                      <Button variant="ghost" onClick={() => setActive.mutate({ id: v.id, active: !v.is_active })}>
                        {v.is_active ? "Take out of use" : "Put back in use"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}

import { ShoppingCart } from "lucide-react";
import { useState } from "react";
import { Register } from "../components/sales/Register";
import { SalesDay } from "../components/sales/SalesDay";
import { Tabs, useTab } from "../components/Tabs";
import { QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useLocations, type LocationRow } from "../lib/setup";

const isPos = (l: LocationRow) => l.is_active && (l.kind === "branch_store" || l.kind === "kiosk");

/** The branch counter POS and the day's sales. */
export default function Sales() {
  const locations = useLocations();

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <ShoppingCart className="size-6 text-stone-500" /> Sales
        </h1>
        <p className="text-sm text-stone-500">Ring up sales at the counter at today&apos;s prices, paid in cash, GCash or both.</p>
      </header>
      {/* The tabs depend on the locations: waiting for them keeps the page from opening on the wrong one. */}
      <QueryState query={locations} isEmpty={() => false} empty="">
        {(all) => <SalesTabs locations={all.filter(isPos).sort((a, b) => a.branch_name.localeCompare(b.branch_name) || a.name.localeCompare(b.name))} />}
      </QueryState>
    </div>
  );
}

function SalesTabs({ locations }: { locations: LocationRow[] }) {
  const { canFor } = useAuth();
  const sellable = locations.filter((l) => canFor("sales.record", l.branch_id));
  const viewable = locations.filter((l) => canFor("sales.view", l.branch_id));
  const tabs = [...(sellable.length ? [{ key: "sell", label: "Sell" }] : []), { key: "sales", label: "Sales" }];
  const [tab, setTab] = useTab(tabs);
  const [sellAt, setSellAt] = useState("");
  const store = sellable.find((l) => l.id === sellAt) ?? sellable[0];

  return (
    <>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {/* Hidden, not removed: looking up a receipt mid-sale must not empty the cart. Keyed so another store starts a new one. */}
      {store && (
        <div hidden={tab !== "sell"}>
          <Register key={store.id} location={store} locations={sellable} onLocation={setSellAt} />
        </div>
      )}
      {tab === "sales" && <SalesDay locations={viewable} />}
    </>
  );
}

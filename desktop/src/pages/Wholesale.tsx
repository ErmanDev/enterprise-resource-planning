import { HandCoins, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { Voidable } from "../components/Voidable";
import { FreshEggs } from "../components/wholesale/FreshEggs";
import { useAuth } from "../lib/auth";
import { formatDate, formatInt, formatPeso, todayIso } from "../lib/format";
import { useProducts } from "../lib/products";
import { useLocations } from "../lib/setup";
import { useOnHand } from "../lib/stock";
import {
  methodLabel,
  orderFilterLabel,
  useActiveCustomers,
  useCancelOrder,
  useCreateOrder,
  useDeliverOrder,
  useReceivableTotals,
  useRecordPayment,
  useSaveCustomer,
  useSetCustomerActive,
  useWholesaleCustomers,
  useWholesaleOrders,
  wholesaleLabel,
  type CustomerInput,
  type OrderFilter,
  type PayMethod,
  type WholesaleCustomerRow,
  type WholesaleOrderRow,
} from "../lib/wholesale";
import { PAGE_SIZE } from "../lib/paging";

const tabs = [
  { key: "orders", label: "Orders" },
  { key: "customers", label: "Customers" },
  { key: "eggs", label: "Fresh eggs" },
];

const termsLabel = (days: number) => (days === 0 ? "Pay on delivery" : `${days} days`);

/** Bulk raw balut and egg sales to resellers, and what they still owe. */
export default function Wholesale() {
  const [tab, setTab] = useTab(tabs);
  const totals = useReceivableTotals().data;
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <HandCoins className="size-6 text-stone-500" /> Wholesale
          </h1>
          <p className="text-sm text-stone-500">Bulk orders from resellers at wholesale prices. A delivered order is owed until it is paid.</p>
        </div>
        {totals && (
          <div className="flex gap-3">
            <div className="rounded-xl border border-stone-200 bg-white px-4 py-2 shadow-sm">
              <p className="text-xs text-stone-500">Owed to us</p>
              <p className="num font-semibold">{formatPeso(totals.owed)}</p>
            </div>
            <div className="rounded-xl border border-stone-200 bg-white px-4 py-2 shadow-sm">
              <p className="text-xs text-stone-500">Overdue</p>
              <p className={`num font-semibold ${totals.overdue > 0 ? "text-red-700" : "text-emerald-700"}`}>{formatPeso(totals.overdue)}</p>
            </div>
          </div>
        )}
      </header>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "orders" && <Orders />}
      {tab === "customers" && <Customers />}
      {tab === "eggs" && <FreshEggs />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

function Orders() {
  const { canGlobally } = useAuth();
  const canManage = canGlobally("wholesale.manage");
  const [filter, setFilter] = useState<OrderFilter>("open");
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"list" | "new" | { cancel: WholesaleOrderRow }>("list");
  const [saved, setSaved] = useState<string | null>(null);
  const list = useWholesaleOrders(filter, page);
  const deliver = useDeliverOrder();
  const done = (msg: string | null) => {
    setMode("list");
    setSaved(msg);
    if (msg) setPage(0);
  };

  if (mode === "new") return <OrderForm onDone={done} />;
  if (mode !== "list") return <CancelForm order={mode.cancel} onDone={done} />;

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        <Select
          aria-label="Show"
          className="w-44!"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as OrderFilter);
            setPage(0);
          }}
        >
          {Object.entries(orderFilterLabel).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
        {canManage && (
          <Button variant="primary" onClick={() => setMode("new")}>
            <Plus className="size-4" /> New order
          </Button>
        )}
      </header>
      {deliver.error && (
        <div className="px-4 pt-2">
          <ErrorNote error={deliver.error} />
        </div>
      )}
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={filter === "open" ? "No orders waiting to be delivered." : "No orders here."}>
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Order</th>
                  <th className="px-3 py-2">Customer</th>
                  <th className="px-3 py-2">Goods</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2">Payment</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((o) => (
                  <OrderLine
                    key={o.id}
                    order={o}
                    canManage={canManage}
                    delivering={deliver.isPending && deliver.variables?.id === o.id}
                    onDeliver={(recipient) =>
                      void deliver
                        .mutateAsync({ id: o.id, recipient })
                        .then((d) => setSaved(`${d.ref_no} delivered. ${d.due_on ? `Payment due ${formatDate(d.due_on)}.` : ""}`))
                        .catch(() => undefined)
                    }
                    onCancel={() => setMode({ cancel: o })}
                  />
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

function OrderLine({
  order: o,
  canManage,
  delivering,
  onDeliver,
  onCancel,
}: {
  order: WholesaleOrderRow;
  canManage: boolean;
  delivering: boolean;
  onDeliver: (recipient: string | null) => void;
  onCancel: () => void;
}) {
  const { canGlobally } = useAuth();
  const pay = useRecordPayment();
  const [paying, setPaying] = useState(false);
  const [handing, setHanding] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [reference, setReference] = useState("");
  const balance = Number(o.balance);

  function startPay() {
    pay.reset();
    setAmount(String(balance));
    setMethod("cash");
    setReference("");
    setPaying(true);
  }

  async function onPay(e: FormEvent) {
    e.preventDefault();
    await pay.mutateAsync({ id: o.id, amount: Number(amount || 0), method, reference: blankToNull(reference), note: null });
    setPaying(false);
  }

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {o.ref_no}
        <span className="block text-xs text-stone-500">
          {o.status === "ordered" ? `Deliver ${formatDate(o.deliver_on)}` : o.delivered_on ? `Delivered ${formatDate(o.delivered_on)}` : formatDate(o.ordered_on)}
        </span>
      </td>
      <td className="px-3 py-2">
        {o.customer_name}
        <span className="block text-xs text-stone-500">from {o.location_name}</span>
        {o.note && <span className="block text-xs text-stone-500">{o.note}</span>}
      </td>
      <td className="px-3 py-2">
        {o.lines.map((l) => (
          <span key={l.product_id} className="block">
            {formatInt(l.qty)} {l.product_name} <span className="text-xs text-stone-500">× {formatPeso(Number(l.unit_price))}</span>
          </span>
        ))}
      </td>
      <td className="num px-3 py-2 text-right font-medium">
        {formatPeso(Number(o.total))}
        {Number(o.delivery_fee) > 0 && <span className="block text-xs font-normal text-stone-500">incl. {formatPeso(Number(o.delivery_fee))} delivery</span>}
      </td>
      <td className="px-3 py-2">
        {paying ? (
          <form onSubmit={(e) => void onPay(e).catch(() => undefined)} aria-label={`Payment for ${o.ref_no}`} className="flex flex-wrap items-center gap-2">
            <Input aria-label="Amount" type="number" min={0.01} max={balance} step="0.01" className="w-28!" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Select aria-label="Paid by" className="w-auto!" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
              {Object.entries(methodLabel).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
            {method !== "cash" && (
              <Input aria-label="Reference number" required placeholder="Reference no." className="w-32!" value={reference} onChange={(e) => setReference(e.target.value)} />
            )}
            <Button type="submit" variant="primary" busy={pay.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setPaying(false)}>
              Cancel
            </Button>
            {pay.error && <ErrorNote error={pay.error} />}
          </form>
        ) : o.status === "cancelled" ? (
          <>
            <Badge>Cancelled</Badge>
            {o.cancel_reason && <span className="block text-xs text-stone-500">{o.cancel_reason}</span>}
          </>
        ) : o.status === "ordered" ? (
          <Badge tone="blue">{wholesaleLabel.ordered}</Badge>
        ) : (
          <>
            {balance <= 0 ? (
              <Badge tone="green">Paid</Badge>
            ) : o.days_overdue > 0 ? (
              <Badge tone="red">
                {formatPeso(balance)} owed · {o.days_overdue} {o.days_overdue === 1 ? "day" : "days"} late
              </Badge>
            ) : (
              <Badge tone="amber">{formatPeso(balance)} owed</Badge>
            )}
            {balance > 0 && o.due_on && <span className="block text-xs text-stone-500">Due {formatDate(o.due_on)}</span>}
            {(o.payments ?? []).map((p) => (
              <Voidable key={p.ref_no} kind="wholesale_payment" payment={p} canVoid={canGlobally("remittance.settle")}>
                <span className="text-xs text-stone-500">
                  {formatPeso(Number(p.amount))} {methodLabel[p.method]}
                  {p.reference && ` ${p.reference}`} · {formatDate(p.paid_on)}
                </span>
              </Voidable>
            ))}
          </>
        )}
      </td>
      <td className="space-x-1 whitespace-nowrap px-4 py-2 text-right">
        {o.status === "ordered" && canManage && handing && (
          <form
            className="flex items-center justify-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onDeliver(blankToNull(recipient));
            }}
          >
            <Input aria-label="Received by" required placeholder="Received by (name)" className="w-44!" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            <Button type="submit" variant="primary" busy={delivering}>
              Confirm
            </Button>
            <Button type="button" variant="ghost" onClick={() => setHanding(false)}>
              Back
            </Button>
          </form>
        )}
        {o.status === "ordered" && canManage && !handing && (
          <>
            <Button variant="primary" aria-label={`Deliver ${o.ref_no}`} onClick={() => setHanding(true)}>
              Delivered
            </Button>
            <Button variant="ghost" aria-label={`Cancel ${o.ref_no}`} onClick={onCancel}>
              Cancel
            </Button>
          </>
        )}
        {!paying && o.status === "delivered" && balance > 0 && canGlobally("remittance.record") && (
          <Button variant="ghost" aria-label={`Record payment for ${o.ref_no}`} onClick={startPay}>
            Record payment
          </Button>
        )}
      </td>
    </tr>
  );
}

function OrderForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const customers = useActiveCustomers().data ?? [];
  const sources = (useLocations().data ?? [])
    .filter((l) => l.is_active && ["wholesale", "warehouse", "production", "cooking"].includes(l.kind))
    .sort((a, b) => Number(b.kind === "wholesale") - Number(a.kind === "wholesale"));
  const products = (useProducts().data ?? []).filter((p) => p.is_active && p.wholesale_price != null);
  const create = useCreateOrder();
  const [customerId, setCustomerId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [day, setDay] = useState(todayIso());
  const [fee, setFee] = useState("");
  const [note, setNote] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const customer = customers.find((c) => c.id === customerId) ?? customers[0];
  const from = locationId || sources.find((l) => l.kind === "wholesale")?.id || sources[0]?.id || "";
  const onHand = new Map((useOnHand(from).data ?? []).map((r) => [r.product_id, r.qty]));
  const lines = products.map((p) => ({ product_id: p.id, qty: Number(qty[p.id] || 0), price: Number(p.wholesale_price) })).filter((l) => l.qty > 0);
  const units = lines.reduce((s, l) => s + l.qty, 0);
  const total = lines.reduce((s, l) => s + l.qty * l.price, 0) + Number(fee || 0);
  const belowMin = customer && units > 0 && units < customer.min_order_qty;
  const overLimit = customer?.credit_limit != null && Number(customer.owed) + total > Number(customer.credit_limit);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!customer) return;
    const o = await create.mutateAsync({
      customerId: customer.id,
      locationId: from,
      deliverOn: day,
      lines: lines.map(({ product_id, qty }) => ({ product_id, qty })),
      fee: Number(fee || 0),
      note: blankToNull(note),
    });
    onDone(`${o.ref_no} taken: ${formatPeso(Number(o.total))} for ${customer.name}. Press Delivered when it goes out.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="New wholesale order" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">New wholesale order</h2>
      {customers.length === 0 ? (
        <p className="text-sm text-stone-500">Add a customer first (Customers tab).</p>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-3">
            <Field label="Customer" required>
              <Select required value={customer?.id ?? ""} onChange={(e) => setCustomerId(e.target.value)}>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="From" required>
              <Select required value={from} onChange={(e) => setLocationId(e.target.value)}>
                {sources.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Deliver on" required>
              <Input type="date" required min={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} />
            </Field>
            <Field label="Delivery fee">
              <Input type="number" min={0} step="0.01" placeholder="0.00" value={fee} onChange={(e) => setFee(e.target.value)} />
            </Field>
          </div>
          {customer && (
            <p className="text-sm text-stone-500">
              {termsLabel(customer.terms_days)} · minimum {formatInt(customer.min_order_qty)} units · owes {formatPeso(Number(customer.owed))}
              {customer.credit_limit != null && ` of a ${formatPeso(Number(customer.credit_limit))} limit`}
            </p>
          )}
          <table className="w-full max-w-3xl text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="py-2">Product</th>
                <th className="px-3 py-2 text-right">Wholesale price</th>
                <th className="px-3 py-2 text-right">On hand</th>
                <th className="py-2 pl-3">Quantity</th>
                <th className="px-3 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {products.map((p) => {
                const have = onHand.get(p.id) ?? 0;
                const want = Number(qty[p.id] || 0);
                return (
                  <tr key={p.id}>
                    <td className="py-1.5">{p.name}</td>
                    <td className="num px-3 py-1.5 text-right">{formatPeso(Number(p.wholesale_price))}</td>
                    <td className={`num px-3 py-1.5 text-right ${want > have ? "text-red-700" : ""}`}>{formatInt(have)}</td>
                    <td className="py-1.5 pl-3">
                      <Input
                        aria-label={`Quantity, ${p.name}`}
                        type="number"
                        min={0}
                        step={1}
                        className="w-28!"
                        value={qty[p.id] ?? ""}
                        onChange={(e) => setQty({ ...qty, [p.id]: e.target.value })}
                      />
                    </td>
                    <td className="num px-3 py-1.5 text-right">{want > 0 ? formatPeso(want * Number(p.wholesale_price)) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Field label="Note">
            <Input placeholder="e.g. Pick up at the gate, call before delivering" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <p className="text-sm">
            <span className="font-semibold">Total {formatPeso(total)}</span>
            <span className="text-stone-500"> · {formatInt(units)} units · stock leaves when you press Delivered</span>
          </p>
          {belowMin && <p className="text-sm text-amber-700">Below this customer's minimum of {formatInt(customer.min_order_qty)} units.</p>}
          {overLimit && <p className="text-sm text-amber-700">This would put the customer over their credit limit.</p>}
        </>
      )}
      {create.error && <ErrorNote error={create.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!customer || !lines.length || !from} busy={create.isPending}>
          Take order
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}

function CancelForm({ order: o, onDone }: { order: WholesaleOrderRow; onDone: (msg: string | null) => void }) {
  const cancel = useCancelOrder();
  const [reason, setReason] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await cancel.mutateAsync({ id: o.id, reason });
    onDone(`${o.ref_no} cancelled.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Cancel ${o.ref_no}`} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div>
        <h2 className="font-semibold">Cancel {o.ref_no}</h2>
        <p className="text-sm text-stone-500">
          {o.customer_name} · {formatInt(o.units)} units · {formatPeso(Number(o.total))}
        </p>
      </div>
      <Field label="Reason" required>
        <Input required placeholder="e.g. Customer called off the order" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {cancel.error && <ErrorNote error={cancel.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="danger" busy={cancel.isPending}>
          Cancel order
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

function Customers() {
  const { canGlobally } = useAuth();
  const canManage = canGlobally("wholesale.manage");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<WholesaleCustomerRow | "new" | null>(null);
  const list = useWholesaleCustomers(page);
  const setActive = useSetCustomerActive();

  if (editing) return <CustomerForm customer={editing === "new" ? null : editing} onDone={() => setEditing(null)} />;

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      {canManage && (
        <header className="flex justify-end border-b border-stone-100 px-4 py-2">
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus className="size-4" /> Add customer
          </Button>
        </header>
      )}
      {setActive.error && (
        <div className="px-4 pt-2">
          <ErrorNote error={setActive.error} />
        </div>
      )}
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No wholesale customers yet.">
        {({ rows, total }) => (
          <>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Customer</th>
                  <th className="px-3 py-2">Terms</th>
                  <th className="px-3 py-2 text-right">Minimum order</th>
                  <th className="px-3 py-2 text-right">Credit limit</th>
                  <th className="px-3 py-2 text-right">Owes</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((c) => (
                  <tr key={c.id} className={`align-top ${c.is_active ? "" : "text-stone-400"}`}>
                    <td className="px-4 py-2">
                      <span className="font-medium">{c.name}</span> {!c.is_active && <Badge>Stopped</Badge>}
                      <span className="block text-xs text-stone-500">{[c.contact_name, c.phone, c.address].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="px-3 py-2">{termsLabel(c.terms_days)}</td>
                    <td className="num px-3 py-2 text-right">{c.min_order_qty ? `${formatInt(c.min_order_qty)} units` : "None"}</td>
                    <td className="num px-3 py-2 text-right">{c.credit_limit != null ? formatPeso(Number(c.credit_limit)) : "None"}</td>
                    <td className="num px-3 py-2 text-right">
                      {formatPeso(Number(c.owed))}
                      {Number(c.overdue) > 0 && (
                        <span className="block text-xs text-red-700">
                          {formatPeso(Number(c.overdue))} overdue ({c.most_days_overdue} days)
                        </span>
                      )}
                      {c.open_orders > 0 && <span className="block text-xs text-stone-500">{c.open_orders} to deliver</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {canManage && (
                        <>
                          <Button variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>
                            Edit
                          </Button>
                          <Button variant="ghost" onClick={() => setActive.mutate({ id: c.id, active: !c.is_active })}>
                            {c.is_active ? "Stop" : "Resume"}
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </>
        )}
      </QueryState>
    </section>
  );
}

function CustomerForm({ customer: c, onDone }: { customer: WholesaleCustomerRow | null; onDone: () => void }) {
  const save = useSaveCustomer();
  const [name, setName] = useState(c?.name ?? "");
  const [contact, setContact] = useState(c?.contact_name ?? "");
  const [phone, setPhone] = useState(c?.phone ?? "");
  const [address, setAddress] = useState(c?.address ?? "");
  const [terms, setTerms] = useState(String(c?.terms_days ?? 0));
  const [limit, setLimit] = useState(c?.credit_limit != null ? String(c.credit_limit) : "");
  const [minQty, setMinQty] = useState(String(c?.min_order_qty ?? 0));
  const [note, setNote] = useState(c?.note ?? "");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const data: CustomerInput = {
      name: name.trim(),
      contact_name: blankToNull(contact),
      phone: blankToNull(phone),
      address: blankToNull(address),
      terms_days: Number(terms || 0),
      credit_limit: limit.trim() === "" ? null : Number(limit),
      min_order_qty: Number(minQty || 0),
      note: blankToNull(note),
    };
    await save.mutateAsync({ id: c?.id ?? null, data });
    onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={c ? `Edit ${c.name}` : "Add customer"} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">{c ? `Edit ${c.name}` : "Add a wholesale customer"}</h2>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Name" required>
          <Input required placeholder="e.g. Malaybalay Balut Traders" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Contact person">
          <Input value={contact} onChange={(e) => setContact(e.target.value)} />
        </Field>
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label="Address" className="col-span-3">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label="Payment terms (days after delivery)" hint="0 = pays on delivery">
          <Input type="number" min={0} max={120} step={1} required value={terms} onChange={(e) => setTerms(e.target.value)} />
        </Field>
        <Field label="Credit limit" hint="Blank = no limit">
          <Input type="number" min={0} step="0.01" value={limit} onChange={(e) => setLimit(e.target.value)} />
        </Field>
        <Field label="Minimum order (units)">
          <Input type="number" min={0} step={1} required value={minQty} onChange={(e) => setMinQty(e.target.value)} />
        </Field>
        <Field label="Note" className="col-span-3">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" busy={save.isPending}>
          {c ? "Save changes" : "Add customer"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Back
        </Button>
      </div>
    </form>
  );
}

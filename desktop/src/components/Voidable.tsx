import { useState, type FormEvent, type ReactNode } from "react";
import { useVoidPayment, type PaymentKind, type Voidable as VoidableFields } from "../lib/collections";
import { formatDate } from "../lib/format";
import { Button, Input } from "./form";
import { ErrorNote } from "./ui";

/** One recorded payment. A mistyped one is voided with a reason: it stays listed, crossed out, and no longer counts. */
export function Voidable({ kind, payment: p, canVoid, children }: { kind: PaymentKind; payment: VoidableFields & { ref_no: string }; canVoid: boolean; children: ReactNode }) {
  const voidIt = useVoidPayment(kind);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  if (p.voided_at) {
    return (
      <span className="block">
        <s className="text-stone-500">{children}</s>
        <span className="block text-xs text-stone-500">
          <span className="font-medium text-red-700">Voided</span> {formatDate(p.voided_at)}
          {p.voided_by && ` · ${p.voided_by}`} · {p.void_reason}
        </span>
      </span>
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!p.id) return;
    await voidIt.mutateAsync({ id: p.id, reason: reason.trim() });
    setOpen(false);
  }

  return (
    <span className="block">
      {children}
      {canVoid && p.id && !open && (
        <button
          type="button"
          aria-label={`Void ${p.ref_no}`}
          className="ml-2 cursor-pointer text-xs font-medium text-red-700 hover:underline"
          onClick={() => {
            voidIt.reset();
            setReason("");
            setOpen(true);
          }}
        >
          Void
        </button>
      )}
      {open && (
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Void ${p.ref_no}`} className="my-1 flex flex-wrap items-center gap-2">
          <Input aria-label="Reason" required autoFocus placeholder="Why void it (required)" className="w-56!" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button type="submit" variant="danger" busy={voidIt.isPending}>
            Void payment
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          {voidIt.error && <ErrorNote error={voidIt.error} />}
        </form>
      )}
    </span>
  );
}

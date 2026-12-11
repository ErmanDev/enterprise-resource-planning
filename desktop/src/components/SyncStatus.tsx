import { CloudOff, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { useAuth } from "../lib/auth";
import { dismissFailed, onSyncStatus, syncStatus } from "../lib/outbox";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Sidebar line: online / offline, changes waiting on this computer, and any the server refused. */
export default function SyncStatus() {
  const s = useSyncExternalStore(onSyncStatus, syncStatus);
  const { offline: signedInOffline } = useAuth();
  const [open, setOpen] = useState(false);
  const online = s.online && !signedInOffline;
  const waiting = s.pending === 1 ? "1 change waiting" : `${s.pending} changes waiting`;

  return (
    <div className="relative mb-2 space-y-1 text-xs" aria-live="polite">
      <div className="flex items-center gap-1.5 px-1">
        {s.syncing ? (
          <>
            <LoaderCircle className="size-3.5 animate-spin text-brand-600" />
            <span className="text-stone-600">Syncing {s.pending ? waiting : "…"}</span>
          </>
        ) : online ? (
          <>
            <span className="size-2 rounded-full bg-emerald-600" />
            <span className="text-stone-600">{s.pending ? `Online · ${waiting}` : "Online · all changes saved"}</span>
          </>
        ) : (
          <>
            <CloudOff className="size-3.5 text-amber-700" />
            <span className="font-medium text-amber-800">
              Offline{s.pending ? ` · ${waiting}` : ""}
            </span>
          </>
        )}
      </div>
      {s.justQueued && (
        <p className="rounded-md bg-amber-50 px-2 py-1 text-amber-900">
          Saved on this computer: {s.justQueued}. It sends by itself when you're back online.
        </p>
      )}
      {s.failed.length > 0 && (
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-center gap-1.5 rounded-md bg-red-50 px-2 py-1 text-left font-medium text-red-800 hover:bg-red-100"
        >
          <TriangleAlert className="size-3.5" />
          {s.failed.length === 1 ? "1 change wasn't saved" : `${s.failed.length} changes weren't saved`}
        </button>
      )}
      {open && s.failed.length > 0 && (
        <div className="absolute bottom-full left-0 z-20 mb-1 max-h-80 w-80 overflow-y-auto rounded-lg border border-stone-200 bg-white p-2 shadow-lg">
          <p className="px-1 pb-2 text-stone-600">Made while offline, then refused by the server. Do them again if they're still needed.</p>
          {s.failed.map((f) => (
            <div key={f.id} className="flex items-start gap-2 border-t border-stone-100 px-1 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-stone-900">{f.label}</div>
                <div className="text-stone-500">{when(f.at)}</div>
                <div className="text-red-800">{f.error}</div>
              </div>
              <button onClick={() => dismissFailed(f.id)} title="Dismiss" aria-label={`Dismiss ${f.label}`} className="rounded p-1 text-stone-500 hover:bg-stone-100">
                <X className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

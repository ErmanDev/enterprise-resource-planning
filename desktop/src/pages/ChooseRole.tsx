import { ChevronRight, LogOut, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Spinner, ErrorNote } from "../components/ui";
import { useAuth } from "../lib/auth";

/** After signing in, someone with several roles picks the one they work as. They can switch later in the sidebar. */
export default function ChooseRole() {
  const { profile, roles, chooseRole, signOut } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(id: string) {
    setBusy(id);
    setError(await chooseRole(id));
    setBusy(null);
  }

  return (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand-50 via-stone-100 to-stone-200 p-6">
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          <ShieldCheck className="mx-auto mb-2 size-10 text-brand-500" />
          <h1 className="text-xl font-semibold">Which role are you working as, {profile?.first_name}?</h1>
          <p className="text-sm text-stone-600">You'll only see and do what that role allows. You can switch any time without signing out.</p>
        </div>
        <ul className="max-h-[60vh] divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200 bg-white shadow-sm">
          {roles.map((r) => (
            <li key={r.role_id}>
              <button disabled={busy !== null} onClick={() => void pick(r.role_id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-brand-50 disabled:opacity-60">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{r.name}</span>
                  <span className="block text-xs text-stone-500">{r.branches ?? "All branches"}</span>
                </span>
                {busy === r.role_id ? <Spinner /> : <ChevronRight className="size-4 text-stone-400" />}
              </button>
            </li>
          ))}
        </ul>
        {error && <ErrorNote error={error} />}
        <button onClick={() => void signOut()} className="mx-auto flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-800">
          <LogOut className="size-3.5" /> Sign out
        </button>
      </div>
    </div>
  );
}

import { Clock, LogOut, RefreshCw, UserX } from "lucide-react";
import { useAuth } from "../lib/auth";

const messages = {
  none: {
    title: "Your login isn't linked to an employee record",
    body: "Ask HR to link this login to your employee profile.",
  },
  pending: {
    title: "Your account is waiting for approval",
    body: "HR has registered you. You can sign in once management approves your account.",
  },
  suspended: {
    title: "Your account is suspended",
    body: "Please contact HR or your supervisor.",
  },
  deactivated: {
    title: "Your account is deactivated",
    body: "Please contact HR if you think this is a mistake.",
  },
  rejected: {
    title: "Your registration was not approved",
    body: "Please contact HR for details.",
  },
} as const;

export default function AccountStatus() {
  const { profile, signOut, reload, session } = useAuth();
  const key = profile ? (profile.status === "active" ? "none" : profile.status) : "none";
  const msg = messages[key];
  const Icon = key === "pending" ? Clock : UserX;

  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-stone-200 bg-white p-6 text-center shadow-sm">
        <Icon className="mx-auto mb-3 size-10 text-brand-500" />
        <h1 className="text-lg font-semibold">{msg.title}</h1>
        <p className="mt-1 text-sm text-stone-600">{msg.body}</p>
        <p className="mt-3 text-xs text-stone-400">
          Signed in as {session?.user.email}
          {profile && ` · ${profile.ref_no}`}
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <button
            onClick={() => void reload()}
            className="inline-flex items-center gap-2 rounded-lg border border-stone-300 px-3 py-2 text-sm hover:bg-stone-50"
          >
            <RefreshCw className="size-4" /> Check again
          </button>
          <button
            onClick={() => void signOut()}
            className="inline-flex items-center gap-2 rounded-lg bg-stone-800 px-3 py-2 text-sm text-white hover:bg-stone-900"
          >
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

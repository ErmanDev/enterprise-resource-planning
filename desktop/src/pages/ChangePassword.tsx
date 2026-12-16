import { KeyRound, LogOut } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button, Field, PasswordInput } from "../components/form";
import { ErrorNote } from "../components/ui";
import { useAuth } from "../lib/auth";

const MIN_LENGTH = 8;

/**
 * Choose a new password. Shown on its own (forced) after HR creates or resets
 * a login, and as a normal page from the sidebar at any other time.
 */
export default function ChangePassword({ forced = false }: { forced?: boolean }) {
  const { changePassword, signOut, profile } = useAuth();
  const navigate = useNavigate();
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (pw.length < MIN_LENGTH) return setError(`Use at least ${MIN_LENGTH} characters.`);
    if (pw !== again) return setError("The two passwords don't match.");
    setBusy(true);
    const message = await changePassword(pw);
    setBusy(false);
    if (message) {
      setError(
        /different from the old/i.test(message) ? "Choose a password different from the temporary one." : message,
      );
      return;
    }
    setDone(true);
    if (!forced) setTimeout(() => navigate("/"), 1200);
  }

  const form = (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-4 rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
      <Field label="New password" required hint={`At least ${MIN_LENGTH} characters. Don't reuse the temporary password.`}>
        <PasswordInput aria-label="New password" required autoFocus autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      </Field>
      <Field label="Type it again" required>
        <PasswordInput aria-label="New password again" required autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      </Field>
      {error && <ErrorNote error={error} />}
      {done && !forced && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Password changed.</p>}
      <Button type="submit" variant="primary" busy={busy} className="w-full">
        <KeyRound className="size-4" /> Save new password
      </Button>
    </form>
  );

  if (!forced) {
    return (
      <div className="mx-auto max-w-md space-y-4 p-6">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <KeyRound className="size-6 text-stone-500" /> Change password
        </h1>
        {form}
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand-50 via-stone-100 to-stone-200 p-6">
      <div className="w-full max-w-sm space-y-4">
        <div className="text-center">
          <KeyRound className="mx-auto mb-2 size-10 text-brand-500" />
          <h1 className="text-xl font-semibold">Welcome{profile ? `, ${profile.first_name}` : ""}</h1>
          <p className="text-sm text-stone-600">
            You signed in with a temporary password from HR. Choose your own password to continue. Only you will know it.
          </p>
        </div>
        {form}
        <button
          onClick={() => void signOut()}
          className="mx-auto flex items-center gap-1.5 text-xs text-stone-500 hover:text-stone-800"
        >
          <LogOut className="size-3.5" /> Sign out
        </button>
      </div>
    </div>
  );
}

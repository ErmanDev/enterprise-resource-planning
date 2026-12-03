import { KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";

export default function Login() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const message = await signIn(email.trim(), password);
    if (message) setError(message === "Invalid login credentials" ? "Wrong login ID or password." : message);
    setBusy(false);
  }

  return (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand-50 via-stone-100 to-stone-200 p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-brand-500 text-xl font-bold text-white shadow">
            PB
          </div>
          <h1 className="text-xl font-semibold">Panoy Balutan IBMS</h1>
          <p className="text-sm text-stone-500">Sign in with your employee account</p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4 rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-700">Login ID</span>
            <input
              type="text"
              required
              autoComplete="username"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="EMP-0004"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-700">Password</span>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
            />
          </label>

          {error && <ErrorNote error={error} />}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            {busy ? <Spinner className="text-white" /> : <KeyRound className="size-4" />}
            Sign in
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-stone-500">
          Your login ID is your employee number (EMP-…). No login yet, or forgot your password? Ask HR.
        </p>
      </div>
    </div>
  );
}

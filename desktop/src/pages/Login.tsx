import { KeyRound } from "lucide-react";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import logo from "../assets/logo.jpg";
import { Button, Input } from "../components/form";
import { ErrorNote } from "../components/ui";
import { useAuth } from "../lib/auth";
import { isOnline, onOnlineChange } from "../lib/net";

export default function Login() {
  const { signIn, notice } = useAuth();
  const online = useSyncExternalStore(onOnlineChange, isOnline);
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
          <img src={logo} alt="PB Agroventure" className="mx-auto mb-3 size-28 rounded-2xl shadow" />
          <h1 className="text-xl font-semibold">Panoy Balutan IBMS</h1>
          <p className="text-sm text-stone-600">Sign in with your employee account</p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4 rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-700">Login ID</span>
            <Input
              type="text"
              required
              autoComplete="username"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="EMP-0004"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
             
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-700">Password</span>
            <Input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
             
            />
          </label>

          {notice && !error && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{notice}</p>}
          {!online && (
            <p className="rounded-lg bg-stone-100 p-3 text-sm text-stone-700">
              No internet. You can still sign in if you've signed in on this computer with internet in the last 7 days.
            </p>
          )}
          {error && <ErrorNote error={error} />}

          <Button type="submit" variant="primary" busy={busy} className="w-full">
            {!busy && <KeyRound className="size-4" />}
            Sign in
          </Button>
        </form>

        <p className="mt-4 text-center text-xs text-stone-600">
          Your login ID is your employee number (EMP-…). No login yet, or forgot your password? Ask HR.
        </p>
      </div>
    </div>
  );
}

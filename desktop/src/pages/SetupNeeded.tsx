import { Settings } from "lucide-react";

export default function SetupNeeded() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
        <Settings className="mb-3 size-8 text-brand-500" />
        <h1 className="text-lg font-semibold">Connect the app to the database</h1>
        <p className="mt-1 text-sm text-stone-600">
          Copy <code className="rounded bg-stone-100 px-1">.env.example</code> to{" "}
          <code className="rounded bg-stone-100 px-1">.env.local</code> in the <code>desktop</code> folder, fill in{" "}
          <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, then restart the app.
        </p>
      </div>
    </div>
  );
}

import { CircleAlert, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

export function Card({
  title,
  icon,
  action,
  children,
  className = "",
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`flex min-w-0 flex-col rounded-xl border border-stone-200 bg-white shadow-sm ${className}`}>
      <header className="flex items-center gap-2 border-b border-stone-100 px-4 py-3">
        {icon && <span className="text-stone-500">{icon}</span>}
        <h2 className="text-sm font-semibold text-stone-800">{title}</h2>
        {action && <div className="ml-auto">{action}</div>}
      </header>
      <div className="flex-1 p-4">{children}</div>
    </section>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <LoaderCircle role="status" aria-label="Loading" className={`size-4 animate-spin text-stone-500 ${className}`} />;
}

export function FullScreenSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner className="size-6" />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-stone-500">{children}</p>;
}

export function ErrorNote({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <p role="alert" className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

/** Loading / error / empty / data, for react-query results. */
export function QueryState<T>({
  query,
  empty,
  isEmpty,
  children,
}: {
  query: { isPending: boolean; isPlaceholderData: boolean; fetchStatus: string; error: unknown; data: T | undefined };
  empty: ReactNode;
  isEmpty: (data: T) => boolean;
  children: (data: T) => ReactNode;
}) {
  // Offline with no saved copy: don't spin forever, or pass off the previous filter's list as the answer.
  if (query.fetchStatus === "paused" && (query.isPending || query.isPlaceholderData)) return <Empty>This needs internet the first time you open it.</Empty>;
  if (query.isPending) {
    return (
      <div className="flex justify-center py-6">
        <Spinner />
      </div>
    );
  }
  if (query.error) return <ErrorNote error={query.error} />;
  if (query.data === undefined || isEmpty(query.data)) return <Empty>{empty}</Empty>;
  return <>{children(query.data)}</>;
}

export function Badge({ tone = "stone", children }: { tone?: "stone" | "amber" | "red" | "green" | "blue"; children: ReactNode }) {
  const tones = {
    stone: "bg-stone-100 text-stone-700",
    amber: "bg-amber-100 text-amber-800",
    red: "bg-red-100 text-red-700",
    green: "bg-emerald-100 text-emerald-700",
    blue: "bg-sky-100 text-sky-700",
  } as const;
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

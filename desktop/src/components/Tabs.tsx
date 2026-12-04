import { useSearchParams } from "react-router";

export interface TabDef {
  key: string;
  label: string;
}

/** The open tab lives in the URL (?tab=), so a reload or a shared link keeps it. */
export function useTab(tabs: TabDef[]): [string, (key: string) => void] {
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((t) => t.key === params.get("tab"))?.key ?? tabs[0]?.key ?? "";
  return [tab, (key) => setParams({ tab: key }, { replace: true })];
}

export function Tabs({ tabs, tab, onTab }: { tabs: TabDef[]; tab: string; onTab: (key: string) => void }) {
  return (
    <nav className="flex gap-1 border-b border-stone-200">
      {tabs.map((t) => (
        <button
          key={t.key}
          aria-current={tab === t.key || undefined}
          onClick={() => onTab(t.key)}
          className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${
            tab === t.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
          }`}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );
}

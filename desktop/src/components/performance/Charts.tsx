import { CircleCheck } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { monthName } from "../Period";
import { formatInt, formatPeso } from "../../lib/format";
import type { PerformanceKind, PerformanceReportRow } from "../../lib/performance";

/* Chart colours. Validated together as a categorical set (dataviz validate_palette, light, on white):
   navy, aqua, red, yellow all pass band, chroma, CVD and normal-vision gates. Aqua and yellow sit under
   3:1 on white, so every mark also has its name and number in text (labels, legend, tooltip, the table below). */
const VIZ = { navy: "#2f4f8f", aqua: "#00b894", red: "#ec4647", yellow: "#f2a600" };

const peso = (n: number) => formatPeso(n);
const pesoShort = (n: number) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", notation: "compact", maximumFractionDigits: 1 }).format(n);

const subject: Record<PerformanceKind, string> = { branch: "store", vendor: "vendor or kiosk", wholesale: "customer" };
const TOP = 8;

interface Props {
  kind: PerformanceKind;
  rows: PerformanceReportRow[];
  /** Last month's rows by id, when the period is a month. */
  prevById: Map<string, PerformanceReportRow> | null;
  periodLabel: string;
  prevMonth: string;
  /** True while a new period loads: the old charts stay, dimmed. */
  stale: boolean;
}

/** Sales ranked, remittance short or over, and where the pieces went, for the rows the table below lists. */
export function PerformanceCharts({ kind, rows, prevById, periodLabel, prevMonth, stale }: Props) {
  return (
    <section
      aria-label="Charts"
      className={`rounded-xl border border-stone-200 bg-white shadow-sm transition-opacity duration-200 ${stale ? "opacity-60" : ""}`}
    >
      <div className="grid divide-y divide-stone-100 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <SalesRanked kind={kind} rows={rows} prevById={prevById} periodLabel={periodLabel} prevMonth={prevMonth} />
        <ShortOrOver kind={kind} rows={rows} periodLabel={periodLabel} />
      </div>
      <PiecesSplit kind={kind} rows={rows} periodLabel={periodLabel} />
    </section>
  );
}

function ChartHead({ title, note, children }: { title: string; note: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-3 flex flex-wrap items-end gap-x-4 gap-y-1">
      <div className="flex-1">
        <h2 className="text-sm font-semibold text-stone-900">{title}</h2>
        <p className="text-xs text-stone-500">{note}</p>
      </div>
      {children}
    </header>
  );
}

/** The hover and focus readout: value first, name under it. */
function Tip({ value, label, style }: { value: string; label: string; style?: CSSProperties }) {
  return (
    <span
      role="presentation"
      style={style}
      className="pointer-events-none invisible absolute bottom-full z-20 mb-1.5 w-max max-w-64 rounded-md bg-stone-900 px-2.5 py-1.5 text-xs text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100"
    >
      <span className="num block font-semibold">{value}</span>
      <span className="block text-stone-300">{label}</span>
    </span>
  );
}

const rowClass =
  "group relative grid h-7 grid-cols-[9rem_1fr] items-center gap-3 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-400";

// ---------------------------------------------------------------- Sales, ranked

interface SalesItem {
  id: string;
  name: string;
  now: number;
  then: number | null;
}

function SalesRanked({ kind, rows, prevById, periodLabel, prevMonth }: Omit<Props, "stale">) {
  const all: SalesItem[] = rows
    .map((r) => ({ id: r.id, name: r.name, now: Number(r.revenue), then: prevById ? Number(prevById.get(r.id)?.revenue ?? 0) : null }))
    .sort((a, b) => b.now - a.now || a.name.localeCompare(b.name));
  let items = all;
  if (all.length > TOP) {
    const rest = all.slice(TOP - 1);
    items = [
      ...all.slice(0, TOP - 1),
      {
        id: "others",
        name: `${rest.length} others`,
        now: rest.reduce((s, i) => s + i.now, 0),
        then: prevById ? rest.reduce((s, i) => s + (i.then ?? 0), 0) : null,
      },
    ];
  }
  const max = Math.max(1, ...items.map((i) => Math.max(i.now, i.then ?? 0)));
  // The bar may use the track less room for its end label, so the label never leaves the card.
  const at = (v: number) => `calc((100% - 4.5rem) * ${v / max})`;

  return (
    <div className="p-4">
      <ChartHead title={`Sales by ${subject[kind]}`} note={periodLabel}>
        {prevById && (
          <span className="flex items-center gap-1.5 text-xs text-stone-500">
            <span aria-hidden className="h-3 w-0.5 rounded-full bg-stone-500" /> {monthName(prevMonth)}
          </span>
        )}
      </ChartHead>
      <ul className="space-y-0.5">
        {items.map((i) => {
          const change = i.then && i.then > 0 ? Math.round((i.now / i.then - 1) * 100) : null;
          const was = i.then === null ? "" : `, ${monthName(prevMonth)}: ${peso(i.then)}`;
          return (
            <li key={i.id} tabIndex={0} aria-label={`${i.name}: ${peso(i.now)}${was}`} className={rowClass}>
              <span className="truncate text-xs text-stone-700" title={i.name}>
                {i.name}
              </span>
              <span className="relative flex h-full items-center">
                <span
                  className="h-3 rounded-r transition-[filter] duration-150 group-hover:brightness-125 group-focus-visible:brightness-125"
                  style={{ width: at(i.now), minWidth: i.now > 0 ? 2 : 0, background: VIZ.navy }}
                />
                {/* The label sits past the bar or last month's tick, whichever ends further out. */}
                <span className="num absolute text-xs font-medium text-stone-700" style={{ left: `calc(${at(Math.max(i.now, i.then ?? 0))} + 0.5rem)` }}>
                  {pesoShort(i.now)}
                </span>
                {i.then !== null && i.then > 0 && (
                  <span aria-hidden className="absolute h-5 w-0.5 -translate-x-1/2 rounded-full bg-stone-500 ring-2 ring-white" style={{ left: at(i.then) }} />
                )}
                <Tip
                  value={peso(i.now)}
                  label={
                    i.then === null
                      ? i.name
                      : `${i.name} · ${monthName(prevMonth)} ${peso(i.then)}${change === null ? "" : change === 0 ? ", same" : `, ${change > 0 ? "up" : "down"} ${formatInt(Math.abs(change))}%`}`
                  }
                />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- Remittance, short or over

function ShortOrOver({ kind, rows, periodLabel }: { kind: PerformanceKind; rows: PerformanceReportRow[]; periodLabel: string }) {
  const wholesale = kind === "wholesale";
  const shortWord = wholesale ? "owed" : "short";
  const reported = rows.filter((r) => r.days > 0);
  const off = reported.filter((r) => Math.abs(Number(r.difference)) >= 0.005);
  const items = [...off]
    .sort((a, b) => Math.abs(Number(b.difference)) - Math.abs(Number(a.difference)))
    .slice(0, TOP)
    .sort((a, b) => Number(a.difference) - Number(b.difference));
  const max = Math.max(1, ...items.map((r) => Math.abs(Number(r.difference))));
  const settled = reported.length - off.length;
  const hidden = off.length - items.length;
  const note = [
    wholesale ? "Paid less what was to be paid" : "Actual less expected remittance",
    settled > 0 ? `${formatInt(settled)} settled` : "",
    hidden > 0 ? `${formatInt(hidden)} more in the table` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="p-4">
      <ChartHead title={wholesale ? "Owed or overpaid" : "Short or over"} note={`${periodLabel} · ${note}`}>
        {items.length > 0 && (
          <span className="flex items-center gap-3 text-xs text-stone-500">
            <Key color={VIZ.red} label={wholesale ? "Owed" : "Short"} />
            <Key color={VIZ.navy} label="Over" />
          </span>
        )}
      </ChartHead>
      {items.length === 0 ? (
        <p className="flex h-24 items-center justify-center gap-2 text-sm text-stone-600">
          <CircleCheck className="size-4 text-emerald-700" aria-hidden />
          {reported.length === 0 ? `Nothing reported for ${periodLabel}.` : `Everyone settled for ${periodLabel}.`}
        </p>
      ) : (
        <ul className="space-y-0.5">
          {items.map((r) => {
            const d = Number(r.difference);
            const short = d < 0;
            const word = short ? shortWord : "over";
            // Each half keeps 4.5rem for the end label.
            const len = `calc((50% - 4.5rem) * ${Math.abs(d) / max})`;
            return (
              <li key={r.id} tabIndex={0} aria-label={`${r.name}: ${peso(Math.abs(d))} ${word}`} className={rowClass}>
                <span className="truncate text-xs text-stone-700" title={r.name}>
                  {r.name}
                </span>
                <span className="relative block h-full">
                  <span aria-hidden className="absolute inset-y-0 left-1/2 w-px bg-stone-300" />
                  <span
                    className={`absolute top-1/2 h-3 -translate-y-1/2 transition-[filter] duration-150 group-hover:brightness-125 group-focus-visible:brightness-125 ${short ? "rounded-l" : "rounded-r"}`}
                    style={{ width: len, minWidth: 2, background: short ? VIZ.red : VIZ.navy, ...(short ? { right: "50%" } : { left: "50%" }) }}
                  />
                  <span
                    className="num absolute top-1/2 -translate-y-1/2 text-xs whitespace-nowrap text-stone-700"
                    style={short ? { right: `calc(50% + ${len} + 0.375rem)` } : { left: `calc(50% + ${len} + 0.375rem)` }}
                  >
                    {pesoShort(Math.abs(d))} {word}
                  </span>
                  <Tip
                    value={`${peso(Math.abs(d))} ${word}`}
                    label={`${r.name} · ${wholesale ? "to be paid" : "expected"} ${peso(Number(r.expected))}, ${wholesale ? "paid" : "remitted"} ${peso(Number(r.actual))}`}
                    style={short ? { right: "50%" } : { left: "50%" }}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: color }} />
      {label}
    </span>
  );
}

// ---------------------------------------------------------------- Where the pieces went

function PiecesSplit({ kind, rows, periodLabel }: { kind: PerformanceKind; rows: PerformanceReportRow[]; periodLabel: string }) {
  const total = (k: "balut_sold" | "penoy_sold" | "damaged" | "returned") => rows.reduce((s, r) => s + Number(r[k]), 0);
  const parts = [
    { key: "balut", label: kind === "wholesale" ? "Balut bought" : "Balut sold", value: total("balut_sold"), color: VIZ.navy, ink: "text-white" },
    { key: "penoy", label: kind === "wholesale" ? "Penoy bought" : "Penoy sold", value: total("penoy_sold"), color: VIZ.aqua, ink: "text-white" },
    { key: "damaged", label: "Damaged", value: total("damaged"), color: VIZ.red, ink: "text-white" },
    { key: "returned", label: "Returned", value: total("returned"), color: VIZ.yellow, ink: "text-stone-950" },
  ].filter((p) => p.value > 0);
  const whole = parts.reduce((s, p) => s + p.value, 0);
  if (whole === 0) return null;
  const share = (v: number) => (v / whole) * 100;
  const pct = (v: number) => {
    const s = share(v);
    return s > 0 && s < 1 ? "<1%" : `${formatInt(Math.round(s))}%`;
  };

  return (
    <div className="border-t border-stone-100 p-4">
      <ChartHead title="Where the pieces went" note={`${periodLabel} · ${formatInt(whole)} pieces ${kind === "wholesale" ? "bought" : "sold, damaged or returned"}`} />
      <div role="list" aria-label="Where the pieces went" className="flex h-7 gap-0.5">
        {parts.map((p) => (
          <div
            key={p.key}
            role="listitem"
            tabIndex={0}
            aria-label={`${p.label}: ${formatInt(p.value)} pieces, ${pct(p.value)}`}
            className="group relative min-w-1 rounded outline-none transition-[filter] duration-150 hover:brightness-110 focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2"
            style={{ flexGrow: p.value, flexBasis: 0, background: p.color }}
          >
            {/* Printed only where the block is wide enough to hold it; the rest is in the tooltip and legend. */}
            {share(p.value) >= 7 && (
              <span className={`num absolute inset-y-0 left-2 flex items-center text-xs font-semibold ${p.ink}`}>{pct(p.value)}</span>
            )}
            <Tip value={`${formatInt(p.value)} pieces · ${pct(p.value)}`} label={p.label} style={{ left: 0 }} />
          </div>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-stone-600">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: p.color }} />
            {p.label}
            <span className="num text-stone-900">{formatInt(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

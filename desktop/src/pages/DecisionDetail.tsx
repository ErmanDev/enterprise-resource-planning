import { ArrowLeft, CalendarClock, Globe, Lock, MessageSquarePlus, Pencil } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import DecisionForm from "../components/decisions/DecisionForm";
import { Button, Field, Select, Textarea } from "../components/form";
import { Badge, Empty, ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  categoryLabel,
  decisionStatusLabel,
  decisionStatusTone,
  useAddDecisionNote,
  useDecision,
  useDecisionNotes,
  type DecisionRow,
  type DecisionStatus,
} from "../lib/decisions";
import { formatDate, timeAgo } from "../lib/format";

export default function DecisionDetail() {
  const { id } = useParams();
  const { can, profile } = useAuth();
  const q = useDecision(id);
  const [editing, setEditing] = useState(false);

  if (q.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  const d = q.data;
  if (!d) return <div className="p-6"><Empty>This decision doesn't exist or isn't visible to you.</Empty></div>;

  const canRecord = can("decision.record");
  const canUpdate = canRecord || d.owner_id === profile?.employee_id;

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <Link to="/decisions" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800">
        <ArrowLeft className="size-4" /> Decisions
      </Link>

      <article className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        {editing ? (
          <>
            <h2 className="mb-3 text-lg font-semibold">Edit decision</h2>
            <DecisionForm decision={d} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
          </>
        ) : (
          <Details d={d} canEdit={canRecord} onEdit={() => setEditing(true)} />
        )}
      </article>

      <Timeline decisionId={d.id} current={d.status} canUpdate={canUpdate} />
    </div>
  );
}

function Details({ d, canEdit, onEdit }: { d: DecisionRow; canEdit: boolean; onEdit: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{d.title}</h1>
            <Badge tone={decisionStatusTone[d.status]}>{decisionStatusLabel[d.status]}</Badge>
            {d.overdue && <Badge tone="red">Overdue</Badge>}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-stone-500">
            <span className="num">{d.ref_no}</span>
            <span>{categoryLabel[d.category]}</span>
            <span className="inline-flex items-center gap-1">
              {d.visibility === "all_staff" ? <Globe className="size-3.5" /> : <Lock className="size-3.5" />}
              {d.visibility === "all_staff" ? "All staff can see this" : "Leadership only"}
            </span>
          </p>
        </div>
        {canEdit && (
          <Button onClick={onEdit}>
            <Pencil className="size-4" /> Edit
          </Button>
        )}
      </div>

      <section>
        <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">What was decided</h2>
        <p className="mt-1 whitespace-pre-line">{d.decision}</p>
      </section>
      {d.reason && (
        <section>
          <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">Why</h2>
          <p className="mt-1 whitespace-pre-line text-stone-700">{d.reason}</p>
        </section>
      )}

      <dl className="grid gap-3 rounded-lg bg-stone-50 p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs text-stone-500">Decided</dt>
          <dd>
            {formatDate(d.decided_on)}
            <span className="block text-xs text-stone-500">by {d.decided_by_name ?? "—"}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Applies to</dt>
          <dd>{d.branch_name}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Carried out by</dt>
          <dd>{d.owner_name ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Due</dt>
          <dd className={d.overdue ? "font-medium text-red-700" : ""}>
            {d.due_on ? (
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="size-3.5" /> {formatDate(d.due_on)}
              </span>
            ) : (
              "—"
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Timeline({ decisionId, current, canUpdate }: { decisionId: string; current: DecisionStatus; canUpdate: boolean }) {
  const notes = useDecisionNotes(decisionId);
  const add = useAddDecisionNote(decisionId);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<DecisionStatus | "">("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await add.mutateAsync({ note: note.trim(), status: status || null });
    setNote("");
    setStatus("");
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="mb-3 font-semibold">Progress</h2>
      {notes.isPending ? (
        <Spinner />
      ) : notes.error ? (
        <ErrorNote error={notes.error} />
      ) : notes.data.length === 0 ? (
        <p className="text-sm text-stone-500">No updates yet.</p>
      ) : (
        <ol className="relative space-y-4 border-l border-stone-200 pl-5">
          {notes.data.map((n) => (
            <li key={n.id} className="relative">
              <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-white bg-brand-500" aria-hidden />
              <p className="text-sm whitespace-pre-line">{n.note}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                <span>{n.created_by_name}</span>
                <span title={formatDate(n.created_at)}>{timeAgo(n.created_at)}</span>
                {n.status_to && (
                  <span>
                    {n.status_from ? decisionStatusLabel[n.status_from] : "—"} →{" "}
                    <Badge tone={decisionStatusTone[n.status_to]}>{decisionStatusLabel[n.status_to]}</Badge>
                  </span>
                )}
              </p>
            </li>
          ))}
        </ol>
      )}

      {canUpdate && (
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="mt-5 space-y-3 border-t border-stone-100 pt-4">
          <Field label="Add an update" required>
            <Textarea
              required
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              aria-label="Note"
              placeholder="What happened, what's next"
            />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Change status" className="w-56">
              <Select value={status} onChange={(e) => setStatus(e.target.value as DecisionStatus | "")}>
                <option value="">Keep “{decisionStatusLabel[current]}”</option>
                {(Object.keys(decisionStatusLabel) as DecisionStatus[])
                  .filter((s) => s !== current)
                  .map((s) => (
                    <option key={s} value={s}>
                      {decisionStatusLabel[s]}
                    </option>
                  ))}
              </Select>
            </Field>
            <Button type="submit" variant="primary" busy={add.isPending} className="ml-auto">
              <MessageSquarePlus className="size-4" /> Post update
            </Button>
          </div>
          {add.error && <ErrorNote error={add.error} />}
        </form>
      )}
    </section>
  );
}

import { Lock, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import {
  CONCERNS_PAGE,
  concernKindLabel,
  concernStatusLabel,
  concernStatusTone,
  useConcern,
  useConcerns,
  useReplyToConcern,
  useResolveConcern,
  useSubmitConcern,
  type ConcernKind,
  type ConcernView,
} from "../../lib/comms";
import { timeAgo } from "../../lib/format";
import { Button, Field, Input, Select, Textarea } from "../form";
import { Pager } from "../Pager";
import { Badge, Empty, ErrorNote, QueryState } from "../ui";

/** Concerns, questions, suggestions and feedback: raised by staff, answered and resolved by management. */
export default function Concerns() {
  const { can } = useAuth();
  const reviewer = can("concern.review") || can("concern.confidential");
  const [view, setView] = useState<ConcernView>(reviewer ? "review" : "mine");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const list = useConcerns(view, page);

  return (
    <div className="grid grid-cols-[22rem_1fr] gap-4">
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="flex items-center gap-2 border-b border-stone-100 px-3 py-2">
          {reviewer ? (
            <Select
              aria-label="Show"
              className="flex-1"
              value={view}
              onChange={(x) => {
                setView(x.target.value as ConcernView);
                setPage(0);
              }}
            >
              <option value="review">To answer</option>
              <option value="all">All I can see</option>
              <option value="mine">Raised by me</option>
            </Select>
          ) : (
            <h2 className="flex-1 text-sm font-semibold">My concerns and feedback</h2>
          )}
          <Button variant="primary" onClick={() => setOpen("new")}>
            <Plus className="size-4" /> Raise
          </Button>
        </header>
        <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={view === "review" ? "Nothing to answer." : "Nothing here yet."}>
          {({ rows, total }) => (
            <>
              <ul className="divide-y divide-stone-100">
                {rows.map((c) => (
                  <li key={c.id}>
                    <button
                      onClick={() => setOpen(c.id)}
                      aria-current={open === c.id || undefined}
                      className={`block w-full px-3 py-2 text-left hover:bg-stone-50 ${open === c.id ? "bg-brand-50" : ""}`}
                    >
                      <span className="flex items-center gap-2">
                        {c.is_confidential && <Lock className="size-3.5 shrink-0 text-stone-500" aria-label="Confidential" />}
                        <span className="flex-1 truncate text-sm font-medium">{c.subject}</span>
                        <Badge tone={concernStatusTone[c.status]}>{concernStatusLabel[c.status]}</Badge>
                      </span>
                      <span className="block truncate text-xs text-stone-500">
                        {concernKindLabel[c.kind]} · {c.is_mine ? "you" : c.submitted_by_name} · {c.branch_name} · {timeAgo(c.last_activity_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <Pager page={page} total={total} size={CONCERNS_PAGE} onPage={setPage} className="border-t border-stone-100 px-3 py-2" />
            </>
          )}
        </QueryState>
      </section>
      <section className="flex h-[30rem] min-w-0 flex-col rounded-xl border border-stone-200 bg-white shadow-sm">
        {open === "new" ? (
          <RaiseForm
            onDone={(id) => {
              setView("mine");
              setPage(0);
              setOpen(id);
            }}
          />
        ) : open ? (
          <Detail key={open} id={open} />
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <Empty>Pick a concern to read it and answer.</Empty>
          </div>
        )}
      </section>
    </div>
  );
}

function Detail({ id }: { id: string }) {
  const q = useConcern(id);
  const reply = useReplyToConcern();
  const resolve = useResolveConcern();
  const [body, setBody] = useState("");
  const [resolving, setResolving] = useState(false);
  const [note, setNote] = useState("");
  const c = q.data?.concern;
  if (!c) return q.error ? <ErrorNote error={q.error} /> : null;

  return (
    <>
      <header className="border-b border-stone-100 px-4 py-2">
        <p className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
          <Badge tone={concernStatusTone[c.status]}>{concernStatusLabel[c.status]}</Badge>
          {c.is_confidential && (
            <span className="inline-flex items-center gap-1">
              <Lock className="size-3" /> Confidential (CEO, COO and HR only)
            </span>
          )}
          <span>
            {c.ref_no} · {concernKindLabel[c.kind]} · {c.submitted_by_name} · {c.branch_name}
          </span>
        </p>
        <h2 className="mt-1 font-semibold">{c.subject}</h2>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
        <p className="whitespace-pre-line">{c.body}</p>
        {q.data?.replies.map((r) => (
          <div key={r.id} className={`rounded-lg px-3 py-2 ${r.is_mine ? "bg-brand-50" : "bg-stone-100"}`}>
            <p className="text-xs font-semibold text-stone-600">
              {r.author_name} · {timeAgo(r.created_at)}
            </p>
            <p className="whitespace-pre-line">{r.body}</p>
          </div>
        ))}
        {c.status === "resolved" && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
            <p className="text-xs font-semibold text-emerald-800">
              Resolved by {c.resolved_by_name} · {c.resolved_at && timeAgo(c.resolved_at)}
            </p>
            <p className="whitespace-pre-line">{c.resolution_note}</p>
            {c.is_mine && <p className="mt-1 text-xs text-stone-600">Not sorted? Answer below and it opens again.</p>}
          </div>
        )}
      </div>
      {resolving ? (
        <form
          aria-label={`Resolve ${c.ref_no}`}
          className="flex items-end gap-2 border-t border-stone-100 p-3"
          onSubmit={(x) => {
            x.preventDefault();
            void resolve
              .mutateAsync({ id: c.id, note })
              .then(() => setResolving(false))
              .catch(() => undefined);
          }}
        >
          <Textarea aria-label="What was decided or done" required rows={2} placeholder="What was decided or done (the employee sees it)" value={note} onChange={(x) => setNote(x.target.value)} />
          <Button type="submit" variant="primary" busy={resolve.isPending}>
            Resolve
          </Button>
          <Button type="button" variant="ghost" onClick={() => setResolving(false)}>
            Back
          </Button>
        </form>
      ) : (
        <form
          aria-label={`Answer ${c.ref_no}`}
          className="flex items-end gap-2 border-t border-stone-100 p-3"
          onSubmit={(x) => {
            x.preventDefault();
            void reply
              .mutateAsync({ id: c.id, body })
              .then(() => setBody(""))
              .catch(() => undefined);
          }}
        >
          <Textarea aria-label="Answer" required rows={2} placeholder="Write an answer" value={body} onChange={(x) => setBody(x.target.value)} />
          <Button type="submit" busy={reply.isPending}>
            Answer
          </Button>
          {c.can_review && c.status !== "resolved" && (
            <Button type="button" variant="primary" onClick={() => setResolving(true)}>
              Resolve
            </Button>
          )}
        </form>
      )}
      {(reply.error || resolve.error) && <ErrorNote error={reply.error ?? resolve.error} />}
    </>
  );
}

/** onDone gets the new concern, or null when it was kept offline (it appears once sent). */
function RaiseForm({ onDone }: { onDone: (id: string | null) => void }) {
  const submit = useSubmitConcern();
  const [kind, setKind] = useState<ConcernKind>("concern");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [confidential, setConfidential] = useState(false);

  async function onSubmit(x: FormEvent) {
    x.preventDefault();
    onDone((await submit.mutateAsync({ kind, subject: subject.trim(), body: body.trim(), confidential }))?.id ?? null);
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="Raise a concern" className="flex flex-1 flex-col gap-3 p-4">
      <h2 className="text-sm font-semibold">Raise a concern, question, suggestion or feedback</h2>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Type" required>
          <Select value={kind} onChange={(x) => setKind(x.target.value as ConcernKind)}>
            {Object.entries(concernKindLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Subject" required className="col-span-2">
          <Input required placeholder="e.g. Eggs arrive late" value={subject} onChange={(x) => setSubject(x.target.value)} />
        </Field>
      </div>
      <Field label="Details" required>
        <Textarea required rows={5} value={body} onChange={(x) => setBody(x.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={confidential} onChange={(x) => setConfidential(x.target.checked)} /> Confidential: an HR or personal matter (only the CEO, COO and HR see it)
      </label>
      {submit.error && <ErrorNote error={submit.error} />}
      <div>
        <Button type="submit" variant="primary" busy={submit.isPending}>
          Send
        </Button>
      </div>
    </form>
  );
}

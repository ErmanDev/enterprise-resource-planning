import { ArrowLeft, Lock, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import {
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
import { Badge, ErrorNote, QueryState, Spinner } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

/** Concerns, questions, suggestions and feedback: raised by staff, answered and resolved by management. */
export default function Concerns() {
  const { can } = useAuth();
  const reviewer = can("concern.review") || can("concern.confidential");
  const [view, setView] = useState<ConcernView>(reviewer ? "review" : "mine");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const list = useConcerns(view, page);

  if (open === "new") {
    return (
      <RaiseForm
        onBack={() => setOpen(null)}
        onDone={(id) => {
          setView("mine");
          setPage(0);
          setOpen(id);
        }}
      />
    );
  }
  if (open) return <Detail key={open} id={open} onBack={() => setOpen(null)} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-stone-100 px-3 py-2">
        {reviewer ? (
          <Select
            aria-label="Show"
            className="flex-1 py-1.5!"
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
          <h3 className="flex-1 text-sm font-semibold">My concerns and feedback</h3>
        )}
        <Button variant="primary" className="cursor-pointer" onClick={() => setOpen("new")}>
          <Plus className="size-4" /> Raise
        </Button>
      </div>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={view === "review" ? "Nothing to answer." : "Nothing here yet."}>
        {({ rows, total }) => (
          <>
            <ul key={page} className="min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto">
              {rows.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setOpen(c.id)} className="block w-full cursor-pointer px-3 py-2.5 text-left hover:bg-stone-50">
                    <span className="flex items-center gap-2">
                      {c.is_confidential && <Lock className="size-3.5 shrink-0 text-stone-500" aria-label="Confidential" />}
                      <span className="flex-1 truncate text-sm font-medium">{c.subject}</span>
                      <Badge tone={concernStatusTone[c.status]}>{concernStatusLabel[c.status]}</Badge>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-stone-500">
                      {concernKindLabel[c.kind]} · {c.is_mine ? "you" : c.submitted_by_name} · {c.branch_name} · {timeAgo(c.last_activity_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-3 py-2" />
          </>
        )}
      </QueryState>
    </div>
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <Button type="button" variant="ghost" className="cursor-pointer p-1.5!" aria-label="Back to concerns" onClick={onBack}>
      <ArrowLeft className="size-4" />
    </Button>
  );
}

function Detail({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useConcern(id);
  const reply = useReplyToConcern();
  const resolve = useResolveConcern();
  const [body, setBody] = useState("");
  const [resolving, setResolving] = useState(false);
  const [note, setNote] = useState("");
  const c = q.data?.concern;
  if (!c) {
    return (
      <div className="p-3">
        <BackButton onBack={onBack} />
        {q.error ? <ErrorNote error={q.error} /> : <div className="flex justify-center py-6"><Spinner /></div>}
      </div>
    );
  }

  return (
    <>
      <header className="flex items-start gap-1 border-b border-stone-100 px-2 py-2">
        <BackButton onBack={onBack} />
        <div className="min-w-0 flex-1 pt-1">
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
          <h3 className="mt-1 text-sm font-semibold">{c.subject}</h3>
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-sm">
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
          className="space-y-2 border-t border-stone-100 p-3"
          onSubmit={(x) => {
            x.preventDefault();
            void resolve
              .mutateAsync({ id: c.id, note })
              .then(() => setResolving(false))
              .catch(() => undefined);
          }}
        >
          <Textarea aria-label="What was decided or done" required rows={2} placeholder="What was decided or done (the employee sees it)" value={note} onChange={(x) => setNote(x.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" className="cursor-pointer" onClick={() => setResolving(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="cursor-pointer" busy={resolve.isPending}>
              Resolve
            </Button>
          </div>
        </form>
      ) : (
        <form
          aria-label={`Answer ${c.ref_no}`}
          className="space-y-2 border-t border-stone-100 p-3"
          onSubmit={(x) => {
            x.preventDefault();
            void reply
              .mutateAsync({ id: c.id, body })
              .then(() => setBody(""))
              .catch(() => undefined);
          }}
        >
          <Textarea aria-label="Answer" required rows={2} placeholder="Write an answer" value={body} onChange={(x) => setBody(x.target.value)} />
          <div className="flex justify-end gap-2">
            {c.can_review && c.status !== "resolved" && (
              <Button type="button" className="cursor-pointer" onClick={() => setResolving(true)}>
                Resolve
              </Button>
            )}
            <Button type="submit" variant="primary" className="cursor-pointer" busy={reply.isPending}>
              Answer
            </Button>
          </div>
        </form>
      )}
      {(reply.error || resolve.error) && <ErrorNote error={reply.error ?? resolve.error} />}
    </>
  );
}

/** onDone gets the new concern, or null when it was kept offline (it appears once sent). */
function RaiseForm({ onDone, onBack }: { onDone: (id: string | null) => void; onBack: () => void }) {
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
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="Raise a concern" className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-1 border-b border-stone-100 px-2 py-2">
        <BackButton onBack={onBack} />
        <h3 className="text-sm font-semibold">Raise a concern or give feedback</h3>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <Field label="Type" required>
          <Select value={kind} onChange={(x) => setKind(x.target.value as ConcernKind)}>
            {Object.entries(concernKindLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Subject" required>
          <Input required placeholder="e.g. Eggs arrive late" value={subject} onChange={(x) => setSubject(x.target.value)} />
        </Field>
        <Field label="Details" required>
          <Textarea required rows={5} value={body} onChange={(x) => setBody(x.target.value)} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={confidential} onChange={(x) => setConfidential(x.target.checked)} />
          <span>Confidential: an HR or personal matter (only the CEO, COO and HR see it)</span>
        </label>
        {submit.error && <ErrorNote error={submit.error} />}
      </div>
      <div className="flex justify-end gap-2 border-t border-stone-100 p-3">
        <Button type="button" variant="ghost" className="cursor-pointer" onClick={onBack}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" className="cursor-pointer" busy={submit.isPending}>
          Send
        </Button>
      </div>
    </form>
  );
}

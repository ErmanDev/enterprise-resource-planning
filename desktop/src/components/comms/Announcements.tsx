import { ArrowLeft, Check, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import {
  announcementKindLabel,
  announcementKindTone,
  useAcknowledge,
  useAnnouncements,
  useNotAcknowledged,
  usePostAnnouncement,
  useTakeDown,
  type AnnouncementKind,
  type AnnouncementRow,
} from "../../lib/comms";
import { timeAgo } from "../../lib/format";
import { PAGE_SIZE } from "../../lib/paging";
import { useBranches, useDepartments } from "../../lib/setup";
import { Button, Field, Input, Select, Textarea } from "../form";
import { Pager } from "../Pager";
import { Badge, ErrorNote, QueryState } from "../ui";

type View = "mine" | "posted";

/** Announcements for me; for people who post them, also what they posted and who has read it. */
export default function Announcements() {
  const { can } = useAuth();
  const canPost = can("comms.announce");
  const [view, setView] = useState<View>("mine");
  const [page, setPage] = useState(0);
  const [posting, setPosting] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const list = useAnnouncements(view, page);

  if (posting) {
    return (
      <PostForm
        onDone={(msg) => {
          setPosting(false);
          setSaved(msg);
          if (msg) {
            setView("posted");
            setPage(0);
          }
        }}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {canPost && (
        <div className="flex items-center gap-2 border-b border-stone-100 px-3 py-2">
          <Select
            aria-label="Show"
            className="flex-1 py-1.5!"
            value={view}
            onChange={(x) => {
              setView(x.target.value as View);
              setPage(0);
            }}
          >
            <option value="mine">For me</option>
            <option value="posted">Posted (who read them)</option>
          </Select>
          <Button
            variant="primary"
            className="cursor-pointer"
            onClick={() => {
              setSaved(null);
              setPosting(true);
            }}
          >
            <Plus className="size-4" /> Post
          </Button>
        </div>
      )}
      {saved && <p className="px-3 pt-2 text-sm text-emerald-700">{saved}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={view === "mine" ? "No announcements for you yet." : "Nothing posted yet."}>
          {({ rows, total }) => (
            <>
              <ul className="divide-y divide-stone-100">
                {rows.map((a) => (
                  <AnnouncementItem key={a.id} a={a} view={view} />
                ))}
              </ul>
              <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-3 py-2" />
            </>
          )}
        </QueryState>
      </div>
    </div>
  );
}

function AnnouncementItem({ a, view }: { a: AnnouncementRow; view: View }) {
  const ack = useAcknowledge();
  const takeDown = useTakeDown();
  const [confirming, setConfirming] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const missing = useNotAcknowledged(a.id, showMissing);
  const needsAck = a.for_me && a.requires_ack && !a.acknowledged_at;
  return (
    <li className={`px-3 py-3 ${needsAck ? "bg-brand-50/60" : ""}`}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500">
        <Badge tone={announcementKindTone[a.kind]}>{announcementKindLabel[a.kind]}</Badge>
        {a.taken_down_at && <Badge tone="red">Taken down</Badge>}
        <span>
          {a.posted_by_name ?? "Management"} · {timeAgo(a.posted_at)}
        </span>
      </p>
      <h3 className="mt-1.5 text-sm font-semibold">{a.title}</h3>
      <p className={`mt-0.5 text-sm whitespace-pre-line text-stone-700 ${expanded ? "" : "line-clamp-3"}`}>{a.body}</p>
      <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-0.5 cursor-pointer text-xs font-medium text-brand-700 hover:underline">
        {expanded ? "Show less" : "Read all"}
      </button>
      <p className="mt-1 text-xs text-stone-500">
        <span className="num">{a.ref_no}</span> · to {a.audience}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {needsAck ? (
          <Button variant="primary" className="cursor-pointer" aria-label={`Acknowledge ${a.ref_no}`} busy={ack.isPending} onClick={() => ack.mutate(a.id)}>
            <Check className="size-4" /> Acknowledge
          </Button>
        ) : a.acknowledged_at && view === "mine" ? (
          <span className="text-xs text-emerald-700">Acknowledged {timeAgo(a.acknowledged_at)}</span>
        ) : null}
        {view === "posted" && a.requires_ack && a.ack_count !== null && (
          <span className="text-sm">
            <span className="num font-semibold">
              {a.ack_count} of {a.audience_size}
            </span>{" "}
            acknowledged
          </span>
        )}
        {view === "posted" && !a.taken_down_at && a.requires_ack && a.ack_count !== null && a.ack_count < (a.audience_size ?? 0) && (
          <Button variant="ghost" className="cursor-pointer px-2! py-1! text-xs" onClick={() => setShowMissing((v) => !v)}>
            {showMissing ? "Hide" : "Who hasn't?"}
          </Button>
        )}
        {view === "posted" && !a.requires_ack && <span className="text-xs text-stone-500">No acknowledgement asked</span>}
        {view === "posted" && a.can_take_down && !confirming && (
          <Button variant="ghost" className="cursor-pointer px-2! py-1! text-xs" aria-label={`Take down ${a.ref_no}`} onClick={() => setConfirming(true)}>
            Take down
          </Button>
        )}
      </div>
      {confirming && !a.taken_down_at && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-stone-50 px-2.5 py-2 text-xs text-stone-600">
          <span className="flex-1">Staff will no longer see it. This can't be undone.</span>
          <Button variant="danger" className="cursor-pointer px-2! py-1! text-xs" busy={takeDown.isPending} onClick={() => takeDown.mutate(a.id)}>
            Take down
          </Button>
          <Button variant="ghost" className="cursor-pointer px-2! py-1! text-xs" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </div>
      )}
      {a.taken_down_at && (
        <p className="mt-1 text-xs text-stone-500">
          Taken down {timeAgo(a.taken_down_at)}
          {a.taken_down_by_name && ` by ${a.taken_down_by_name}`}. Staff no longer see it.
        </p>
      )}
      {takeDown.error && <ErrorNote error={takeDown.error} />}
      {showMissing && missing.data && (
        <p className="mt-2 rounded-lg bg-stone-50 px-2.5 py-2 text-xs text-stone-600">
          Not yet: {missing.data.map((m) => `${m.full_name} (${m.branch_name})`).join(", ") || "everyone has"}
        </p>
      )}
      {ack.error && <ErrorNote error={ack.error} />}
    </li>
  );
}

function PostForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const { branchesFor, canGlobally } = useAuth();
  const everywhere = canGlobally("comms.announce");
  const scope = branchesFor("comms.announce");
  const branches = (useBranches().data ?? []).filter((b) => b.is_active && (scope === "all" || scope.includes(b.id)));
  const departments = (useDepartments().data ?? []).filter((d) => d.is_active);
  const post = usePostAnnouncement();
  const [kind, setKind] = useState<AnnouncementKind>("announcement");
  const [to, setTo] = useState<string | null>(null); // "", "b:<id>", "d:<id>"
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [requiresAck, setRequiresAck] = useState(true);
  const audience = to ?? (everywhere ? "" : branches[0] ? `b:${branches[0].id}` : "");

  async function onSubmit(x: FormEvent) {
    x.preventDefault();
    const r = await post.mutateAsync({
      kind,
      title: title.trim(),
      body: body.trim(),
      branchId: audience.startsWith("b:") ? audience.slice(2) : null,
      departmentId: audience.startsWith("d:") ? audience.slice(2) : null,
      requiresAck,
    });
    onDone(`${r.ref_no} posted.`);
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="Post announcement" className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-1 border-b border-stone-100 px-2 py-2">
        <Button type="button" variant="ghost" className="cursor-pointer p-1.5!" aria-label="Back to announcements" onClick={() => onDone(null)}>
          <ArrowLeft className="size-4" />
        </Button>
        <h3 className="text-sm font-semibold">Post an announcement</h3>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Type" required>
            <Select value={kind} onChange={(x) => setKind(x.target.value as AnnouncementKind)}>
              {Object.entries(announcementKindLabel).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="To" required>
            <Select value={audience} onChange={(x) => setTo(x.target.value)}>
              {everywhere && <option value="">Everyone</option>}
              <optgroup label="A branch">
                {branches.map((b) => (
                  <option key={b.id} value={`b:${b.id}`}>
                    {b.name}
                  </option>
                ))}
              </optgroup>
              {everywhere && (
                <optgroup label="A department">
                  {departments.map((d) => (
                    <option key={d.id} value={`d:${d.id}`}>
                      {d.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </Field>
        </div>
        <Field label="Title" required>
          <Input required placeholder="e.g. New price from Monday" value={title} onChange={(x) => setTitle(x.target.value)} />
        </Field>
        <Field label="Message" required>
          <Textarea required rows={6} value={body} onChange={(x) => setBody(x.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={requiresAck} onChange={(x) => setRequiresAck(x.target.checked)} /> Ask everyone to acknowledge it
        </label>
        {post.error && <ErrorNote error={post.error} />}
      </div>
      <div className="flex justify-end gap-2 border-t border-stone-100 p-3">
        <Button type="button" variant="ghost" className="cursor-pointer" onClick={() => onDone(null)}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" className="cursor-pointer" busy={post.isPending}>
          Post
        </Button>
      </div>
    </form>
  );
}

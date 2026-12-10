import { Check, Megaphone, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Field, Input, Select, Textarea } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import Concerns from "../components/comms/Concerns";
import Messages from "../components/comms/Messages";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  ANNOUNCEMENTS_PAGE,
  announcementKindLabel,
  announcementKindTone,
  useAcknowledge,
  useAnnouncements,
  useAttention,
  useNotAcknowledged,
  usePostAnnouncement,
  type AnnouncementKind,
  type AnnouncementRow,
} from "../lib/comms";
import { timeAgo } from "../lib/format";
import { useBranches, useDepartments } from "../lib/setup";

/** Announcements to acknowledge, messages between staff, and concerns raised with management. */
export default function Communication() {
  const { can } = useAuth();
  const a = useAttention().data;
  const count = (n: number | undefined) => (n ? ` (${n})` : "");
  const tabs = [
    { key: "mine", label: `Announcements${count(a?.announcements_to_ack)}` },
    { key: "messages", label: `Messages${count(a?.unread_messages)}` },
    { key: "concerns", label: `Concerns & feedback${count(can("concern.review") || can("concern.confidential") ? a?.concerns_to_review : 0)}` },
    ...(can("comms.announce") ? [{ key: "posted", label: "Posted (who read them)" }] : []),
  ];
  const [tab, setTab] = useTab(tabs);
  const [posting, setPosting] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Megaphone className="size-6 text-stone-500" /> Communication
          </h1>
          <p className="text-sm text-stone-500">Announcements from management, messages with colleagues, and concerns you raise. Everything is kept on record.</p>
        </div>
        {can("comms.announce") && !posting && (tab === "mine" || tab === "posted") && (
          <Button
            variant="primary"
            onClick={() => {
              setSaved(null);
              setPosting(true);
            }}
          >
            <Plus className="size-4" /> Post announcement
          </Button>
        )}
      </header>
      {posting ? (
        <PostForm
          onDone={(msg) => {
            setPosting(false);
            setSaved(msg);
            if (msg) setTab("posted");
          }}
        />
      ) : (
        <>
          <Tabs tabs={tabs} tab={tab} onTab={setTab} />
          {tab === "messages" ? (
            <Messages />
          ) : tab === "concerns" ? (
            <Concerns />
          ) : (
            <>
              {saved && <p className="text-sm text-emerald-700">{saved}</p>}
              <AnnouncementList key={tab} view={tab === "posted" ? "posted" : "mine"} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function AnnouncementList({ view }: { view: "mine" | "posted" }) {
  const [page, setPage] = useState(0);
  const q = useAnnouncements(view, page);
  return (
    <QueryState query={q} isEmpty={(d) => d.rows.length === 0} empty={view === "mine" ? "No announcements for you yet." : "Nothing posted yet."}>
      {({ rows, total }) => (
        <section className="space-y-3">
          {rows.map((a) => (
            <AnnouncementCard key={a.id} a={a} view={view} />
          ))}
          <Pager page={page} total={total} size={ANNOUNCEMENTS_PAGE} onPage={setPage} />
        </section>
      )}
    </QueryState>
  );
}

function AnnouncementCard({ a, view }: { a: AnnouncementRow; view: "mine" | "posted" }) {
  const ack = useAcknowledge();
  const [showMissing, setShowMissing] = useState(false);
  const missing = useNotAcknowledged(a.id, showMissing);
  const needsAck = a.for_me && a.requires_ack && !a.acknowledged_at;
  return (
    <article className={`rounded-xl border bg-white px-4 py-3 shadow-sm ${needsAck ? "border-brand-300" : "border-stone-200"}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
            <Badge tone={announcementKindTone[a.kind]}>{announcementKindLabel[a.kind]}</Badge>
            <span>
              {a.ref_no} · to {a.audience} · {a.posted_by_name ?? "Management"} · {timeAgo(a.posted_at)}
            </span>
          </p>
          <h2 className="mt-1 font-semibold">{a.title}</h2>
          <p className="line-clamp-2 text-sm whitespace-pre-line text-stone-700">{a.body}</p>
        </div>
        <div className="shrink-0 text-right">
          {needsAck ? (
            <Button variant="primary" aria-label={`Acknowledge ${a.ref_no}`} busy={ack.isPending} onClick={() => ack.mutate(a.id)}>
              <Check className="size-4" /> Acknowledge
            </Button>
          ) : a.acknowledged_at && view === "mine" ? (
            <span className="text-xs text-emerald-700">Acknowledged {timeAgo(a.acknowledged_at)}</span>
          ) : null}
          {view === "posted" && a.requires_ack && a.ack_count !== null && (
            <div className="text-sm">
              <span className="num font-semibold">
                {a.ack_count} of {a.audience_size}
              </span>{" "}
              acknowledged
              {a.ack_count < (a.audience_size ?? 0) && (
                <Button variant="ghost" className="ml-1" onClick={() => setShowMissing((v) => !v)}>
                  {showMissing ? "Hide" : "Who hasn't?"}
                </Button>
              )}
            </div>
          )}
          {view === "posted" && !a.requires_ack && <span className="text-xs text-stone-500">No acknowledgement asked</span>}
        </div>
      </div>
      {showMissing && missing.data && (
        <p className="mt-2 border-t border-stone-100 pt-2 text-xs text-stone-600">
          Not yet: {missing.data.map((m) => `${m.full_name} (${m.branch_name})`).join(", ") || "everyone has"}
        </p>
      )}
      {ack.error && <ErrorNote error={ack.error} />}
    </article>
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
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="Post announcement" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Post an announcement</h2>
      <div className="grid grid-cols-4 gap-3">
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
        <Field label="Title" required className="col-span-2">
          <Input required placeholder="e.g. New price from Monday" value={title} onChange={(x) => setTitle(x.target.value)} />
        </Field>
        <Field label="Message" required className="col-span-4">
          <Textarea required rows={5} value={body} onChange={(x) => setBody(x.target.value)} />
        </Field>
        <label className="col-span-4 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={requiresAck} onChange={(x) => setRequiresAck(x.target.checked)} /> Ask everyone to acknowledge it
        </label>
      </div>
      {post.error && <ErrorNote error={post.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" busy={post.isPending}>
          Post
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}

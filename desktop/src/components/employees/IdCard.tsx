import { Eye, EyeOff, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatDate } from "../../lib/format";
import { closeId, documentName, documentNotes, ID_SIDES, isRestricted, nationalIdText, openId, useAddIdPhoto, type IdSide, type OpenedId } from "../../lib/idPhotos";
import type { DocumentRow } from "../../lib/types";
import { Button, Field, Input } from "../form";
import { ErrorNote } from "../ui";
import { IdPhotoFrame } from "./IdPhotoFrame";

/** Offices share computers: an ID left open closes by itself. */
const CLOSE_AFTER_MS = 5 * 60_000;

/** One ID: both sides, closed until someone opens them. Opening is logged, and asks others than its owner why. */
export function IdCard({
  doc: d,
  isSelf,
  canOpen,
  canAdd,
  status,
  actions,
}: {
  doc: DocumentRow;
  isSelf: boolean;
  canOpen: boolean;
  canAdd: boolean;
  status: ReactNode;
  actions?: ReactNode;
}) {
  const add = useAddIdPhoto();
  const [opened, setOpened] = useState<OpenedId | null>(null);
  const [asking, setAsking] = useState(false);
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [zoom, setZoom] = useState<IdSide | null>(null);

  // Runs when it closes, is opened again, or leaves the screen.
  useEffect(() => {
    if (!opened) return;
    const t = setTimeout(hide, CLOSE_AFTER_MS);
    return () => {
      clearTimeout(t);
      closeId(opened);
    };
  }, [opened]);

  const name = documentName(d);
  const notes = documentNotes(d);
  const paths = { front: d.file_path, back: d.back_path };
  const hasPhoto = Boolean(d.file_path || d.back_path);
  // A restricted number is hidden in the list, so the ID can be opened for the number alone.
  const worthOpening = hasPhoto || (isRestricted(d.doc_type) && Boolean(d.doc_number));
  const number = opened?.number ? (d.doc_type === "national_id" ? nationalIdText(opened.number) : opened.number) : d.doc_number;

  function hide() {
    setOpened(null);
    setZoom(null);
  }

  async function open(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setOpened(await openId(d.id, isSelf ? null : purpose));
      setAsking(false);
      setPurpose("");
    } catch (x) {
      setError(x as Error);
    } finally {
      setBusy(false);
    }
  }

  function pick(side: IdSide, file: File) {
    hide(); // what was open is about to be out of date
    add.mutate({ documentId: d.id, side, file });
  }

  return (
    <li className="flex flex-wrap items-start gap-x-6 gap-y-4 py-5 first:pt-1">
      <div className="grid w-full max-w-md grid-cols-2 gap-3">
        {ID_SIDES.map((side) => (
          <IdPhotoFrame
            key={side}
            side={side}
            idName={name}
            url={opened?.[side] ?? null}
            onFile={Boolean(paths[side])}
            busy={add.isPending && add.variables.side === side}
            onPick={canAdd && d.is_active && !add.isPending ? (file) => pick(side, file) : undefined}
            onZoom={() => setZoom(side)}
          />
        ))}
      </div>

      <div className="min-w-56 flex-1 space-y-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h4 className={`font-medium ${d.is_active ? "" : "text-stone-500"}`}>{name}</h4>
            {status}
          </div>
          <p className="num mt-0.5 text-sm text-stone-700">{number ?? <span className="text-stone-500">No number recorded</span>}</p>
          {(d.issued_on || d.expires_on) && (
            <p className="text-xs text-stone-500">
              {[d.issued_on && `Issued ${formatDate(d.issued_on)}`, d.expires_on && `Expires ${formatDate(d.expires_on)}`].filter(Boolean).join(" · ")}
            </p>
          )}
          {notes && <p className="text-xs text-stone-500">{notes}</p>}
        </div>

        {asking && !opened ? (
          <form onSubmit={(e) => void open(e)} className="max-w-sm space-y-2">
            <Field label="Purpose" required hint="e.g. SSS filing, background check. The employee can see it.">
              <Input required autoFocus value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" busy={busy} disabled={!purpose.trim()}>
                Open ID
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            {opened ? (
              <Button onClick={hide}>
                <EyeOff className="size-4" /> Hide
              </Button>
            ) : (
              canOpen &&
              worthOpening && (
                <Button busy={busy} aria-label={`Open the ${name}`} onClick={() => (isSelf ? void open() : setAsking(true))}>
                  {!busy && <Eye className="size-4" />} Open
                </Button>
              )
            )}
            {actions}
          </div>
        )}
        {(error ?? add.error) && <ErrorNote error={error ?? add.error} />}
      </div>

      {opened && zoom && opened[zoom] && <Enlarged id={opened} side={zoom} name={name} onSide={setZoom} onClose={() => setZoom(null)} />}
    </li>
  );
}

/** A side at full size, to read the small print. Escape or a click outside closes it. */
function Enlarged({ id, side, name, onSide, onClose }: { id: OpenedId; side: IdSide; name: string; onSide: (s: IdSide) => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current?.showModal(), []);
  return (
    <dialog
      ref={box}
      aria-label={`${name}, ${side}`}
      onClose={onClose}
      onClick={(e) => e.target === box.current && box.current.close()}
      className="m-auto max-w-[min(92vw,64rem)] rounded-xl bg-white shadow-xl backdrop:bg-stone-900/70"
    >
      <div className="flex items-center gap-2 border-b border-stone-100 px-4 py-2">
        <h2 className="flex-1 text-sm font-semibold">{name}</h2>
        {id.front &&
          id.back &&
          ID_SIDES.map((s) => (
            <Button key={s} aria-pressed={s === side} onClick={() => onSide(s)} className={s === side ? "border-brand-600! bg-brand-50! text-brand-700!" : ""}>
              {s === "front" ? "Front" : "Back"}
            </Button>
          ))}
        <Button variant="ghost" aria-label="Close" onClick={() => box.current?.close()} className="p-2!">
          <X className="size-4" />
        </Button>
      </div>
      <img src={id[side]!} alt={`The ${side} of the ${name}`} className="max-h-[78vh] w-full object-contain p-4" />
    </dialog>
  );
}

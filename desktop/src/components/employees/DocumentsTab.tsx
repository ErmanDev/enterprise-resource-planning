import { FilePlus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "../../lib/auth";
import { useAddDocument, useDocuments, useSetDocumentActive } from "../../lib/employees";
import { docTypeLabel, formatDate, todayIso } from "../../lib/format";
import { addIdPhoto, documentName, GOVERNMENT_IDS, ID_SIDES, ID_TYPES, isIdType, nationalIdDigits, shrinkPhoto, type IdSide } from "../../lib/idPhotos";
import type { DocumentRow, DocumentType, EmployeeRow } from "../../lib/types";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { Badge, Empty, ErrorNote, QueryState } from "../ui";
import { IdCard } from "./IdCard";
import { IdPhotoFrame } from "./IdPhotoFrame";

function expiryBadge(d: DocumentRow) {
  if (!d.is_active) return <Badge>Archived</Badge>;
  if (!d.expires_on) return d.doc_type === "national_id" ? null : <Badge>No expiry</Badge>;
  const days = Math.round((new Date(d.expires_on).getTime() - new Date(todayIso()).getTime()) / 86_400_000);
  if (days < 0) return <Badge tone="red">Expired {-days}d ago</Badge>;
  if (days <= 30) return <Badge tone="amber">{days}d left</Badge>;
  return <Badge tone="green">Valid</Badge>;
}

/** A document that was saved without some of its photos. */
interface MissingPhotos {
  id: string;
  sides: IdSide[];
  text: string;
}

export default function DocumentsTab({ employee }: { employee: EmployeeRow }) {
  const { can, profile } = useAuth();
  const q = useDocuments(employee.id);
  const setActive = useSetDocumentActive();
  const [adding, setAdding] = useState(false);
  const [missing, setMissing] = useState<MissingPhotos | null>(null);
  const canManage = can("hr.document.manage");
  const isSelf = employee.id === profile?.employee_id;
  const canOpen = isSelf || can("hr.sensitive.view");
  const owner = isSelf ? "you" : employee.first_name;
  // Goes away by itself once the photos are there.
  const missingDoc = missing && q.data?.find((d) => d.id === missing.id);
  const stillMissing = missingDoc && missing.sides.some((s) => !(s === "front" ? missingDoc.file_path : missingDoc.back_path));
  const hasNationalId = q.data?.some((d) => d.doc_type === "national_id" && d.is_active) ?? false;

  const archive = (d: DocumentRow) =>
    canManage && (
      <Button
        variant="ghost"
        aria-label={`${d.is_active ? "Archive" : "Restore"} ${documentName(d)}`}
        // One National ID at a time: an old one comes back only after the current one is archived.
        disabled={!d.is_active && d.doc_type === "national_id" && hasNationalId}
        busy={setActive.isPending && setActive.variables?.id === d.id}
        onClick={() => setActive.mutate({ id: d.id, is_active: !d.is_active })}
      >
        {d.is_active ? "Archive" : "Restore"}
      </Button>
    );

  return (
    <div className="space-y-5">
      {canManage && !adding && (
        <Button
          onClick={() => {
            setMissing(null);
            setAdding(true);
          }}
        >
          <FilePlus className="size-4" /> Add document
        </Button>
      )}
      {adding && (
        <AddDocument
          employee={employee}
          hasNationalId={hasNationalId}
          onClose={(m) => {
            setAdding(false);
            setMissing(m ?? null);
          }}
        />
      )}
      {stillMissing && (
        <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {missing.text}
        </p>
      )}
      {setActive.error && <ErrorNote error={setActive.error} />}

      <QueryState query={q} isEmpty={() => false} empty="">
        {(rows) => {
          const ids = rows.filter((d) => isIdType(d.doc_type)).sort((a, b) => Number(b.is_active) - Number(a.is_active) || ID_TYPES.indexOf(a.doc_type) - ID_TYPES.indexOf(b.doc_type));
          const others = rows.filter((d) => !isIdType(d.doc_type));
          return (
            <>
              <Section title="IDs" note={
                  canOpen
                    ? `Only ${owner}, HR and the CEO can open ID photos. Every opening is logged.`
                    : `Only a driver's license is listed here. Other IDs and all ID photos are shown only to ${owner}, HR and the CEO.`
                }>
                {ids.length === 0 ? (
                  <Empty>{canOpen ? "No IDs on file." : "No driver's license on file."}</Empty>
                ) : (
                  <ul className="divide-y divide-stone-100">
                    {ids.map((d) => (
                      <IdCard key={d.id} doc={d} isSelf={isSelf} canOpen={canOpen} canAdd={canManage} status={expiryBadge(d)} actions={archive(d)} />
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Other documents" note="Old documents are archived, never deleted.">
                {others.length === 0 ? <Empty>No other documents on file.</Empty> : <DocumentTable rows={others} action={archive} />}
              </Section>
            </>
          );
        }}
      </QueryState>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section>
      <div className="flex flex-wrap items-baseline gap-x-3 border-b border-stone-200 pb-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-xs text-stone-500">{note}</p>
      </div>
      <div className="pt-2">{children}</div>
    </section>
  );
}

function DocumentTable({ rows, action }: { rows: DocumentRow[]; action: (d: DocumentRow) => ReactNode }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-stone-500">
        <tr className="border-b border-stone-200">
          <th className="py-2">Document</th>
          <th className="py-2">Number</th>
          <th className="py-2">Issued</th>
          <th className="py-2">Expires</th>
          <th className="py-2">Status</th>
          <th />
        </tr>
      </thead>
      <tbody className="divide-y divide-stone-100">
        {rows.map((d) => (
          <tr key={d.id} className={d.is_active ? "" : "text-stone-500"}>
            <td className="py-2.5">
              <div className="font-medium">{docTypeLabel[d.doc_type]}</div>
              {d.notes && <div className="text-xs text-stone-500">{d.notes}</div>}
            </td>
            <td className="num py-2.5">{d.doc_number ?? "—"}</td>
            <td className="py-2.5">{d.issued_on ? formatDate(d.issued_on) : "—"}</td>
            <td className="py-2.5">{d.expires_on ? formatDate(d.expires_on) : "—"}</td>
            <td className="py-2.5">{expiryBadge(d)}</td>
            <td className="py-2.5 text-right">{action(d)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The form follows the type: an ID asks for photos of both sides, and each kind of ID for its own number. */
function AddDocument({
  employee,
  hasNationalId,
  onClose,
}: {
  employee: EmployeeRow;
  hasNationalId: boolean;
  onClose: (missing?: MissingPhotos) => void;
}) {
  const add = useAddDocument();
  const [f, setF] = useState({ doc_type: (hasNationalId ? "government_id" : "national_id") as DocumentType, doc_number: "", issued_on: "", expires_on: "", notes: "" });
  // One of GOVERNMENT_IDS; empty for any other document.
  const [govId, setGovId] = useState(hasNationalId ? GOVERNMENT_IDS[0] : "");
  const [photos, setPhotos] = useState<Partial<Record<IdSide, { blob: Blob; url: string }>>>({});
  const [reading, setReading] = useState<IdSide | null>(null);
  const [photoError, setPhotoError] = useState<Error | null>(null);
  const previews = useRef<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [badNumber, setBadNumber] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((x) => ({ ...x, [k]: e.target.value }));
    setBadNumber(false);
  };
  // Frees the previews when the form closes.
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const isId = isIdType(f.doc_type);
  const isNational = f.doc_type === "national_id";
  const name = govId || docTypeLabel[f.doc_type];

  function pickType(value: string) {
    const named = GOVERNMENT_IDS.includes(value);
    setGovId(named ? value : "");
    setF((x) => ({ ...x, doc_type: named ? "government_id" : (value as DocumentType) }));
    setBadNumber(false);
  }

  async function pick(side: IdSide, file: File) {
    setReading(side);
    setPhotoError(null);
    try {
      const blob = await shrinkPhoto(file);
      const url = URL.createObjectURL(blob);
      previews.current.push(url);
      setPhotos((p) => ({ ...p, [side]: { blob, url } }));
    } catch (x) {
      setPhotoError(x as Error);
    } finally {
      setReading(null);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const digits = nationalIdDigits(f.doc_number);
    if (isNational && f.doc_number.trim() && !digits) return setBadNumber(true);
    setSaving(true);
    try {
      const id = await add.mutateAsync({
        employee_id: employee.id,
        doc_type: f.doc_type,
        doc_number: isNational ? digits : blankToNull(f.doc_number),
        issued_on: blankToNull(f.issued_on),
        expires_on: isNational ? null : blankToNull(f.expires_on),
        notes: govId || blankToNull(f.notes),
      });
      const failed: { side: IdSide; why: string }[] = [];
      for (const side of isId ? ID_SIDES : []) {
        const photo = photos[side];
        if (photo) await addIdPhoto(id, side, photo.blob).catch((x: Error) => failed.push({ side, why: x.message }));
      }
      await add.refresh();
      const sides = failed.map((x) => x.side);
      onClose(failed[0] && { id, sides, text: `The ${name} was saved without the ${sides.join(" and ")} photo. Add it below. (${failed[0].why})` });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Add document" className="space-y-4 rounded-xl border border-stone-200 bg-stone-50 p-4">
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        {isId && (
          <div className="w-full max-w-md">
            <div className="grid grid-cols-2 gap-3">
              {ID_SIDES.map((side) => (
                <IdPhotoFrame key={side} side={side} idName={name} url={photos[side]?.url ?? null} onFile={false} busy={reading === side} onPick={saving || reading ? undefined : (file) => void pick(side, file)} />
              ))}
            </div>
            <p className="mt-2 text-xs text-stone-600">Lay the card flat, fill the frame and avoid glare. Click a side or drop a photo on it (JPG or PNG).</p>
            {photoError && (
              <div className="mt-2">
                <ErrorNote error={photoError} />
              </div>
            )}
          </div>
        )}
        <div className={`grid min-w-64 flex-1 content-start gap-3 ${isId ? "sm:grid-cols-2" : "md:grid-cols-3"}`}>
          <Field label="Type" required>
            <Select value={govId || f.doc_type} onChange={(e) => pickType(e.target.value)}>
              <optgroup label="IDs">
                <option value="national_id" disabled={hasNationalId}>
                  {docTypeLabel.national_id}
                  {hasNationalId ? " (already on file)" : ""}
                </option>
                <option value="drivers_license">{docTypeLabel.drivers_license}</option>
                {GOVERNMENT_IDS.map((id) => (
                  <option key={id}>{id}</option>
                ))}
                <option value="government_id">Other ID</option>
              </optgroup>
              <optgroup label="Other documents">
                {(Object.keys(docTypeLabel) as DocumentType[])
                  .filter((t) => !isIdType(t))
                  .map((t) => (
                    <option key={t} value={t}>
                      {docTypeLabel[t]}
                    </option>
                  ))}
              </optgroup>
            </Select>
          </Field>
          <Field label={isNational ? "National ID number" : f.doc_type === "drivers_license" ? "License number" : isId ? "ID number" : "Document number"} hint={isNational && !badNumber ? "The 16 digits on the card" : undefined}>
            <Input className="num" autoComplete="off" placeholder={isNational ? "0000-0000-0000-0000" : undefined} aria-invalid={badNumber || undefined} value={f.doc_number} onChange={set("doc_number")} />
            {badNumber && (
              <span role="alert" className="mt-1 block text-xs text-red-700">
                A National ID number has 16 digits. Check it against the card.
              </span>
            )}
          </Field>
          <Field label="Issued on">
            <Input type="date" max={todayIso()} value={f.issued_on} onChange={set("issued_on")} />
          </Field>
          {!isNational && (
            <Field label="Expires on" hint="HR is alerted 30 days before">
              <Input type="date" min={f.issued_on || undefined} value={f.expires_on} onChange={set("expires_on")} />
            </Field>
          )}
          {!govId && (
            <Field label={f.doc_type === "government_id" ? "Which ID" : "Notes"} required={f.doc_type === "government_id"}>
              <Input required={f.doc_type === "government_id"} value={f.notes} onChange={set("notes")} />
            </Field>
          )}
        </div>
      </div>
      {add.error && <ErrorNote error={add.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={saving} onClick={() => onClose()}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={saving} disabled={reading !== null}>
          Save {isId ? "ID" : "document"}
        </Button>
      </div>
    </form>
  );
}

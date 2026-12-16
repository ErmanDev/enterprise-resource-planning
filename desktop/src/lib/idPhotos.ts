import { useMutation, useQueryClient } from "@tanstack/react-query";
import { docTypeLabel } from "./format";
import { isOnline } from "./net";
import { hr, supabase } from "./supabase";
import type { DocumentRow, DocumentType } from "./types";

export type IdSide = "front" | "back";
export const ID_SIDES = ["front", "back"] as const;

/** Documents that are ID cards, with a photo of each side (same list as hr.has_id_photos in the database). */
export const ID_TYPES: DocumentType[] = ["national_id", "drivers_license", "government_id"];
export const isIdType = (t: DocumentType) => ID_TYPES.includes(t);

/** Saved as a Government ID, with the name in its notes. Any other one is typed in. */
export const GOVERNMENT_IDS = ["SSS / UMID ID", "PhilHealth ID", "Pag-IBIG ID", "TIN ID", "Passport", "Postal ID", "PRC ID", "Voter's ID"];
const isNamed = (d: DocumentRow) => d.doc_type === "government_id" && GOVERNMENT_IDS.includes(d.notes ?? "");
/** "Passport" instead of "Government ID" when it's one of those. */
export const documentName = (d: DocumentRow) => (isNamed(d) ? d.notes! : docTypeLabel[d.doc_type]);
/** The notes, unless they are already the name. */
export const documentNotes = (d: DocumentRow) => (isNamed(d) ? null : d.notes);

export const ID_PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";
const LONGEST_SIDE = 2000; // the small print on a card is still readable
const MAX_BYTES = 5 * 1024 * 1024; // the bucket's limit

/** A National ID number is 16 digits; spaces and dashes don't matter. Null when it isn't one. */
export function nationalIdDigits(typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, "");
  return /^\d{16}$/.test(digits) ? digits : null;
}
/** "1234-5678-9012-3456", as printed on the card. */
export const nationalIdText = (digits: string) => digits.replace(/(\d{4})(?=\d)/g, "$1-");
/** Seen only by the employee, HR and the CEO (same list as the employee_documents_read policy). */
export const isRestricted = (t: DocumentType) => t === "national_id" || t === "government_id";
/** Lists show only the end of a restricted ID's number; the rest is read by opening the ID. */
export const hideNumber = (n: string | null) => n && (n.length > 4 ? `•••• ${n.slice(-4)}` : "••••");

/** Phone photos are many megabytes and carry the place they were taken: redrawn smaller, without that. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  let photo: ImageBitmap;
  try {
    photo = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} can't be opened as a photo. Use a JPG or PNG; iPhone HEIC photos have to be saved as JPG first.`);
  }
  const scale = Math.min(1, LONGEST_SIDE / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(photo.width * scale);
  canvas.height = Math.round(photo.height * scale);
  canvas.getContext("2d")!.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob || blob.size > MAX_BYTES) throw new Error(`${file.name} is too large. Take the photo again, closer to the card.`);
  return blob;
}

/** Uploads one side (from shrinkPhoto) and puts it on the ID. A photo that was there before can no longer be opened. */
export async function addIdPhoto(documentId: string, side: IdSide, photo: Blob): Promise<void> {
  if (!isOnline()) throw new Error("Adding a photo needs internet. Try again when you're back online.");
  const path = `${documentId}/${side}-${crypto.randomUUID()}.jpg`;
  const up = await supabase.storage.from("employee-ids").upload(path, photo, { contentType: "image/jpeg" });
  if (up.error) throw new Error(up.error.message);
  const res = await hr().rpc("attach_id_photo", { p_document_id: documentId, p_side: side, p_path: path });
  if (res.error) throw new Error(res.error.message);
}

export const useAddIdPhoto = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { documentId: string; side: IdSide; file: File }) => addIdPhoto(v.documentId, v.side, await shrinkPhoto(v.file)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["employees", "documents"] }),
  });
};

/** An opened ID. The photos are in memory only: never in the saved screen cache. Give it to closeId() when done. */
export interface OpenedId {
  number: string | null;
  front: string | null;
  back: string | null;
}

/** Opens an ID. The database logs who and why before it hands anything over. */
export async function openId(documentId: string, purpose: string | null): Promise<OpenedId> {
  const res = await hr().rpc("open_id_photos", { p_document_id: documentId, p_purpose: purpose }).single();
  if (res.error) throw new Error(res.error.message);
  const row = res.data as { doc_number: string | null; front_path: string | null; back_path: string | null };
  const photo = async (path: string | null) => {
    if (!path) return null;
    const file = await supabase.storage.from("employee-ids").download(path);
    if (file.error) throw new Error("The photo didn't load. Check the connection and open the ID again.");
    return file.data;
  };
  const [front, back] = await Promise.all([photo(row.front_path), photo(row.back_path)]);
  return { number: row.doc_number, front: front && URL.createObjectURL(front), back: back && URL.createObjectURL(back) };
}

export function closeId(id: OpenedId | null) {
  for (const url of [id?.front, id?.back]) if (url) URL.revokeObjectURL(url);
}

import { ImagePlus, Lock } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ID_PHOTO_ACCEPT, type IdSide } from "../../lib/idPhotos";
import { Spinner } from "../ui";

const sideLabel: Record<IdSide, string> = { front: "Front", back: "Back" };

/** A file picker that looks like its content. Also takes a photo dropped on it. */
function PhotoPicker({ label, className, onPick, children }: { label: string; className: string; onPick: (file: File) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={`cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-600 ${className} ${over ? "border-brand-600! bg-brand-50!" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) onPick(file);
      }}
    >
      <input
        type="file"
        accept={ID_PHOTO_ACCEPT}
        aria-label={label}
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // the same file can be picked again
          if (file) onPick(file);
        }}
      />
      {children}
    </label>
  );
}

/**
 * One side of an ID, in the shape of a real card (85.6 × 54 mm): the photo
 * when it's open, a closed card when it's on file, or a place to add one.
 */
export function IdPhotoFrame({
  side,
  idName,
  url,
  onFile,
  busy,
  onPick,
  onZoom,
}: {
  side: IdSide;
  /** "National ID", for screen readers. */
  idName: string;
  url: string | null;
  /** There is a photo, though it may not be open. */
  onFile: boolean;
  busy?: boolean;
  /** Left out when this person can't add photos. */
  onPick?: (file: File) => void;
  onZoom?: () => void;
}) {
  const frame = "flex aspect-[856/540] w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border text-xs";
  const name = `${side} of the ${idName}`;
  return (
    <div className="min-w-0">
      {busy ? (
        <div className={`${frame} border-stone-200 bg-stone-50 text-stone-600`}>
          <Spinner /> Adding…
        </div>
      ) : url ? (
        <button
          type="button"
          disabled={!onZoom}
          aria-label={onZoom && `Enlarge the ${name}`}
          onClick={onZoom}
          className={`${frame} border-stone-300 bg-stone-100 enabled:cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600`}
        >
          <img src={url} alt={`The ${name}`} className="size-full object-contain" />
        </button>
      ) : onFile ? (
        <div className={`${frame} border-brand-200 bg-brand-50 text-brand-700`}>
          <Lock className="size-4" /> Photo on file
        </div>
      ) : onPick ? (
        <PhotoPicker label={`Add a photo of the ${name}`} onPick={onPick} className={`${frame} border-dashed border-stone-400 bg-white text-stone-600 transition-colors duration-150 hover:border-brand-600 hover:bg-brand-50 hover:text-brand-700`}>
          <ImagePlus className="size-5" />
          <span className="font-medium">Add photo</span>
        </PhotoPicker>
      ) : (
        <div className={`${frame} border-dashed border-stone-300 text-stone-500`}>No photo</div>
      )}
      <div className="mt-1 flex items-center justify-between text-xs text-stone-600">
        <span>{sideLabel[side]}</span>
        {onPick && !busy && (url || onFile) && (
          <PhotoPicker label={`Replace the photo of the ${name}`} onPick={onPick} className="rounded px-1 font-medium text-brand-700 hover:underline">
            Replace
          </PhotoPicker>
        )}
      </div>
    </div>
  );
}

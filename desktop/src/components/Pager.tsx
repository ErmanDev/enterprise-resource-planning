import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "./form";

/** "Page X of Y" with Previous / Next. Renders nothing when everything fits on one page. */
export function Pager({ page, total, size, onPage, className = "" }: { page: number; total: number; size: number; onPage: (page: number) => void; className?: string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (total <= size) return null;
  return (
    <div className={`flex items-center justify-end gap-2 text-sm text-stone-600 ${className}`}>
      <span className="num">
        Page {page + 1} of {pages}
      </span>
      <Button aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)} className="p-1.5!">
        <ChevronLeft className="size-4" />
      </Button>
      <Button aria-label="Next page" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)} className="p-1.5!">
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}

import { ChevronLeft, ChevronRight } from "lucide-react";
import type { MouseEvent } from "react";
import { Button } from "./form";

/** "Page X of Y" with Previous / Next. Renders nothing when everything fits on one page. */
export function Pager({ page, total, size, onPage, className = "" }: { page: number; total: number; size: number; onPage: (page: number) => void; className?: string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (total <= size) return null;
  const go = (e: MouseEvent, to: number) => {
    onPage(to);
    e.currentTarget.closest("main")?.scrollTo({ top: 0 }); // a full page is taller than the screen: start the next one at its first row
  };
  return (
    <div className={`flex items-center justify-end gap-2 text-sm text-stone-600 ${className}`}>
      <span className="num">
        Page {page + 1} of {pages}
      </span>
      <Button aria-label="Previous page" disabled={page === 0} onClick={(e) => go(e, page - 1)} className="p-1.5!">
        <ChevronLeft className="size-4" />
      </Button>
      <Button aria-label="Next page" disabled={page + 1 >= pages} onClick={(e) => go(e, page + 1)} className="p-1.5!">
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}

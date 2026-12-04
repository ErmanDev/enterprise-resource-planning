# Desktop app rules

## Lists are paginated

Any list that keeps growing (employees, tasks, stock history, counts, reports, audit entries) loads one page at a time from the server. Don't fetch a whole table, and don't hide the rest behind a fixed `.limit()` cut-off.

- **Query:** `.select("*", { count: "exact" })` plus `.range(page * SIZE, page * SIZE + SIZE - 1)`. Export the page size from the `lib/` file (25 unless there's a reason).
- **Stable order:** end with a unique column (e.g. `.order("id")`) so rows don't repeat or go missing between pages.
- **React Query:** put `page` in the query key and use `placeholderData: keepPreviousData` so the table doesn't flash.
- **Filters:** changing a filter or the search goes back to page 1.
- **Pager:** use [components/Pager.tsx](src/components/Pager.tsx) ("Page X of Y", Previous / Next; hidden when there's one page).
- **No page scrolling:** pick the page size so a full page fits a 1366×768 screen without scrolling (check at that size). A page with several lists shows them as tabs ([components/Tabs.tsx](src/components/Tabs.tsx)), one list at a time.
- **Very large tables** (millions of rows, e.g. stock movement lines): use `count: "planned"` or `"estimated"`, since an exact count reads every matching row.
- **Reference:** [lib/stock.ts](src/lib/stock.ts) and [pages/Stock.tsx](src/pages/Stock.tsx).

Exceptions: short lists that can't grow much (branches, roles, products, locations) and dashboard previews ("latest 5") may use a small `.limit()`. Say so in a comment.

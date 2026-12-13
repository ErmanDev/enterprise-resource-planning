import { Download } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { saveCsv, type Column } from "../lib/export";
import { Button } from "./form";

/** Saves what the report shows (every row, not only this page) as a spreadsheet file. */
export function ExportButton<T>({ name, rows, columns }: { name: string; rows: T[] | (() => Promise<T[]>); columns: Column<T>[] }) {
  const save = useMutation({ mutationFn: async () => saveCsv(name, typeof rows === "function" ? await rows() : rows, columns) });
  return (
    <span className="flex items-center gap-2 print:hidden">
      {save.data && (
        <span role="status" className="text-xs text-emerald-700">
          Saved to Downloads: {save.data}
        </span>
      )}
      {save.error && (
        <span role="alert" className="text-xs text-red-700">
          {save.error.message}
        </span>
      )}
      <Button type="button" busy={save.isPending} onClick={() => save.mutate()}>
        <Download className="size-4" /> Export
      </Button>
    </span>
  );
}

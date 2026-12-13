import { invoke, isTauri } from "@tauri-apps/api/core";

/** A column of an exported report: its heading and how to read it from a row. */
export type Column<T> = [heading: string, value: (row: T) => string | number | null | undefined];

function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  // Text someone typed must never run as a formula when the file is opened in Excel.
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const toCsv = <T>(rows: T[], columns: Column<T>[]) =>
  [columns.map((c) => cell(c[0])).join(","), ...rows.map((r) => columns.map((c) => cell(c[1](r))).join(","))].join("\r\n") + "\r\n";

/** Saves a spreadsheet file (CSV, opens in Excel) to the Downloads folder and returns its name. */
export async function saveCsv<T>(name: string, rows: T[], columns: Column<T>[]): Promise<string> {
  const file = `${name.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "-")}.csv`;
  const contents = `﻿${toCsv(rows, columns)}`; // the mark tells Excel it is UTF-8 (ñ, ₱)
  if (isTauri()) return invoke<string>("save_export", { name: file, contents });
  const url = URL.createObjectURL(new Blob([contents], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file;
  a.click();
  URL.revokeObjectURL(url);
  return file;
}

const CHUNK = 1000;
const MOST = 20_000;

/** Every row of a list the screen shows a page at a time, for exporting. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = [];
  for (let at = 0; at < MOST; at += CHUNK) {
    const res = await page(at, at + CHUNK - 1);
    if (res.error) throw new Error(res.error.message);
    const rows = (res.data ?? []) as T[];
    all.push(...rows);
    if (rows.length < CHUNK) return all;
  }
  throw new Error("That's more than 20,000 rows. Choose a shorter period and export again.");
}

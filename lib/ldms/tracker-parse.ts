// Parses the "Tracker Perizinan Outlet" workbook: one sheet per brand, one block per outlet
// ("CODE | Nama outlet", a header row, then one row per document numbered 1.0, 1.1 … 12.0). Runs in the browser.
import type { Cell, Sheet } from "../xlsx-lite";

export interface TrackerRow {
  no: string; name: string; validity: string; issue: string | null; expiry: string | null; forever: boolean;
  value: number | null; pic: string; status: string; manual: string; note: string; bad: string[];
}
export interface TrackerOutlet { sheet: string; code: string; name: string; rows: TrackerRow[] }

const SKIP = /^(petunjuk|index outlet|ringkasan)$|fasilitas|gudang/i;
const str = (c: Cell | undefined) => (c === null || c === undefined ? "" : String(c)).replace(/\s+/g, " ").trim();
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, aug: 8, ags: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };

/** A date cell: ISO from the reader, or text such as "23-Des-2022" / "29 April 2022" / "23/12/2022". */
const valid = (iso: string | null) => (iso && ISO.test(iso) && !Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) && new Date(`${iso}T00:00:00Z`).toISOString().startsWith(iso) ? iso : null);

function toDate(c: Cell | undefined): string | null {
  return valid(rawDate(c));
}

function rawDate(c: Cell | undefined): string | null {
  if (typeof c === "string" && ISO.test(c)) return c;
  const s = str(c).toLowerCase();
  let m = s.match(/^(\d{1,2})[\s\-/.]+([a-z]+)[\s\-/.]+(\d{4})$/);
  if (m && MONTHS[m[2].slice(0, 3)]) return `${m[3]}-${String(MONTHS[m[2].slice(0, 3)]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

export function parseTracker(sheets: Sheet[]): { outlets: TrackerOutlet[]; skipped: string[] } {
  const outlets: TrackerOutlet[] = [];
  const skipped: string[] = [];
  for (const sh of sheets) {
    if (SKIP.test(sh.name.trim())) { skipped.push(sh.name); continue; }
    let cur: TrackerOutlet | null = null;
    for (const r of sh.rows) {
      const a = str(r?.[0]);
      const title = a.match(/^([A-Za-z0-9#]+)\s*\|\s*(.+)$/);
      if (title) { cur = { sheet: sh.name.trim(), code: title[1].toUpperCase(), name: title[2].trim(), rows: [] }; outlets.push(cur); continue; }
      const no = typeof r?.[0] === "number" ? (r[0] as number).toFixed(1) : a;
      if (!cur || !/^\d+\.\d$/.test(no)) continue;
      const bad: string[] = [];
      const issueCell = r[3], expCell = r[4];
      const issue = toDate(issueCell);
      if (str(issueCell) && !issue) bad.push(`Tanggal terbit tidak terbaca: "${str(issueCell)}"`);
      const forever = /selamanya/i.test(str(expCell)) || (!str(expCell) && /selamanya/i.test(str(r[2])));
      const expiry = forever ? null : toDate(expCell);
      if (str(expCell) && !forever && !expiry) bad.push(`Tanggal expired tidak terbaca: "${str(expCell)}"`);
      const valueRaw = r[5];
      const value = typeof valueRaw === "number" ? valueRaw : str(valueRaw) ? Number(str(valueRaw).replace(/[^\d,]/g, "").replace(",", ".")) || null : null;
      cur.rows.push({
        no, name: str(r[1]), validity: str(r[2]), issue, expiry, forever, value,
        pic: str(r[6]).toUpperCase(), status: str(r[7]), manual: str(r[8]), note: str(r[9]), bad,
      });
    }
  }
  return { outlets, skipped };
}

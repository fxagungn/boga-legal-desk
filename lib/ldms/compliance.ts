// Compliance per outlet (Tracker Perizinan Outlet). Every active unit is checked against the document types of its scope
// that are counted in compliance (for outlets: the tracker's 20 types, main permits and their prerequisite sub-permits).
// Status per document:
//   Aktif         a permit is on record and not past its expiry (or has no expiry)          → comply
//   Segera habis  on record, expires within 90 days                                          → comply
//   Tidak wajib   marked N/A for this unit                                                   → comply
//   Expired       past its expiry, even when the renewal is already submitted               → not comply
//   On Hold       marked On Hold (being arranged, no document yet)                          → not comply
//   Belum ada     nothing on record yet                                                      → not comply
import { query } from "../db";
import type { Scope } from "./permits";

export type DocStatus = "active" | "expiring" | "na" | "expired" | "hold" | "missing";
export const STATUS_ORDER: DocStatus[] = ["active", "expiring", "na", "hold", "missing", "expired"];
export const DOC_STATUS_LABEL: Record<DocStatus, string> = {
  active: "Aktif", expiring: "Segera habis", na: "Tidak wajib", expired: "Expired", hold: "On Hold", missing: "Belum ada",
};
export const DOC_STATUS_CHIP: Record<DocStatus, string> = {
  active: "bg-ok-bg text-ok", expiring: "bg-[#fff4e2] text-[#8a5a0b]", na: "bg-mute-bg text-ink-2",
  expired: "bg-danger text-white", hold: "bg-[#ede9fe] text-[#5b21b6]", missing: "bg-[#fde8d8] text-[#9a3412]",
};
export const DOC_STATUS_BAR: Record<DocStatus, string> = {
  active: "#0f8a5f", expiring: "#7cc4a4", na: "#a7b4c2", hold: "#8b5cf6", missing: "#e9a93c", expired: "#c81e1e",
};
export const complies = (s: DocStatus) => s === "active" || s === "expiring" || s === "na";
export const EXPIRING_DAYS = 90;

export interface DocCell {
  typeId: number; typeCode: string; typeName: string; trackerNo: string | null; parentId: number | null; status: DocStatus;
  permitCode: string | null; issue: string | null; expiry: string | null; days: number | null; renewal: string | null;
  note: string | null; pic: string | null;
}
export interface UnitCompliance {
  id: number; code: string; name: string; scope: Scope; brand: string | null; city: string | null;
  docs: DocCell[]; counts: Record<DocStatus, number>; comply: number; total: number; pct: number;
}
export interface DocType { id: number; code: string; name: string; scope: Scope; tracker_no: string | null; parent_id: number | null; prereq_days: number | null; prereq_seq: boolean }

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 100);
export const emptyCounts = () => ({ active: 0, expiring: 0, na: 0, expired: 0, hold: 0, missing: 0 }) as Record<DocStatus, number>;

export async function complianceMatrix(): Promise<{ units: UnitCompliance[]; types: DocType[] }> {
  const [units, types, permits, marks] = await Promise.all([
    query<{ id: number; code: string; name: string; scope: Scope; brand: string | null; city: string | null }>(
      `select u.id, u.code, u.name, u.scope, b.name as brand, u.city from units u left join brands b on b.id = u.brand_id
       where u.status = 'aktif' order by b.name nulls last, u.name`),
    query<DocType>(`select id, code, name, scope, tracker_no, parent_id, prereq_days, prereq_seq from permit_types where active and in_compliance order by sort, name`),
    // Latest period per unit + type (the furthest expiry; an open-ended permit counts as the latest).
    query<{ unit_id: number; permit_type_id: number; code: string; issue: string | null; expiry: string | null; days: number | null; renewal_status: string; remark: string | null; pic: string | null }>(
      `select distinct on (p.unit_id, p.permit_type_id) p.unit_id, p.permit_type_id, p.code, to_char(p.issue_date,'YYYY-MM-DD') as issue,
         to_char(p.expiry_date,'YYYY-MM-DD') as expiry, (p.expiry_date - (now() at time zone 'Asia/Jakarta')::date)::int as days, p.renewal_status, p.remark, m.name as pic
       from permits p left join team_members m on m.id = p.pic_id order by p.unit_id, p.permit_type_id, p.expiry_date desc nulls first`),
    query<{ unit_id: number; permit_type_id: number; kind: "na" | "hold"; note: string | null }>(`select unit_id, permit_type_id, kind, note from permit_na`),
  ]);
  const pmap = new Map(permits.map((p) => [`${p.unit_id}:${p.permit_type_id}`, p]));
  const mmap = new Map(marks.map((n) => [`${n.unit_id}:${n.permit_type_id}`, n]));
  const out: UnitCompliance[] = units.map((u) => {
    const docs: DocCell[] = types.filter((t) => t.scope === u.scope).map((t) => {
      const k = `${u.id}:${t.id}`;
      const p = pmap.get(k);
      const m = mmap.get(k);
      const status: DocStatus = m ? m.kind : !p ? "missing"
        : p.days !== null && p.days < 0 ? "expired" : p.days !== null && p.days <= EXPIRING_DAYS ? "expiring" : "active";
      return {
        typeId: t.id, typeCode: t.code, typeName: t.name, trackerNo: t.tracker_no, parentId: t.parent_id, status,
        permitCode: p?.code ?? null, issue: p?.issue ?? null, expiry: p?.expiry ?? null, days: p?.days ?? null, renewal: p?.renewal_status ?? null,
        note: m?.note ?? p?.remark ?? null, pic: p?.pic ?? null,
      };
    });
    const counts = emptyCounts();
    for (const d of docs) counts[d.status]++;
    const comply = counts.active + counts.expiring + counts.na;
    return { ...u, docs, counts, comply, total: docs.length, pct: pct(comply, docs.length) };
  });
  return { units: out.filter((u) => u.total > 0), types };
}

export function summarize(units: UnitCompliance[]) {
  const counts = emptyCounts();
  let comply = 0, total = 0;
  for (const u of units) {
    for (const k of Object.keys(counts) as DocStatus[]) counts[k] += u.counts[k];
    comply += u.comply;
    total += u.total;
  }
  return { counts, comply, total, pct: pct(comply, total), full: units.filter((u) => u.comply === u.total).length, units: units.length };
}

/**
 * Where a main permit stands on its prerequisites: all done (and from when it can be applied for), or which ones are
 * still open. Sequential prerequisites (PKKPR → SPPL → K3L) also name the next one to arrange.
 */
export function prereqState(u: UnitCompliance, parent: DocType, types: DocType[]) {
  const subs = types.filter((t) => t.parent_id === parent.id);
  if (!subs.length) return null;
  const cells = subs.map((t) => u.docs.find((d) => d.typeId === t.id)).filter((d): d is DocCell => Boolean(d));
  const open = cells.filter((d) => !complies(d.status));
  if (open.length) {
    return { ready: false as const, open: open.map((d) => d.typeName), next: parent.prereq_seq ? open[0].typeName : null };
  }
  const last = cells.map((d) => d.issue).filter((x): x is string => Boolean(x)).sort().at(-1) ?? null;
  const from = last && parent.prereq_days ? new Date(Date.parse(`${last}T00:00:00Z`) + parent.prereq_days * 86_400_000).toISOString().slice(0, 10) : null;
  return { ready: true as const, from, days: parent.prereq_days };
}

/** Group label for a unit: its brand, or Central Kitchen / Korporat. */
export const groupOf = (u: Pick<UnitCompliance, "brand" | "scope">) => u.brand ?? (u.scope === "central_kitchen" ? "Central Kitchen" : "Korporat");

export const pctTone = (p: number) => (p >= 95 ? "text-ok" : p >= 80 ? "text-[#8a5a0b]" : "text-danger");
export const pctBar = (p: number) => (p >= 95 ? "bg-ok" : p >= 80 ? "bg-[#e9a93c]" : "bg-danger");

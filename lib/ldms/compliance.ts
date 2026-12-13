// Compliance per outlet. For every active unit and every active document type of the unit's scope that is counted in
// compliance, the status is: Active (a permit is on record and not past its expiry), Expired (past expiry, even when the
// renewal is already submitted), N/A (the Legal team marked the document not applicable to this unit) or Belum ada
// (no record yet). Active and N/A count as comply. Score = comply / documents.
import { query } from "../db";
import type { Scope } from "./permits";

export type DocStatus = "active" | "expired" | "na" | "missing";
export const DOC_STATUS_LABEL: Record<DocStatus, string> = { active: "Active", expired: "Expired", na: "N/A", missing: "Belum ada" };
export const DOC_STATUS_CHIP: Record<DocStatus, string> = {
  active: "bg-ok-bg text-ok", expired: "bg-danger text-white", na: "bg-mute-bg text-ink-2", missing: "bg-[#fff4e2] text-[#8a5a0b]",
};
export const DOC_STATUS_BAR: Record<DocStatus, string> = { active: "#0f8a5f", na: "#a7b4c2", missing: "#e9a93c", expired: "#c81e1e" };
export const complies = (s: DocStatus) => s === "active" || s === "na";

export interface DocCell {
  typeId: number; typeCode: string; typeName: string; status: DocStatus;
  permitCode: string | null; number: string | null; expiry: string | null; days: number | null; renewal: string | null; naNote: string | null;
}
export interface UnitCompliance {
  id: number; code: string; name: string; scope: Scope; brand: string | null; city: string | null;
  docs: DocCell[]; counts: Record<DocStatus, number>; comply: number; total: number; pct: number;
}
export interface DocType { id: number; code: string; name: string; scope: Scope }

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 100);

export async function complianceMatrix(): Promise<{ units: UnitCompliance[]; types: DocType[] }> {
  const [units, types, permits, nas] = await Promise.all([
    query<{ id: number; code: string; name: string; scope: Scope; brand: string | null; city: string | null }>(
      `select u.id, u.code, u.name, u.scope, b.name as brand, u.city from units u left join brands b on b.id = u.brand_id
       where u.status = 'aktif' order by b.name nulls last, u.name`),
    query<DocType>(`select id, code, name, scope from permit_types where active and in_compliance order by sort, name`),
    // Latest period per unit + type (the furthest expiry; an open-ended permit counts as the latest).
    query<{ unit_id: number; permit_type_id: number; code: string; number: string | null; expiry: string | null; days: number | null; renewal_status: string }>(
      `select distinct on (p.unit_id, p.permit_type_id) p.unit_id, p.permit_type_id, p.code, p.number,
         to_char(p.expiry_date,'YYYY-MM-DD') as expiry, (p.expiry_date - (now() at time zone 'Asia/Jakarta')::date)::int as days, p.renewal_status
       from permits p order by p.unit_id, p.permit_type_id, p.expiry_date desc nulls first`),
    query<{ unit_id: number; permit_type_id: number; note: string | null }>(`select unit_id, permit_type_id, note from permit_na`),
  ]);
  const pmap = new Map(permits.map((p) => [`${p.unit_id}:${p.permit_type_id}`, p]));
  const nmap = new Map(nas.map((n) => [`${n.unit_id}:${n.permit_type_id}`, n]));
  const out: UnitCompliance[] = units.map((u) => {
    const docs: DocCell[] = types.filter((t) => t.scope === u.scope).map((t) => {
      const k = `${u.id}:${t.id}`;
      const p = pmap.get(k);
      const na = nmap.get(k);
      const status: DocStatus = na ? "na" : !p ? "missing" : p.days !== null && p.days < 0 ? "expired" : "active";
      return {
        typeId: t.id, typeCode: t.code, typeName: t.name, status, permitCode: p?.code ?? null, number: p?.number ?? null,
        expiry: p?.expiry ?? null, days: p?.days ?? null, renewal: p?.renewal_status ?? null, naNote: na?.note ?? null,
      };
    });
    const counts = { active: 0, expired: 0, na: 0, missing: 0 } as Record<DocStatus, number>;
    for (const d of docs) counts[d.status]++;
    const comply = counts.active + counts.na;
    return { ...u, docs, counts, comply, total: docs.length, pct: pct(comply, docs.length) };
  });
  return { units: out.filter((u) => u.total > 0), types };
}

export function summarize(units: UnitCompliance[]) {
  const counts = { active: 0, expired: 0, na: 0, missing: 0 } as Record<DocStatus, number>;
  let comply = 0, total = 0;
  for (const u of units) {
    for (const k of Object.keys(counts) as DocStatus[]) counts[k] += u.counts[k];
    comply += u.comply;
    total += u.total;
  }
  return { counts, comply, total, pct: pct(comply, total), full: units.filter((u) => u.comply === u.total).length, units: units.length };
}

/** Group label for a unit: its brand, or Central Kitchen / Korporat. */
export const groupOf = (u: Pick<UnitCompliance, "brand" | "scope">) => u.brand ?? (u.scope === "central_kitchen" ? "Central Kitchen" : "Korporat");

export const pctTone = (p: number) => (p >= 95 ? "text-ok" : p >= 80 ? "text-[#8a5a0b]" : "text-danger");
export const pctBar = (p: number) => (p >= 95 ? "bg-ok" : p >= 80 ? "bg-[#e9a93c]" : "bg-danger");

// Tracker Perizinan Outlet → LDMS. The Legal team's tracker (Google Sheet, one sheet per brand) is the source for the
// outlet list and the 20 outlet document types; importing it updates outlets, permits and N/A / On Hold marks.
import { query } from "../db";
import type { TrackerOutlet, TrackerRow } from "./tracker-parse";

type Q = { query: (text: string, params?: unknown[]) => Promise<unknown[]> };

/** [tracker no, code, name, parent code, validity years, prerequisite lead days, prerequisites in sequence] */
export const TRACKER_TYPES: [string, string, string, string | null, number | null, number | null, boolean][] = [
  ["1.0", "NIB", "NIB / Perijinan Usaha", null, null, 7, true],
  ["1.1", "PKKPR", "PKKPR", "NIB", null, null, false],
  ["1.2", "SPPL", "SPPL", "NIB", null, null, false],
  ["1.3", "K3L", "Pernyataan Mandiri K3L", "NIB", null, null, false],
  ["2.0", "SSU", "Sertifikat Standar / SSU", null, null, 30, false],
  ["2.1", "VDP", "Surat Verifikasi Dinas Pariwisata", "SSU", null, null, false],
  ["3.0", "NPD", "NPWPD", null, null, null, false],
  ["4.0", "PBG", "IMB / PBG", null, null, null, false],
  ["5.0", "PHR", "Iuran Keanggotaan PHRI", null, 1, null, false],
  ["6.0", "SKP", "SKPL-A", null, 3, null, false],
  ["7.0", "SKBC", "SKPL-B dan C", null, 3, null, false],
  ["8.0", "SLS", "SLHS", null, 3, 30, false],
  ["8.1", "HPJ", "Sertifikat Pelatihan Hygiene Penanggung Jawab", "SLS", 3, null, false],
  ["8.2", "HPM", "Sertifikat Pelatihan Hygiene Penjamah Makanan", "SLS", 3, null, false],
  ["8.3", "LAB", "Tes Laboratorium", "SLS", 3, null, false],
  ["8.4", "ULP", "Uji Lab Penjamah Makanan", "SLS", 3, null, false],
  ["9.0", "RKL", "Izin Reklame", null, 1, null, false],
  ["10.0", "NPPBKC", "NPPBKC (Barang Kena Cukai)", null, null, null, false],
  ["11.0", "WLKP", "WALAP / WLKP", null, 1, null, false],
  ["12.0", "RTK", "Retribusi Kebersihan", null, 1, null, false],
];

/** Upsert the tracker's document types (order, parent, prerequisite rule). Names are set the first time only. */
export async function applyTrackerTypes(q: Q) {
  for (const [i, [no, code, name, , years, pre, seq]] of TRACKER_TYPES.entries()) {
    await q.query(
      `insert into permit_types (code, name, kind, scope, lead_days, validity_years, sort, tracker_no, prereq_days, prereq_seq, in_compliance, active)
       values ($1,$2,'renewal','outlet',$3,$4,$5,$6,$7,$8,true,true)
       on conflict (code) do update set name = case when permit_types.tracker_no is null then excluded.name else permit_types.name end,
         scope = 'outlet', sort = excluded.sort, tracker_no = excluded.tracker_no, prereq_days = excluded.prereq_days, prereq_seq = excluded.prereq_seq,
         validity_years = coalesce(permit_types.validity_years, excluded.validity_years), in_compliance = true, active = true`,
      [code, name, pre ? 60 : 30, years, i + 1, no, pre, seq],
    );
  }
  for (const [, code, , parent] of TRACKER_TYPES) {
    await q.query(`update permit_types set parent_id = (select id from permit_types where code = $2) where code = $1`, [code, parent]);
  }
}

/* ---------------- import plan ---------------- */

const norm = (s: string) => s.toLowerCase().replace(/&/g, "").replace(/[^a-z0-9]/g, "");
const tokens = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((t) => t.length > 1));
function similar(a: string, b: string) {
  const x = tokens(a), y = tokens(b);
  let n = 0;
  for (const t of x) if (y.has(t)) n++;
  return n / Math.max(1, Math.min(x.size, y.size));
}

export type Mark = "na" | "hold";
export interface PermitWrite { unitKey: string; typeId: number; issue: string | null; expiry: string | null; value: number | null; pic: string; note: string }
export interface TrackerPlan {
  brandsNew: string[];
  unitsNew: { code: string; name: string; brand: string }[];
  unitsRenamed: { from: string; to: string; name: string }[];
  unitsUpdated: number;
  unitsReopened: string[];
  /** LDMS outlets missing from the tracker: kept active, their tracker documents are emptied. */
  unitsCleared: { code: string; name: string }[];
  permits: { insert: number; update: number; na: number; hold: number; missing: number };
  status: Record<string, number>;
  picUnknown: string[];
  warnings: string[];
  /** Sample (CONTOH) permits removed before the tracker is written. */
  demoPermits?: number;
}

interface Ctx {
  brands: { id: number; name: string }[];
  units: { id: number; code: string; name: string; brand_id: number | null; status: string }[];
  types: { id: number; tracker_no: string }[];
  members: { id: number; name: string }[];
  existing: Map<string, { id: number }>;
}

async function loadCtx(): Promise<Ctx> {
  const [brands, units, types, members, permits] = await Promise.all([
    query<{ id: number; name: string }>(`select id, name from brands`),
    query<Ctx["units"][number]>(`select id, code, name, brand_id, status from units where scope = 'outlet'`),
    query<{ id: number; tracker_no: string }>(`select id, tracker_no from permit_types where tracker_no is not null`),
    query<{ id: number; name: string }>(`select id, name from team_members where active and role <> 'viewer'`),
    query<{ id: number; unit_id: number; permit_type_id: number }>(
      `select distinct on (unit_id, permit_type_id) id, unit_id, permit_type_id from permits order by unit_id, permit_type_id, expiry_date desc nulls first`),
  ]);
  return { brands, units, types, members, existing: new Map(permits.map((p) => [`${p.unit_id}:${p.permit_type_id}`, { id: p.id }])) };
}

/** "VI = Virgiyanti, JA = Jala" → initials → team member id (matched on the start of the name). */
export function parsePicMap(text: string, members: { id: number; name: string }[]) {
  const map = new Map<string, number>();
  for (const part of text.split(/[,;\n]+/)) {
    const m = part.match(/^\s*([A-Za-z]{1,4})\s*[=:]\s*(.+?)\s*$/);
    if (!m) continue;
    const want = m[2].toLowerCase();
    const hit = members.find((x) => x.name.toLowerCase().startsWith(want)) ?? members.find((x) => x.name.toLowerCase().split(/\s+/).includes(want));
    if (hit) map.set(m[1].toUpperCase(), hit.id);
  }
  return map;
}

const kindOf = (r: TrackerRow): Mark | "permit" | "missing" => {
  const s = `${r.manual} ${r.status}`.toLowerCase();
  if (/\bn\/?a\b|tidak wajib/.test(r.manual.toLowerCase()) || (!r.manual && /\bn\/?a\b/.test(r.status.toLowerCase()))) return "na";
  if (/on hold/.test(s)) return "hold";
  if (r.issue || r.expiry || /aktif|expired|segera/i.test(r.status)) return "permit";
  return "missing";
};

function addYears(iso: string, years: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(+d)) return null;
  d.setUTCMonth(d.getUTCMonth() + Math.round(years * 12));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

interface Resolved { plan: TrackerPlan; unitFor: Map<string, { id: number | null; code: string; name: string; brand: string; brandId: number | null }>; writes: PermitWrite[]; marks: { unitKey: string; typeId: number; kind: Mark; note: string }[]; clears: { unitKey: string; typeId: number }[]; ctx: Ctx; picMap: Map<string, number> }

function resolve(outlets: TrackerOutlet[], picText: string, ctx: Ctx): Resolved {
  const plan: TrackerPlan = { brandsNew: [], unitsNew: [], unitsRenamed: [], unitsUpdated: 0, unitsReopened: [], unitsCleared: [], permits: { insert: 0, update: 0, na: 0, hold: 0, missing: 0 }, status: {}, picUnknown: [], warnings: [] };
  const picMap = parsePicMap(picText, ctx.members);
  const typeByNo = new Map(ctx.types.map((t) => [t.tracker_no, t.id]));
  const brandByNorm = new Map(ctx.brands.map((b) => [norm(b.name), b]));
  const byCode = new Map(ctx.units.map((u) => [u.code.toUpperCase(), u]));
  const byName = new Map(ctx.units.map((u) => [norm(u.name), u]));
  const used = new Set<number>();
  const unitFor: Resolved["unitFor"] = new Map();

  const brandOf = (o: TrackerOutlet, unit?: Ctx["units"][number]) => {
    if (unit?.brand_id) { const b = ctx.brands.find((x) => x.id === unit.brand_id); if (b) return { id: b.id, name: b.name }; }
    const n = norm(o.name);
    const pref = [...brandByNorm.entries()].filter(([k]) => n.startsWith(k)).sort((a, b) => b[0].length - a[0].length)[0];
    if (pref) return { id: pref[1].id, name: pref[1].name };
    const sheet = brandByNorm.get(norm(o.sheet));
    if (sheet) return { id: sheet.id, name: sheet.name };
    if (!plan.brandsNew.includes(o.sheet)) plan.brandsNew.push(o.sheet);
    return { id: null, name: o.sheet };
  };

  // Pass 1: exact code or name. Pass 2: a renamed outlet (same brand, similar name) among the LDMS outlets left over.
  const pending: TrackerOutlet[] = [];
  const seen = new Set<string>();
  for (const o of outlets) {
    if (seen.has(o.code)) { plan.warnings.push(`Kode ${o.code} muncul dua kali di tracker; blok kedua dilewati.`); continue; }
    seen.add(o.code);
    const u = byCode.get(o.code) ?? byName.get(norm(o.name));
    if (u && !used.has(u.id)) { used.add(u.id); const b = brandOf(o, u); unitFor.set(o.code, { id: u.id, code: o.code, name: o.name, brand: b.name, brandId: b.id });
      if (u.code.toUpperCase() !== o.code) plan.unitsRenamed.push({ from: u.code, to: o.code, name: o.name });
      if (u.status !== "aktif") plan.unitsReopened.push(o.code);
      if (u.name !== o.name) plan.unitsUpdated++;
    } else pending.push(o);
  }
  for (const o of pending) {
    const b0 = brandOf(o);
    const cand = ctx.units.filter((u) => !used.has(u.id) && u.brand_id === b0.id && !outlets.some((x) => x.code === u.code.toUpperCase()))
      .map((u) => ({ u, s: similar(u.name, o.name) })).sort((a, b) => b.s - a.s)[0];
    if (cand && cand.s >= 0.75) {
      used.add(cand.u.id);
      unitFor.set(o.code, { id: cand.u.id, code: o.code, name: o.name, brand: b0.name, brandId: b0.id });
      plan.unitsRenamed.push({ from: cand.u.code, to: o.code, name: o.name });
      if (cand.u.status !== "aktif") plan.unitsReopened.push(o.code);
    } else {
      unitFor.set(o.code, { id: null, code: o.code, name: o.name, brand: b0.name, brandId: b0.id });
      plan.unitsNew.push({ code: o.code, name: o.name, brand: b0.name });
    }
  }
  plan.unitsCleared = ctx.units.filter((u) => !used.has(u.id) && u.status === "aktif").map((u) => ({ code: u.code, name: u.name }));

  const writes: PermitWrite[] = [];
  const marks: Resolved["marks"] = [];
  const clears: Resolved["clears"] = [];
  const picSeen = new Set<string>();
  const done = new Set<string>();
  for (const o of outlets) {
    if (!unitFor.has(o.code) || done.has(o.code)) continue;
    done.add(o.code);
    for (const r of o.rows) {
      const typeId = typeByNo.get(r.no);
      if (!typeId) { plan.warnings.push(`${o.code} ${r.no} ${r.name}: nomor izin tidak dikenal`); continue; }
      for (const b of r.bad) plan.warnings.push(`${o.code} ${r.no} ${r.name}: ${b}`);
      const k = kindOf(r);
      plan.status[k] = (plan.status[k] ?? 0) + 1;
      if (r.pic && !picMap.has(r.pic) && !picSeen.has(r.pic)) { picSeen.add(r.pic); plan.picUnknown.push(r.pic); }
      if (k === "na" || k === "hold") { marks.push({ unitKey: o.code, typeId, kind: k, note: r.note }); plan.permits[k]++; continue; }
      clears.push({ unitKey: o.code, typeId });
      if (k === "missing") { plan.permits.missing++; continue; }
      // "1," / "0,5" / "3" years; anything else (text, a date typed in the wrong column) means no computed expiry.
      const vm = r.validity.match(/^(\d{1,2})(?:[.,](\d+))?,?$/);
      const years = vm ? Number(`${vm[1]}.${vm[2] ?? 0}`) : 0;
      if (r.validity && !vm && !/selamanya/i.test(r.validity)) plan.warnings.push(`${o.code} ${r.no} ${r.name}: masa berlaku tidak terbaca: "${r.validity}"`);
      const expiry = r.forever ? null : r.expiry ?? (r.issue && years > 0 ? addYears(r.issue, years) : null);
      writes.push({ unitKey: o.code, typeId, issue: r.issue, expiry, value: r.value, pic: r.pic, note: r.note });
      const u = unitFor.get(o.code)!;
      if (u.id && ctx.existing.has(`${u.id}:${typeId}`)) plan.permits.update++; else plan.permits.insert++;
    }
  }
  return { plan, unitFor, writes, marks, clears, ctx, picMap };
}

export async function planTrackerImport(outlets: TrackerOutlet[], picText: string): Promise<TrackerPlan> {
  const plan = resolve(outlets, picText, await loadCtx()).plan;
  plan.demoPermits = (await query<{ n: number }>(`select count(*)::int as n from permits where is_demo`))[0].n;
  return plan;
}

/** Apply the tracker. Bulk statements keep it to a few dozen queries whatever the number of outlets. */
export async function applyTrackerImport(outlets: TrackerOutlet[], picText: string, byName: string): Promise<TrackerPlan> {
  // Sample permits would otherwise show as real documents next to the tracker's data.
  const { deleteUntouchedDemo } = await import("./demo");
  await deleteUntouchedDemo({ query: (text: string, params?: unknown[]) => query(text, params ?? []) as Promise<unknown[]> }, "permit");
  const r = resolve(outlets, picText, await loadCtx());
  const { plan, unitFor } = r;
  // Brands.
  const brandIds = new Map(r.ctx.brands.map((b) => [b.name, b.id]));
  for (const name of plan.brandsNew) {
    const row = (await query<{ id: number }>(`insert into brands (name, currency) values ($1, 'IDR') on conflict (name) do update set active = true returning id`, [name]))[0];
    brandIds.set(name, row.id);
  }
  // Units: rename / update / reopen / add / close.
  const unitIdByKey = new Map<string, number>();
  for (const u of unitFor.values()) {
    const brandId = u.brandId ?? brandIds.get(u.brand) ?? null;
    if (u.id) {
      try {
        await query(`update units set code = $2, name = $3, brand_id = coalesce($4, brand_id), status = 'aktif', is_demo = false where id = $1`, [u.id, u.code, u.name, brandId]);
      } catch {
        // The tracker code is already taken by another LDMS outlet: keep the old code, update the rest.
        await query(`update units set name = $2, brand_id = coalesce($3, brand_id), status = 'aktif', is_demo = false where id = $1`, [u.id, u.name, brandId]);
        plan.warnings.push(`Kode ${u.code} sudah dipakai outlet lain di LDMS; ${u.name} tetap memakai kode lama.`);
      }
      unitIdByKey.set(u.code, u.id);
    } else {
      const row = (await query<{ id: number }>(
        `insert into units (code, name, brand_id, scope, status) values ($1,$2,$3,'outlet','aktif')
         on conflict (code) do update set name = excluded.name, brand_id = excluded.brand_id, status = 'aktif' returning id`, [u.code, u.name, brandId]))[0];
      unitIdByKey.set(u.code, row.id);
    }
  }
  if (plan.unitsCleared.length) {
    // Outlets not in the tracker stay open; their tracker documents start empty (Belum ada).
    const codes = plan.unitsCleared.map((u) => u.code);
    const ids = `select p.id from permits p join units u on u.id = p.unit_id join permit_types t on t.id = p.permit_type_id where u.code = any($1::text[]) and t.tracker_no is not null`;
    for (const side of ["notes", "files", "reminders"]) await query(`delete from ${side} where entity = 'permit' and entity_id in (${ids})`, [codes]);
    await query(`delete from permits where id in (${ids})`, [codes]);
    await query(`delete from permit_na where unit_id in (select id from units where code = any($1::text[]))
      and permit_type_id in (select id from permit_types where tracker_no is not null)`, [codes]);
  }

  const uid = (k: string) => unitIdByKey.get(k)!;
  // Marks: clear the cells the tracker fills, then write N/A and On Hold.
  const allCells = [...r.clears, ...r.marks];
  if (allCells.length) {
    await query(`delete from permit_na p using unnest($1::int[], $2::int[]) as x(u, t) where p.unit_id = x.u and p.permit_type_id = x.t`,
      [allCells.map((c) => uid(c.unitKey)), allCells.map((c) => c.typeId)]);
  }
  if (r.marks.length) {
    await query(
      `insert into permit_na (unit_id, permit_type_id, kind, note, by_name)
       select u, t, k, nullif(n, ''), $5 from unnest($1::int[], $2::int[], $3::text[], $4::text[]) as x(u, t, k, n)
       on conflict (unit_id, permit_type_id) do update set kind = excluded.kind, note = excluded.note, by_name = excluded.by_name, created_at = now()`,
      [r.marks.map((m) => uid(m.unitKey)), r.marks.map((m) => m.typeId), r.marks.map((m) => m.kind), r.marks.map((m) => m.note), byName]);
  }
  // Permits: update the latest record of a unit + type, or create one.
  const existing = new Map((await query<{ id: number; unit_id: number; permit_type_id: number }>(
    `select distinct on (unit_id, permit_type_id) id, unit_id, permit_type_id from permits order by unit_id, permit_type_id, expiry_date desc nulls first`)).map((p) => [`${p.unit_id}:${p.permit_type_id}`, p.id]));
  const upd = r.writes.filter((w) => existing.has(`${uid(w.unitKey)}:${w.typeId}`));
  const ins = r.writes.filter((w) => !existing.has(`${uid(w.unitKey)}:${w.typeId}`));
  const pic = (w: PermitWrite) => r.picMap.get(w.pic) ?? null;
  if (upd.length) {
    await query(
      `update permits p set issue_date = x.issue, expiry_date = x.expiry, cost_actual = coalesce(x.cost, p.cost_actual),
         pic_id = case when p.is_demo then x.pic else coalesce(x.pic, p.pic_id) end,
         -- A sample record taken over by the tracker keeps none of its sample details.
         number = case when p.is_demo then null else p.number end,
         renewal_status = case when p.is_demo then 'belum' else p.renewal_status end, renewal_eta = case when p.is_demo then null else p.renewal_eta end,
         requires_ack = case when p.is_demo then false else p.requires_ack end, somasi_text = case when p.is_demo then null else p.somasi_text end,
         remark = nullif(x.note, ''), is_demo = false, updated_at = now(), updated_by = $8
       from unnest($1::int[], $2::date[], $3::date[], $4::numeric[], $5::int[], $6::text[], $7::int[]) as x(id, issue, expiry, cost, pic, note, dummy)
       where p.id = x.id`,
      [upd.map((w) => existing.get(`${uid(w.unitKey)}:${w.typeId}`)), upd.map((w) => w.issue), upd.map((w) => w.expiry), upd.map((w) => w.value),
        upd.map(pic), upd.map((w) => w.note), upd.map(() => 0), byName]);
  }
  if (ins.length) {
    await query(
      `insert into permits (code, unit_id, permit_type_id, issue_date, expiry_date, cost_actual, pic_id, remark, updated_by)
       select 'D' || lpad(nextval('permit_code_seq')::text, 4, '0'), u, t, i, e, c, p, nullif(n, ''), $8
       from unnest($1::int[], $2::int[], $3::date[], $4::date[], $5::numeric[], $6::int[], $7::text[]) as x(u, t, i, e, c, p, n)`,
      [ins.map((w) => uid(w.unitKey)), ins.map((w) => w.typeId), ins.map((w) => w.issue), ins.map((w) => w.expiry), ins.map((w) => w.value),
        ins.map(pic), ins.map((w) => w.note), byName]);
  }
  // Tracker "Keterangan" becomes a note on the document, unless the latest note already says the same.
  const noted = [...r.marks.map((m) => ({ k: m.unitKey, t: m.typeId, n: m.note })), ...r.writes.map((w) => ({ k: w.unitKey, t: w.typeId, n: w.note }))].filter((x) => x.n);
  if (noted.length) {
    await query(
      `insert into doc_notes (unit_id, permit_type_id, body, by_name)
       select u, t, n, $4 from unnest($1::int[], $2::int[], $3::text[]) as x(u, t, n)
       where n is distinct from (select body from doc_notes d where d.unit_id = x.u and d.permit_type_id = x.t order by created_at desc limit 1)`,
      [noted.map((x) => uid(x.k)), noted.map((x) => x.t), noted.map((x) => x.n), `${byName} (tracker)`]);
  }
  plan.permits.update = upd.length;
  plan.permits.insert = ins.length;
  return plan;
}

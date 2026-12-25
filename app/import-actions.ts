"use server";
// Impor dokumen (Super Admin): loads a prepared package (manifest.json + files) into MLA/ULA/SULA/PKS/NDA/KOL and the
// Repository. Every record and file carries an import key, so running the same package again updates instead of duplicating.
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { one, query } from "@/lib/db";
import { requireMember, type Member } from "@/lib/repo";
import { isSuperAdmin } from "@/lib/access";
import { CATEGORIES, kindOf, nextAgreementCode, type AgrCategory } from "@/lib/ldms/agreements";
import { LIB_PREFIX, LIBRARY_KINDS } from "@/lib/ldms/history";
import { audit } from "@/lib/ldms/permits";

export interface ImportFileRef { name: string; key: string; label?: string }
/** A document that stays in Google Drive: LDMS keeps its name and link. */
export interface ImportLink { name: string; url: string; key: string }
export interface ImportRecord {
  key: string;
  type: "agreement" | "library" | "permit";
  /** agreement / permit: outlet code (preferred over the outlet name) */
  unit_code?: string;
  /** permit: tracker number of the document type (1.0, 8.1 …) */
  permit_no?: string;
  /** agreement */
  category?: AgrCategory;
  title: string;
  brand?: string; principal?: string; territory?: string; unit?: string; location?: string; city?: string;
  counterparty?: string; nature?: string; start_date?: string; end_date?: string; notice_days?: number; tenor?: string;
  currency?: string; value?: number; unit_fee?: number; other_fee?: number; other_fee_note?: string; royalty_pct?: number;
  fx_ref?: string; termination_clause?: string; status?: "aktif" | "berakhir"; parent_key?: string; pic_email?: string;
  /** library */
  kind?: string; doc_date?: string; parties?: string; core?: string; key_points?: string;
  /** Shown as the first note on the record: what still needs checking. */
  note?: string;
  files: ImportFileRef[];
  links?: ImportLink[];
  /** Update an existing record only where it is still empty (keeps what the team entered); "berakhir" still ends it. */
  fill?: boolean;
}
export type ImportResult = { ok: true; id: number; code: string; created: boolean; warnings: string[] } | { ok: false; error: string };

const MAX_FILE = 4 * 1024 * 1024;

async function requireSuper(): Promise<Member> {
  const me = await requireMember();
  if (!isSuperAdmin(me)) throw new Error("Impor dokumen hanya untuk Super Admin.");
  return me;
}

const fail = (e: unknown): { ok: false; error: string } => {
  unstable_rethrow(e);
  console.error("import", e);
  return { ok: false, error: e instanceof Error ? e.message : "Gagal." };
};

const date = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const numOrNull = (n?: number) => (typeof n === "number" && Number.isFinite(n) ? n : null);

/** Remove the sample (CONTOH) agreements and everything hanging off them, before real contracts come in. */
export async function deleteDemoAgreementsAction(): Promise<{ ok: true; deleted: number } | { ok: false; error: string }> {
  try {
    const me = await requireSuper();
    // Only sample agreements nobody has worked on; edited ones may hold real data and are listed in Admin › Sistem.
    const { deleteUntouchedDemo } = await import("@/lib/ldms/demo");
    const n = await deleteUntouchedDemo({ query: (text: string, params?: unknown[]) => query(text, params ?? []) as Promise<unknown[]> }, "agreement");
    const rows = { length: n };
    await audit(me, "hapus contoh perjanjian", "agreement", "demo", `${rows.length} perjanjian contoh dihapus`);
    revalidatePath("/perjanjian");
    return { ok: true, deleted: rows.length };
  } catch (e) {
    return fail(e);
  }
}

/** Create or update one record from the manifest. */
export async function importRecordAction(json: string): Promise<ImportResult> {
  try {
    const me = await requireSuper();
    const r = JSON.parse(json) as ImportRecord;
    if (!r.key || !r.title) throw new Error("Baris manifest tanpa key atau judul.");
    const entity = r.type === "library" ? "library" : r.type === "permit" ? "permit" : "agreement";
    const res = r.type === "library" ? await importLibrary(me, r) : r.type === "permit" ? await importPermitDocs(r) : await importAgreement(me, r);
    if (res.created && r.note) {
      await query(`insert into notes (entity, entity_id, body, by_id, by_name) values ($1,$2,$3,$4,$5)`, [entity, res.id, r.note, me.id, me.name]);
    }
    let linked = 0;
    for (const l of r.links ?? []) {
      if (!/^https:\/\/(drive|docs)\.google\.com\//.test(l.url) || !l.key) continue;
      const ex = await one<{ id: number }>(`select id from files where import_key = $1`, [l.key]);
      if (ex) await query(`update files set entity = $2, entity_id = $3, filename = $4, url = $5 where id = $1`, [ex.id, entity, res.id, l.name.slice(0, 200), l.url]);
      else {
        await query(`insert into files (entity, entity_id, filename, content_type, size, sha256, url, uploaded_by, import_key) values ($1,$2,$3,'application/pdf',0,$4,$5,$6,$4)`,
          [entity, res.id, l.name.slice(0, 200), l.key, l.url, me.name]);
        linked++;
      }
    }
    return { ok: true, ...res, warnings: linked ? [...res.warnings] : res.warnings };
  } catch (e) {
    return fail(e);
  }
}

async function importAgreement(me: Member, r: ImportRecord) {
  const category = r.category as AgrCategory;
  const kind = kindOf(category);
  if (!CATEGORIES[kind]?.includes(category)) throw new Error(`Kategori ${r.category} tidak dikenal.`);
  const warnings: string[] = [];
  const brand = r.brand ? await one<{ id: number }>(`select id from brands where lower(name) = lower($1)`, [r.brand]) : null;
  if (r.brand && !brand) warnings.push(`brand "${r.brand}" tidak ditemukan`);
  const unit = r.unit_code || r.unit
    ? await one<{ id: number; brand_id: number | null }>(`select id, brand_id from units where upper(code) = upper($1) or lower(name) = lower($2) order by (upper(code) = upper($1)) desc limit 1`, [r.unit_code ?? "", r.unit ?? ""])
    : null;
  if ((r.unit_code || r.unit) && !unit) warnings.push(`outlet "${r.unit_code ?? r.unit}" tidak ditemukan`);
  const parent = r.parent_key ? await one<{ id: number; brand_id: number | null; unit_id: number | null }>(`select id, brand_id, unit_id from agreements where import_key = $1`, [r.parent_key]) : null;
  if (r.parent_key && !parent) warnings.push(`induk ${r.parent_key} belum ada`);
  const pic = r.pic_email ? await one<{ id: number }>(`select id from team_members where lower(email) = lower($1) and active`, [r.pic_email]) : null;
  if (r.pic_email && !pic) warnings.push(`PIC ${r.pic_email} tidak ditemukan`);
  if (category === "MLA" && brand) await query(`update brands set has_principal = true where id = $1 and not has_principal`, [brand.id]);

  const v = {
    category, title: r.title, principal: r.principal ?? null, territory: r.territory ?? null, location: r.location ?? null, city: r.city ?? null,
    counterparty: r.counterparty ?? null, nature: r.nature ?? null, start_date: date(r.start_date), end_date: date(r.end_date),
    notice_days: numOrNull(r.notice_days), tenor: r.tenor ?? null, currency: r.currency ?? (kind === "PKS" ? "IDR" : "USD"),
    value: numOrNull(r.value), unit_fee: numOrNull(r.unit_fee), other_fee: numOrNull(r.other_fee), other_fee_note: r.other_fee_note ?? null,
    royalty_pct: numOrNull(r.royalty_pct), fx_ref: r.fx_ref ?? null, termination_clause: r.termination_clause ?? null,
    status: r.status === "berakhir" ? "berakhir" : "aktif",
    parent_id: parent?.id ?? null,
    brand_id: brand?.id ?? parent?.brand_id ?? unit?.brand_id ?? null,
    unit_id: unit?.id ?? (category === "SULA" ? parent?.unit_id ?? null : null),
    pic_id: pic?.id ?? null,
  };
  const cols = Object.keys(v) as (keyof typeof v)[];
  const existing = await one<{ id: number; code: string }>(`select id, code from agreements where import_key = $1`, [r.key]);
  if (existing) {
    const set = (c: string, i: number) => (!r.fill ? `${c} = $${i + 2}`
      : c === "status" ? `status = case when $${i + 2} = 'berakhir' then 'berakhir' else status end`
      : `${c} = coalesce(${c}, $${i + 2})`);
    await query(`update agreements set ${cols.map((c, i) => set(c, i)).join(", ")}, updated_at = now(), updated_by = $${cols.length + 2} where id = $1`,
      [existing.id, ...cols.map((c) => v[c]), me.name]);
    await audit(me, "impor perjanjian (perbarui)", "agreement", existing.id, `${existing.code} ${r.title}`);
    return { id: existing.id, code: existing.code, created: false, warnings };
  }
  const code = await nextAgreementCode(category);
  const row = await one<{ id: number }>(
    `insert into agreements (code, kind, import_key, ${cols.join(", ")}, updated_by) values ($1, $2, $3, ${cols.map((_, i) => `$${i + 4}`).join(", ")}, $${cols.length + 4}) returning id`,
    [code, kind, r.key, ...cols.map((c) => v[c]), me.name],
  );
  await audit(me, "impor perjanjian", "agreement", row!.id, `${code} ${r.title}`);
  return { id: row!.id, code, created: true, warnings };
}

/** Permit scans: link them to the latest permit of the outlet + document type. */
async function importPermitDocs(r: ImportRecord) {
  const p = await one<{ id: number; code: string }>(
    `select p.id, p.code from permits p join units u on u.id = p.unit_id join permit_types t on t.id = p.permit_type_id
     where upper(u.code) = upper($1) and t.tracker_no = $2 order by p.expiry_date desc nulls first limit 1`, [r.unit_code ?? "", r.permit_no ?? ""]);
  if (!p) throw new Error(`Izin ${r.permit_no} untuk outlet ${r.unit_code} belum ada di LDMS; impor tracker dulu.`);
  return { id: p.id, code: p.code, created: false, warnings: [] as string[] };
}

async function importLibrary(me: Member, r: ImportRecord) {
  const kind = r.kind ?? "Legal Opinion";
  if (!(LIBRARY_KINDS as readonly string[]).includes(kind)) throw new Error(`Jenis repository ${kind} tidak dikenal.`);
  const vals = [date(r.doc_date), r.title, r.parties ?? null, r.core ?? null, r.key_points ?? null, me.name];
  const existing = await one<{ id: number; code: string }>(`select id, code from library where import_key = $1`, [r.key]);
  if (existing) {
    if (r.fill) await query(`update library set doc_date=coalesce(doc_date,$2), parties=coalesce(parties,$4), core=coalesce(core,$5), key_points=coalesce(key_points,$6), updated_by=$7, updated_at=now() where id=$1 and $3::text is not null`, [existing.id, ...vals]);
    else await query(`update library set doc_date=$2, title=$3, parties=$4, core=$5, key_points=$6, updated_by=$7, updated_at=now() where id=$1`, [existing.id, ...vals]);
    return { id: existing.id, code: existing.code, created: false, warnings: [] };
  }
  const prefix = LIB_PREFIX[kind];
  const n = (await one<{ n: number }>(`select coalesce(max(substring(code from '\\d+$')::int), 0) + 1 as n from library where code like $1`, [`${prefix}-%`]))!.n;
  const code = `${prefix}-${String(n).padStart(3, "0")}`;
  const row = await one<{ id: number }>(
    `insert into library (code, kind, import_key, doc_date, title, parties, core, key_points, updated_by, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) returning id`,
    [code, kind, r.key, ...vals],
  );
  await audit(me, "impor dokumen repository", "library", row!.id, `${code} ${r.title}`);
  return { id: row!.id, code, created: true, warnings: [] };
}

/** Attach one file to an imported record. Skips a file whose import key is already stored. */
export async function importFileAction(f: FormData): Promise<{ ok: true; skipped: boolean } | { ok: false; error: string }> {
  try {
    const me = await requireSuper();
    const entity = String(f.get("entity") ?? "");
    if (entity !== "agreement" && entity !== "library") throw new Error("Jenis dokumen tidak dikenal.");
    const id = Number(f.get("id"));
    const key = String(f.get("key") ?? "");
    const file = f.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("File kosong.");
    if (file.size > MAX_FILE) throw new Error(`${file.name} lebih dari 4 MB.`);
    if (key && (await one(`select 1 from files where import_key = $1`, [key]))) return { ok: true, skipped: true };
    const buf = Buffer.from(await file.arrayBuffer());
    const name = String(f.get("label") || file.name).slice(0, 200);
    await query(
      `insert into files (entity, entity_id, filename, content_type, size, sha256, data, uploaded_by, import_key) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [entity, id, name, file.type || "application/pdf", file.size, createHash("sha256").update(buf).digest("hex"), buf, me.name, key || null],
    );
    await audit(me, "impor file", entity, id, name);
    return { ok: true, skipped: false };
  } catch (e) {
    return fail(e);
  }
}

/** Refresh the screens that show imported data, once at the end. */
export async function importDoneAction() {
  revalidatePath("/perjanjian");
  revalidatePath("/repository");
  revalidatePath("/perizinan");
  revalidatePath("/dashboard");
}

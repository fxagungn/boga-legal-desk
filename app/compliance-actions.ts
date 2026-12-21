"use server";
// Compliance: the Legal team marks documents that do not apply to an outlet as N/A (counted as comply).
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { one, query } from "@/lib/db";
import { requireMember, type Member } from "@/lib/repo";
import { requireCan } from "@/lib/access";
import { audit } from "@/lib/ldms/permits";
import type { Result } from "@/app/actions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function run(fn: () => Promise<void | string>): Promise<Result> {
  try {
    const message = await fn();
    revalidatePath("/dashboard");
    return { ok: true, message: message || undefined };
  } catch (e) {
    unstable_rethrow(e);
    console.error(e);
    return { error: e instanceof Error ? e.message : "Gagal menyimpan." };
  }
}

async function editor(): Promise<Member> {
  const me = await requireMember();
  await requireCan(me, "permit", "edit");
  if (me.role === "viewer") throw new Error("Status N/A hanya bisa diatur tim Legal.");
  return me;
}

const KIND_LABEL = { na: "Tidak wajib (N/A)", hold: "On Hold" } as const;
const kindOf = (f: FormData): "na" | "hold" => (str(f, "kind") === "hold" ? "hold" : "na");

/** Mark one document N/A or On Hold for one unit, or (mode=clear) remove the mark. */
export async function setNaAction(_: Result, f: FormData): Promise<Result> {
  return run(async () => {
    const me = await editor();
    const unitId = Number(str(f, "unit_id")), typeId = Number(str(f, "type_id"));
    const t = await one<{ name: string; unit: string }>(
      `select t.name, u.name as unit from permit_types t, units u where t.id = $1 and u.id = $2`, [typeId, unitId]);
    if (!t) throw new Error("Outlet atau jenis dokumen tidak ditemukan.");
    if (str(f, "mode") === "clear") {
      await query(`delete from permit_na where unit_id = $1 and permit_type_id = $2`, [unitId, typeId]);
      await audit(me, "hapus tanda N/A / On Hold", "unit", unitId, `${t.name} · ${t.unit}`);
      return `Tanda ${t.name} untuk ${t.unit} dihapus`;
    }
    const note = str(f, "note") || null;
    const kind = kindOf(f);
    await query(
      `insert into permit_na (unit_id, permit_type_id, kind, note, by_name) values ($1,$2,$3,$4,$5)
       on conflict (unit_id, permit_type_id) do update set kind = excluded.kind, note = excluded.note, by_name = excluded.by_name, created_at = now()`,
      [unitId, typeId, kind, note, me.name]);
    await audit(me, `tandai ${KIND_LABEL[kind]}`, "unit", unitId, `${t.name} · ${t.unit}${note ? ` · ${note}` : ""}`);
    return `${t.name} ditandai ${KIND_LABEL[kind]} untuk ${t.unit}`;
  });
}

/**
 * Mark one document type N/A for every active outlet of a brand (or of every brand) that has no record of it yet.
 * Outlets that already hold the document keep their status.
 */
export async function bulkNaAction(_: Result, f: FormData): Promise<Result> {
  return run(async () => {
    const me = await editor();
    const typeId = Number(str(f, "type_id"));
    const brandId = Number(str(f, "brand_id")) || null;
    const note = str(f, "note") || null;
    const t = await one<{ name: string; scope: string }>(`select name, scope from permit_types where id = $1`, [typeId]);
    if (!t) throw new Error("Pilih jenis dokumen.");
    const kind = kindOf(f);
    const rows = await query<{ unit_id: number }>(
      `insert into permit_na (unit_id, permit_type_id, note, by_name, kind)
       select u.id, $1, $3, $4, $6 from units u
       where u.status = 'aktif' and u.scope = $5 and ($2::int is null or u.brand_id = $2)
         and not exists (select 1 from permits p where p.unit_id = u.id and p.permit_type_id = $1)
       on conflict (unit_id, permit_type_id) do nothing returning unit_id`,
      [typeId, brandId, note, me.name, t.scope, kind]);
    const brand = brandId ? (await one<{ name: string }>(`select name from brands where id = $1`, [brandId]))?.name : "semua brand";
    await audit(me, `tandai ${KIND_LABEL[kind]} massal`, "permit_type", typeId, `${t.name} · ${brand} · ${rows.length} outlet${note ? ` · ${note}` : ""}`);
    return `${t.name}: ${rows.length} outlet ${brand} ditandai ${KIND_LABEL[kind]}`;
  });
}

const STATUS_TEXT = { hold: "On Hold", na: "Tidak wajib (N/A)", clear: "dihitung dari data izin" } as const;

/**
 * One dialog per document: change its status (On Hold / Tidak wajib / back to the permit data) and/or add a note.
 * Every change leaves a note, so the history of a document reads as a thread.
 */
export async function updateDocAction(_: Result, f: FormData): Promise<Result> {
  return run(async () => {
    const me = await editor();
    const unitId = Number(str(f, "unit_id")), typeId = Number(str(f, "type_id"));
    const status = str(f, "status") as keyof typeof STATUS_TEXT | "keep" | "";
    const note = str(f, "note");
    const t = await one<{ name: string; unit: string; kind: string | null }>(
      `select t.name, u.name as unit, (select kind from permit_na n where n.unit_id = u.id and n.permit_type_id = t.id) as kind
       from permit_types t, units u where t.id = $1 and u.id = $2`, [typeId, unitId]);
    if (!t) throw new Error("Outlet atau jenis dokumen tidak ditemukan.");
    const current = t.kind ?? "clear";
    const change = status && status !== "keep" && status !== current ? status : null;
    if (!change && !note) throw new Error("Pilih status baru atau tulis keterangan.");
    if (change === "clear") await query(`delete from permit_na where unit_id = $1 and permit_type_id = $2`, [unitId, typeId]);
    else if (change) {
      await query(
        `insert into permit_na (unit_id, permit_type_id, kind, note, by_name) values ($1,$2,$3,$4,$5)
         on conflict (unit_id, permit_type_id) do update set kind = excluded.kind, note = excluded.note, by_name = excluded.by_name, created_at = now()`,
        [unitId, typeId, change, note || null, me.name]);
    }
    const body = note || `Status diubah: ${STATUS_TEXT[change as keyof typeof STATUS_TEXT]}`;
    await query(`insert into doc_notes (unit_id, permit_type_id, body, status, by_name) values ($1,$2,$3,$4,$5)`, [unitId, typeId, body, change, me.name]);
    if (change) await query(`update permit_na set note = $3 where unit_id = $1 and permit_type_id = $2`, [unitId, typeId, body]);
    await audit(me, change ? `status dokumen: ${STATUS_TEXT[change as keyof typeof STATUS_TEXT]}` : "catatan dokumen", "unit", unitId, `${t.name} · ${t.unit} · ${body}`);
    return change ? `${t.name}: ${STATUS_TEXT[change as keyof typeof STATUS_TEXT]}` : "Keterangan disimpan";
  });
}

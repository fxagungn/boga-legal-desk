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
    revalidatePath("/compliance");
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

/** Mark one document N/A for one unit, or (mode=clear) remove the mark. */
export async function setNaAction(_: Result, f: FormData): Promise<Result> {
  return run(async () => {
    const me = await editor();
    const unitId = Number(str(f, "unit_id")), typeId = Number(str(f, "type_id"));
    const t = await one<{ name: string; unit: string }>(
      `select t.name, u.name as unit from permit_types t, units u where t.id = $1 and u.id = $2`, [typeId, unitId]);
    if (!t) throw new Error("Outlet atau jenis dokumen tidak ditemukan.");
    if (str(f, "mode") === "clear") {
      await query(`delete from permit_na where unit_id = $1 and permit_type_id = $2`, [unitId, typeId]);
      await audit(me, "hapus N/A", "unit", unitId, `${t.name} · ${t.unit}`);
      return `${t.name} kembali dihitung untuk ${t.unit}`;
    }
    const note = str(f, "note") || null;
    await query(
      `insert into permit_na (unit_id, permit_type_id, note, by_name) values ($1,$2,$3,$4)
       on conflict (unit_id, permit_type_id) do update set note = excluded.note, by_name = excluded.by_name, created_at = now()`,
      [unitId, typeId, note, me.name]);
    await audit(me, "tandai N/A", "unit", unitId, `${t.name} · ${t.unit}${note ? ` · ${note}` : ""}`);
    return `${t.name} ditandai N/A untuk ${t.unit}`;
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
    const rows = await query<{ unit_id: number }>(
      `insert into permit_na (unit_id, permit_type_id, note, by_name)
       select u.id, $1, $3, $4 from units u
       where u.status = 'aktif' and u.scope = $5 and ($2::int is null or u.brand_id = $2)
         and not exists (select 1 from permits p where p.unit_id = u.id and p.permit_type_id = $1)
       on conflict (unit_id, permit_type_id) do nothing returning unit_id`,
      [typeId, brandId, note, me.name, t.scope]);
    const brand = brandId ? (await one<{ name: string }>(`select name from brands where id = $1`, [brandId]))?.name : "semua brand";
    await audit(me, "tandai N/A massal", "permit_type", typeId, `${t.name} · ${brand} · ${rows.length} outlet${note ? ` · ${note}` : ""}`);
    return `${t.name}: ${rows.length} outlet ${brand} ditandai N/A`;
  });
}

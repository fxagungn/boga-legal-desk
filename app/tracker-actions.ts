"use server";
// Impor Tracker Perizinan Outlet (Super Admin). The workbook is parsed in the browser; these actions get its outlets.
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { getKV, setKV } from "@/lib/db";
import { requireMember } from "@/lib/repo";
import { isSuperAdmin } from "@/lib/access";
import { audit } from "@/lib/ldms/permits";
import { applyTrackerImport, planTrackerImport, type TrackerPlan } from "@/lib/ldms/tracker";
import type { TrackerOutlet } from "@/lib/ldms/tracker-parse";

type Res = { ok: true; plan: TrackerPlan } | { ok: false; error: string };

async function guard(outlets: TrackerOutlet[]) {
  const me = await requireMember();
  if (!isSuperAdmin(me)) throw new Error("Impor tracker hanya untuk Super Admin.");
  if (!Array.isArray(outlets) || outlets.length === 0) throw new Error("Tidak ada blok outlet yang terbaca dari file ini.");
  if (outlets.length > 2000) throw new Error("Terlalu banyak outlet dalam satu file.");
  return me;
}

const fail = (e: unknown): Res => {
  unstable_rethrow(e);
  console.error("tracker", e);
  return { ok: false, error: e instanceof Error ? e.message : "Gagal." };
};

export async function getTrackerPicMap() {
  return (await getKV<string>("tracker_pic")) ?? "";
}

export async function previewTrackerAction(outlets: TrackerOutlet[], picText: string): Promise<Res> {
  try {
    await guard(outlets);
    return { ok: true, plan: await planTrackerImport(outlets, picText) };
  } catch (e) {
    return fail(e);
  }
}

export async function applyTrackerAction(outlets: TrackerOutlet[], picText: string, fileName: string): Promise<Res> {
  try {
    const me = await guard(outlets);
    await setKV("tracker_pic", picText);
    const plan = await applyTrackerImport(outlets, picText, me.name);
    const { complianceMatrix, recordSnapshot } = await import("@/lib/ldms/compliance");
    await recordSnapshot((await complianceMatrix()).units, true);
    await setKV("tracker_import", { at: new Date().toISOString(), by: me.name, file: fileName, outlets: outlets.length, permits: plan.permits });
    await audit(me, "impor tracker perizinan", "admin", "tracker",
      `${fileName}: ${outlets.length} outlet · ${plan.permits.insert} izin baru · ${plan.permits.update} diperbarui · ${plan.permits.na} N/A · ${plan.permits.hold} On Hold · ${plan.unitsNew.length} outlet baru · ${plan.unitsCleared.length} dikosongkan`);
    revalidatePath("/", "layout");
    return { ok: true, plan };
  } catch (e) {
    return fail(e);
  }
}

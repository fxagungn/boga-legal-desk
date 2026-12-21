"use server";
// Knowledge Base ← Repository: AI-drafted lessons from Legal Opinion, NCP and case files, reviewed by the Legal team.
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { one, query } from "@/lib/db";
import { requireMember } from "@/lib/repo";
import { requireCan } from "@/lib/access";
import { audit } from "@/lib/ldms/permits";
import { draftLessons } from "@/lib/ldms/kbai";
import type { Result } from "@/app/actions";

async function run(fn: () => Promise<void | string>): Promise<Result> {
  try {
    const message = await fn();
    revalidatePath("/kb");
    return { ok: true, message: message || undefined };
  } catch (e) {
    unstable_rethrow(e);
    console.error(e);
    return { error: e instanceof Error ? e.message : "Gagal." };
  }
}

export async function draftLessonsAction(_?: Result, _f?: FormData): Promise<Result> {
  return run(async () => {
    const me = await requireMember();
    await requireCan(me, "kb", "edit");
    const r = await draftLessons(me, 8);
    if (r.error && !r.drafted) throw new Error(r.error);
    await audit(me, "draf pelajaran AI", "kb", "repository", `${r.drafted} draf`);
    return `${r.drafted} draf pelajaran dibuat${r.left ? `; masih ada dokumen lain, klik lagi untuk melanjutkan` : ""}${r.error ? ` (berhenti: ${r.error})` : ""}`;
  });
}

/** Publish (optionally with an edited lesson) or dismiss an AI draft. */
export async function reviewDraftAction(_: Result, f: FormData): Promise<Result> {
  return run(async () => {
    const me = await requireMember();
    await requireCan(me, "kb", "approve");
    const id = Number(f.get("id"));
    const status = String(f.get("status")) === "dismissed" ? "dismissed" : "published";
    const lesson = String(f.get("lesson") ?? "").trim();
    const d = await one<{ title: string }>(`select title from kb_drafts where id = $1`, [id]);
    if (!d) throw new Error("Draf tidak ditemukan.");
    if (/\b(bapak|ibu|sdr\.?|saudara)\s+[A-Z]/.test(lesson)) throw new Error("Jangan cantumkan nama orang — tulis fungsi/jabatan saja.");
    await query(`update kb_drafts set status = $2, lesson = coalesce(nullif($3, ''), lesson), reviewed_by = $4, reviewed_at = now() where id = $1`, [id, status, lesson, me.name]);
    await audit(me, status === "published" ? "terbitkan pelajaran AI" : "abaikan draf AI", "kb", String(id), d.title);
    return status === "published" ? "Pelajaran diterbitkan di Knowledge Base" : "Draf diabaikan";
  });
}

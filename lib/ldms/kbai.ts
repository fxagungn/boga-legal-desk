// Knowledge Base learns from the Repository: Claude reads each Legal Opinion, NCP and case file set and drafts a lesson
// (summary, key points, lesson). Drafts wait for the Legal team: published drafts show as the lesson of that document.
import { query } from "../db";
import { aiJson, aiReady } from "../ai";
import type { Member } from "../repo";

export interface KbDraft {
  id: number; source: "library" | "case"; source_code: string; title: string; summary: string | null; key_points: string | null; lesson: string | null;
  status: "draft" | "published" | "dismissed"; model: string | null; created_at: string; reviewed_by: string | null;
}

export const listDrafts = () => query<KbDraft>(`select id, source, source_code, title, summary, key_points, lesson, status, model, created_at, reviewed_by from kb_drafts`);

const SYSTEM = `Anda analis Knowledge Base tim Legal Boga Group (F&B multi-brand di Indonesia).
Dari dokumen yang diberikan, susun bahan belajar untuk tim Legal dan bisnis.
Aturan: jangan menyebut nama orang (karyawan, konsumen, pelapor); pakai jabatan atau peran. Jangan menambah fakta yang tidak ada di dokumen.
Balas HANYA JSON: {"ringkasan":"2-3 kalimat","poin":["maks 5 poin penting"],"pelajaran":"1-3 kalimat: apa yang harus dilakukan ke depan, sebagai tindakan"}`;

interface Src { source: "library" | "case"; code: string; title: string; text: string }

async function pending(limit: number): Promise<Src[]> {
  const lib = await query<{ code: string; kind: string; title: string; core: string | null; key_points: string | null; outcome: string | null; parties: string | null; policy_ref: string | null; updates: string | null }>(
    `select l.code, l.kind, l.title, l.core, l.key_points, l.outcome, l.parties, l.policy_ref,
       (select string_agg(coalesce(period,'') || ': ' || body, E'\\n' order by created_at) from library_updates x where x.library_id = l.id) as updates
     from library l where not l.is_demo and not exists (select 1 from kb_drafts d where d.source = 'library' and d.source_code = l.code)
     order by l.created_at desc limit $1`, [limit]);
  const cases = await query<{ code: string; title: string; category: string; chronology: string | null; root_cause: string | null; decision: string | null; outcome: string | null; docs: string | null; steps: string | null }>(
    `select c.code, c.title, c.category, c.chronology, c.root_cause, c.decision, c.outcome,
       (select string_agg(d.kind || ': ' || d.label, E'\\n' order by d.doc_date nulls last) from case_docs d where d.case_id = c.id) as docs,
       (select string_agg(coalesce(s.step_date::text,'') || ' ' || s.stage || ' — ' || s.action, E'\\n' order by s.step_date) from case_steps s where s.case_id = c.id) as steps
     from cases c where not c.is_demo and exists (select 1 from case_docs d where d.case_id = c.id)
       and not exists (select 1 from kb_drafts k where k.source = 'case' and k.source_code = c.code)
     order by c.reported_date desc nulls last limit $1`, [Math.max(0, limit - lib.length)]);
  const j = (parts: [string, string | null][]) => parts.filter(([, v]) => v).map(([k, v]) => `${k}:\n${v}`).join("\n\n");
  return [
    ...lib.map((l) => ({ source: "library" as const, code: l.code, title: l.title,
      text: j([["Jenis", l.kind], ["Judul", l.title], ["Pihak/Pemohon", l.parties], ["Kebijakan", l.policy_ref], ["Isi", l.core], ["Poin", l.key_points], ["Hasil", l.outcome], ["Update", l.updates]]) })),
    ...cases.map((c) => ({ source: "case" as const, code: c.code, title: c.title,
      text: j([["Case", `${c.title} (${c.category})`], ["Kronologi", c.chronology], ["Root cause", c.root_cause], ["Alur penanganan", c.steps], ["Berkas", c.docs], ["Keputusan", c.decision], ["Hasil", c.outcome]]) })),
  ];
}

/** Draft lessons for up to `limit` Repository items that have none yet. Returns how many were drafted. */
export async function draftLessons(me: Pick<Member, "id" | "name"> | null, limit = 8): Promise<{ drafted: number; left: number; error?: string }> {
  const ready = await aiReady();
  if (!ready.ok) return { drafted: 0, left: 0, error: ready.reason };
  const items = await pending(limit);
  let drafted = 0;
  for (const it of items) {
    try {
      const { data } = await aiJson<{ ringkasan?: string; poin?: string[]; pelajaran?: string }>(me, "kb_draft", SYSTEM, it.text.slice(0, 18_000), 1500);
      await query(
        `insert into kb_drafts (source, source_code, title, summary, key_points, lesson, model) values ($1,$2,$3,$4,$5,$6,$7)
         on conflict (source, source_code) do nothing`,
        [it.source, it.code, it.title, data.ringkasan ?? null, (data.poin ?? []).join("\n") || null, data.pelajaran ?? null, ready.model]);
      drafted++;
    } catch (e) {
      return { drafted, left: items.length - drafted, error: e instanceof Error ? e.message : String(e) };
    }
  }
  const left = (await pending(1)).length;
  return { drafted, left };
}

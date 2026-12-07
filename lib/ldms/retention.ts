// Attachment retention. Permit and inspection attachments are kept 3 years from upload. Agreement attachments
// (MLA, ULA/SULA, PKS/NDA/KOL) are kept until the agreement ends plus 3 years; Repository files (Legal Opinion, NCP …)
// are not removed automatically. The records the Legal team typed in always stay.
import { query } from "../db";

export const FILE_RETENTION_YEARS = 3;

export async function purgeOldFiles(actor = "Sistem") {
  const y = `interval '${FILE_RETENTION_YEARS} years'`;
  const rows = await query<{ entity: string; entity_id: number; filename: string }>(
    `delete from files f where
       (f.entity in ('permit', 'inspection') and f.created_at < now() - ${y})
       or (f.entity = 'agreement' and exists (
             select 1 from agreements a where a.id = f.entity_id and a.end_date is not null and a.end_date < (now() - ${y})::date))
     returning entity, entity_id, filename`,
  );
  for (const r of rows) {
    await query(`insert into audit_log (actor, action, entity, entity_id, detail) values ($1,'hapus file (retensi)',$2,$3,$4)`,
      [actor, r.entity, String(r.entity_id), r.filename]);
  }
  return { deleted: rows.length };
}

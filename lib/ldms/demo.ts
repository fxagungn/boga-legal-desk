// Demo data cleanup. Demo rows carry is_demo = true and were written by the seed as "Data contoh".
// A demo row someone has since worked on (edited, renewed, added a real note, file, step or update, or linked a real
// agreement to) may now hold real data, so the cleanup keeps it and lists it for review instead of deleting it.

type Q = { query: (text: string, params?: unknown[]) => Promise<unknown[]> };

const SEED = "Data contoh";

/** Demo tables that can be worked on, with the SQL that decides a row was touched by a real user. */
const TABLES = [
  { entity: "permit", table: "permits", label: "Perizinan", title: `(select t.name || ' · ' || coalesce(u.name, '') from permit_types t, units u where t.id = x.permit_type_id and u.id = x.unit_id)`,
    extra: [`exists (select 1 from permit_periods pp where pp.permit_id = x.id)`] },
  { entity: "agreement", table: "agreements", label: "Perjanjian", title: "x.title",
    extra: [`exists (select 1 from agreements c where c.parent_id = x.id and not c.is_demo)`] },
  { entity: "inspection", table: "inspections", label: "Pemeriksaan", title: "x.agency", extra: [] },
  { entity: "library", table: "library", label: "Repository", title: "x.title",
    extra: [`exists (select 1 from library_updates lu where lu.library_id = x.id and lu.by_name <> '${SEED}')`] },
  { entity: "case", table: "cases", label: "Case", title: "x.title",
    extra: [`exists (select 1 from case_steps s where s.case_id = x.id and s.by_name is distinct from '${SEED}')`,
      `exists (select 1 from case_docs d where d.case_id = x.id and d.by_name is distinct from '${SEED}')`] },
] as const;

function touchedSql(t: (typeof TABLES)[number]) {
  return [
    `x.updated_by is distinct from '${SEED}'`,
    `exists (select 1 from notes n where n.entity = '${t.entity}' and n.entity_id = x.id and n.body not like '[Contoh]%')`,
    `exists (select 1 from files f where f.entity = '${t.entity}' and f.entity_id = x.id)`,
    ...t.extra,
  ].join(" or ");
}

export interface DemoReport {
  groups: { entity: string; label: string; untouched: number; touched: number }[];
  touched: { entity: string; label: string; id: number; code: string; title: string | null; updatedBy: string | null }[];
  other: number; // standalone KB / SIGAP / punishment demo rows
  untouched: number;
}

export async function demoReport(q: Q): Promise<DemoReport> {
  const groups: DemoReport["groups"] = [];
  const touched: DemoReport["touched"] = [];
  for (const t of TABLES) {
    const rows = (await q.query(
      `select x.id, x.code, ${t.title} as title, x.updated_by, (${touchedSql(t)}) as touched from ${t.table} x where x.is_demo order by x.code`,
    )) as { id: number; code: string; title: string | null; updated_by: string | null; touched: boolean }[];
    const tc = rows.filter((r) => r.touched);
    groups.push({ entity: t.entity, label: t.label, untouched: rows.length - tc.length, touched: tc.length });
    for (const r of tc) touched.push({ entity: t.entity, label: t.label, id: r.id, code: r.code, title: r.title, updatedBy: r.updated_by });
  }
  const o = (await q.query(
    `select ((select count(*) from kb_cases where is_demo and case_id is null) + (select count(*) from sigap_results where is_demo) + (select count(*) from punishments where is_demo))::int as n`,
  )) as { n: number }[];
  return { groups, touched, other: o[0].n, untouched: groups.reduce((s, g) => s + g.untouched, 0) + o[0].n };
}

/** Delete demo rows nobody has worked on. Touched demo rows stay. Returns the number of records removed. */
export async function deleteUntouchedDemo(q: Q, only?: string): Promise<number> {
  let n = 0;
  // Stop the seeds from ever recreating demo data.
  if (!only) await q.query(`insert into app_settings (key, value) values ('demo_removed', 'true'::jsonb) on conflict (key) do update set value = excluded.value`);
  for (const t of TABLES) {
    if (only && t.entity !== only) continue;
    const ids = ((await q.query(`select x.id from ${t.table} x where x.is_demo and not (${touchedSql(t)})`)) as { id: number }[]).map((r) => r.id);
    if (!ids.length) continue;
    for (const side of ["notes", "files", "reminders"]) await q.query(`delete from ${side} where entity = $1 and entity_id = any($2::int[])`, [t.entity, ids]);
    await q.query(`delete from audit_log where entity = $1 and entity_id = any($2::text[])`, [t.entity, ids.map(String)]);
    if (t.table === "cases") await q.query(`delete from kb_cases where case_id = any($1::int[])`, [ids]);
    if (t.table === "agreements") await q.query(`update agreements set parent_id = null where parent_id = any($1::int[])`, [ids]);
    const del = (await q.query(`delete from ${t.table} where id = any($1::int[]) returning id`, [ids])) as unknown[];
    n += del.length;
  }
  if (only) return n;
  const kb = (await q.query(`delete from kb_cases where is_demo and case_id is null returning id`)) as unknown[];
  const sg = (await q.query(`delete from sigap_results where is_demo returning id`)) as unknown[];
  const pu = (await q.query(`delete from punishments where is_demo returning id`)) as unknown[];
  return n + kb.length + sg.length + pu.length;
}

/** Keep a touched demo row as real data: it loses the CONTOH label and is never removed by the cleanup. */
export async function keepAsReal(q: Q, entity: string, id: number) {
  const t = TABLES.find((x) => x.entity === entity);
  if (!t) throw new Error("Jenis data tidak dikenal");
  await q.query(`update ${t.table} set is_demo = false where id = $1 and is_demo`, [id]);
  if (t.table === "cases") await q.query(`update kb_cases set is_demo = false where case_id = $1`, [id]);
}

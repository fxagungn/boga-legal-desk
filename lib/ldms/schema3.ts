// Schema v11: Data Record › Cases (+ handling steps & documents), SIGAP results, the employee cache that powers
// grade cohorts, and KB entries sourced from Cases / SIGAP. Idempotent, safe on a v10 database.
export const LDMS_MIGRATION_V11 = [
  // Non-Legal employees log in as role "viewer"; what they see comes from the cohorts in Admin Console.
  `alter table team_members drop constraint if exists team_members_role_check`,
  `alter table team_members add constraint team_members_role_check check (role in ('staff','supervisor','manager','agm','cpo','admin','viewer'))`,
  `alter table team_members add column if not exists grade text`,
  `alter table team_members add column if not exists dept text`,
  `alter table team_members add column if not exists division text`,

  // Every employee in the HR sheet (no birth dates: those are read from the sheet only at first login).
  `create table if not exists employees (
    nik text primary key,
    name text not null,
    title text,
    grade text,
    dept text,
    division text,
    email text,
    active boolean not null default true,
    synced_at timestamptz not null default now()
  )`,
  `create index if not exists employees_grade_idx on employees(grade)`,

  `create table if not exists cases (
    id serial primary key,
    code text unique not null,
    category text not null,
    title text not null,
    unit_id int references units(id) on delete set null,
    incident_date date,
    reported_date date,
    reporter text,
    counterparty text,
    forum text,
    risk text not null default 'Sedang' check (risk in ('Rendah','Sedang','Tinggi')),
    exposure numeric,
    chronology text,
    root_cause_cat text,
    root_cause text,
    pic_id int references team_members(id) on delete set null,
    external_counsel text,
    status text not null default 'baru' check (status in ('baru','investigasi','proses','selesai')),
    decision text,
    outcome text,
    settlement numeric,
    closed_at date,
    lesson text,
    preventive text,
    kb_code text,
    is_demo boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    updated_by text
  )`,
  `create index if not exists cases_status_idx on cases(status, category)`,

  // Handling flow: who handled the case, at which stage, what they did.
  `create table if not exists case_steps (
    id serial primary key,
    case_id int not null references cases(id) on delete cascade,
    step_date date not null,
    stage text not null,
    handler text not null,
    action text not null,
    by_name text,
    created_at timestamptz not null default now()
  )`,
  `create index if not exists case_steps_case_idx on case_steps(case_id, step_date)`,

  // Case files (Berita Acara, bukti, putusan, kesepakatan) — these feed Repository › Berkas Case.
  `create table if not exists case_docs (
    id serial primary key,
    case_id int not null references cases(id) on delete cascade,
    kind text not null,
    label text not null,
    url text,
    doc_date date,
    by_name text,
    created_at timestamptz not null default now()
  )`,

  // SIGAP output (the SIGAP system is embedded; its results land here and feed the Knowledge Base).
  `create table if not exists sigap_results (
    id serial primary key,
    code text unique not null,
    ref text,
    result_date date not null,
    unit_id int references units(id) on delete set null,
    category text,
    violation text not null,
    decision text,
    root_cause text,
    lesson text,
    kb_code text,
    is_demo boolean not null default false,
    created_at timestamptz not null default now(),
    updated_by text
  )`,

  // Knowledge Base entries now come from Cases, SIGAP or the Google Doc.
  `alter table kb_cases drop constraint if exists kb_cases_source_check`,
  `alter table kb_cases add column if not exists root_cause text`,
  `alter table kb_cases add column if not exists outcome text`,
  `alter table kb_cases add column if not exists lesson text`,
  `alter table kb_cases add column if not exists case_id int references cases(id) on delete cascade`,
  `alter table kb_cases add column if not exists sigap_id int references sigap_results(id) on delete cascade`,

  // Repository holds Legal Opinions and other memos; PKS/PSM/License live in Data Record now.
  `alter table library drop constraint if exists library_kind_check`,
];

// v12: Reklame renewal threshold 60 days (2 months before expiry); attachments older than 3 years are removed.
export const LDMS_MIGRATION_V12 = [
  `create index if not exists files_created_idx on files(created_at)`,
  // The one-time data changes of v12 (Reklame H-60) now run through LDMS_ONCE, so a later version bump does not repeat them.
];

// v13: NCP + update threads in Repository, per-account module checklist, SIGAP moved out of LDMS (portal link only).
export const LDMS_MIGRATION_V13 = [
  `alter table team_members add column if not exists perms jsonb`,
  `alter table library add column if not exists policy_ref text`,
  `alter table library add column if not exists requester text`,
  `alter table library add column if not exists valid_from date`,
  `alter table library add column if not exists valid_to date`,
  `alter table library add column if not exists status text`,
  `alter table library add column if not exists created_by text`,
  `alter table library add column if not exists updated_at timestamptz`,
  `update library set created_by = updated_by where created_by is null`,
  `create table if not exists library_updates (
    id serial primary key,
    library_id int not null references library(id) on delete cascade,
    period text,
    body text not null,
    new_status text,
    by_id int references team_members(id) on delete set null,
    by_name text not null,
    created_at timestamptz not null default now()
  )`,
  `create index if not exists library_updates_doc_idx on library_updates(library_id, created_at desc)`,
  // SIGAP demo rows (and the KB entries made from them) go; real SIGAP rows stay in the table, hidden.
  `delete from sigap_results where is_demo`,
];

// v14: ULA/SULA and PKS/NDA/KOL categories, "any fee" on MLA/ULA, import bookkeeping.
export const LDMS_MIGRATION_V14 = [
  `alter table agreements add column if not exists category text`,
  `update agreements set category = kind where category is null`,
  `alter table agreements add column if not exists other_fee numeric`,
  `alter table agreements add column if not exists other_fee_note text`,
  `alter table agreements add column if not exists import_key text`,
  `create unique index if not exists agreements_import_key_idx on agreements(import_key) where import_key is not null`,
  `alter table library add column if not exists import_key text`,
  `create unique index if not exists library_import_key_idx on library(import_key) where import_key is not null`,
  `alter table files add column if not exists import_key text`,
  `create unique index if not exists files_import_key_idx on files(import_key) where import_key is not null`,
];

// v15: compliance per outlet (document types counted, N/A marks per outlet).
export const LDMS_MIGRATION_V15 = [
  `alter table permit_types add column if not exists in_compliance boolean not null default true`,
  `create table if not exists permit_na (
    unit_id int not null references units(id) on delete cascade,
    permit_type_id int not null references permit_types(id) on delete cascade,
    note text,
    by_name text not null,
    created_at timestamptz not null default now(),
    primary key (unit_id, permit_type_id)
  )`,
];

// v17: documents kept in Google Drive are linked, not copied (files.url, no bytes).
export const LDMS_MIGRATION_V17 = [
  `alter table files add column if not exists url text`,
];

// v16: Tracker Perizinan Outlet — 20 document types per outlet (12 main + 8 prerequisite sub-permits), On Hold marks,
// permit remarks, and the Critical case risk level.
export const LDMS_MIGRATION_V16 = [
  `alter table permit_types add column if not exists tracker_no text`,
  `alter table permit_types add column if not exists parent_id int references permit_types(id) on delete set null`,
  `alter table permit_types add column if not exists prereq_days int`,
  `alter table permit_types add column if not exists prereq_seq boolean not null default false`,
  `alter table permit_na add column if not exists kind text not null default 'na'`,
  `alter table permit_na drop constraint if exists permit_na_kind_check`,
  `alter table permit_na add constraint permit_na_kind_check check (kind in ('na','hold'))`,
  `alter table permits add column if not exists remark text`,
  `alter table cases drop constraint if exists cases_risk_check`,
  `alter table cases add constraint cases_risk_check check (risk in ('Rendah','Sedang','Tinggi','Critical'))`,
  // Notes per outlet document (any status): the Legal team's running remarks, e.g. why a permit is On Hold.
  `create table if not exists doc_notes (
    id serial primary key,
    unit_id int not null references units(id) on delete cascade,
    permit_type_id int not null references permit_types(id) on delete cascade,
    body text not null,
    status text,
    by_name text not null,
    created_at timestamptz not null default now()
  )`,
  `create index if not exists doc_notes_cell_idx on doc_notes(unit_id, permit_type_id, created_at desc)`,
  // One compliance snapshot per day: the trend management sees on the Dashboard.
  `create table if not exists compliance_snapshots (
    day date primary key,
    pct numeric not null,
    comply int not null,
    total int not null,
    units int not null,
    counts jsonb not null,
    brands jsonb not null,
    created_at timestamptz not null default now()
  )`,
  // AI-drafted lessons from Repository documents (Legal Opinion, NCP, case files), reviewed by the Legal team.
  `create table if not exists kb_drafts (
    id serial primary key,
    source text not null,
    source_code text not null,
    title text not null,
    summary text,
    key_points text,
    lesson text,
    status text not null default 'draft' check (status in ('draft','published','dismissed')),
    model text,
    created_at timestamptz not null default now(),
    reviewed_by text,
    reviewed_at timestamptz,
    unique (source, source_code)
  )`,
];

/**
 * Data changes that must run exactly once (guarded by an app_settings key), unlike the schema statements above,
 * which re-run on every version bump and therefore must stay idempotent and must not overwrite edits made in the app.
 */
export const LDMS_ONCE: { key: string; sql: string[] }[] = [
  { key: "once_rkl_60", sql: [`update permit_types set lead_days = 60 where code = 'RKL'`] },
  // Brands that hold a principal licence (MLA/ULA) in the CORPORATE documents.
  // Document types the Legal team named for the compliance dashboard (SLHS, Domisili, NPPBKC).
  { key: "once_compliance_types_v15", sql: [
    `insert into permit_types (code, name, kind, scope, lead_days, validity_years, agency, sort) values
       ('DOM', 'Surat Keterangan Domisili Usaha', 'renewal', 'outlet', 30, null, 'Kelurahan / PTSP setempat', (select coalesce(max(sort),0)+1 from permit_types)),
       ('NPPBKC', 'NPPBKC (Barang Kena Cukai)', 'renewal', 'outlet', 30, null, 'DJBC — Bea Cukai', (select coalesce(max(sort),0)+2 from permit_types))
     on conflict (code) do nothing`,
    `update permit_types set name = 'SLHS — Sertifikat Laik Higiene Sanitasi' where code = 'SLS' and name = 'Sertifikat Laik Sehat'`,
  ] },
  // Tracker Perizinan Outlet (Dec 2026): only the tracker's 20 document types count for outlets. Outlet types outside the
  // tracker are removed with their records; Central Kitchen / Head Office types stay but are not counted yet.
  { key: "once_tracker_cleanup_v16", sql: [
    `delete from notes where entity = 'permit' and entity_id in (select p.id from permits p join permit_types t on t.id = p.permit_type_id where t.code in ('DOM','HLL','MB','GST','LIS','LFT'))`,
    `delete from files where entity = 'permit' and entity_id in (select p.id from permits p join permit_types t on t.id = p.permit_type_id where t.code in ('DOM','HLL','MB','GST','LIS','LFT'))`,
    `delete from reminders where entity = 'permit' and entity_id in (select p.id from permits p join permit_types t on t.id = p.permit_type_id where t.code in ('DOM','HLL','MB','GST','LIS','LFT'))`,
    `delete from permits where permit_type_id in (select id from permit_types where code in ('DOM','HLL','MB','GST','LIS','LFT'))`,
    `delete from permit_types where code in ('DOM','HLL','MB','GST','LIS','LFT')`,
    `update permit_types set in_compliance = false where scope <> 'outlet'`,
    // Crepes O'Butter is no longer tracked: remove its outlets where nothing else points at them, close the rest.
    `delete from permit_na where unit_id in (select u.id from units u join brands b on b.id = u.brand_id where b.name ilike 'crepes o%butter')`,
    `delete from units u using brands b where b.id = u.brand_id and b.name ilike 'crepes o%butter'
       and not exists (select 1 from permits p where p.unit_id = u.id) and not exists (select 1 from agreements a where a.unit_id = u.id)
       and not exists (select 1 from inspections i where i.unit_id = u.id) and not exists (select 1 from cases c where c.unit_id = u.id)`,
    `update units set status = 'tutup' where brand_id in (select id from brands where name ilike 'crepes o%butter')`,
    `update brands set active = false where name ilike 'crepes o%butter'`,
    `delete from brands b where b.name ilike 'crepes o%butter' and not exists (select 1 from units u where u.brand_id = b.id)
       and not exists (select 1 from agreements a where a.brand_id = b.id)`,
  ] },
  // After the tracker import (Dec 2026) every permit on record is real. Remove the remaining sample permits and the sample
  // leftovers on records the import took over: generated numbers, renewal progress, sample somasi and notes.
  { key: "once_demo_permits_cleanup_v17", sql: [
    `delete from notes where entity = 'permit' and (body like '[Contoh]%' or entity_id in (select id from permits where is_demo))`,
    `delete from files where entity = 'permit' and entity_id in (select id from permits where is_demo)`,
    `delete from reminders where entity = 'permit' and entity_id in (select id from permits where is_demo)`,
    `delete from permits where is_demo`,
    `update permits set requires_ack = false, somasi_text = null, somasi_at = null, somasi_by = null, ack_by = null, ack_at = null, ack_via = null
     where somasi_text in ('Somasi I — pengelola mal: signage tanpa izin reklame berlaku, diminta diturunkan dalam 7 hari.',
       'Teguran tertulis Dinas Kesehatan: Sertifikat Laik Sehat belum diperpanjang saat sidak.')`,
    `update permits p set number = null, renewal_status = 'belum', renewal_eta = null where p.number ~ '^[A-Z0-9]+/[A-Z0-9]+/[0-9]{4}/[0-9]{3}$' and split_part(p.number, '/', 2) = (select u.code from units u where u.id = p.unit_id) and split_part(p.number, '/', 1) = (select t.code from permit_types t where t.id = p.permit_type_id)`,
  ] },
  { key: "once_principal_brands_v14", sql: [`update brands set has_principal = true where name in ('Pepper Lunch', 'Hikiniku to Come', 'Kintan Buffet')`] },
];

import Link from "next/link";
import { ExternalLink, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { pageGuard } from "@/lib/guard";
import { getFlows } from "@/lib/flows";
import { listKb, listLibrary, type KbCase, type LibraryRow } from "@/lib/ldms/history";
import { listDrafts, type KbDraft } from "@/lib/ldms/kbai";
import { draftLessonsAction, reviewDraftAction } from "@/app/kb-actions";
import { aiKeySet } from "@/lib/ai";
import { CASE_STATUS, getCaseConfig, listCaseDocs, listCases, type CaseDocRow } from "@/lib/ldms/cases";
import { money } from "@/lib/format";
import { formatDate } from "@/lib/time";
import { cx } from "@/components/ui";
import { ActionButton, ActionDialog } from "@/components/actions";
import { DemoBadge, Drawer, Fact, SectionTitle } from "@/components/ldms/bits";
import { saveKbCaseAction, syncKbAction } from "@/app/ldms-actions";

export const dynamic = "force-dynamic";

const SOURCE: Record<string, string> = { case: "Case", sigap: "SIGAP (arsip)", docs: "Google Docs", app: "Manual", demo: "Contoh", lo: "Legal Opinion", ncp: "NCP", berkas: "Berkas Case" };

/** One row of the Knowledge Base analysis: a case (open or closed) or a lesson entered without a case. */
interface Item {
  key: string; code: string; title: string; date: string | null; brand: string | null; unit: string | null; category: string | null;
  rootCause: string | null; outcome: string | null; forum: string | null; risk: string | null; pic: string | null; exposure: number;
  status: "aktif" | "selesai" | "pelajaran" | "repo"; kbCode: string | null; caseCode: string | null; lesson: string | null; source: string; isDemo: boolean;
  /** Where the row opens (Repository documents and case files open their own page). */
  link: string | null;
  draft: KbDraft | null;
}

type SP = {
  q?: string; p?: string; from?: string; to?: string; brand?: string; unit?: string; cat?: string; rc?: string; out?: string;
  forum?: string; risk?: string; pic?: string; st?: string; src?: string; sort?: string; d?: string; r?: string;
};
const FILTERS: { key: keyof SP; label: string; field: keyof Item }[] = [
  { key: "brand", label: "Brand", field: "brand" }, { key: "unit", label: "Outlet", field: "unit" }, { key: "cat", label: "Kategori", field: "category" },
  { key: "rc", label: "Root cause", field: "rootCause" }, { key: "out", label: "Hasil", field: "outcome" }, { key: "forum", label: "Forum", field: "forum" },
  { key: "risk", label: "Risiko", field: "risk" }, { key: "pic", label: "PIC Legal", field: "pic" },
];
const PERIODS: Record<string, string> = { "30": "30 hari terakhir", "90": "90 hari terakhir", q: "Kuartal ini", ytd: "Tahun ini", "12m": "12 bulan terakhir", ly: "Tahun lalu", custom: "Rentang tanggal…" };

/** Date range for a period preset, in WIB. */
function range(sp: SP): { from: string | null; to: string | null } {
  const now = new Date(Date.now() + 7 * 3600_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  const back = (days: number) => iso(new Date(now.getTime() - days * 86400_000));
  switch (sp.p) {
    case "30": return { from: back(30), to: null };
    case "90": return { from: back(90), to: null };
    case "q": return { from: iso(new Date(Date.UTC(y, m - (m % 3), 1))), to: null };
    case "ytd": return { from: `${y}-01-01`, to: null };
    case "12m": return { from: iso(new Date(Date.UTC(y, m - 11, 1))), to: null };
    case "ly": return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case "custom": return { from: sp.from || null, to: sp.to || null };
    default: return { from: null, to: null };
  }
}

const rootCat = (s: string | null) => (s ? s.split(" — ")[0].trim() || null : null);

function countBy(items: Item[], field: keyof Item) {
  const m = new Map<string, number>();
  for (const it of items) { const v = it[field]; if (typeof v === "string" && v) m.set(v, (m.get(v) ?? 0) + 1); }
  return [...m.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const { can } = await pageGuard("kb");
  const sp = await searchParams;
  const caseOk = can("cases");
  const libOk = can("library");
  const [kb, flows, cfg, cases, library, caseDocs, drafts] = await Promise.all([
    listKb(), getFlows(), getCaseConfig(), caseOk ? listCases() : Promise.resolve([]),
    libOk ? listLibrary() : Promise.resolve([] as LibraryRow[]), libOk ? listCaseDocs() : Promise.resolve([] as CaseDocRow[]), libOk ? listDrafts() : Promise.resolve([] as KbDraft[]),
  ]);
  const draftOf = (source: "library" | "case", code: string) => drafts.find((d) => d.source === source && d.source_code === code && d.status !== "dismissed") ?? null;
  const published = (d: KbDraft | null) => (d?.status === "published" ? d.lesson : null);

  // Cases are the source of truth for whoever may read them; lessons without a case (manual, Google Docs, SIGAP archive) are added.
  const items: Item[] = [
    ...cases.map((c): Item => ({
      key: `c${c.id}`, code: c.code, title: c.title, date: c.incident_date ?? c.reported_date, brand: c.brand, unit: c.unit_name, category: c.category,
      rootCause: c.root_cause_cat, outcome: c.outcome, forum: c.forum, risk: c.risk, pic: c.pic_name, exposure: Number(c.exposure ?? 0),
      status: c.status === "selesai" ? "selesai" : "aktif", kbCode: c.kb_code, caseCode: c.code, lesson: c.lesson ?? published(draftOf("case", c.code)), source: "case", isDemo: c.is_demo,
      link: null, draft: libOk ? draftOf("case", c.code) : null,
    })),
    ...kb.filter((k) => !caseOk || !k.case_code).map((k): Item => ({
      key: `k${k.id}`, code: k.code, title: k.title, date: k.case_date, brand: k.brand, unit: k.unit_label, category: k.category,
      rootCause: rootCat(k.root_cause), outcome: k.outcome, forum: k.location, risk: null, pic: null, exposure: 0,
      status: k.case_code ? "selesai" : "pelajaran", kbCode: k.code, caseCode: k.case_code, lesson: k.lesson ?? k.summary, source: k.source, isDemo: k.is_demo,
      link: null, draft: null,
    })),
    // Repository: Legal Opinion & NCP, and the case files (Berkas Case).
    ...library.filter((l) => l.kind === "Legal Opinion" || l.kind === "NCP").map((l): Item => {
      const draft = draftOf("library", l.code);
      return {
        key: `l${l.id}`, code: l.code, title: l.title, date: l.doc_date, brand: null, unit: null, category: l.kind, rootCause: null, outcome: l.status ?? l.outcome,
        forum: null, risk: null, pic: null, exposure: 0, status: "repo", kbCode: null, caseCode: null, lesson: published(draft) ?? l.key_points ?? l.core,
        source: l.kind === "NCP" ? "ncp" : "lo", isDemo: l.is_demo, link: `/repository?d=${l.code}`, draft,
      };
    }),
    ...caseDocs.map((d): Item => ({
      key: `b${d.id}`, code: d.case_code, title: d.label, date: d.doc_date, brand: null, unit: null, category: d.kind, rootCause: null, outcome: null,
      forum: null, risk: null, pic: null, exposure: 0, status: "repo", kbCode: null, caseCode: d.case_code, lesson: `${d.case_code} · ${d.case_title}`,
      source: "berkas", isDemo: d.is_demo, link: `/repository/case?q=${encodeURIComponent(d.case_code)}`, draft: null,
    })),
  ];

  const { from, to } = range(sp);
  const q = (sp.q ?? "").toLowerCase();
  const rows = items.filter((it) =>
    (!from || (it.date ?? "") >= from) && (!to || (it.date ?? "9999") <= to) &&
    FILTERS.every((f) => !sp[f.key] || it[f.field] === sp[f.key]) &&
    (!sp.st || it.status === sp.st) && (!sp.src || it.source === sp.src) &&
    (!q || [it.code, it.title, it.brand, it.unit, it.category, it.rootCause, it.outcome, it.lesson].filter(Boolean).join(" ").toLowerCase().includes(q)));
  rows.sort((a, b) =>
    sp.sort === "old" ? (a.date ?? "9999").localeCompare(b.date ?? "9999")
    : sp.sort === "exp" ? b.exposure - a.exposure
    : sp.sort === "title" ? a.title.localeCompare(b.title)
    : (b.date ?? "").localeCompare(a.date ?? ""));

  const sel = sp.d ? kb.find((k) => k.code.toUpperCase() === sp.d!.toUpperCase()) ?? null : null;
  const selItem = sp.r ? items.find((it) => it.key === sp.r) ?? null : null;
  const draftsOpen = drafts.filter((d) => d.status === "draft").length;
  const docUrl = flows.drive.kbDocId ? `https://docs.google.com/document/d/${flows.drive.kbDocId}/edit` : null;
  const href = (patch: Partial<SP>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, v);
    return `/kb${p.size ? `?${p}` : ""}`;
  };

  // Trend: cases per month over the selected period (the last 12 months when no period is chosen).
  const months: string[] = [];
  {
    const end = to ? new Date(`${to}T00:00:00Z`) : new Date(Date.now() + 7 * 3600_000);
    const start = from ? new Date(`${from}T00:00:00Z`) : new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
    for (let d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)); d <= end && months.length < 36; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
  }
  const perMonth = months.map((m) => ({ m, n: rows.filter((r) => r.date?.startsWith(m)).length, open: rows.filter((r) => r.date?.startsWith(m) && r.status === "aktif").length }));
  const maxM = Math.max(1, ...perMonth.map((x) => x.n));
  const exposure = rows.reduce((n, r) => n + r.exposure, 0);
  const options = Object.fromEntries(FILTERS.map((f) => [f.key, countBy(items, f.field).map((x) => x.name).sort((a, b) => a.localeCompare(b))])) as Record<string, string[]>;
  const breakdowns: { key: keyof SP; label: string; field: keyof Item }[] = [
    { key: "brand", label: "Per brand", field: "brand" }, { key: "unit", label: "Outlet terbanyak", field: "unit" },
    { key: "cat", label: "Per kategori", field: "category" }, { key: "rc", label: "Root cause", field: "rootCause" },
    { key: "out", label: "Hasil", field: "outcome" }, ...(caseOk ? [{ key: "pic" as const, label: "PIC Legal", field: "pic" as const }] : []),
    { key: "src", label: "Sumber pembelajaran", field: "source" },
  ];
  const active = [
    ...(sp.p ? [{ k: "p", text: sp.p === "custom" ? `${from ?? "…"} s.d. ${to ?? "…"}` : PERIODS[sp.p] }] : []),
    ...FILTERS.filter((f) => sp[f.key]).map((f) => ({ k: f.key, text: `${f.label}: ${sp[f.key]}` })),
    ...(sp.st ? [{ k: "st", text: `Status: ${sp.st}` }] : []),
    ...(sp.src ? [{ k: "src", text: `Sumber: ${SOURCE[sp.src] ?? sp.src}` }] : []),
    ...(sp.q ? [{ k: "q", text: `“${sp.q}”` }] : []),
  ];
  const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "short", year: "2-digit", timeZone: "UTC" });

  return (
    <div className="space-y-5">
      <section className="card p-4">
        <form method="get" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <div className="sm:col-span-2"><label className="label" htmlFor="kq">Cari</label><input id="kq" name="q" defaultValue={sp.q} placeholder="Judul, pelajaran, outlet…" className="input h-9" /></div>
          <div><label className="label" htmlFor="kp">Periode kejadian</label>
            <select id="kp" name="p" defaultValue={sp.p ?? ""} className="input h-9"><option value="">Semua waktu</option>{Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label className="label" htmlFor="kf">Dari</label><input id="kf" name="from" type="date" defaultValue={sp.from} className="input h-9" /></div>
          <div><label className="label" htmlFor="kt">Sampai</label><input id="kt" name="to" type="date" defaultValue={sp.to} className="input h-9" /></div>
          <div><label className="label" htmlFor="kso">Urutkan</label>
            <select id="kso" name="sort" defaultValue={sp.sort ?? ""} className="input h-9"><option value="">Terbaru</option><option value="old">Terlama</option>{caseOk && <option value="exp">Eksposur terbesar</option>}<option value="title">Judul A–Z</option></select></div>
          {FILTERS.filter((f) => options[f.key].length > 0).map((f) => (
            <div key={f.key}><label className="label" htmlFor={`kf-${f.key}`}>{f.label}</label>
              <select id={`kf-${f.key}`} name={f.key} defaultValue={sp[f.key] ?? ""} className="input h-9"><option value="">Semua</option>{options[f.key].map((o) => <option key={o}>{o}</option>)}</select></div>
          ))}
          <div><label className="label" htmlFor="kst">Status</label>
            <select id="kst" name="st" defaultValue={sp.st ?? ""} className="input h-9"><option value="">Semua</option>{caseOk && <option value="aktif">Case aktif</option>}<option value="selesai">Case selesai</option><option value="pelajaran">Pelajaran tanpa case</option>{libOk && <option value="repo">Dokumen repository</option>}</select></div>
          <div><label className="label" htmlFor="ksr">Sumber</label>
            <select id="ksr" name="src" defaultValue={sp.src ?? ""} className="input h-9"><option value="">Semua</option>{[...new Set(items.map((i) => i.source))].map((x) => <option key={x} value={x}>{SOURCE[x] ?? x}</option>)}</select></div>
          <div className="flex items-end gap-2"><button className="btn btn-primary h-9 flex-1">Terapkan</button>{active.length > 0 && <Link href="/kb" className="btn h-9">Reset</Link>}</div>
        </form>
        {active.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {active.map((a) => (
              <Link key={a.k} href={href(a.k === "p" ? { p: undefined, from: undefined, to: undefined, d: undefined } : { [a.k]: undefined, d: undefined })} scroll={false}
                className="inline-flex items-center gap-1 rounded-full border border-brand-line bg-brand-subtle px-2.5 py-0.5 text-[12px] font-semibold text-brand-deep hover:no-underline">{a.text} <X size={12} /></Link>
            ))}
          </div>
        )}
      </section>

      <section className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
        <Stat label="Item di filter" value={rows.length} sub={caseOk ? `${rows.filter((r) => r.status === "aktif").length} aktif` : undefined} />
        {caseOk ? <Stat label="Eksposur" value={exposure ? money(exposure) : "—"} small /> : <Stat label="Pelajaran" value={rows.filter((r) => r.kbCode).length} />}
        <Stat label="Brand terbanyak" value={countBy(rows, "brand")[0]?.name ?? "—"} sub={countBy(rows, "brand")[0] ? `${countBy(rows, "brand")[0].n} case` : undefined} small />
        <Stat label="Root cause terbanyak" value={countBy(rows, "rootCause")[0]?.name ?? "—"} sub={countBy(rows, "rootCause")[0] ? `${countBy(rows, "rootCause")[0].n} case` : undefined} small />
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[15px] font-extrabold">Per bulan</h2>
          <span className="text-[12px] text-ink-3">Berdasarkan tanggal kejadian{caseOk ? " · bagian gelap = masih aktif" : ""}</span>
        </div>
        <div className="mt-4 flex h-[150px] items-end gap-1.5" role="img" aria-label={perMonth.map((x) => `${monthLabel(x.m)}: ${x.n}`).join(", ")}>
          {perMonth.map((x) => (
            <Link key={x.m} href={href({ p: "custom", from: `${x.m}-01`, to: `${x.m}-${new Date(Date.UTC(Number(x.m.slice(0, 4)), Number(x.m.slice(5, 7)), 0)).getUTCDate()}`, d: undefined })} scroll={false}
              className="group flex h-full min-w-0 flex-1 flex-col items-center gap-1 hover:no-underline" title={`${monthLabel(x.m)}: ${x.n} case`}>
              <span className="flex w-full flex-1 flex-col items-center justify-end gap-1">
                <span className="font-mono text-[10.5px] leading-none text-ink-3 group-hover:text-brand">{x.n || ""}</span>
                <span className="flex w-full max-w-[56px] flex-col justify-end overflow-hidden rounded-t-[4px] bg-[#c9d6f6] group-hover:bg-[#a9bdf0]" style={{ height: `${(x.n / maxM) * 82}%`, minHeight: x.n ? 3 : 0 }}>
                  {x.open > 0 && <span className="block w-full bg-brand" style={{ height: `${(x.open / x.n) * 100}%` }} />}
                </span>
              </span>
              <span className="w-full truncate text-center text-[10px] leading-none text-ink-3">{monthLabel(x.m)}</span>
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {breakdowns.map((b) => {
          const list = countBy(rows, b.field).slice(0, 8);
          const max = Math.max(1, ...list.map((x) => x.n));
          return (
            <section key={b.key} className="card p-5">
              <h2 className="text-[14px] font-extrabold">{b.label}</h2>
              <ul className="mt-3 space-y-2">
                {list.map((x) => (
                  <li key={x.name}>
                    <Link href={href({ [b.key]: sp[b.key] === x.name ? undefined : x.name, d: undefined })} scroll={false} className={cx("group block rounded-md px-1 py-0.5 text-[12.5px] hover:no-underline", sp[b.key] === x.name && "bg-brand-subtle")}>
                      <div className="flex justify-between gap-2"><span className="truncate text-ink group-hover:text-brand">{b.key === "src" ? SOURCE[x.name] ?? x.name : x.name}</span><span className="font-mono text-ink-2">{x.n}</span></div>
                      <div className="mt-1 h-[5px] overflow-hidden rounded-full bg-mute-bg"><div className="h-full rounded-full bg-brand" style={{ width: `${(x.n / max) * 100}%` }} /></div>
                    </Link>
                  </li>
                ))}
                {list.length === 0 && <li className="text-[13px] text-ink-3">Tidak ada data.</li>}
              </ul>
            </section>
          );
        })}
      </div>

      <section className="card overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 px-5 py-3.5">
          <h2 className="mr-auto text-[15px] font-extrabold">Case, pelajaran &amp; repository <span className="font-mono text-[12px] font-normal text-ink-3">{rows.length}</span></h2>
          {libOk && can("kb", "edit") && (
            <ActionButton action={draftLessonsAction} id={0} className="btn btn-sm" pending="AI membaca dokumen…">
              <Sparkles size={14} /> Rangkum dengan AI{draftsOpen ? ` · ${draftsOpen} draf menunggu` : ""}
            </ActionButton>
          )}
          {docUrl && <a href={docUrl} target="_blank" rel="noreferrer" className="btn btn-sm" title="Buka Google Docs Knowledge Base">Docs <ExternalLink size={13} /></a>}
          {can("kb", "approve") && docUrl && <ActionButton action={syncKbAction} id={0} className="btn btn-sm" pending="Menyinkron…"><RefreshCw size={14} /> Sinkron</ActionButton>}
          {can("kb", "edit") && (
            <ActionDialog action={saveKbCaseAction} id={0} trigger={<><Plus size={16} /> Tambah</>} triggerClass="btn btn-primary btn-sm" title="Tambah pelajaran" submit="Simpan">
              <div className="grid gap-3">
                <div><label className="label" htmlFor="kb-t">Judul</label><input id="kb-t" name="title" required className="input" /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="label" htmlFor="kb-c">Kategori</label><select id="kb-c" name="category" className="input"><option value="">—</option>{cfg.categories.map((c) => <option key={c}>{c}</option>)}</select></div>
                  <div><label className="label" htmlFor="kb-d">Tanggal</label><input id="kb-d" name="case_date" type="date" className="input" /></div>
                </div>
                <div><label className="label" htmlFor="kb-r">Root cause</label><input id="kb-r" name="root_cause" className="input" /></div>
                <div><label className="label" htmlFor="kb-o">Hasil</label><input id="kb-o" name="outcome" className="input" /></div>
                <div><label className="label" htmlFor="kb-l">Pelajaran</label><textarea id="kb-l" name="lesson" rows={3} required className="input" /></div>
              </div>
            </ActionDialog>
          )}
        </header>
        {rows.length === 0 ? <p className="border-t border-line-2 px-5 py-8 text-center text-[13px] text-ink-2">Tidak ada case atau pelajaran untuk filter ini.</p> : (
          <ul className="divide-y divide-line-2 border-t border-line-2">
            {rows.slice(0, 200).map((it) => (
              <li key={it.key}>
                <Link href={it.status === "repo" || it.draft ? href({ r: it.key, d: undefined }) : it.kbCode ? href({ d: it.kbCode, r: undefined }) : `/cases?s=semua&d=${it.caseCode}`} scroll={false}
                  className={cx("flex items-center gap-3 px-5 py-3 hover:bg-[#fafbfc] hover:no-underline", ((sel && sel.code === it.kbCode) || selItem?.key === it.key) && "bg-brand-subtle")}>
                  <div className="w-[74px] shrink-0 font-mono text-[11.5px] text-ink-3">{it.date ? formatDate(it.date) : "—"}</div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold text-ink">{it.title}</div>
                    <div className="truncate text-[12px] text-ink-3">{[it.brand, it.unit, it.category, it.rootCause].filter(Boolean).join(" · ") || "—"}</div>
                  </div>
                  {it.isDemo && <span className="hidden sm:inline"><DemoBadge /></span>}
                  {it.draft?.status === "draft" && <span className="hidden shrink-0 items-center gap-1 rounded-md bg-[#ede9fe] px-2 py-0.5 text-[11px] font-bold text-[#5b21b6] sm:inline-flex"><Sparkles size={11} /> Draf AI</span>}
                  <span className={cx("hidden shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold sm:inline",
                    it.status === "aktif" ? "bg-brand-soft text-brand" : it.status === "selesai" ? "bg-ok-bg text-ok" : it.status === "repo" ? "bg-info-bg text-info" : "bg-mute-bg text-ink-2")}>
                    {it.status === "aktif" ? "Case aktif" : it.status === "selesai" ? (it.kbCode ? "Ada pelajaran" : CASE_STATUS.selesai) : SOURCE[it.source] ?? "Pelajaran"}
                  </span>
                </Link>
              </li>
            ))}
            {rows.length > 200 && <li className="px-5 py-3 text-center text-[12.5px] text-ink-3">Menampilkan 200 dari {rows.length}. Persempit filter untuk melihat sisanya.</li>}
          </ul>
        )}
      </section>

      {sel && <KbDrawer k={sel} closeHref={href({ d: undefined })} />}
      {selItem && <RepoDrawer it={selItem} closeHref={href({ r: undefined })} canReview={can("kb", "approve")} aiOn={aiKeySet()} />}
    </div>
  );
}

function Stat({ label, value, sub, small }: { label: string; value: React.ReactNode; sub?: string; small?: boolean }) {
  return (
    <div className="card p-5">
      <div className="text-[11.5px] font-bold tracking-[0.6px] text-ink-2 uppercase">{label}</div>
      <div className="mt-2 flex items-baseline gap-1.5"><span className={cx("min-w-0 truncate font-mono leading-none font-semibold tracking-[-0.5px]", small ? "text-[18px]" : "text-[28px]")}>{value}</span>{sub && <span className="shrink-0 text-[12px] text-ink-3">{sub}</span>}</div>
    </div>
  );
}

function KbDrawer({ k, closeHref }: { k: KbCase; closeHref: string }) {
  return (
    <Drawer closeHref={closeHref} label={`Detail ${k.code}`} header={
      <>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] font-semibold text-ink-3">{k.code} · {SOURCE[k.source] ?? k.source}{k.is_demo && <DemoBadge />}</div>
        <h2 className="mt-1 text-[19px] leading-snug font-bold">{k.title}</h2>
        <p className="mt-1 text-[13px] text-ink-2">{[k.category, k.unit_label, k.case_date ? formatDate(k.case_date) : null].filter(Boolean).join(" · ")}</p>
      </>
    }>
      <section className="rounded-xl border border-brand-line bg-brand-subtle p-4">
        <SectionTitle>Pelajaran</SectionTitle>
        <p className="text-[14px] leading-relaxed">{k.lesson ?? "—"}</p>
        {k.reasoning && <p className="mt-2 text-[13px] text-ink-2"><b>Pencegahan:</b> {k.reasoning}</p>}
      </section>
      <section className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Fact label="Root cause" wide>{k.root_cause}</Fact>
        <Fact label="Keputusan" wide>{k.sanction}</Fact>
        <Fact label="Hasil">{k.outcome}</Fact>
        {k.location && <Fact label="Forum">{k.location}</Fact>}
      </section>
      {k.investigation && <section><SectionTitle>Alur penanganan</SectionTitle><p className="text-[13.5px] leading-relaxed">{k.investigation}</p></section>}
      {(k.summary || k.chronology) && <section><SectionTitle>Ringkasan</SectionTitle><p className="text-[13.5px] leading-relaxed whitespace-pre-line">{k.chronology ?? k.summary}</p></section>}
      {k.case_code && <div><Link href={`/cases?s=semua&d=${k.case_code}`} className="btn btn-sm">Buka {k.case_code}</Link></div>}
    </Drawer>
  );
}

function RepoDrawer({ it, closeHref, canReview, aiOn }: { it: Item; closeHref: string; canReview: boolean; aiOn: boolean }) {
  const d = it.draft;
  return (
    <Drawer closeHref={closeHref} label={`Detail ${it.code}`} header={
      <>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] font-semibold text-ink-3">{it.code} · {SOURCE[it.source] ?? it.source}{it.isDemo && <DemoBadge />}</div>
        <h2 className="mt-1 text-[19px] leading-snug font-bold">{it.title}</h2>
        <p className="mt-1 text-[13px] text-ink-2">{[it.category, it.outcome, it.date ? formatDate(it.date) : null].filter(Boolean).join(" · ")}</p>
      </>
    }>
      {d ? (
        <section className={cx("rounded-xl border p-4", d.status === "published" ? "border-brand-line bg-brand-subtle" : "border-[#ddd6fe] bg-[#f5f3ff]")}>
          <SectionTitle>{d.status === "published" ? `Pelajaran (dari AI, diterbitkan ${d.reviewed_by ?? ""})` : "Draf pelajaran dari AI — perlu review"}</SectionTitle>
          {d.summary && <p className="text-[13.5px] leading-relaxed">{d.summary}</p>}
          {d.key_points && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13px] text-ink-2">{d.key_points.split("\n").map((p, i) => <li key={i}>{p}</li>)}</ul>}
          <p className="mt-2 text-[14px] leading-relaxed"><b>Pelajaran:</b> {d.lesson ?? "—"}</p>
          {canReview && d.status === "draft" && (
            <div className="mt-3 flex flex-wrap gap-2">
              <ActionDialog action={reviewDraftAction} id={0} trigger="Terbitkan" triggerClass="btn btn-primary btn-sm" title="Terbitkan pelajaran" desc="Periksa dan sunting pelajarannya bila perlu. Jangan cantumkan nama orang." submit="Terbitkan">
                <input type="hidden" name="id" value={d.id} /><input type="hidden" name="status" value="published" />
                <label className="label" htmlFor={`kd-${d.id}`}>Pelajaran</label>
                <textarea id={`kd-${d.id}`} name="lesson" rows={4} defaultValue={d.lesson ?? ""} className="input" />
              </ActionDialog>
              <ActionDialog action={reviewDraftAction} id={0} trigger="Abaikan" triggerClass="btn btn-sm" title="Abaikan draf" desc="Draf tidak ditampilkan dan tidak dibuat ulang." submit="Abaikan">
                <input type="hidden" name="id" value={d.id} /><input type="hidden" name="status" value="dismissed" />
              </ActionDialog>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-xl border border-line p-4 text-[13px] text-ink-2">
          {it.lesson && <p className="mb-2 leading-relaxed whitespace-pre-line text-ink">{it.lesson}</p>}
          {it.source === "berkas" ? "Berkas ini bagian dari case di atas. Pelajaran AI dibuat per case dari seluruh berkasnya."
            : aiOn ? "Belum ada draf pelajaran dari AI untuk dokumen ini. Klik Rangkum dengan AI di daftar." : "Ringkasan AI aktif setelah ANTHROPIC_API_KEY diisi di Vercel."}
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        {it.link && <Link href={it.link} className="btn btn-sm">Buka di Repository <ExternalLink size={12} /></Link>}
        {it.caseCode && <Link href={`/cases?s=semua&d=${it.caseCode}`} className="btn btn-sm">Buka {it.caseCode}</Link>}
      </div>
    </Drawer>
  );
}

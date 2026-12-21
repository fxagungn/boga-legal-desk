// Dashboard › Compliance: overall %, per brand, per document type (tracker order or by %), outlets as a list or a
// matrix, and the outlet drawer with every document, its prerequisites and the N/A / On Hold marks.
import Link from "next/link";
import { Ban, ExternalLink, Layers, PauseCircle } from "lucide-react";
import { listBrands } from "@/lib/ldms/permits";
import {
  complies, DOC_STATUS_BAR, DOC_STATUS_CHIP, DOC_STATUS_LABEL, emptyCounts, groupOf, pctTone, prereqState, STATUS_ORDER, summarize,
  type DocStatus, type DocType, type UnitCompliance,
} from "@/lib/ldms/compliance";
import { formatDate } from "@/lib/time";
import { cx } from "@/components/ui";
import { ActionDialog } from "@/components/actions";
import { Drawer, MonoChip } from "@/components/ldms/bits";
import { bulkNaAction, setNaAction } from "@/app/compliance-actions";

export type ComplianceSP = { g?: string; scope?: string; oq?: string; st?: string; doc?: string; sort?: string; dsort?: string; u?: string; v?: string };
const SCOPES: Record<string, string> = { outlet: "Outlet", central_kitchen: "Central Kitchen", korporat: "Korporat" };

/** Short column label for the matrix. */
function shortLabel(name: string) {
  let n = name.replace(/\s*\(.*?\)\s*/g, " ").trim();
  for (const [a, b] of [["NIB / Perijinan Usaha", "NIB"], ["Pernyataan Mandiri K3L", "K3L"], ["Sertifikat Standar / SSU", "SSU"], ["Surat Verifikasi Dinas Pariwisata", "Verif. Dispar"],
    ["Iuran Keanggotaan PHRI", "PHRI"], ["Sertifikat Pelatihan Hygiene Penanggung Jawab", "Hygiene PJ"], ["Sertifikat Pelatihan Hygiene Penjamah Makanan", "Hygiene Penjamah"],
    ["Uji Lab Penjamah Makanan", "Lab Penjamah"], ["Tes Laboratorium", "Tes Lab"], ["Retribusi Kebersihan", "Retribusi"], ["WALAP / WLKP", "WLKP"], ["Izin Reklame", "Reklame"]] as const) if (n === a) n = b;
  return n.length > 18 ? `${n.slice(0, 17)}…` : n;
}

const CELL: Record<DocStatus, { bg: string; fg: string; t: string }> = {
  active: { bg: "#0f8a5f", fg: "#fff", t: "✓" }, expiring: { bg: "#7cc4a4", fg: "#06402b", t: "✓" }, na: { bg: "#dfe5ec", fg: "#5b6b7c", t: "N/A" },
  hold: { bg: "#ede9fe", fg: "#5b21b6", t: "H" }, missing: { bg: "#fbe7c2", fg: "#8a5a0b", t: "–" }, expired: { bg: "#c81e1e", fg: "#fff", t: "!" },
};

export function StackBar({ counts, total, h = "h-2" }: { counts: Record<DocStatus, number>; total: number; h?: string }) {
  return (
    <div className={cx("flex w-full overflow-hidden rounded-full bg-mute-bg", h)} role="img" aria-label={STATUS_ORDER.map((s) => `${DOC_STATUS_LABEL[s]} ${counts[s]}`).join(", ")}>
      {STATUS_ORDER.map((s) => counts[s] > 0 && <span key={s} style={{ width: `${(counts[s] / Math.max(1, total)) * 100}%`, background: DOC_STATUS_BAR[s] }} />)}
    </div>
  );
}

const Legend = () => (
  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
    {STATUS_ORDER.map((s) => <span key={s} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: DOC_STATUS_BAR[s] }} />{DOC_STATUS_LABEL[s]}{complies(s) ? " (comply)" : ""}</span>)}
  </div>
);

export async function ComplianceBoard({ sp, units, types, editable, children }: { sp: ComplianceSP; units: UnitCompliance[]; types: DocType[]; editable: boolean; children?: React.ReactNode }) {
  const brands = editable ? await listBrands() : [];
  const q = (sp.oq ?? "").toLowerCase();
  const scope = sp.scope ?? "outlet"; // outlets by default; Central Kitchen / Korporat once their tracker exists
  const scoped = units.filter((u) => (!sp.g || groupOf(u) === sp.g) && (scope === "all" || u.scope === scope) && (!q || `${u.name} ${u.code} ${u.city ?? ""}`.toLowerCase().includes(q)));
  const sum = summarize(scoped);
  const docFilter = sp.doc ? types.find((t) => t.code === sp.doc) ?? null : null;
  let rows = scoped.filter((u) =>
    (!sp.st || (sp.st === "below" ? u.comply < u.total : u.counts[sp.st as DocStatus] > 0)) &&
    (!docFilter || u.docs.some((d) => d.typeId === docFilter.id && (sp.st && sp.st !== "below" ? d.status === sp.st : !complies(d.status)))));
  rows = [...rows].sort((a, b) => sp.sort === "high" ? b.pct - a.pct || a.name.localeCompare(b.name) : sp.sort === "name" ? a.name.localeCompare(b.name) : a.pct - b.pct || a.name.localeCompare(b.name));
  const sel = sp.u ? units.find((u) => u.code === sp.u) ?? null : null;

  const href = (patch: Partial<ComplianceSP>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) p.set(k, v);
    return `/dashboard${p.size ? `?${p}` : ""}#compliance`;
  };

  const groups = [...new Set(units.map(groupOf))].sort();
  const byGroup = groups.map((g) => ({ g, ...summarize(scoped.filter((u) => groupOf(u) === g)) })).filter((x) => x.units > 0).sort((a, b) => a.pct - b.pct);
  let byDoc = types.map((t) => {
    const counts = emptyCounts();
    for (const u of scoped) for (const d of u.docs) if (d.typeId === t.id) counts[d.status]++;
    const total = STATUS_ORDER.reduce((n, s) => n + counts[s], 0);
    return { t, counts, total, pct: total ? Math.round(((counts.active + counts.expiring + counts.na) / total) * 1000) / 10 : 100 };
  }).filter((x) => x.total > 0);
  if (sp.dsort === "pct") byDoc = [...byDoc].sort((a, b) => a.pct - b.pct);

  return (
    <div id="compliance" className="space-y-5 scroll-mt-20">
      <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr] [&>*]:min-w-0">
        <div className="card p-5">
          <div className="text-[11.5px] font-bold tracking-[0.6px] text-ink-2 uppercase">Compliance keseluruhan</div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
            <span className={cx("font-mono text-[38px] leading-none font-semibold tracking-[-1px]", pctTone(sum.pct))}>{sum.pct}%</span>
            <span className="text-[12.5px] text-ink-3">{sum.comply.toLocaleString("id-ID")} / {sum.total.toLocaleString("id-ID")} dokumen comply · {sum.units} outlet</span>
          </div>
          <div className="mt-3"><StackBar counts={sum.counts} total={sum.total} h="h-2.5" /></div>
          <div className="mt-2.5"><Legend /></div>
        </div>
        <KpiLink label="Outlet 100% comply" value={`${sum.full}`} sub={`dari ${sum.units} outlet`} href={href({ st: undefined, sort: "high" })} />
        <KpiLink label="Expired" value={sum.counts.expired.toLocaleString("id-ID")} sub={`dokumen · ${sum.counts.expiring.toLocaleString("id-ID")} segera habis`} tone="text-danger" href={href({ st: "expired", sort: undefined })} />
        <KpiLink label="Belum ada data" value={sum.counts.missing.toLocaleString("id-ID")} sub={`dokumen · ${sum.counts.hold.toLocaleString("id-ID")} On Hold`} tone="text-[#9a3412]" href={href({ st: "missing", sort: undefined })} />
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card min-w-0 p-5">
          <h2 className="text-[15px] font-extrabold tracking-[-0.2px]">Compliance per brand</h2>
          <p className="text-[12px] text-ink-3">Terendah di atas. Klik untuk memfilter.</p>
          <ul className="mt-3 max-h-[380px] space-y-2.5 overflow-auto pr-1">
            {byGroup.map((b) => (
              <li key={b.g}>
                <Link href={href({ g: sp.g === b.g ? undefined : b.g, u: undefined })} scroll={false} className={cx("group block rounded-lg px-1.5 py-1 hover:no-underline", sp.g === b.g && "bg-brand-subtle")}>
                  <div className="flex items-baseline justify-between gap-2 text-[13px]">
                    <span className="font-semibold text-ink group-hover:text-brand">{b.g} <span className="font-normal text-ink-3">· {b.units} outlet</span></span>
                    <span className={cx("font-mono text-[12px] font-semibold", pctTone(b.pct))}>{b.pct}%</span>
                  </div>
                  <div className="mt-1.5"><StackBar counts={b.counts} total={b.total} h="h-[6px]" /></div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="card min-w-0 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-extrabold tracking-[-0.2px]">Per jenis dokumen</h2>
              <p className="text-[12px] text-ink-3">Klik untuk melihat outlet yang belum comply.</p>
            </div>
            <div className="flex items-center gap-0.5 rounded-lg bg-bg p-0.5 text-[12px]" role="tablist" aria-label="Urutan dokumen">
              {[["", "Urutan tracker"], ["pct", "% terendah"]].map(([v, l]) => (
                <Link key={v} href={href({ dsort: v || undefined })} scroll={false} role="tab" aria-selected={(sp.dsort ?? "") === v}
                  className={cx("rounded-md px-2 py-1 font-semibold hover:no-underline", (sp.dsort ?? "") === v ? "bg-white text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>{l}</Link>
              ))}
            </div>
          </div>
          <ul className="mt-3 max-h-[380px] space-y-2 overflow-auto pr-1">
            {byDoc.map((d) => (
              <li key={d.t.id}>
                <Link href={href({ doc: sp.doc === d.t.code ? undefined : d.t.code, st: undefined, u: undefined })} scroll={false}
                  className={cx("group block rounded-lg px-1.5 py-1 hover:no-underline", sp.doc === d.t.code && "bg-brand-subtle", Boolean(d.t.parent_id) && !sp.dsort && "ml-5")}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[13px]">
                    <span className={cx("min-w-0 truncate text-ink group-hover:text-brand", d.t.parent_id ? "font-medium" : "font-semibold")}>
                      {d.t.tracker_no && <span className="mr-1.5 font-mono text-[11px] text-ink-3">{d.t.tracker_no}</span>}{d.t.name}
                    </span>
                    <span className="shrink-0 font-mono text-[11.5px] text-ink-3"><span className="text-danger">{d.counts.expired}</span> exp · <span className="text-[#9a3412]">{d.counts.missing}</span> blm · <span className={cx("font-semibold", pctTone(d.pct))}>{d.pct}%</span></span>
                  </div>
                  <div className="mt-1"><StackBar counts={d.counts} total={d.total} h="h-[5px]" /></div>
                </Link>
              </li>
            ))}
            {byDoc.length === 0 && <li className="text-[13px] text-ink-3">Belum ada jenis dokumen yang dihitung. Impor Tracker Perizinan Outlet di Pengaturan › Impor dokumen.</li>}
          </ul>
        </section>
      </div>

      {children}

      <section id="outlets" className="card overflow-hidden scroll-mt-20">
        <header className="flex flex-wrap items-center gap-2 px-5 py-3.5">
          <h2 className="mr-1 text-[15px] font-extrabold">Outlet <span className="font-mono text-[12px] font-normal text-ink-3">{rows.length}</span></h2>
          <div className="flex items-center gap-0.5 rounded-lg bg-bg p-0.5 text-[12.5px]" role="tablist" aria-label="Tampilan">
            {[["", "Daftar"], ["matrix", "Matriks"]].map(([v, l]) => (
              <Link key={v} href={href({ v: v || undefined })} scroll={false} role="tab" aria-selected={(sp.v ?? "") === v}
                className={cx("rounded-md px-2.5 py-1 font-semibold hover:no-underline", (sp.v ?? "") === v ? "bg-white text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>{l}</Link>
            ))}
          </div>
          <form method="get" action="/dashboard#compliance" className="flex min-w-[240px] flex-1 flex-wrap gap-2">
            {sp.doc && <input type="hidden" name="doc" value={sp.doc} />}
            {sp.v && <input type="hidden" name="v" value={sp.v} />}
            {sp.dsort && <input type="hidden" name="dsort" value={sp.dsort} />}
            <label className="sr-only" htmlFor="cq">Cari outlet</label>
            <input id="cq" name="oq" defaultValue={sp.oq} placeholder="Cari outlet, kode, kota…" className="input h-9 min-w-[150px] flex-1" />
            <label className="sr-only" htmlFor="cg">Brand</label>
            <select id="cg" name="g" defaultValue={sp.g ?? ""} className="input h-9 w-auto"><option value="">Semua brand</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>
            {units.some((u) => u.scope !== "outlet") && (
              <><label className="sr-only" htmlFor="cs">Scope</label>
              <select id="cs" name="scope" defaultValue={sp.scope ?? ""} className="input h-9 w-auto"><option value="">Outlet</option>{Object.entries(SCOPES).filter(([k]) => k !== "outlet").map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="all">Semua</option></select></>
            )}
            <label className="sr-only" htmlFor="cst">Status</label>
            <select id="cst" name="st" defaultValue={sp.st ?? ""} className="input h-9 w-auto">
              <option value="">Semua status</option><option value="below">Belum 100%</option><option value="expired">Ada Expired</option><option value="missing">Ada Belum ada</option><option value="hold">Ada On Hold</option><option value="expiring">Ada Segera habis</option><option value="na">Ada Tidak wajib</option>
            </select>
            <label className="sr-only" htmlFor="cso">Urutkan</label>
            <select id="cso" name="sort" defaultValue={sp.sort ?? ""} className="input h-9 w-auto"><option value="">% terendah</option><option value="high">% tertinggi</option><option value="name">Nama A–Z</option></select>
            <button className="btn btn-sm h-9">Terapkan</button>
          </form>
          {editable && (
            <ActionDialog action={bulkNaAction} id={0} trigger={<><Layers size={14} /> Tandai massal</>} triggerClass="btn btn-sm" title="Tandai massal"
              desc="Tandai satu jenis dokumen Tidak wajib (N/A) atau On Hold untuk semua outlet aktif sebuah brand yang belum punya data dokumen itu. Outlet yang sudah punya dokumennya tidak berubah." submit="Tandai">
              <div className="grid gap-3">
                <div><label className="label" htmlFor="bn-t">Jenis dokumen</label><select id="bn-t" name="type_id" required className="input"><option value="">Pilih…</option>{types.map((t) => <option key={t.id} value={t.id}>{t.tracker_no ? `${t.tracker_no} ` : ""}{t.name}</option>)}</select></div>
                <div><label className="label" htmlFor="bn-k">Tandai sebagai</label><select id="bn-k" name="kind" className="input"><option value="na">Tidak wajib (N/A) — dihitung comply</option><option value="hold">On Hold — belum comply</option></select></div>
                <div><label className="label" htmlFor="bn-b">Brand</label><select id="bn-b" name="brand_id" className="input"><option value="">Semua brand</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
                <div><label className="label" htmlFor="bn-n">Keterangan</label><input id="bn-n" name="note" className="input" placeholder="mis. Outlet tidak menjual minuman beralkohol" /></div>
              </div>
            </ActionDialog>
          )}
        </header>
        {(sp.doc || sp.st || sp.g || sp.oq || (sp.scope && sp.scope !== "outlet")) && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line-2 px-5 py-2 text-[12px] text-ink-2">
            Filter aktif:{docFilter && <span className="rounded-md bg-brand-soft px-2 py-0.5 font-semibold text-brand-deep">{docFilter.name}{sp.st && sp.st !== "below" ? ` · ${DOC_STATUS_LABEL[sp.st as DocStatus]}` : " · belum comply"}</span>}
            {sp.g && <span className="rounded-md bg-mute-bg px-2 py-0.5 font-semibold">{sp.g}</span>}
            <Link href="/dashboard#compliance" scroll={false} className="ml-auto font-semibold">Reset filter</Link>
          </div>
        )}
        {rows.length > 0 && sp.v === "matrix" ? <Matrix rows={rows} types={types} sp={sp} href={href} selId={sel?.id ?? null} />
          : rows.length === 0 ? <p className="border-t border-line-2 px-5 py-10 text-center text-[13px] text-ink-2">Tidak ada outlet yang cocok.</p> : (
          <div className="max-h-[70vh] overflow-auto border-t border-line-2">
            <table className="w-full min-w-[720px] text-left text-[13px]">
              <thead className="sticky top-0 z-10 bg-[#fafbfc] text-[10.5px] font-bold tracking-[0.6px] text-ink-3 uppercase">
                <tr><th className="px-5 py-2.5 font-bold">Outlet</th><th className="px-3 py-2.5 font-bold">Brand</th><th className="w-[34%] px-3 py-2.5 font-bold">Status dokumen</th><th className="px-3 py-2.5 text-right font-bold">Comply</th></tr>
              </thead>
              <tbody className="divide-y divide-line-2">
                {rows.map((u) => (
                  <tr key={u.id} className={cx("group relative hover:bg-[#fafbfc]", sel?.id === u.id && "bg-brand-subtle")}>
                    <td className="px-5 py-2.5">
                      <Link href={href({ u: u.code })} scroll={false} className="font-semibold text-ink after:absolute after:inset-0 hover:no-underline">{u.name}</Link>
                      <div className="font-mono text-[11px] text-ink-3">{u.code}{u.city ? ` · ${u.city}` : ""}</div>
                    </td>
                    <td className="px-3 py-2.5 text-ink-2">{groupOf(u)}</td>
                    <td className="px-3 py-2.5">
                      <StackBar counts={u.counts} total={u.total} />
                      <div className="mt-1 font-mono text-[11px] text-ink-3">
                        {u.counts.active + u.counts.expiring} aktif · {u.counts.na} N/A · <span className={u.counts.hold ? "text-[#5b21b6]" : ""}>{u.counts.hold} hold</span> · <span className={u.counts.missing ? "text-[#9a3412]" : ""}>{u.counts.missing} belum</span> · <span className={u.counts.expired ? "text-danger" : ""}>{u.counts.expired} expired</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right"><span className={cx("font-mono text-[15px] font-semibold", pctTone(u.pct))}>{u.pct}%</span><div className="font-mono text-[11px] text-ink-3">{u.comply}/{u.total}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {sel && <UnitDrawer u={sel} types={types} closeHref={href({ u: undefined })} editable={editable} />}
    </div>
  );
}

function Matrix({ rows, types, sp, href, selId }: { rows: UnitCompliance[]; types: DocType[]; sp: ComplianceSP; href: (p: Partial<ComplianceSP>) => string; selId: number | null }) {
  const cols = types.filter((t) => rows.some((u) => u.docs.some((d) => d.typeId === t.id)));
  return (
    <div className="border-t border-line-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-[12px] text-ink-2">
        {STATUS_ORDER.map((st) => <span key={st} className="inline-flex items-center gap-1.5"><span className="grid h-4 w-6 place-items-center rounded-[4px] text-[9.5px] font-bold" style={{ background: CELL[st].bg, color: CELL[st].fg }}>{CELL[st].t}</span>{DOC_STATUS_LABEL[st]}</span>)}
        <span className="text-ink-3">· Kolom mengikuti urutan tracker. Arahkan kursor ke kotak untuk detail, klik untuk membuka outlet.</span>
      </div>
      <div className="max-h-[70vh] overflow-auto">
        <table className="border-separate border-spacing-0 text-[12.5px]">
          <thead>
            <tr>
              <th className="sticky top-0 left-0 z-20 min-w-[220px] border-b border-line bg-[#fafbfc] px-5 py-2 text-left text-[10.5px] font-bold tracking-[0.6px] text-ink-3 uppercase">Outlet</th>
              <th className="sticky top-0 z-10 border-b border-line bg-[#fafbfc] px-2 py-2 text-right text-[10.5px] font-bold tracking-[0.6px] text-ink-3 uppercase">Comply</th>
              {cols.map((t) => (
                <th key={t.id} title={`${t.tracker_no ?? ""} ${t.name}`} className={cx("sticky top-0 z-10 h-[130px] w-[34px] min-w-[34px] border-b border-line bg-[#fafbfc] px-0 align-bottom", !t.parent_id && "border-l border-l-line", sp.doc === t.code && "bg-brand-subtle")}>
                  <Link href={href({ doc: sp.doc === t.code ? undefined : t.code })} scroll={false} className={cx("mx-auto mb-1.5 block max-h-[120px] overflow-hidden text-[11px] whitespace-nowrap [writing-mode:vertical-rl] rotate-180 hover:text-brand hover:no-underline", t.parent_id ? "text-ink-3" : "font-bold text-ink-2")}>
                    <span className="font-mono text-[10px]">{t.tracker_no} </span>{shortLabel(t.name)}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => {
              const byType = new Map(u.docs.map((d) => [d.typeId, d]));
              return (
                <tr key={u.id} className={cx("group", selId === u.id && "[&>td]:bg-brand-subtle")}>
                  <td className="sticky left-0 z-10 border-b border-line-2 bg-white px-5 py-1.5 group-hover:bg-[#fafbfc]">
                    <Link href={href({ u: u.code })} scroll={false} className="block max-w-[260px] truncate font-semibold text-ink hover:no-underline">{u.name}</Link>
                    <div className="font-mono text-[10.5px] text-ink-3">{u.code} · {groupOf(u)}</div>
                  </td>
                  <td className="border-b border-line-2 px-2 py-1.5 text-right group-hover:bg-[#fafbfc]"><span className={cx("font-mono text-[12.5px] font-semibold", pctTone(u.pct))}>{u.pct}%</span></td>
                  {cols.map((t) => {
                    const d = byType.get(t.id);
                    if (!d) return <td key={t.id} className="border-b border-line-2 group-hover:bg-[#fafbfc]" />;
                    const c = CELL[d.status];
                    const tip = `${t.tracker_no ?? ""} ${t.name}: ${DOC_STATUS_LABEL[d.status]}${d.expiry ? ` · s.d. ${formatDate(d.expiry)}` : ""}${d.note ? ` · ${d.note}` : ""}`;
                    return (
                      <td key={t.id} className={cx("border-b border-line-2 px-[3px] py-1.5 text-center group-hover:bg-[#fafbfc]", !t.parent_id && "border-l border-l-line-2")}>
                        <Link href={href({ u: u.code })} scroll={false} title={tip} aria-label={`${u.name} — ${tip}`}
                          className="mx-auto grid h-[22px] w-[28px] place-items-center rounded-[4px] text-[9.5px] font-bold hover:no-underline hover:ring-2 hover:ring-brand/50"
                          style={{ background: c.bg, color: c.fg }}>{c.t}</Link>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function KpiLink({ label, value, sub, tone, href }: { label: string; value: string; sub?: string; tone?: string; href: string }) {
  return (
    <Link href={href} scroll={false} className="card block p-5 hover:border-ink-3 hover:no-underline">
      <div className="text-[11.5px] font-bold tracking-[0.6px] text-ink-2 uppercase">{label}</div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5"><span className={cx("font-mono text-[28px] leading-none font-semibold tracking-[-0.5px]", tone ?? "text-ink")}>{value}</span>{sub && <span className="text-[12px] text-ink-3">{sub}</span>}</div>
    </Link>
  );
}

function UnitDrawer({ u, types, closeHref, editable }: { u: UnitCompliance; types: DocType[]; closeHref: string; editable: boolean }) {
  const typeById = new Map(types.map((t) => [t.id, t]));
  return (
    <Drawer closeHref={closeHref} label={`Compliance ${u.name}`} header={
      <>
        <div className="font-mono text-[12px] font-semibold text-ink-3">{u.code} · {groupOf(u)}{u.city ? ` · ${u.city}` : ""}</div>
        <h2 className="mt-1 text-[19px] leading-snug font-bold">{u.name}</h2>
        <div className="mt-2 flex items-baseline gap-2">
          <span className={cx("font-mono text-[26px] leading-none font-semibold", pctTone(u.pct))}>{u.pct}%</span>
          <span className="text-[13px] text-ink-2">{u.comply} dari {u.total} dokumen comply</span>
        </div>
        <div className="mt-2.5"><StackBar counts={u.counts} total={u.total} /></div>
      </>
    }>
      <Legend />
      <ul className="divide-y divide-line-2 rounded-xl border border-line">
        {u.docs.map((d) => {
          const t = typeById.get(d.typeId);
          const pre = t && t.prereq_days !== null ? prereqState(u, t, types) : null;
          return (
            <li key={d.typeId} className={cx("flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 pr-4", d.parentId ? "bg-[#fafbfc] pl-9" : "pl-4")}>
              <div className="min-w-0 flex-1">
                <div className={cx("text-ink", d.parentId ? "text-[13px] font-medium" : "font-semibold")}>
                  {d.trackerNo && <span className="mr-1.5 font-mono text-[11px] text-ink-3">{d.trackerNo}</span>}{d.typeName}
                </div>
                <div className="text-[12px] text-ink-3">
                  {d.status === "na" ? <>Tidak wajib untuk outlet ini{d.note ? ` · ${d.note}` : ""}</>
                    : d.status === "hold" ? <>On Hold{d.note ? ` · ${d.note}` : ""}</>
                    : d.status === "missing" ? "Belum diinput tim Legal"
                    : <>{d.issue ? `Terbit ${formatDate(d.issue)} · ` : ""}{d.expiry ? `berlaku s.d. ${formatDate(d.expiry)}` : "tanpa masa berlaku"}{d.pic ? ` · PIC ${d.pic.split(" ")[0]}` : ""}{d.status === "expired" && d.renewal === "submitted" ? " · renewal submitted" : ""}{d.note ? ` · ${d.note}` : ""}</>}
                </div>
                {pre && !complies(d.status) && (
                  <div className={cx("mt-1 text-[11.5px]", pre.ready ? "text-ok" : "text-[#8a5a0b]")}>
                    {pre.ready
                      ? <>Prasyarat lengkap{pre.from ? ` · bisa diurus mulai ${formatDate(pre.from)}` : ""} ({pre.days} hari setelah prasyarat selesai)</>
                      : <>Menunggu prasyarat: {pre.open.join(", ")}{pre.next ? ` · urus berurutan, berikutnya ${pre.next}` : ""}</>}
                  </div>
                )}
              </div>
              <MonoChip cls={DOC_STATUS_CHIP[d.status]}>{DOC_STATUS_LABEL[d.status]}</MonoChip>
              <div className="flex w-full justify-end gap-1 sm:w-auto">
                {d.permitCode && <Link href={`/perizinan?pic=all&d=${d.permitCode}`} className="btn btn-ghost btn-sm h-7 text-[12px]">Buka <ExternalLink size={12} /></Link>}
                {editable && (d.status === "na" || d.status === "hold") && (
                  <ActionDialog action={setNaAction} id={0} trigger="Hapus tanda" triggerClass="btn btn-ghost btn-sm h-7 text-[12px]" title={`Hapus tanda: ${d.typeName}`} desc={`${d.typeName} kembali dihitung dari data izinnya untuk ${u.name}.`} submit="Hapus tanda">
                    <input type="hidden" name="unit_id" value={u.id} /><input type="hidden" name="type_id" value={d.typeId} /><input type="hidden" name="mode" value="clear" />
                  </ActionDialog>
                )}
                {editable && (d.status === "missing" || d.status === "expired" || d.status === "hold") && (
                  <ActionDialog action={setNaAction} id={0} trigger={<><Ban size={12} /> N/A</>} triggerClass="btn btn-ghost btn-sm h-7 text-[12px]" title={`Tidak wajib: ${d.typeName}`} desc={`Dokumen ini tidak wajib untuk ${u.name} dan dihitung comply.`} submit="Tandai tidak wajib">
                    <input type="hidden" name="unit_id" value={u.id} /><input type="hidden" name="type_id" value={d.typeId} /><input type="hidden" name="kind" value="na" />
                    <label className="label" htmlFor={`na-${u.id}-${d.typeId}`}>Keterangan</label>
                    <input id={`na-${u.id}-${d.typeId}`} name="note" className="input" placeholder="mis. Outlet tidak menjual minuman beralkohol" />
                  </ActionDialog>
                )}
                {editable && d.status === "missing" && (
                  <ActionDialog action={setNaAction} id={0} trigger={<><PauseCircle size={12} /> Hold</>} triggerClass="btn btn-ghost btn-sm h-7 text-[12px]" title={`On Hold: ${d.typeName}`} desc={`Dokumen sedang diurus untuk ${u.name}. On Hold tetap dihitung belum comply.`} submit="Tandai On Hold">
                    <input type="hidden" name="unit_id" value={u.id} /><input type="hidden" name="type_id" value={d.typeId} /><input type="hidden" name="kind" value="hold" />
                    <label className="label" htmlFor={`hd-${u.id}-${d.typeId}`}>Keterangan</label>
                    <input id={`hd-${u.id}-${d.typeId}`} name="note" className="input" placeholder="mis. Menunggu jadwal pelatihan hygiene" />
                  </ActionDialog>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-[12px] text-ink-3">Aktif, Segera habis dan Tidak wajib (N/A) dihitung comply. Expired, On Hold dan Belum ada tidak comply; Expired tetap tidak comply walaupun renewal sudah diajukan. Urutan dokumen mengikuti Tracker Perizinan Outlet.</p>
    </Drawer>
  );
}

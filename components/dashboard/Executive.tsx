// Dashboard, management view: the compliance score and its trend, where the gaps are, what LDMS has put on record,
// and a brand × document heatmap. Everything links into the outlet detail below.
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { complies, groupOf, summarize, type DocType, type Snapshot, type UnitCompliance } from "@/lib/ldms/compliance";
import type { Impact } from "@/lib/ldms/impact";
import { money } from "@/lib/format";
import { formatDate } from "@/lib/time";
import { cx } from "@/components/ui";

const n = (x: number) => x.toLocaleString("id-ID");
const pctText = (p: number) => `${p.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;

/** Heat colour for a compliance percentage (text stays readable on every step). */
export function heat(p: number | null) {
  if (p === null) return { bg: "#f4f5f7", fg: "#8a94a6" };
  if (p >= 95) return { bg: "#0f6b47", fg: "#ffffff" };
  if (p >= 85) return { bg: "#5fae87", fg: "#06301f" };
  if (p >= 70) return { bg: "#f2d38a", fg: "#5c3d00" };
  if (p >= 50) return { bg: "#f0a46b", fg: "#4a1f00" };
  return { bg: "#c8372d", fg: "#ffffff" };
}

function Sparkline({ points }: { points: Snapshot[] }) {
  const w = 240, h = 56, pad = 4;
  const ys = points.map((p) => p.pct);
  const lo = Math.max(0, Math.min(...ys) - 5), hi = Math.min(100, Math.max(...ys) + 5);
  const x = (i: number) => pad + (i / Math.max(1, points.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - lo) / Math.max(1, hi - lo)) * (h - pad * 2);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-14 w-full max-w-[240px]" role="img" aria-label={`Tren compliance ${points.length} hari: ${pctText(points[0].pct)} ke ${pctText(points.at(-1)!.pct)}`}>
      <path d={`${d} L${x(points.length - 1)},${h} L${x(0)},${h} Z`} fill="rgba(255,255,255,0.10)" />
      <path d={d} fill="none" stroke="#ffffff" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(points.length - 1)} cy={y(points.at(-1)!.pct)} r="3.5" fill="#ffffff" />
    </svg>
  );
}

export function ExecutiveSummary({ units, types, snapshots, impact, href }: {
  units: UnitCompliance[]; types: DocType[]; snapshots: Snapshot[]; impact: Impact | null;
  href: (patch: Record<string, string | undefined>) => string;
}) {
  const outlets = units.filter((u) => u.scope === "outlet");
  const sum = summarize(outlets);
  const first = snapshots[0];
  const monthAgo = [...snapshots].reverse().find((s) => Date.parse(s.day) <= Date.now() - 30 * 86_400_000) ?? first;
  const delta = monthAgo && snapshots.length > 1 ? Math.round((sum.pct - monthAgo.pct) * 10) / 10 : null;
  // Largest gaps: document types with the most outlets not complying.
  const gaps = types.filter((t) => t.scope === "outlet").map((t) => {
    const cells = outlets.flatMap((u) => u.docs.filter((d) => d.typeId === t.id));
    return { t, open: cells.filter((d) => !complies(d.status)).length, expired: cells.filter((d) => d.status === "expired").length, total: cells.length };
  }).filter((g) => g.open > 0).sort((a, b) => b.open - a.open).slice(0, 4);
  const brands = [...new Set(outlets.map(groupOf))].map((g) => ({ g, ...summarize(outlets.filter((u) => groupOf(u) === g)) })).sort((a, b) => a.pct - b.pct);
  const weakest = brands[0];

  return (
    <section aria-label="Ringkasan eksekutif" className="overflow-hidden rounded-[16px] border border-[#0b1f4d] bg-[#0b1f4d] text-white shadow-[var(--shadow-card)]">
      <div className="grid lg:grid-cols-[1.15fr_1fr_1fr] [&>*]:min-w-0">
        <div className="p-6">
          <div className="text-[12px] font-semibold tracking-[0.08em] text-white/65 uppercase">Kepatuhan dokumen outlet</div>
          <div className="mt-2 flex flex-wrap items-end gap-x-4 gap-y-1">
            <span className="font-display text-[56px] leading-[0.95] font-semibold">{pctText(sum.pct)}</span>
            {delta !== null && (
              <span className={cx("mb-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12.5px] font-semibold", delta > 0 ? "bg-[#1f7a52] text-white" : delta < 0 ? "bg-[#a3261d] text-white" : "bg-white/15")}>
                {delta > 0 ? <ArrowUpRight size={13} /> : delta < 0 ? <ArrowDownRight size={13} /> : <Minus size={13} />}
                {delta > 0 ? "+" : ""}{delta.toLocaleString("id-ID")} poin sejak {formatDate(monthAgo!.day)}
              </span>
            )}
          </div>
          <p className="mt-2 text-[13.5px] text-white/75">{n(sum.comply)} dari {n(sum.total)} dokumen wajib di {n(sum.units)} outlet sudah lengkap atau tidak diwajibkan.</p>
          <div className="mt-4">
            {snapshots.length > 1 ? <Sparkline points={snapshots} /> : <p className="text-[12px] text-white/55">Tren harian mulai tercatat {first ? formatDate(first.day) : "hari ini"}; grafiknya muncul setelah ada data dua hari.</p>}
          </div>
        </div>

        <div className="border-t border-white/10 p-6 lg:border-t-0 lg:border-l">
          <div className="text-[12px] font-semibold tracking-[0.08em] text-white/65 uppercase">Posisi saat ini</div>
          <dl className="mt-3 space-y-3">
            <Fact href={href({ st: undefined, sort: "high" })} k="Outlet patuh penuh" v={`${n(sum.full)} / ${n(sum.units)}`} />
            <Fact href={href({ st: "expired", sort: undefined })} k="Dokumen expired" v={n(sum.counts.expired)} tone="text-[#ffb4ab]" sub={`${n(sum.counts.expiring)} habis dalam 90 hari`} />
            <Fact href={href({ st: "hold", sort: undefined })} k="On Hold" v={n(sum.counts.hold)} sub="sedang diurus tim Legal" />
            <Fact href={href({ st: "missing", sort: undefined })} k="Belum diinput" v={n(sum.counts.missing)} />
            {weakest && <Fact href={href({ g: weakest.g })} k="Brand terendah" v={`${weakest.g} · ${pctText(weakest.pct)}`} small />}
          </dl>
        </div>

        <div className="border-t border-white/10 p-6 lg:border-t-0 lg:border-l">
          <div className="text-[12px] font-semibold tracking-[0.08em] text-white/65 uppercase">Celah terbesar</div>
          <ol className="mt-3 space-y-2.5">
            {gaps.map((g, i) => (
              <li key={g.t.id}>
                <Link href={href({ doc: g.t.code, st: undefined, g: undefined })} scroll={false} className="group flex items-baseline gap-3 rounded-md text-white hover:no-underline">
                  <span className="font-display w-4 text-[15px] text-white/50">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold group-hover:underline">{g.t.name}</span>
                    <span className="text-[12px] text-white/60">{n(g.open)} outlet belum comply{g.expired ? ` · ${n(g.expired)} expired` : ""}</span>
                  </span>
                  <span className="font-display text-[18px] font-semibold">{pctText(Math.round(((g.total - g.open) / Math.max(1, g.total)) * 1000) / 10)}</span>
                </Link>
              </li>
            ))}
            {gaps.length === 0 && <li className="text-[13px] text-white/70">Tidak ada celah. Semua dokumen wajib lengkap.</li>}
          </ol>
        </div>
      </div>

      {impact && (
        <div className="grid grid-cols-2 border-t border-white/10 bg-[#0a1a40] md:grid-cols-4 [&>*]:min-w-0">
          <Impactor k="Dokumen tercatat di LDMS" v={n(impact.records)} sub={`${n(impact.permits)} izin · ${n(impact.agreements)} perjanjian · ${n(impact.library + impact.caseFiles)} repository`} />
          <Impactor k="Reminder terkirim (90 hari)" v={n(impact.reminders90)} sub="tenggat yang dipantau otomatis" />
          <Impactor k="Perpanjangan tepat waktu (12 bln)" v={impact.renewals12 ? pctText(Math.round((impact.renewalsOnTime12 / impact.renewals12) * 1000) / 10) : "—"} sub={`${n(impact.renewalsOnTime12)} dari ${n(impact.renewals12)} perpanjangan`} />
          <Impactor k="Case selesai (12 bln)" v={n(impact.casesClosed12)} sub={impact.exposureClosed12 ? `eksposur ${money(impact.exposureClosed12)} tertangani` : "eksposur tertangani"} />
        </div>
      )}
    </section>
  );
}

function Fact({ k, v, sub, tone, href, small }: { k: string; v: string; sub?: string; tone?: string; href: string; small?: boolean }) {
  return (
    <Link href={href} scroll={false} className="group flex items-baseline justify-between gap-3 text-white hover:no-underline">
      <dt className="text-[13px] text-white/70 group-hover:text-white">{k}{sub && <span className="block text-[11.5px] text-white/45">{sub}</span>}</dt>
      <dd className={cx("font-display shrink-0 font-semibold", small ? "text-[15px]" : "text-[20px]", tone)}>{v}</dd>
    </Link>
  );
}

function Impactor({ k, v, sub }: { k: string; v: string; sub: string }) {
  return (
    <div className="border-white/10 px-6 py-4 [&:not(:first-child)]:border-l">
      <div className="text-[11.5px] font-semibold tracking-[0.06em] text-white/55 uppercase">{k}</div>
      <div className="font-display mt-1 text-[26px] leading-tight font-semibold">{v}</div>
      <div className="truncate text-[12px] text-white/55">{sub}</div>
    </div>
  );
}

/** Brand × main document: share of outlets that comply. The management view of where the work is. */
export function BrandDocHeatmap({ units, types, href }: { units: UnitCompliance[]; types: DocType[]; href: (patch: Record<string, string | undefined>) => string }) {
  const outlets = units.filter((u) => u.scope === "outlet");
  const cols = types.filter((t) => t.scope === "outlet" && !t.parent_id);
  const subsOf = (id: number) => types.filter((t) => t.parent_id === id).map((t) => t.id);
  const rows = [...new Set(outlets.map(groupOf))].map((g) => {
    const us = outlets.filter((u) => groupOf(u) === g);
    const cells = cols.map((t) => {
      // A main permit counts together with its prerequisites (e.g. SLHS with its four tests).
      const ids = new Set([t.id, ...subsOf(t.id)]);
      const ds = us.flatMap((u) => u.docs.filter((d) => ids.has(d.typeId)));
      return ds.length ? Math.round((ds.filter((d) => complies(d.status)).length / ds.length) * 1000) / 10 : null;
    });
    return { g, n: us.length, pct: summarize(us).pct, cells };
  }).sort((a, b) => a.pct - b.pct);
  if (!rows.length || !cols.length) return null;
  return (
    <section className="card min-w-0 overflow-hidden">
      <header className="flex flex-wrap items-end justify-between gap-3 px-5 pt-4 pb-3">
        <div>
          <h2 className="font-display text-[19px] font-semibold">Peta kepatuhan brand × dokumen</h2>
          <p className="text-[12.5px] text-ink-3">Persentase outlet yang comply per jenis dokumen (termasuk prasyaratnya). Klik kotak untuk melihat outletnya.</p>
        </div>
        <div className="flex items-center gap-1.5 text-[11.5px] text-ink-2" aria-hidden="true">
          {[[40, "<50"], [60, "50–69"], [78, "70–84"], [90, "85–94"], [98, "≥95"]].map(([p, l]) => (
            <span key={l} className="inline-flex items-center gap-1"><span className="h-3 w-5 rounded-[3px]" style={{ background: heat(Number(p)).bg }} />{l}</span>
          ))}
        </div>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-separate border-spacing-[3px] px-3 pb-3 text-[12.5px]">
          <thead>
            <tr>
              <th className="px-2 py-1.5 text-left text-[11px] font-semibold tracking-[0.04em] text-ink-3 uppercase">Brand</th>
              <th className="px-1 py-1.5 text-right text-[11px] font-semibold tracking-[0.04em] text-ink-3 uppercase">Total</th>
              {cols.map((t) => (
                <th key={t.id} title={t.name} className="px-1 py-1.5 text-center align-bottom text-[11px] leading-tight font-semibold text-ink-2">
                  <span className="block text-[10px] text-ink-3">{t.tracker_no}</span>{t.name.replace(/\s*\(.*\)/, "").replace("NIB / Perijinan Usaha", "NIB").replace("Sertifikat Standar / SSU", "SSU").replace("Iuran Keanggotaan PHRI", "PHRI").replace("WALAP / WLKP", "WLKP").replace("Retribusi Kebersihan", "Retribusi").replace("Izin Reklame", "Reklame")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.g}>
                <th scope="row" className="px-2 py-1 text-left font-semibold whitespace-nowrap text-ink">
                  <Link href={href({ g: r.g, doc: undefined })} scroll={false} className="text-ink hover:text-brand">{r.g}</Link> <span className="font-normal text-ink-3">· {r.n}</span>
                </th>
                <td className="px-1 py-1 text-right"><span className="font-display text-[15px] font-semibold">{pctText(r.pct)}</span></td>
                {r.cells.map((p, i) => {
                  const c = heat(p);
                  return (
                    <td key={cols[i].id} className="p-0">
                      {p === null ? <span className="block h-8 rounded-[5px]" style={{ background: c.bg }} /> : (
                        <Link href={href({ g: r.g, doc: cols[i].code, st: undefined })} scroll={false} title={`${r.g} · ${cols[i].name}: ${pctText(p)} outlet comply`}
                          className="grid h-8 min-w-[52px] place-items-center rounded-[5px] text-[12px] font-semibold tabular-nums hover:no-underline hover:ring-2 hover:ring-ink/30"
                          style={{ background: c.bg, color: c.fg }}>{Math.round(p)}</Link>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

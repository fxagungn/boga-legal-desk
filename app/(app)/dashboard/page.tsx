import Link from "next/link";
import { AlertTriangle, ArrowRight, Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { daysText, inWindow, listPermits, needsAck, RENEWAL_LABEL, TIME_CHIP, timeStatus, type PermitRow } from "@/lib/ldms/permits";
import { listCases, RISK_CHIP } from "@/lib/ldms/cases";
import { agreementAlerts, listAgreements, type AgreementRow } from "@/lib/ldms/agreements";
import { listInspections, type InspectionRow } from "@/lib/ldms/history";
import { complianceMatrix, listSnapshots, recordSnapshot } from "@/lib/ldms/compliance";
import { loadImpact } from "@/lib/ldms/impact";
import { BrandDocHeatmap, ExecutiveSummary } from "@/components/dashboard/Executive";
import { can, getAccessCtx, isSuperAdmin } from "@/lib/access";
import { currentMember } from "@/lib/repo";
import { NAV_ITEMS } from "@/lib/nav";
import { cx } from "@/components/ui";
import { GlobalSearch } from "@/components/dashboard/GlobalSearch";
import { boardHref, ComplianceBoard, type ComplianceSP } from "@/components/dashboard/ComplianceBoard";

export const dynamic = "force-dynamic";

const urgency = (p: PermitRow) => (needsAck(p) ? -1000 : 0) + (p.days ?? 1e6);
const RISKS = ["Critical", "Tinggi", "Sedang", "Rendah"] as const;

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ denied?: string; q?: string } & ComplianceSP> }) {
  const me = (await currentMember())!;
  const access = await getAccessCtx();
  const canView = (m: Parameters<typeof can>[2]) => can(access, me, m, "view");
  if (!canView("dashboard")) {
    // Not everyone gets the dashboard (e.g. a cohort that only reads the Knowledge Base): open their first module instead.
    const first = NAV_ITEMS.find((i) => i.href !== "/dashboard" && !i.legal && (i.superAdmin ? isSuperAdmin(me) : !i.module || canView(i.module)));
    redirect(first?.href ?? "/settings");
  }
  const sp = await searchParams;
  const permitOk = canView("permit"), agrOk = canView("agreement"), inspOk = canView("inspection"), casesOk = canView("cases");
  const [permits, cases, matrix, agreements, inspections] = await Promise.all([
    permitOk ? listPermits() : Promise.resolve([] as PermitRow[]),
    casesOk ? listCases() : Promise.resolve([]),
    permitOk ? complianceMatrix() : Promise.resolve(null),
    agrOk ? listAgreements() : Promise.resolve([] as AgreementRow[]),
    inspOk ? listInspections() : Promise.resolve([] as InspectionRow[]),
  ]);
  const alerts = agrOk ? await agreementAlerts(agreements) : [];
  // Today's compliance snapshot feeds the trend line (written once a day, on the first visit or by the daily job).
  if (matrix) await recordSnapshot(matrix.units).catch(() => undefined);
  const [snapshots, impact] = await Promise.all([matrix ? listSnapshots(365) : Promise.resolve([]), loadImpact().catch(() => null)]);
  const href = boardHref(sp);
  const openCases = cases.filter((c) => c.status !== "selesai");
  const overdue = permits.filter((p) => p.days !== null && p.days < 0);
  const action = permits.filter((p) => inWindow(p) || needsAck(p)).sort((a, b) => urgency(a) - urgency(b));

  const wib = new Date(Date.now() + 7 * 3600_000);
  const h = wib.getUTCHours();
  const greeting = h < 11 ? "Selamat pagi" : h < 15 ? "Selamat siang" : h < 18 ? "Selamat sore" : "Selamat malam";
  const today = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).format(new Date());
  const parts = [
    permitOk && action.length ? `${action.length} izin perlu tindakan` : null,
    permitOk && overdue.length ? `${overdue.length} izin kedaluwarsa` : null,
    openCases.length ? `${openCases.length} case berjalan` : null,
    openCases.some((c) => c.risk === "Critical") ? `${openCases.filter((c) => c.risk === "Critical").length} case Critical` : null,
  ].filter(Boolean);
  const summary = parts.length ? `Hari ini: ${parts.join(" · ")}.` : "Tidak ada yang mendesak hari ini.";
  const canEdit = (m: Parameters<typeof can>[2]) => can(access, me, m, "edit");
  const quick = [
    permitOk && action.length ? { href: "/perizinan?t=aksi&pic=all", label: "Lihat izin mendesak", icon: <AlertTriangle size={14} />, primary: true } : null,
    canEdit("cases") ? { href: "/cases?new=1", label: "Case baru", icon: <Plus size={14} />, primary: false } : null,
    canEdit("inspection") ? { href: "/pemeriksaan?new=1", label: "Catat pemeriksaan", icon: <Plus size={14} />, primary: false } : null,
  ].filter((x) => x !== null) as { href: string; label: string; icon: React.ReactElement; primary: boolean }[];

  // Data Record summaries.
  const buckets = [
    { label: "Overdue", t: "overdue", n: overdue.length, bar: "#C81E1E" },
    { label: "≤30 hari", t: "d30", n: permits.filter((p) => p.days !== null && p.days >= 0 && p.days <= 30).length, bar: "#E9A93C" },
    { label: "31-90 hari", t: "", n: permits.filter((p) => p.days !== null && p.days > 30 && p.days <= 90).length, bar: "#D9CE72" },
    { label: ">90 hari", t: "", n: permits.filter((p) => p.days === null || p.days > 90).length, bar: "#BFCCC4" },
  ];
  const maxB = Math.max(1, ...buckets.map((b) => b.n));
  const activeAgr = agreements.filter((a) => a.status === "aktif");
  const agrEnding = activeAgr.filter((a) => a.days !== null && a.days >= 0 && a.days <= 90);
  const agrLapsed = activeAgr.filter((a) => a.days !== null && a.days < 0);
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const insp12 = inspections.filter((i) => i.insp_date >= yearAgo);
  const inspOpen = inspections.filter((i) => !i.closed_at && i.result !== "Sesuai");
  const year = String(wib.getUTCFullYear());

  const dataRecord = (
      (permitOk || agrOk || inspOk || casesOk) && (
        <section aria-label="Data Record">
          <h2 className="font-display mb-3 text-[19px] font-semibold">Data Record</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
            {permitOk && (
              <Panel title="Permit & License" href="/perizinan?pic=all" stat={permits.length} statLabel="izin tercatat">
                <ul className="space-y-2">
                  {buckets.map((b) => (
                    <li key={b.label}>
                      <Link href={b.t ? `/perizinan?t=${b.t}&pic=all` : "/perizinan?pic=all"} className="grid grid-cols-[70px_1fr_36px] items-center gap-2 hover:no-underline">
                        <span className="font-mono text-[11.5px] font-semibold text-ink-2">{b.label}</span>
                        <span className="h-[14px] overflow-hidden rounded bg-mute-bg"><span className="block h-full rounded" style={{ width: `${Math.max(3, Math.round((b.n / maxB) * 100))}%`, background: b.bar }} /></span>
                        <span className="text-right font-mono text-[13px] font-semibold text-ink">{b.n}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Line href="/perizinan?t=aksi&pic=all" label="Perlu tindakan" value={action.length} tone={action.length ? "text-danger" : undefined} />
              </Panel>
            )}
            {agrOk && (
              <Panel title="MLA · ULA · PKS" href="/perjanjian" stat={activeAgr.length} statLabel="perjanjian aktif">
                <Line href="/perjanjian?tab=MLA" label="MLA aktif" value={activeAgr.filter((a) => a.kind === "MLA").length} />
                <Line href="/perjanjian?tab=ULA" label="ULA/SULA aktif" value={activeAgr.filter((a) => a.kind === "ULA").length} />
                <Line href="/perjanjian?tab=PKS" label="PKS/NDA/KOL aktif" value={activeAgr.filter((a) => a.kind === "PKS").length} />
                <Line href="/perjanjian" label="Berakhir ≤90 hari" value={agrEnding.length} tone={agrEnding.length ? "text-[#8a5a0b]" : undefined} />
                <Line href="/perjanjian" label="Lewat masa berlaku" value={agrLapsed.length} tone={agrLapsed.length ? "text-danger" : undefined} />
                <Line href="/perjanjian" label="Peringatan validator" value={alerts.length} tone={alerts.some((a) => a.level === "bad") ? "text-danger" : undefined} />
              </Panel>
            )}
            {inspOk && (
              <Panel title="Government Inspection" href="/pemeriksaan" stat={insp12.length} statLabel="pemeriksaan 12 bulan">
                <Line href="/pemeriksaan" label="Tindak lanjut terbuka" value={inspOpen.length} tone={inspOpen.length ? "text-[#8a5a0b]" : undefined} />
                <Line href="/pemeriksaan" label="Temuan mayor (12 bln)" value={insp12.filter((i) => i.result === "Temuan mayor").length} />
                <Line href="/pemeriksaan" label="Sanksi administratif (12 bln)" value={insp12.filter((i) => i.result === "Sanksi administratif").length} tone={insp12.some((i) => i.result === "Sanksi administratif") ? "text-danger" : undefined} />
                <Line href="/pemeriksaan" label="Sesuai (12 bln)" value={insp12.filter((i) => i.result === "Sesuai").length} />
              </Panel>
            )}
            {casesOk && (
              <Panel title="Cases" href="/cases" stat={openCases.length} statLabel="case berjalan">
                {RISKS.map((r) => (
                  <Line key={r} href="/cases" label={<><span className={cx("mr-1.5 inline-block rounded px-1.5 py-px text-[10.5px] font-bold", RISK_CHIP[r])}>{r}</span>berjalan</>} value={openCases.filter((c) => c.risk === r).length} />
                ))}
                <Line href="/cases?s=semua" label={`Selesai ${year}`} value={cases.filter((c) => c.status === "selesai" && (c.closed_at ?? "").startsWith(year)).length} />
              </Panel>
            )}
          </div>
        </section>
      )
  );

  return (
    <div className="space-y-5">
      {sp.denied && <p className="rounded-xl border border-warn/20 bg-warn-bg px-4 py-2.5 text-[13px] text-warn">Anda tidak punya akses ke halaman itu.</p>}

      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[13px] font-medium text-ink-3">{today}</p>
          <h2 className="font-display mt-0.5 text-[30px] leading-tight font-semibold">{greeting}, {me.name.split(" ")[0]}</h2>
          <p className="mt-1 text-[13.5px] text-ink-2">{summary}</p>
        </div>
        {quick.length > 0 && (
          <nav className="flex flex-wrap gap-2" aria-label="Aksi cepat">
            {quick.map((x) => <Link key={x.href} href={x.href} className={cx("btn btn-sm", x.primary && "btn-primary")}>{x.icon}{x.label}</Link>)}
          </nav>
        )}
      </section>

      <GlobalSearch initialQuery={sp.q ?? ""} />

      {matrix ? (
        <ComplianceBoard sp={sp} units={matrix.units} types={matrix.types} editable={canEdit("permit") && me.role !== "viewer"}
          top={<>
            <ExecutiveSummary units={matrix.units} types={matrix.types} snapshots={snapshots} impact={impact} href={href} />
            <BrandDocHeatmap units={matrix.units} types={matrix.types} href={href} />
          </>}>{dataRecord}</ComplianceBoard>
      ) : dataRecord}

      {permitOk && action.length > 0 && (
        <section className="card overflow-hidden">
          <header className="flex items-center justify-between gap-3 px-5 py-3.5">
            <h2 className="font-display text-[19px] font-semibold">Izin butuh tindakan</h2>
            <Link href="/perizinan?t=aksi&pic=all" className="text-[13px] font-semibold">Lihat semua ({action.length})</Link>
          </header>
          <ul className="divide-y divide-line-2 border-t border-line-2">
            {action.slice(0, 6).map((p) => (
              <li key={p.id}>
                <Link href={`/perizinan?pic=all&d=${p.code}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-[#fafbfc] hover:no-underline">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-bold text-ink">{p.type_name}</div>
                    <div className="truncate text-[12px] text-ink-3">{p.unit_name} · {needsAck(p) ? "Somasi belum ack" : RENEWAL_LABEL[p.renewal_status]}</div>
                  </div>
                  <span className={cx("inline-block shrink-0 rounded-md px-2 py-[3px] font-mono text-[11px] font-semibold whitespace-nowrap", TIME_CHIP[timeStatus(p.days)])}>{daysText(p.days)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Panel({ title, href, stat, statLabel, children }: { title: string; href: string; stat: number; statLabel: string; children: React.ReactNode }) {
  return (
    <section className="card flex flex-col p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[14px] font-semibold">{title}</h3>
        <Link href={href} className="inline-flex items-center gap-1 text-[12.5px] font-semibold">Buka <ArrowRight size={13} /></Link>
      </div>
      <div className="mt-2 flex items-baseline gap-1.5"><span className="font-display text-[30px] leading-none font-semibold">{stat.toLocaleString("id-ID")}</span><span className="text-[12px] text-ink-3">{statLabel}</span></div>
      <div className="mt-3 space-y-1.5 border-t border-line-2 pt-3">{children}</div>
    </section>
  );
}

function Line({ href, label, value, tone }: { href: string; label: React.ReactNode; value: number; tone?: string }) {
  return (
    <Link href={href} className="flex items-center justify-between gap-2 rounded-md px-1 py-0.5 text-[13px] text-ink-2 hover:bg-[#fafbfc] hover:no-underline">
      <span className="min-w-0 truncate">{label}</span>
      <span className={cx("font-mono text-[13px] font-semibold", tone ?? "text-ink")}>{value.toLocaleString("id-ID")}</span>
    </Link>
  );
}

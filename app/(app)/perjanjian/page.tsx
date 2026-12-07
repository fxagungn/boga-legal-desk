import Link from "next/link";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { pageGuard } from "@/lib/guard";
import { query } from "@/lib/db";
import { listMembers } from "@/lib/repo";
import { listUnits, shortName } from "@/lib/ldms/permits";
import { AGR_KINDS, AGR_LABEL, AGR_LONG, AGR_RULE, agrChip, agreementAlerts, CATEGORIES, CATEGORY_LONG, listAgreements, type AgreementRow, type AgrCategory, type AgrKind } from "@/lib/ldms/agreements";
import { money } from "@/lib/format";
import { formatDate } from "@/lib/time";
import { cx } from "@/components/ui";
import { Banner, DemoBadge, Drawer, Fact, Kpi, MonoChip, NotesSection } from "@/components/ldms/bits";
import { AgreementForm } from "@/components/ldms/AgreementForm";
import { FilesSection } from "@/components/ldms/Files";

export const dynamic = "force-dynamic";

function fee(x: string | null, ccy: string) {
  return x ? money(Number(x), ccy) : "—";
}

function fields(a: AgreementRow): [string, React.ReactNode][] {
  const ccy = a.currency;
  const end: [string, React.ReactNode] = ["Berakhir", a.end_date ? formatDate(a.end_date) : "—"];
  const start: [string, React.ReactNode] = ["Mulai", a.start_date ? formatDate(a.start_date) : "—"];
  const any: [string, React.ReactNode] = ["Any fee", a.other_fee ? <>{fee(a.other_fee, ccy)}{a.other_fee_note ? <span className="text-ink-3"> · {a.other_fee_note}</span> : null}</> : a.other_fee_note ?? "—"];
  const roy: [string, React.ReactNode] = ["Royalty", a.royalty_pct ? `${Number(a.royalty_pct)}% net sales (${ccy})` : "—"];
  const notice: [string, React.ReactNode] = ["Notice", a.notice_days ? `${a.notice_days} hari sebelum berakhir` : "—"];
  switch (a.category) {
    case "MLA": return [["Brand", a.brand], ["Principal", a.principal], ["Territory", a.territory], ["Tenor", a.tenor], ["License / Preparation Fee", fee(a.value, ccy)], any, roy, notice, start, end];
    case "ULA": return [["Outlet", a.unit_name], ["Lokasi", [a.location, a.city].filter(Boolean).join(", ") || "—"], ["MLA induk", a.parent_code], ["Tenor", a.tenor], ["Unit fee", fee(a.unit_fee, ccy)], any, roy, ["Kurs acuan", a.fx_ref], notice, start, end];
    case "SULA": return [["ULA yang diubah", a.parent_code], ["Outlet", a.unit_name], ["Lokasi", [a.location, a.city].filter(Boolean).join(", ") || "—"], ["Unit fee", fee(a.unit_fee, ccy)], any, start, end];
    case "PKS": return [["Counterparty", a.counterparty], ["Sifat", a.nature], ["Nilai komitmen", fee(a.value, ccy)], ["Termination", a.termination_clause], notice, start, end];
    case "NDA": return [["Counterparty", a.counterparty], ["Tujuan", a.nature], start, end];
    case "KOL": return [["KOL", a.counterparty], ["Campaign", a.nature], ["Nilai", fee(a.value, ccy)], start, end];
    default: return [["Counterparty", a.counterparty], end];
  }
}

const listTitle = (a: AgreementRow) => (a.category === "MLA" ? a.brand ?? a.title : a.category === "ULA" ? a.unit_name ?? a.title : a.title);
const listSub = (a: AgreementRow) =>
  a.category === "SULA" ? `Adendum ${a.parent_code ?? "ULA"}${a.unit_name ? ` · ${a.unit_name}` : ""}`
    : a.category === "ULA" ? [a.parent_code ? `${a.parent_code} · ${a.brand ?? ""}` : "Belum ditautkan ke MLA", a.unit_name ? null : a.location, a.city].filter(Boolean).join(" · ")
    : a.kind === "PKS" ? a.counterparty : a.principal ?? a.counterparty;

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; d?: string; q?: string; c?: string }> }) {
  const { me, can } = await pageGuard("agreement");
  const sp = await searchParams;
  const all = await listAgreements();
  const sel = sp.d ? all.find((a) => a.code.toUpperCase() === sp.d!.toUpperCase()) ?? null : null;
  const tab = (AGR_KINDS.includes(sp.tab as AgrKind) ? sp.tab : sel?.kind ?? "MLA") as AgrKind;
  const q = (sp.q ?? "").toLowerCase();
  const cat = CATEGORIES[tab].includes(sp.c as AgrCategory) ? (sp.c as AgrCategory) : null;
  const rows = all.filter((a) => a.kind === tab && (!cat || a.category === cat) && (!q || [a.code, a.title, a.counterparty, a.location, a.city, a.brand, a.unit_name, a.nature].filter(Boolean).join(" ").toLowerCase().includes(q)));
  const [alerts, members, units, brands] = await Promise.all([
    agreementAlerts(all), listMembers(true), listUnits(),
    query<{ id: number; name: string; has_principal: boolean }>(`select id, name, has_principal from brands where active order by name`),
  ]);
  const parents = all.filter((a) => a.category === "MLA" || a.category === "ULA")
    .map((a) => ({ id: a.id, code: a.code, brand: a.brand, title: a.title, unit_name: a.unit_name, category: a.category }));
  const formProps = { members: members.map((m) => ({ id: m.id, name: m.name })), meId: me.id, brands, units: units.map((u) => ({ id: u.id, name: u.name, scope: u.scope, brand: u.brand })), parents };
  const active = all.filter((a) => a.status === "aktif");
  const ending90 = active.filter((a) => a.days !== null && a.days >= 0 && a.days <= 90).length;
  const principalOutlets = units.filter((u) => u.scope === "outlet" && brands.find((b) => b.name === u.brand)?.has_principal).length;
  const editable = can("agreement", "edit");
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ tab, c: cat ?? undefined, q: sp.q, ...patch })) if (v) p.set(k, v);
    return `/perjanjian?${p}`;
  };

  const ulaOk = new Set(active.filter((a) => a.category === "ULA" && (a.days ?? 0) >= 0).map((a) => a.unit_id ?? `x${a.id}`)).size;
  return (
    <div className="space-y-4">
      <section className="grid grid-cols-3 gap-3">
        <Kpi label="MLA aktif" value={active.filter((a) => a.category === "MLA").length} />
        <Kpi label="ULA berlaku" value={ulaOk} unit={`/ ${principalOutlets}`} tone={ulaOk < principalOutlets ? "text-danger" : "text-ok"} />
        <Kpi label="Berakhir ≤90 hari" value={ending90} tone={ending90 ? "text-danger" : undefined} />
      </section>

      {alerts.length > 0 && (
        <details className="group rounded-xl border border-danger-line bg-danger-subtle px-4 py-3 text-[13px] text-danger-deep">
          <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold"><AlertTriangle size={16} /> {alerts.length} peringatan validator <span className="ml-auto text-[12px] font-normal group-open:hidden">Lihat</span></summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5">{alerts.map((x, i) => <li key={i}>{x.text}</li>)}</ul>
        </details>
      )}

      <section className="card flex flex-wrap items-center gap-2 p-3.5">
        {AGR_KINDS.map((k) => (
          <Link key={k} href={`/perjanjian?tab=${k}`} title={AGR_RULE[k]} aria-current={tab === k ? "page" : undefined}
            className={cx("inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold hover:no-underline", tab === k ? "border-brand-line bg-brand-subtle text-brand-hover" : "border-line text-ink-2 hover:text-ink")}>
            {AGR_LABEL[k]} <span className="font-mono text-[11px] text-ink-3">{all.filter((a) => a.kind === k).length}</span>
          </Link>
        ))}
        {CATEGORIES[tab].length > 1 && (
          <div className="flex items-center gap-1 rounded-lg bg-bg p-0.5 text-[12.5px]">
            {[null, ...CATEGORIES[tab]].map((c) => (
              <Link key={c ?? "all"} href={href({ c: c ?? undefined, d: undefined })} scroll={false} aria-current={cat === c ? "true" : undefined}
                className={cx("rounded-md px-2.5 py-1 font-semibold hover:no-underline", cat === c ? "bg-white text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>
                {c ?? "Semua"}
              </Link>
            ))}
          </div>
        )}
        <form className="flex min-w-[180px] flex-1 items-center gap-2" method="get">
          <input type="hidden" name="tab" value={tab} />
          {cat && <input type="hidden" name="c" value={cat} />}
          <label className="sr-only" htmlFor="agq">Cari</label>
          <input id="agq" name="q" defaultValue={sp.q} placeholder="Cari…" className="input h-9 flex-1" />
        </form>
        {editable && <AgreementForm kind={tab} {...formProps} />}
      </section>

      {rows.length === 0 ? <p className="card px-5 py-10 text-center text-[13.5px] text-ink-2">Belum ada {cat ? CATEGORY_LONG[cat] : AGR_LONG[tab]}.</p> : (
        <ul className="card divide-y divide-line-2 overflow-hidden">
          {rows.map((a) => {
            const c = agrChip(a.days);
            return (
              <li key={a.id}>
                <Link href={href({ d: a.code })} scroll={false} id={a.code} className={cx("flex items-center gap-3 px-5 py-3 hover:bg-[#fafbfc] hover:no-underline", sel?.id === a.id && "bg-brand-subtle")}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {CATEGORIES[a.kind].length > 1 && <span className="shrink-0 rounded-[5px] bg-mute-bg px-1.5 py-px font-mono text-[10.5px] font-bold text-ink-2">{a.category}</span>}
                      <span className="truncate font-bold text-ink">{listTitle(a)}</span>
                    </div>
                    <div className="truncate text-[12px] text-ink-3">{listSub(a)}{a.file_count ? <span className="ml-1.5">· {a.file_count} file</span> : null}</div>
                  </div>
                  {a.is_demo && <span className="hidden sm:inline"><DemoBadge /></span>}
                  <MonoChip cls={c.cls}>{c.text}</MonoChip>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {sel && (
        <Drawer closeHref={href({ d: undefined })} label={`Detail ${sel.code}`} header={
          <>
            <div className="font-mono text-[12px] font-semibold text-ink-3">{sel.code} · {CATEGORY_LONG[sel.category]}{sel.is_demo ? " · data contoh" : ""}</div>
            <h2 className="mt-1 text-[19px] leading-snug font-bold">{sel.title}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
              <MonoChip cls={agrChip(sel.days).cls}>{agrChip(sel.days).text}</MonoChip>
              Berakhir <b className="text-ink">{sel.end_date ? formatDate(sel.end_date) : "—"}</b> · PIC {shortName(sel.pic_name)}
            </div>
          </>
        }>
          {alerts.filter((x) => x.code === sel.code).map((x, i) => <Banner key={i} tone="warn" icon={AlertTriangle}>{x.text}</Banner>)}
          <section className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-line p-4">
            {fields(sel).map(([k, v]) => <Fact key={k} label={k}>{v}</Fact>)}
            <Fact label="Status">{sel.status === "aktif" ? "Aktif" : "Berakhir"}</Fact>
            {sel.file_url && <Fact label="File (link lama)"><a href={sel.file_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1">Buka di Drive <ExternalLink size={13} /></a></Fact>}
          </section>
          {editable && <div className="flex justify-end"><AgreementForm kind={sel.kind} a={sel} {...formProps} /></div>}
          {(() => {
            const kids = all.filter((x) => x.parent_id === sel.id);
            return kids.length > 0 && (
              <section>
                <h3 className="mb-2 text-[11px] font-bold tracking-[0.6px] text-ink-3 uppercase">{sel.category === "MLA" ? "ULA di bawah MLA ini" : "Adendum (SULA)"} · {kids.length}</h3>
                <ul className="divide-y divide-line-2 rounded-xl border border-line">
                  {kids.map((x) => (
                    <li key={x.id}><Link href={href({ tab: x.kind, c: undefined, d: x.code })} scroll={false} className="flex items-center gap-2 px-3 py-2 text-[13px] hover:bg-[#fafbfc] hover:no-underline">
                      <span className="font-mono text-[11.5px] text-ink-3">{x.code}</span><span className="truncate text-ink">{listTitle(x)}</span>
                      <span className="ml-auto"><MonoChip cls={agrChip(x.days).cls}>{agrChip(x.days).text}</MonoChip></span>
                    </Link></li>
                  ))}
                </ul>
              </section>
            );
          })()}
          <FilesSection entity="agreement" id={sel.id} editable={editable} />
          <NotesSection entity="agreement" id={sel.id} editable={editable} title="Catatan" placeholder="Hasil negosiasi, keputusan perpanjangan…" />
          {sel.updated_by && <p className="text-[12px] text-ink-3">Terakhir diubah: {sel.updated_by}</p>}
        </Drawer>
      )}
    </div>
  );
}

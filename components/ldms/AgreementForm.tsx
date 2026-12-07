"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import type { AgreementRow, AgrCategory, AgrKind } from "@/lib/ldms/agreements";
import { ActionDialog } from "@/components/actions";
import { saveAgreementAction } from "@/app/ldms-actions";

const F = ({ id, label, children, hint }: { id: string; label: string; children: React.ReactNode; hint?: string }) => (
  <div><label className="label" htmlFor={id}>{label}</label>{children}{hint && <p className="hint">{hint}</p>}</div>
);

const CATS: Record<AgrKind, AgrCategory[]> = { MLA: ["MLA"], ULA: ["ULA", "SULA"], PKS: ["PKS", "NDA", "KOL"], PSM: ["PSM"] };
const CAT_HINT: Partial<Record<AgrCategory, string>> = {
  ULA: "Lisensi satu outlet di bawah MLA.",
  SULA: "Adendum atas ULA: perubahan lokasi, perpanjangan, atau ketentuan lain.",
  NDA: "Perjanjian kerahasiaan.",
  KOL: "Form persetujuan kerja sama KOL / influencer.",
};

type Opt = { id: number; name: string };
type Unit = { id: number; name: string; scope: string; brand: string | null };
type Brand = { id: number; name: string; has_principal: boolean };
type Parent = { id: number; code: string; brand: string | null; title: string; unit_name: string | null; category: AgrCategory };

/** Add (kind given, no `a`) or edit an agreement. Fields depend on the category (MLA · ULA/SULA · PKS/NDA/KOL). */
export function AgreementForm({ kind, a, members, meId, brands, units, parents }: {
  kind: AgrKind; a?: AgreementRow; members: Opt[]; meId: number; brands: Brand[]; units: Unit[]; parents: Parent[];
}) {
  const k = a?.kind ?? kind;
  const [cat, setCat] = useState<AgrCategory>(a?.category ?? CATS[k][0]);
  const v = (x: string | null | undefined) => x ?? "";
  const n = (x: string | null | undefined) => (x ? Number(x).toLocaleString("id-ID") : "");
  const id = a?.id ?? 0;
  const p = (s: string) => `ag${id}-${s}`;
  const mlas = parents.filter((x) => x.category === "MLA");
  const ulas = parents.filter((x) => x.category === "ULA" && x.id !== id);
  const principalBrands = new Set(brands.filter((b) => b.has_principal).map((b) => b.name));
  const isLicense = cat === "MLA" || cat === "ULA" || cat === "SULA";
  const ccyDefault = a?.currency ?? (isLicense ? "USD" : "IDR");
  return (
    <ActionDialog action={saveAgreementAction} id={id} wide
      trigger={a ? <><Pencil size={14} /> Ubah</> : <><Plus size={16} /> Tambah {k === "ULA" ? "ULA / SULA" : k === "PKS" ? "PKS / NDA / KOL" : k}</>} triggerClass={a ? "btn btn-sm" : "btn btn-primary"}
      title={a ? `Ubah ${a.code}` : `Tambah ${k === "MLA" ? "MLA" : "perjanjian"}`} desc={a ? a.title : undefined} submit="Simpan">
      <input type="hidden" name="kind" value={k} />
      <div className="grid max-h-[62vh] gap-3 overflow-y-auto pr-1">
        {CATS[k].length > 1 && (
          <F id={p("cat")} label="Kategori" hint={CAT_HINT[cat]}>
            <div className="flex gap-2" role="radiogroup" aria-label="Kategori">
              {CATS[k].map((c) => (
                <label key={c} className={`flex h-9 flex-1 cursor-pointer items-center justify-center rounded-lg border text-[13px] font-semibold ${cat === c ? "border-brand bg-brand-subtle text-brand" : "border-line text-ink-2"}`}>
                  <input type="radio" name="category" value={c} checked={cat === c} onChange={() => setCat(c)} className="sr-only" />
                  {c}
                </label>
              ))}
            </div>
          </F>
        )}
        {CATS[k].length === 1 && <input type="hidden" name="category" value={cat} />}
        <F id={p("title")} label="Judul"><input id={p("title")} name="title" required defaultValue={v(a?.title)} className="input" /></F>

        {cat === "MLA" && (
          <>
            <F id={p("brand")} label="Brand berprincipal" hint={principalBrands.size ? undefined : "Belum ada brand berprincipal. Tandai di Pengaturan › Master data."}>
              <select id={p("brand")} name="brand_id" required defaultValue={a?.brand_id ?? ""} className="input">
                <option value="" disabled>Pilih brand…</option>
                {brands.filter((b) => b.has_principal).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </F>
            <F id={p("pr")} label="Principal (licensor)"><input id={p("pr")} name="principal" defaultValue={v(a?.principal)} className="input" /></F>
            <F id={p("ter")} label="Territory"><input id={p("ter")} name="territory" defaultValue={v(a?.territory) || "Republik Indonesia — eksklusif"} className="input" /></F>
          </>
        )}

        {cat === "ULA" && (
          <>
            <F id={p("mla")} label="MLA induk">
              <select id={p("mla")} name="parent_id" required defaultValue={a?.category === "ULA" ? a.parent_id ?? "" : ""} className="input">
                <option value="" disabled>Pilih MLA…</option>
                {mlas.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.brand ?? m.title}</option>)}
              </select>
            </F>
            <F id={p("unit")} label="Outlet">
              <select id={p("unit")} name="unit_id" required defaultValue={a?.unit_id ?? ""} className="input">
                <option value="" disabled>Pilih outlet…</option>
                {units.filter((u) => u.scope === "outlet" && u.brand && principalBrands.has(u.brand)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </F>
          </>
        )}

        {cat === "SULA" && (
          <F id={p("ula")} label="ULA yang diubah" hint="Outlet dan brand mengikuti ULA ini.">
            <select id={p("ula")} name="parent_id" required defaultValue={a?.category === "SULA" ? a.parent_id ?? "" : ""} className="input">
              <option value="" disabled>Pilih ULA…</option>
              {ulas.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.unit_name ?? u.title}</option>)}
            </select>
          </F>
        )}

        {(cat === "ULA" || cat === "SULA") && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <F id={p("loc")} label="Lokasi (mal)"><input id={p("loc")} name="location" defaultValue={v(a?.location)} className="input" /></F>
              <F id={p("city")} label="Kota"><input id={p("city")} name="city" defaultValue={v(a?.city)} className="input" /></F>
            </div>
            <F id={p("fx")} label="Kurs acuan"><input id={p("fx")} name="fx_ref" defaultValue={v(a?.fx_ref) || "Kurs tengah BI tanggal invoice"} className="input" /></F>
          </>
        )}

        {(k === "PKS" || k === "PSM") && (
          <F id={p("cp")} label={k === "PSM" ? "Lessor (pengelola mal)" : cat === "KOL" ? "KOL / influencer" : "Counterparty"}><input id={p("cp")} name="counterparty" defaultValue={v(a?.counterparty)} className="input" /></F>
        )}
        {k === "PKS" && <F id={p("nat")} label={cat === "KOL" ? "Campaign" : "Sifat"}><input id={p("nat")} name="nature" defaultValue={v(a?.nature)} className="input" placeholder={cat === "KOL" ? "Nama campaign · brand" : cat === "NDA" ? "Tujuan kerahasiaan" : "Jasa / Supply · tenor"} /></F>}

        <div className="grid grid-cols-2 gap-3">
          <F id={p("start")} label="Mulai"><input id={p("start")} name="start_date" type="date" defaultValue={v(a?.start_date)} className="input" /></F>
          <F id={p("end")} label="Berakhir"><input id={p("end")} name="end_date" type="date" required={cat === "MLA" || cat === "ULA" || cat === "PKS"} defaultValue={v(a?.end_date)} className="input" /></F>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <F id={p("notice")} label="Notice (hari sebelum berakhir)"><input id={p("notice")} name="notice_days" inputMode="numeric" defaultValue={a?.notice_days ?? ""} className="input" /></F>
          <F id={p("tenor")} label="Tenor"><input id={p("tenor")} name="tenor" defaultValue={v(a?.tenor)} className="input" /></F>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <F id={p("ccy")} label="Mata uang">
            <select id={p("ccy")} name="currency" defaultValue={ccyDefault} className="input">
              {["IDR", "USD", "SGD", "JPY"].map((c) => <option key={c}>{c}</option>)}
            </select>
          </F>
          {cat === "ULA" || cat === "SULA"
            ? <F id={p("fee")} label="Unit fee"><input id={p("fee")} name="unit_fee" inputMode="numeric" defaultValue={n(a?.unit_fee)} className="input tnum" /></F>
            : <F id={p("val")} label={cat === "MLA" ? "License / Preparation Fee" : k === "PSM" ? "Sewa per tahun" : "Nilai komitmen"}><input id={p("val")} name="value" inputMode="numeric" defaultValue={n(a?.value)} className="input tnum" /></F>}
        </div>
        {isLicense && (
          <>
            <div className="grid grid-cols-[1fr_1.4fr] gap-3">
              <F id={p("of")} label="Any fee"><input id={p("of")} name="other_fee" inputMode="numeric" defaultValue={n(a?.other_fee)} className="input tnum" /></F>
              <F id={p("ofn")} label="Keterangan any fee"><input id={p("ofn")} name="other_fee_note" defaultValue={v(a?.other_fee_note)} className="input" placeholder="mis. Renewal fee, transfer fee" /></F>
            </div>
            <F id={p("roy")} label="Royalty (% net sales)"><input id={p("roy")} name="royalty_pct" inputMode="decimal" defaultValue={v(a?.royalty_pct)} className="input" /></F>
          </>
        )}
        {k === "PKS" && cat === "PKS" && <F id={p("term")} label="Termination clause"><input id={p("term")} name="termination_clause" defaultValue={v(a?.termination_clause)} className="input" /></F>}
        <div className="grid grid-cols-2 gap-3">
          <F id={p("pic")} label="PIC Legal">
            <select id={p("pic")} name="pic_id" defaultValue={a?.pic_id ?? meId} className="input">{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
          </F>
          <F id={p("st")} label="Status">
            <select id={p("st")} name="status" defaultValue={a?.status ?? "aktif"} className="input"><option value="aktif">Aktif</option><option value="berakhir">Berakhir</option></select>
          </F>
        </div>
        <p className="text-[12px] text-ink-3">File kontrak, amandemen, dan legal review dilampirkan setelah disimpan, di bagian File.</p>
      </div>
    </ActionDialog>
  );
}

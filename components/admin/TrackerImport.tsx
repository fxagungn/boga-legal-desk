"use client";

import { useRef, useState } from "react";
import { CheckCircle2, CircleAlert, FileSpreadsheet, Loader2 } from "lucide-react";
import { readXlsx } from "@/lib/xlsx-lite";
import { parseTracker, type TrackerOutlet } from "@/lib/ldms/tracker-parse";
import { applyTrackerAction, previewTrackerAction } from "@/app/tracker-actions";
import type { TrackerPlan } from "@/lib/ldms/tracker";

/**
 * Tracker Perizinan Outlet (.xlsx from Google Sheets: File › Download › Microsoft Excel). The file is read in the browser,
 * LDMS shows what will change, and nothing is written until "Terapkan" is pressed.
 */
export function TrackerImport({ picMap, last }: { picMap: string; last: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [outlets, setOutlets] = useState<TrackerOutlet[] | null>(null);
  const [pics, setPics] = useState(picMap);
  const [plan, setPlan] = useState<TrackerPlan | null>(null);
  const [busy, setBusy] = useState<"" | "read" | "plan" | "apply">("");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<TrackerPlan | null>(null);
  const [previewedPics, setPreviewedPics] = useState<string | null>(null);

  async function pick(f: File | undefined) {
    setErr(null); setPlan(null); setDone(null); setOutlets(null);
    if (!f) return;
    setFileName(f.name); setBusy("read");
    try {
      const sheets = await readXlsx(await f.arrayBuffer());
      const { outlets: o } = parseTracker(sheets);
      if (!o.length) throw new Error("Tidak ada blok outlet (\"KODE | Nama outlet\") yang terbaca. Pastikan file adalah Tracker Perizinan Outlet.");
      setOutlets(o);
      await preview(o, pics);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "File tidak bisa dibaca.");
    } finally {
      setBusy("");
    }
  }

  async function preview(o = outlets, p = pics) {
    if (!o) return;
    setBusy("plan"); setErr(null); setPreviewedPics(p);
    const r = await previewTrackerAction(o, p);
    setBusy("");
    if (r.ok) setPlan(r.plan); else setErr(r.error);
  }

  async function apply() {
    if (!outlets) return;
    setBusy("apply"); setErr(null);
    const r = await applyTrackerAction(outlets, pics, fileName);
    setBusy("");
    if (r.ok) { setDone(r.plan); setPlan(null); } else setErr(r.error);
  }

  const n = (x: number) => x.toLocaleString("id-ID");
  return (
    <section className="card p-5">
      <h2 className="flex items-center gap-2 text-[15px] font-extrabold"><FileSpreadsheet size={18} className="text-brand" /> Impor Tracker Perizinan Outlet</h2>
      <p className="mt-1 text-[13px] text-ink-2">
        Unduh tracker dari Google Sheets (File › Download › Microsoft Excel .xlsx), lalu pilih filenya di sini. LDMS menampilkan perubahan dulu; data baru disimpan setelah Anda klik <b>Terapkan</b>.
        Outlet, 20 jenis izin per outlet, status N/A dan On Hold mengikuti tracker. Outlet LDMS yang tidak ada di tracker tetap aktif, tetapi status dokumennya dikosongkan. Keterangan di tracker masuk sebagai catatan dokumen.
      </p>
      {last && <p className="mt-1 text-[12px] text-ink-3">Impor terakhir: {last}</p>}

      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1.2fr]">
        <div>
          <label className="label" htmlFor="trk-file">File tracker (.xlsx)</label>
          <input ref={input} id="trk-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="input py-1.5"
            onChange={(e) => pick(e.target.files?.[0])} disabled={busy !== ""} />
        </div>
        <div>
          <label className="label" htmlFor="trk-pic">Inisial PIC di tracker</label>
          <input id="trk-pic" className="input" value={pics} onChange={(e) => setPics(e.target.value)} onBlur={() => outlets && pics !== previewedPics && preview()} placeholder="mis. VI = Virgiyanti, JA = Jala, DO = Dola" />
          <p className="mt-1 text-[11.5px] text-ink-3">Inisial = nama depan anggota tim di LDMS, dipisah koma. Disimpan untuk impor berikutnya.</p>
        </div>
      </div>

      {busy && <p className="mt-4 flex items-center gap-2 text-[13px] text-ink-2"><Loader2 size={14} className="animate-spin" />{busy === "read" ? "Membaca file…" : busy === "plan" ? "Menghitung perubahan…" : "Menyimpan ke LDMS…"}</p>}
      {err && <p className="mt-4 flex items-start gap-2 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[13px] text-danger"><CircleAlert size={15} className="mt-0.5 shrink-0" />{err}</p>}

      {plan && outlets && (
        <div className="mt-4 space-y-3 rounded-xl border border-line p-4 text-[13px]">
          <div className="font-bold">Pratinjau · {fileName} · {n(outlets.length)} outlet</div>
          <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
            <li>Izin dibuat: <b>{n(plan.permits.insert)}</b> · diperbarui: <b>{n(plan.permits.update)}</b></li>
            <li>Tidak wajib (N/A): <b>{n(plan.permits.na)}</b> · On Hold: <b>{n(plan.permits.hold)}</b></li>
            <li>Belum ada data: <b>{n(plan.permits.missing)}</b></li>
            <li>Outlet baru: <b>{plan.unitsNew.length}</b> · kode berubah: <b>{plan.unitsRenamed.length}</b> · dikosongkan: <b>{plan.unitsCleared.length}</b></li>
            {(plan.demoPermits ?? 0) > 0 && <li className="sm:col-span-2">Izin contoh (label CONTOH) yang belum pernah diubah dihapus dulu: <b>{n(plan.demoPermits ?? 0)}</b></li>}
            {plan.brandsNew.length > 0 && <li className="sm:col-span-2">Brand baru: <b>{plan.brandsNew.join(", ")}</b></li>}
          </ul>
          <Detail title={`Outlet baru (${plan.unitsNew.length})`} items={plan.unitsNew.map((u) => `${u.code} · ${u.name} · ${u.brand}`)} />
          <Detail title={`Kode outlet berubah (${plan.unitsRenamed.length})`} items={plan.unitsRenamed.map((u) => `${u.from} → ${u.to} · ${u.name}`)} />
          <Detail title={`Outlet LDMS yang tidak ada di tracker: tetap aktif, status dokumennya dikosongkan (${plan.unitsCleared.length})`} items={plan.unitsCleared.map((u) => `${u.code} · ${u.name}`)} />
          {plan.picUnknown.length > 0 && <p className="rounded-lg bg-warn-bg px-3 py-2 text-warn">Inisial PIC belum dikenali: <b>{plan.picUnknown.join(", ")}</b>. Izin tetap diimpor tanpa PIC; lengkapi isian inisial di atas bila perlu.</p>}
          <Detail title={`Catatan data tracker (${plan.warnings.length})`} items={plan.warnings} tone="warn" />
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button type="button" className="btn btn-primary" disabled={busy !== ""} onClick={apply}>Terapkan ke LDMS</button>
            <button type="button" className="btn" disabled={busy !== ""} onClick={() => { setPlan(null); setOutlets(null); if (input.current) input.current.value = ""; }}>Batal</button>
          </div>
        </div>
      )}

      {done && (
        <p className="mt-4 flex items-start gap-2 rounded-lg border border-ok/20 bg-ok-bg px-3 py-2 text-[13px] text-ok">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
          Tracker diterapkan: {n(done.permits.insert)} izin baru, {n(done.permits.update)} diperbarui, {n(done.permits.na)} N/A, {n(done.permits.hold)} On Hold,
          {" "}{done.unitsNew.length} outlet baru, {done.unitsCleared.length} outlet dikosongkan. Lihat hasilnya di Dashboard.
        </p>
      )}
    </section>
  );
}

function Detail({ title, items, tone }: { title: string; items: string[]; tone?: "warn" }) {
  if (!items.length) return null;
  return (
    <details className={tone === "warn" ? "rounded-lg bg-warn-bg/60 px-3 py-2" : "rounded-lg bg-bg px-3 py-2"}>
      <summary className="cursor-pointer font-semibold">{title}</summary>
      <ul className="mt-1.5 max-h-56 list-disc space-y-0.5 overflow-auto pl-5 text-[12.5px] text-ink-2">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </details>
  );
}

"use client";

import { useMemo, useRef, useState } from "react";
import { CheckCircle2, CircleAlert, FolderUp, Loader2, Play } from "lucide-react";
import { deleteDemoAgreementsAction, importDoneAction, importFileAction, importRecordAction, type ImportRecord } from "@/app/import-actions";

type Manifest = { version: number; title?: string; records: ImportRecord[] };
type Log = { tone: "ok" | "warn" | "bad"; text: string };

/**
 * Super Admin import: pick the package folder (manifest.json + files). Records are created in manifest order (parents
 * first), then each file is sent on its own request so no request passes the 4 MB limit.
 */
export function ImportPanel({ demoAgreements }: { demoAgreements: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<Map<string, File>>(new Map());
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dropDemo, setDropDemo] = useState(demoAgreements > 0);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [log, setLog] = useState<Log[]>([]);

  const plan = useMemo(() => {
    if (!manifest) return null;
    const refs = manifest.records.flatMap((r) => r.files.map((f) => f.name));
    const missing = refs.filter((n) => !files.has(n));
    const tooBig = refs.filter((n) => (files.get(n)?.size ?? 0) > 4 * 1024 * 1024);
    return { records: manifest.records.length, files: refs.length, missing, tooBig, steps: manifest.records.length + refs.length };
  }, [manifest, files]);

  async function pick(list: FileList | null) {
    setErr(null); setManifest(null); setLog([]); setDone(0);
    if (!list?.length) return;
    const map = new Map<string, File>();
    let mf: File | null = null;
    for (const f of Array.from(list)) {
      if (f.name === "manifest.json") mf = f;
      else map.set(f.name, f);
    }
    setFiles(map);
    if (!mf) { setErr("manifest.json tidak ada di folder yang dipilih."); return; }
    try {
      const m = JSON.parse(await mf.text()) as Manifest;
      if (!Array.isArray(m.records)) throw new Error();
      setManifest(m);
    } catch {
      setErr("manifest.json tidak bisa dibaca.");
    }
  }

  async function run() {
    if (!manifest || !plan) return;
    setRunning(true); setLog([]); setDone(0);
    const add = (l: Log) => setLog((x) => [...x, l]);
    try {
      if (dropDemo) {
        const d = await deleteDemoAgreementsAction();
        add(d.ok ? { tone: "ok", text: `${d.deleted} perjanjian contoh dihapus.` } : { tone: "bad", text: `Hapus contoh gagal: ${d.error}` });
        if (!d.ok) return;
      }
      for (const r of manifest.records) {
        const res = await importRecordAction(JSON.stringify(r));
        setDone((n) => n + 1);
        if (!res.ok) { add({ tone: "bad", text: `${r.title}: ${res.error}` }); setDone((n) => n + r.files.length); continue; }
        add({ tone: res.warnings.length ? "warn" : "ok", text: `${res.code} ${r.type === "permit" ? "ditautkan" : res.created ? "dibuat" : "diperbarui"} · ${r.title}${r.links?.length ? ` · ${r.links.length} dokumen` : ""}${res.warnings.length ? ` (${res.warnings.join("; ")})` : ""}` });
        for (const ref of r.files) {
          const file = files.get(ref.name);
          if (!file) { add({ tone: "bad", text: `  File tidak ditemukan: ${ref.name}` }); setDone((n) => n + 1); continue; }
          const fd = new FormData();
          fd.set("entity", r.type === "library" ? "library" : "agreement");
          fd.set("id", String(res.id));
          fd.set("key", ref.key);
          if (ref.label) fd.set("label", ref.label);
          fd.set("file", file);
          const up = await importFileAction(fd);
          setDone((n) => n + 1);
          add(up.ok ? { tone: "ok", text: `  ${up.skipped ? "Sudah ada" : "Terunggah"}: ${ref.label ?? ref.name}` } : { tone: "bad", text: `  Gagal ${ref.name}: ${up.error}` });
        }
      }
      await importDoneAction();
      add({ tone: "ok", text: "Selesai." });
    } finally {
      setRunning(false);
    }
  }

  const pct = plan ? Math.round((done / Math.max(1, plan.steps + (dropDemo ? 0 : 0))) * 100) : 0;
  const bad = log.filter((l) => l.tone === "bad").length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-dashed border-brand-line bg-brand-subtle/60 p-5 text-center">
        <FolderUp className="mx-auto text-brand" size={28} />
        <p className="mt-2 text-[14px] font-semibold">Pilih folder paket impor</p>
        <p className="mt-0.5 text-[12.5px] text-ink-3">Folder berisi <code>manifest.json</code> (dan file PDF-nya, bila ada; dokumen di Google Drive cukup ditautkan). File tidak keluar dari browser sampai Anda menekan Mulai.</p>
        <input ref={input} type="file" multiple className="hidden" onChange={(e) => pick(e.target.files)}
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} />
        <button type="button" className="btn btn-primary mt-3" onClick={() => input.current?.click()} disabled={running}>Pilih folder…</button>
      </div>

      {err && <p className="rounded-lg bg-danger-subtle px-3 py-2 text-[13px] text-danger-deep">{err}</p>}

      {manifest && plan && (
        <section className="card p-5">
          <h3 className="text-[15px] font-extrabold">{manifest.title ?? "Paket impor"}</h3>
          <p className="mt-1 text-[13px] text-ink-2">{plan.records} dokumen · {plan.files} file · {manifest.records.reduce((n, r) => n + (r.links?.length ?? 0), 0)} tautan Google Drive{plan.missing.length ? <> · <b className="text-danger">{plan.missing.length} file tidak ada di folder</b></> : null}{plan.tooBig.length ? <> · <b className="text-danger">{plan.tooBig.length} file lebih dari 4 MB</b></> : null}</p>
          <div className="mt-3 max-h-[260px] overflow-auto rounded-lg border border-line">
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 bg-[#fafbfc] text-[10.5px] font-bold tracking-[0.5px] text-ink-3 uppercase"><tr><th className="px-3 py-2 text-left">Jenis</th><th className="px-3 py-2 text-left">Judul</th><th className="px-3 py-2 text-right">File</th></tr></thead>
              <tbody className="divide-y divide-line-2">
                {manifest.records.map((r) => (
                  <tr key={r.key}><td className="px-3 py-1.5 font-mono text-[11.5px]">{r.type === "library" ? r.kind ?? "Repository" : r.type === "permit" ? `Izin ${r.permit_no}` : r.category}</td><td className="px-3 py-1.5">{r.title}</td><td className="px-3 py-1.5 text-right">{r.files.length + (r.links?.length ?? 0)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {demoAgreements > 0 && (
            <label className="mt-3 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={dropDemo} onChange={(e) => setDropDemo(e.target.checked)} disabled={running} className="h-4 w-4 accent-[#1d4ed8]" /> Hapus dulu {demoAgreements} perjanjian contoh (CONTOH)</label>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-primary" onClick={run} disabled={running || plan.missing.length > 0 || plan.tooBig.length > 0}>
              {running ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />} {running ? "Mengimpor…" : "Mulai impor"}
            </button>
            {(running || done > 0) && (
              <div className="flex min-w-[200px] flex-1 items-center gap-2">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-mute-bg"><div className="h-full bg-brand transition-all" style={{ width: `${Math.min(100, pct)}%` }} /></div>
                <span className="font-mono text-[12px] text-ink-3">{Math.min(100, pct)}%</span>
              </div>
            )}
          </div>
          <p className="mt-2 text-[12px] text-ink-3">Aman diulang: dokumen dan file yang sudah masuk diperbarui atau dilewati, tidak dobel.</p>
        </section>
      )}

      {log.length > 0 && (
        <section className="card p-5">
          <h3 className="flex items-center gap-2 text-[14px] font-extrabold">Log impor {!running && (bad ? <span className="text-[12px] font-semibold text-danger">{bad} gagal</span> : <span className="text-[12px] font-semibold text-ok">tanpa error</span>)}</h3>
          <ul className="mt-2 max-h-[320px] space-y-0.5 overflow-auto font-mono text-[11.5px]">
            {log.map((l, i) => (
              <li key={i} className={l.tone === "bad" ? "text-danger" : l.tone === "warn" ? "text-warn" : "text-ink-2"}>
                {l.tone === "ok" ? <CheckCircle2 size={12} className="mr-1 inline text-ok" /> : <CircleAlert size={12} className="mr-1 inline" />}{l.text}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

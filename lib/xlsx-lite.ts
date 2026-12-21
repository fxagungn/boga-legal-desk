// Minimal .xlsx reader (browser and Node 18+): cell values of every sheet, with date-formatted numbers turned into
// ISO dates. Enough for the Legal team's trackers; no formulas are evaluated (the cached results are read).

export type Cell = string | number | null;
export interface Sheet { name: string; rows: Cell[][] }

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Read the entries of a zip archive (central directory), inflating only the ones asked for. */
async function unzip(buf: ArrayBuffer, want: (name: string) => boolean): Promise<Map<string, string>> {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65_557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("File ini bukan .xlsx yang valid.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!want(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = u8.subarray(start, start + csize);
    out.set(name, dec.decode(method === 0 ? raw : await inflate(raw)));
  }
  return out;
}

const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&amp;/g, "&");
const textOf = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join("");
const attr = (tag: string, a: string) => tag.match(new RegExp(`\\s${a}="([^"]*)"`))?.[1] ?? null;

/** Excel serial day → YYYY-MM-DD (1900 date system). Out-of-range serials (typos) are returned as numbers. */
function serialToIso(n: number): string | number {
  if (!(n > 0 && n < 120_000)) return n;
  return new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000).toISOString().slice(0, 10);
}

const colIndex = (ref: string) => {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export async function readXlsx(buf: ArrayBuffer, onlySheets?: (name: string) => boolean): Promise<Sheet[]> {
  const meta = await unzip(buf, (n) => ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml"].includes(n));
  const wb = meta.get("xl/workbook.xml");
  if (!wb) throw new Error("File ini bukan .xlsx yang valid.");
  const rels = new Map([...(meta.get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const sheets = [...wb.matchAll(/<sheet\s[^>]*>/g)].map((m) => {
    const target = rels.get(attr(m[0], "r:id")) ?? "";
    return { name: unesc(attr(m[0], "name") ?? ""), path: target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}` };
  }).filter((s) => !onlySheets || onlySheets(s.name));

  const shared = [...(meta.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  // Which cell styles show a date.
  const styles = meta.get("xl/styles.xml") ?? "";
  const fmts = new Map([...styles.matchAll(/<numFmt\s[^>]*>/g)].map((m) => [Number(attr(m[0], "numFmtId")), unesc(attr(m[0], "formatCode") ?? "")]));
  const isDateFmt = (id: number) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) ||
    (fmts.has(id) && /[dmy]/i.test(fmts.get(id)!.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")) && !/[0#]/.test(fmts.get(id)!.replace(/"[^"]*"/g, "")));
  const xfs = styles.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
  const dateStyle = [...xfs.matchAll(/<xf\s[^>]*?(?:\/>|>)/g)].map((m) => isDateFmt(Number(attr(m[0], "numFmtId") ?? 0)));

  const files = await unzip(buf, (n) => sheets.some((s) => s.path === n));
  return sheets.map((s) => {
    const xml = files.get(s.path) ?? "";
    const rows: Cell[][] = [];
    for (const rm of xml.matchAll(/<row\s([^>]*)>([\s\S]*?)<\/row>/g)) {
      const r = Number(attr(` ${rm[1]}`, "r")) - 1;
      const row: Cell[] = [];
      for (const cm of rm[2].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = ` ${cm[1]}`;
        const body = cm[2] ?? "";
        const t = attr(a, "t");
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val: Cell = null;
        if (t === "s" && v !== undefined) val = shared[Number(v)] ?? null;
        else if (t === "inlineStr") val = textOf(body);
        else if (t === "str" || t === "e") val = v !== undefined ? unesc(v) : null;
        else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
        else if (v !== undefined) {
          const num = Number(v);
          val = dateStyle[Number(attr(a, "s") ?? 0)] ? serialToIso(num) : num;
        }
        row[colIndex(attr(a, "r") ?? "A1")] = val;
      }
      rows[r] = Array.from(row, (x) => x ?? null);
    }
    return { name: s.name, rows: Array.from(rows, (x) => x ?? []) };
  });
}

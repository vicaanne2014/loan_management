import "server-only";
import ExcelJS from "exceljs";

export type XCol = {
  header: string;
  key: string;
  width?: number;
  type?: "text" | "money" | "rate" | "date" | "int" | "pct";
  group?: string; // header bergrup (mis. "Settlement")
};

/**
 * Ekspor Excel dengan aturan AC-EX:
 *  * header memuat nama laporan, filter, tanggal cetak & pencetak (berkas dapat ditelusuri)
 *  * angka sebagai NUMBER (bukan teks), tanggal sebagai DATE
 *  * baris total memakai SUM yang HANYA menyapu baris data
 */
export async function buildXlsx(opts: {
  title: string;
  subtitle?: string;
  sheet?: string;
  columns: XCol[];
  rows: Record<string, unknown>[];
  totals?: string[]; // key kolom yang dijumlahkan
  totalsBy?: string;
  printedBy: string;
  filters?: string;
  extraSheets?: { name: string; columns: XCol[]; rows: Record<string, unknown>[] }[];
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "LMS PamaFix";
  wb.created = new Date();
  addSheet(wb, opts.sheet ?? "Data", opts.columns, opts.rows, opts);
  for (const s of opts.extraSheets ?? []) addSheet(wb, s.name, s.columns, s.rows, { ...opts, title: s.name, totals: [] });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function addSheet(
  wb: ExcelJS.Workbook, name: string, columns: XCol[], rows: Record<string, unknown>[],
  opts: { title: string; subtitle?: string; totals?: string[]; totalsBy?: string; printedBy: string; filters?: string },
) {
  const ws = wb.addWorksheet(name.slice(0, 31), { views: [{ state: "frozen", ySplit: 6 }] });
  const navy = "FF0B3D91";
  ws.getCell("A1").value = opts.title;
  ws.getCell("A1").font = { bold: true, size: 14, color: { argb: navy } };
  ws.getCell("A2").value = opts.subtitle ?? "Loan Management System — PamaFix Funding · PT Pamapersada Nusantara";
  ws.getCell("A3").value = `Filter: ${opts.filters || "—"}`;
  ws.getCell("A4").value = `Dicetak: ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB oleh ${opts.printedBy}`;
  for (const c of ["A2", "A3", "A4"]) ws.getCell(c).font = { size: 10, color: { argb: "FF4A5263" } };

  const hasGroups = columns.some((c) => c.group);
  const headerRow = 6;
  if (hasGroups) {
    let i = 0;
    while (i < columns.length) {
      const g = columns[i].group;
      let j = i;
      while (j + 1 < columns.length && columns[j + 1].group === g && g) j++;
      const cell = ws.getCell(5, i + 1);
      cell.value = g ?? "";
      if (g && j > i) ws.mergeCells(5, i + 1, 5, j + 1);
      if (g) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: navy } };
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.alignment = { horizontal: "center" };
      }
      i = j + 1;
    }
  }
  columns.forEach((c, i) => {
    const cell = ws.getCell(headerRow, i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2F4F4F" } };
    cell.alignment = { vertical: "middle", wrapText: true };
    ws.getColumn(i + 1).width = c.width ?? Math.max(12, c.header.length + 2);
  });
  ws.getRow(headerRow).height = 30;

  const first = headerRow + 1;
  rows.forEach((r, ri) => {
    columns.forEach((c, ci) => {
      const cell = ws.getCell(first + ri, ci + 1);
      const v = r[c.key];
      if (v === null || v === undefined || v === "") return;
      switch (c.type) {
        case "money": cell.value = Number(v); cell.numFmt = "#,##0.00;[Red]-#,##0.00"; break;
        case "rate": cell.value = Number(v); cell.numFmt = "0.00000%"; break;
        case "pct": cell.value = Number(v) / 100; cell.numFmt = "0.00%"; break;
        case "int": cell.value = Number(v); break;
        case "date": cell.value = new Date(String(v).slice(0, 10) + "T00:00:00Z"); cell.numFmt = "dd mmm yyyy"; break;
        default: cell.value = String(v);
      }
    });
  });
  const last = first + rows.length - 1;
  if (opts.totals?.length && rows.length) {
    const groupAt = columns.findIndex((c) => c.key === opts.totalsBy);
    const groups = groupAt < 0 ? [null] : [...new Set(rows.map((r) => String(r[columns[groupAt].key])))].sort().reverse();
    groups.forEach((group, gi) => {
      const tr = last + 1 + gi;
      ws.getCell(tr, 1).value = group === null ? "TOTAL" : `TOTAL ${group}`;
      columns.forEach((c, ci) => {
        if (!opts.totals!.includes(c.key)) return;
        const col = ws.getColumn(ci + 1).letter;
        const cell = ws.getCell(tr, ci + 1);
        const data = `${col}${first}:${col}${last}`;
        const by = group === null ? "" : ws.getColumn(groupAt + 1).letter;
        cell.value = { formula: group === null ? `SUM(${data})` : `SUMIF(${by}${first}:${by}${last},"${group}",${data})` }; // hanya baris data (AC-EX2)
        cell.numFmt = "#,##0.00;[Red]-#,##0.00";
      });
      ws.getRow(tr).font = { bold: true };
      ws.getRow(tr).eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8E8E8" } }));
    });
  }
  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: columns.length } };
}

export function xlsxResponse(buf: Buffer, filename: string) {
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Baca sheet pertama → array objek berdasarkan baris header (dicari otomatis). */
export async function readXlsx(file: File, requiredHeaders: string[]): Promise<{ rows: Record<string, string>[]; headerRow: number; headers: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("Berkas Excel tidak memiliki sheet.");
  let headerRow = 0;
  let headers: string[] = [];
  for (let r = 1; r <= Math.min(15, ws.rowCount); r++) {
    const vals = (ws.getRow(r).values as unknown[]).slice(1).map((v) => String(v ?? "").trim());
    if (requiredHeaders.every((h) => vals.includes(h))) {
      headerRow = r;
      headers = vals;
      break;
    }
  }
  if (!headerRow) throw new Error(`Kolom wajib tidak ditemukan: ${requiredHeaders.join(", ")}. Gunakan template yang disediakan.`);
  const rows: Record<string, string>[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const obj: Record<string, string> = { __row: String(r) };
    let any = false;
    headers.forEach((h, i) => {
      if (!h) return;
      const cell = row.getCell(i + 1);
      let v: unknown = cell.value;
      if (v && typeof v === "object" && "result" in (v as object)) v = (v as { result: unknown }).result;
      if (v instanceof Date) v = v.toISOString().slice(0, 10);
      const s = v === null || v === undefined ? "" : String(v).trim();
      if (s) any = true;
      obj[h] = s;
    });
    if (any) rows.push(obj);
  }
  return { rows, headerRow, headers };
}

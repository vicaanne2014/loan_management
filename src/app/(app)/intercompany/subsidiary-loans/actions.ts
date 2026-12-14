"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/session";
import { errMsg } from "@/lib/action";
import { MAX_BYTES, readSubsidiaryCsv, validateSubsidiaryRow, type SubsidiaryInput } from "@/lib/subsidiary-csv";
import { saveSubsidiaryRows } from "./store";

export type UploadReport = {
  added: number;
  updated: number;
  unchanged: number;
  rejected: { line: number; reasons: string[] }[];
};
export type UploadState = { error?: string; ok?: string; report?: UploadReport } | undefined;

const summary = (r: { added: number; updated: number; unchanged: number }) => `${r.added} ditambah, ${r.updated} diperbarui, ${r.unchanged} tidak berubah`;

export async function uploadSubsidiaryCsv(_prev: UploadState, fd: FormData): Promise<UploadState> {
  const s = await requirePermission("facility.write");
  try {
    const file = fd.get("file");
    if (!(file instanceof File) || !file.size) return { error: "Pilih berkas CSV." };
    if (file.size > MAX_BYTES) return { error: `Berkas lebih dari ${Math.round(MAX_BYTES / 1000)} KB. Pecah menjadi beberapa berkas.` };
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      return { error: "Berkas bukan UTF-8. Simpan ulang sebagai CSV UTF-8." };
    }
    const parsed = readSubsidiaryCsv(text);
    if (parsed.fatal) return { error: parsed.fatal };

    const valid = parsed.rows.filter((r): r is typeof r & { value: SubsidiaryInput } => r.ok && !!r.value);
    const rejected = parsed.rows.filter((r) => !r.ok).map((r) => ({ line: r.line, reasons: r.errors }));
    const saved = await saveSubsidiaryRows(valid.map((r) => r.value), s.user.id);
    for (const f of saved.failures) rejected.push({ line: valid[f.index].line, reasons: [f.message] });
    rejected.sort((a, b) => a.line - b.line);
    revalidatePath("/intercompany/subsidiary-loans");
    const report: UploadReport = { added: saved.added, updated: saved.updated, unchanged: saved.unchanged, rejected };
    return { ok: `${summary(report)}, ${rejected.length} ditolak.`, report };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function saveSubsidiaryLoan(_prev: UploadState, fd: FormData): Promise<UploadState> {
  const s = await requirePermission("facility.write");
  try {
    const raw: Record<string, string> = {};
    for (const key of ["pemberi", "penerima", "mata_uang", "plafon", "outstanding", "jatuh_tempo", "jenis", "margin"]) {
      const v = fd.get(key);
      raw[key] = typeof v === "string" ? v : "";
    }
    const checked = validateSubsidiaryRow(raw);
    if (!checked.ok) return { error: checked.errors.join(" ") };
    const saved = await saveSubsidiaryRows([checked.value], s.user.id);
    if (saved.failures.length) return { error: saved.failures[0].message };
    revalidatePath("/intercompany/subsidiary-loans");
    return { ok: saved.added ? "Baris ditambahkan." : saved.updated ? "Baris diperbarui." : "Tidak ada perubahan." };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

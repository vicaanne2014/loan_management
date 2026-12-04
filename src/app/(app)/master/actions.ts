"use server";

import Decimal from "decimal.js";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, num, str, type FormState } from "@/lib/action";
import { runJob } from "@/lib/jobs";
import { isRateUnit, toDecimalRate } from "@/lib/calc/rate-unit";
import { readXlsx } from "@/lib/excel";
import { today } from "@/lib/today";

// ================================================================ RELATED PARTY

export async function syncSap(fd: FormData) {
  const s = await requirePermission("master.write");
  await act(str(fd, "back") || "/master/related-parties", async () => `Sinkronisasi SAP selesai — ${await runJob("SyncSapRelatedPartyJob", s)}`);
}

const SEGMENTS = ["MINING_CONTRACTOR", "COAL_TRADER"];
const TYPES = ["SUBSIDIARY", "ASSOCIATE"];

export async function updatePartyAttributes(fd: FormData) {
  const s = await requirePermission("master.write");
  const id = str(fd, "id");
  await act(`/master/related-parties/${id}/edit`, async () => {
    const segment = str(fd, "segment") || null;
    const party_type = str(fd, "party_type") || null;
    if (segment && !SEGMENTS.includes(segment)) throw new Error("Segmen tidak valid.");
    if (party_type && !TYPES.includes(party_type)) throw new Error("Tipe tidak valid.");
    const own = num(fd, "ownership_pct");
    if (own && (isNaN(Number(own)) || Number(own) < 0 || Number(own) > 100)) throw new Error("Kepemilikan harus 0–100%.");
    const emails = str(fd, "pic_emails").split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
    const bad = emails.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (bad) throw new Error(`Format email PIC tidak valid: ${bad}`);
    const yr = str(fd, "acquisition_year");
    // kolom milik SAP (nama, NPWP, alamat, mata uang) TIDAK diterima dari form (AM-19)
    const { error } = await db().from("related_party").update({
      short_name: str(fd, "short_name") || null,
      segment, party_type,
      ownership_pct: own || null,
      acquisition_year: yr ? Number(yr) : null,
      pic_emails: emails,
      requires_settlement_invoice: fd.get("requires_settlement_invoice") === "on",
      updated_at: new Date().toISOString(),
      updated_by: s.user.id,
    }).eq("id", id);
    if (error) throw new Error(error.message);
    return "Atribut related party disimpan. Kolom milik SAP tidak berubah.";
  });
}

export async function setPartyActive(fd: FormData) {
  const s = await requirePermission("master.write");
  const id = str(fd, "id");
  const active = str(fd, "active") === "1";
  await act(str(fd, "back") || "/master/related-parties", async () => {
    if (!active) {
      const { count } = await db().from("loan_facility").select("id", { count: "exact", head: true })
        .eq("related_party_id", id).eq("is_deleted", false).in("status", ["DRAFT", "ACTIVE"]);
      if (count) throw new Error(`Tidak dapat dinonaktifkan — masih memiliki ${count} fasilitas aktif/draft.`);
    }
    await db().from("related_party").update({ is_active: active, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    return active ? "Related party diaktifkan kembali." : "Related party dinonaktifkan (tidak dihapus).";
  });
}

export type UploadPreview = (NonNullable<FormState> & {
  rows?: { row: number; status: "valid" | "warning" | "invalid"; sap: string; name: string; note: string; data?: Record<string, string> }[];
}) | undefined;

const BP_HEADER = "BP Number";
const LEGACY_BP_HEADER = "Nomor SAP";
const NEW_RATE_BENCHMARKS = ["TERM_SOFR", "INDONIA"];

export async function previewPartyUpload(_: UploadPreview, fd: FormData): Promise<UploadPreview> {
  await requirePermission("master.write");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Pilih berkas Excel hasil template." };
  try {
    const { rows, headers } = await readXlsx(file, ["Segmen", "Tipe"]);
    const bpColumn = [BP_HEADER, LEGACY_BP_HEADER].find((h) => headers.includes(h));
    if (!bpColumn) throw new Error(`Kolom wajib tidak ditemukan: ${BP_HEADER}. Gunakan template yang disediakan.`);
    const { data: parties } = await db().from("related_party").select("sap_party_number, party_name").eq("is_deleted", false);
    const map = new Map((parties ?? []).map((p) => [p.sap_party_number, p.party_name]));
    const seen = new Set<string>();
    const out: NonNullable<NonNullable<UploadPreview>["rows"]> = rows.map((r) => {
      const sap = r[bpColumn];
      const seg = r["Segmen"]?.toUpperCase().replace(/\s+/g, "_");
      const typ = r["Tipe"]?.toUpperCase();
      const own = r["Kepemilikan (%)"];
      const name = map.get(sap) ?? "";
      const notes: string[] = [];
      let status: "valid" | "warning" | "invalid" = "valid";
      if (!/^\d{10}$/.test(sap)) { status = "invalid"; notes.push("BP Number harus 10 digit angka"); }
      else if (!map.has(sap)) { status = "invalid"; notes.push("BP Number belum ada di LMS — daftarkan di SAP lalu jalankan Sync"); }
      if (seen.has(sap)) { status = "invalid"; notes.push("BP Number ganda dalam berkas"); }
      seen.add(sap);
      if (seg && !SEGMENTS.includes(seg)) { status = "invalid"; notes.push("Segmen: Mining Contractor / Coal Trader"); }
      if (typ && !TYPES.includes(typ)) { status = "invalid"; notes.push("Tipe: Subsidiary / Associate"); }
      if (own && isNaN(Number(own))) { status = "invalid"; notes.push("Kepemilikan harus angka"); }
      if (status !== "invalid" && own && typ) {
        const o = Number(own);
        if ((o > 50 && typ === "ASSOCIATE") || (o >= 20 && o <= 50 && typ === "SUBSIDIARY")) {
          status = "warning";
          notes.push(`Kepemilikan ${o}% biasanya dikategorikan ${o > 50 ? "Subsidiary" : "Associate"} (tidak memblokir)`);
        }
      }
      return {
        row: Number(r.__row), status, sap, name, note: notes.join("; ") || "—",
        data: { sap, segment: seg ?? "", party_type: typ ?? "", ownership_pct: own ?? "", pic_emails: r["Email PIC"] ?? "", short_name: r["Singkatan"] ?? "" },
      };
    });
    return { rows: out };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function commitPartyUpload(fd: FormData) {
  const s = await requirePermission("master.write");
  await act("/master/related-parties", async () => {
    const rows = JSON.parse(str(fd, "payload") || "[]") as Record<string, string>[];
    let n = 0;
    for (const r of rows) {
      const { error } = await db().from("related_party").update({
        segment: r.segment || null, party_type: r.party_type || null, ownership_pct: r.ownership_pct || null,
        short_name: r.short_name || null,
        pic_emails: r.pic_emails ? r.pic_emails.split(/[\s,;]+/).filter(Boolean) : [],
        updated_at: new Date().toISOString(), updated_by: s.user.id,
      }).eq("sap_party_number", r.sap).eq("is_deleted", false);
      if (!error) n++;
    }
    return `${n} related party dilengkapi dari unggahan massal.`;
  });
}

// ================================================================ REFERENCE RATE

function rateVal(fd: FormData, k: string): string | null {
  const v = num(fd, k);
  if (!v) return null; // KOSONG = NULL (belum tersedia), bukan 0
  const d = new Decimal(v);
  if (d.gt("0.5")) throw new Error(`Tenor ${k.replace("tenor_", "").toUpperCase()}: isi dalam desimal (mis. 0.0533352 untuk 5,33352%), bukan persen.`);
  if (d.isNegative()) throw new Error("Rate tidak boleh negatif.");
  return d.toString();
}

export async function saveRate(fd: FormData) {
  const s = await requirePermission("rate.write");
  await act("/master/reference-rates", async () => {
    const benchmark = str(fd, "benchmark_type");
    const date = str(fd, "rate_based_date");
    if (!NEW_RATE_BENCHMARKS.includes(benchmark)) throw new Error("Pilih benchmark.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Isi tanggal rate.");
    const vals = { tenor_1m: rateVal(fd, "tenor_1m"), tenor_3m: rateVal(fd, "tenor_3m"), tenor_6m: rateVal(fd, "tenor_6m"), tenor_1y: rateVal(fd, "tenor_1y") };
    if (Object.values(vals).every((v) => v === null)) throw new Error("Isi minimal satu tenor.");
    const { data: dup } = await db().from("reference_rate").select("id").eq("benchmark_type", benchmark).eq("rate_based_date", date).eq("is_deleted", false).maybeSingle();
    if (dup) throw new Error(`Rate ${benchmark} tanggal ${date} sudah ada. Hapus yang lama bila belum dipakai transaksi.`);
    const { error } = await db().from("reference_rate").insert({ benchmark_type: benchmark, rate_based_date: date, ...vals, source_note: str(fd, "source_note") || "Input manual", created_by: s.user.id });
    if (error) throw new Error(error.message);
    return `Rate ${benchmark} ${date} disimpan.`;
  });
}

export async function deleteRate(fd: FormData) {
  const s = await requirePermission("rate.write");
  await act(str(fd, "back") || "/master/reference-rates", async () => {
    const id = str(fd, "id");
    const { data: r } = await db().from("reference_rate").select("benchmark_type, rate_based_date").eq("id", id).single();
    const { count } = await db().from("loan_transaction").select("id", { count: "exact", head: true })
      .eq("benchmark_type", r!.benchmark_type).eq("rate_based_date", r!.rate_based_date).eq("is_deleted", false);
    if (count) throw new Error(`Rate ini dipakai ${count} transaksi dan tidak dapat dihapus.`);
    await db().from("reference_rate").update({ is_deleted: true, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    return "Rate dihapus (soft delete).";
  });
}

export type RateImport = (NonNullable<FormState> & { count?: number }) | undefined;
export async function importRates(_: RateImport, fd: FormData): Promise<RateImport> {
  const s = await requirePermission("rate.write");
  const file = fd.get("file");
  const benchmark = str(fd, "benchmark_type");
  if (!(file instanceof File) || file.size === 0) return { error: "Pilih berkas Excel." };
  if (!NEW_RATE_BENCHMARKS.includes(benchmark)) return { error: "Pilih benchmark." };
  const unit = str(fd, "unit");
  if (!isRateUnit(unit)) return { error: "Pilih satuan nilai di berkas: persen atau desimal." };
  try {
    const { rows } = await readXlsx(file, ["Tanggal"]);
    const toRate = (v: string) => toDecimalRate(v, unit);
    const payload = rows.map((r) => ({
      benchmark_type: benchmark, rate_based_date: r["Tanggal"].slice(0, 10),
      tenor_1m: toRate(r["1M"] || r["1 M"]), tenor_3m: toRate(r["3M"] || r["3 M"]),
      tenor_6m: toRate(r["6M"] || r["6 M"]), tenor_1y: toRate(r["1Y"]),
      source_note: `Impor ${file.name}`, created_by: s.user.id,
    })).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.rate_based_date));
    const { data: existing } = await db().from("reference_rate").select("rate_based_date").eq("benchmark_type", benchmark).eq("is_deleted", false);
    const have = new Set((existing ?? []).map((e) => e.rate_based_date));
    const fresh = payload.filter((p) => !have.has(p.rate_based_date));
    for (let i = 0; i < fresh.length; i += 500) {
      const { error } = await db().from("reference_rate").insert(fresh.slice(i, i + 500));
      if (error) throw new Error(error.message);
    }
    revalidatePath("/master/reference-rates");
    return { ok: `${fresh.length} rate baru diimpor · ${payload.length - fresh.length} tanggal sudah ada dilewati.`, count: fresh.length };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

// ================================================================ KONFIGURASI (berlaku prospektif)

export async function changeConfig(fd: FormData) {
  const s = await requirePermission("config.write");
  await act("/master/configuration", async () => {
    const key = str(fd, "config_key");
    const value = str(fd, "config_value");
    const from = str(fd, "effective_from");
    const reason = str(fd, "reason");
    if (!reason) throw new Error("Alasan perubahan wajib diisi.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("Isi tanggal berlaku.");
    if (from < today()) throw new Error("Perubahan berlaku prospektif — tanggal berlaku tidak boleh sebelum hari ini.");
    const { data: cur } = await db().from("system_configuration").select("data_type, category, description").eq("config_key", key).limit(1).single();
    if (!cur) throw new Error("Parameter tidak dikenal.");
    if (cur.data_type !== "String" && isNaN(Number(value))) throw new Error(`${key} harus berupa angka.`);
    if (key === "WHT_RATE_INTEREST" && (Number(value) <= 0 || Number(value) >= 1)) throw new Error("Tarif WHT dalam desimal, mis. 0.15 untuk 15%.");
    // baris BARU dengan EffectiveFrom baru — baris lama tidak diubah
    const { error } = await db().from("system_configuration").insert({
      config_key: key, config_value: value, data_type: cur.data_type, category: cur.category, description: cur.description,
      effective_from: from, reason, created_by: s.user.id,
    });
    if (error) throw new Error(error.message.includes("ux_system_configuration") ? "Sudah ada perubahan dengan tanggal berlaku yang sama." : error.message);
    return `${key} = ${value} berlaku mulai ${from}. Transaksi sebelum tanggal itu tidak terpengaruh.`;
  });
}

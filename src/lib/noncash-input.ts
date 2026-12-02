import Decimal from "decimal.js";

type Raw = Record<string, string | undefined>;

export type NonCashType = "SKBDN_LC" | "BANK_GARANSI" | "FX_LINE";
export const NONCASH_TYPES: NonCashType[] = ["SKBDN_LC", "BANK_GARANSI", "FX_LINE"];
export const NONCASH_TYPE_LABEL: Record<NonCashType, string> = { SKBDN_LC: "SKBDN / LC", BANK_GARANSI: "Bank Garansi", FX_LINE: "Fx Line" };

export type NonCashInput = {
  bankId: string;
  agreementNumber: string;
  type: NonCashType;
  currency: "IDR" | "USD";
  plafond: string;
  start: string;
  end: string;
  borrowingOk: boolean;
  bocOk: boolean;
  approved: boolean;
  notes: string | null;
};

const PLAIN_NUMBER = /^\d+(\.\d+)?$/;
const text = (raw: Raw, key: string) => (raw[key] ?? "").trim();
const isOn = (raw: Raw, key: string) => text(raw, key) === "on";

function positive(label: string, value: string): string {
  if (!PLAIN_NUMBER.test(value)) {
    throw new Error(`${label} harus berupa angka dengan titik sebagai desimal, tanpa koma, huruf, atau pemisah ribuan.`);
  }
  const [whole, fraction = ""] = value.split(".");
  if (whole.replace(/^0+(?=\d)/, "").length > 19) throw new Error(`${label} terlalu besar.`);
  if (fraction.length > 4) throw new Error(`${label} memuat maksimal 4 angka di belakang titik.`);
  if (new Decimal(value).lte(0)) throw new Error(`${label} harus lebih dari nol.`);
  return value;
}

function realDate(label: string, value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ok = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === value;
  if (!ok) throw new Error(`Tanggal ${label} bukan tanggal yang valid. Isi dengan format TTTT-BB-HH.`);
  return value;
}

export function missingApprovals(raw: Raw): string[] {
  return [isOn(raw, "borrowing_ok") ? "" : "Borrowing Approval", isOn(raw, "boc_ok") ? "" : "BOC Approval"].filter(Boolean);
}

export function parseNonCashInput(raw: Raw, asOf?: string): NonCashInput {
  const bankId = text(raw, "bank_id");
  if (!bankId) throw new Error("Pilih bank.");
  const agreementNumber = text(raw, "agreement_number");
  if (!agreementNumber) throw new Error("Nomor perjanjian wajib diisi.");
  if (agreementNumber.length > 100) throw new Error("Nomor perjanjian terlalu panjang (maksimal 100 karakter).");
  const type = text(raw, "facility_type") as NonCashType;
  if (!NONCASH_TYPES.includes(type)) throw new Error("Jenis fasilitas harus SKBDN / LC, Bank Garansi, atau Fx Line.");
  const currency = text(raw, "currency_code");
  if (currency !== "IDR" && currency !== "USD") throw new Error("Mata uang harus IDR atau USD.");
  const plafond = positive("Plafon", text(raw, "plafond_amount"));
  const start = realDate("mulai", text(raw, "start_date"));
  const end = realDate("akhir", text(raw, "end_date"));
  if (end <= start) throw new Error("Tanggal akhir harus setelah tanggal mulai.");
  if (asOf && end < asOf) throw new Error(`Tanggal akhir ${end} sudah lewat. Fasilitas yang sudah berakhir tidak dicatat sebagai baru.`);
  const borrowingOk = isOn(raw, "borrowing_ok");
  const bocOk = isOn(raw, "boc_ok");
  return { bankId, agreementNumber, type, currency, plafond, start, end, borrowingOk, bocOk, approved: borrowingOk && bocOk, notes: text(raw, "notes") || null };
}

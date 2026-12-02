import Decimal from "decimal.js";
import type { BankEvent, BankTenor, FacilityVersion, FeeBasis, FeeTier } from "@/lib/calc/bank";

type Raw = Record<string, string | undefined>;

const PLAIN_NUMBER = /^\d+(\.\d+)?$/;
const TENORS: BankTenor[] = ["1M", "3M", "6M"];
const BASES: FeeBasis[] = ["UNDRAWN", "UTILIZATION"];
const MAX_PERCENT = new Decimal(50);

const text = (raw: Raw, key: string) => (raw[key] ?? "").trim();
const isOn = (raw: Raw, key: string) => text(raw, key) === "on";

function plain(label: string, value: string, decimals = 4): string {
  if (!PLAIN_NUMBER.test(value)) {
    throw new Error(`${label} harus berupa angka dengan titik sebagai desimal, tanpa koma, huruf, atau pemisah ribuan.`);
  }
  const [whole, fraction = ""] = value.split(".");
  if (whole.replace(/^0+(?=\d)/, "").length > 19) throw new Error(`${label} terlalu besar.`);
  if (fraction.length > decimals) throw new Error(`${label} memuat maksimal ${decimals} angka di belakang titik.`);
  return value;
}

function positive(label: string, value: string): string {
  plain(label, value);
  if (new Decimal(value).lte(0)) throw new Error(`${label} harus lebih dari nol.`);
  return value;
}

function percentToDecimal(label: string, value: string): string {
  plain(label, value, 6);
  const pct = new Decimal(value);
  if (pct.gt(MAX_PERCENT)) throw new Error(`${label} tidak boleh di atas ${MAX_PERCENT.toString()}%.`);
  return pct.div(100).toFixed();
}

function realDate(label: string, value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ok = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === value;
  if (!ok) throw new Error(`Tanggal ${label} bukan tanggal yang valid. Isi dengan format TTTT-BB-HH.`);
  return value;
}

function tiersOf(label: string, source: string): FeeTier[] {
  const tiers = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [min, rate, ...extra] = line.split(";").map((part) => part.trim());
      if (rate === undefined || extra.length) throw new Error(`Baris tarif ${label} "${line}" harus berformat "batas % ; tarif %", mis. 0 ; 0.10.`);
      if (new Decimal(plain(`Batas tarif ${label}`, min, 6)).gt(100)) throw new Error(`Batas tarif ${label} tidak boleh di atas 100%.`);
      return { minRatio: new Decimal(min).div(100).toFixed(), rate: percentToDecimal(`Tarif ${label}`, rate) };
    });
  tiers.forEach((tier, i) => {
    if (i > 0 && !new Decimal(tier.minRatio).lt(tiers[i - 1].minRatio)) {
      throw new Error(`Tarif ${label}: urutkan batas dari yang tertinggi ke terendah, tanpa batas yang sama.`);
    }
  });
  if (tiers.length && !new Decimal(tiers[tiers.length - 1].minRatio).isZero()) throw new Error(`Tarif ${label}: baris terakhir harus berbatas 0.`);
  return tiers;
}

function paymentDaysOf(source: string): string[] {
  return source
    .split(/[,\n]/)
    .map((day) => day.trim())
    .filter(Boolean)
    .map((day) => {
      const m = /^(\d{2})-(\d{2})$/.exec(day);
      if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) {
        throw new Error(`Tanggal bayar commitment fee harus berformat BB-HH (mis. 05-25), bukan "${day}".`);
      }
      return day;
    });
}

export type FacilityInput = {
  bankId: string;
  agreementNumber: string;
  currency: "IDR" | "USD";
  facilityType: "REVOLVING" | "TERM_LOAN";
  plafond: string;
  start: string;
  end: string;
  margins: Partial<Record<BankTenor, string>>;
  arrangementFee: string;
  feeBasis: FeeBasis | null;
  feeTiers: Partial<Record<FeeBasis, FeeTier[]>>;
  feePaymentDays: string[];
  borrowingOk: boolean;
  bocOk: boolean;
  approved: boolean;
  notes: string | null;
};

export function parseFacilityInput(raw: Raw): FacilityInput {
  const bankId = text(raw, "bank_id");
  if (!bankId) throw new Error("Pilih bank.");
  const agreementNumber = text(raw, "agreement_number");
  if (!agreementNumber) throw new Error("Nomor perjanjian wajib diisi.");
  const currency = text(raw, "currency_code");
  if (currency !== "IDR" && currency !== "USD") throw new Error("Mata uang harus IDR atau USD.");
  const facilityType = text(raw, "facility_type");
  if (facilityType !== "REVOLVING" && facilityType !== "TERM_LOAN") throw new Error("Jenis fasilitas harus Revolving atau Term Loan.");

  const plafond = positive("Plafon", text(raw, "plafond_amount"));
  const start = realDate("mulai", text(raw, "start_date"));
  const end = realDate("akhir", text(raw, "end_date"));
  if (end <= start) throw new Error("Tanggal akhir harus setelah tanggal mulai.");

  const margins: FacilityInput["margins"] = {};
  for (const tenor of TENORS) {
    const value = text(raw, `margin_${tenor.toLowerCase()}_pct`);
    if (value) {
      const margin = percentToDecimal(`Margin ${tenor}`, value);
      if (new Decimal(margin).lte(0)) throw new Error(`Margin ${tenor} harus lebih dari nol.`);
      margins[tenor] = margin;
    }
  }
  if (!Object.keys(margins).length) throw new Error("Isi margin untuk minimal satu tenor.");

  const arrangementFee = text(raw, "arrangement_fee") || "0";
  plain("Arrangement fee", arrangementFee);

  const basisText = text(raw, "fee_basis");
  if (basisText && !BASES.includes(basisText as FeeBasis)) throw new Error("Dasar fee harus Undrawn, Utilisasi, atau dikosongkan.");
  const feeBasis = (basisText || null) as FeeBasis | null;

  const feeTiers: FacilityInput["feeTiers"] = {};
  const undrawn = tiersOf("undrawn", text(raw, "tiers_undrawn"));
  const utilization = tiersOf("utilisasi", text(raw, "tiers_utilization"));
  if (undrawn.length) feeTiers.UNDRAWN = undrawn;
  if (utilization.length) feeTiers.UTILIZATION = utilization;
  if (feeBasis && !feeTiers[feeBasis]) throw new Error(`Dasar fee ${feeBasis} membutuhkan tabel tarifnya. Isi tarif atau kosongkan dasar fee.`);
  if (!feeBasis && !(undrawn.length && utilization.length)) {
    throw new Error("Tanpa dasar fee, isi kedua tabel tarif (undrawn dan utilisasi) agar keduanya bisa dibandingkan. Atau pilih satu dasar fee.");
  }

  const borrowingOk = isOn(raw, "borrowing_ok");
  const bocOk = isOn(raw, "boc_ok");
  return {
    bankId, agreementNumber, currency, facilityType, plafond, start, end, margins, arrangementFee, feeBasis, feeTiers,
    feePaymentDays: paymentDaysOf(text(raw, "fee_payment_days")), borrowingOk, bocOk, approved: borrowingOk && bocOk, notes: text(raw, "notes") || null,
  };
}

export type EventType = "DRAWDOWN" | "ROLLOVER" | "RATE" | "REPAYMENT" | "INTEREST_PAYMENT";
export type EventDraft =
  | Omit<Extract<BankEvent, { type: "DRAWDOWN" }>, "id" | "eventId">
  | Omit<Extract<BankEvent, { type: "ROLLOVER" }>, "eventId">
  | Omit<Extract<BankEvent, { type: "RATE" }>, "eventId">
  | Omit<Extract<BankEvent, { type: "REPAYMENT" }>, "eventId">
  | Omit<Extract<BankEvent, { type: "INTEREST_PAYMENT" }>, "eventId">;

const drawdownOf = (raw: Raw) => {
  const id = text(raw, "drawdown_id");
  if (!id) throw new Error("Pilih drawdown.");
  return id;
};
const optionalRate = (raw: Raw) => (text(raw, "benchmark_pct") ? percentToDecimal("Rate acuan", text(raw, "benchmark_pct")) : null);

export function parseEventInput(type: EventType, raw: Raw): EventDraft {
  switch (type) {
    case "DRAWDOWN": {
      const tenor = text(raw, "tenor");
      if (!TENORS.includes(tenor as BankTenor)) throw new Error("Tenor harus 1M, 3M, atau 6M.");
      return {
        type, date: realDate("drawdown", text(raw, "date")), amount: positive("Jumlah drawdown", text(raw, "amount")), tenor: tenor as BankTenor,
        benchmarkRate: optionalRate(raw),
      };
    }
    case "ROLLOVER":
      return { type, drawdownId: drawdownOf(raw), date: realDate("rollover", text(raw, "date")), benchmarkRate: optionalRate(raw) };
    case "RATE": {
      const rate = text(raw, "benchmark_pct");
      if (!rate) throw new Error("Rate acuan wajib diisi.");
      return { type, drawdownId: drawdownOf(raw), periodStart: realDate("awal periode", text(raw, "period_start")), benchmarkRate: percentToDecimal("Rate acuan", rate) };
    }
    case "REPAYMENT":
      return { type, drawdownId: drawdownOf(raw), date: realDate("pelunasan", text(raw, "date")), principal: positive("Jumlah pelunasan", text(raw, "amount")) };
    case "INTEREST_PAYMENT":
      return {
        type, drawdownId: drawdownOf(raw), periodStart: realDate("awal periode", text(raw, "period_start")), date: realDate("pembayaran", text(raw, "date")),
        amount: positive("Jumlah bunga", text(raw, "amount")),
      };
    default:
      throw new Error("Jenis transaksi tidak dikenal.");
  }
}

export type AmendmentType = "PLAFOND" | "END_DATE" | "MARGIN";
export type AmendmentInput = {
  facilityId: string;
  seen: number;
  version: FacilityVersion;
  types: AmendmentType[];
  borrowingOk: boolean;
  bocOk: boolean;
  notes: string | null;
};
export type TermsInForce = { plafond: string; end: string; margins: Partial<Record<BankTenor, string>> };

export function parseAmendmentInput(raw: Raw, termsAt: (date: string) => TermsInForce): AmendmentInput {
  const facilityId = text(raw, "facility_id");
  if (!facilityId) throw new Error("Fasilitas tidak dikenal.");
  const seenText = text(raw, "seen");
  if (!/^\d{1,9}$/.test(seenText)) throw new Error("Formulir tidak lengkap. Muat ulang halaman.");
  const from = realDate("berlaku", text(raw, "effective_from"));
  const terms = termsAt(from);

  const version: FacilityVersion = { from };
  const types: AmendmentType[] = [];

  const plafondText = text(raw, "plafond_amount");
  if (plafondText) {
    const plafond = positive("Plafon baru", plafondText);
    if (!new Decimal(plafond).eq(terms.plafond)) {
      version.plafond = plafond;
      types.push("PLAFOND");
    }
  }
  const endText = text(raw, "end_date");
  if (endText) {
    const end = realDate("akhir baru", endText);
    if (end !== terms.end) {
      version.end = end;
      types.push("END_DATE");
    }
  }
  const margins: Partial<Record<BankTenor, string>> = {};
  for (const tenor of TENORS) {
    const value = text(raw, `margin_${tenor.toLowerCase()}_pct`);
    if (!value) continue;
    const margin = percentToDecimal(`Margin ${tenor}`, value);
    if (new Decimal(margin).lte(0)) throw new Error(`Margin ${tenor} harus lebih dari nol.`);
    const current = terms.margins[tenor];
    if (current === undefined || !new Decimal(margin).eq(current)) margins[tenor] = margin;
  }
  if (Object.keys(margins).length) {
    version.margins = margins;
    types.push("MARGIN");
  }
  if (!types.length) throw new Error("Tidak ada yang berubah dari syarat yang berlaku pada tanggal itu. Ubah plafon, tanggal akhir, atau margin.");

  const borrowingOk = isOn(raw, "borrowing_ok");
  const bocOk = isOn(raw, "boc_ok");
  if ((types.includes("PLAFOND") || types.includes("END_DATE")) && !(borrowingOk && bocOk)) {
    throw new Error("Perubahan plafon atau tanggal akhir butuh centang Borrowing Approval dan BOC Approval.");
  }
  return { facilityId, seen: Number(seenText), version, types, borrowingOk, bocOk, notes: text(raw, "notes") || null };
}

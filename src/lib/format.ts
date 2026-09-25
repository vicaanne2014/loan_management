import Decimal from "decimal.js";

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const BULAN_PANJANG = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

/** Uang: string/number → "1.234.567,89" (pembulatan HANYA saat tampil — AM-17). */
export function money(v: string | number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || v === "") return "—";
  const d = new Decimal(v);
  const fixed = d.abs().toFixed(digits);
  const [int, frac] = fixed.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (d.isNegative() && !d.isZero() ? "-" : "") + grouped + (frac ? "," + frac : "");
}

export function moneyCcy(v: string | number | null | undefined, ccy: string, digits = 2) {
  return `${ccy} ${money(v, digits)}`;
}

/** Ringkas: 94.500.000 → "94,5 jt"; 150.000.000.000 → "150 M" */
export function compact(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  const n = new Decimal(v).toNumber();
  const abs = Math.abs(n);
  const f = (x: number, u: string) => `${x.toLocaleString("id-ID", { maximumFractionDigits: 1 })} ${u}`;
  if (abs >= 1e12) return f(n / 1e12, "T");
  if (abs >= 1e9) return f(n / 1e9, "M");
  if (abs >= 1e6) return f(n / 1e6, "jt");
  if (abs >= 1e3) return f(n / 1e3, "rb");
  return n.toLocaleString("id-ID");
}

/** Rate desimal "0.0533352" → "5,33352%" */
export function pct(v: string | number | null | undefined, digits = 5): string {
  if (v === null || v === undefined || v === "") return "—";
  const d = new Decimal(v).times(100);
  let s = d.toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
  if (!s.includes(".")) s = d.toFixed(2);
  return s.replace(".", ",") + "%";
}

export function plainPct(v: string | number | null | undefined, digits = 1) {
  if (v === null || v === undefined) return "—";
  return new Decimal(v).toFixed(digits).replace(".", ",") + "%";
}

function parse(v: string | Date): Date {
  if (v instanceof Date) return v;
  return v.length === 10 ? new Date(v + "T00:00:00Z") : new Date(v);
}

export function date(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = parse(v);
  const utc = typeof v === "string" && v.length === 10;
  const day = utc ? d.getUTCDate() : d.getDate();
  const m = utc ? d.getUTCMonth() : d.getMonth();
  const y = utc ? d.getUTCFullYear() : d.getFullYear();
  return `${String(day).padStart(2, "0")} ${BULAN[m]} ${y}`;
}

export function dateLong(v: string | Date): string {
  const d = parse(v);
  return `${d.getUTCDate()} ${BULAN_PANJANG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Cap waktu dalam WIB */
export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return "—";
  const d = new Date(typeof v === "string" ? v : v.getTime());
  const wib = new Date(d.getTime() + 7 * 3600_000);
  const hh = String(wib.getUTCHours()).padStart(2, "0");
  const mm = String(wib.getUTCMinutes()).padStart(2, "0");
  return `${String(wib.getUTCDate()).padStart(2, "0")} ${BULAN[wib.getUTCMonth()]} ${wib.getUTCFullYear()}, ${hh}.${mm} WIB`;
}

export function fileSize(bytes: number) {
  if (bytes >= 1_048_576) return (bytes / 1_048_576).toFixed(1).replace(".", ",") + " MB";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
  return bytes + " B";
}

export const TXN_TYPE_LABEL: Record<string, string> = {
  DRAWDOWN: "Drawdown",
  SETTLEMENT: "Settlement",
  INTEREST: "Bunga periode",
  ROLLOVER: "Rollover",
  REVERSAL: "Pembalik",
};

export const SOURCE_LABEL: Record<string, string> = {
  AUTO_PAMAFIX: "PamaFix PTP",
  AUTO_SAP: "SAP",
  AUTO_OTC: "PamaFix OTC",
  MANUAL: "Manual",
  MIGRATION: "Migrasi Excel",
  SYSTEM: "Sistem",
};

export const BENCHMARK_LABEL: Record<string, string> = {
  TERM_SOFR: "Term SOFR",
  INDONIA: "INDONIA",
  LIBOR: "LIBOR",
};

export const SEGMENT_LABEL: Record<string, string> = {
  MINING_CONTRACTOR: "Mining Contractor",
  COAL_TRADER: "Coal Trader",
};
export const PARTY_TYPE_LABEL: Record<string, string> = { SUBSIDIARY: "Subsidiary", ASSOCIATE: "Associate" };
export const FACILITY_TYPE_LABEL: Record<string, string> = { REVOLVING: "Revolving", TERM_LOAN: "Term Loan" };

/** Bank Loan Non-Cash (bank garansi, LC) — OQ-27, monitoring murni tanpa approval/bunga. */
export const NONCASH_TYPE_LABEL: Record<string, string> = { BANK_GARANSI: "Bank Garansi", LC: "Letter of Credit (LC)" };

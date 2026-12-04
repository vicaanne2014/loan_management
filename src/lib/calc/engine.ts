/**
 * Mesin kalkulasi kertas kerja intercompany loan.
 * Fungsi murni — tanpa akses basis data — agar bisa diuji terhadap data emas Excel.
 *
 *   Bunga  = Basis × (Benchmark + Margin) × Days ÷ 360
 *   WHT    = −(Bunga × 15%)                   ← SELALU negatif (AM-3)
 *   Total  = Pokok + Bunga + WHT              ← PENJUMLAHAN
 *   Due    = Disbursement + Days              ← Days adalah INPUT
 *
 * Basis bunga (terbukti pada 31/31 baris kertas kerja fasilitas 234004):
 *   FULL_DRAWDOWN     baris drawdown tanpa pelunasan di periode pertamanya
 *   DRAWDOWN_NET      drawdown − pelunasan tengah periode
 *   TRANCHE_REMAINING baris periode (bunga/rollover/pelunasan akhir periode) atau
 *                     pelunasan penutup: outstanding awal periode − pelunasan tengah periode
 *   SETTLEMENT_AMOUNT pelunasan tengah periode: pokok baris itu sendiri
 *   MANUAL_OVERRIDE   basis diisi manual (wajib alasan)
 *
 * Seluruh angka memakai decimal.js; pembulatan 4 desimal HANYA pada hasil akhir
 * (AM-17), metode half-up / away-from-zero.
 */
import Decimal from "decimal.js";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type TxnType = "DRAWDOWN" | "SETTLEMENT" | "INTEREST" | "ROLLOVER";
export type BaseMode =
  | "FULL_DRAWDOWN"
  | "DRAWDOWN_NET"
  | "TRANCHE_REMAINING"
  | "SETTLEMENT_AMOUNT"
  | "MANUAL_OVERRIDE";
export type Tenor = "1M" | "3M" | "6M" | "1Y";

export const BASE_MODE_LABEL: Record<BaseMode, string> = {
  FULL_DRAWDOWN: "Penarikan penuh",
  DRAWDOWN_NET: "Penarikan − pelunasan tengah periode",
  TRANCHE_REMAINING: "Sisa penarikan (awal periode − pelunasan tengah periode)",
  SETTLEMENT_AMOUNT: "Pokok yang dilunasi",
  MANUAL_OVERRIDE: "Diisi manual",
};

export type TraceStep = { step: number; label: string; formula: string; value: string };

export type CalcInput = {
  txnType: TxnType;
  disbursementDate: string; // YYYY-MM-DD
  days: number;
  drawdownAmount: string;
  settlementPrincipal: string;
  interestBase: string; // hasil resolveInterestBase atau override
  baseMode: BaseMode;
  baseFormula: string;
  benchmarkRate: string; // desimal, mis. "0.0533352"
  marginRate: string; // desimal
  whtRate: string; // "0.15"
  rateTenor?: Tenor;
  rateBasedDate?: string;
};

export type CalcResult = {
  dueDate: string;
  effectiveRate: string;
  interest: string;
  wht: string;
  total: string;
  trace: TraceStep[];
};

const D = (v: string | number | Decimal) => new Decimal(v || 0);
const r4 = (v: Decimal) => v.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(from + "T00:00:00Z");
  const b = Date.parse(to + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000);
}

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/** Saran Days dari periode bunga fasilitas (user boleh mengubah). */
export function suggestDays(disbursementDate: string, periodMonths: number): number {
  return daysBetween(disbursementDate, addMonths(disbursementDate, periodMonths));
}

/** Rate Based Date = N hari kerja sebelum pencairan (lookback Term SOFR). */
export function rateBasedDate(disbursementDate: string, businessDays = 2): string {
  let d = new Date(disbursementDate + "T00:00:00Z");
  let left = businessDays;
  while (left > 0) {
    d = new Date(d.getTime() - 86_400_000);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

/** Tenor rate dipilih dari jumlah hari. */
export function tenorForDays(days: number, threshold1M = 31): Tenor {
  if (days <= threshold1M) return "1M";
  if (days <= 92) return "3M";
  if (days <= 183) return "6M";
  return "1Y";
}

export type BaseContext = {
  txnType: TxnType;
  isPeriodRow: boolean; // baris periode bunga
  closesTranche: boolean; // pelunasan penutup tranche
  drawdownAmount: string;
  settlementPrincipal: string;
  /** outstanding tranche di awal periode (untuk baris periode) atau sebelum baris ini (penutup) */
  outstandingAtStart: string;
  /** pelunasan tengah periode pada tranche & periode yang sama (selain baris ini) */
  midPeriodSettlements: { label: string; amount: string }[];
  override?: { amount: string; reason: string } | null;
};

export function resolveInterestBase(ctx: BaseContext): { amount: string; mode: BaseMode; formula: string } {
  if (ctx.override && ctx.override.amount !== "") {
    return {
      amount: D(ctx.override.amount).toFixed(4),
      mode: "MANUAL_OVERRIDE",
      formula: `Diisi manual: ${fmt(ctx.override.amount)} — ${ctx.override.reason}`,
    };
  }
  const mids = ctx.midPeriodSettlements.reduce((a, m) => a.plus(D(m.amount)), D(0));
  const midText = ctx.midPeriodSettlements.map((m) => ` − ${m.label} (${fmt(m.amount)})`).join("");

  if (ctx.txnType === "DRAWDOWN") {
    const base = D(ctx.drawdownAmount).minus(mids);
    return {
      amount: guard(base).toFixed(4),
      mode: ctx.midPeriodSettlements.length ? "DRAWDOWN_NET" : "FULL_DRAWDOWN",
      formula: `Penarikan ${fmt(ctx.drawdownAmount)}${midText}`,
    };
  }
  if (ctx.isPeriodRow || ctx.closesTranche || ctx.txnType === "INTEREST" || ctx.txnType === "ROLLOVER") {
    const base = D(ctx.outstandingAtStart).minus(mids);
    return {
      amount: guard(base).toFixed(4),
      mode: "TRANCHE_REMAINING",
      formula: `Outstanding ${fmt(ctx.outstandingAtStart)}${midText}`,
    };
  }
  return {
    amount: D(ctx.settlementPrincipal).toFixed(4),
    mode: "SETTLEMENT_AMOUNT",
    formula: `Pokok dilunasi ${fmt(ctx.settlementPrincipal)}`,
  };
}

function guard(base: Decimal) {
  if (base.isNegative()) {
    throw new Error(
      `Basis bunga negatif (${fmt(base.toString())}). Total pelunasan melebihi outstanding penarikan — periksa alokasi pelunasan.`,
    );
  }
  return base;
}

function fmt(v: string | number) {
  return D(v).toNumber().toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function calculate(input: CalcInput): CalcResult {
  if (!Number.isInteger(input.days) || input.days < 0) throw new Error("Days harus bilangan bulat ≥ 0.");
  const base = D(input.interestBase);
  const bench = D(input.benchmarkRate);
  const margin = D(input.marginRate);
  const eff = bench.plus(margin);
  const interest = r4(base.times(eff).times(input.days).div(360));
  const wht = r4(interest.times(D(input.whtRate)).negated());
  const principal = D(input.settlementPrincipal);
  const total = r4(principal.plus(interest).plus(wht));
  const dueDate = addDays(input.disbursementDate, input.days);
  const pct = (d: Decimal) => d.times(100).toDecimalPlaces(6).toString() + "%";

  const trace: TraceStep[] = [
    { step: 1, label: "Jatuh tempo", formula: `${input.disbursementDate} + ${input.days} hari`, value: dueDate },
    {
      step: 2,
      label: "Tenor rate",
      formula: `${input.days} hari → ${input.rateTenor ?? tenorForDays(input.days)}`,
      value: input.rateBasedDate ? `Rate based ${input.rateBasedDate}` : "—",
    },
    { step: 3, label: "Benchmark", formula: "rate acuan", value: pct(bench) },
    { step: 4, label: "Margin", formula: "snapshot penarikan/fasilitas", value: pct(margin) },
    { step: 5, label: "Suku bunga efektif", formula: "benchmark + margin", value: pct(eff) },
    { step: 6, label: "Basis bunga", formula: input.baseFormula, value: base.toFixed(4) },
    {
      step: 7,
      label: "Bunga",
      formula: `${base.toFixed(2)} × ${eff.toString()} × ${input.days} ÷ 360`,
      value: interest.toFixed(4),
    },
    {
      step: 8,
      label: `WHT ${D(input.whtRate).times(100).toString()}%`,
      formula: `−(${interest.toFixed(4)} × ${input.whtRate})`,
      value: wht.toFixed(4),
    },
    {
      step: 9,
      label: "Total settlement",
      formula: `${principal.toFixed(2)} + ${interest.toFixed(4)} + (${wht.toFixed(4)})`,
      value: total.toFixed(4),
    },
  ];

  return {
    dueDate,
    effectiveRate: eff.toFixed(8),
    interest: interest.toFixed(4),
    wht: wht.toFixed(4),
    total: total.toFixed(4),
    trace,
  };
}

// ---------------------------------------------------------------- helpers uang

export function sum(values: (string | number | null | undefined)[]): string {
  return values.reduce<Decimal>((a, v) => a.plus(D(v ?? 0)), D(0)).toFixed(4);
}
export function minus(a: string | number, b: string | number): string {
  return D(a).minus(D(b)).toFixed(4);
}
export function cmp(a: string | number, b: string | number): number {
  return D(a).comparedTo(D(b));
}
export function isZero(a: string | number | null | undefined): boolean {
  return D(a ?? 0).isZero();
}

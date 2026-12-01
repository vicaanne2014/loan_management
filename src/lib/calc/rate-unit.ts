import Decimal from "decimal.js";

export type RateUnit = "PERCENT" | "DECIMAL";

const MAX_DECIMAL_RATE = "0.5";

export function isRateUnit(v: string): v is RateUnit {
  return v === "PERCENT" || v === "DECIMAL";
}

export function toDecimalRate(value: string, unit: RateUnit): string | null {
  if (!value) return null;
  const rate = unit === "PERCENT" ? new Decimal(value).div(100) : new Decimal(value);
  if (rate.gt(MAX_DECIMAL_RATE)) {
    throw new Error(`Nilai ${value} terlalu besar untuk satuan ${unit === "PERCENT" ? "persen" : "desimal"}. Periksa apakah berkas memakai persen.`);
  }
  return rate.toString();
}

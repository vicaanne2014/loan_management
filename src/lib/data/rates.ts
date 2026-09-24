import "server-only";
import { db } from "@/lib/supabase/server";
import { daysBetween, tenorForDays, type Tenor } from "@/lib/calc/engine";

const COL: Record<Tenor, "tenor_1m" | "tenor_3m" | "tenor_6m" | "tenor_1y"> = {
  "1M": "tenor_1m", "3M": "tenor_3m", "6M": "tenor_6m", "1Y": "tenor_1y",
};

export type ResolvedRate = {
  rate: string;
  rateBasedDate: string;
  tenor: Tenor;
  requestedDate: string;
  staleDays: number; // umur rate terhadap tanggal diminta
  backfilled: boolean;
};

/**
 * Resolusi rate: tenor dari jumlah hari, lalu cari mundur (backward-fill) ke tanggal
 * terdekat yang tenornya TIDAK NULL. NULL ≠ 0 — NULL berarti belum tersedia.
 */
export async function resolveRate(benchmark: string, date: string, days: number, threshold = 31): Promise<ResolvedRate | null> {
  const tenor = tenorForDays(days, threshold);
  const col = COL[tenor];
  const { data } = await db()
    .from("reference_rate")
    .select(`rate_based_date, ${col}`)
    .eq("benchmark_type", benchmark)
    .eq("is_deleted", false)
    .lte("rate_based_date", date)
    .not(col, "is", null)
    .order("rate_based_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const row = data as unknown as Record<string, string>;
  return {
    rate: String(row[col]),
    rateBasedDate: row.rate_based_date,
    tenor,
    requestedDate: date,
    staleDays: daysBetween(row.rate_based_date, date),
    backfilled: row.rate_based_date !== date,
  };
}

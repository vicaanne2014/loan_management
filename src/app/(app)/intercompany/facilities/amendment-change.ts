import { BENCHMARK_LABEL, date, money, pct } from "@/lib/format";

export type Amendment = {
  id: string; amendment_no: number; amendment_type: string; amendment_date: string; effective_from: string; narrative: string | null;
  old_plafond_amount: string | null; new_plafond_amount: string | null; old_margin_rate: string | null; new_margin_rate: string | null;
  old_end_date: string | null; new_end_date: string | null; old_benchmark_type: string | null; new_benchmark_type: string | null;
  created_at: string | null; created_by: string | null;
};

export const AMENDMENT_COLS = "*, old_plafond_amount::text, new_plafond_amount::text, old_margin_rate::text, new_margin_rate::text";

export function amendmentChange(a: Amendment): string {
  if (a.amendment_type === "MARGIN_RATE") return `Margin ${pct(a.old_margin_rate, 2)} → ${pct(a.new_margin_rate, 2)}`;
  if (a.amendment_type === "AMOUNT") return `Plafon ${money(a.old_plafond_amount, 0)} → ${money(a.new_plafond_amount, 0)}`;
  if (a.amendment_type === "TENOR") return `Akhir ${date(a.old_end_date)} → ${date(a.new_end_date)}`;
  if (a.amendment_type === "BENCHMARK") return `Benchmark ${BENCHMARK_LABEL[a.old_benchmark_type!]} → ${BENCHMARK_LABEL[a.new_benchmark_type!]}`;
  return a.narrative ?? "—";
}

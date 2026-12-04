import { date, money, pct } from "@/lib/format";

export const BANK_FIELD_LABEL: Record<string, string> = { PLAFOND: "Plafon", END_DATE: "Tanggal akhir", MARGIN_1M: "Margin 1M", MARGIN_3M: "Margin 3M", MARGIN_6M: "Margin 6M" };

export function showBankChange(field: string, v: string | null): string {
  if (v === null) return "—";
  if (field === "PLAFOND") return money(v);
  if (field === "END_DATE") return date(v);
  return pct(v, 4);
}

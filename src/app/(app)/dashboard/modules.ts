import "server-only";
import Decimal from "decimal.js";
import { accrualLines, monthEndOf } from "@/lib/data/accrual";
import { agreementView, plafondTotals } from "@/lib/data/noncash";
import { compact } from "@/lib/format";
import { loadAgreements } from "../bank-loans/noncash-agreements/store";

export async function nonCashCard(ccy: string, today: string) {
  const total = plafondTotals((await loadAgreements()).map((r) => agreementView(r, today))).find((t) => t.currency === ccy);
  return { value: `${ccy} ${compact(total?.plafond ?? "0")}`, caption: `${total?.count ?? 0} fasilitas aktif (plafon)` };
}

export async function accrualCard(ccy: string, today: string) {
  const { lines } = await accrualLines(monthEndOf(today.slice(0, 7)));
  const own = lines.filter((l) => l.currency === ccy);
  const sum = own.reduce((t, l) => t.plus(l.amount), new Decimal(0));
  return { value: `${ccy} ${compact(sum.toFixed(2))}`, caption: `${own.length} baris akrual bulan ini` };
}

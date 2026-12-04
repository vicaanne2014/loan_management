import Decimal from "decimal.js";
import { daysBetween } from "@/lib/calc/engine";
import type { Role } from "@/lib/rbac";
import { loadSubsidiaryRows } from "../subsidiary-loans/store";

/** Sama dengan role yang boleh membuka Rekap Antar Anak. */
const ROLES: Role[] = ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"];

export function showsOutsideRows(sp: Record<string, string | undefined>) {
  return sp.ext !== "0" && !sp.ptype && !sp.segment && !sp.ftype && !sp.party && !sp.closable;
}

/** Baris "di luar PAMA" pada layar Fasilitas, bersumber dari Rekap Antar Anak. */
export async function loadOutsideRows(role: Role, filter: { ccy?: string; q?: string }, asOf: string) {
  if (!ROLES.includes(role)) return [];
  const q = filter.q?.toLowerCase() ?? "";
  return (await loadSubsidiaryRows())
    .filter((r) => !filter.ccy || r.currency_code === filter.ccy)
    .filter((r) => !q || `${r.lender_name} ${r.borrower_name}`.toLowerCase().includes(q))
    .map((r) => {
      const outstanding = new Decimal(r.outstanding_amount);
      return {
        id: r.id,
        lender: r.lender_name,
        borrower: r.borrower_name,
        currency: r.currency_code,
        plafond: r.plafond_amount,
        outstanding: r.outstanding_amount,
        undrawn: new Decimal(r.plafond_amount).minus(outstanding).toFixed(4),
        utilization: outstanding.div(r.plafond_amount).times(100).toNumber(),
        maturity: r.maturity_date,
        days: r.maturity_date ? daysBetween(asOf, r.maturity_date) : null,
      };
    });
}

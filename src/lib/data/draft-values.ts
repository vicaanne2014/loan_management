import Decimal from "decimal.js";
import type { FeeTier } from "@/lib/calc/bank";
import type { FacilityRow } from "@/lib/data/bank-cash";
import type { AgreementRow } from "@/lib/data/noncash";

export type CashDraftRow = FacilityRow & { bank_id: string; arrangement_fee?: string | number | null; notes?: string | null; updated_at?: string | null };

const plain = (v: string | number) => new Decimal(v).toFixed();
const percent = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "" : new Decimal(v).times(100).toFixed());
const tierLines = (tiers: FeeTier[] | undefined) => (tiers ?? []).map((t) => `${percent(t.minRatio)} ; ${percent(t.rate)}`).join("\n");

export function cashFormValues(row: CashDraftRow): Record<string, string> {
  return {
    bank_id: row.bank_id,
    agreement_number: row.agreement_number,
    currency_code: row.currency_code,
    facility_type: row.facility_type,
    plafond_amount: plain(row.plafond_amount),
    arrangement_fee: plain(row.arrangement_fee ?? 0),
    start_date: row.start_date,
    end_date: row.end_date,
    margin_1m_pct: percent(row.margin_1m),
    margin_3m_pct: percent(row.margin_3m),
    margin_6m_pct: percent(row.margin_6m),
    fee_basis: row.fee_basis ?? "",
    tiers_undrawn: tierLines(row.fee_tiers?.UNDRAWN),
    tiers_utilization: tierLines(row.fee_tiers?.UTILIZATION),
    fee_payment_days: (row.fee_payment_days ?? []).join(", "),
    notes: row.notes ?? "",
  };
}

export function nonCashFormValues(row: AgreementRow): Record<string, string> {
  return {
    bank_id: row.bank_id,
    agreement_number: row.agreement_number,
    facility_type: row.facility_type,
    currency_code: row.currency_code,
    plafond_amount: plain(row.plafond_amount),
    start_date: row.start_date,
    end_date: row.end_date,
    notes: row.notes ?? "",
  };
}

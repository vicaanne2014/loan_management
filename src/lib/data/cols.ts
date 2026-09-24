/**
 * Daftar kolom SELECT dengan cast ::text untuk uang & rate (AM-2: uang sebagai string,
 * karena JSON number kehilangan presisi pada nilai IDR besar).
 */
const t = (cols: string[]) => cols.map((c) => `${c}::text`).join(",");

export const FACILITY_COLS = [
  "id,agreement_number,related_party_id,facility_type,currency_code,start_date,end_date,initial_end_date",
  "benchmark_type,interest_period_months,day_count_basis,status,current_amendment_no,notes,created_at,created_by,updated_at",
  "party_name,short_name,sap_party_number,party_type,segment,open_tranches,next_due_date,days_to_expiry",
  t(["plafond_amount", "initial_plafond_amount", "margin_rate", "initial_margin_rate", "outstanding_amount",
     "total_drawn_amount", "undrawn_amount", "utilization_pct"]),
].join(",");

export type Facility = {
  id: string; agreement_number: string; related_party_id: string; facility_type: "REVOLVING" | "TERM_LOAN";
  currency_code: string; start_date: string; end_date: string; initial_end_date: string; benchmark_type: string;
  interest_period_months: number; day_count_basis: string; status: string; current_amendment_no: number;
  notes: string | null; created_at: string; created_by: string | null; updated_at: string | null;
  party_name: string; short_name: string | null; sap_party_number: string; party_type: string | null; segment: string | null;
  open_tranches: number; next_due_date: string | null; days_to_expiry: number;
  plafond_amount: string; initial_plafond_amount: string; margin_rate: string; initial_margin_rate: string;
  outstanding_amount: string; total_drawn_amount: string; undrawn_amount: string; utilization_pct: string;
};

export const TRANCHE_COLS = [
  "id,facility_id,tranche_no,disbursement_date,benchmark_type,amendment_no,status",
  "last_period_transaction_id,last_period_start,last_period_end,last_period_status",
  t(["drawdown_amount", "margin_rate", "settled_principal", "outstanding_principal"]),
].join(",");

export type Tranche = {
  id: string; facility_id: string; tranche_no: number; disbursement_date: string; benchmark_type: string;
  amendment_no: number; status: "OPEN" | "CLOSED"; last_period_transaction_id: string | null;
  last_period_start: string | null; last_period_end: string | null; last_period_status: string | null;
  drawdown_amount: string; margin_rate: string; settled_principal: string; outstanding_principal: string;
};

export const TXN_COLS = [
  "id,facility_id,tranche_id,line_no,txn_type,is_period_row,notice_date,disbursement_date,days,due_date",
  "interest_base_mode,interest_base_formula,benchmark_type,rate_tenor,rate_based_date,currency_code,source_flag",
  "external_ref,otc_invoice_number,manual_reason,status,reversal_of_id,preceding_transaction_id,calc_trace,remarks",
  "return_note,created_at,created_by,verified_at,verified_by,posted_at,posted_by,reversed_at,reversed_by,reversal_reason",
  t(["drawdown_amount", "settlement_principal", "interest_base_amount", "benchmark_rate", "margin_rate", "effective_rate",
     "interest_amount", "wht_amount", "total_settlement"]),
].join(",");

export type Txn = {
  id: string; facility_id: string; tranche_id: string | null; line_no: number;
  txn_type: "DRAWDOWN" | "SETTLEMENT" | "INTEREST" | "ROLLOVER" | "REVERSAL"; is_period_row: boolean;
  notice_date: string | null; disbursement_date: string; days: number; due_date: string;
  interest_base_mode: string | null; interest_base_formula: string | null; benchmark_type: string | null;
  rate_tenor: string | null; rate_based_date: string | null; currency_code: string; source_flag: string;
  external_ref: string | null; otc_invoice_number: string | null; manual_reason: string | null;
  status: "DRAFT" | "VERIFIED" | "POSTED" | "REVERSED"; reversal_of_id: string | null;
  preceding_transaction_id: string | null; calc_trace: { step: number; label: string; formula: string; value: string }[] | null;
  remarks: string | null; return_note: string | null; created_at: string; created_by: string | null;
  verified_at: string | null; verified_by: string | null; posted_at: string | null; posted_by: string | null;
  reversed_at: string | null; reversed_by: string | null; reversal_reason: string | null;
  drawdown_amount: string; settlement_principal: string; interest_base_amount: string; benchmark_rate: string | null;
  margin_rate: string | null; effective_rate: string | null; interest_amount: string; wht_amount: string; total_settlement: string;
};

export const QUEUE_COLS = [
  "id,facility_id,transaction_id,period_start,period_end,currency_code,status,otc_invoice_number,reject_reason",
  "failure_reason,approved_by,approved_at,submitted_at,created_at,created_by",
  t(["gross_amount", "wht_amount", "net_amount"]),
].join(",");

export type QueueItem = {
  id: string; facility_id: string; transaction_id: string; period_start: string; period_end: string;
  currency_code: string; status: string; otc_invoice_number: string | null; reject_reason: string | null;
  failure_reason: string | null; approved_by: string | null; approved_at: string | null; submitted_at: string | null;
  created_at: string; created_by: string | null; gross_amount: string; wht_amount: string; net_amount: string;
};

export const RATE_COLS = "id,benchmark_type,rate_based_date,source_note,created_at,created_by," + t(["tenor_1m", "tenor_3m", "tenor_6m", "tenor_1y"]);

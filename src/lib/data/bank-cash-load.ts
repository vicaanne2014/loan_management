import "server-only";
import { db } from "@/lib/supabase/server";
import type { AmendmentRow, EventRow, FacilityRow } from "@/lib/data/bank-cash";
import type { CashInput, FeeMonthJoined } from "@/lib/data/bank-cash-overview";

export const FACILITY_COLS =
  "*, plafond_amount::text, margin_1m::text, margin_3m::text, margin_6m::text, arrangement_fee::text, bank(name)";
export const EVENT_COLS = "*, amount::text, benchmark_rate::text";
export const FEE_COLS = "*, fee_undrawn::text, fee_utilization::text, official_amount::text, adjustment_amount::text";
const FEE_LIST_COLS = "facility_id, month_end, fee_undrawn::text, fee_utilization::text, official_amount::text, adjustment_amount::text";

const PAGE = 1000;
const CHUNK = 100;

export async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await build(from, from + PAGE - 1);
    if (res.error) throw new Error(`Gagal memuat ${what}: ${res.error.message}`);
    const rows = (res.data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));

const AMENDMENT_COLS = "*, new_plafond::text, new_margin_1m::text, new_margin_3m::text, new_margin_6m::text";

export async function attachAmendments<T extends FacilityRow>(facilities: T[]): Promise<T[]> {
  if (!facilities.length) return facilities;
  const rows: (AmendmentRow & { facility_id: string })[] = [];
  for (const ids of chunks(facilities.map((f) => f.id))) {
    rows.push(...(await pageAll<AmendmentRow & { facility_id: string }>(
      (from, to) => db().from("bank_cash_amendment").select(AMENDMENT_COLS).in("facility_id", ids).order("facility_id").order("amendment_no").range(from, to), "amandemen bank",
    )));
  }
  return facilities.map((f) => ({ ...f, amendments: rows.filter((a) => a.facility_id === f.id) }));
}

export async function loadCashInputs(): Promise<CashInput[]> {
  const facilities = await attachAmendments(await pageAll<FacilityRow>(
    (from, to) => db().from("bank_cash_facility").select(FACILITY_COLS).eq("is_deleted", false).order("agreement_number").order("id").range(from, to), "fasilitas bank",
  ));
  if (!facilities.length) return [];
  const events: (EventRow & { facility_id: string })[] = [];
  for (const ids of chunks(facilities.map((f) => f.id))) {
    events.push(...(await pageAll<EventRow & { facility_id: string }>(
      (from, to) => db().from("bank_cash_event").select(EVENT_COLS).in("facility_id", ids).order("facility_id").order("seq").range(from, to), "transaksi bank",
    )));
  }
  return facilities.map((row) => ({ row, events: events.filter((e) => e.facility_id === row.id) }));
}

export async function loadCashOverview(): Promise<{ inputs: CashInput[]; months: FeeMonthJoined[] }> {
  const inputs = await loadCashInputs();
  if (!inputs.length) return { inputs, months: [] };
  const byId = new Map(inputs.map(({ row }) => [row.id, row]));
  const rows: Omit<FeeMonthJoined, "bank_cash_facility">[] = [];
  for (const ids of chunks([...byId.keys()])) {
    rows.push(...(await pageAll<Omit<FeeMonthJoined, "bank_cash_facility">>(
      (from, to) => db().from("bank_cash_fee_month").select(FEE_LIST_COLS).in("facility_id", ids).order("facility_id").order("month_end").range(from, to), "tutup bulan fee",
    )));
  }
  const months = rows.map((m) => {
    const f = byId.get(m.facility_id)!;
    return { ...m, bank_cash_facility: { agreement_number: f.agreement_number, currency_code: f.currency_code, is_deleted: false, bank: f.bank ?? null } };
  });
  return { inputs, months };
}

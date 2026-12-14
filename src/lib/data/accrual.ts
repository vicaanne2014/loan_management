import "server-only";
import Decimal from "decimal.js";
import { db, must } from "@/lib/supabase/server";
import { replayBank } from "@/lib/calc/bank";
import { daysBetween } from "@/lib/calc/engine";
import { prorate, type AccrualLine } from "@/lib/calc/accrual";
import { loadCashInputs } from "@/lib/data/bank-cash-load";
import { eventsFromRows, facilityFromRow, feeSheet } from "@/lib/data/bank-cash";

export async function accrualLines(monthEnd: string) {
  const notes: string[] = [];
  const lines: AccrualLine[] = [];

  // interco: periode berjalan yang belum ditagih
  const [periods, facilities, queue] = await Promise.all([
    db().from("loan_transaction").select("id, facility_id, disbursement_date, due_date, interest_amount::text, currency_code").eq("is_period_row", true).eq("status", "POSTED").eq("is_deleted", false),
    db().from("v_facility_position").select("id, agreement_number, party_name, short_name, sap_party_number"),
    db().from("invoice_interest_queue").select("transaction_id, status").eq("is_deleted", false),
  ]);
  const party = new Map(((must(facilities, "fasilitas") ?? []) as unknown as { id: string; agreement_number: string; party_name: string; short_name: string | null; sap_party_number: string | null }[]).map((f) => [f.id, f]));
  const invoiced = new Set(((queue.data ?? []) as { transaction_id: string; status: string }[]).filter((q) => q.status !== "REJECTED").map((q) => q.transaction_id));
  for (const p of (must(periods, "periode bunga") ?? []) as unknown as { id: string; facility_id: string; disbursement_date: string; due_date: string; interest_amount: string; currency_code: string }[]) {
    const share = invoiced.has(p.id) ? null : prorate(p.interest_amount, p.disbursement_date, p.due_date, monthEnd);
    const f = party.get(p.facility_id);
    if (!share || !f) continue;
    lines.push({ type: "INTERCOMPANY", partner: f.sap_party_number ?? "-", partnerName: f.short_name ?? f.party_name, agreement: f.agreement_number, currency: p.currency_code, from: p.disbursement_date, to: monthEnd, ...share });
  }

  // bank cash: bunga periode berjalan dan commitment fee
  const banks = (must(await db().from("bank").select("id, code, name"), "bank") ?? []) as { id: string; code: string; name: string }[];
  for (const { row, events } of await loadCashInputs()) {
    if (row.status !== "ACTIVE") continue;
    const bank = banks.find((b) => b.id === (row as unknown as { bank_id: string }).bank_id);
    const who = { partner: bank?.code ?? "-", partnerName: bank?.name ?? row.bank?.name ?? "", agreement: row.agreement_number, currency: row.currency_code };
    const { facility } = facilityFromRow(row);
    const upTo = events.filter((e) => e.event_date <= monthEnd);
    for (const d of replayBank(facility, eventsFromRows(upTo), monthEnd).drawdowns) {
      for (const p of d.periods) {
        if (p.interest === null) {
          if (p.start < monthEnd && p.end > monthEnd) notes.push(`${row.agreement_number}: periode ${p.start} menunggu rate, belum diakru.`);
          continue;
        }
        const share = prorate(p.interest, p.start, p.end, monthEnd);
        if (share) lines.push({ type: "BANK", ...who, from: p.start, to: monthEnd, ...share });
      }
    }
    if (row.facility_type === "TERM_LOAN" || monthEnd < row.start_date) continue;
    const sheet = feeSheet(row, events, monthEnd, null);
    if (sheet.accrued.official === null) notes.push(`${row.agreement_number}: dasar commitment fee belum ditetapkan, fee belum diakru.`);
    else if (new Decimal(sheet.accrued.official).gt(0)) {
      lines.push({ type: "COMMITMENT_FEE", ...who, from: sheet.accrued.from, to: monthEnd, days: daysBetween(sheet.accrued.from, monthEnd), amount: new Decimal(sheet.accrued.official).toFixed(2) });
    }
  }

  // leasing: bunga angsuran berikutnya sebanding hari berjalan
  const leases = (must(await db().from("leasing_contract").select("contract_number, currency_code, start_date, lessor(code, name), leasing_installment(due_date, interest::text, paid_date)").eq("is_deleted", false).eq("status", "ACTIVE"), "leasing") ?? []) as unknown as {
    contract_number: string; currency_code: string; start_date: string; lessor: { code: string; name: string } | null;
    leasing_installment: { due_date: string; interest: string; paid_date: string | null }[];
  }[];
  for (const l of leases) {
    let previous = l.start_date;
    for (const i of [...l.leasing_installment].sort((a, b) => a.due_date.localeCompare(b.due_date))) {
      const share = i.paid_date ? null : prorate(i.interest, previous, i.due_date, monthEnd);
      if (share) lines.push({ type: "LEASING", partner: l.lessor?.code ?? "-", partnerName: l.lessor?.name ?? "", agreement: l.contract_number, currency: l.currency_code, from: previous, to: monthEnd, ...share });
      previous = i.due_date;
    }
  }
  return { lines, notes };
}

export function monthEndOf(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

import { db } from "@/lib/supabase/server";
import type { AgreementRow } from "@/lib/data/noncash";

const COLS = "id, bank_id, agreement_number, facility_type, currency_code, plafond_amount::text, start_date, end_date, borrowing_approval_ok, boc_approval_ok, status, notes, updated_at, bank(name)";
const PAGE = 1000;

export async function loadAgreements(): Promise<AgreementRow[]> {
  const out: AgreementRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await db().from("bank_noncash_agreement").select(COLS).eq("is_deleted", false).order("agreement_number").order("id").range(from, from + PAGE - 1);
    if (res.error) throw new Error(`Gagal memuat fasilitas non-cash: ${res.error.message}`);
    const rows = (res.data ?? []) as unknown as AgreementRow[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function loadAgreement(id: string): Promise<AgreementRow | null> {
  const res = await db().from("bank_noncash_agreement").select(COLS).eq("id", id).eq("is_deleted", false).maybeSingle();
  if (res.error) {
    if (/invalid input syntax for type uuid/i.test(res.error.message)) return null;
    throw new Error(res.error.message);
  }
  return res.data as unknown as AgreementRow | null;
}

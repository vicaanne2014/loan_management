import Decimal from "decimal.js";
import { db } from "@/lib/supabase/server";
import type { SubsidiaryInput } from "@/lib/subsidiary-csv";

const COLS = "id, lender_name, borrower_name, lender_key, borrower_key, currency_code, plafond_amount::text, outstanding_amount::text, maturity_date, created_at, created_by, updated_at, updated_by";
const PAGE = 1000;

export type SubsidiaryRow = {
  id: string;
  lender_name: string;
  borrower_name: string;
  lender_key: string;
  borrower_key: string;
  currency_code: "IDR" | "USD";
  plafond_amount: string;
  outstanding_amount: string;
  maturity_date: string;
  created_at: string;
  created_by: string | null;
  updated_at: string | null;
  updated_by: string | null;
};

export type SaveFailure = { index: number; message: string };
export type SaveResult = { added: number; updated: number; unchanged: number; failures: SaveFailure[] };

export const keyOfRow = (r: { lender_key: string; borrower_key: string; currency_code: string }) => `${r.lender_key}|${r.borrower_key}|${r.currency_code}`;

export async function loadSubsidiaryRows(): Promise<SubsidiaryRow[]> {
  const out: SubsidiaryRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await db().from("subsidiary_loan_summary").select(COLS).order("lender_key").order("borrower_key").order("currency_code").range(from, from + PAGE - 1);
    if (res.error) throw new Error(`Gagal memuat rekap antar anak: ${res.error.message}`);
    const rows = (res.data ?? []) as unknown as SubsidiaryRow[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function loadUserNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const names = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 100) {
    const res = await db().from("app_user").select("id, full_name").in("id", unique.slice(i, i + 100));
    if (res.error) throw new Error(`Gagal memuat nama pengguna: ${res.error.message}`);
    for (const u of (res.data ?? []) as { id: string; full_name: string }[]) names.set(u.id, u.full_name);
  }
  return names;
}

const sameAmount = (a: string, b: string) => new Decimal(a).eq(b);

export async function saveSubsidiaryRows(values: SubsidiaryInput[], userId: string): Promise<SaveResult> {
  const result: SaveResult = { added: 0, updated: 0, unchanged: 0, failures: [] };
  if (!values.length) return result;
  const existing = new Map((await loadSubsidiaryRows()).map((r) => [keyOfRow(r), r]));

  for (const [index, v] of values.entries()) {
    const found = existing.get(`${v.lenderKey}|${v.borrowerKey}|${v.currency}`);
    const extra = { ...(v.loanType ? { loan_type: v.loanType } : {}), ...(v.margin ? { margin_pct: v.margin } : {}) };
    if (found) {
      if (sameAmount(found.plafond_amount, v.plafond) && sameAmount(found.outstanding_amount, v.outstanding) && found.maturity_date === v.maturity && !Object.keys(extra).length) {
        result.unchanged++;
        continue;
      }
      const res = await db().from("subsidiary_loan_summary")
        .update({ ...extra, plafond_amount: v.plafond, outstanding_amount: v.outstanding, maturity_date: v.maturity, updated_at: new Date().toISOString(), updated_by: userId })
        .eq("id", found.id);
      if (res.error) result.failures.push({ index, message: res.error.message });
      else result.updated++;
      continue;
    }
    const res = await db().from("subsidiary_loan_summary").insert({
      ...extra, lender_name: v.lender, borrower_name: v.borrower, lender_key: v.lenderKey, borrower_key: v.borrowerKey, currency_code: v.currency,
      plafond_amount: v.plafond, outstanding_amount: v.outstanding, maturity_date: v.maturity, created_by: userId,
    });
    if (res.error) {
      result.failures.push({ index, message: /duplicate|unique/i.test(res.error.message) ? "Baris dengan kunci yang sama baru dibuat pengguna lain. Unggah ulang." : res.error.message });
    } else result.added++;
  }
  return result;
}

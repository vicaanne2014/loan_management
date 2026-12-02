import { db } from "@/lib/supabase/server";
import type { JournalModule, JournalSource } from "@/lib/calc/journal";

type Prefix = "cash" | "noncash" | "icl";
type Row = {
  id: string;
  agreement_number: string;
  currency_code: "IDR" | "USD";
  start_date: string;
  plafond: string;
  bank?: { name: string } | null;
  related_party?: { party_name: string } | null;
};
type AmendmentRow = {
  amendment_no: number;
  effective_from: string;
  amendment_types?: string[];
  amendment_type?: string;
  new_plafond?: string | null;
  new_plafond_amount?: string | null;
};

const HEAD = "id, agreement_number, currency_code, start_date";

const KINDS: Record<Prefix, {
  module: JournalModule; label: string; table: string; columns: string; plafondColumn: string; statuses: string[];
  amendments: { table: string; columns: string } | null;
}> = {
  cash: {
    module: "BANK_CASH", label: "Bank cash", table: "bank_cash_facility", plafondColumn: "plafond_amount", statuses: ["ACTIVE", "CLOSED"],
    columns: `${HEAD}, plafond_amount::text, bank(name)`,
    amendments: { table: "bank_cash_amendment", columns: "amendment_no, effective_from, amendment_types, new_plafond::text" },
  },
  noncash: {
    module: "BANK_NONCASH", label: "Bank non-cash", table: "bank_noncash_agreement", plafondColumn: "plafond_amount", statuses: ["ACTIVE", "CLOSED"],
    columns: `${HEAD}, plafond_amount::text, bank(name)`,
    amendments: null,
  },
  icl: {
    module: "INTERCOMPANY", label: "Intercompany", table: "loan_facility", plafondColumn: "initial_plafond_amount", statuses: ["ACTIVE", "EXPIRED", "CLOSED"],
    columns: `${HEAD}, initial_plafond_amount::text, related_party(party_name)`,
    amendments: { table: "facility_amendment", columns: "amendment_no, effective_from, amendment_type, new_plafond_amount::text" },
  },
};

const PAGE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isPrefix = (value: string): value is Prefix => Object.hasOwn(KINDS, value);

async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await build(from, from + PAGE - 1);
    if (res.error) throw new Error(`Gagal memuat data jurnal: ${res.error.message}`);
    const rows = (res.data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function listJournalContracts(): Promise<{ key: string; label: string }[]> {
  const lists = await Promise.all((Object.keys(KINDS) as Prefix[]).map(async (prefix) => {
    const kind = KINDS[prefix];
    const rows = await pageAll<{ id: string; agreement_number: string }>((from, to) =>
      db().from(kind.table).select("id, agreement_number").eq("is_deleted", false).in("status", kind.statuses).order("agreement_number").order("id").range(from, to));
    return rows.map((r) => ({ key: `${prefix}:${r.id}`, label: `${kind.label}: ${r.agreement_number}` }));
  }));
  return lists.flat();
}

export async function loadJournalSource(key: string): Promise<JournalSource | null> {
  const [prefix, id, ...rest] = key.split(":");
  if (rest.length || !isPrefix(prefix) || !UUID.test(id ?? "")) return null;
  const kind = KINDS[prefix];
  const res = await db().from(kind.table).select(kind.columns).eq("id", id).eq("is_deleted", false).in("status", kind.statuses).maybeSingle();
  if (res.error) throw new Error(`Gagal memuat data jurnal: ${res.error.message}`);
  if (!res.data) return null;
  const row = res.data as unknown as Row & Record<string, string>;

  const history = kind.amendments;
  const amendments = history
    ? await pageAll<AmendmentRow>((from, to) => db().from(history.table).select(history.columns).eq("facility_id", id).order("amendment_no").range(from, to))
    : [];

  return {
    module: kind.module,
    agreementNumber: row.agreement_number,
    counterparty: row.bank?.name ?? row.related_party?.party_name ?? "-",
    currency: row.currency_code,
    startDate: row.start_date,
    initialPlafond: String(row[kind.plafondColumn]),
    amendments: amendments.map((a) => ({
      amendmentNo: a.amendment_no,
      effectiveFrom: a.effective_from,
      newPlafond: a.new_plafond ?? a.new_plafond_amount ?? null,
      changed: a.amendment_types ?? (a.amendment_type ? [a.amendment_type] : []),
    })),
  };
}

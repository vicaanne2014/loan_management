import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { SUPABASE_STUB, seedSql, seedWithoutBankCash } from "@/lib/testing/pglite";

const DIR = "supabase/migrations";
const FIRST = "20261201000001_bank_cash_loan.sql";
const SECOND = "20261201000002_bank_cash_interest_payment.sql";
const FIRST_SHA256 = "366fb3fb2fed493a52cc5869566c0dee1b0dca76cbde94ff4ebba96497ee2bb2";

let db: PGlite;
let userId: string;
let facilityId: string;
let drawdownId: string;
let recorded: string;
let otherTables: string;

const query = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query(sql, params)).rows as T[];
const text = (file: string) => readFileSync(file, "utf8").replace(/\r/g, "");

const recordedRows = () =>
  query<{ rows: string }>(
    `select json_agg(row(id, facility_id, seq, event_type, event_date, drawdown_id, amount, tenor, benchmark_rate, created_at)
            order by seq)::text rows from bank_cash_event`,
  ).then((r) => r[0].rows);

const countOtherRows = async () => {
  const tables = await query<{ t: string }>("select tablename t from pg_tables where schemaname='public' and tablename not like 'bank_cash%' order by 1");
  const out: string[] = [];
  for (const { t } of tables) {
    const [{ h }] = await query<{ h: string }>(`select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) h from "${t}" x`);
    out.push(`${t}:${h}`);
  }
  return out.join(";");
};

let seq = 10;
function insert(values: Record<string, unknown>) {
  const row = { facility_id: facilityId, seq: ++seq, created_by: userId, event_date: "2026-06-10", ...values };
  const keys = Object.keys(row);
  return query<{ id: string }>(
    `insert into bank_cash_event(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    Object.values(row),
  );
}
const payment = (over: Record<string, unknown> = {}) =>
  insert({ event_type: "INTEREST_PAYMENT", drawdown_id: drawdownId, amount: "645833.3333", period_start: "2026-05-08", ...over });

describe("AC-5 migrasi kedua", () => {
  beforeAll(async () => {
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STUB);
    for (const f of readdirSync(DIR).sort().filter((f) => f <= FIRST)) await db.exec(seedSql(`${DIR}/${f}`));
    await db.exec(seedWithoutBankCash("supabase/seed.sql"));
    userId = (await query<{ id: string }>("select id from app_user limit 1"))[0].id;
    const bankId = (await query<{ id: string }>("select id from bank limit 1"))[0].id;
    [{ id: facilityId }] = await query<{ id: string }>(
      `insert into bank_cash_facility(bank_id, agreement_number, currency_code, facility_type, plafond_amount, start_date, end_date, margin_1m, fee_tiers)
       values($1,'BC-M2','IDR','REVOLVING',1000000000,'2026-01-01','2028-12-31',0.015,'{}') returning id`, [bankId],
    );
    [{ id: drawdownId }] = await query<{ id: string }>(
      `insert into bank_cash_event(facility_id, seq, event_type, event_date, amount, tenor, benchmark_rate, created_by)
       values($1,1,'DRAWDOWN','2026-05-08',200000000,'1M',0.0225,$2) returning id`, [facilityId, userId],
    );
    await query(
      "insert into bank_cash_event(facility_id, seq, event_type, event_date, drawdown_id, benchmark_rate, created_by) values($1,2,'ROLLOVER','2026-06-08',$2,0.0215,$3)",
      [facilityId, drawdownId, userId],
    );
    recorded = await recordedRows();
    otherTables = await countOtherRows();
    await db.exec(text(`${DIR}/${SECOND}`));
  }, 120_000);

  it("tidak mengubah baris yang sudah tercatat maupun tabel lain", async () => {
    expect(await recordedRows()).toBe(recorded);
    expect(await countOtherRows()).toBe(otherTables);
  });

  it("file migrasi pertama tidak berubah", () => {
    expect(createHash("sha256").update(text(`${DIR}/${FIRST}`)).digest("hex")).toBe(FIRST_SHA256);
  });

  it("menerima pembayaran bunga yang lengkap", async () => {
    await expect(payment()).resolves.toHaveLength(1);
  });

  it.each([
    ["tanpa periode", { period_start: null }],
    ["tanpa drawdown", { drawdown_id: null }],
    ["tanpa nilai", { amount: null }],
    ["nilai nol", { amount: "0" }],
    ["nilai NaN", { amount: "NaN" }],
    ["periode tak hingga", { period_start: "infinity" }],
    ["tanggal tak hingga", { event_date: "infinity" }],
    ["dengan tenor", { tenor: "1M" }],
    ["dengan rate", { benchmark_rate: "0.02" }],
    ["dibayar sebelum periodenya mulai", { event_date: "2026-05-07" }],
  ])("menolak pembayaran bunga %s", async (_label, over) => {
    await expect(payment(over)).rejects.toThrow(/constraint/i);
  });

  it.each([
    ["DRAWDOWN", { event_type: "DRAWDOWN", amount: "5", tenor: "1M" }],
    ["ROLLOVER", { event_type: "ROLLOVER" }],
    ["RATE", { event_type: "RATE", benchmark_rate: "0.02" }],
    ["REPAYMENT", { event_type: "REPAYMENT", amount: "5" }],
  ])("jenis %s menolak kolom periode", async (type, values) => {
    const reference = type === "DRAWDOWN" ? {} : { drawdown_id: drawdownId };
    await expect(insert({ ...values, ...reference, period_start: "2026-05-08" })).rejects.toThrow(/constraint/i);
  });

  it("masih menolak jenis yang tidak dikenal dan rujukan ke baris yang bukan drawdown", async () => {
    await expect(insert({ event_type: "LAINNYA", drawdown_id: drawdownId })).rejects.toThrow(/constraint/i);
    const [{ id }] = await payment({ period_start: "2026-05-09" });
    await expect(payment({ drawdown_id: id })).rejects.toThrow(/harus merujuk baris DRAWDOWN/i);
  });

  it("pembayaran bunga tercatat tidak bisa diubah atau dihapus, tetapi bisa dibalik", async () => {
    const [{ id }] = await payment({ period_start: "2026-05-10" });
    await expect(query("update bank_cash_event set amount = 1 where id = $1", [id])).rejects.toThrow(/tidak dapat diubah/i);
    await expect(query("delete from bank_cash_event where id = $1", [id])).rejects.toThrow(/tidak dapat diubah/i);
    await expect(insert({ event_type: "REVERSAL", reverses_event_id: id })).resolves.toHaveLength(1);
  });

  it("file migrasi kedua tidak memuat komentar", () => {
    expect(text(`${DIR}/${SECOND}`)).not.toMatch(/--/);
  });
});

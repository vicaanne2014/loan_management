import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { SUPABASE_STUB, seedSql } from "@/lib/testing/pglite";

const DIR = "supabase/migrations";
const NEW_MIGRATION = "20261203000001_subsidiary_loan_summary.sql";

let db: PGlite;
let userId: string;
let before: string;

const query = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const text = (file: string) => readFileSync(file, "utf8").replace(/\r/g, "");

const snapshot = async () => {
  const tables = await query<{ t: string }>("select tablename t from pg_tables where schemaname='public' and tablename not in ('subsidiary_loan_summary','audit_log') order by 1");
  const out: string[] = [];
  for (const { t } of tables) {
    const [{ h }] = await query<{ h: string }>(`select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) h from "${t}" x`);
    out.push(`${t}:${h}`);
  }
  return out.join(";");
};

let n = 0;
function insert(values: Record<string, unknown>) {
  const lender = (values.lender_name as string | undefined) ?? `Pemberi ${++n}`;
  const borrower = (values.borrower_name as string | undefined) ?? "PT Penerima";
  const row = {
    lender_name: lender, borrower_name: borrower, lender_key: lender.trim().toLowerCase(), borrower_key: borrower.trim().toLowerCase(),
    currency_code: "USD", plafond_amount: "1000", outstanding_amount: "100", maturity_date: "2027-01-01", created_by: userId, ...values,
  };
  const keys = Object.keys(row);
  return query<{ id: string }>(
    `insert into subsidiary_loan_summary(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    Object.values(row),
  );
}

describe("AC-2 migrasi rekap antar anak", () => {
  beforeAll(async () => {
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STUB);
    for (const f of readdirSync(DIR).sort().filter((f) => f < NEW_MIGRATION)) await db.exec(seedSql(`${DIR}/${f}`));
    await db.exec(seedSql("supabase/seed.sql"));
    userId = (await query<{ id: string }>("select id from app_user limit 1"))[0].id;
    before = await snapshot();
    await db.exec(text(`${DIR}/${NEW_MIGRATION}`));
  }, 120_000);

  it("tidak mengubah tabel atau baris yang sudah ada", async () => {
    expect(await snapshot()).toBe(before);
  });

  it("menerima baris yang sah dan mencatatnya di jejak audit", async () => {
    await expect(insert({ lender_name: "PT Tuah Turangga Agung", borrower_name: "PT ABB" })).resolves.toHaveLength(1);
    const [{ c }] = await query<{ c: string }>("select count(*) c from audit_log where entity_type = 'subsidiary_loan_summary'");
    expect(Number(c)).toBeGreaterThan(0);
  });

  it("pembaruan nilai diterima dan tercatat di jejak audit", async () => {
    const [{ id }] = await insert({});
    await query("update subsidiary_loan_summary set outstanding_amount = 250, updated_by = $2, updated_at = now() where id = $1", [id, userId]);
    const rows = await query<{ n: string }>("select count(*) n from audit_log where entity_type = 'subsidiary_loan_summary' and action = 'UPDATE' and entity_id = $1", [id]);
    expect(Number(rows[0].n)).toBe(1);
  });

  it.each([
    ["plafon nol", { plafond_amount: "0" }],
    ["plafon NaN", { plafond_amount: "NaN" }],
    ["outstanding negatif", { outstanding_amount: "-1" }],
    ["outstanding NaN", { outstanding_amount: "NaN" }],
    ["outstanding melebihi plafon", { plafond_amount: "100", outstanding_amount: "100.0001" }],
    ["mata uang lain", { currency_code: "EUR" }],
    ["jatuh tempo tak hingga", { maturity_date: "infinity" }],
    ["pemberi hanya spasi", { lender_name: "   ", lender_key: "" }],
    ["kunci pemberi tidak cocok dengan nama", { lender_name: "PT A", lender_key: "pt b" }],
    ["kunci penerima tidak cocok dengan nama", { borrower_name: "PT A", borrower_key: "pt b" }],
    ["nama lebih dari 200 karakter", { lender_name: "x".repeat(201), lender_key: "x".repeat(201) }],
  ])("menolak baris dengan %s", async (_label, over) => {
    await expect(insert(over)).rejects.toThrow(/constraint/i);
  });

  it("menolak kunci yang sama walau beda huruf besar kecil dan spasi luar, tetapi memisahkan mata uang", async () => {
    await insert({ lender_name: "PT Kembar", borrower_name: "PT B", currency_code: "USD" });
    await expect(insert({ lender_name: " PT KEMBAR ", borrower_name: "pt b", currency_code: "USD" })).rejects.toThrow(/ux_subsidiary_key|unique|duplicate/i);
    await expect(insert({ lender_name: "PT Kembar", borrower_name: "PT B", currency_code: "IDR" })).resolves.toHaveLength(1);
  });

  it("tidak bisa menghapus atau mengosongkan tabel", async () => {
    await expect(query("delete from subsidiary_loan_summary")).rejects.toThrow(/tidak dapat dihapus/i);
    await expect(query("truncate subsidiary_loan_summary")).rejects.toThrow(/tidak dapat dihapus/i);
  });

  it("tidak bisa mengubah pemberi, penerima, atau mata uang", async () => {
    const [{ id }] = await insert({});
    await expect(query("update subsidiary_loan_summary set currency_code = 'IDR' where id = $1", [id])).rejects.toThrow(/tidak dapat diubah/i);
    await expect(query("update subsidiary_loan_summary set lender_name = 'Lain', lender_key = 'lain' where id = $1", [id])).rejects.toThrow(/tidak dapat diubah/i);
  });

  it("hanya peran server yang membaca, menambah, dan memperbarui", async () => {
    const can = async (role: string, priv: string) =>
      (await query<{ ok: boolean }>("select has_table_privilege($1, 'subsidiary_loan_summary', $2) ok", [role, priv]))[0].ok;
    for (const priv of ["SELECT", "INSERT", "UPDATE"]) expect(await can("service_role", priv)).toBe(true);
    for (const priv of ["DELETE", "TRUNCATE"]) expect(await can("service_role", priv)).toBe(false);
    for (const role of ["anon", "authenticated"]) for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await can(role, priv)).toBe(false);
  });
});

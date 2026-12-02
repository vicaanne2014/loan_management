import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { SUPABASE_STUB, seedSql } from "@/lib/testing/pglite";

const DIR = "supabase/migrations";
const NEW_MIGRATION = "20261204000001_bank_noncash_agreement.sql";

let db: PGlite;
let userId: string;
let bankId: string;
let before: string;

const query = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const text = (file: string) => readFileSync(file, "utf8").replace(/\r/g, "");

const snapshot = async () => {
  const tables = await query<{ t: string }>("select tablename t from pg_tables where schemaname='public' and tablename not in ('bank_noncash_agreement','audit_log') order by 1");
  const out: string[] = [];
  for (const { t } of tables) {
    const [{ h }] = await query<{ h: string }>(`select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) h from "${t}" x`);
    out.push(`${t}:${h}`);
  }
  return out.join(";");
};

let n = 0;
function insert(values: Record<string, unknown>) {
  const row = {
    bank_id: bankId, agreement_number: `NC-${++n}`, facility_type: "BANK_GARANSI", currency_code: "IDR", plafond_amount: "1000000", start_date: "2026-01-01",
    end_date: "2027-01-01", borrowing_approval_ok: true, boc_approval_ok: true, status: "ACTIVE", created_by: userId, ...values,
  };
  const keys = Object.keys(row);
  return query<{ id: string }>(
    `insert into bank_noncash_agreement(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    Object.values(row),
  );
}

describe("AC-1 migrasi fasilitas non-cash", () => {
  beforeAll(async () => {
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STUB);
    for (const f of readdirSync(DIR).sort().filter((f) => f < NEW_MIGRATION)) await db.exec(seedSql(`${DIR}/${f}`));
    await db.exec(seedSql("supabase/seed.sql"));
    userId = (await query<{ id: string }>("select id from app_user limit 1"))[0].id;
    bankId = (await query<{ id: string }>("select id from bank limit 1"))[0].id;
    before = await snapshot();
    await db.exec(text(`${DIR}/${NEW_MIGRATION}`));
  }, 120_000);

  it("tidak mengubah tabel atau baris yang sudah ada", async () => {
    expect(await snapshot()).toBe(before);
  });

  it.each(["SKBDN_LC", "BANK_GARANSI", "FX_LINE"])("menerima fasilitas bertipe %s dan mencatatnya di jejak audit", async (type) => {
    const [{ id }] = await insert({ facility_type: type });
    const [{ c }] = await query<{ c: string }>("select count(*) c from audit_log where entity_type = 'bank_noncash_agreement' and entity_id = $1", [id]);
    expect(Number(c)).toBe(1);
  });

  it("menerima DRAFT tanpa centang", async () => {
    await expect(insert({ status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false })).resolves.toHaveLength(1);
  });

  it.each([
    ["ACTIVE tanpa kedua centang", { borrowing_approval_ok: false, boc_approval_ok: false }],
    ["ACTIVE dengan satu centang", { boc_approval_ok: false }],
    ["CLOSED tanpa centang", { status: "CLOSED", borrowing_approval_ok: false }],
    ["tipe tidak dikenal", { facility_type: "LAINNYA" }],
    ["mata uang lain", { currency_code: "EUR" }],
    ["plafon nol", { plafond_amount: "0" }],
    ["plafon NaN", { plafond_amount: "NaN" }],
    ["akhir sama dengan mulai", { end_date: "2026-01-01" }],
    ["akhir sebelum mulai", { end_date: "2025-12-31" }],
    ["tanggal tak hingga", { end_date: "infinity" }],
    ["status tidak dikenal", { status: "BEKU" }],
    ["nomor perjanjian kosong", { agreement_number: "  " }],
    ["nomor perjanjian lebih dari 100 karakter", { agreement_number: "x".repeat(101) }],
    ["nomor perjanjian dengan spasi di ujung", { agreement_number: "NC-SPASI " }],
  ])("menolak fasilitas dengan %s", async (_label, over) => {
    await expect(insert(over)).rejects.toThrow(/constraint|harus berstatus DRAFT atau ACTIVE/i);
  });

  it("menolak nomor perjanjian yang sama pada baris yang masih hidup", async () => {
    await insert({ agreement_number: "NC-KEMBAR" });
    await expect(insert({ agreement_number: "NC-KEMBAR" })).rejects.toThrow(/ux_bank_noncash_agreement|unique|duplicate/i);
  });

  it("menolak nomor perjanjian yang sama walau beda huruf besar kecil", async () => {
    await insert({ agreement_number: "NC-Huruf" });
    await expect(insert({ agreement_number: "nc-huruf" })).rejects.toThrow(/ux_bank_noncash_agreement|unique|duplicate/i);
  });

  it.each(["CANCELLED", "CLOSED"])("menolak baris baru yang langsung berstatus %s", async (status) => {
    await expect(insert({ status, borrowing_approval_ok: false, boc_approval_ok: false })).rejects.toThrow(/harus berstatus DRAFT atau ACTIVE|constraint/i);
    await expect(insert({ status })).rejects.toThrow(/harus berstatus DRAFT atau ACTIVE/i);
  });

  it("menolak bank yang tidak ada", async () => {
    await expect(insert({ bank_id: "00000000-0000-0000-0000-000000000000" })).rejects.toThrow(/foreign key|violates/i);
  });

  it("DRAFT bisa dikonfirmasi menjadi ACTIVE dengan kedua centang, dan syaratnya boleh diubah selagi DRAFT", async () => {
    const [{ id }] = await insert({ status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false });
    await query("update bank_noncash_agreement set plafond_amount = 2000000 where id = $1", [id]);
    await expect(query("update bank_noncash_agreement set status = 'ACTIVE' where id = $1", [id])).rejects.toThrow(/constraint/i);
    await query("update bank_noncash_agreement set status = 'ACTIVE', borrowing_approval_ok = true, boc_approval_ok = true where id = $1", [id]);
    const [{ status }] = await query<{ status: string }>("select status from bank_noncash_agreement where id = $1", [id]);
    expect(status).toBe("ACTIVE");
  });

  it("DRAFT tidak bisa dibatalkan atau diberi status lain", async () => {
    const [{ id }] = await insert({ status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false });
    await expect(query("update bank_noncash_agreement set status = 'CANCELLED' where id = $1", [id])).rejects.toThrow(/hanya dapat tetap DRAFT atau menjadi ACTIVE/i);
  });

  it("fasilitas ACTIVE hanya bisa ditutup tanpa mengubah syaratnya", async () => {
    const [{ id }] = await insert({});
    await expect(query("update bank_noncash_agreement set plafond_amount = 1 where id = $1", [id])).rejects.toThrow(/hanya dapat ditutup/i);
    await expect(query("update bank_noncash_agreement set status = 'DRAFT' where id = $1", [id])).rejects.toThrow(/hanya dapat ditutup/i);
    await expect(query("update bank_noncash_agreement set status = 'CANCELLED' where id = $1", [id])).rejects.toThrow(/hanya dapat ditutup/i);
    await expect(query("update bank_noncash_agreement set is_deleted = true where id = $1", [id])).rejects.toThrow(/hanya dapat ditutup/i);
    await expect(query("update bank_noncash_agreement set status = 'CLOSED', end_date = '2030-01-01' where id = $1", [id])).rejects.toThrow(/hanya dapat ditutup/i);
    await expect(query("update bank_noncash_agreement set status = 'CLOSED', boc_approval_ok = false where id = $1", [id])).rejects.toThrow(/constraint|hanya dapat ditutup/i);
    await query("update bank_noncash_agreement set status = 'CLOSED', updated_by = $2, updated_at = now() where id = $1", [id, userId]);
    const [{ status }] = await query<{ status: string }>("select status from bank_noncash_agreement where id = $1", [id]);
    expect(status).toBe("CLOSED");
  });

  it("fasilitas CLOSED tidak bisa diubah lagi", async () => {
    const [{ id }] = await insert({});
    await query("update bank_noncash_agreement set status = 'CLOSED' where id = $1", [id]);
    await expect(query("update bank_noncash_agreement set status = 'ACTIVE' where id = $1", [id])).rejects.toThrow(/hanya dapat ditutup/i);
    await expect(query("update bank_noncash_agreement set notes = 'x' where id = $1", [id])).rejects.toThrow(/hanya dapat ditutup/i);
  });

  it("tidak bisa dihapus atau dikosongkan", async () => {
    await expect(query("delete from bank_noncash_agreement")).rejects.toThrow(/tidak dapat dihapus/i);
    await expect(query("truncate bank_noncash_agreement")).rejects.toThrow(/tidak dapat dihapus/i);
  });

  it("hanya peran server yang membaca, menambah, dan memperbarui", async () => {
    const can = async (role: string, priv: string) =>
      (await query<{ ok: boolean }>("select has_table_privilege($1, 'bank_noncash_agreement', $2) ok", [role, priv]))[0].ok;
    for (const priv of ["SELECT", "INSERT", "UPDATE"]) expect(await can("service_role", priv)).toBe(true);
    for (const priv of ["DELETE", "TRUNCATE"]) expect(await can("service_role", priv)).toBe(false);
    for (const role of ["anon", "authenticated"]) for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await can(role, priv)).toBe(false);
  });
});

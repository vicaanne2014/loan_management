import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { SUPABASE_STUB, seedSql } from "@/lib/testing/pglite";

const DIR = "supabase/migrations";
const NEW_MIGRATION = "20261205000001_draft_edit_discard.sql";

let db: PGlite;
let userId: string;
let bankId: string;
let before: string;

const query = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const text = (file: string) => readFileSync(file, "utf8").replace(/\r/g, "");

const snapshot = async () => {
  const tables = await query<{ t: string }>("select tablename t from pg_tables where schemaname='public' and tablename <> 'audit_log' order by 1");
  const out: string[] = [];
  for (const { t } of tables) {
    const [{ h }] = await query<{ h: string }>(`select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) h from "${t}" x`);
    out.push(`${t}:${h}`);
  }
  return out.join(";");
};

let n = 0;
async function cash(status: "DRAFT" | "ACTIVE", number = `CASH-${++n}`) {
  const ok = status === "ACTIVE";
  const [{ id }] = await query<{ id: string }>(
    `insert into bank_cash_facility(bank_id, agreement_number, currency_code, facility_type, plafond_amount, start_date, end_date, margin_1m, fee_tiers, status, borrowing_approval_ok, boc_approval_ok, created_by)
     values($1,$2,'IDR','REVOLVING',1000000,'2026-01-01','2028-12-31',0.015,'{}',$3,$4,$4,$5) returning id`, [bankId, number, status, ok, userId],
  );
  return id;
}
async function noncash(status: "DRAFT" | "ACTIVE", number = `NC-${++n}`) {
  const ok = status === "ACTIVE";
  const [{ id }] = await query<{ id: string }>(
    `insert into bank_noncash_agreement(bank_id, agreement_number, facility_type, currency_code, plafond_amount, start_date, end_date, status, borrowing_approval_ok, boc_approval_ok, created_by)
     values($1,$2,'FX_LINE','USD',1000,'2026-01-01','2028-12-31',$3,$4,$4,$5) returning id`, [bankId, number, status, ok, userId],
  );
  return id;
}
const set = (table: string, id: string, assignments: string) => query(`update ${table} set ${assignments} where id = $1`, [id]);
const statusOf = async (table: string, id: string) => (await query<{ status: string }>(`select status from ${table} where id = $1`, [id]))[0].status;

describe("AC-1 migrasi ubah dan buang draf", () => {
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

  it("tidak mengubah baris yang sudah ada", async () => {
    expect(await snapshot()).toBe(before);
  });

  describe.each([
    ["bank_cash_facility", cash],
    ["bank_noncash_agreement", noncash],
  ] as const)("tabel %s", (table, create) => {
    it("draf boleh diubah, dan menjadi ACTIVE dengan kedua centang", async () => {
      const id = await create("DRAFT");
      await set(table, id, "plafond_amount = 2000000, agreement_number = agreement_number || '-B'");
      await expect(set(table, id, "status = 'ACTIVE'")).rejects.toThrow(/constraint/i);
      await set(table, id, "status = 'ACTIVE', borrowing_approval_ok = true, boc_approval_ok = true");
      expect(await statusOf(table, id)).toBe("ACTIVE");
    });

    it("draf boleh dibatalkan hanya bersama tanda terhapus, dan nomornya bisa dipakai lagi", async () => {
      const number = `FREE-${table}`;
      const id = await create("DRAFT", number);
      await expect(set(table, id, "status = 'CANCELLED'")).rejects.toThrow(/ditandai terhapus/i);
      await expect(set(table, id, "is_deleted = true")).rejects.toThrow(/ditandai terhapus/i);
      await expect(create("DRAFT", number)).rejects.toThrow(/unique|duplicate/i);
      await set(table, id, "status = 'CANCELLED', is_deleted = true");
      await expect(create("DRAFT", number)).resolves.toBeTruthy();
    });

    it("baris yang sudah dibatalkan bersifat final", async () => {
      const id = await create("DRAFT");
      await set(table, id, "status = 'CANCELLED', is_deleted = true");
      await expect(set(table, id, "status = 'DRAFT', is_deleted = false")).rejects.toThrow(/tidak dapat diubah|hanya dapat ditutup/i);
      await expect(set(table, id, "plafond_amount = 5")).rejects.toThrow(/tidak dapat diubah|hanya dapat ditutup/i);
    });

    it("fasilitas ACTIVE tidak bisa diubah syaratnya atau dibatalkan", async () => {
      const id = await create("ACTIVE");
      await expect(set(table, id, "plafond_amount = 5")).rejects.toThrow(/tidak dapat diubah|hanya dapat ditutup/i);
      await expect(set(table, id, "status = 'CANCELLED', is_deleted = true")).rejects.toThrow(/tidak dapat diubah|hanya dapat ditutup/i);
      await expect(set(table, id, "status = 'DRAFT'")).rejects.toThrow(/tidak dapat diubah|hanya dapat ditutup/i);
    });

    it("tidak bisa dihapus", async () => {
      const id = await create("DRAFT");
      await expect(query(`delete from ${table} where id = $1`, [id])).rejects.toThrow(/tidak dapat dihapus/i);
    });
  });

  it("menutup fasilitas non-cash ACTIVE tetap berjalan", async () => {
    const id = await noncash("ACTIVE");
    await set("bank_noncash_agreement", id, "status = 'CLOSED'");
    expect(await statusOf("bank_noncash_agreement", id)).toBe("CLOSED");
  });

  it("tabel bank cash tidak bisa dikosongkan", async () => {
    await expect(query("truncate bank_cash_facility cascade")).rejects.toThrow(/Fasilitas bank cash tidak dapat dihapus/);
  });
});

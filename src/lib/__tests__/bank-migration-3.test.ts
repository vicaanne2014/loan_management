import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { SUPABASE_STUB, seedSql } from "@/lib/testing/pglite";

const DIR = "supabase/migrations";
const THIRD = "20261202000001_bank_cash_amendment.sql";
const SECOND = "20261201000002_bank_cash_interest_payment.sql";
const SECOND_SHA256 = "1cbb8d793f57bac3f473211af7ac9fc4bd9c6dadef6c828d906436ff9f21b065";

let db: PGlite;
let userId: string;
let facilityId: string;
let draftId: string;
let before: string;

const query = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const text = (file: string) => readFileSync(file, "utf8").replace(/\r/g, "");

const snapshot = async () => {
  const tables = await query<{ t: string }>("select tablename t from pg_tables where schemaname='public' and tablename not in ('bank_cash_amendment','audit_log') order by 1");
  const out: string[] = [];
  for (const { t } of tables) {
    const [{ h }] = await query<{ h: string }>(`select md5(coalesce(string_agg(x::text, ',' order by x::text), '')) h from "${t}" x`);
    out.push(`${t}:${h}`);
  }
  return out.join(";");
};

let no = 0;
let day = 0;
const date = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
function insert(values: Record<string, unknown>, facility = facilityId) {
  const row = { facility_id: facility, amendment_no: ++no, effective_from: date(100 + ++day), amendment_types: ["MARGIN"], new_margin_3m: "0.025", created_by: userId, ...values };
  const keys = Object.keys(row);
  return query<{ id: string }>(
    `insert into bank_cash_amendment(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    Object.values(row),
  );
}
const withTicks = { borrowing_approval_ok: true, boc_approval_ok: true };

describe("AC-2 migrasi amandemen bank cash", () => {
  beforeAll(async () => {
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STUB);
    for (const f of readdirSync(DIR).sort().filter((f) => f <= SECOND)) await db.exec(seedSql(`${DIR}/${f}`));
    await db.exec(seedSql("supabase/seed.sql"));
    userId = (await query<{ id: string }>("select id from app_user limit 1"))[0].id;
    const bankId = (await query<{ id: string }>("select id from bank limit 1"))[0].id;
    [{ id: facilityId }] = await query<{ id: string }>(
      `insert into bank_cash_facility(bank_id, agreement_number, currency_code, facility_type, plafond_amount, start_date, end_date, margin_3m, fee_tiers, status, borrowing_approval_ok, boc_approval_ok)
       values($1,'BC-M3','IDR','REVOLVING',1000000000,'2026-01-01','2028-12-31',0.02,'{}','ACTIVE',true,true) returning id`, [bankId],
    );
    [{ id: draftId }] = await query<{ id: string }>(
      `insert into bank_cash_facility(bank_id, agreement_number, currency_code, facility_type, plafond_amount, start_date, end_date, margin_3m, fee_tiers)
       values($1,'BC-M3-DRAFT','IDR','REVOLVING',1000000000,'2026-01-01','2028-12-31',0.02,'{}') returning id`, [bankId],
    );
    before = await snapshot();
    await db.exec(text(`${DIR}/${THIRD}`));
  }, 120_000);

  it("tidak mengubah tabel atau baris yang sudah ada", async () => {
    expect(await snapshot()).toBe(before);
  });

  it("file migrasi kedua tidak berubah", () => {
    expect(createHash("sha256").update(text(`${DIR}/${SECOND}`)).digest("hex")).toBe(SECOND_SHA256);
  });

  it("menerima amandemen margin saja tanpa centang, dan mencatatnya di jejak audit", async () => {
    await expect(insert({})).resolves.toHaveLength(1);
    const [{ n }] = await query<{ n: string }>("select count(*) n from audit_log where entity_type = 'bank_cash_amendment'");
    expect(Number(n)).toBeGreaterThan(0);
  });

  it("menerima amandemen gabungan dengan kedua centang", async () => {
    await expect(insert({ amendment_types: ["PLAFOND", "END_DATE", "MARGIN"], new_plafond: "1500000000", new_end_date: "2029-12-31", new_margin_1m: "0.01", ...withTicks })).resolves.toHaveLength(1);
  });

  it.each([
    ["plafon tanpa centang", { amendment_types: ["PLAFOND"], new_plafond: "1100000000", new_margin_3m: null }],
    ["tanggal akhir tanpa centang", { amendment_types: ["END_DATE"], new_end_date: "2029-12-31", new_margin_3m: null }],
    ["plafon dengan satu centang", { amendment_types: ["PLAFOND"], new_plafond: "1100000000", new_margin_3m: null, borrowing_approval_ok: true }],
    ["tanpa perubahan apa pun", { amendment_types: ["MARGIN"], new_margin_3m: null }],
    ["jenis tidak cocok dengan nilai", { amendment_types: ["PLAFOND"] }],
    ["jenis kosong", { amendment_types: [] }],
    ["jenis tidak dikenal", { amendment_types: ["LAINNYA"] }],
    ["plafon nol", { amendment_types: ["PLAFOND"], new_plafond: "0", new_margin_3m: null, ...withTicks }],
    ["plafon NaN", { amendment_types: ["PLAFOND"], new_plafond: "NaN", new_margin_3m: null, ...withTicks }],
    ["margin nol", { new_margin_3m: "0" }],
    ["margin negatif", { new_margin_3m: "-0.01" }],
    ["margin di atas 50 persen", { new_margin_3m: "0.51" }],
    ["tanggal berlaku tak hingga", { effective_from: "infinity" }],
    ["nomor amandemen nol", { amendment_no: 0 }],
  ])("menolak amandemen %s", async (_label, over) => {
    await expect(insert(over)).rejects.toThrow(/constraint|sesudah akhir fasilitas/i);
  });

  it("menolak nomor amandemen yang berulang dalam satu fasilitas", async () => {
    const amendmentNo = no + 1;
    await insert({ amendment_no: amendmentNo });
    await expect(insert({ amendment_no: amendmentNo })).rejects.toThrow(/unique|duplicate/i);
  });

  it("menolak tanggal berlaku yang berulang dalam satu fasilitas", async () => {
    const effective = date(900);
    await insert({ effective_from: effective });
    await expect(insert({ effective_from: effective })).rejects.toThrow(/unique|duplicate/i);
  });

  it("menolak tanggal berlaku sebelum amandemen sebelumnya", async () => {
    await expect(insert({ effective_from: date(5) })).rejects.toThrow(/sesudah amandemen sebelumnya/i);
  });

  it("menolak tanggal berlaku sebelum fasilitas mulai", async () => {
    await expect(insert({ effective_from: "2025-12-31" })).rejects.toThrow(/sebelum fasilitas mulai/i);
  });

  it("menolak tanggal akhir baru yang tidak sesudah mulai fasilitas", async () => {
    await expect(insert({ amendment_types: ["END_DATE"], new_end_date: "2026-01-01", new_margin_3m: null, effective_from: date(2000), ...withTicks })).rejects.toThrow(/sesudah mulai fasilitas/i);
  });

  it("menolak tanggal akhir baru yang sebelum tanggal berlaku", async () => {
    await expect(insert({ amendment_types: ["END_DATE"], new_end_date: "2026-06-15", new_margin_3m: null, effective_from: date(4000), ...withTicks })).rejects.toThrow(/sebelum tanggal berlaku/i);
  });

  it("menolak tanggal berlaku sesudah akhir fasilitas yang berlaku, dan memakai akhir dari amandemen sebelumnya", async () => {
    await expect(insert({ effective_from: "2031-01-01" })).rejects.toThrow(/sesudah akhir fasilitas yang berlaku/i);
    await insert({ effective_from: "2029-12-01", amendment_types: ["END_DATE"], new_end_date: "2031-06-30", new_margin_3m: null, ...withTicks });
    await expect(insert({ effective_from: "2031-01-01" })).resolves.toHaveLength(1);
    await expect(insert({ effective_from: "2031-07-01" })).rejects.toThrow(/sesudah akhir fasilitas yang berlaku/i);
  });

  it("menolak amandemen pada fasilitas yang bukan ACTIVE", async () => {
    await expect(insert({}, draftId)).rejects.toThrow(/fasilitas aktif/i);
  });

  it("tidak bisa diubah, dihapus, atau dikosongkan", async () => {
    await expect(query("update bank_cash_amendment set notes = 'x'")).rejects.toThrow(/tidak dapat diubah/i);
    await expect(query("delete from bank_cash_amendment")).rejects.toThrow(/tidak dapat diubah/i);
    await expect(query("truncate bank_cash_amendment")).rejects.toThrow(/tidak dapat diubah/i);
  });

  it("hanya peran server yang membaca dan menambah, peran lain tidak punya akses", async () => {
    const can = async (role: string, priv: string) =>
      (await query<{ ok: boolean }>("select has_table_privilege($1, 'bank_cash_amendment', $2) ok", [role, priv]))[0].ok;
    expect(await can("service_role", "SELECT")).toBe(true);
    expect(await can("service_role", "INSERT")).toBe(true);
    for (const priv of ["UPDATE", "DELETE", "TRUNCATE"]) expect(await can("service_role", priv)).toBe(false);
    for (const role of ["anon", "authenticated"]) for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await can(role, priv)).toBe(false);
  });
});

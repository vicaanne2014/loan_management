import { readFileSync, readdirSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { seedWithoutBankCash } from "@/lib/testing/pglite";

const NEW_MIGRATION = "20261201000001_bank_cash_loan.sql";
const NEW_TABLES = ["bank_cash_event", "bank_cash_facility", "bank_cash_fee_month"];
const DIR = "supabase/migrations";

const SUPABASE_STUB = `
  create schema if not exists auth;
  create table auth.users (id uuid primary key, instance_id uuid, aud text, role text, email text, encrypted_password text,
    email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz,
    updated_at timestamptz, confirmation_token text, email_change text, email_change_token_new text, recovery_token text);
  create table auth.identities (id uuid primary key, user_id uuid, provider_id text, identity_data jsonb, provider text,
    last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
  create schema if not exists storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create schema if not exists extensions;
  create role anon; create role authenticated; create role service_role;
`;

let db: PGlite;
let before: Record<string, { columns: string[]; rows: string }>;
let userId: string;
let bankId: string;

const query = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query(sql, params)).rows as T[];
const sql = (file: string) => readFileSync(file, "utf8").replaceAll("extensions.crypt", "crypt").replaceAll("extensions.gen_salt", "gen_salt");

async function snapshot(only?: Record<string, { columns: string[] }>) {
  const tables = only
    ? Object.keys(only)
    : (await query<{ t: string }>("select tablename t from pg_tables where schemaname='public' order by 1")).map((r) => r.t);
  const out: Record<string, { columns: string[]; rows: string }> = {};
  for (const t of tables) {
    const columns = only?.[t].columns ?? (await query<{ c: string }>(
      "select column_name c from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position", [t],
    )).map((r) => r.c);
    const [{ rows }] = await query<{ rows: string }>(
      `select coalesce(json_agg(x order by x::text), '[]')::text rows from (select row(${columns.map((c) => `"${c}"`).join(",")}) x from "${t}") s`,
    );
    out[t] = { columns, rows };
  }
  return out;
}

async function newFacility(agreement: string, over: Record<string, unknown> = {}) {
  const row = {
    bank_id: bankId, agreement_number: agreement, currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000",
    start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.015", fee_tiers: "{}", created_by: userId, ...over,
  };
  const keys = Object.keys(row);
  const [{ id }] = await query<{ id: string }>(
    `insert into bank_cash_facility(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    Object.values(row),
  );
  return id;
}

const drawdown = async (facility: string, seq: number) =>
  (await query<{ id: string }>(
    `insert into bank_cash_event(facility_id, seq, event_type, event_date, amount, tenor, created_by)
     values($1,$2,'DRAWDOWN','2026-05-08',200000000,'1M',$3) returning id`, [facility, seq, userId],
  ))[0].id;

async function insertClose(facility: string, over: Record<string, unknown> = {}) {
  const row = {
    facility_id: facility, month_end: "2026-06-30", period_from: "2026-05-25", fee_undrawn: "10", fee_utilization: "20",
    segments: "[]", created_by: userId, ...over,
  };
  const keys = Object.keys(row);
  return query(
    `insert into bank_cash_fee_month(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")})`,
    Object.values(row),
  );
}

const closeMonth = (facility: string, monthEnd: string) =>
  query(
    `insert into bank_cash_fee_month(facility_id, month_end, period_from, fee_undrawn, fee_utilization, segments, created_by)
     values($1,$2,'2026-05-25',207222.2222,100,'[]',$3)`, [facility, monthEnd, userId],
  );

describe("AC-6 migrasi bank cash", () => {
  beforeAll(async () => {
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STUB);
    for (const f of readdirSync(DIR).sort().filter((f) => f < NEW_MIGRATION)) await db.exec(sql(`${DIR}/${f}`));
    await db.exec(seedWithoutBankCash("supabase/seed.sql"));
    before = await snapshot();
    await db.exec("alter default privileges in schema public grant all on tables to service_role");
    await db.exec(sql(`${DIR}/${NEW_MIGRATION}`));
    userId = (await query<{ id: string }>("select id from app_user limit 1"))[0].id;
    bankId = (await query<{ id: string }>("select id from bank limit 1"))[0].id;
  }, 120_000);

  it("tidak mengubah baris atau kolom tabel lama", async () => {
    const after = await snapshot(before);
    for (const table of Object.keys(before).filter((t) => t !== "audit_log")) {
      expect(after[table].rows, table).toBe(before[table].rows);
    }
    expect(Object.keys(before).length).toBeGreaterThan(30);
  });

  it("menambah kolom alamat dan PIC pada master bank", async () => {
    const columns = (await query<{ c: string }>("select column_name c from information_schema.columns where table_name='bank'")).map((r) => r.c);
    expect(columns).toEqual(expect.arrayContaining([...before.bank.columns, "address", "pic_name", "pic_email"]));
  });

  it("tabel baru memakai row level security dan tidak terbuka untuk anon", async () => {
    const rls = await query("select relname, relrowsecurity from pg_class where relname = any($1) order by relname", [NEW_TABLES]);
    expect(rls).toEqual(NEW_TABLES.map((relname) => ({ relname, relrowsecurity: true })));
    const grants = await query("select 1 from information_schema.role_table_grants where table_name = any($1) and grantee in ('anon','authenticated')", [NEW_TABLES]);
    expect(grants).toHaveLength(0);
  });

  it("server (service_role) mendapat hak yang dibutuhkan", async () => {
    const [r] = await query(
      `select has_table_privilege('service_role','bank_cash_facility','select,insert,update') a,
              has_table_privilege('service_role','bank_cash_event','select,insert') b,
              has_table_privilege('service_role','bank_cash_fee_month','select,insert') c`,
    );
    expect(r).toEqual({ a: true, b: true, c: true });
  });

  it.each([
    ["bank_cash_facility", "delete,truncate"],
    ["bank_cash_event", "update,delete,truncate"],
    ["bank_cash_fee_month", "update,delete,truncate"],
  ])("service_role tidak punya hak berlebih pada %s walau hak bawaan memberi semuanya", async (table, rights) => {
    for (const right of rights.split(",")) {
      expect(await query("select has_table_privilege('service_role', $1, $2) allowed", [table, right]), right).toEqual([{ allowed: false }]);
    }
  });

  it("uang tidak disimpan sebagai floating point", async () => {
    const floats = await query("select table_name, column_name from information_schema.columns where table_name = any($1) and data_type in ('real','double precision')", [NEW_TABLES]);
    expect(floats).toHaveLength(0);
  });

  it("menolak nomor perjanjian ganda", async () => {
    await newFacility("BC-DUP");
    await expect(newFacility("BC-DUP")).rejects.toThrow(/duplicate|unique/i);
  });

  it.each([
    ["tanpa margin tenor apa pun", { margin_1m: null }],
    ["plafon nol", { plafond_amount: "0" }],
    ["tanggal akhir sebelum mulai", { end_date: "2025-01-01" }],
  ])("menolak fasilitas %s", async (label, over) => {
    await expect(newFacility(`BC-${label}`, over)).rejects.toThrow(/constraint/i);
  });

  it("transaksi tercatat tidak bisa diubah, dihapus, atau dikosongkan", async () => {
    const facility = await newFacility("BC-EVT");
    const id = await drawdown(facility, 1);
    await expect(query("update bank_cash_event set amount = 1 where id = $1", [id])).rejects.toThrow(/tidak dapat diubah/i);
    await expect(query("delete from bank_cash_event where id = $1", [id])).rejects.toThrow(/tidak dapat diubah/i);
    await expect(db.exec("truncate bank_cash_event cascade")).rejects.toThrow(/tidak dapat diubah/i);
  });

  it("menolak nomor urut ganda, pembalikan ganda, dan rujukan ke fasilitas lain", async () => {
    const facility = await newFacility("BC-SEQ");
    const other = await newFacility("BC-OTHER");
    const id = await drawdown(facility, 1);
    await expect(drawdown(facility, 1)).rejects.toThrow(/duplicate|unique/i);
    const reverse = (seq: number) => query(
      "insert into bank_cash_event(facility_id, seq, event_type, event_date, reverses_event_id, created_by) values($1,$2,'REVERSAL','2026-05-09',$3,$4)",
      [facility, seq, id, userId],
    );
    await reverse(2);
    await expect(reverse(3)).rejects.toThrow(/duplicate|unique/i);
    await expect(query(
      "insert into bank_cash_event(facility_id, seq, event_type, event_date, drawdown_id, amount, created_by) values($1,1,'REPAYMENT','2026-06-08',$2,200000000,$3)",
      [other, id, userId],
    )).rejects.toThrow(/foreign key/i);
  });

  it.each(["plafond_amount", "margin_1m", "margin_3m", "margin_6m", "arrangement_fee"])("menolak NaN pada fasilitas kolom %s", async (column) => {
    await expect(newFacility(`BC-NAN-${column}`, { [column]: "NaN" })).rejects.toThrow(/constraint/i);
  });

  it.each([["margin_1m", "1.5"], ["margin_3m", "-0.01"]])("menolak margin di luar batas pada %s = %s", async (column, value) => {
    await expect(newFacility(`BC-RANGE-${column}`, { [column]: value })).rejects.toThrow(/constraint/i);
  });

  it.each([
    ["nilai NaN", "'DRAWDOWN', 'NaN', '1M', null, '2026-05-08'"],
    ["rate NaN", "'DRAWDOWN', 5, '1M', 'NaN', '2026-05-08'"],
    ["rate yang diketik sebagai persen", "'DRAWDOWN', 5, '1M', 2.25, '2026-05-08'"],
    ["rate negatif", "'DRAWDOWN', 5, '1M', -0.01, '2026-05-08'"],
    ["tanggal tak hingga", "'DRAWDOWN', 5, '1M', null, 'infinity'"],
  ])("menolak transaksi dengan %s", async (label, values) => {
    const facility = await newFacility(`BC-BAD-${label}`);
    await expect(query(
      `insert into bank_cash_event(facility_id, seq, event_type, amount, tenor, benchmark_rate, event_date, created_by)
       values($1, 1, ${values}, $2)`, [facility, userId],
    )).rejects.toThrow(/constraint/i);
  });

  it("menolak pembalik yang merujuk dirinya sendiri atau baris yang belum ada", async () => {
    const facility = await newFacility("BC-SELF");
    const target = await drawdown(facility, 1);
    const [a, b] = ["00000000-0000-0000-0000-0000000000a1", "00000000-0000-0000-0000-0000000000b2"];
    await expect(query(
      "insert into bank_cash_event(id, facility_id, seq, event_type, event_date, reverses_event_id, created_by) values($1,$2,2,'REVERSAL','2026-05-09',$1,$3)",
      [a, facility, userId],
    )).rejects.toThrow(/tidak dapat dibalik/i);
    await expect(query(
      `insert into bank_cash_event(id, facility_id, seq, event_type, event_date, reverses_event_id, created_by)
       values($1,$3,2,'REVERSAL','2026-05-09',$2,$5), ($2,$3,3,'REVERSAL','2026-05-09',$4,$5)`,
      [a, b, facility, target, userId],
    )).rejects.toThrow(/tidak dapat dibalik/i);
  });

  it.each([
    ["fee_undrawn", "NaN"], ["fee_utilization", "NaN"], ["adjustment_amount", "NaN"], ["fee_undrawn", "-1"],
  ])("menolak penutupan dengan %s = %s", async (column, value) => {
    const facility = await newFacility(`BC-FEE-${column}-${value}`);
    await expect(insertClose(facility, { [column]: value })).rejects.toThrow(/constraint/i);
  });

  it("menolak angka resmi NaN", async () => {
    const facility = await newFacility("BC-OFF-NAN");
    await expect(insertClose(facility, { fee_basis: "UNDRAWN", fee_undrawn: "NaN", official_amount: "NaN" })).rejects.toThrow(/constraint/i);
  });

  it.each([
    ["tanpa nilai fee apa pun", { fee_undrawn: null, fee_utilization: null }],
    ["tanpa dasar tetapi satu fee kosong", { fee_utilization: null }],
    ["dengan angka resmi yang beda dari fee dasarnya", { fee_basis: "UNDRAWN", official_amount: "1" }],
    ["dengan angka resmi dari dasar yang lain", { fee_basis: "UTILIZATION", official_amount: "10" }],
    ["dengan dasar tetapi fee dasarnya kosong", { fee_basis: "UNDRAWN", fee_undrawn: null, official_amount: "10" }],
    ["dengan dasar tetapi tanpa angka resmi", { fee_basis: "UNDRAWN" }],
    ["dengan segmen JSON null", { segments: "null" }],
    ["dengan segmen bukan daftar", { segments: '{"a":1}' }],
  ])("menolak penutupan %s, dan bulan itu tetap bisa ditutup dengan benar", async (label, over) => {
    const facility = await newFacility(`BC-SHAPE-${label}`);
    await expect(insertClose(facility, over)).rejects.toThrow(/constraint/i);
    await expect(insertClose(facility)).resolves.toBeDefined();
  });

  it("menerima penutupan dengan dasar yang hanya punya fee dasarnya", async () => {
    const facility = await newFacility("BC-ONE-BASIS");
    await expect(insertClose(facility, { fee_basis: "UNDRAWN", fee_utilization: null, official_amount: "10" })).resolves.toBeDefined();
  });

  it.each([
    ["drawdown tanpa nilai", "'DRAWDOWN', null, '1M', null"],
    ["drawdown tanpa tenor", "'DRAWDOWN', 5, null, null"],
  ])("menolak baris %s", async (label, values) => {
    const facility = await newFacility(`BC-${label}`);
    await expect(query(
      `insert into bank_cash_event(facility_id, seq, event_type, amount, tenor, benchmark_rate, event_date, created_by)
       values($1, 1, ${values}, '2026-05-08', $2)`, [facility, userId],
    )).rejects.toThrow(/constraint/i);
  });

  it("menolak rujukan ke jenis baris yang salah dan pembalikan atas pembalikan", async () => {
    const facility = await newFacility("BC-TARGET");
    const id = await drawdown(facility, 1);
    const insert = (seq: number, columns: string, values: unknown[]) => query<{ id: string }>(
      `insert into bank_cash_event(facility_id, seq, event_date, created_by, ${columns})
       values($1,$2,'2026-06-08',$3,${values.map((_, i) => `$${i + 4}`).join(",")}) returning id`,
      [facility, seq, userId, ...values],
    );
    const [{ id: repayment }] = await insert(2, "event_type, drawdown_id, amount", ["REPAYMENT", id, 200000000]);
    await expect(insert(3, "event_type, drawdown_id", ["ROLLOVER", repayment])).rejects.toThrow(/harus merujuk baris DRAWDOWN/i);
    const [{ id: reversal }] = await insert(3, "event_type, reverses_event_id", ["REVERSAL", repayment]);
    await expect(insert(4, "event_type, reverses_event_id", ["REVERSAL", reversal])).rejects.toThrow(/tidak dapat dibalik/i);
  });

  it.each([
    ["pembalik dengan tenor", "event_type, reverses_event_id, tenor", ["REVERSAL", "1M"]],
    ["rollover dengan tenor", "event_type, drawdown_id, tenor", ["ROLLOVER", "1M"]],
    ["pelunasan dengan rate", "event_type, drawdown_id, amount, benchmark_rate", ["REPAYMENT", 5, 0.01]],
    ["rate dengan nilai pokok", "event_type, drawdown_id, benchmark_rate, amount", ["RATE", 0.01, 5]],
  ])("menolak %s", async (label, columns, values) => {
    const facility = await newFacility(`BC-X-${label}`);
    const id = await drawdown(facility, 1);
    const [type, ...rest] = values;
    const params = columns.includes("drawdown_id") || columns.includes("reverses_event_id") ? [type, id, ...rest] : values;
    await expect(query(
      `insert into bank_cash_event(facility_id, seq, event_date, created_by, ${columns})
       values($1,2,'2026-06-08',$2,${params.map((_, i) => `$${i + 3}`).join(",")})`, [facility, userId, ...params],
    )).rejects.toThrow(/constraint/i);
  });

  it("menolak penutupan dengan awal periode sesudah akhir bulan", async () => {
    const facility = await newFacility("BC-FROM");
    await expect(insertClose(facility, { period_from: "2026-07-01" })).rejects.toThrow(/constraint/i);
  });

  it("menolak baris rate tanpa angka walau rujukannya benar", async () => {
    const facility = await newFacility("BC-RATE-EMPTY");
    const id = await drawdown(facility, 1);
    await expect(query(
      "insert into bank_cash_event(facility_id, seq, event_type, event_date, drawdown_id, created_by) values($1,2,'RATE','2026-05-08',$2,$3)",
      [facility, id, userId],
    )).rejects.toThrow(/constraint/i);
  });

  it("satu penutupan per fasilitas per bulan, hanya akhir bulan, dan terkunci", async () => {
    const facility = await newFacility("BC-CLOSE");
    await closeMonth(facility, "2026-06-30");
    await expect(closeMonth(facility, "2026-06-30")).rejects.toThrow(/duplicate|unique/i);
    await expect(closeMonth(facility, "2026-07-30")).rejects.toThrow(/constraint/i);
    await expect(query("update bank_cash_fee_month set fee_undrawn = 0 where facility_id = $1", [facility])).rejects.toThrow(/tidak dapat diubah/i);
    await expect(query("delete from bank_cash_fee_month where facility_id = $1", [facility])).rejects.toThrow(/tidak dapat diubah/i);
  });

  it("angka resmi hanya ada bila dasar tarif ditetapkan", async () => {
    const facility = await newFacility("BC-BASIS");
    await expect(query(
      `insert into bank_cash_fee_month(facility_id, month_end, period_from, official_amount, segments, created_by)
       values($1,'2026-06-30','2026-05-25',1,'[]',$2)`, [facility, userId],
    )).rejects.toThrow(/constraint/i);
  });

  it("perubahan fasilitas masuk jejak audit", async () => {
    const facility = await newFacility("BC-AUDIT");
    expect(await query("select action from audit_log where entity_type='bank_cash_facility' and entity_id=$1", [facility])).toEqual([{ action: "INSERT" }]);
  });
});

// Validasi migrasi + seed dengan PGlite (Postgres WASM) — tanpa Docker.
// Pemakaian: node scripts/check-sql.mjs
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const db = new PGlite({ extensions: { pgcrypto } });
// Stub skema Supabase yang tidak ada di PGlite
await db.exec(`
  create schema if not exists auth;
  create table if not exists auth.users (id uuid primary key, instance_id uuid, aud text, role text,
    email text, encrypted_password text, email_confirmed_at timestamptz, raw_app_meta_data jsonb,
    raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz, confirmation_token text,
    email_change text, email_change_token_new text, recovery_token text);
  create table if not exists auth.identities (id uuid primary key, user_id uuid, provider_id text,
    identity_data jsonb, provider text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
  create schema if not exists storage;
  create table if not exists storage.buckets (id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  create schema if not exists extensions;
`);
const dir = 'supabase/migrations';
for (const f of readdirSync(dir).sort()) {
  process.stdout.write(`migrasi ${f} ... `);
  await db.exec(readFileSync(`${dir}/${f}`, 'utf8'));
  console.log('OK');
}
if (existsSync('supabase/seed.sql')) {
  process.stdout.write('seed.sql ... ');
  await db.exec(readFileSync('supabase/seed.sql', 'utf8').replaceAll('extensions.crypt', 'crypt').replaceAll('extensions.gen_salt', 'gen_salt'));
  console.log('OK');
  const q = async (s) => (await db.query(s)).rows;
  console.log(await q(`select agreement_number, party_name, status, outstanding_amount::text, undrawn_amount::text,
                              utilization_pct::text from v_facility_position order by agreement_number`));
  console.log(await q(`select (select count(*) from loan_transaction) txn, (select count(*) from reference_rate) rates,
                              (select count(*) from app_user) users, (select count(*) from audit_log) audit`));
}
await db.close();

// ---- uji fungsi atomik (dibatalkan di akhir) ----
{
  const db2 = new PGlite({ extensions: { pgcrypto } });
  await db2.exec(`create schema auth; create table auth.users (id uuid primary key, instance_id uuid, aud text, role text,
    email text, encrypted_password text, email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb,
    created_at timestamptz, updated_at timestamptz, confirmation_token text, email_change text, email_change_token_new text,
    recovery_token text); create table auth.identities (id uuid primary key, user_id uuid, provider_id text, identity_data jsonb,
    provider text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);`);
  for (const f of readdirSync(dir).sort()) await db2.exec(readFileSync(`${dir}/${f}`, 'utf8'));
  await db2.exec(readFileSync('supabase/seed.sql', 'utf8').replaceAll('extensions.crypt', 'crypt').replaceAll('extensions.gen_salt', 'gen_salt'));
  const one = async (s, p = []) => (await db2.query(s, p)).rows[0];
  const uid = async (email) => (await one(`select id from app_user where email=$1`, [email])).id;
  const budi = await uid('budi.admin@pama-demo.id'), hendra = await uid('hendra.manager@pama-demo.id');
  const txn = (await one(`select id from loan_transaction where status='VERIFIED' limit 1`)).id;
  try { await db2.query(`select fn_post_transaction($1,$2,'TREASURY_MANAGER')`, [txn, budi]); console.log('SoD GAGAL DITEGAKKAN'); }
  catch (e) { console.log('SoD ditolak dengan benar:', e.message); }
  console.log('posting oleh orang lain:', (await one(`select fn_post_transaction($1,$2,'TREASURY_MANAGER') r`, [txn, hendra])).r);
  console.log('posisi SJR setelah posting:', await one(`select outstanding_amount::text, undrawn_amount::text from v_facility_position where agreement_number='ICL-SJR-2024-001'`));
  console.log('reversal:', (await one(`select fn_reverse_transaction($1,$2,'TREASURY_MANAGER','Nilai salah input') r`, [txn, hendra])).r);
  console.log('posisi SJR setelah reversal:', await one(`select outstanding_amount::text from v_facility_position where agreement_number='ICL-SJR-2024-001'`));
  console.log('audit_log tercatat:', await one(`select count(*)::int n, string_agg(distinct entity_type||':'||action, ', ') a from audit_log`));
  await db2.close();
}

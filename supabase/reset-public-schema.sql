-- Jalankan skrip ini SEKALI di SQL Editor Supabase untuk mengosongkan schema public
-- sebelum menjalankan ulang migration + seed dari awal (mengatasi duplicate key
-- karena database sudah pernah di-seed sebelumnya).
--
-- Setelah skrip ini selesai, jalankan berurutan:
--   1. supabase/migrations/20260924000001_schema.sql
--   2. supabase/migrations/20260924000002_storage.sql
--   3. supabase/migrations/20260925000001_noncash_bank_loan.sql
--   4. supabase/migrations/20261201000001_bank_cash_loan.sql
--   5. supabase/migrations/20261201000002_bank_cash_interest_payment.sql
--   6. supabase/seed.sql
--   7. supabase/fix-grants.sql   (pulihkan hak akses; aman dijalankan ulang)
--
-- Catatan: tabel bank_cash_event dan bank_cash_fee_month bersifat append-only
-- (trigger melarang update/delete/truncate), tetapi `drop schema public cascade`
-- tetap menghapusnya. Skrip ini menghapus SEMUA data bank cash.
--
-- Auth users yang dibuat seed (auth.users / auth.identities) juga perlu dibersihkan
-- karena berada di luar schema public dan tidak ikut ter-drop oleh skrip ini.

drop schema public cascade;
create schema public;
grant all on schema public to postgres;
grant usage on schema public to anon, authenticated, service_role;

-- Pulihkan grant bawaan Supabase yang ikut hilang saat schema di-drop. Tanpa ini
-- service_role mendapat "permission denied for table ..." setelah migrasi dijalankan.
alter default privileges in schema public grant all on tables    to postgres, service_role;
alter default privileges in schema public grant all on sequences to postgres, service_role;
alter default privileges in schema public grant execute on functions to postgres, service_role;

-- Bersihkan akun demo lama di auth (Supabase Auth) supaya insert ulang di seed.sql
-- tidak bentrok. Aman dijalankan meski belum ada baris apa pun.
delete from auth.identities where user_id in (
  select id from auth.users where email like '%@pama-demo.id'
);
delete from auth.users where email like '%@pama-demo.id';

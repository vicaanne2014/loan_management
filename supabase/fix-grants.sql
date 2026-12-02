-- Pulihkan hak akses bawaan Supabase pada schema public.
-- Diperlukan setelah `drop schema public cascade; create schema public;` karena perintah
-- itu ikut menghapus grant bawaan untuk role anon / authenticated / service_role.
-- Gejala tanpa perbaikan ini: "permission denied for table app_user" (42501), yang di
-- halaman login tampil sebagai "Akun ini belum memiliki akses modul Funding".
--
-- Aman dijalankan berulang kali.

grant usage on schema public to postgres, anon, authenticated, service_role;

-- Server (service role) membaca & menulis semua data — otorisasi dicek di aplikasi (AM-16).
grant all on all tables    in schema public to postgres, service_role;
grant all on all sequences in schema public to postgres, service_role;
grant execute on all functions in schema public to postgres, service_role;

-- Tabel/fungsi dari migrasi berikutnya ikut mendapat hak yang sama.
alter default privileges in schema public grant all on tables    to postgres, service_role;
alter default privileges in schema public grant all on sequences to postgres, service_role;
alter default privileges in schema public grant execute on functions to postgres, service_role;

-- anon / authenticated TIDAK diberi akses tabel maupun fungsi posting (sesuai migrasi 0001).

-- Tabel bank cash bersifat append-only: pembatasan dari migrasi 20261201000001 ikut
-- tertimpa oleh `grant all` di atas, jadi dipasang ulang di sini. Dilewati bila migrasi
-- bank cash belum dijalankan.
do $$
begin
  if to_regclass('public.bank_cash_facility') is not null and exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on bank_cash_facility, bank_cash_event, bank_cash_fee_month from service_role';
    execute 'grant select, insert, update on bank_cash_facility to service_role';
    execute 'grant select, insert on bank_cash_event, bank_cash_fee_month to service_role';
  end if;
  if to_regclass('public.bank_cash_amendment') is not null and exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on bank_cash_amendment from service_role';
    execute 'grant select, insert on bank_cash_amendment to service_role';
  end if;
  if to_regclass('public.subsidiary_loan_summary') is not null and exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on subsidiary_loan_summary from service_role';
    execute 'grant select, insert, update on subsidiary_loan_summary to service_role';
  end if;
  if to_regclass('public.bank_noncash_agreement') is not null and exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on bank_noncash_agreement from service_role';
    execute 'grant select, insert, update on bank_noncash_agreement to service_role';
  end if;
end $$;

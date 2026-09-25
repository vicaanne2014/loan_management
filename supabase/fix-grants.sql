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

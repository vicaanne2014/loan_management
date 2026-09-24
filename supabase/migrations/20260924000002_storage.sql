-- Bucket privat untuk lampiran (perjanjian, borrowing/BoC approval, dokumen transaksi).
-- Tidak ada policy: berkas hanya diakses server lewat signed URL setelah cek permission.
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('documents', 'documents', false, 20971520,
            array['application/pdf','image/png','image/jpeg',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
    on conflict (id) do nothing;
  end if;
end $$;

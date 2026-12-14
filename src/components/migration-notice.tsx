import { Notice } from "@/components/ui";
import { MIGRATION_FILE } from "@/lib/optional";

export function MigrationNotice({ what }: { what: string }) {
  return (
    <div className="mb-5">
      <Notice tone="yellow" title={`${what} belum aktif`}>
        Tabel database belum ada. Buka Supabase → SQL Editor, lalu jalankan isi file <code>{MIGRATION_FILE}</code> satu kali.
      </Notice>
    </div>
  );
}

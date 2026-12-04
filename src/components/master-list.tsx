import { Plus, Trash2 } from "lucide-react";
import { db } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { Badge, Card, Empty, inputCls, Label, PageHeader, TableWrap } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { deleteMaster, saveMaster } from "@/app/(app)/bank-loans/actions";

/** Master sederhana (Bank / Lembaga Leasing): dropdown list + modal tambah + hapus. */
export async function MasterList({ table, title, crumb, canWrite, usedBy }: { table: "bank" | "lessor"; title: string; crumb: string; canWrite: boolean; usedBy: string }) {
  const { data } = await db().from(table).select("*").eq("is_deleted", false).order("name");
  const rows = data ?? [];
  return (
    <>
      <PageHeader crumbs={[{ label: crumb }, { label: title }]} title={title}
        actions={canWrite && (
          <ActionDialog trigger={<><Plus size={16} /> Tambah</>} title={`Tambah ${title.replace("Master ", "").replace(" List", "")}`} confirmLabel="Simpan" action={saveMaster} hidden={{ table }}>
            <div className="grid gap-3 sm:grid-cols-3">
              <div><Label required>Kode</Label><input name="code" required className={inputCls} /></div>
              <div className="sm:col-span-2"><Label required>Nama</Label><input name="name" required className={inputCls} /></div>
            </div>
          </ActionDialog>
        )} />
      <Card className="p-5">
        <p className="mb-4 text-[13.5px] text-ink-2">Dipakai sebagai pilihan dropdown pada form {usedBy}. Tidak dapat dihapus bila masih dirujuk data aktif.</p>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Kode</th><th>Nama</th><th>Status</th><th>Dibuat</th>{canWrite && <th />}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-mono">{r.code}</td><td className="font-medium">{r.name}</td>
                  <td>{r.is_active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                  <td className="text-[13px] text-muted">{dateTime(r.created_at)}</td>
                  {canWrite && <td><ActionDialog trigger={<Trash2 size={14} />} triggerSize="sm" triggerVariant="ghost" variant="danger" title={`Hapus ${r.name}?`} description="Soft delete." action={deleteMaster} hidden={{ table, id: r.id }} confirmLabel="Hapus" /></td>}
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="Belum ada data" />}
        </TableWrap>
      </Card>
    </>
  );
}

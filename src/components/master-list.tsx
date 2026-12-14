import { Pencil, Plus, Trash2 } from "lucide-react";
import { db } from "@/lib/supabase/server";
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
            <MasterFields />
          </ActionDialog>
        )} />
      <Card className="p-5">
        <p className="mb-4 text-[13.5px] text-ink-2">Dipakai sebagai pilihan dropdown pada form {usedBy}. Tidak dapat dihapus bila masih dirujuk data aktif.</p>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Kode SAP</th><th>Nama</th><th>Alamat</th><th>PIC</th><th>Email</th><th>Status</th>{canWrite && <th />}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-mono">{r.code}</td><td className="font-medium">{r.name}</td>
                  <td className="text-[13px]">{r.address ?? "—"}</td><td>{r.pic_name ?? "—"}</td><td className="text-[13px]">{r.pic_email ?? "—"}</td>
                  <td>{r.is_active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                  {canWrite && <td className="whitespace-nowrap">
                    <ActionDialog trigger={<Pencil size={14} />} triggerSize="sm" triggerVariant="ghost" title={`Ubah ${r.name}`} confirmLabel="Simpan" action={saveMaster} hidden={{ table, id: r.id }}><MasterFields row={r} /></ActionDialog>
                    <ActionDialog trigger={<Trash2 size={14} />} triggerSize="sm" triggerVariant="ghost" variant="danger" title={`Hapus ${r.name}?`} description="Soft delete." action={deleteMaster} hidden={{ table, id: r.id }} confirmLabel="Hapus" />
                  </td>}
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

function MasterFields({ row }: { row?: Record<string, string | null> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div><Label required>Kode SAP</Label><input name="code" required defaultValue={row?.code ?? ""} className={inputCls} /></div>
      <div className="sm:col-span-2"><Label required>Nama</Label><input name="name" required defaultValue={row?.name ?? ""} className={inputCls} /></div>
      <div className="sm:col-span-3"><Label>Alamat</Label><input name="address" defaultValue={row?.address ?? ""} className={inputCls} /></div>
      <div><Label>Nama PIC</Label><input name="pic_name" defaultValue={row?.pic_name ?? ""} className={inputCls} /></div>
      <div className="sm:col-span-2"><Label>Email PIC</Label><input type="email" name="pic_email" defaultValue={row?.pic_email ?? ""} className={inputCls} /></div>
    </div>
  );
}

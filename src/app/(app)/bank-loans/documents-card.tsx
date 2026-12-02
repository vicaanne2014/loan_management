import { FileText, Trash2 } from "lucide-react";
import { Badge, Card, CardBody, CardHead, inputCls, Label, TableWrap } from "@/components/ui";
import { ActionDialog, SubmitButton } from "@/components/ui/client";
import { DOCUMENT_ACCEPT, DOCUMENT_CATEGORIES, DOCUMENT_MAX_MB, REQUIRED_DOCUMENTS, isDocumentCategory } from "@/lib/document-rules";
import type { DraftDocument } from "@/lib/draft-documents";
import { date, fileSize } from "@/lib/format";

export function DocumentsCard({ facilityId, documents, editable, upload, remove }: {
  facilityId: string; documents: DraftDocument[]; editable: boolean;
  upload: (fd: FormData) => void | Promise<void>; remove: (fd: FormData) => void | Promise<void>;
}) {
  const missing = REQUIRED_DOCUMENTS.filter((c) => !documents.some((d) => d.category === c));
  return (
    <Card className="mt-5">
      <CardHead title="Lampiran" sub={editable ? "Borrowing Approval dan BOC Approval wajib ada sebelum konfirmasi. Dokumen perjanjian boleh menyusul sebelum konfirmasi." : "Dokumen hanya bisa diubah selama fasilitas masih DRAFT oleh pengguna yang berhak."} />
      <CardBody>
        {editable && missing.length > 0 && (
          <p className="mb-3 text-[13.5px] text-pama-yellow-600">Belum ada: {missing.map((c) => DOCUMENT_CATEGORIES[c]).join(", ")}.</p>
        )}
        <TableWrap>
          <table className="tbl">
            <thead><tr><th>Jenis</th><th>Berkas</th><th className="r">Ukuran</th><th>Diunggah</th>{editable && <th />}</tr></thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id}>
                  <td><Badge tone="gray">{isDocumentCategory(d.category) ? DOCUMENT_CATEGORIES[d.category] : d.category}</Badge></td>
                  <td><a href={`/api/attachments/${d.id}`} className="text-pama-blue hover:underline"><FileText size={14} className="mr-1 inline" />{d.file_name}</a></td>
                  <td className="r">{fileSize(Number(d.file_size))}</td>
                  <td>{d.uploaded_at ? date(d.uploaded_at.slice(0, 10)) : "—"}</td>
                  {editable && (
                    <td className="text-right">
                      <ActionDialog trigger={<><Trash2 size={14} /> Hapus</>} triggerVariant="outline" triggerSize="sm" variant="danger" title="Hapus lampiran?"
                        description={d.file_name} action={remove} hidden={{ id: facilityId, document_id: d.id }} confirmLabel="Hapus lampiran" />
                    </td>
                  )}
                </tr>
              ))}
              {!documents.length && <tr><td colSpan={editable ? 5 : 4} className="text-muted">Belum ada lampiran.</td></tr>}
            </tbody>
          </table>
        </TableWrap>
        {editable && (
          <form action={upload} className="mt-4 flex flex-wrap items-end gap-3">
            <input type="hidden" name="id" value={facilityId} />
            <div><Label required>Jenis dokumen</Label><select name="category" className={inputCls}>{Object.entries(DOCUMENT_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><Label required hint={`PDF, PNG, atau JPG, maksimal ${DOCUMENT_MAX_MB} MB`}>Berkas</Label><input type="file" name="file" accept={DOCUMENT_ACCEPT} className="text-[14px]" /></div>
            <SubmitButton>Unggah</SubmitButton>
          </form>
        )}
      </CardBody>
    </Card>
  );
}

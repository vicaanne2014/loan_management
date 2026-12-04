"use client";

import { useActionState, useState } from "react";
import { Download } from "lucide-react";
import { Badge, Card, CardBody, cx, DownloadLink, inputCls, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { commitPartyUpload, previewPartyUpload, type UploadPreview } from "../../actions";

export function PartyUpload() {
  const [state, action] = useActionState<UploadPreview, FormData>(previewPartyUpload, undefined);
  const [skip, setSkip] = useState(true);
  const rows = state?.rows ?? [];
  const invalid = rows.filter((r) => r.status === "invalid").length;
  const valid = rows.filter((r) => r.status !== "invalid");
  const step = rows.length ? 3 : 2;

  return (
    <div className="space-y-5">
      <ol className="flex flex-wrap gap-2 text-[14px]">
        {["Unduh Template", "Unggah & Pratinjau", "Konfirmasi"].map((l, i) => (
          <li key={l} className={cx("flex items-center gap-2 rounded-full border px-4 py-1.5", i + 1 <= step ? "border-pama-blue bg-pama-blue-50 text-pama-blue" : "border-line text-muted")}>
            <span className="grid size-5 place-items-center rounded-full bg-current text-[11px] font-semibold"><span className="text-white">{i + 1}</span></span>{l}
          </li>
        ))}
      </ol>

      <Card>
        <CardBody className="grid gap-6 pt-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-1 text-[16px] font-semibold">① Unduh template</h3>
            <p className="mb-3 text-[13.5px] text-ink-2">Template berisi seluruh BP Number yang sudah tersinkron beserta kolom atribut LMS. Kolom milik SAP diabaikan saat diunggah.</p>
            <DownloadLink href="/api/export/related-party-template"><Download size={16} /> Template Excel</DownloadLink>
          </div>
          <form action={action}>
            <h3 className="mb-1 text-[16px] font-semibold">② Unggah berkas</h3>
            <p className="mb-3 text-[13.5px] text-ink-2">Sistem memeriksa setiap baris sebelum menyimpan — tidak ada yang tersimpan pada langkah ini.</p>
            <div className="flex gap-2">
              <input type="file" name="file" accept=".xlsx" required className={cx(inputCls, "py-1.5")} />
              <SubmitButton pendingText="Memeriksa…">Pratinjau</SubmitButton>
            </div>
            {state?.error && <p className="mt-2 text-[13px] text-pama-red">{state.error}</p>}
          </form>
        </CardBody>
      </Card>

      {rows.length > 0 && (
        <Card>
          <CardBody className="pt-6">
            <div className="mb-4 flex flex-wrap gap-2">
              <Badge tone="green">✅ {rows.filter((r) => r.status === "valid").length} valid</Badge>
              <Badge tone="yellow">⚠️ {rows.filter((r) => r.status === "warning").length} dengan catatan</Badge>
              <Badge tone="red">❌ {invalid} tidak valid</Badge>
            </div>
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="tbl">
                <thead><tr><th>Baris</th><th>Status</th><th>BP Number</th><th>Nama (dari SAP)</th><th>Keterangan</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.row} className={cx(r.status === "invalid" && "[&>td]:bg-pama-red-50", r.status === "warning" && "[&>td]:bg-pama-yellow-50")}>
                      <td>{r.row}</td>
                      <td>{r.status === "valid" ? "✅" : r.status === "warning" ? "⚠️" : "❌"}</td>
                      <td className="font-mono">{r.sap}</td>
                      <td>{r.name || "—"}</td>
                      <td className="text-[13px]">{r.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form action={commitPartyUpload} className="mt-5 flex flex-wrap items-center justify-between gap-4">
              <input type="hidden" name="payload" value={JSON.stringify(valid.map((r) => r.data))} />
              <label className="flex items-center gap-2 text-[14px]">
                <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} /> Lewati baris tidak valid, simpan yang valid saja
              </label>
              <div className="flex gap-2">
                <SubmitButton disabled={(invalid > 0 && !skip) || valid.length === 0}>Simpan {valid.length} Baris</SubmitButton>
              </div>
            </form>
            {invalid > 0 && !skip && <div className="mt-3"><Notice tone="red">Ada baris tidak valid. Perbaiki berkas atau centang “lewati baris tidak valid”.</Notice></div>}
          </CardBody>
        </Card>
      )}
    </div>
  );
}

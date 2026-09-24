"use client";

import { useActionState, useRef } from "react";
import { Upload, X } from "lucide-react";
import { btn, cx, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { commitExternalUpload, previewExternalUpload, type ExtUpload } from "../actions";

export function ExternalUpload() {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, action] = useActionState<ExtUpload, FormData>(previewExternalUpload, undefined);
  const rows = state?.rows ?? [];
  const valid = rows.filter((r) => r.ok);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={btn("warning")}><Upload size={16} /> Upload Excel</button>
      <dialog ref={ref} className="m-auto w-[min(860px,calc(100vw-32px))] rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-[#0b1a3a]/45">
        <div className="p-6">
          <div className="mb-3 flex justify-between"><h2 className="text-[19px] font-semibold">Unggah posisi intercompany di luar PAMA</h2>
            <button type="button" onClick={() => ref.current?.close()} aria-label="Tutup"><X size={20} /></button></div>
          <form action={action} className="flex gap-2">
            <input type="file" name="file" accept=".xlsx" required className={cx(inputCls, "py-1.5")} />
            <SubmitButton pendingText="Memeriksa…">Pratinjau</SubmitButton>
          </form>
          {state?.error && <p className="mt-2 text-[13px] text-pama-red">{state.error}</p>}
          {rows.length > 0 && (
            <>
              <div className="mt-4 max-h-[320px] overflow-auto rounded-lg border border-line">
                <table className="tbl"><thead><tr><th>Baris</th><th /><th>Lender → Borrower</th><th>Agreement</th><th className="r">Outstanding</th><th>Keterangan</th></tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.row} className={cx(!r.ok && "[&>td]:bg-pama-red-50")}>
                      <td>{r.row}</td><td>{r.ok ? "✅" : "❌"}</td><td>{r.data["Lender"]} → {r.data["Borrower"]}</td><td>{r.data["Nomor Agreement"]}</td>
                      <td className="r">{r.data["Outstanding"]}</td><td className="text-[12.5px]">{r.note}</td>
                    </tr>))}</tbody></table>
              </div>
              <form action={commitExternalUpload} className="mt-4 flex justify-end gap-2">
                <input type="hidden" name="payload" value={JSON.stringify(valid.map((r) => r.data))} />
                <SubmitButton disabled={!valid.length}>Simpan {valid.length} baris valid</SubmitButton>
              </form>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}

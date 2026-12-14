"use client";

import { useActionState, useEffect, useRef } from "react";
import { Plus, Upload, X } from "lucide-react";
import { btn, cx, inputCls, Label, Notice } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { useKeptForm } from "@/components/ui/use-kept-form";
import { saveSubsidiaryLoan, uploadSubsidiaryCsv, type UploadState } from "./actions";

const num = cx(inputCls, "num text-right");

function Modal({ title, dialogRef, children }: { title: string; dialogRef: React.RefObject<HTMLDialogElement | null>; children: React.ReactNode }) {
  return (
    <dialog ref={dialogRef} className="m-auto w-[min(780px,calc(100vw-32px))] rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-black/45">
      <div className="p-6">
        <div className="mb-3 flex justify-between"><h2 className="text-[19px] font-semibold">{title}</h2>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Tutup"><X size={20} /></button></div>
        {children}
      </div>
    </dialog>
  );
}

export function ManualForm() {
  const ref = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { state, pending, onSubmit } = useKeptForm<UploadState>(saveSubsidiaryLoan, undefined);
  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={btn("outline")}><Plus size={16} /> Tambah atau perbarui</button>
      <Modal title="Tambah atau perbarui baris" dialogRef={ref}>
        <p className="mb-3 text-[13px] text-muted">Baris dengan pemberi, penerima, dan mata uang yang sama (huruf besar kecil diabaikan) diperbarui nilainya.</p>
        <form ref={formRef} onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2">
          <div><Label required>Pemberi</Label><input name="pemberi" required className={inputCls} /></div>
          <div><Label required>Penerima</Label><input name="penerima" required className={inputCls} /></div>
          <div><Label required>Mata uang</Label><select name="mata_uang" className={inputCls}><option>USD</option><option>IDR</option></select></div>
          <div><Label required hint="angka, titik untuk desimal">Plafon</Label><input name="plafon" inputMode="decimal" required className={num} /></div>
          <div><Label required>Outstanding</Label><input name="outstanding" inputMode="decimal" required className={num} /></div>
          <div><Label required>Jatuh tempo</Label><input type="date" name="jatuh_tempo" required className={inputCls} /></div>
          <div><Label>Jenis</Label><select name="jenis" className={inputCls}><option value="">— tidak diubah —</option><option value="REVOLVING">Revolving</option><option value="TERM_LOAN">Term Loan</option></select></div>
          <div><Label hint="% p.a.">Margin</Label><input name="margin" inputMode="decimal" className={num} /></div>
          <div className="sm:col-span-2 flex items-center justify-between gap-3">
            <span className="text-[13px]">{state?.error ? <span className="text-pama-red">{state.error}</span> : state?.ok}</span>
            <SubmitButton pending={pending}>Simpan</SubmitButton>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function CsvUpload() {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, action] = useActionState<UploadState, FormData>(uploadSubsidiaryCsv, undefined);
  const report = state?.report;
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={btn("warning")}><Upload size={16} /> Unggah CSV</button>
      <Modal title="Unggah rekap antar anak (CSV)" dialogRef={ref}>
        <Notice tone="blue" title="Format berkas">
          UTF-8, pemisah koma, baris pertama judul kolom: <b>pemberi, penerima, mata_uang, plafon, outstanding, jatuh_tempo</b> (boleh ditambah <b>jenis, margin</b>). Angka memakai titik desimal tanpa pemisah ribuan,
          tanggal TTTT-BB-HH. Baris yang tidak valid ditolak dengan nomor baris dan alasannya, baris yang valid tetap disimpan. Baris tabel yang tidak ada di berkas tidak dihapus.
        </Notice>
        <form action={action} className="mt-3 flex gap-2">
          <input type="file" name="file" accept=".csv,text/csv" required className={cx(inputCls, "py-1.5")} />
          <SubmitButton pendingText="Memproses…">Unggah</SubmitButton>
        </form>
        {state?.error && <p className="mt-3 text-[13px] text-pama-red">{state.error}</p>}
        {report && (
          <div className="mt-4">
            <p className="text-[14px] font-medium">{state?.ok}</p>
            {report.rejected.length > 0 && (
              <div className="mt-2 max-h-[260px] overflow-auto rounded-lg border border-line">
                <table className="tbl"><thead><tr><th>Baris</th><th>Alasan ditolak</th></tr></thead>
                  <tbody>{report.rejected.map((r) => <tr key={r.line} className="[&>td]:bg-pama-red-50"><td>{r.line}</td><td className="text-[12.5px]">{r.reasons.join(" ")}</td></tr>)}</tbody></table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

"use client";

import { useActionState, useRef } from "react";
import { Upload, X } from "lucide-react";
import { btn, cx, inputCls, Label } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { importRates, type RateImport } from "../actions";

export function RateImportDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, action] = useActionState<RateImport, FormData>(importRates, undefined);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={btn("warning")}><Upload size={16} /> Upload Excel</button>
      <dialog ref={ref} className="m-auto w-[min(560px,calc(100vw-32px))] rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-[#0b1a3a]/45">
        <form action={action} className="space-y-4 p-6">
          <div className="flex justify-between">
            <h2 className="text-[19px] font-semibold">Impor rate dari Excel</h2>
            <button type="button" onClick={() => ref.current?.close()} aria-label="Tutup"><X size={20} /></button>
          </div>
          <p className="text-[13.5px] text-ink-2">
            Kolom: <code>Tanggal</code>, <code>1M</code>, <code>3M</code>, <code>6M</code>, <code>1Y</code> — format sama dengan sheet “Term SOFR” di kertas kerja.
            Pilih satuan nilai sesuai berkas. Sheet kertas kerja memakai persen. Tanggal yang sudah ada dilewati.
          </p>
          <div>
            <Label required>Benchmark</Label>
            <select name="benchmark_type" className={inputCls}>
              <option value="TERM_SOFR">Term SOFR</option><option value="INDONIA">INDONIA</option><option value="LIBOR">LIBOR</option>
            </select>
          </div>
          <div>
            <Label required>Satuan nilai di berkas</Label>
            <select name="unit" required defaultValue="" className={inputCls}>
              <option value="" disabled>— pilih —</option>
              <option value="PERCENT">Persen (5.33 berarti 5,33%)</option>
              <option value="DECIMAL">Desimal (0.0533 berarti 5,33%)</option>
            </select>
          </div>
          <input type="file" name="file" accept=".xlsx" required className={cx(inputCls, "py-1.5")} />
          {state?.error && <p className="text-[13px] text-pama-red">{state.error}</p>}
          {state?.ok && <p className="text-[13px] text-pama-green">{state.ok}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className={btn("outline")}>Tutup</button>
            <SubmitButton pendingText="Mengimpor…">Impor</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}

"use client";

import { useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { btn, cx, inputCls } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { fulfillGate } from "../../actions";

/** Isi gate pada fasilitas DRAFT. Checkbox aktif hanya setelah lampiran dipilih; BoC memunculkan dialog AD PAMA setiap kali. */
export function GateForm({ facilityId, gate, policyText }: { facilityId: string; gate: "BORROWING" | "BOC"; policyText: string }) {
  const [file, setFile] = useState(false);
  const [ok, setOk] = useState(false);
  const [ack, setAck] = useState(false);
  const dlg = useRef<HTMLDialogElement>(null);
  return (
    <form action={fulfillGate} className="space-y-3">
      <input type="hidden" name="facilityId" value={facilityId} />
      <input type="hidden" name="gate" value={gate} />
      <input type="hidden" name="policy_ack" value={ack ? "on" : ""} />
      <input type="file" name="file" required accept=".pdf,.docx,.png,.jpg,.jpeg" onChange={(e) => setFile(!!e.target.files?.length)} className={cx(inputCls, "py-1.5")} />
      <label className={cx("flex items-center gap-2 text-[14px]", !file && "opacity-50")}>
        <input type="checkbox" name="confirm" disabled={!file} checked={ok}
          onChange={(e) => {
            if (gate === "BOC" && e.target.checked) { setAck(false); dlg.current?.showModal(); }
            else { setOk(e.target.checked); if (!e.target.checked) setAck(false); }
          }} />
        {gate === "BOC" ? "BoC Approval sudah dipenuhi" : "Borrowing Approval sudah dipenuhi"}
      </label>
      <input name="reason" className={inputCls} placeholder="Catatan (opsional) — nomor/tanggal surat persetujuan" />
      <SubmitButton size="sm" disabled={!file || !ok}>Simpan gate</SubmitButton>
      {gate === "BOC" && (
        <dialog ref={dlg} className="m-auto w-[min(540px,calc(100vw-32px))] rounded-2xl border-0 p-6 shadow-2xl backdrop:bg-[#0b1a3a]/45">
          <div className="mb-3 flex items-center gap-3"><ShieldAlert className="text-pama-yellow-600" /><h2 className="text-[18px] font-semibold">Ketentuan Anggaran Dasar PAMA</h2></div>
          <p className="text-[14.5px] leading-relaxed text-ink-2">{policyText}</p>
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" className={btn("outline")} onClick={() => { setOk(false); dlg.current?.close(); }}>Batal</button>
            <button type="button" className={btn("primary")} onClick={() => { setOk(true); setAck(true); dlg.current?.close(); }}>Saya memahami</button>
          </div>
        </dialog>
      )}
    </form>
  );
}

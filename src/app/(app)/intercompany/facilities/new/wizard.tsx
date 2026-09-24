"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { Check, Download, FileText, Loader2, Lock, ShieldAlert, Upload } from "lucide-react";
import { btn, Card, CardBody, cx, inputCls, Label, Notice, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { createFacility, stageAttachment, type Staged } from "../../actions";

type Party = { id: string; party_name: string; short_name: string | null; sap_party_number: string; currency_code: string; complete: boolean };

function Uploader({ draftKey, category, files, onAdd, label }: {
  draftKey: string; category: string; files: Staged[]; onAdd: (f: Staged) => void; label: string;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={ref} type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" className="hidden" multiple
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            setErr("");
            start(async () => {
              for (const file of list) {
                const fd = new FormData();
                fd.set("file", file); fd.set("draftKey", draftKey); fd.set("category", category);
                const r = await stageAttachment(fd);
                if (r.error) setErr(r.error); else onAdd(r);
              }
              if (ref.current) ref.current.value = "";
            });
          }} />
        <button type="button" onClick={() => ref.current?.click()} className={btn("outline")} disabled={pending}>
          {pending ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {label}
        </button>
        <span className="text-[12.5px] text-muted">PDF/DOCX/PNG/JPG · maks. 20 MB · boleh lebih dari satu berkas</span>
      </div>
      {err && <p className="mt-2 text-[13px] text-pama-red">{err}</p>}
      {files.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-lg border border-line bg-canvas px-3 py-2 text-[13.5px]">
              <FileText size={16} className="text-pama-blue" /> {f.file_name}
              <span className="text-muted">· {Math.round((f.file_size ?? 0) / 1024)} KB</span>
              <Check size={16} className="ml-auto text-pama-green" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FacilityWizard({ draftKey, parties, policyText, seq, year, todayIso }: {
  draftKey: string; parties: Party[]; policyText: string; seq: number; year: string; todayIso: string;
}) {
  const [step, setStep] = useState(1);
  const [files, setFiles] = useState<Record<string, Staged[]>>({ BORROWING_APPROVAL: [], BOC_APPROVAL: [], AGREEMENT: [] });
  const [borrowOk, setBorrowOk] = useState(false);
  const [bocOk, setBocOk] = useState(false);
  const [policyAck, setPolicyAck] = useState(false);
  const [partyId, setPartyId] = useState("");
  const [ccy, setCcy] = useState("USD");
  const [state, action] = useActionState(createFacility, undefined);
  const policyRef = useRef<HTMLDialogElement>(null);
  const add = (cat: string) => (f: Staged) => setFiles((s) => ({ ...s, [cat]: [...s[cat], f] }));
  const party = parties.find((p) => p.id === partyId);
  const gate1 = borrowOk && files.BORROWING_APPROVAL.length > 0;
  const gate2 = bocOk && policyAck && files.BOC_APPROVAL.length > 0;

  const steps = [
    { n: 1, label: "Borrowing Approval", done: gate1 },
    { n: 2, label: "BoC Approval", done: gate2 },
    { n: 3, label: "Detail Fasilitas", done: false },
  ];

  return (
    <div className="space-y-5">
      <Notice tone="blue" title="Ini gerbang kelengkapan, bukan workflow persetujuan">
        Persetujuan Borrowing & BoC sudah selesai <b>di luar sistem</b>. LMS mencatat buktinya agar tidak ada tahap yang terlewat —
        tanpa ceklis dan lampiran, fasilitas tidak dapat disimpan. Urutan ini juga diperiksa di server, bukan hanya di layar.
      </Notice>

      <ol className="grid gap-3 sm:grid-cols-3" aria-label="Langkah">
        {steps.map((s) => {
          const locked = (s.n === 2 && !gate1) || (s.n === 3 && !(gate1 && gate2));
          return (
            <li key={s.n}>
              <button type="button" disabled={locked} onClick={() => setStep(s.n)}
                className={cx("flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors",
                  step === s.n ? "border-pama-blue bg-pama-blue-50" : "border-line bg-white", locked && "cursor-not-allowed opacity-60")}>
                <span className={cx("grid size-8 place-items-center rounded-full text-[14px] font-semibold",
                  s.done ? "bg-pama-green text-white" : step === s.n ? "bg-pama-blue text-white" : "bg-canvas text-ink-2")}>
                  {s.done ? <Check size={16} /> : locked ? <Lock size={14} /> : s.n}
                </span>
                <span><span className="block text-[12px] text-muted">Langkah {s.n}</span><span className="font-medium">{s.label}</span></span>
              </button>
            </li>
          );
        })}
      </ol>

      <form action={action}>
        <input type="hidden" name="draftKey" value={draftKey} />
        <input type="hidden" name="borrowing_ok" value={borrowOk ? "on" : ""} />
        <input type="hidden" name="boc_ok" value={bocOk ? "on" : ""} />
        <input type="hidden" name="policy_ack" value={policyAck ? "on" : ""} />

        <Card className={cx(step !== 1 && "hidden")}>
          <CardBody className="space-y-5 pt-6">
            <SectionTitle sub="Persetujuan pemberian pinjaman dari direksi/pemegang saham anak perusahaan.">Langkah 1 — Borrowing Approval</SectionTitle>
            <div>
              <p className="mb-2 text-[14px] text-ink-2">Belum punya formatnya? Unduh template default, isi, tanda tangani, lalu unggah.</p>
              <div className="flex gap-2">
                <a href="/templates/borrowing-approval" target="_blank" className={btn("outline")}><Download size={16} /> Template (cetak PDF)</a>
              </div>
            </div>
            <Uploader draftKey={draftKey} category="BORROWING_APPROVAL" files={files.BORROWING_APPROVAL} onAdd={add("BORROWING_APPROVAL")} label="Unggah Borrowing Approval" />
            <label className={cx("flex items-start gap-3 rounded-lg border p-4 text-[14.5px]", files.BORROWING_APPROVAL.length ? "border-line-strong" : "border-line opacity-60")}>
              <input type="checkbox" className="mt-1 size-4" disabled={!files.BORROWING_APPROVAL.length} checked={borrowOk} onChange={(e) => setBorrowOk(e.target.checked)} />
              <span><b>Borrowing Approval sudah dipenuhi</b><span className="block text-[13px] text-muted">Aktif setelah minimal satu lampiran diunggah (AC-G03).</span></span>
            </label>
            <div><Label>Catatan (opsional)</Label><input name="borrowing_note" className={inputCls} placeholder="mis. Keputusan Direksi KPP No. 012/2026 tanggal 10 Sep 2026" /></div>
            <div className="flex justify-end">
              <button type="button" className={btn("primary")} disabled={!gate1} onClick={() => setStep(2)}>Lanjut ke BoC Approval</button>
            </div>
          </CardBody>
        </Card>

        <Card className={cx(step !== 2 && "hidden")}>
          <CardBody className="space-y-5 pt-6">
            <SectionTitle sub="Persetujuan Dewan Komisaris PAMA sesuai Anggaran Dasar.">Langkah 2 — BoC Approval</SectionTitle>
            <Uploader draftKey={draftKey} category="BOC_APPROVAL" files={files.BOC_APPROVAL} onAdd={add("BOC_APPROVAL")} label="Unggah BoC Approval" />
            <label className={cx("flex items-start gap-3 rounded-lg border p-4 text-[14.5px]", files.BOC_APPROVAL.length ? "border-line-strong" : "border-line opacity-60")}>
              <input type="checkbox" className="mt-1 size-4" disabled={!files.BOC_APPROVAL.length} checked={bocOk}
                onChange={(e) => {
                  if (e.target.checked) { setPolicyAck(false); policyRef.current?.showModal(); } // dialog muncul SETIAP kali (AC-G04)
                  else { setBocOk(false); setPolicyAck(false); }
                }} />
              <span><b>BoC Approval sudah dipenuhi</b><span className="block text-[13px] text-muted">Mencentang akan menampilkan ketentuan Anggaran Dasar PAMA.</span></span>
            </label>
            <div><Label>Catatan (opsional)</Label><input name="boc_note" className={inputCls} placeholder="mis. Surat Persetujuan Dewan Komisaris tanggal …" /></div>
            <div className="flex justify-between">
              <button type="button" className={btn("outline")} onClick={() => setStep(1)}>Kembali</button>
              <button type="button" className={btn("primary")} disabled={!gate2} onClick={() => setStep(3)}>Lanjut ke Detail Fasilitas</button>
            </div>
          </CardBody>
        </Card>

        <dialog ref={policyRef} className="m-auto w-[min(560px,calc(100vw-32px))] rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-[#0b1a3a]/45">
          <div className="p-6">
            <div className="mb-3 flex items-center gap-3"><ShieldAlert className="text-pama-yellow-600" /><h2 className="text-[19px] font-semibold">Ketentuan Anggaran Dasar PAMA</h2></div>
            <p className="text-[14.5px] leading-relaxed text-ink-2">{policyText}</p>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" className={btn("outline")} onClick={() => { setBocOk(false); setPolicyAck(false); policyRef.current?.close(); }}>Batal</button>
              <button type="button" className={btn("primary")} onClick={() => { setBocOk(true); setPolicyAck(true); policyRef.current?.close(); }}>Saya memahami & dokumen BoC sudah ada</button>
            </div>
          </div>
        </dialog>

        <Card className={cx(step !== 3 && "hidden")}>
          <CardBody className="space-y-6 pt-6">
            <SectionTitle>Identitas</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="rp" required>Related Party</Label>
                <select id="rp" name="related_party_id" required className={inputCls} value={partyId}
                  onChange={(e) => { setPartyId(e.target.value); const p = parties.find((x) => x.id === e.target.value); if (p) setCcy(p.currency_code); }}>
                  <option value="">— pilih —</option>
                  {parties.map((p) => <option key={p.id} value={p.id} disabled={!p.complete}>{p.party_name}{p.complete ? "" : " (atribut belum lengkap)"}</option>)}
                </select>
              </div>
              <div><Label>Nomor SAP</Label><input className={inputCls} value={party?.sap_party_number ?? ""} readOnly placeholder="terisi otomatis" /></div>
              <div>
                <Label htmlFor="ag" required hint="LMS menyediakan penomoran">Nomor Perjanjian</Label>
                <input id="ag" name="agreement_number" required className={inputCls}
                  key={party?.id ?? "none"} defaultValue={party ? `ICL-${party.short_name ?? "X"}-${year}-${String(seq).padStart(3, "0")}` : ""} />
              </div>
            </div>

            <SectionTitle>Nilai & Jenis</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label required>Mata Uang</Label>
                <select name="currency_code" className={inputCls} value={ccy} onChange={(e) => setCcy(e.target.value)}>
                  <option value="USD">USD</option><option value="IDR">IDR</option>
                </select>
              </div>
              <div><Label required>Plafon Fasilitas</Label><input name="plafond_amount" required inputMode="decimal" className={cx(inputCls, "num text-right")} placeholder="100,000,000.00" /></div>
              <div>
                <Label required>Jenis Fasilitas</Label>
                <select name="facility_type" className={inputCls} defaultValue="REVOLVING">
                  <option value="REVOLVING">Revolving — pelunasan mengembalikan jatah</option>
                  <option value="TERM_LOAN">Term Loan — jatah habis setelah ditarik</option>
                </select>
              </div>
            </div>

            <SectionTitle>Periode & Bunga</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-3">
              <div><Label required>Tanggal Mulai</Label><input type="date" name="start_date" required defaultValue={todayIso} className={inputCls} /></div>
              <div><Label required>Tanggal Akhir</Label><input type="date" name="end_date" required className={inputCls} /></div>
              <div>
                <Label required>Periode Bunga</Label>
                <select name="interest_period_months" className={inputCls} defaultValue="3">
                  <option value="1">1 bulan</option><option value="3">3 bulan</option><option value="6">6 bulan</option><option value="12">12 bulan</option>
                </select>
              </div>
              <div>
                <Label required>Benchmark</Label>
                <select name="benchmark_type" className={inputCls} key={ccy} defaultValue={ccy === "IDR" ? "INDONIA" : "TERM_SOFR"}>
                  <option value="TERM_SOFR">Term SOFR (USD)</option><option value="INDONIA">INDONIA (IDR)</option>
                </select>
              </div>
              <div><Label required hint="dalam persen">Margin Rate</Label><input name="margin_pct" required inputMode="decimal" className={cx(inputCls, "num text-right")} placeholder="1.50" /></div>
            </div>
            <Notice tone="gray">Outstanding & undrawn tidak diinput — dihitung otomatis dari transaksi (AM-4). Saat dibuat: outstanding 0, undrawn = plafon.</Notice>

            <SectionTitle sub="Wajib saat mengaktifkan; boleh menyusul bila disimpan sebagai draft.">Dokumen Perjanjian</SectionTitle>
            <Uploader draftKey={draftKey} category="AGREEMENT" files={files.AGREEMENT} onAdd={add("AGREEMENT")} label="Unggah perjanjian" />
            <div><Label>Catatan</Label><textarea name="notes" rows={2} className={cx(inputCls, "h-auto py-2")} /></div>

            {state?.error && <div role="alert" className="rounded-lg border border-[#f5c2c5] bg-pama-red-50 px-4 py-3 text-[14px] text-pama-red">{state.error}</div>}
            <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-5">
              <button type="button" className={btn("outline")} onClick={() => setStep(2)}>Kembali</button>
              <div className="flex gap-2">
                <SubmitButton variant="outline" name="intent" value="draft">Simpan Draft</SubmitButton>
                <SubmitButton name="intent" value="activate" disabled={!files.AGREEMENT.length}>Simpan & Aktifkan</SubmitButton>
              </div>
            </div>
          </CardBody>
        </Card>
      </form>
    </div>
  );
}

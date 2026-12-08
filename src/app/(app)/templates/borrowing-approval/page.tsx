import type { Metadata } from "next";
import { requireSession } from "@/lib/session";
import { PrintButton } from "@/components/ui/client";
import { PamaMark } from "@/components/brand";

export const metadata: Metadata = { title: "Template Borrowing Approval" };

/** Template default Borrowing Approval — dicetak ke PDF dari browser. Isi final mengikuti format Legal PAMA. */
export default async function BorrowingTemplate() {
  await requireSession();
  const blank = <span className="inline-block min-w-[min(200px,100%)] border-b border-dotted border-ink align-bottom">&nbsp;</span>;
  return (
    <div className="mx-auto max-w-[820px]">
      <div className="mb-4 flex justify-end gap-2 no-print"><PrintButton label="Cetak / Simpan PDF" /></div>
      <article className="rounded-xl border border-line bg-white p-4 sm:p-12 text-[14.5px] leading-7 print:border-0 print:p-0">
        <header className="mb-8 flex items-center gap-4 border-b-2 border-pama-blue pb-4">
          <PamaMark size={56} />
          <div>
            <div className="text-[18px] font-bold">PERSETUJUAN PINJAMAN (BORROWING APPROVAL)</div>
            <div className="text-[13px] text-muted">Template default LMS — sesuaikan dengan format Legal PAMA</div>
          </div>
        </header>
        <p>Nomor: {blank}</p>
        <p className="mt-4">Yang bertanda tangan di bawah ini, Direksi {blank} (“<b>Peminjam</b>”), dengan ini menyetujui untuk menerima fasilitas pinjaman antar perusahaan dari <b>PT Pamapersada Nusantara</b> (“<b>Pemberi Pinjaman</b>”) dengan ketentuan pokok:</p>
        <div className="my-6 overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse text-[14px]">
          <tbody>
            {[
              ["Jenis fasilitas", "Revolving / Term Loan"],
              ["Plafon fasilitas", "USD / IDR ______________________"],
              ["Jangka waktu", "__________________ s.d. __________________"],
              ["Suku bunga", "Term SOFR / INDONIA + margin ______ % p.a."],
              ["Periode bunga", "____ bulan (basis ACT/360)"],
              ["Pajak", "Bunga dikenakan PPh (WHT) sesuai ketentuan yang berlaku"],
              ["Tujuan penggunaan", "________________________________________"],
            ].map(([k, v]) => (
              <tr key={k}><td className="w-[220px] border border-line px-3 py-2 font-medium">{k}</td><td className="border border-line px-3 py-2">{v}</td></tr>
            ))}
          </tbody>
        </table>
        </div>
        <p>Persetujuan ini menjadi prasyarat pencatatan fasilitas pada Loan Management System PAMA dan wajib dilampirkan bersama persetujuan Dewan Komisaris (BoC Approval) PAMA.</p>
        <div className="mt-14 grid grid-cols-2 gap-4 text-center sm:gap-10">
          {["Direktur Utama", "Direktur Keuangan"].map((r) => (
            <div key={r}>
              <div>{blank}</div>
              <div className="mt-20 border-t border-ink pt-1">{r}</div>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}

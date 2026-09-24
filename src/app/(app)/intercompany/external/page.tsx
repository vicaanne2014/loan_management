import type { Metadata } from "next";
import Decimal from "decimal.js";
import { Download, Link2, Plus, Trash2 } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { date, dateTime, money, pct } from "@/lib/format";
import { Badge, Card, cx, Empty, inputCls, Label, Notice, PageHeader, TableWrap , DownloadLink } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { UtilBar } from "@/components/charts";
import { deleteExternal, saveExternal } from "../actions";
import { ExternalUpload } from "./upload";

export const metadata: Metadata = { title: "Intercompany di Luar PAMA" };

export default async function ExternalPage() {
  const s = await pageGuard("facility.read", ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"]);
  const { data } = await db().from("external_facility").select("*, plafond_amount::text, outstanding_amount::text, margin_rate::text").eq("is_deleted", false).order("lender_name");
  const rows = data ?? [];
  const canWrite = hasPerm(s, "facility.write");
  const fields = (
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Label required>Lender</Label><input name="lender_name" required className={inputCls} placeholder="PT Tuah Turangga Agung" /></div>
      <div><Label required>Borrower</Label><input name="borrower_name" required className={inputCls} /></div>
      <div><Label required>Nomor Agreement</Label><input name="agreement_number" required className={inputCls} /></div>
      <div><Label>Mata Uang</Label><select name="currency_code" className={inputCls}><option>USD</option><option>IDR</option></select></div>
      <div><Label required>Plafon</Label><input name="plafond_amount" required className={cx(inputCls, "num text-right")} /></div>
      <div><Label required>Outstanding</Label><input name="outstanding_amount" required className={cx(inputCls, "num text-right")} /></div>
      <div><Label>Mulai</Label><input type="date" name="start_date" className={inputCls} /></div>
      <div><Label>Akhir</Label><input type="date" name="end_date" className={inputCls} /></div>
      <div><Label hint="persen">Margin</Label><input name="margin_pct" className={inputCls} /></div>
      <div><Label required>Tanggal posisi</Label><input type="date" name="as_of_date" required className={inputCls} /></div>
    </div>
  );

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intercompany Loan" }, { label: "Di Luar PAMA" }]}
        title="Intercompany di Luar PAMA"
        actions={
          <>
            <DownloadLink href="/api/export/external-template"><Download size={16} /> Template</DownloadLink>
            {canWrite && <ExternalUpload />}
            {canWrite && <ActionDialog trigger={<><Plus size={16} /> Tambah Manual</>} title="Tambah / perbarui posisi" confirmLabel="Simpan" action={saveExternal}
              description="Agreement dengan lender + borrower + nomor yang sama akan ditimpa posisinya.">{fields}</ActionDialog>}
          </>
        }
      />
      <div className="mb-5 grid gap-3 lg:grid-cols-2">
        <Notice tone="blue" title="Mengapa diunggah manual">
          Pinjaman antar anak perusahaan (mis. TTA–ABB) tidak tercatat di sistem PAMA mana pun karena PAMA bukan pihak dalam perjanjiannya.
          Data ini tampil di Ringkasan Fasilitas dengan badge 🔗 Ext.
        </Notice>
        <Notice tone="yellow" title="Menunggu konfirmasi (OI-17)">Saat ini yang disimpan hanya <b>posisi</b> per tanggal, bukan kertas kerja transaksi lengkap.</Notice>
      </div>
      <Card className="p-5">
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Lender → Borrower</th><th>Agreement</th><th className="r">Plafon</th><th className="r">Outstanding</th><th className="r">Undrawn</th><th>Utilisasi</th><th className="r">Margin</th><th>Periode</th><th>Posisi per</th><th>Sumber</th>{canWrite && <th />}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Badge tone="purple"><Link2 size={12} /> Ext</Badge> <b>{r.lender_name}</b> → {r.borrower_name}</td>
                  <td>{r.agreement_number}</td>
                  <td className="r">{r.currency_code} {money(r.plafond_amount)}</td>
                  <td className="r">{money(r.outstanding_amount)}</td>
                  <td className="r">{money(new Decimal(r.plafond_amount).minus(r.outstanding_amount).toString())}</td>
                  <td><UtilBar pct={new Decimal(r.outstanding_amount).div(r.plafond_amount).times(100).toNumber()} /></td>
                  <td className="r">{r.margin_rate ? pct(r.margin_rate, 2) : "—"}</td>
                  <td className="text-[13px]">{date(r.start_date)} – {date(r.end_date)}</td>
                  <td>{date(r.as_of_date)}<span className="block text-[11.5px] text-muted">diubah {dateTime(r.updated_at ?? r.created_at)}</span></td>
                  <td><Badge>{r.source === "UPLOAD" ? "Unggah" : "Manual"}</Badge></td>
                  {canWrite && <td><ActionDialog trigger={<Trash2 size={14} />} triggerVariant="ghost" triggerSize="sm" variant="danger" title="Hapus posisi ini?" action={deleteExternal} hidden={{ id: r.id }} confirmLabel="Hapus (soft)" /></td>}
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="Belum ada data">Unduh template, isi posisi per agreement, lalu unggah.</Empty>}
        </TableWrap>
      </Card>
    </>
  );
}

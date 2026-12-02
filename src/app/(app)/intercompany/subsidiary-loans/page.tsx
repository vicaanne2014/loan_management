import type { Metadata } from "next";
import { Suspense } from "react";
import Decimal from "decimal.js";
import { pageGuard, hasPerm } from "@/lib/session";
import { date, dateTime, money } from "@/lib/format";
import { Card, Empty, Notice, PageHeader, TableWrap } from "@/components/ui";
import { FilterSelect, SearchBox } from "@/components/ui/client";
import { UtilBar } from "@/components/charts";
import { loadSubsidiaryRows, loadUserNames } from "./store";
import { CsvUpload, ManualForm } from "./tools";

export const metadata: Metadata = { title: "Rekap Antar Anak Perusahaan" };

const ROLES = ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"] as const;

export default async function SubsidiaryLoans({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await pageGuard("facility.read", [...ROLES]);
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = first(sp.q).trim().toLowerCase();
  const ccy = first(sp.ccy);

  const all = await loadSubsidiaryRows();
  const rows = all
    .filter((r) => !q || r.lender_key.includes(q) || r.borrower_key.includes(q))
    .filter((r) => !ccy || r.currency_code === ccy);
  const names = await loadUserNames(rows.map((r) => r.updated_by ?? r.created_by));
  const canWrite = hasPerm(s, "facility.write");

  const totals = ["USD", "IDR"].map((c) => {
    const own = rows.filter((r) => r.currency_code === c);
    return {
      currency: c,
      count: own.length,
      plafond: own.reduce((sum, r) => sum.plus(r.plafond_amount), new Decimal(0)).toFixed(4),
      outstanding: own.reduce((sum, r) => sum.plus(r.outstanding_amount), new Decimal(0)).toFixed(4),
    };
  }).filter((t) => t.count > 0);

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intercompany Loan" }, { label: "Rekap Antar Anak" }]}
        title="Rekap Antar Anak Perusahaan"
        actions={canWrite ? <><ManualForm /><CsvUpload /></> : undefined}
      />
      <div className="mb-5">
        <Notice tone="blue" title="Ringkasan saja, bukan transaksi">
          Pinjaman antar anak perusahaan di luar PAMA. Tidak ada perhitungan bunga dan tidak ada tombol hapus pada versi ini. USD dan IDR tidak pernah dijumlahkan.
        </Notice>
      </div>
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Suspense>
            <SearchBox placeholder="Cari pemberi atau penerima" />
            <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
          </Suspense>
        </div>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Pemberi</th><th>Penerima</th><th>Mata uang</th><th className="r">Plafon</th><th className="r">Outstanding</th><th>Utilisasi</th><th>Jatuh tempo</th><th>Diperbarui oleh</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-medium">{r.lender_name}</td>
                  <td>{r.borrower_name}</td>
                  <td>{r.currency_code}</td>
                  <td className="r">{money(r.plafond_amount)}</td>
                  <td className="r">{money(r.outstanding_amount)}</td>
                  <td><UtilBar pct={new Decimal(r.outstanding_amount).div(r.plafond_amount).times(100).toNumber()} /></td>
                  <td>{date(r.maturity_date)}</td>
                  <td>{names.get((r.updated_by ?? r.created_by) ?? "") ?? "—"}<span className="block text-[11.5px] text-muted">{dateTime(r.updated_at ?? r.created_at)}</span></td>
                </tr>
              ))}
            </tbody>
            {totals.length > 0 && (
              <tfoot>
                {totals.map((t) => (
                  <tr key={t.currency}><td colSpan={2}>Total {t.currency} ({t.count} baris)</td><td>{t.currency}</td><td className="r">{money(t.plafond)}</td><td className="r">{money(t.outstanding)}</td><td colSpan={3} /></tr>
                ))}
              </tfoot>
            )}
          </table>
          {!rows.length && <Empty title="Belum ada data">{canWrite ? "Tambah baris atau unggah CSV." : "Belum ada rekap yang dicatat."}</Empty>}
        </TableWrap>
      </Card>
    </>
  );
}

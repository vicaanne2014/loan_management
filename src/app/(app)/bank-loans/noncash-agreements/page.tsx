import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { date, money } from "@/lib/format";
import { Badge, Card, Empty, LinkButton, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { FilterSelect, SearchBox } from "@/components/ui/client";
import { agreementView, filterAgreements, plafondTotals } from "@/lib/data/noncash";
import { NONCASH_TYPE_LABEL, type NonCashType } from "@/lib/noncash-input";
import { loadAgreements } from "./store";

export const metadata: Metadata = { title: "Fasilitas Non-Cash" };

export default async function NonCashAgreements({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await pageGuard("facility.read");
  const sp = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const asOf = today();
  const all = (await loadAgreements()).map((r) => agreementView(r, asOf));
  const rows = filterAgreements(all, { q: first(sp.q), ccy: first(sp.ccy) });
  const totals = plafondTotals(rows);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Fasilitas Non-Cash" }]}
        title="Fasilitas Non-Cash"
        actions={hasPerm(s, "facility.write") && <LinkButton href="/bank-loans/noncash-agreements/new"><Plus size={16} /> Fasilitas Baru</LinkButton>}
      />
      <div className="mb-5">
        <Notice tone="blue" title="Dicatat dan dipantau, tidak dihitung">
          SKBDN / LC, bank garansi, dan Fx Line. Tidak ada transaksi dan tidak ada perhitungan biaya pada versi ini. Total plafon hanya menghitung fasilitas aktif dan tidak pernah menjumlahkan USD dengan IDR.
        </Notice>
      </div>
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Suspense>
            <SearchBox placeholder="Cari bank atau nomor perjanjian" />
            <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
          </Suspense>
        </div>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Bank</th><th>No. Perjanjian</th><th>Jenis</th><th>Mata uang</th><th className="r">Plafon</th><th>Periode</th><th>Sisa hari</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-medium">{r.bank}</td>
                  <td><Link href={`/bank-loans/noncash-agreements/${r.id}`} className="text-pama-blue hover:underline">{r.agreementNumber}</Link></td>
                  <td>{NONCASH_TYPE_LABEL[r.type as NonCashType] ?? r.type}</td>
                  <td>{r.currency}</td>
                  <td className="r">{money(r.plafond)}</td>
                  <td className="text-[13px]">{date(r.start)} – {date(r.end)}</td>
                  <td>{r.ended ? <Badge tone="yellow">Berakhir</Badge> : `${r.daysLeft} hari`}</td>
                  <td><StatusBadge status={r.status} /></td>
                </tr>
              ))}
            </tbody>
            {totals.length > 0 && (
              <tfoot>
                {totals.map((t) => (
                  <tr key={t.currency}><td colSpan={3}>Total plafon aktif {t.currency} ({t.count} fasilitas)</td><td>{t.currency}</td><td className="r">{money(t.plafond)}</td><td colSpan={3} /></tr>
                ))}
              </tfoot>
            )}
          </table>
          {!rows.length && <Empty title="Belum ada fasilitas non-cash" />}
        </TableWrap>
      </Card>
    </>
  );
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Lock } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { addDays } from "@/lib/calc/engine";
import { date, money, pct } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, Empty, Field, FieldGrid, inputCls, Label, Notice, PageHeader, TableWrap } from "@/components/ui";
import { ActionDialog, SubmitButton } from "@/components/ui/client";
import { closeFeeMonth } from "../../actions";
import { loadDetail } from "../../store";

export const metadata: Metadata = { title: "Working Paper Commitment Fee" };

const lastDayOf = (ym: string) => addDays(`${nextMonth(ym)}-01`, -1);
function nextMonth(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
const previousMonthOf = (day: string) => {
  const [y, m] = day.slice(0, 7).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

export default async function CommitmentFee({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string | string[] }> }) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const { month: monthParam } = await searchParams;
  const month = Array.isArray(monthParam) ? monthParam[0] : monthParam;
  const t = today();
  const d = await loadDetail(id, t);
  if (!d) notFound();
  const ym = /^\d{4}-(0[1-9]|1[0-2])/.test(month ?? "") ? month!.slice(0, 7) : previousMonthOf(t);
  const monthEnd = lastDayOf(ym);

  let sheet: ReturnType<typeof d.feeFor> | null = null;
  let problem: string | null = null;
  try {
    sheet = d.feeFor(monthEnd);
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const can = hasPerm(s, "facility.write");
  const ended = monthEnd < t;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Tunai", href: "/bank-loans/cash" }, { label: d.agreementNumber, href: `/bank-loans/cash/${id}` }, { label: "Commitment fee" }]}
        back={`/bank-loans/cash/${id}`} title={`Commitment fee ${d.agreementNumber}`}
      />
      <Card className="mb-5">
        <CardBody>
          <form className="flex flex-wrap items-end gap-3">
            <div><Label>Bulan</Label><input type="month" name="month" defaultValue={ym} className={inputCls} /></div>
            <SubmitButton variant="outline">Tampilkan</SubmitButton>
          </form>
        </CardBody>
      </Card>
      {problem && <Notice tone="red" title="Working paper tidak bisa dihitung">{problem}</Notice>}
      {sheet && (
        <>
          {sheet.warnings.map((w) => <div key={w} className="mb-3"><Notice tone="yellow">{w}</Notice></div>)}
          {sheet.closed && <div className="mb-3"><Notice tone="green" title="Bulan sudah ditutup">Angka di bawah sudah tersimpan sebagai snapshot dan tidak bisa diubah.</Notice></div>}
          <Card>
            <CardHead title={`Akrual sampai ${date(monthEnd)}`} sub={`Dasar fee: ${sheet.basis ?? "belum ditetapkan, kedua hasil ditampilkan"}`} />
            <CardBody>
              <FieldGrid cols={4}>
                <Field label="Dihitung dari">{date(sheet.accrued.from)}</Field>
                <Field label="Fee berdasar undrawn">{sheet.accrued.byUndrawn === null ? "—" : money(sheet.accrued.byUndrawn)}</Field>
                <Field label="Fee berdasar utilisasi">{sheet.accrued.byUtilization === null ? "—" : money(sheet.accrued.byUtilization)}</Field>
                <Field label="Accrued resmi">{sheet.accrued.official === null ? <Badge tone="yellow">Menunggu keputusan dasar fee</Badge> : <b>{money(sheet.accrued.official)}</b>}</Field>
              </FieldGrid>
            </CardBody>
          </Card>
          <Card className="mt-5">
            <CardHead title="Segmen periode" sub="Undrawn x tarif x hari / 360" />
            <CardBody>
              <TableWrap>
                <table className="tbl">
                  <thead><tr><th>Dari</th><th>Sampai</th><th className="r">Hari</th><th className="r">Undrawn</th><th className="r">Tarif undrawn</th><th className="r">Fee undrawn</th><th className="r">Tarif utilisasi</th><th className="r">Fee utilisasi</th></tr></thead>
                  <tbody>
                    {sheet.segments.map((g) => (
                      <tr key={g.start}>
                        <td>{date(g.start)}</td><td>{date(g.end)}</td><td className="r">{g.days}</td><td className="r">{money(g.undrawn)}</td>
                        <td className="r">{g.byUndrawn ? pct(g.byUndrawn.rate, 4) : "—"}</td><td className="r">{g.byUndrawn ? money(g.byUndrawn.fee) : "—"}</td>
                        <td className="r">{g.byUtilization ? pct(g.byUtilization.rate, 4) : "—"}</td><td className="r">{g.byUtilization ? money(g.byUtilization.fee) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              {!sheet.segments.length && <Empty title="Tidak ada segmen pada bulan ini" />}
            </CardBody>
          </Card>
          {can && !sheet.closed && ended && d.status !== "DRAFT" && (
            <div className="mt-5 flex justify-end">
              <ActionDialog trigger={<><Lock size={15} /> Tutup bulan</>} title={`Tutup bulan ${date(monthEnd)}?`}
                description="Angka disimpan sebagai snapshot. Setelah ditutup, bulan ini tidak bisa diubah, dan transaksi bertanggal sampai akhir bulan ini tidak bisa dicatat atau dikoreksi."
                action={closeFeeMonth} hidden={{ facility_id: id, month_end: monthEnd }} confirmLabel="Tutup bulan" />
            </div>
          )}
          {can && !sheet.closed && !ended && <div className="mt-2 text-right text-[13px] text-muted">Bulan ini belum berakhir, belum bisa ditutup.</div>}
        </>
      )}
    </>
  );
}

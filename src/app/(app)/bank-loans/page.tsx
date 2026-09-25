import type { Metadata } from "next";
import Link from "next/link";
import Decimal from "decimal.js";
import { Plus, ShieldCheck } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { today } from "@/lib/today";
import { date, money } from "@/lib/format";
import { Badge, Card, Empty, LinkButton, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";

export const metadata: Metadata = { title: "Bank Loan" };

type Sch = { due_date: string; principal: string; interest: string; paid_date: string | null; paid_principal: string | null };

export default async function BankLoans() {
  const s = await pageGuard("facility.read");
  const { data } = await db().from("bank_loan").select("*, limit_amount::text, bank(name), bank_repayment_schedule(due_date, principal::text, interest::text, paid_date, paid_principal::text)").eq("is_deleted", false).order("start_date");
  const rows = (data ?? []) as unknown as { id: string; agreement_number: string; currency_code: string; limit_amount: string; interest_type: string; rate_description: string | null; start_date: string; end_date: string; status: string; bank: { name: string }; bank_repayment_schedule: Sch[] }[];
  const t = today();
  return (
    <>
      <PageHeader crumbs={[{ label: "Bank Loan" }]} title="Bank Loan"
        actions={
          <>
            <LinkButton href="/bank-loans/noncash" variant="outline"><ShieldCheck size={16} /> Non-Cash (Bank Garansi/LC)</LinkButton>
            {hasPerm(s, "facility.write") && <LinkButton href="/bank-loans/new"><Plus size={16} /> Bank Loan Baru</LinkButton>}
          </>
        } />
      <div className="mb-5">
        <Notice tone="yellow" title="Requirement belum final (ASUMSI)">
          PAMA sebagai <b>peminjam</b> dalam bentuk tunai (cash loan). Bunga <b>tidak dihitung ulang</b> sistem — jadwal mengikuti dokumen bank. Monitoring memakai hari kalender aktual (28/29/30/31).
          Field detail perlu dikonfirmasi lewat workshop sebelum dipakai produksi. Untuk fasilitas <b>non-cash</b> (bank garansi, LC) yang tidak melibatkan pencairan dana, lihat{" "}
          <Link href="/bank-loans/noncash" className="underline">Bank Loan Non-Cash</Link>.
        </Notice>
      </div>
      <Card className="p-5">
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Bank</th><th>No. Agreement</th><th className="r">Limit</th><th className="r">Outstanding</th><th>Bunga</th><th>Periode</th><th>Angsuran terdekat</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((b) => {
                const paid = b.bank_repayment_schedule.filter((x) => x.paid_date).reduce((a, x) => a.plus(x.paid_principal ?? 0), new Decimal(0));
                const next = b.bank_repayment_schedule.filter((x) => !x.paid_date).sort((a, c) => a.due_date.localeCompare(c.due_date))[0];
                const late = b.bank_repayment_schedule.some((x) => !x.paid_date && x.due_date < t);
                return (
                  <tr key={b.id}>
                    <td className="font-medium">{b.bank.name}</td>
                    <td><Link href={`/bank-loans/${b.id}`} className="text-pama-blue hover:underline">{b.agreement_number}</Link></td>
                    <td className="r">{b.currency_code} {money(b.limit_amount)}</td>
                    <td className="r font-semibold">{money(new Decimal(b.limit_amount).minus(paid).toString())}</td>
                    <td><Badge>{b.interest_type}</Badge> <span className="text-[12.5px] text-muted">{b.rate_description}</span></td>
                    <td className="text-[13px]">{date(b.start_date)} – {date(b.end_date)}</td>
                    <td>{next ? <>{date(next.due_date)} · {money(new Decimal(next.principal).plus(next.interest).toString(), 0)}</> : "—"}{late && <Badge tone="red" className="ml-1">Terlambat</Badge>}</td>
                    <td><StatusBadge status={b.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty title="Belum ada bank loan" />}
        </TableWrap>
      </Card>
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { date, money, NONCASH_TYPE_LABEL } from "@/lib/format";
import { Badge, Card, Empty, LinkButton, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";

export const metadata: Metadata = { title: "Bank Loan Non-Cash" };

type Row = {
  id: string; instrument_type: string; instrument_number: string; beneficiary_name: string;
  guarantee_amount: string; currency_code: string; issue_date: string; expiry_date: string; status: string;
  bank: { name: string };
};

export default async function NonCashList() {
  const s = await pageGuard("facility.read");
  const { data } = await db().from("bank_noncash_facility")
    .select("id, instrument_type, instrument_number, beneficiary_name, guarantee_amount::text, currency_code, issue_date, expiry_date, status, bank(name)")
    .eq("is_deleted", false).order("expiry_date");
  const rows = (data ?? []) as unknown as Row[];
  const t = today();
  return (
    <>
      <PageHeader crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Non-Cash" }]} title="Bank Loan Non-Cash — Bank Garansi & LC"
        actions={hasPerm(s, "facility.write") && <LinkButton href="/bank-loans/noncash/new"><Plus size={16} /> Instrumen Baru</LinkButton>} />
      <div className="mb-5">
        <Notice tone="yellow" title="Requirement belum final (ASUMSI) — OQ-27">
          Tidak ada pencairan dana, <b>tidak ada approval</b>, dan <b>tidak dihitung bunga</b> — murni monitoring nilai jaminan dan
          tanggal jatuh tempo. Field detail menunggu contoh dokumen bank garansi/LC dari Treasury (lihat DP-15 di <code>docs/OPEN-QUESTIONS.md</code>).
        </Notice>
      </div>
      <Card className="p-5">
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Bank</th><th>Jenis</th><th>No. Instrumen</th><th>Customer/Beneficiary</th><th className="r">Nilai Jaminan</th><th>Terbit</th><th>Jatuh Tempo</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const days = daysBetween(t, r.expiry_date);
                const active = r.status === "ACTIVE";
                return (
                  <tr key={r.id}>
                    <td className="font-medium">{r.bank.name}</td>
                    <td><Badge tone="purple">{NONCASH_TYPE_LABEL[r.instrument_type]}</Badge></td>
                    <td><Link href={`/bank-loans/noncash/${r.id}`} className="text-pama-blue hover:underline">{r.instrument_number}</Link></td>
                    <td>{r.beneficiary_name}</td>
                    <td className="r">{r.currency_code} {money(r.guarantee_amount)}</td>
                    <td>{date(r.issue_date)}</td>
                    <td>
                      {date(r.expiry_date)}
                      {active && days < 0 && <Badge tone="red" className="ml-1">Kadaluarsa</Badge>}
                      {active && days >= 0 && days < 90 && <Badge tone="yellow" className="ml-1">⚠️ {days} hari</Badge>}
                    </td>
                    <td><StatusBadge status={r.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty title="Belum ada instrumen non-cash" />}
        </TableWrap>
      </Card>
    </>
  );
}

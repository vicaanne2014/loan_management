import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { date, money, pct } from "@/lib/format";
import { Badge, Card, Empty, LinkButton, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { listFacilities } from "./store";

export const metadata: Metadata = { title: "Bank Loan Tunai" };

const TYPE_LABEL: Record<string, string> = { REVOLVING: "Revolving", TERM_LOAN: "Term Loan" };

export default async function CashFacilities() {
  const s = await pageGuard("facility.read");
  const rows = await listFacilities(today());
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Tunai" }]}
        title="Bank Loan Tunai"
        actions={hasPerm(s, "facility.write") && <LinkButton href="/bank-loans/cash/new"><Plus size={16} /> Fasilitas Baru</LinkButton>}
      />
      <Card className="p-5">
        <TableWrap className="border-0">
          <table className="tbl">
            <thead>
              <tr>
                <th>Bank</th><th>No. Perjanjian</th><th>Jenis</th><th className="r">Plafon</th><th className="r">Outstanding</th><th className="r">Undrawn</th>
                <th className="r">Utilisasi</th><th>Margin</th><th>Periode</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id}>
                  <td className="font-medium">{f.bank}</td>
                  <td><Link href={`/bank-loans/cash/${f.id}`} className="text-pama-blue hover:underline">{f.agreementNumber}</Link></td>
                  <td>{TYPE_LABEL[f.facilityType] ?? f.facilityType}</td>
                  <td className="r">{f.currency} {money(f.plafond)}</td>
                  <td className="r font-semibold">{money(f.outstanding)}</td>
                  <td className="r">{money(f.undrawn)}</td>
                  <td className="r">{money(f.utilizationPct)}%</td>
                  <td className="text-[13px]">{Object.entries(f.margins).map(([t, m]) => `${t} ${pct(m, 4)}`).join(" · ")}</td>
                  <td className="text-[13px]">{date(f.start)} – {date(f.end)}{f.ended && <Badge tone="yellow" className="ml-1">Periode berakhir</Badge>}</td>
                  <td><StatusBadge status={f.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="Belum ada fasilitas bank loan tunai" />}
        </TableWrap>
      </Card>
    </>
  );
}

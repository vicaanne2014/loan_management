import type { Metadata } from "next";
import Link from "next/link";
import Decimal from "decimal.js";
import { Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { today } from "@/lib/today";
import { date, money, pct } from "@/lib/format";
import { Badge, Card, Empty, LinkButton, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";

export const metadata: Metadata = { title: "Kontrak Leasing" };

type Inst = { due_date: string; principal: string; interest: string; paid_date: string | null };

export default async function Leasing() {
  const s = await pageGuard("facility.read");
  const { data } = await db().from("leasing_contract").select("*, financed_amount::text, interest_rate::text, lessor(name), leasing_installment(due_date, principal::text, interest::text, paid_date)").eq("is_deleted", false).order("start_date");
  const rows = (data ?? []) as unknown as { id: string; contract_number: string; asset_description: string; fixed_asset_number: string | null; currency_code: string; financed_amount: string; tenor_months: number; interest_rate: string; start_date: string; status: string; lessor: { name: string }; leasing_installment: Inst[] }[];
  const t = today();
  return (
    <>
      <PageHeader crumbs={[{ label: "Leasing" }]} title="Kontrak Leasing" actions={hasPerm(s, "facility.write") && <LinkButton href="/leasing/new"><Plus size={16} /> Kontrak Baru</LinkButton>} />
      <div className="mb-5">
        <Notice tone="yellow" title="Seluruh flow leasing berbasis ASUMSI">
          Dokumen sumber menyatakan flow leasing disusun dari pola umum pembiayaan cicilan dan <b>belum divalidasi user</b>. Tidak ada penalti.
          Jangan dijadikan dasar komitmen sebelum workshop.
        </Notice>
      </div>
      <Card className="p-5">
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Lembaga</th><th>No. Kontrak</th><th>Aset / CAPEX</th><th className="r">Pembiayaan</th><th className="r">Sisa pokok</th><th>Tenor · rate</th><th>Cicilan terdekat</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((l) => {
                const paid = l.leasing_installment.filter((x) => x.paid_date).reduce((a, x) => a.plus(x.principal), new Decimal(0));
                const next = l.leasing_installment.filter((x) => !x.paid_date).sort((a, c) => a.due_date.localeCompare(c.due_date))[0];
                return (
                  <tr key={l.id}>
                    <td className="font-medium">{l.lessor.name}</td>
                    <td><Link href={`/leasing/${l.id}`} className="text-pama-blue hover:underline">{l.contract_number}</Link></td>
                    <td>{l.asset_description}<span className="block text-[12px] text-muted">FA SAP: {l.fixed_asset_number ?? "—"}</span></td>
                    <td className="r">{l.currency_code} {money(l.financed_amount)}</td>
                    <td className="r font-semibold">{money(new Decimal(l.financed_amount).minus(paid).toString())}</td>
                    <td>{l.tenor_months} bln · {pct(l.interest_rate, 2)}</td>
                    <td>{next ? <>{date(next.due_date)} · {money(new Decimal(next.principal).plus(next.interest).toString(), 0)}</> : "—"}{next && next.due_date < t && <Badge tone="red" className="ml-1">Terlambat</Badge>}</td>
                    <td><StatusBadge status={l.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty title="Belum ada kontrak leasing" />}
        </TableWrap>
      </Card>
    </>
  );
}

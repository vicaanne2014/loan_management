import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { pageGuard } from "@/lib/session";
import { getFacility, listTranches } from "@/lib/data/txn";
import { today } from "@/lib/today";
import { drawdownLabels } from "@/lib/drawdown-label";
import { PageHeader } from "@/components/ui";
import { TxnForm } from "./txn-form";

export const metadata: Metadata = { title: "Transaksi Baru" };

export default async function NewTxnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ type?: string; tranche?: string }> }) {
  await pageGuard("transaction.write");
  const { id } = await params;
  const sp = await searchParams;
  const f = await getFacility(id);
  if (!f) notFound();
  const expired = f.status === "EXPIRED";
  if (f.status !== "ACTIVE" && !expired) redirect(`/intercompany/facilities/${id}?err=${encodeURIComponent("Transaksi hanya dapat dicatat pada fasilitas Aktif atau Kadaluarsa.")}`);
  const draws = await listTranches(id);
  const labels = drawdownLabels(draws);
  const tranches = draws.filter((t) => t.status === "OPEN");
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Fasilitas", href: "/intercompany/facilities" }, { label: f.agreement_number, href: `/intercompany/facilities/${id}?tab=kertas-kerja` }, { label: "Transaksi Baru" }]}
        back={`/intercompany/facilities/${id}?tab=kertas-kerja`}
        title={`Transaksi Baru — ${f.agreement_number}`}
      />
      <TxnForm
        facility={{ id: f.id, agreement: f.agreement_number, ccy: f.currency_code, period: f.interest_period_months, undrawn: f.undrawn_amount, benchmark: f.benchmark_type }}
        tranches={tranches.map((t) => ({ id: t.id, label: labels.get(t.id)!, no: t.tranche_no, outstanding: t.outstanding_principal, periodStart: t.last_period_start, periodEnd: t.last_period_end, margin: t.margin_rate }))}
        todayIso={today()}
        initialType={(sp.type as "DRAWDOWN") ?? (expired ? "ROLLOVER" : "DRAWDOWN")}
        initialTranche={sp.tranche}
      />
    </>
  );
}

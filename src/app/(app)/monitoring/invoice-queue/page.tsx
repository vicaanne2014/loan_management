import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { QUEUE_COLS, type QueueItem } from "@/lib/data/cols";
import { date, dateTime, money } from "@/lib/format";
import { Card, Empty, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { FilterSelect, SubmitButton } from "@/components/ui/client";
import { syncOtcAction } from "../../intercompany/actions";
import { generateInvoicesNow } from "../actions";
import { BatchApprove } from "./batch-approve";

export const metadata: Metadata = { title: "Antrean Tagihan Bunga" };

type Row = QueueItem & { loan_facility: { agreement_number: string; related_party: { short_name: string | null; party_name: string } } };

export default async function InvoiceQueue({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("transaction.read", ["TREASURY_ADMIN", "TREASURY_MANAGER", "PIC_INVOICE", "AUDITOR"]);
  const sp = await searchParams;
  let q = db().from("invoice_interest_queue").select(`${QUEUE_COLS}, loan_facility(agreement_number, related_party(short_name, party_name))`).eq("is_deleted", false);
  if (sp.status) q = q.eq("status", sp.status);
  if (sp.ccy) q = q.eq("currency_code", sp.ccy);
  const { data } = await q.order("period_end", { ascending: true });
  const rows = (data ?? []) as unknown as Row[];
  const isPic = hasPerm(s, "invoice.approve");
  const pending = rows.filter((r) => r.status === "PENDING_APPROVAL");

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Monitoring" }, { label: "Antrean Tagihan Bunga" }]}
        title="Antrean Tagihan Bunga"
        actions={
          <>
            <form action={generateInvoicesNow}><SubmitButton variant="outline" pendingText="Memeriksa…"><Sparkles size={15} /> Buat draft (R3)</SubmitButton></form>
            <form action={syncOtcAction}><input type="hidden" name="back" value="/monitoring/invoice-queue" /><SubmitButton variant="outline" pendingText="Menarik…"><RefreshCw size={15} /> Sync status OTC</SubmitButton></form>
          </>
        }
      />
      <div className="mb-5">
        <Notice tone={isPic ? "blue" : "gray"} title="Satu-satunya persetujuan tagihan di LMS">
          Draft dibuat otomatis saat bunga jatuh tempo dalam 7 hari (R3). Invoice baru terbit di PamaFix OTC setelah <b>disetujui PIC Invoice</b>.
          {!isPic && <> Role {s.roleLabel} hanya melihat antrean — tombol aksi khusus PIC Invoice.</>}
        </Notice>
      </div>
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-3">
            <Suspense>
              <FilterSelect name="status" label="Status" options={[
                { value: "PENDING_APPROVAL", label: "Menunggu Persetujuan" }, { value: "APPROVED", label: "Disetujui" }, { value: "SUBMITTED", label: "Terkirim ke OTC" },
                { value: "POSTED", label: "Posted" }, { value: "REJECTED", label: "Ditolak" }, { value: "FAILED", label: "Gagal" },
              ]} />
              <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
            </Suspense>
          </div>
          {isPic && pending.length > 1 && <BatchApprove items={pending.map((p) => ({ id: p.id, label: `${p.loan_facility.agreement_number} · ${p.currency_code} ${money(p.net_amount)}`, net: p.net_amount, ccy: p.currency_code }))} />}
        </div>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Agreement</th><th>Perusahaan</th><th>Periode bunga</th><th className="r">Bruto</th><th className="r">Pajak (WHT)</th><th className="r">Netto</th><th>Status</th><th>No. Invoice OTC</th><th className="c">Aksi</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-medium">{r.loan_facility.agreement_number}</td>
                  <td>{r.loan_facility.related_party.short_name ?? r.loan_facility.related_party.party_name}</td>
                  <td className="whitespace-nowrap text-[13px]">{date(r.period_start)} – {date(r.period_end)}</td>
                  <td className="r">{r.currency_code} {money(r.gross_amount)}</td>
                  <td className="r text-pama-red">{money(r.wht_amount)}</td>
                  <td className="r font-semibold">{money(r.net_amount)}</td>
                  <td><StatusBadge status={r.status} />{r.status === "FAILED" && <span className="block text-[11.5px] text-pama-red">{r.failure_reason}</span>}</td>
                  <td className="font-mono text-[12.5px]">{r.otc_invoice_number ?? "—"}{r.submitted_at && <span className="block font-sans text-[11.5px] text-muted">{dateTime(r.submitted_at)}</span>}</td>
                  <td className="c"><Link href={`/monitoring/invoice-queue/${r.id}`} className="text-[13px] font-medium text-pama-blue hover:underline">{isPic && ["PENDING_APPROVAL", "APPROVED", "FAILED"].includes(r.status) ? "Proses" : "Detail"}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="Antrean kosong">Draft muncul otomatis 7 hari sebelum bunga jatuh tempo — atau klik “Buat draft (R3)”.</Empty>}
        </TableWrap>
      </Card>
    </>
  );
}

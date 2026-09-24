import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, FileText, RotateCcw, Trash2, Undo2, Upload } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { getFacility, getTxn } from "@/lib/data/txn";
import { listAttachments } from "@/lib/attachments";
import { BASE_MODE_LABEL, type BaseMode } from "@/lib/calc/engine";
import { BENCHMARK_LABEL, date, dateTime, fileSize, money, pct, SOURCE_LABEL, TXN_TYPE_LABEL } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Field, FieldGrid, inputCls, Notice, PageHeader, StatusBadge } from "@/components/ui";
import { ActionDialog, PrintButton, SubmitButton } from "@/components/ui/client";
import { ApprovalTimeline } from "@/components/approval-timeline";
import { AuditTimeline } from "@/components/audit-timeline";
import { CalcTape } from "@/components/calc-tape";
import { deleteDraftTxn, postTxn, returnTxn, reverseTxn, uploadDocument, verifyTxn } from "../../../../actions";

export const metadata: Metadata = { title: "Detail Transaksi" };

export default async function TxnDetail({ params }: { params: Promise<{ id: string; txnId: string }> }) {
  const s = await pageGuard("transaction.read");
  const { id, txnId } = await params;
  const [f, x] = await Promise.all([getFacility(id), getTxn(txnId)]);
  if (!f || !x || x.facility_id !== id) notFound();
  const [{ data: allocs }, { data: users }, atts, rev] = await Promise.all([
    db().from("transaction_allocation").select("principal_amount::text, loan_tranche(tranche_no, id)").eq("transaction_id", txnId),
    db().from("app_user").select("id, full_name"),
    listAttachments([txnId]),
    x.reversal_of_id ? db().from("loan_transaction").select("id, line_no").eq("id", x.reversal_of_id).maybeSingle() : db().from("loan_transaction").select("id, line_no").eq("reversal_of_id", txnId).maybeSingle(),
  ]);
  const { data: tranche } = x.tranche_id ? await db().from("loan_tranche").select("tranche_no").eq("id", x.tranche_id).maybeSingle() : { data: null };
  const who = new Map((users ?? []).map((u) => [u.id, u.full_name]));
  const canWrite = hasPerm(s, "transaction.write");
  const canPost = hasPerm(s, "transaction.post");
  const own = x.created_by === s.user.id || x.verified_by === s.user.id;
  const back = `/intercompany/facilities/${id}`;
  const hidden = { id: txnId, facilityId: id };
  const trace = x.calc_trace ?? [];

  return (
    <>
      <PageHeader
        crumbs={[{ label: f.agreement_number, href: `${back}?tab=kertas-kerja` }, { label: `Baris ${x.line_no}` }]}
        back={`${back}?tab=kertas-kerja`}
        title="Detail Transaksi"
        actions={
          <>
            <PrintButton label="Download / Cetak" />
            {x.status === "DRAFT" && canWrite && (
              <>
                <ActionDialog trigger={<><Trash2 size={16} /> Hapus Draft</>} triggerVariant="danger" variant="danger" title={`Hapus draft baris ${x.line_no}?`}
                  description="Draft ditandai terhapus (soft delete) dan tetap terlihat di jejak audit." reason reasonRequired={false} action={deleteDraftTxn} hidden={hidden} confirmLabel="Hapus" />
                <form action={verifyTxn}>
                  <input type="hidden" name="id" value={txnId} /><input type="hidden" name="facilityId" value={id} />
                  <SubmitButton><CheckCircle2 size={16} /> Verifikasi</SubmitButton>
                </form>
              </>
            )}
            {x.status === "VERIFIED" && canPost && (
              <>
                <ActionDialog trigger={<><Undo2 size={16} /> Revise</>} triggerVariant="warning" variant="warning" title="Kembalikan ke Treasury Admin"
                  description="Status kembali DRAFT. Catatan revisi tampil di layar penginput dan tercatat permanen." reason reasonLabel="Catatan revisi" action={returnTxn} hidden={hidden} confirmLabel="Kembalikan" />
                <ActionDialog trigger={<><CheckCircle2 size={16} /> Approve</>} title="Posting transaksi?"
                  description={own
                    ? <span className="text-pama-red">Transaksi ini Anda input/verifikasi sendiri — sistem akan menolak (pemisahan tugas, AM-15). Minta Treasury Manager lain memposting.</span>
                    : <>Setelah diposting, angka menjadi final dan memengaruhi posisi fasilitas. Koreksi hanya lewat reversal.
                        {x.txn_type === "DRAWDOWN" && <b className="mt-2 block">Posting drawdown akan membuka tranche baru.</b>}</>}
                  reason reasonRequired={false} reasonLabel="Catatan (opsional)" action={postTxn} hidden={hidden} confirmLabel="Posting" />
              </>
            )}
            {x.status === "POSTED" && x.txn_type !== "REVERSAL" && canPost && (
              <ActionDialog trigger={<><RotateCcw size={16} /> Reject (Reversal)</>} triggerVariant="danger" variant="danger" title="Reversal transaksi terposting"
                description={<>Transaksi terposting tidak dapat diubah atau dihapus (AM-6). Sistem membuat <b>baris pembalik</b> dengan nilai negatif dan menandai baris ini REVERSED.
                  Ketiganya tetap tercatat — saldo benar, riwayat lengkap.</>}
                reason reasonLabel="Alasan reversal" action={reverseTxn} hidden={hidden} confirmLabel="Buat reversal" />
            )}
          </>
        }
      />

      {x.status === "DRAFT" && x.return_note && (
        <div className="mb-5"><Notice tone="yellow" title="Dikembalikan oleh Treasury Manager">{x.return_note}</Notice></div>
      )}
      {x.status === "VERIFIED" && canPost && own && (
        <div className="mb-5"><Notice tone="red" title="Pemisahan tugas">Anda pembuat/pemverifikasi transaksi ini, sehingga tidak dapat memposting-nya meskipun memegang role Treasury Manager.</Notice></div>
      )}
      {x.interest_base_mode === "MANUAL_OVERRIDE" && (
        <div className="mb-5"><Notice tone="red" title="Basis bunga diisi manual">{x.interest_base_formula} {x.remarks?.startsWith("ANOMALI") && <span className="block">{x.remarks}</span>}</Notice></div>
      )}

      <div className="space-y-5">
        <Card>
          <CardHead title="Status" />
          <CardBody>
            <div className="mb-5 text-[14px] text-ink-2">Status saat ini: <span className="ml-1"><StatusBadge status={x.status} /></span>
              {rev.data && <span className="ml-3">{x.reversal_of_id ? "Pembalik dari" : "Dibalik oleh"} <Link href={`${back}/transactions/${rev.data.id}`} className="text-pama-blue hover:underline">baris {rev.data.line_no}</Link></span>}
              {x.status === "REVERSED" && x.reversal_reason && <span className="mt-1 block text-pama-red">Alasan reversal: {x.reversal_reason}</span>}
            </div>
            <div className="max-h-[420px] overflow-y-auto pr-2"><ApprovalTimeline entityType="TRANSACTION" entityId={txnId} /></div>
          </CardBody>
        </Card>

        <div className="grid gap-5 xl:grid-cols-5">
          <div className="space-y-5 xl:col-span-3">
            <Card>
              <CardHead title="Informasi Transaksi" />
              <CardBody>
                <FieldGrid cols={3}>
                  <Field label="Fasilitas">{f.agreement_number} · {f.short_name ?? f.party_name}</Field>
                  <Field label="Baris kertas kerja">{x.line_no}</Field>
                  <Field label="Jenis">{TXN_TYPE_LABEL[x.txn_type]} {x.is_period_row && <Badge tone="blue">baris periode</Badge>}</Field>
                  <Field label="Tranche">{tranche ? `#${tranche.tranche_no}` : "Terbentuk saat drawdown diposting"}</Field>
                  <Field label="Notice Date">{date(x.notice_date)}</Field>
                  <Field label="Disbursement Date">{date(x.disbursement_date)}</Field>
                  <Field label="Days (input)">{x.days} hari</Field>
                  <Field label="Due Date (dihitung)">{date(x.due_date)}</Field>
                  <Field label="Mata uang">{x.currency_code}</Field>
                  <Field label="Drawdown">{money(x.drawdown_amount)}</Field>
                  <Field label="Settlement principal">{money(x.settlement_principal)}</Field>
                  <Field label="Total settlement"><b>{money(x.total_settlement)}</b></Field>
                </FieldGrid>
              </CardBody>
            </Card>
            <Card>
              <CardHead title="Sumber & Referensi" />
              <CardBody>
                <FieldGrid cols={3}>
                  <Field label="Sumber data">{SOURCE_LABEL[x.source_flag]}</Field>
                  <Field label="No. referensi (NOI/clearing)"><span className="font-mono">{x.external_ref ?? "—"}</span></Field>
                  <Field label="No. invoice OTC"><span className="font-mono">{x.otc_invoice_number ?? "—"}</span></Field>
                  <Field label="Alasan input manual" className="sm:col-span-3">{x.manual_reason}</Field>
                  <Field label="Catatan" className="sm:col-span-3">{x.remarks}</Field>
                  <Field label="Dibuat">{dateTime(x.created_at)} · {x.created_by ? who.get(x.created_by) : "Sistem"}</Field>
                  <Field label="Diverifikasi">{x.verified_at ? `${dateTime(x.verified_at)} · ${x.verified_by ? who.get(x.verified_by) : ""}` : "—"}</Field>
                  <Field label="Diposting">{x.posted_at ? `${dateTime(x.posted_at)} · ${x.posted_by ? who.get(x.posted_by) : ""}` : "—"}</Field>
                </FieldGrid>
              </CardBody>
            </Card>
            <Card>
              <CardHead title="Alokasi ke Tranche" sub="Satu pembayaran dapat melunasi lebih dari satu tranche (AM-12)" />
              <CardBody>
                {(allocs ?? []).length ? (
                  <table className="tbl"><thead><tr><th>Tranche</th><th className="r">Pokok dialokasikan</th></tr></thead>
                    <tbody>{(allocs as unknown as { principal_amount: string; loan_tranche: { tranche_no: number } }[]).map((a, i) => (
                      <tr key={i}><td>#{a.loan_tranche.tranche_no}</td><td className="r">{money(a.principal_amount)}</td></tr>
                    ))}</tbody></table>
                ) : <p className="text-[13.5px] text-muted">{x.txn_type === "DRAWDOWN" ? "Drawdown membuka tranche; tidak ada alokasi pelunasan." : "Tidak ada pelunasan pokok pada baris ini."}</p>}
              </CardBody>
            </Card>
            <Card>
              <CardHead title="Lampiran" />
              <CardBody>
                <ul className="mb-4 space-y-1.5">
                  {atts.map((a) => <li key={a.id} className="text-[14px]"><a href={`/api/attachments/${a.id}`} className="text-pama-blue hover:underline"><FileText size={14} className="mr-1 inline" />{a.file_name}</a> <span className="text-muted">· {fileSize(a.file_size)} · {dateTime(a.uploaded_at)}</span></li>)}
                  {!atts.length && <li className="text-[13.5px] text-muted">Belum ada lampiran (mis. email notice, bukti transfer).</li>}
                </ul>
                {canWrite && x.status !== "REVERSED" && (
                  <form action={uploadDocument} className="flex flex-wrap gap-2">
                    <input type="hidden" name="entityType" value="TRANSACTION" /><input type="hidden" name="entityId" value={txnId} />
                    <input type="hidden" name="category" value="SUPPORTING" /><input type="hidden" name="back" value={`${back}/transactions/${txnId}`} />
                    <input type="file" name="file" required className={cx(inputCls, "max-w-sm py-1.5")} />
                    <SubmitButton variant="warning"><Upload size={15} /> Unggah</SubmitButton>
                  </form>
                )}
              </CardBody>
            </Card>
          </div>
          <div className="space-y-5 xl:col-span-2">
            <Card>
              <CardHead title="Perhitungan" sub="Snapshot saat transaksi dibuat — tidak berubah bila fasilitas diamandemen (AM-8)" />
              <CardBody className="pb-0">
                <dl className="grid grid-cols-2 gap-y-2 text-[13.5px]">
                  <dt className="text-muted">Benchmark</dt><dd className="text-right">{x.benchmark_type ? BENCHMARK_LABEL[x.benchmark_type] : "—"} {x.rate_tenor} · {pct(x.benchmark_rate)}</dd>
                  <dt className="text-muted">Rate based date</dt><dd className="text-right">{date(x.rate_based_date)}</dd>
                  <dt className="text-muted">Margin (snapshot)</dt><dd className="text-right">{pct(x.margin_rate)}</dd>
                  <dt className="text-muted">Suku bunga efektif</dt><dd className="text-right font-medium">{pct(x.effective_rate)}</dd>
                  <dt className="text-muted">Mode basis</dt><dd className="text-right">{BASE_MODE_LABEL[(x.interest_base_mode ?? "SETTLEMENT_AMOUNT") as BaseMode] ?? x.interest_base_mode}</dd>
                  <dt className="col-span-2 text-[12px] text-muted">{x.interest_base_formula}</dt>
                </dl>
              </CardBody>
              <div className="mt-4">
                {trace.length ? <CalcTape trace={trace} ccy={x.currency_code} /> : (
                  <div className="tape rounded-b-lg border border-t-0 border-line p-5 text-[12.5px] font-mono">
                    <div>Bunga {money(x.interest_base_amount)} × {pct(x.effective_rate)} × {x.days} ÷ 360 = <b>{money(x.interest_amount, 4)}</b></div>
                    <div>WHT −15% = <b>{money(x.wht_amount, 4)}</b></div>
                    <div>Total = {money(x.settlement_principal)} + bunga + WHT = <b>{money(x.total_settlement, 4)}</b></div>
                    <div className="mt-2 text-muted">Baris migrasi dari kertas kerja Excel — jejak rinci dibentuk saat input di LMS.</div>
                  </div>
                )}
              </div>
            </Card>
            <Card>
              <CardHead title="Jejak Audit" />
              <CardBody><AuditTimeline entityType="loan_transaction" entityId={txnId} limit={15} /></CardBody>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}

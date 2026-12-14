import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import Decimal from "decimal.js";
import { Download, FileText, Hourglass, Landmark, Lock, Pencil, Plus, RefreshCw, Repeat, Trash2, Upload, Wallet } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { getFacility, listTranches, listTransactions } from "@/lib/data/txn";
import { listAttachments } from "@/lib/attachments";
import { getConfig } from "@/lib/data/config";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { drawdownLabels } from "@/lib/drawdown-label";
import { DrawdownFilter, pickedDrawdowns } from "@/components/drawdown-filter";
import { loadTermSchedule, TermScheduleView } from "@/components/term-schedule";
import { BENCHMARK_LABEL, date, dateTime, FACILITY_TYPE_LABEL, fileSize, money, pct } from "@/lib/format";
import {
  Badge, Card, CardBody, CardHead, cx, Empty, Field, FieldGrid, inputCls, Label, LinkButton, Notice, PageHeader, StatCard, StatusBadge, TableWrap, Tabs,
} from "@/components/ui";
import { ActionDialog, FilterSelect, SubmitButton } from "@/components/ui/client";
import { ApprovalTimeline } from "@/components/approval-timeline";
import { AuditTimeline } from "@/components/audit-timeline";
import { WorkingPaperGrid } from "./working-paper";
import { GateForm } from "./gate-form";
import { DocumentActions, DocumentLink, FacilityHistory, historySteps, type Doc } from "./history";
import { AMENDMENT_COLS, amendmentChange, type Amendment } from "../amendment-change";
import {
  activateFacility, cancelFacility, closeFacility, rolloverAction, syncClearingAction, syncNoiAction, uploadDocument,
} from "../../actions";

export const metadata: Metadata = { title: "Detail Fasilitas" };

const TABS = ["kertas-kerja", "jadwal", "riwayat", "persetujuan"];
const RENAMED_TABS: Record<string, string> = { ringkasan: "riwayat", amandemen: "riwayat", audit: "riwayat", dokumen: "riwayat" };

const CAT_LABEL: Record<string, string> = {
  AGREEMENT: "Perjanjian", BORROWING_APPROVAL: "Borrowing Approval", BOC_APPROVAL: "BoC Approval", AMENDMENT: "Amandemen", SUPPORTING: "Pendukung",
};

export default async function FacilityDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>>;
}) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const sp = await searchParams;
  const f = await getFacility(id);
  if (!f) notFound();
  const asked = sp.tab ? RENAMED_TABS[sp.tab] ?? sp.tab : f.status === "DRAFT" ? "persetujuan" : "kertas-kerja";
  const termLoan = f.facility_type === "TERM_LOAN";
  const tab = TABS.includes(asked) && (asked !== "jadwal" || termLoan) ? asked : "kertas-kerja";
  const [tranches, allTxns, amends, gates] = await Promise.all([
    listTranches(id), listTransactions(id),
    db().from("facility_amendment").select(AMENDMENT_COLS).eq("facility_id", id).order("amendment_no"),
    db().from("facility_approval").select("*").eq("facility_id", id).order("created_at"),
  ]);
  const { data: users } = await db().from("app_user").select("id, full_name");
  const who = new Map((users ?? []).map((u) => [u.id, u.full_name]));
  const canWrite = hasPerm(s, "facility.write");
  const canTxn = hasPerm(s, "transaction.write");
  const canApprove = hasPerm(s, "facility.approve");
  const t = today();
  const base = `/intercompany/facilities/${id}`;

  let txns = allTxns;
  if (sp.type) txns = txns.filter((x) => x.txn_type === sp.type);
  if (sp.status) txns = txns.filter((x) => x.status === sp.status);
  if (sp.source) txns = txns.filter((x) => x.source_flag === sp.source);
  if (sp.from) txns = txns.filter((x) => x.disbursement_date >= sp.from!);
  if (sp.to) txns = txns.filter((x) => x.disbursement_date <= sp.to!);
  const revolving = f.facility_type === "REVOLVING";
  const picked = revolving ? pickedDrawdowns(sp.dd, tranches) : [];
  if (picked.length) txns = txns.filter((x) => x.tranche_id !== null && picked.includes(x.tranche_id));

  const facGates = (gates.data ?? []).filter((g) => !g.amendment_id);
  const gateDone = (g: string) => facGates.find((x) => x.gate_type === g && x.is_fulfilled);
  const amendments = (amends.data ?? []) as unknown as Amendment[];
  const atts = (await listAttachments([id, ...amendments.map((a) => a.id), ...allTxns.map((x) => x.id)])) as Doc[];
  const { data: logs } = await db().from("approval_log").select("*").eq("entity_type", "FACILITY").eq("entity_id", id).order("created_at");
  const steps = historySteps({ facility: f, gates: gates.data ?? [], amendments, logs: logs ?? [], docs: atts, who });
  const inSteps = new Set(steps.flatMap((x) => x.docs.map((d) => d.id)));
  const otherDocs = atts.filter((a) => !inSteps.has(a.id));
  const labels = drawdownLabels(tranches);
  const term = tab === "jadwal" ? await loadTermSchedule({ facility: f, tranches, txns: allTxns, query: sp, today: t }) : null;
  const overdue = tranches.filter((tr) => tr.status === "OPEN" && tr.last_period_end && tr.last_period_end < t);
  const historyBack = `${base}?tab=riwayat`;
  const pending = allTxns.filter((x) => x.status === "DRAFT" || x.status === "VERIFIED").length;
  const policyText = f.status === "DRAFT" ? await getConfig("AD_PAMA_POPUP_TEXT") : "";

  const tabs = [
    { key: "kertas-kerja", label: `Kertas Kerja (${allTxns.length})` },
    ...(termLoan ? [{ key: "jadwal", label: "Jadwal" }] : []),
    { key: "riwayat", label: "Info & Riwayat" },
    { key: "persetujuan", label: "Persetujuan" },
  ].map((x) => ({ ...x, href: `${base}?tab=${x.key}` }));

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Fasilitas", href: "/intercompany/facilities" }, { label: f.agreement_number }]}
        back="/intercompany/facilities"
        title={<>{f.agreement_number} <span className="font-normal text-ink-2">— {f.party_name}</span></>}
        meta={<StatusBadge status={f.status} />}
        actions={
          <>
            {f.status !== "DRAFT" && (
              <a href={`/api/export/working-paper/${id}`} className="inline-flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Download</a>
            )}
            {f.status === "DRAFT" && canWrite && (
              <>
                <LinkButton href={`${base}/edit`} variant="outline"><Pencil size={15} /> Ubah Draft</LinkButton>
                <ActionDialog trigger={<><Trash2 size={15} /> Batalkan</>} triggerVariant="danger" variant="danger" title="Batalkan draft fasilitas?"
                  description="Draft ditandai CANCELLED (soft delete) — tidak dihapus dari basis data." reason reasonLabel="Alasan" action={cancelFacility} hidden={{ id }} confirmLabel="Batalkan draft" />
                <form action={activateFacility}><input type="hidden" name="id" value={id} /><SubmitButton>Aktifkan</SubmitButton></form>
              </>
            )}
            {f.status !== "DRAFT" && <LinkButton href={`/sap/intercompany/${id}`} variant="outline">Kirim ke SAP</LinkButton>}
            {f.status === "ACTIVE" && canWrite && <LinkButton href={`${base}/amendments/new`} variant="warning"><Plus size={15} /> Amandemen</LinkButton>}
            {["ACTIVE", "EXPIRED"].includes(f.status) && canTxn && <LinkButton href={`${base}/transactions/new`}><Plus size={15} /> Transaksi Baru</LinkButton>}
            {["ACTIVE", "EXPIRED"].includes(f.status) && canApprove && (
              <ActionDialog trigger="Tutup Fasilitas" triggerVariant="outline" variant="danger" title="Tutup fasilitas?"
                description={new Decimal(f.outstanding_amount).isZero()
                  ? "Outstanding nol. Fasilitas revolving yang ditutup tidak dapat ditarik lagi."
                  : `Outstanding masih ${f.currency_code} ${money(f.outstanding_amount)} — sistem akan menolak penutupan.`}
                reason reasonRequired={false} action={closeFacility} hidden={{ id }} confirmLabel="Tutup" />
            )}
          </>
        }
      />

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard label="Plafon" value={money(f.plafond_amount, 0)} caption={`${f.currency_code} · ${FACILITY_TYPE_LABEL[f.facility_type]}`} icon={<Landmark size={20} />} tone="yellow" />
        <StatCard label="Outstanding" value={money(f.outstanding_amount, 0)} caption={pending ? `${f.open_tranches} penarikan terbuka · ${pending} transaksi belum diposting (tidak dihitung)` : `${f.open_tranches} penarikan terbuka`} icon={<Wallet size={20} />} tone="blue" />
        <StatCard label="Undrawn" value={money(f.undrawn_amount, 0)} caption={f.facility_type === "REVOLVING" ? "Plafon − outstanding" : "Plafon − total penarikan"} icon={<Hourglass size={20} />} tone="purple" />
      </div>

      <Tabs tabs={tabs} active={tab} />

      {tab === "riwayat" && (
        <div className="grid gap-5 xl:grid-cols-3">
          <div className="space-y-5 xl:col-span-2">
          <Card>
            <CardHead title="Informasi Fasilitas" />
            <CardBody>
              <FieldGrid cols={3}>
                <Field label="Jenis">{FACILITY_TYPE_LABEL[f.facility_type]}</Field>
                <Field label="Benchmark + Margin">{BENCHMARK_LABEL[f.benchmark_type]} + {pct(f.margin_rate, 2)} {f.margin_rate !== f.initial_margin_rate && <span className="text-muted">(awal {pct(f.initial_margin_rate, 2)})</span>}</Field>
                <Field label="Periode bunga">{f.interest_period_months} bulan · {f.day_count_basis}</Field>
                <Field label="Periode fasilitas">{date(f.start_date)} – {date(f.end_date)}</Field>
                <Field label="Jatuh tempo terdekat">{f.next_due_date ? date(f.next_due_date) : "—"}</Field>
                {f.notes && <Field label="Catatan" className="sm:col-span-3">{f.notes}</Field>}
              </FieldGrid>
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Rincian Amandemen" sub="Nilai lama tetap tersimpan; nilai baru berlaku untuk transaksi berikutnya (AM-8)." />
            <CardBody>
              <TableWrap>
                <table className="tbl">
                  <thead><tr><th>Ke-</th><th>Tanggal</th><th>Perubahan</th></tr></thead>
                  <tbody>
                    {amendments.map((a) => (
                      <tr key={a.id}>
                        <td className="font-semibold">{a.amendment_no}</td>
                        <td className="whitespace-nowrap">{date(a.amendment_date)}</td>
                        <td>{amendmentChange(a)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!amendments.length && <Empty title="Belum ada amandemen" />}
              </TableWrap>
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Dokumen lain" sub="Berkas yang bukan bagian satu langkah riwayat. Perjanjian yang diunggah tampil pada Perjanjian awal." />
            <CardBody>
              {canWrite && (
                <form action={uploadDocument} className="mb-5 flex flex-wrap items-end gap-3 rounded-lg border border-dashed border-line-strong p-4">
                  <input type="hidden" name="entityType" value="FACILITY" /><input type="hidden" name="entityId" value={id} /><input type="hidden" name="back" value={historyBack} />
                  <div><Label>Kategori</Label>
                    <select name="category" className={cx(inputCls, "w-auto!")}><option value="AGREEMENT">Perjanjian</option><option value="SUPPORTING">Pendukung</option></select></div>
                  <div className="min-w-[260px] flex-1"><Label>Berkas</Label><input type="file" name="file" required accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg" className={cx(inputCls, "py-1.5")} /></div>
                  <SubmitButton variant="warning"><Upload size={15} /> Unggah</SubmitButton>
                </form>
              )}
              <TableWrap>
                <table className="tbl">
                  <thead><tr><th>Berkas</th><th>Kategori</th><th>Terkait</th><th className="r">Ukuran</th><th>Diunggah</th><th /></tr></thead>
                  <tbody>
                    {otherDocs.map((a) => (
                      <tr key={a.id}>
                        <td><DocumentLink doc={a} />{!a.storage_path && <Badge className="ml-2">contoh seeder</Badge>}</td>
                        <td>{CAT_LABEL[a.category] ?? a.category}</td>
                        <td className="text-[13px]">{a.entity_type === "TRANSACTION" ? `Transaksi baris ${allTxns.find((x) => x.id === a.entity_id)?.line_no}` : "Fasilitas"}</td>
                        <td className="r">{fileSize(a.file_size)}</td>
                        <td className="text-[13px]">{dateTime(a.uploaded_at)} · {a.uploaded_by ? who.get(a.uploaded_by) : "—"}</td>
                        <td className="c"><DocumentActions doc={a} canWrite={canWrite} back={historyBack} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!otherDocs.length && <Empty title="Tidak ada dokumen lain" />}
              </TableWrap>
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Jejak Audit Fasilitas" sub="Nilai sebelum → sesudah, dicatat trigger basis data" />
            <CardBody><AuditTimeline entityType="loan_facility" entityId={id} /></CardBody>
          </Card>
          </div>
          <Card className="self-start">
            <CardHead title="Riwayat" sub="Persetujuan dan amandemen agreement ini beserta dokumennya" />
            <CardBody><FacilityHistory steps={steps} canWrite={canWrite} back={historyBack} /></CardBody>
          </Card>
        </div>
      )}

      {tab === "kertas-kerja" && overdue.length > 0 && (
        <div className="mb-5 space-y-3">
          {overdue.map((tr) => (
            <Notice key={tr.id} tone="red" title={labels.get(tr.id)}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>Outstanding {f.currency_code} {money(tr.outstanding_principal)}. Periode bunga berakhir {date(tr.last_period_end)} ({daysBetween(tr.last_period_end!, t)} hari lalu) tanpa pelunasan.</span>
                {canTxn && (
                  <ActionDialog trigger={<><Repeat size={14} /> Rollover</>} triggerSize="sm" triggerVariant="warning" title={`Rollover ${labels.get(tr.id)}?`}
                    description={<>Periode bunga berakhir {date(tr.last_period_end)} tanpa pelunasan. Sistem membuat baris <b>ROLLOVER</b> berstatus DRAFT:
                      pokok {money(tr.outstanding_principal)} dibungakan kembali untuk periode berikutnya. <b>Tidak ada penalti</b> — sesuai kebijakan PAMA.</>}
                    action={rolloverAction} hidden={{ facilityId: id, trancheId: tr.id }} confirmLabel="Buat baris rollover" />
                )}
              </div>
            </Notice>
          ))}
        </div>
      )}

      {tab === "kertas-kerja" && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Suspense>
              <FilterSelect name="type" label="Jenis" options={["DRAWDOWN", "SETTLEMENT", "INTEREST", "ROLLOVER", "REVERSAL"].map((v) => ({ value: v, label: v }))} />
              <FilterSelect name="status" label="Status" options={["DRAFT", "VERIFIED", "POSTED", "REVERSED"].map((v) => ({ value: v, label: v }))} />
              <FilterSelect name="source" label="Sumber" options={[{ value: "AUTO_PAMAFIX", label: "PamaFix PTP" }, { value: "AUTO_SAP", label: "SAP" }, { value: "MANUAL", label: "Manual" }, { value: "MIGRATION", label: "Migrasi" }, { value: "SYSTEM", label: "Sistem" }]} />
            </Suspense>
            <form className="flex flex-wrap items-center gap-2 text-[13.5px] text-ink-2" action={base}>
              <input type="hidden" name="tab" value="kertas-kerja" />
              {revolving && (["type", "status", "source"] as const).map((k) => sp[k] ? <input key={k} type="hidden" name={k} value={sp[k]} /> : null)}
              {picked.length > 0 && <input type="hidden" name="dd" value={picked.join(",")} />}
              Periode <input type="date" name="from" defaultValue={sp.from} className={cx(inputCls, "w-auto!")} /> – <input type="date" name="to" defaultValue={sp.to} className={cx(inputCls, "w-auto!")} />
              <button className="h-8 rounded-lg border border-line-strong px-3 hover:bg-canvas">Terapkan</button>
            </form>
            {canTxn && f.status === "ACTIVE" && (
              <div className="ml-auto flex gap-2">
                <form action={syncNoiAction}><input type="hidden" name="back" value={`${base}?tab=kertas-kerja`} /><SubmitButton size="sm" variant="outline"><RefreshCw size={14} /> Tarik NOI</SubmitButton></form>
                <form action={syncClearingAction}><input type="hidden" name="back" value={`${base}?tab=kertas-kerja`} /><SubmitButton size="sm" variant="outline"><RefreshCw size={14} /> Tarik Clearing SAP</SubmitButton></form>
              </div>
            )}
          </div>
          {revolving && <DrawdownFilter tranches={tranches} labels={labels} picked={picked} base={base} query={sp} />}
          <WorkingPaperGrid facilityId={id} txns={txns} ccy={f.currency_code} drawdowns={revolving ? labels : undefined} />
          <p className="mt-3 text-[12.5px] text-muted">
            Sel abu miring = dihitung sistem. Total dihitung dari record (bukan rentang sel). Baris kuning = belum diposting (tidak memengaruhi posisi).
            Transaksi terposting tidak dapat diubah — koreksi lewat reversal.
          </p>
        </Card>
      )}

      {term && (
        <Card className="p-5">
          <TermScheduleView view={term} base={base} labels={labels} ccy={f.currency_code} benchmark={f.benchmark_type} endDate={f.end_date} />
        </Card>
      )}

      {tab === "persetujuan" && (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card>
            <CardHead title="Gate Persetujuan" sub="Bukti persetujuan di luar sistem — bukan workflow approval" />
            <CardBody className="space-y-4">
              {(["BORROWING", "BOC"] as const).map((g, i) => {
                const done = gateDone(g);
                const locked = g === "BOC" && !gateDone("BORROWING");
                const gAtts = atts.filter((a) => a.entity_id === id && a.category === (g === "BOC" ? "BOC_APPROVAL" : "BORROWING_APPROVAL"));
                return (
                  <div key={g} className={cx("rounded-xl border p-4", done ? "border-pama-green-100 bg-pama-green-50/40" : "border-line")}>
                    <div className="flex items-center justify-between">
                      <div className="font-semibold">Langkah {i + 1} — {g === "BOC" ? "BoC Approval" : "Borrowing Approval"}</div>
                      {done ? <Badge tone="green">✅ Terpenuhi</Badge> : locked ? <Badge><Lock size={12} /> Terkunci</Badge> : <Badge tone="yellow">⏳ Belum</Badge>}
                    </div>
                    {done && (
                      <div className="mt-2 text-[13.5px] text-ink-2">
                        Dicentang oleh <b>{done.fulfilled_by ? who.get(done.fulfilled_by) : "—"}</b> · {dateTime(done.fulfilled_at)}
                        {g === "BOC" && done.policy_ack && <span className="block">Dialog kebijakan AD PAMA telah ditampilkan & diakui.</span>}
                        {done.notes && <span className="block">Catatan: {done.notes}</span>}
                      </div>
                    )}
                    {gAtts.length > 0 && (
                      <ul className="mt-2 space-y-1 text-[13px]">
                        {gAtts.map((a) => <li key={a.id}><a className="text-pama-blue hover:underline" href={`/api/attachments/${a.id}`}><FileText size={13} className="mr-1 inline" />{a.file_name}</a> {a.is_locked && <Lock size={12} className="inline text-muted" />}</li>)}
                      </ul>
                    )}
                    {!done && !locked && f.status === "DRAFT" && canWrite && (
                      <div className="mt-3"><GateForm facilityId={id} gate={g} policyText={g === "BOC" ? policyText : ""} /></div>
                    )}
                    {locked && <p className="mt-2 text-[13px] text-muted">Selesaikan Borrowing Approval lebih dulu.</p>}
                  </div>
                );
              })}
              {(gates.data ?? []).some((g) => g.amendment_id) && (
                <p className="text-[13px] text-muted">{(gates.data ?? []).filter((g) => g.amendment_id).length / 2} amandemen tenor/amount juga melewati kedua gate — lihat log di samping.</p>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Log Persetujuan & Status" sub="Siapa, kapan, catatan, status" />
            <CardBody><ApprovalTimeline entityType="FACILITY" entityId={id} /></CardBody>
          </Card>
        </div>
      )}

      {f.status === "DRAFT" && tab !== "persetujuan" && (
        <div className="mt-5"><Notice tone="yellow">Fasilitas masih DRAFT. Lengkapi gate & dokumen perjanjian di tab Persetujuan dan Info &amp; Riwayat, lalu Aktifkan.</Notice></div>
      )}
    </>
  );
}

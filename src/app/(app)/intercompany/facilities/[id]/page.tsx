import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import Decimal from "decimal.js";
import { Download, FileText, Gauge, Hourglass, Landmark, Lock, Pencil, Plus, RefreshCw, Repeat, Trash2, Upload, Wallet } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { getFacility, listTranches, listTransactions } from "@/lib/data/txn";
import { listAttachments } from "@/lib/attachments";
import { getConfig } from "@/lib/data/config";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { BENCHMARK_LABEL, date, dateTime, FACILITY_TYPE_LABEL, fileSize, money, pct } from "@/lib/format";
import {
  Badge, Card, CardBody, CardHead, cx, Empty, Field, FieldGrid, inputCls, Label, LinkButton, Notice, PageHeader, StatCard, StatusBadge, TableWrap, Tabs,
} from "@/components/ui";
import { ActionDialog, FilterSelect, SubmitButton } from "@/components/ui/client";
import { ApprovalTimeline } from "@/components/approval-timeline";
import { AuditTimeline } from "@/components/audit-timeline";
import { WorkingPaperGrid } from "./working-paper";
import { GateForm } from "./gate-form";
import {
  activateFacility, cancelFacility, closeFacility, deleteAttachment, rolloverAction, syncClearingAction, syncNoiAction, uploadDocument,
} from "../../actions";

export const metadata: Metadata = { title: "Detail Fasilitas" };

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
  const tab = sp.tab ?? (f.status === "DRAFT" ? "persetujuan" : "ringkasan");
  const [tranches, allTxns, amends, gates] = await Promise.all([
    listTranches(id), listTransactions(id),
    db().from("facility_amendment").select("*, old_plafond_amount::text, new_plafond_amount::text, old_margin_rate::text, new_margin_rate::text").eq("facility_id", id).order("amendment_no"),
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
  if (sp.tranche) txns = txns.filter((x) => x.tranche_id === sp.tranche);
  if (sp.source) txns = txns.filter((x) => x.source_flag === sp.source);
  if (sp.from) txns = txns.filter((x) => x.disbursement_date >= sp.from!);
  if (sp.to) txns = txns.filter((x) => x.disbursement_date <= sp.to!);

  const facGates = (gates.data ?? []).filter((g) => !g.amendment_id);
  const gateDone = (g: string) => facGates.find((x) => x.gate_type === g && x.is_fulfilled);
  const amendIds = (amends.data ?? []).map((a) => a.id);
  const atts = await listAttachments([id, ...amendIds, ...allTxns.map((x) => x.id)]);
  const pending = allTxns.filter((x) => x.status === "DRAFT" || x.status === "VERIFIED").length;
  const policyText = f.status === "DRAFT" ? await getConfig("AD_PAMA_POPUP_TEXT") : "";

  const tabs = [
    { key: "ringkasan", label: "Ringkasan" },
    { key: "kertas-kerja", label: `Kertas Kerja (${allTxns.length})` },
    { key: "tranche", label: `Tranche (${tranches.length})` },
    { key: "amandemen", label: `Amandemen (${amends.data?.length ?? 0})` },
    { key: "persetujuan", label: "Persetujuan" },
    { key: "dokumen", label: `Dokumen (${atts.length})` },
    { key: "audit", label: "Jejak Audit" },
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
              <a href={`/api/export/working-paper/${id}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Download</a>
            )}
            {f.status === "DRAFT" && canWrite && (
              <>
                <LinkButton href={`${base}/edit`} variant="outline"><Pencil size={15} /> Ubah Draft</LinkButton>
                <ActionDialog trigger={<><Trash2 size={15} /> Batalkan</>} triggerVariant="danger" variant="danger" title="Batalkan draft fasilitas?"
                  description="Draft ditandai CANCELLED (soft delete) — tidak dihapus dari basis data." reason reasonLabel="Alasan" action={cancelFacility} hidden={{ id }} confirmLabel="Batalkan draft" />
                <form action={activateFacility}><input type="hidden" name="id" value={id} /><SubmitButton>Aktifkan</SubmitButton></form>
              </>
            )}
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

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Plafon" value={money(f.plafond_amount, 0)} caption={`${f.currency_code} · ${FACILITY_TYPE_LABEL[f.facility_type]}`} icon={<Landmark size={20} />} tone="yellow" />
        <StatCard label="Outstanding" value={money(f.outstanding_amount, 0)} caption={`${f.open_tranches} tranche terbuka`} icon={<Wallet size={20} />} tone="blue" />
        <StatCard label="Undrawn" value={money(f.undrawn_amount, 0)} caption={f.facility_type === "REVOLVING" ? "Plafon − outstanding" : "Plafon − total penarikan"} icon={<Hourglass size={20} />} tone="purple" />
        <StatCard label="Utilisasi" value={`${Number(f.utilization_pct).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`} caption={pending ? `${pending} transaksi belum diposting (tidak dihitung)` : "Hanya transaksi terposting"} icon={<Gauge size={20} />} tone="green" />
      </div>

      <Tabs tabs={tabs} active={tab} />

      {tab === "ringkasan" && (
        <div className="grid gap-5 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHead title="Informasi Fasilitas" />
            <CardBody>
              <FieldGrid cols={3}>
                <Field label="Related Party"><Link href={`/master/related-parties/${f.related_party_id}`} className="text-pama-blue hover:underline">{f.party_name}</Link></Field>
                <Field label="Nomor SAP"><span className="font-mono">{f.sap_party_number}</span></Field>
                <Field label="Jenis">{FACILITY_TYPE_LABEL[f.facility_type]}</Field>
                <Field label="Benchmark">{BENCHMARK_LABEL[f.benchmark_type]}</Field>
                <Field label="Margin berjalan">{pct(f.margin_rate, 2)} {f.margin_rate !== f.initial_margin_rate && <span className="text-muted">(awal {pct(f.initial_margin_rate, 2)})</span>}</Field>
                <Field label="Periode bunga">{f.interest_period_months} bulan · {f.day_count_basis}</Field>
                <Field label="Periode fasilitas">{date(f.start_date)} – {date(f.end_date)}</Field>
                <Field label="Sisa umur">{f.days_to_expiry >= 0 ? `${f.days_to_expiry} hari` : <Badge tone="red">Lewat {-f.days_to_expiry} hari</Badge>}</Field>
                <Field label="Amandemen ke-">{f.current_amendment_no}</Field>
                <Field label="Jatuh tempo terdekat">{f.next_due_date ? date(f.next_due_date) : "—"}</Field>
                <Field label="Total penarikan">{money(f.total_drawn_amount)}</Field>
                <Field label="Dibuat">{dateTime(f.created_at)} · {f.created_by ? who.get(f.created_by) : "—"}</Field>
                {f.notes && <Field label="Catatan" className="sm:col-span-3">{f.notes}</Field>}
              </FieldGrid>
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Riwayat Amandemen" />
            <CardBody>
              <ol className="relative space-y-4 border-l-2 border-pama-blue-100 pl-5 text-[14px]">
                <li className="relative"><span className="absolute -left-[27px] top-1 size-3 rounded-full bg-pama-blue" />
                  <b>Perjanjian awal</b> <span className="text-muted">{date(f.start_date)}</span>
                  <div className="text-[13px] text-ink-2">Plafon {money(f.initial_plafond_amount, 0)} · margin {pct(f.initial_margin_rate, 2)} · s.d. {date(f.initial_end_date)}</div>
                </li>
                {(amends.data ?? []).map((a) => (
                  <li key={a.id} className="relative"><span className="absolute -left-[27px] top-1 size-3 rounded-full bg-pama-yellow" />
                    <b>Amandemen {a.amendment_no}</b> <span className="text-muted">{date(a.amendment_date)}</span>
                    <div className="text-[13px] text-ink-2">
                      {a.amendment_type === "MARGIN_RATE" && <>Margin {pct(a.old_margin_rate, 2)} → {pct(a.new_margin_rate, 2)}</>}
                      {a.amendment_type === "AMOUNT" && <>Plafon {money(a.old_plafond_amount, 0)} → {money(a.new_plafond_amount, 0)}</>}
                      {a.amendment_type === "TENOR" && <>Akhir {date(a.old_end_date)} → {date(a.new_end_date)}</>}
                      {a.amendment_type === "BENCHMARK" && <>Benchmark {BENCHMARK_LABEL[a.old_benchmark_type]} → {BENCHMARK_LABEL[a.new_benchmark_type]}</>}
                      {a.amendment_type === "OTHER" && <>{a.narrative}</>}
                    </div>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>
      )}

      {tab === "kertas-kerja" && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Suspense>
              <FilterSelect name="type" label="Jenis" options={["DRAWDOWN", "SETTLEMENT", "INTEREST", "ROLLOVER", "REVERSAL"].map((v) => ({ value: v, label: v }))} />
              <FilterSelect name="tranche" label="Tranche" options={tranches.map((x) => ({ value: x.id, label: `#${x.tranche_no} — sisa ${money(x.outstanding_principal, 0)}` }))} />
              <FilterSelect name="status" label="Status" options={["DRAFT", "VERIFIED", "POSTED", "REVERSED"].map((v) => ({ value: v, label: v }))} />
              <FilterSelect name="source" label="Sumber" options={[{ value: "AUTO_PAMAFIX", label: "PamaFix PTP" }, { value: "AUTO_SAP", label: "SAP" }, { value: "MANUAL", label: "Manual" }, { value: "MIGRATION", label: "Migrasi" }, { value: "SYSTEM", label: "Sistem" }]} />
            </Suspense>
            <form className="flex items-center gap-2 text-[13.5px] text-ink-2" action={base}>
              <input type="hidden" name="tab" value="kertas-kerja" />
              Periode <input type="date" name="from" defaultValue={sp.from} className={cx(inputCls, "w-auto")} /> – <input type="date" name="to" defaultValue={sp.to} className={cx(inputCls, "w-auto")} />
              <button className="h-10 rounded-lg border border-line-strong px-3 hover:bg-canvas">Terapkan</button>
            </form>
            {canTxn && f.status === "ACTIVE" && (
              <div className="ml-auto flex gap-2">
                <form action={syncNoiAction}><input type="hidden" name="back" value={`${base}?tab=kertas-kerja`} /><SubmitButton size="sm" variant="outline"><RefreshCw size={14} /> Tarik NOI</SubmitButton></form>
                <form action={syncClearingAction}><input type="hidden" name="back" value={`${base}?tab=kertas-kerja`} /><SubmitButton size="sm" variant="outline"><RefreshCw size={14} /> Tarik Clearing SAP</SubmitButton></form>
              </div>
            )}
          </div>
          <WorkingPaperGrid facilityId={id} txns={txns} tranches={tranches} ccy={f.currency_code} />
          <p className="mt-3 text-[12.5px] text-muted">
            Sel abu miring = dihitung sistem. Total dihitung dari record (bukan rentang sel). Baris kuning = belum diposting (tidak memengaruhi posisi).
            Transaksi terposting tidak dapat diubah — koreksi lewat reversal.
          </p>
        </Card>
      )}

      {tab === "tranche" && (
        <Card>
          <CardHead title="Tranche" sub="Setiap penarikan membuka satu tranche; periode baru memakai margin dan benchmark yang berlaku pada tanggal awalnya." />
          <CardBody>
            <TableWrap>
              <table className="tbl">
                <thead><tr><th>Tranche</th><th>Pencairan</th><th className="r">Drawdown</th><th className="r">Dilunasi</th><th className="r">Outstanding</th><th>Benchmark + Margin saat dibuka</th><th>Periode terakhir</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {tranches.map((tr) => {
                    const overdue = tr.status === "OPEN" && tr.last_period_end && tr.last_period_end < t;
                    return (
                      <tr key={tr.id}>
                        <td className="font-semibold">#{tr.tranche_no}</td>
                        <td>{date(tr.disbursement_date)}</td>
                        <td className="r">{money(tr.drawdown_amount)}</td>
                        <td className="r">{money(tr.settled_principal)}</td>
                        <td className="r font-semibold">{money(tr.outstanding_principal)}</td>
                        <td>{BENCHMARK_LABEL[tr.benchmark_type]} + {pct(tr.margin_rate, 2)} <span className="text-muted">(amd. {tr.amendment_no})</span></td>
                        <td>{tr.last_period_start ? `${date(tr.last_period_start)} – ${date(tr.last_period_end)}` : "—"}
                          {overdue && <Badge tone="red" className="ml-1">Overdue {daysBetween(tr.last_period_end!, t)} hari</Badge>}</td>
                        <td><StatusBadge status={tr.status} /></td>
                        <td>
                          {overdue && canTxn && (
                            <ActionDialog trigger={<><Repeat size={14} /> Rollover</>} triggerSize="sm" triggerVariant="warning" title={`Rollover tranche #${tr.tranche_no}?`}
                              description={<>Periode bunga berakhir {date(tr.last_period_end)} tanpa pelunasan. Sistem membuat baris <b>ROLLOVER</b> berstatus DRAFT:
                                pokok {money(tr.outstanding_principal)} dibungakan kembali untuk periode berikutnya. <b>Tidak ada penalti</b> — sesuai kebijakan PAMA.</>}
                              action={rolloverAction} hidden={{ facilityId: id, trancheId: tr.id }} confirmLabel="Buat baris rollover" />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!tranches.length && <Empty title="Belum ada tranche">Tranche terbentuk saat drawdown diposting.</Empty>}
            </TableWrap>
          </CardBody>
        </Card>
      )}

      {tab === "amandemen" && (
        <Card>
          <CardHead title="Riwayat Amandemen" sub="Nilai lama tetap tersimpan; nilai baru berlaku untuk transaksi berikutnya (AM-8)."
            right={f.status === "ACTIVE" && canWrite && <LinkButton href={`${base}/amendments/new`} variant="warning" size="sm"><Plus size={14} /> Amandemen</LinkButton>} />
          <CardBody>
            <TableWrap>
              <table className="tbl">
                <thead><tr><th>Ke-</th><th>Jenis</th><th>Tanggal</th><th>Berlaku</th><th>Nilai lama → baru</th><th>Narasi</th><th>Dicatat oleh</th></tr></thead>
                <tbody>
                  {(amends.data ?? []).map((a) => (
                    <tr key={a.id}>
                      <td className="font-semibold">{a.amendment_no}</td>
                      <td><Badge tone={["TENOR", "AMOUNT"].includes(a.amendment_type) ? "purple" : "blue"}>{a.amendment_type}</Badge></td>
                      <td>{date(a.amendment_date)}</td><td>{date(a.effective_from)}</td>
                      <td className="whitespace-nowrap">
                        {a.amendment_type === "MARGIN_RATE" && `${pct(a.old_margin_rate, 2)} → ${pct(a.new_margin_rate, 2)}`}
                        {a.amendment_type === "AMOUNT" && `${money(a.old_plafond_amount, 0)} → ${money(a.new_plafond_amount, 0)}`}
                        {a.amendment_type === "TENOR" && `${date(a.old_end_date)} → ${date(a.new_end_date)}`}
                        {a.amendment_type === "BENCHMARK" && `${BENCHMARK_LABEL[a.old_benchmark_type]} → ${BENCHMARK_LABEL[a.new_benchmark_type]}`}
                        {a.amendment_type === "OTHER" && "—"}
                      </td>
                      <td className="max-w-[360px] text-[13px]">{a.narrative}</td>
                      <td>{a.created_by ? who.get(a.created_by) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!(amends.data ?? []).length && <Empty title="Belum ada amandemen" />}
            </TableWrap>
          </CardBody>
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
                  <div key={g} className={cx("rounded-xl border p-4", done ? "border-[#bfe5cb] bg-pama-green-50/40" : "border-line")}>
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

      {tab === "dokumen" && (
        <Card>
          <CardHead title="Dokumen" sub="Perjanjian, persetujuan, amandemen, dan lampiran transaksi. Lampiran persetujuan terkunci setelah fasilitas aktif." />
          <CardBody>
            {canWrite && (
              <form action={uploadDocument} className="mb-5 flex flex-wrap items-end gap-3 rounded-lg border border-dashed border-line-strong p-4">
                <input type="hidden" name="entityType" value="FACILITY" /><input type="hidden" name="entityId" value={id} /><input type="hidden" name="back" value={`${base}?tab=dokumen`} />
                <div><Label>Kategori</Label>
                  <select name="category" className={cx(inputCls, "w-auto")}><option value="AGREEMENT">Perjanjian</option><option value="SUPPORTING">Pendukung</option></select></div>
                <div className="min-w-[260px] flex-1"><Label>Berkas</Label><input type="file" name="file" required accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg" className={cx(inputCls, "py-1.5")} /></div>
                <SubmitButton variant="warning"><Upload size={15} /> Unggah</SubmitButton>
              </form>
            )}
            <TableWrap>
              <table className="tbl">
                <thead><tr><th>Berkas</th><th>Kategori</th><th>Terkait</th><th className="r">Ukuran</th><th>Diunggah</th><th /></tr></thead>
                <tbody>
                  {atts.map((a) => (
                    <tr key={a.id}>
                      <td><a href={`/api/attachments/${a.id}`} className="text-pama-blue hover:underline"><FileText size={14} className="mr-1 inline" />{a.file_name}</a>
                        {!a.storage_path && <Badge className="ml-2">contoh seeder</Badge>}</td>
                      <td>{CAT_LABEL[a.category] ?? a.category}</td>
                      <td className="text-[13px]">{a.entity_type === "TRANSACTION" ? `Transaksi baris ${allTxns.find((x) => x.id === a.entity_id)?.line_no}` : a.entity_type === "AMENDMENT" ? `Amandemen ${amends.data?.find((x) => x.id === a.entity_id)?.amendment_no}` : "Fasilitas"}</td>
                      <td className="r">{fileSize(a.file_size)}</td>
                      <td className="text-[13px]">{dateTime(a.uploaded_at)} · {a.uploaded_by ? who.get(a.uploaded_by) : "—"}</td>
                      <td className="c">
                        {a.is_locked ? <Lock size={14} className="text-muted" aria-label="Terkunci" /> : canWrite && (
                          <ActionDialog trigger={<Trash2 size={14} />} triggerVariant="ghost" triggerSize="sm" variant="danger" title="Hapus lampiran?"
                            description={a.file_name} action={deleteAttachment} hidden={{ id: a.id, back: `${base}?tab=dokumen` }} confirmLabel="Hapus" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!atts.length && <Empty title="Belum ada dokumen" />}
            </TableWrap>
          </CardBody>
        </Card>
      )}

      {tab === "audit" && (
        <Card>
          <CardHead title="Jejak Audit Fasilitas" sub="Nilai sebelum → sesudah, dicatat trigger basis data" />
          <CardBody><AuditTimeline entityType="loan_facility" entityId={id} /></CardBody>
        </Card>
      )}

      {f.status === "DRAFT" && tab !== "persetujuan" && (
        <div className="mt-5"><Notice tone="yellow">Fasilitas masih DRAFT. Lengkapi gate & dokumen perjanjian di tab Persetujuan/Dokumen, lalu Aktifkan.</Notice></div>
      )}
    </>
  );
}

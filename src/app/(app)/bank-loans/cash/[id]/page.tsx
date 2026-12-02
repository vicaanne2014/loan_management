import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Pencil, Percent, Undo2 } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { listDocuments } from "@/lib/draft-documents";
import { date, money, pct } from "@/lib/format";
import {
  Badge, Card, CardBody, CardHead, cx, Field, FieldGrid, inputCls, Label, LinkButton, Notice, PageHeader, StatusBadge, TableWrap,
} from "@/components/ui";
import { ActionDialog, SubmitButton } from "@/components/ui/client";
import { DocumentsCard } from "../../documents-card";
import { confirmCashFacility, discardCashDraft, recordCashEvent, removeCashDocument, reverseCashEvent, uploadCashDocument } from "../actions";
import { loadDetail } from "../store";

export const metadata: Metadata = { title: "Detail Bank Loan Tunai" };

const TYPE_LABEL: Record<string, string> = {
  DRAWDOWN: "Drawdown", ROLLOVER: "Rollover", RATE: "Rate periode", REPAYMENT: "Pelunasan", INTEREST_PAYMENT: "Bayar bunga", REVERSAL: "Koreksi",
};
const PERIOD_STATUS: Record<string, [string, "blue" | "yellow" | "gray" | "green"]> = {
  WAITING_RATE: ["Menunggu rate", "yellow"], ACTIVE: ["Berjalan", "blue"], MATURED: ["Jatuh tempo", "yellow"], PAID: ["Lunas", "green"],
};
const money4 = (v: string | null) => (v === null ? "—" : money(v));
const FIELD_LABEL: Record<string, string> = { PLAFOND: "Plafon", END_DATE: "Tanggal akhir", MARGIN_1M: "Margin 1M", MARGIN_3M: "Margin 3M", MARGIN_6M: "Margin 6M" };
const showChange = (field: string, v: string | null) => {
  if (v === null) return "—";
  if (field === "PLAFOND") return money(v);
  if (field === "END_DATE") return date(v);
  return pct(v, 4);
};

function Drawdowns({ name, choices }: { name: string; choices: { id: string; label: string }[] }) {
  return (
    <div><Label required>Drawdown</Label><select name={name} className={inputCls}>{choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
  );
}

function Hidden({ type, base }: { type: string; base: Record<string, string> }) {
  return <>{Object.entries({ ...base, type }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>;
}

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="rounded-lg border border-line bg-white p-4"><summary className="cursor-pointer text-[14.5px] font-medium">{title}</summary><div className="mt-4">{children}</div></details>
  );
}

export default async function CashFacilityDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const d = await loadDetail(id, today());
  if (!d) notFound();
  const can = hasPerm(s, "facility.write");
  const documents = await listDocuments("BANK_CASH_FACILITY", id);
  const seen = (d.row as { updated_at?: string | null }).updated_at ?? "";
  const drawdowns = d.replay.drawdowns;
  const choices = drawdowns.map((x) => ({ id: x.id, label: `${date(x.periods[0]?.start ?? "")} · ${money(x.principal, 0)} · ${x.tenor}${x.repaidOn ? " · lunas" : ""}` }));
  const hidden = { facility_id: id, seen: String(d.lastSeq) };

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Tunai", href: "/bank-loans/cash" }, { label: d.agreementNumber }]} back="/bank-loans/cash"
        title={<>{d.agreementNumber} <span className="font-normal text-ink-2">— {d.bank}</span></>} meta={<StatusBadge status={d.status} />}
        actions={
          <>
            {can && d.status === "DRAFT" && (
              <>
                <LinkButton href={`/bank-loans/cash/${id}/edit`} variant="outline"><Pencil size={16} /> Ubah</LinkButton>
                <ActionDialog trigger={<>Buang draf</>} triggerVariant="outline" variant="danger" title="Buang draf ini?" action={discardCashDraft} hidden={{ id, seen }} confirmLabel="Buang draf"
                  description="Draf dibatalkan dan tidak tampil lagi di daftar maupun laporan. Nomor perjanjiannya bisa dipakai lagi. Tindakan ini tidak bisa diurungkan." />
              </>
            )}
            {hasPerm(s, "facility.write") && d.canAmend && <LinkButton href={`/bank-loans/cash/${id}/amend`} variant="outline"><Pencil size={16} /> Amandemen</LinkButton>}
            <LinkButton href={`/bank-loans/cash/${id}/fee`} variant="outline"><Percent size={16} /> Commitment fee</LinkButton>
          </>
        }
      />
      {d.ended && <div className="mb-5"><Notice tone="yellow">Periode fasilitas berakhir {date(d.end)}. Transaksi tetap bisa dicatat, tetapi periksa perpanjangan fasilitas.</Notice></div>}
      {d.status === "DRAFT" && (
        <div className="mb-5">
          <Notice tone="yellow" title="Fasilitas masih DRAFT">
            Belum menerima transaksi. Unggah dokumen Borrowing dan BOC pada kartu Lampiran, lalu centang kedua persetujuan untuk mengaktifkan.
            {can && (
              <form action={confirmCashFacility} className="mt-3 flex flex-wrap items-center gap-4 text-[14px]">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="seen" value={seen} />
                <label className="flex items-center gap-2"><input type="checkbox" name="borrowing_ok" /> Borrowing Approval</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="boc_ok" /> BOC Approval</label>
                <SubmitButton size="sm">Konfirmasi</SubmitButton>
              </form>
            )}
          </Notice>
        </div>
      )}
      <Card>
        <CardHead title="Ringkasan" sub={`Per ${date(today())}`} />
        <CardBody>
          <FieldGrid cols={4}>
            <Field label="Plafon">{d.currency} {money(d.plafond)}</Field>
            <Field label="Outstanding"><b>{money(d.outstanding)}</b></Field>
            <Field label="Undrawn">{money(d.undrawn)}</Field>
            <Field label="Utilisasi">{money(d.utilizationPct)}%</Field>
            <Field label="Jenis">{d.facilityType === "TERM_LOAN" ? "Term Loan" : "Revolving"}</Field>
            <Field label="Periode">{date(d.start)} – {date(d.end)}</Field>
            <Field label="Margin">{Object.entries(d.margins).map(([t, m]) => `${t} ${pct(m, 4)}`).join(" · ")}</Field>
            <Field label="Bunga terhutang">{d.replay.interestOwedIncomplete ? <Badge tone="yellow">Belum lengkap, ada periode menunggu rate</Badge> : <b>{money(d.replay.interestOwed)}</b>}</Field>
          </FieldGrid>
        </CardBody>
      </Card>

      <DocumentsCard facilityId={id} documents={documents} editable={can && d.status === "DRAFT"} upload={uploadCashDocument} remove={removeCashDocument} />

      <Card className="mt-5">
        <CardHead title="Versi fasilitas" sub="Syarat berlaku sejak tanggal berlakunya. Transaksi lama tidak dihitung ulang." />
        <CardBody>
          <TableWrap>
            <table className="tbl">
              <thead><tr><th>Versi</th><th>Berlaku</th><th>Perubahan</th><th>Persetujuan</th></tr></thead>
              <tbody>
                <tr>
                  <td>0 (awal)</td><td>{date(d.start)}</td>
                  <td className="text-[13px]">Plafon {money(d.baseTerms.plafond)} · akhir {date(d.baseTerms.end)} · margin {Object.entries(d.baseTerms.margins).map(([t, m]) => `${t} ${pct(m, 4)}`).join(" · ")}</td>
                  <td>—</td>
                </tr>
                {d.versions.map((v) => (
                  <tr key={v.no}>
                    <td>{v.no}</td><td>{date(v.effectiveFrom)}</td>
                    <td className="text-[13px]">{v.changes.map((c) => <div key={c.field}>{FIELD_LABEL[c.field]}: {showChange(c.field, c.from)} → <b>{showChange(c.field, c.to)}</b></div>)}{v.notes && <div className="text-muted">{v.notes}</div>}</td>
                    <td>{v.borrowingOk && v.bocOk ? <Badge tone="green">Borrowing + BOC</Badge> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </CardBody>
      </Card>

      {drawdowns.map((x) => (
        <Card key={x.id} className="mt-5">
          <CardHead title={`Drawdown ${date(x.periods[0]?.start ?? "")}`} sub={`${d.currency} ${money(x.principal)} · tenor ${x.tenor}${x.repaidOn ? ` · lunas ${date(x.repaidOn)}` : ""}`} />
          <CardBody>
            <TableWrap>
              <table className="tbl">
                <thead><tr><th>Periode</th><th className="r">Rate acuan</th><th className="r">Rate efektif</th><th className="r">Hari</th><th className="r">Bunga</th><th>Status</th><th>Bunga dibayar</th><th className="r">Terhutang</th></tr></thead>
                <tbody>
                  {x.periods.map((p) => {
                    const [label, tone] = PERIOD_STATUS[p.status] ?? [p.status, "gray" as const];
                    return (
                      <tr key={p.start}>
                        <td className="text-[13px]">{date(p.start)} – {date(p.end)}{p.warnings.map((w) => <div key={w} className="text-pama-yellow-600">{w}</div>)}</td>
                        <td className="r">{p.benchmarkRate === null ? "—" : pct(p.benchmarkRate, 4)}</td>
                        <td className="r">{p.interest === null ? "—" : pct(p.effectiveRate, 4)}</td>
                        <td className="r">{p.days}</td>
                        <td className="r">{money4(p.interest)}</td>
                        <td><Badge tone={tone}>{label}</Badge>{p.automatic && <Badge tone="gray" className="ml-1">Otomatis</Badge>}</td>
                        <td>{p.interestPaidOn ? date(p.interestPaidOn) : "—"}</td>
                        <td className="r">{p.owes ? money4(p.interestOwed) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          </CardBody>
        </Card>
      ))}

      {can && d.canRecord && (
        <Card className="mt-5">
          <CardHead title="Catat transaksi" sub="Setiap transaksi diperiksa ulang oleh mesin hitung sebelum disimpan." />
          <CardBody>
            <div className="space-y-3">
              <Box title="Drawdown baru">
                <form action={recordCashEvent} className="grid gap-4 sm:grid-cols-4">
                  <Hidden type="DRAWDOWN" base={hidden} />
                  <div><Label required>Tanggal</Label><input type="date" name="date" className={inputCls} /></div>
                  <div><Label required>Jumlah</Label><input name="amount" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
                  <div><Label required>Tenor</Label><select name="tenor" className={inputCls}><option>1M</option><option>3M</option><option>6M</option></select></div>
                  <div><Label hint="% p.a., kosongkan bila belum ada">Rate acuan (%)</Label><input name="benchmark_pct" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
                  <div className="sm:col-span-4 flex justify-end"><SubmitButton>Simpan drawdown</SubmitButton></div>
                </form>
              </Box>
              {choices.length > 0 && (
                <>
                  <Box title="Rate periode">
                    <form action={recordCashEvent} className="grid gap-4 sm:grid-cols-3">
                      <Hidden type="RATE" base={hidden} />
                      <Drawdowns name="drawdown_id" choices={choices} />
                      <div><Label required>Awal periode</Label><input type="date" name="period_start" className={inputCls} /></div>
                      <div><Label required>Rate acuan (%)</Label><input name="benchmark_pct" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
                      <div className="sm:col-span-3 flex justify-end"><SubmitButton>Simpan rate</SubmitButton></div>
                    </form>
                  </Box>
                  <Box title="Rollover">
                    <form action={recordCashEvent} className="grid gap-4 sm:grid-cols-3">
                      <Hidden type="ROLLOVER" base={hidden} />
                      <Drawdowns name="drawdown_id" choices={choices} />
                      <div><Label required>Tanggal</Label><input type="date" name="date" className={inputCls} /></div>
                      <div><Label hint="kosongkan bila belum ada">Rate acuan (%)</Label><input name="benchmark_pct" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
                      <div className="sm:col-span-3 flex justify-end"><SubmitButton>Simpan rollover</SubmitButton></div>
                    </form>
                  </Box>
                  <Box title="Pelunasan pokok">
                    <form action={recordCashEvent} className="grid gap-4 sm:grid-cols-3">
                      <Hidden type="REPAYMENT" base={hidden} />
                      <Drawdowns name="drawdown_id" choices={choices} />
                      <div><Label required>Tanggal</Label><input type="date" name="date" className={inputCls} /></div>
                      <div><Label required>Jumlah pokok</Label><input name="amount" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
                      <div className="sm:col-span-3 flex justify-end"><SubmitButton>Simpan pelunasan</SubmitButton></div>
                    </form>
                  </Box>
                  <Box title="Bayar bunga periode rollover">
                    <form action={recordCashEvent} className="grid gap-4 sm:grid-cols-4">
                      <Hidden type="INTEREST_PAYMENT" base={hidden} />
                      <Drawdowns name="drawdown_id" choices={choices} />
                      <div><Label required>Awal periode</Label><input type="date" name="period_start" className={inputCls} /></div>
                      <div><Label required>Tanggal bayar</Label><input type="date" name="date" className={inputCls} /></div>
                      <div><Label required hint="harus sama dengan bunga periode">Jumlah bunga</Label><input name="amount" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
                      <div className="sm:col-span-4 flex justify-end"><SubmitButton>Simpan pembayaran</SubmitButton></div>
                    </form>
                  </Box>
                </>
              )}
            </div>
          </CardBody>
        </Card>
      )}

      <Card className="mt-5">
        <CardHead title="Riwayat transaksi" sub="Transaksi tidak pernah dihapus. Koreksi dicatat sebagai baris baru." />
        <CardBody>
          <TableWrap>
            <table className="tbl">
              <thead><tr><th>#</th><th>Tanggal</th><th>Jenis</th><th>Rincian</th><th>Status</th>{can && <th />}</tr></thead>
              <tbody>
                {d.events.map((e) => (
                  <tr key={e.id} className={cx(e.reversed && "text-muted line-through")}>
                    <td>{e.seq}</td>
                    <td>{date(e.date)}</td>
                    <td>{TYPE_LABEL[e.type] ?? e.type}</td>
                    <td className="text-[13px]">
                      {[e.amount && money(e.amount), e.tenor, e.benchmarkRate && `rate ${pct(e.benchmarkRate, 4)}`, e.periodStart && `periode ${date(e.periodStart)}`].filter(Boolean).join(" · ")}
                    </td>
                    <td>{e.reversed ? <Badge tone="gray">Dibalik</Badge> : e.type === "REVERSAL" ? <Badge tone="blue">Koreksi</Badge> : null}{e.lockedReason && <span className="text-[12px] text-muted">Bulan ditutup</span>}</td>
                    {can && (
                      <td className="text-right">
                        {e.reversible && (
                          <ActionDialog trigger={<><Undo2 size={14} /> Koreksi</>} triggerVariant="outline" triggerSize="sm" variant="danger" title="Koreksi transaksi ini?"
                            description="Transaksi tidak dihapus. Sistem mencatat baris pembalik dan menghitung ulang. Ditolak bila transaksi lain bergantung padanya; koreksi transaksi yang lebih baru dulu."
                            action={reverseCashEvent} hidden={{ ...hidden, event_id: e.id }} confirmLabel="Koreksi" />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </CardBody>
      </Card>
    </>
  );
}

import type { Metadata } from "next";
import Decimal from "decimal.js";
import { Plus } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { optional } from "@/lib/optional";
import { listAttachments } from "@/lib/attachments";
import { date, money } from "@/lib/format";
import { Card, cx, Empty, inputCls, Label, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { MigrationNotice } from "@/components/migration-notice";
import { approveLeasingAgreement, createLeasingAgreement } from "../../bank-loans/actions";

export const metadata: Metadata = { title: "Master Agreement Leasing" };

type Agreement = { id: string; agreement_number: string; currency_code: string; plafond_amount: string; start_date: string; end_date: string; status: string; lessor: { name: string } | null };
type Contract = { agreement_id: string | null; contract_number: string; financed_amount: string; leasing_installment: { principal: string; paid_date: string | null }[] };

export default async function LeasingAgreements() {
  const s = await pageGuard("facility.read");
  const can = hasPerm(s, "facility.write");
  const { ready, rows } = await optional<Agreement>(db().from("leasing_agreement").select("id, agreement_number, currency_code, plafond_amount::text, start_date, end_date, status, lessor(name)").order("agreement_number"));
  const header = { crumbs: [{ label: "Leasing", href: "/leasing" }, { label: "Master Agreement" }], title: "Master Agreement Leasing" };
  if (!ready) return <><PageHeader {...header} /><MigrationNotice what="Master agreement leasing" /></>;

  const contracts = (await optional<Contract>(db().from("leasing_contract").select("agreement_id, contract_number, financed_amount::text, leasing_installment(principal::text, paid_date)").eq("is_deleted", false))).rows;
  const { data: lessors } = await db().from("lessor").select("id, name").eq("is_deleted", false).order("name");
  const files = await listAttachments(rows.map((r) => r.id));
  const used = (id: string) => contracts.filter((c) => c.agreement_id === id).reduce(
    (total, c) => c.leasing_installment.filter((i) => i.paid_date).reduce((t, i) => t.minus(i.principal), total.plus(c.financed_amount)), new Decimal(0));

  return (
    <>
      <PageHeader {...header} actions={can && (
        <ActionDialog trigger={<><Plus size={16} /> Agreement Baru</>} title="Master agreement baru" confirmLabel="Simpan" action={createLeasingAgreement}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label required>Lembaga Leasing</Label><select name="lessor_id" required className={inputCls}>{(lessors ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
            <div><Label required>Nomor agreement</Label><input name="agreement_number" required className={inputCls} /></div>
            <div><Label required>Mata uang</Label><select name="currency_code" className={inputCls}><option>IDR</option><option>USD</option></select></div>
            <div><Label required>Plafon</Label><input name="plafond_amount" inputMode="decimal" required className={cx(inputCls, "num text-right")} /></div>
            <div><Label required>Mulai</Label><input type="date" name="start_date" required className={inputCls} /></div>
            <div><Label required>Akhir</Label><input type="date" name="end_date" required className={inputCls} /></div>
          </div>
        </ActionDialog>
      )} />
      <Card className="p-5">
        <p className="mb-4 text-[13.5px] text-ink-2">Revolving: pokok yang sudah dibayar mengisi plafon lagi. Kontrak hanya bisa dibuat di bawah agreement yang aktif.</p>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Nomor</th><th>Lembaga</th><th>Periode</th><th className="r">Plafon</th><th className="r">Terpakai</th><th className="r">Sisa plafon</th><th>Kontrak</th><th>Status</th><th>Persetujuan</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td className="font-semibold">{a.agreement_number}</td>
                  <td>{a.lessor?.name}</td>
                  <td className="whitespace-nowrap text-[13px]">{date(a.start_date)} – {date(a.end_date)}</td>
                  <td className="r whitespace-nowrap">{a.currency_code} {money(a.plafond_amount)}</td>
                  <td className="r">{money(used(a.id).toFixed(4))}</td>
                  <td className="r font-medium">{money(new Decimal(a.plafond_amount).minus(used(a.id)).toFixed(4))}</td>
                  <td className="text-[13px]">{contracts.filter((c) => c.agreement_id === a.id).map((c) => c.contract_number).join(", ") || "—"}</td>
                  <td><StatusBadge status={a.status} /></td>
                  <td>
                    {a.status === "DRAFT" && can ? (
                      <ActionDialog trigger="Setujui" triggerSize="sm" triggerVariant="outline" title={`Persetujuan ${a.agreement_number}`} confirmLabel="Aktifkan" action={approveLeasingAgreement} hidden={{ id: a.id }}>
                        <div className="space-y-2 text-[14px]">
                          <label className="flex items-center gap-2"><input type="checkbox" name="borrowing_ok" /> Borrowing Approval sudah ditandatangani</label>
                          <label className="flex items-center gap-2"><input type="checkbox" name="boc_ok" /> BOC Approval sudah ditandatangani</label>
                          <div><Label required>Dokumen persetujuan</Label><input type="file" name="file" required className={cx(inputCls, "py-1.5")} /></div>
                        </div>
                      </ActionDialog>
                    ) : files.filter((f) => f.entity_id === a.id).map((f) => <a key={f.id} href={`/api/attachments/${f.id}`} className="block text-[13px] text-pama-blue hover:underline">{f.file_name}</a>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="Belum ada master agreement" />}
        </TableWrap>
      </Card>
    </>
  );
}

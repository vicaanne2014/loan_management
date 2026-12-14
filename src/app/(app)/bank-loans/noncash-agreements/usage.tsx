import Decimal from "decimal.js";
import { Plus } from "lucide-react";
import { db } from "@/lib/supabase/server";
import { optional } from "@/lib/optional";
import { date, money } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Empty, inputCls, Label, TableWrap } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { MigrationNotice } from "@/components/migration-notice";
import { closeNonCashUsage, recordNonCashUsage } from "./usage-actions";

export type Usage = {
  id: string; agreement_id: string; instrument_no: string; beneficiary: string; amount: string;
  issue_date: string; expiry_date: string; opening_fee: string; acceptance_fee: string; closed_date: string | null;
};

export const loadUsage = () => optional<Usage>(db().from("noncash_usage").select("*, amount::text, opening_fee::text, acceptance_fee::text").order("expiry_date"));

export const usedAmount = (rows: Usage[]) => rows.filter((u) => !u.closed_date).reduce((a, u) => a.plus(u.amount), new Decimal(0));

export async function UsageCard({ agreementId, type, currency, plafond, active, can }: {
  agreementId: string; type: string; currency: string; plafond: string; active: boolean; can: boolean;
}) {
  const { ready, rows } = await loadUsage();
  if (!ready) return <div className="mt-5"><MigrationNotice what="Pencatatan pemakaian dan fee" /></div>;
  const own = rows.filter((u) => u.agreement_id === agreementId);
  const used = usedAmount(own);
  const withAcceptance = type === "SKBDN_LC";
  return (
    <Card className="mt-5">
      <CardHead title="Pemakaian fasilitas" sub={`Terpakai ${currency} ${money(used.toFixed(4))} · sisa ${money(new Decimal(plafond).minus(used).toFixed(4))}`}
        right={can && active && (
          <ActionDialog trigger={<><Plus size={16} /> Catat pemakaian</>} title="Catat instrumen" confirmLabel="Simpan" action={recordNonCashUsage} hidden={{ agreement_id: agreementId }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label required>Nomor instrumen</Label><input name="instrument_no" required className={inputCls} /></div>
              <div><Label required>Penerima / beneficiary</Label><input name="beneficiary" required className={inputCls} /></div>
              <div><Label required>Nilai ({currency})</Label><input name="amount" inputMode="decimal" required className={cx(inputCls, "num text-right")} /></div>
              <div><Label required>Terbit</Label><input type="date" name="issue_date" required className={inputCls} /></div>
              <div><Label required>Jatuh tempo</Label><input type="date" name="expiry_date" required className={inputCls} /></div>
              <div><Label>Opening fee</Label><input name="opening_fee" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>
              {withAcceptance && <div><Label>Acceptance fee</Label><input name="acceptance_fee" inputMode="decimal" className={cx(inputCls, "num text-right")} /></div>}
            </div>
          </ActionDialog>
        )} />
      <CardBody>
        <TableWrap>
          <table className="tbl">
            <thead><tr><th>Instrumen</th><th>Penerima</th><th className="r">Nilai</th><th>Terbit</th><th>Jatuh tempo</th><th className="r">Opening fee</th>{withAcceptance && <th className="r">Acceptance fee</th>}<th>Status</th></tr></thead>
            <tbody>
              {own.map((u) => (
                <tr key={u.id}>
                  <td className="font-medium">{u.instrument_no}</td><td>{u.beneficiary}</td><td className="r">{money(u.amount)}</td>
                  <td>{date(u.issue_date)}</td><td>{date(u.expiry_date)}</td><td className="r">{money(u.opening_fee)}</td>
                  {withAcceptance && <td className="r">{money(u.acceptance_fee)}</td>}
                  <td>
                    {u.closed_date ? <Badge>Selesai {date(u.closed_date)}</Badge> : <Badge tone="blue">Berjalan</Badge>}
                    {!u.closed_date && can && <ActionDialog trigger="Selesai" triggerSize="sm" triggerVariant="ghost" title={`Tandai ${u.instrument_no} selesai?`} confirmLabel="Selesai" action={closeNonCashUsage} hidden={{ id: u.id, agreement_id: agreementId }} description="Nilainya tidak lagi mengurangi plafon." />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!own.length && <Empty title="Belum ada pemakaian">{active ? "" : "Aktifkan fasilitas dulu."}</Empty>}
        </TableWrap>
      </CardBody>
    </Card>
  );
}

import { db } from "@/lib/supabase/server";
import { Badge, Card, CardBody, CardHead, inputCls, Label, TableWrap } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { updateRule } from "../../monitoring/actions";

const CATEGORIES: [string, string[]][] = [
  ["Intercompany Loan", ["R1", "R2", "R3", "R6", "R7"]],
  ["Bank Loan", ["R4", "R8"]],
  ["Leasing", ["R5"]],
];

type Rule = { code: string; name: string; lead_days_min: number; lead_days_max: number | null; is_active: boolean; notify_pama?: boolean; notify_party?: boolean };

export async function ReminderByCategory({ canWrite }: { canWrite: boolean }) {
  const { data } = await db().from("reminder_rule").select("*").order("code");
  const rules = (data ?? []) as Rule[];
  if (!rules.length) return null;
  return (
    <Card>
      <CardHead title="Pengingat per kategori" sub="Berapa hari sebelum jatuh tempo pengingat muncul" />
      <CardBody>
        <TableWrap>
          <table className="tbl">
            <thead><tr><th>Kategori</th><th>Pengingat</th><th>Hari sebelumnya</th><th>Penerima email</th><th>Status</th>{canWrite && <th className="c">Aksi</th>}</tr></thead>
            <tbody>
              {CATEGORIES.flatMap(([category, codes]) => rules.filter((r) => codes.includes(r.code)).map((r, i) => (
                <tr key={r.code}>
                  <td className="font-semibold">{i === 0 ? category : ""}</td>
                  <td>{r.name}</td>
                  <td className="num">{r.lead_days_min}{r.lead_days_max ? ` – ${r.lead_days_max}` : ""} hari</td>
                  <td>{[r.notify_pama && "PAMA", r.notify_party && "Pihak terkait"].filter(Boolean).join(", ") || "—"}</td>
                  <td>{r.is_active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                  {canWrite && (
                    <td className="c">
                      <ActionDialog trigger="Ubah" triggerSize="sm" triggerVariant="outline" title={`Ubah ${r.name}`} confirmLabel="Simpan" action={updateRule} hidden={{ code: r.code, back: "/master/configuration" }}>
                        <RuleFields rule={r} />
                      </ActionDialog>
                    </td>
                  )}
                </tr>
              )))}
            </tbody>
          </table>
        </TableWrap>
      </CardBody>
    </Card>
  );
}

function RuleFields({ rule }: { rule: Rule }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div><Label required>Minimal hari</Label><input type="number" min={0} name="lead_days_min" defaultValue={rule.lead_days_min} required className={inputCls} /></div>
      <div><Label>Maksimal hari</Label><input type="number" min={0} name="lead_days_max" defaultValue={rule.lead_days_max ?? ""} className={inputCls} /></div>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" name="is_active" defaultChecked={rule.is_active} /> Aktif</label>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" name="notify_pama" defaultChecked={rule.notify_pama} /> Kirim ke PAMA</label>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" name="notify_party" defaultChecked={rule.notify_party} /> Kirim ke pihak terkait</label>
    </div>
  );
}

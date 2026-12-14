import { db } from "@/lib/supabase/server";
import { optional } from "@/lib/optional";
import { dateTime } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, inputCls, Label } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { recordSapPosting } from "@/app/(app)/accrual/actions";

export type Posting = { ref_key: string; journal_number: string; created_at: string };

export const loadPostings = () => optional<Posting>(db().from("sap_posting").select("ref_key, journal_number, created_at"));

/** Satu kiriman ke sistem luar: bentuk JSON, unduh, dan catat nomor jurnal. Belum tersambung. */
export function JsonDocument({ title, refKey, kind, data, back, posting, canPost }: {
  title: string; refKey: string; kind: string; data: unknown; back: string; posting?: Posting; canPost: boolean;
}) {
  const json = JSON.stringify(data, null, 2);
  return (
    <Card className="mb-5">
      <CardHead title={title} sub="Belum tersambung: unduh atau salin JSON ini, lalu catat nomor jurnal balasannya."
        right={
          <div className="flex flex-wrap items-center gap-2">
            {posting && <Badge tone="green">Jurnal {posting.journal_number} · {dateTime(posting.created_at)}</Badge>}
            <a href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`} download={`${refKey.replace(/[^\w.-]+/g, "_")}.json`} className="inline-flex h-8 items-center rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas">Unduh JSON</a>
            {canPost && !posting && (
              <ActionDialog trigger="Post to SAP" title={`Post to SAP — ${title}`} confirmLabel="Simpan nomor jurnal" action={recordSapPosting} hidden={{ ref_key: refKey, kind, payload: json, back }}>
                <p className="mb-3 text-[13.5px] text-ink-2">Integrasi SAP belum ada. Kirim JSON secara manual, lalu isi nomor jurnal dari SAP.</p>
                <Label required>Nomor jurnal SAP</Label><input name="journal_number" required className={inputCls} />
              </ActionDialog>
            )}
          </div>
        } />
      <CardBody>
        <details>
          <summary className="cursor-pointer text-[14px] font-medium text-pama-blue">Lihat JSON</summary>
          <pre className="mt-3 max-h-[420px] overflow-auto rounded-lg bg-canvas p-4 text-[12px]">{json}</pre>
        </details>
      </CardBody>
    </Card>
  );
}

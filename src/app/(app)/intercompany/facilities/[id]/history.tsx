import { FileText, Lock, Trash2 } from "lucide-react";
import type { Facility } from "@/lib/data/cols";
import { date, dateTime, money, pct } from "@/lib/format";
import { ActionDialog } from "@/components/ui/client";
import { deleteAttachment } from "../../actions";
import { amendmentChange, type Amendment } from "../amendment-change";

export type Doc = {
  id: string; entity_type: string; entity_id: string; category: string; file_name: string; file_size: number;
  storage_path: string | null; uploaded_at: string; uploaded_by: string | null; is_locked: boolean;
};

type Gate = { gate_type: string; is_fulfilled: boolean; fulfilled_at: string | null; fulfilled_by: string | null; amendment_id: string | null };
type Log = { id: string; action: string; actor_name: string | null; created_at: string; notes: string | null };

export type Step = { key: string; title: string; when: string; who: string | null; detail: string | null; docs: Doc[] };

const EVENT_TITLE: Record<string, string> = { ACTIVATE: "Fasilitas diaktifkan", CANCEL: "Draft dibatalkan", CLOSE: "Fasilitas ditutup" };

export function historySteps({ facility, gates, amendments, logs, docs, who }: {
  facility: Facility; gates: Gate[]; amendments: Amendment[]; logs: Log[]; docs: Doc[]; who: Map<string, string>;
}): Step[] {
  const name = (id: string | null) => (id ? who.get(id) ?? null : null);
  const ofFacility = (category: string) => docs.filter((d) => d.entity_id === facility.id && d.category === category);
  const initial: Step = {
    key: "initial", title: "Perjanjian awal", when: date(facility.start_date), who: name(facility.created_by),
    detail: `Plafon ${money(facility.initial_plafond_amount, 0)} · margin ${pct(facility.initial_margin_rate, 2)} · s.d. ${date(facility.initial_end_date)}`,
    docs: ofFacility("AGREEMENT"),
  };
  const approvals = ([["BORROWING", "Borrowing Approval"], ["BOC", "BoC Approval"]] as const).flatMap(([type, title]) => {
    const gate = gates.find((g) => g.gate_type === type && g.is_fulfilled && !g.amendment_id);
    const files = ofFacility(`${type}_APPROVAL`);
    if (!gate && !files.length) return [];
    return [{ key: type, title, when: dateTime(gate?.fulfilled_at ?? null), who: name(gate?.fulfilled_by ?? null), detail: null, docs: files }];
  });
  const events = logs.filter((l) => EVENT_TITLE[l.action]).map((l) => ({
    at: l.created_at,
    step: { key: l.id, title: EVENT_TITLE[l.action], when: dateTime(l.created_at), who: l.actor_name, detail: l.notes, docs: [] as Doc[] },
  }));
  const changes = amendments.map((a) => ({
    at: a.created_at ?? a.amendment_date,
    step: {
      key: a.id, title: `Amandemen ${a.amendment_no}`, when: date(a.amendment_date), who: name(a.created_by),
      detail: amendmentChange(a), docs: docs.filter((d) => d.entity_id === a.id),
    },
  }));
  return [initial, ...approvals, ...[...events, ...changes].sort((a, b) => a.at.localeCompare(b.at)).map((x) => x.step)];
}

export function DocumentActions({ doc, canWrite, back }: { doc: Doc; canWrite: boolean; back: string }) {
  if (doc.is_locked) return <Lock size={13} className="inline text-muted" aria-label="Terkunci" />;
  if (!canWrite) return null;
  return (
    <ActionDialog trigger={<Trash2 size={13} />} triggerVariant="ghost" triggerSize="sm" variant="danger" title="Hapus lampiran?"
      description={doc.file_name} action={deleteAttachment} hidden={{ id: doc.id, back }} confirmLabel="Hapus" />
  );
}

export function DocumentLink({ doc }: { doc: Doc }) {
  return <a href={`/api/attachments/${doc.id}`} className="text-pama-blue hover:underline"><FileText size={13} className="mr-1 inline" />{doc.file_name}</a>;
}

export function FacilityHistory({ steps, canWrite, back }: { steps: Step[]; canWrite: boolean; back: string }) {
  return (
    <ol aria-label="Riwayat agreement" className="relative space-y-4 border-l-2 border-pama-blue-100 pl-5 text-[14px]">
      {steps.map((s) => (
        <li key={s.key} className="relative">
          <span className="absolute -left-[27px] top-1 size-3 rounded-full bg-pama-blue" />
          <b>{s.title}</b> <span className="text-muted">{s.when}</span>
          {s.who && <div className="text-[13px] text-ink-2">{s.who}</div>}
          {s.detail && <div className="text-[13px] text-ink-2">{s.detail}</div>}
          {s.docs.length > 0 && (
            <ul className="mt-1 space-y-1 text-[13px]">
              {s.docs.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2"><DocumentLink doc={d} /><DocumentActions doc={d} canWrite={canWrite} back={back} /></li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

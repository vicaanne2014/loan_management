import { Suspense } from "react";
import { Badge, StatusBadge, statusLabel } from "@/components/ui";
import { FilterSelect, SearchBox } from "@/components/ui/client";

export const STICKY_HEAD = "xl:sticky xl:top-[88px] xl:z-10 print:static";
export const LIST_WRAP = "border-0 xl:overflow-visible print:overflow-visible";

const STATUS_ORDER = ["ACTIVE", "EXPIRED", "DRAFT", "CLOSED", "PAID_OFF", "CANCELLED"];

export function groupSummary(items: { type: string; status: string; end: string }[]) {
  return {
    types: [...new Set(items.map((i) => i.type))].sort().join(", "),
    nearest: items.filter((i) => i.status === "ACTIVE" || i.status === "EXPIRED").map((i) => i.end).filter(Boolean).sort()[0],
    statuses: STATUS_ORDER.map((status) => [status, items.filter((i) => i.status === status).length] as const)
      .filter(([, n]) => n > 0).map(([status, n]) => `${n} ${statusLabel(status)}`).join(" · "),
  };
}

export function DueStatus({ status, days }: { status: string; days: number }) {
  return (
    <td className="space-y-1">
      <StatusBadge status={status} />
      {status === "ACTIVE" && days < 90 && days >= 0 && <Badge tone="yellow">Jatuh tempo {days} hari</Badge>}
      {status === "ACTIVE" && days < 0 && <Badge tone="red">Kadaluarsa</Badge>}
    </td>
  );
}

export function ListFilters({ placeholder, statuses }: { placeholder: string; statuses: string[] }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 no-print">
      <Suspense><SearchBox placeholder={placeholder} /></Suspense>
      <Suspense>
        <FilterSelect name="status" label="Status" allLabel="Semua" options={statuses.map((v) => ({ value: v, label: v }))} />
        <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
      </Suspense>
    </div>
  );
}

export function singleParams(sp: Record<string, string | string[] | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
}

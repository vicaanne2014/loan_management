import Link from "next/link";
import type { Tranche } from "@/lib/data/cols";
import { money } from "@/lib/format";
import { cx } from "@/components/ui";

export function pickedDrawdowns(value: string | undefined, tranches: Tranche[]): string[] {
  const asked = String(value ?? "").split(",");
  return tranches.filter((t) => asked.includes(t.id)).map((t) => t.id);
}

export function DrawdownFilter({ tranches, labels, picked, base, query }: {
  tranches: Tranche[]; labels: Map<string, string>; picked: string[]; base: string; query: Record<string, string | undefined>;
}) {
  if (!tranches.length) return null;
  const href = (ids: string[]) => {
    const p = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => Boolean(e[1]) && e[0] !== "dd"));
    p.set("tab", "kertas-kerja");
    if (ids.length) p.set("dd", ids.join(","));
    return `${base}?${p}`;
  };
  const chip = (on: boolean) => cx(
    "inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-[12px]",
    on ? "border-pama-blue bg-pama-blue-50 font-semibold text-pama-blue" : "border-line-strong bg-white text-ink-2 hover:bg-canvas",
  );

  return (
    <nav aria-label="Filter penarikan" className="mb-4 flex max-h-[120px] flex-wrap items-center gap-2 overflow-y-auto p-0.5">
      <Link href={href([])} scroll={false} aria-current={picked.length ? undefined : "true"} className={chip(!picked.length)}>Semua penarikan</Link>
      {tranches.map((t) => {
        const on = picked.includes(t.id);
        return (
          <Link key={t.id} href={href(on ? picked.filter((x) => x !== t.id) : [...picked, t.id])} scroll={false} aria-current={on ? "true" : undefined} className={chip(on)}>
            <span>{labels.get(t.id)}</span>
            <span className="num font-normal">{money(t.outstanding_principal)} · {t.status === "OPEN" ? "Terbuka" : "Lunas"}</span>
          </Link>
        );
      })}
    </nav>
  );
}

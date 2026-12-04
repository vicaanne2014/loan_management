"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cx } from "@/components/ui";

export function CompanyGroup({ name, sub, totals, defaultOpen, children }: {
  name: string; sub: ReactNode; totals: ReactNode; defaultOpen: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <>
      <tbody>
        <tr className="[&>td]:bg-pama-blue-50">
          <td colSpan={2}>
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-2 text-left font-semibold text-ink hover:text-pama-blue">
              {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              <span>{name}<span className="block text-[12px] font-normal text-muted">{sub}</span></span>
            </button>
          </td>
          {totals}
        </tr>
      </tbody>
      <tbody className={cx(!open && "hidden print:table-row-group")}>{children}</tbody>
    </>
  );
}

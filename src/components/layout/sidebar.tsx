"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Building2, ChevronDown, Database, FileBarChart, Landmark, LayoutDashboard, ShieldCheck, Truck, BellRing, FileText, Plug,
} from "lucide-react";
import type { MenuGroup } from "@/lib/rbac";
import { cx } from "@/components/ui";

const ICONS: Record<string, typeof Database> = {
  LayoutDashboard, Database, Landmark, Building2, Truck, BellRing, FileBarChart, ShieldCheck, Plug,
};

export function Sidebar({ menu }: { menu: MenuGroup[] }) {
  const path = usePathname();
  const isActive = (href: string) => path === href || (href !== "/dashboard" && path.startsWith(href + "/"));
  const activeGroup = menu.find((g) => g.items?.some((i) => isActive(i.href)))?.key;
  const [open, setOpen] = useState<Record<string, boolean>>(activeGroup ? { [activeGroup]: true } : {});

  return (
    <nav aria-label="Menu utama" className="flex flex-col gap-1 px-2.5 py-3 text-[15px]">
      {menu.map((g) => {
        const Icon = ICONS[g.icon] ?? FileText;
        if (g.href) {
          const active = isActive(g.href);
          return (
            <Link
              key={g.key}
              href={g.href}
              className={cx(
                "flex items-center gap-3 rounded-lg px-4 py-3 transition-colors",
                active ? "bg-pama-blue-50 font-semibold text-pama-blue" : "text-ink-2 hover:bg-canvas",
              )}
            >
              <Icon size={19} strokeWidth={1.7} /> {g.label}
            </Link>
          );
        }
        const expanded = open[g.key] ?? false;
        const groupActive = g.key === activeGroup;
        return (
          <div key={g.key}>
            <button
              type="button"
              onClick={() => setOpen((o) => ({ ...o, [g.key]: !expanded }))}
              aria-expanded={expanded}
              className={cx(
                "flex w-full items-center gap-3 rounded-lg px-4 py-3 text-left transition-colors hover:bg-canvas",
                groupActive ? "text-pama-blue" : "text-ink-2",
              )}
            >
              <Icon size={19} strokeWidth={1.7} />
              <span className="flex-1">{g.label}</span>
              <ChevronDown size={17} className={cx("transition-transform", expanded && "rotate-180")} />
            </button>
            {expanded && (
              <div className="mt-1 space-y-1 rounded-lg bg-[#fafbfc] py-1.5">
                {g.items?.map((i) => {
                  const active = isActive(i.href);
                  return (
                    <Link
                      key={i.href}
                      href={i.href}
                      className={cx(
                        "flex items-center gap-3 rounded-lg py-2.5 pl-10 pr-3 text-[14.5px] transition-colors",
                        active ? "bg-pama-blue-50 font-semibold text-pama-blue" : "text-ink-2 hover:bg-canvas",
                      )}
                    >
                      <FileText size={16} strokeWidth={1.7} /> {i.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

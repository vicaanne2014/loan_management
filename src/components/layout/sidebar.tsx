"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Building2, ChevronDown, Database, FileBarChart, Landmark, LayoutDashboard, Truck, FileText,
} from "lucide-react";
import type { MenuGroup } from "@/lib/rbac";
import { cx } from "@/components/ui";

const ICONS: Record<string, typeof Database> = {
  LayoutDashboard, Database, Landmark, Building2, Truck, FileBarChart,
};

export function Sidebar({ menu }: { menu: MenuGroup[] }) {
  const path = usePathname();
  const isActive = (href: string) => path === href || (href !== "/dashboard" && path.startsWith(href + "/"));
  const activeGroup = menu.find((g) => g.items?.some((i) => isActive(i.href)))?.key;
  const [open, setOpen] = useState<Record<string, boolean>>(activeGroup ? { [activeGroup]: true } : {});

  return (
    <nav aria-label="Menu utama" className="flex flex-col gap-2 px-2 py-4 text-[14px] leading-[22px]">
      {menu.map((g) => {
        const Icon = ICONS[g.icon] ?? FileText;
        if (g.href) {
          const active = isActive(g.href);
          return (
            <Link
              key={g.key}
              href={g.href}
              className={cx(
                "flex h-10 items-center gap-3 rounded-[8px] px-4 transition-colors",
                active ? "bg-pama-yellow font-semibold text-pama-blue" : "text-white hover:bg-white/10",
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
                "flex h-10 w-full items-center gap-3 rounded-[8px] px-4 text-left text-white transition-colors hover:bg-white/10",
                groupActive && "font-semibold",
              )}
            >
              <Icon size={19} strokeWidth={1.7} />
              <span className="flex-1">{g.label}</span>
              <ChevronDown size={17} className={cx("transition-transform", expanded && "rotate-180")} />
            </button>
            {expanded && (
              <div className="mt-2 flex flex-col gap-2">
                {g.items?.map((i) => {
                  const active = isActive(i.href);
                  return (
                    <Link
                      key={i.href}
                      href={i.href}
                      className={cx(
                        "flex h-10 items-center gap-3 rounded-[8px] pl-10 pr-3 transition-colors",
                        active ? "bg-pama-yellow font-semibold text-pama-blue" : "text-nav-sub hover:bg-white/10",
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

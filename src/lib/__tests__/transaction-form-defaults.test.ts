import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TxnForm } from "@/app/(app)/intercompany/facilities/[id]/transactions/new/txn-form";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/intercompany/actions", () => ({ createTxnAction: async () => undefined }));

const facility = { id: "f1", agreement: "234004", ccy: "USD", period: 3, undrawn: "1", benchmark: "TERM_SOFR" };
const first = { id: "t1", no: 1, outstanding: "100", periodStart: "2026-03-15", periodEnd: "2026-06-15", margin: "0.011" };
const second = { id: "t2", no: 2, outstanding: "100", periodStart: "2026-05-01", periodEnd: "2026-08-01", margin: "0.011" };

function open(initialType: string, tranches: (typeof first | Record<string, unknown>)[] = [first], initialTranche?: string) {
  const html = renderToStaticMarkup(createElement(TxnForm, {
    facility, tranches: tranches as (typeof first)[], todayIso: "2026-12-01", initialType, initialTranche,
  }));
  const value = (name: string) => new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(html)?.[0].match(/value="([^"]*)"/)?.[1];
  return { start: value("disbursement_date"), days: value("days") };
}

describe("AC-6 nilai awal form mengikuti tranche", () => {
  it.each(["ROLLOVER", "INTEREST"])("%s terpilih otomatis mulai dari akhir periode terakhir", (type) => {
    expect(open(type)).toEqual({ start: "2026-06-15", days: "92" });
  });

  it("mengikuti tranche yang dipilih lewat tautan", () => {
    expect(open("ROLLOVER", [first, second], "t2")).toEqual({ start: "2026-08-01", days: "92" });
  });

  it("settlement terpilih otomatis mulai dari awal periode berjalan", () => {
    expect(open("SETTLEMENT").start).toBe("2026-03-15");
  });

  it("drawdown tetap mulai hari ini", () => {
    expect(open("DRAWDOWN")).toEqual({ start: "2026-12-01", days: "90" });
  });

  it("tranche tanpa tanggal periode memakai hari ini", () => {
    expect(open("ROLLOVER", [{ ...first, periodStart: null, periodEnd: null }]).start).toBe("2026-12-01");
  });
});

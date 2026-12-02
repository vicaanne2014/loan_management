import Decimal from "decimal.js";
import type { BapiJournal } from "@/lib/schemas/integration";

export type JournalModule = BapiJournal["source"]["module"];

export type JournalSource = {
  module: JournalModule;
  agreementNumber: string;
  counterparty: string;
  currency: "IDR" | "USD";
  startDate: string;
  initialPlafond: string;
  amendments: { amendmentNo: number; effectiveFrom: string; newPlafond: string | null; changed: string[] }[];
};

const ACCOUNTS: Record<JournalModule, { debit: [string, string]; credit: [string, string] }> = {
  INTERCOMPANY: {
    debit: ["GL-PLACEHOLDER-PIUTANG-INTERCOMPANY", "Piutang intercompany"],
    credit: ["GL-PLACEHOLDER-KLIRING-INTERCOMPANY", "Kliring intercompany"],
  },
  BANK_CASH: {
    debit: ["GL-PLACEHOLDER-KLIRING-BANK", "Kliring pinjaman bank"],
    credit: ["GL-PLACEHOLDER-UTANG-BANK", "Utang bank"],
  },
  BANK_NONCASH: {
    debit: ["GL-PLACEHOLDER-KOMITMEN-NONCASH", "Komitmen fasilitas non-cash"],
    credit: ["GL-PLACEHOLDER-KONTRA-KOMITMEN-NONCASH", "Kontra komitmen fasilitas non-cash"],
  },
};

const exact = (value: string) => {
  const d = new Decimal(value);
  return d.toFixed(Math.max(2, d.decimalPlaces()));
};

export function buildJournal(source: JournalSource, amendmentNo: number | null): BapiJournal | null {
  const ordered = [...source.amendments].sort((a, b) => a.amendmentNo - b.amendmentNo);
  const amendment = amendmentNo === null ? null : ordered.find((a) => a.amendmentNo === amendmentNo);
  if (amendment === undefined) return null;

  const before = amendment
    ? ordered.reduce((value, a) => (a.amendmentNo < amendment.amendmentNo && a.newPlafond !== null ? a.newPlafond : value), source.initialPlafond)
    : null;
  const after = exact(amendment ? amendment.newPlafond ?? before! : source.initialPlafond);
  const date = amendment ? amendment.effectiveFrom : source.startDate;
  const label = amendment ? `Amandemen ${amendment.amendmentNo} ${source.agreementNumber}` : `Kontrak baru ${source.agreementNumber}`;
  const accounts = ACCOUNTS[source.module];
  const line = (itemNo: number, debitCredit: "D" | "C", [glAccount, itemText]: [string, string]) =>
    ({ itemNo, glAccount, debitCredit, amount: after, currency: source.currency, itemText });

  return {
    example: true,
    posted: false,
    trigger: amendment ? "AMENDMENT" : "NEW_CONTRACT",
    source: {
      module: source.module,
      agreementNumber: source.agreementNumber,
      counterparty: source.counterparty,
      amendmentNo: amendment ? amendment.amendmentNo : null,
      changedTerms: amendment ? amendment.changed : [],
      plafondBefore: before === null ? null : exact(before),
      plafondAfter: after,
    },
    documentHeader: {
      companyCode: "PLACEHOLDER",
      documentType: "PLACEHOLDER",
      documentDate: date,
      postingDate: date,
      reference: source.agreementNumber,
      headerText: label,
      currency: source.currency,
    },
    lines: [line(1, "D", accounts.debit), line(2, "C", accounts.credit)],
  };
}

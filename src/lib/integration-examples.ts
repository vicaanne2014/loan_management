import type { z } from "zod";
import { buildJournal } from "@/lib/calc/journal";
import type { ContractKey, INTEGRATION_CONTRACTS } from "@/lib/schemas/integration";

type Examples = { [C in (typeof INTEGRATION_CONTRACTS)[number] as C["key"]]: z.infer<C["schema"]> };

export const INTEGRATION_EXAMPLES: Examples & Record<ContractKey, unknown> = {
  noi: {
    noiNumber: "NOI-CONTOH-0001",
    facilityAgreementNumber: "ICL-CONTOH-001",
    amount: "250000.00",
    currency: "USD",
    dueDate: "2026-02-27",
    status: "PAID",
    sapPaymentDate: "2026-02-26",
  },
  otcInvoice: {
    invoiceNumber: "OTC-CONTOH-0001",
    facilityAgreementNumber: "ICL-CONTOH-001",
    invoiceType: "INTEREST",
    amount: "3125.00",
    currency: "USD",
    posted: true,
    sapClearingNumber: "CLR-CONTOH-0001",
    paymentDate: "2026-05-27",
  },
  sapPaymentStatus: {
    noiPayment: { noiNumber: "NOI-CONTOH-0001", status: "PAID", sapPaymentDate: "2026-02-26" },
    clearing: { invoiceNumber: "OTC-CONTOH-0001", sapClearingNumber: "CLR-CONTOH-0001", settlementDate: "2026-05-27" },
  },
  bapiJournal: buildJournal({
    module: "INTERCOMPANY",
    agreementNumber: "ICL-CONTOH-001",
    counterparty: "PT Anak Contoh",
    currency: "USD",
    startDate: "2026-01-15",
    initialPlafond: "1000000.00",
    amendments: [],
  }, null)!,
  sapMaster: {
    relatedParties: [{
      number: "RP-CONTOH-01",
      name: "PT Anak Contoh",
      segment: "Pertambangan",
      ownershipPercent: "99.00",
      acquisitionYear: 2020,
      relationType: "Anak perusahaan",
      picEmails: ["pic.anak@example.com"],
    }],
    banks: [{
      code: "BANK-CONTOH",
      name: "Bank Contoh",
      correspondenceAddress: "Jalan Contoh No. 1, Jakarta",
      picName: "PIC Contoh",
      picEmail: "pic.bank@example.com",
    }],
  },
  smtpReminder: {
    sent: false,
    to: ["pic.treasury@example.com"],
    cc: ["pic.anak@example.com"],
    subject: "Pengingat jatuh tempo bunga ICL-CONTOH-001",
    kind: "INTEREST",
    agreementNumber: "ICL-CONTOH-001",
    dueDate: "2026-05-27",
    daysBefore: 7,
  },
  scheduledResults: {
    runDate: "2026-05-20",
    reminderEmails: [{ to: ["pic.treasury@example.com"], kind: "INTEREST", agreementNumber: "ICL-CONTOH-001", dueDate: "2026-05-27" }],
    rolloverPeriods: [{
      agreementNumber: "BNK-CONTOH-001",
      drawdownReference: "DD-CONTOH-01",
      periodStart: "2026-05-15",
      periodEnd: "2026-08-15",
      tenorMonths: 3,
    }],
  },
};

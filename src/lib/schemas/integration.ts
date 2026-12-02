import Decimal from "decimal.js";
import { z } from "zod";

const Exact = Decimal.clone({ precision: 60 });

const text = z.string().min(1);
const amount = z.string().regex(/^\d+(\.\d+)?$/);
const day = z.iso.date();
const currency = z.enum(["IDR", "USD"]);
const emails = z.array(z.email()).min(1);

export const noiSchema = z.strictObject({
  noiNumber: text,
  facilityAgreementNumber: text,
  amount,
  currency,
  dueDate: day,
  status: z.enum(["OPEN", "PAID"]),
  sapPaymentDate: day.nullable(),
});

export const otcInvoiceSchema = z.strictObject({
  invoiceNumber: text,
  facilityAgreementNumber: text,
  invoiceType: z.enum(["INTEREST", "PRINCIPAL"]),
  amount,
  currency,
  posted: z.boolean(),
  sapClearingNumber: text.nullable(),
  paymentDate: day.nullable(),
});

export const sapPaymentStatusSchema = z.strictObject({
  noiPayment: z.strictObject({ noiNumber: text, status: z.enum(["OPEN", "PAID"]), sapPaymentDate: day.nullable() }),
  clearing: z.strictObject({ invoiceNumber: text, sapClearingNumber: text.nullable(), settlementDate: day.nullable() }),
});

const journalLine = z.strictObject({
  itemNo: z.number().int().positive(),
  glAccount: text,
  debitCredit: z.enum(["D", "C"]),
  amount,
  currency,
  itemText: text,
});

const total = (lines: z.infer<typeof journalLine>[], side: "D" | "C") =>
  lines.filter((l) => l.debitCredit === side).reduce((sum, l) => sum.plus(l.amount), new Exact(0));

export const bapiJournalSchema = z.strictObject({
  example: z.literal(true),
  posted: z.literal(false),
  trigger: z.enum(["NEW_CONTRACT", "AMENDMENT"]),
  source: z.strictObject({
    module: z.enum(["BANK_CASH", "BANK_NONCASH", "INTERCOMPANY"]),
    agreementNumber: text,
    counterparty: text,
    amendmentNo: z.number().int().positive().nullable(),
    changedTerms: z.array(text),
    plafondBefore: amount.nullable(),
    plafondAfter: amount,
  }),
  documentHeader: z.strictObject({
    companyCode: text,
    documentType: text,
    documentDate: day,
    postingDate: day,
    reference: text,
    headerText: text,
    currency,
  }),
  lines: z.array(journalLine).min(2),
}).refine((j) => total(j.lines, "D").eq(total(j.lines, "C")), { message: "Debit dan kredit tidak seimbang" });

export type BapiJournal = z.infer<typeof bapiJournalSchema>;

export const sapMasterSchema = z.strictObject({
  relatedParties: z.array(z.strictObject({
    number: text,
    name: text,
    segment: text,
    ownershipPercent: amount,
    acquisitionYear: z.number().int(),
    relationType: text,
    picEmails: emails,
  })),
  banks: z.array(z.strictObject({
    code: text,
    name: text,
    correspondenceAddress: text,
    picName: text,
    picEmail: z.email(),
  })),
});

const reminderKind = z.enum(["OUTSTANDING", "FACILITY", "INTEREST"]);

export const smtpReminderSchema = z.strictObject({
  sent: z.literal(false),
  to: emails,
  cc: z.array(z.email()),
  subject: text,
  kind: reminderKind,
  agreementNumber: text,
  dueDate: day,
  daysBefore: z.number().int().nonnegative(),
});

export const scheduledResultsSchema = z.strictObject({
  runDate: day,
  reminderEmails: z.array(z.strictObject({ to: emails, kind: reminderKind, agreementNumber: text, dueDate: day })),
  rolloverPeriods: z.array(z.strictObject({
    agreementNumber: text,
    drawdownReference: text,
    periodStart: day,
    periodEnd: day,
    tenorMonths: z.number().int().positive(),
  })),
});

export const INTEGRATION_CONTRACTS = [
  { key: "noi", title: "NOI (invoice drawdown)", source: "E1 Pamafix", note: "Nomor NOI dan nilainya. Tanggal pencairan adalah tanggal pembayaran NOI di SAP.", schema: noiSchema },
  { key: "otcInvoice", title: "Invoice OTC", source: "E3 Pamafix OTC", note: "Invoice bunga atau pokok. Tanggal pembayaran menjadi tanggal settlement.", schema: otcInvoiceSchema },
  { key: "sapPaymentStatus", title: "Status bayar SAP", source: "E2 dan E4 SAP", note: "Pembayaran NOI dan nomor clearing settlement.", schema: sapPaymentStatusSchema },
  { key: "bapiJournal", title: "Jurnal BAPI", source: "E5 SAP", note: "Data yang akan dikirim ke SAP untuk kontrak baru dan amandemen.", schema: bapiJournalSchema },
  { key: "sapMaster", title: "Master SAP", source: "E6 SAP", note: "Related party dan bank yang dibutuhkan dari SAP.", schema: sapMasterSchema },
  { key: "smtpReminder", title: "Pengingat SMTP", source: "E7 SMTP", note: "Satu email pengingat jatuh tempo.", schema: smtpReminderSchema },
  { key: "scheduledResults", title: "Hasil tugas terjadwal", source: "Tugas terjadwal", note: "Daftar email yang akan dikirim dan periode rollover yang akan dibentuk.", schema: scheduledResultsSchema },
] as const;

export type ContractKey = (typeof INTEGRATION_CONTRACTS)[number]["key"];

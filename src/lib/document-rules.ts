export const DOCUMENT_CATEGORIES = {
  BORROWING_APPROVAL: "Borrowing Approval",
  BOC_APPROVAL: "BOC Approval",
  AGREEMENT: "Perjanjian bank",
} as const;

export type DocumentCategory = keyof typeof DOCUMENT_CATEGORIES;
export type DocumentEntity = "BANK_CASH_FACILITY" | "BANK_NONCASH_AGREEMENT";

export const isDraftDocumentEntity = (value: string): value is DocumentEntity => value === "BANK_CASH_FACILITY" || value === "BANK_NONCASH_AGREEMENT";

export const REQUIRED_DOCUMENTS: DocumentCategory[] = ["BORROWING_APPROVAL", "BOC_APPROVAL"];
export const DOCUMENT_ACCEPT = ".pdf,.png,.jpg,.jpeg";
export const DOCUMENT_MAX_MB = 10;

export const isDocumentCategory = (value: string): value is DocumentCategory => Object.hasOwn(DOCUMENT_CATEGORIES, value);

export function checkDocumentFile(file: FormDataEntryValue | null): File {
  if (!file || typeof file === "string" || file.size === 0) throw new Error("Pilih berkas untuk diunggah.");
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) throw new Error("Tipe berkas tidak didukung. Gunakan PDF, PNG, atau JPG.");
  if (file.size > DOCUMENT_MAX_MB * 1024 * 1024) {
    throw new Error(`Ukuran ${(file.size / 1048576).toFixed(1)} MB melebihi batas ${DOCUMENT_MAX_MB} MB.`);
  }
  return file;
}

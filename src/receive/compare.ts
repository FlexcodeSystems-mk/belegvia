import type { Finding } from "../engine/rules.js";
import { invoiceTotals, type Invoice } from "../engine/invoice.js";

// A ZUGFeRD file carries the invoice twice: as a picture for people (the PDF page) and as data (the XML).
// The data is what counts. This check reads the words on the page and looks for the key values of the data.
export type CompareResult = {
  checkedAt: string;
  readable: boolean;
  checked: { field: string; value: string; found: boolean }[];
  findings: Finding[];
};

export async function pdfPageText(pdf: Buffer): Promise<string> {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as {
    getDocument: (source: Record<string, unknown>) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: { str?: string }[] }> }>; destroy: () => Promise<void> }> };
  };
  const document = await pdfjs.getDocument({ data: new Uint8Array(pdf), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  try {
    const parts: string[] = [];
    for (let number = 1; number <= Math.min(document.numPages, 20); number += 1) {
      const content = await (await document.getPage(number)).getTextContent();
      parts.push(content.items.map((item) => item.str ?? "").join(" "));
    }
    return parts.join("\n");
  } finally {
    await document.destroy();
  }
}

const squash = (value: string) => value.replace(/[\s.\u00a0'’]/g, "").toLowerCase();

function amountForms(amount: number): string[] {
  const fixed = amount.toFixed(2);
  const [whole, cents] = fixed.split(".") as [string, string];
  // 1.190,00 and 1,190.00 and 1190,00 all become the same after the dots and spaces are taken out.
  return [`${whole},${cents}`, `${whole}${cents}`, cents === "00" ? `${whole},-` : ""].filter(Boolean);
}

function dateForms(iso: string): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return [];
  const [, year, month, day] = match as unknown as [string, string, string, string];
  return [`${day}${month}${year}`, `${Number(day)}${Number(month)}${year}`, `${year}-${month}-${day}`, `${day}/${month}/${year}`, `${day}${month}${year.slice(2)}`];
}

export function compareTextWithInvoice(text: string, invoice: Invoice): CompareResult {
  const checkedAt = new Date().toISOString();
  const page = squash(text);
  // A scanned page has no words to compare. That is said, not guessed.
  if (page.replace(/[^a-z0-9]/g, "").length < 40) return { checkedAt, readable: false, checked: [], findings: [] };
  // 1.190,00 and 1,190.00 and 1 190,00: with dots, spaces and commas taken out they are the same digits.
  const digits = page.replace(/,/g, "");
  const has = (forms: string[]) => forms.some((form) => form && (page.includes(squash(form)) || digits.includes(squash(form).replace(/,/g, ""))));
  const totals = invoiceTotals(invoice);
  const checks: { field: string; de: string; en: string; value: string; forms: string[] }[] = [];
  if (invoice.number) checks.push({ field: "number", de: "Rechnungsnummer", en: "invoice number", value: invoice.number, forms: [invoice.number] });
  if (invoice.issueDate) checks.push({ field: "issueDate", de: "Rechnungsdatum", en: "invoice date", value: invoice.issueDate, forms: dateForms(invoice.issueDate) });
  checks.push({ field: "gross", de: "Gesamtbetrag", en: "grand total", value: totals.gross.toFixed(2), forms: amountForms(totals.gross) });
  if (totals.vat > 0) checks.push({ field: "vat", de: "Steuerbetrag", en: "tax amount", value: totals.vat.toFixed(2), forms: amountForms(totals.vat) });
  if (invoice.iban) checks.push({ field: "iban", de: "IBAN", en: "IBAN", value: invoice.iban, forms: [invoice.iban] });
  if (invoice.seller?.vatId) checks.push({ field: "seller.vatId", de: "Umsatzsteuer-ID des Rechnungsstellers", en: "seller VAT ID", value: invoice.seller.vatId, forms: [invoice.seller.vatId] });
  const checked = checks.map((check) => ({ field: check.field, value: check.value, found: has(check.forms) }));
  const findings: Finding[] = [];
  checks.forEach((check, index) => {
    if (checked[index]?.found) return;
    // A different bank account or total on the page is the classic sign of a manipulated invoice: these are errors.
    const serious = check.field === "iban" || check.field === "gross";
    findings.push({
      id: `PDF-XML-${check.field.replace(/\W/g, "-").toUpperCase()}`,
      severity: serious ? "error" : "warning",
      de: `Sichtbares PDF und Datensatz weichen ab: ${check.de} ${check.value} aus dem Datensatz steht nicht auf der PDF-Seite.`,
      en: `The visible PDF and the data differ: ${check.en} ${check.value} from the data is not on the PDF page.`,
    });
  });
  return { checkedAt, readable: true, checked, findings };
}

export async function comparePdfWithInvoice(pdf: Buffer, invoice: Invoice): Promise<CompareResult> {
  try {
    return compareTextWithInvoice(await pdfPageText(pdf), invoice);
  } catch {
    return { checkedAt: new Date().toISOString(), readable: false, checked: [], findings: [] };
  }
}

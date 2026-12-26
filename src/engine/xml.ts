import { readCii, writeCii } from "./cii.js";
import { normalizeInvoice, type Invoice, type InvoiceProfile } from "./invoice.js";
import { readUbl, writeUbl } from "./ubl.js";

export type XmlFormat = "cii" | "ubl";

export function detectXmlFormat(xml: string): XmlFormat {
  if (xml.includes("CrossIndustryInvoice")) return "cii";
  if (xml.includes("Invoice") || xml.includes("CreditNote")) return "ubl";
  throw new Error("The file is not a recognised invoice XML.");
}

export function readInvoiceXml(xml: string): { format: XmlFormat; invoice: Invoice } {
  const format = detectXmlFormat(xml);
  return { format, invoice: format === "cii" ? readCii(xml) : readUbl(xml) };
}

export function writeInvoiceXml(invoice: Invoice, format: XmlFormat, profile?: InvoiceProfile): string {
  const prepared = normalizeInvoice({ ...invoice, profile: profile ?? invoice.profile ?? (format === "ubl" ? "xrechnung" : "en16931") });
  return format === "cii" ? writeCii(prepared) : writeUbl(prepared);
}

export function convertInvoiceXml(xml: string, target: XmlFormat, profile?: InvoiceProfile): string {
  return writeInvoiceXml(readInvoiceXml(xml).invoice, target, profile);
}

// The total a supplier wrote into the invoice. It can differ from the sum of the lines
// when the invoice has charges or allowances outside the lines.
export function readDeclaredGross(xml: string): number | undefined {
  const match = xml.match(/<(?:\w+:)?(?:GrandTotalAmount|TaxInclusiveAmount)\b[^>]*>\s*(-?\d+(?:\.\d+)?)\s*</);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
}

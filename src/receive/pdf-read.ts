import type { Invoice } from "../engine/invoice.js";
import { readInvoiceXml } from "../engine/xml.js";
import { extractPdfText, extractXmlFromPdf } from "../pdf/invoice-pdf.js";

export type PdfReadResult = {
  source: "embedded-xml" | "ai" | "manual";
  needsConfirmation: true;
  invoice?: Partial<Invoice>;
  text: string;
  note: string;
};

// An add-on can suggest the fields of a PDF that carries no invoice XML. Without one, a person types them.
export type PdfFieldReader = (text: string) => Promise<Partial<Invoice> | undefined>;
let fieldReader: PdfFieldReader | undefined;

export function setPdfFieldReader(reader: PdfFieldReader | undefined) {
  fieldReader = reader;
}

export async function readPdfForConfirmation(pdf: Buffer): Promise<PdfReadResult> {
  const xml = extractXmlFromPdf(pdf);
  if (xml) {
    return {
      source: "embedded-xml",
      needsConfirmation: true,
      invoice: readInvoiceXml(xml).invoice,
      text: xml,
      note: "The PDF contains invoice XML. A person must confirm the fields before the invoice is stored.",
    };
  }

  const text = extractPdfText(pdf);
  const suggested = fieldReader ? await fieldReader(text).catch(() => undefined) : undefined;
  if (suggested) {
    return {
      source: "ai",
      needsConfirmation: true,
      invoice: suggested,
      text,
      note: "The model suggested fields. A person must confirm them before the invoice is stored.",
    };
  }

  return {
    source: "manual",
    needsConfirmation: true,
    text,
    note: "No invoice XML was found. Enter and confirm the fields by hand.",
  };
}

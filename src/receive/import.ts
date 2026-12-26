import type { Invoice } from "../engine/invoice.js";
import { readPdfForConfirmation } from "./pdf-read.js";
import { readInvoiceXml } from "../engine/xml.js";
import { extractXmlFromPdf } from "../pdf/invoice-pdf.js";
import type { Session, TenantStore } from "../tenant/store.js";
import { comparePdfWithInvoice } from "./compare.js";

export async function importParsedMail(
  store: TenantStore,
  session: Session,
  mail: { xml?: string; pdf?: Buffer },
) {
  const original = mail.pdf ? { content: mail.pdf, name: "rechnung.pdf", mime: "application/pdf" } : undefined;
  if (mail.xml) {
    const saved = await importXml(store, session, mail.xml, original);
    if (mail.pdf) store.noteCompare(session, saved.id, await comparePdfWithInvoice(mail.pdf, saved.invoice));
    return saved;
  }
  if (mail.pdf) {
    const read = await readPdfForConfirmation(mail.pdf);
    const pending = store.savePending(session, read.text, "pdf", original);
    return { pending, read };
  }
  throw new Error("The email has no invoice XML or PDF.");
}

export async function receiveBuffer(
  store: TenantStore,
  session: Session,
  filename: string,
  mimetype: string,
  buffer: Buffer,
) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".xml") || mimetype.includes("xml")) {
    return importXml(store, session, buffer.toString("utf8"));
  }
  if (lower.endsWith(".pdf") || mimetype === "application/pdf") {
    const original = { content: buffer, name: filename, mime: "application/pdf" };
    const xml = extractXmlFromPdf(buffer);
    if (xml) {
      const parsed = readInvoiceXml(xml);
      const pending = store.savePending(session, xml, "pdf", original);
      const compare = await comparePdfWithInvoice(buffer, parsed.invoice as Invoice);
      store.noteCompare(session, pending.id, compare);
      return { pending, read: { source: "embedded-xml", needsConfirmation: true, invoice: parsed.invoice, text: xml }, compare };
    }
    const read = await readPdfForConfirmation(buffer);
    const pending = store.savePending(session, read.text, "pdf", original);
    return { pending, read };
  }
  // A photo of a paper invoice: kept as the original, the fields are typed by a person.
  const jpeg = buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8;
  const png = buffer.length > 8 && buffer.subarray(1, 4).toString("latin1") === "PNG";
  if (jpeg || png) {
    if (buffer.length > 8 * 1024 * 1024) throw new Error("The photo is larger than 8 MB.");
    const original = { content: buffer, name: filename || (jpeg ? "foto.jpg" : "foto.png"), mime: jpeg ? "image/jpeg" : "image/png" };
    const pending = store.savePending(session, "", "pdf", original);
    return { pending, read: { source: "photo", needsConfirmation: true, invoice: {}, text: "" } };
  }
  throw new Error("Upload an XML or PDF invoice, or a photo.");
}

async function importXml(store: TenantStore, session: Session, xml: string, original?: { content: Buffer; name: string; mime: string }) {
  const parsed = readInvoiceXml(xml);
  const saved = await store.saveInvoice(session, parsed.invoice, xml, {
    status: "received",
    direction: "incoming",
    format: parsed.format,
    original,
  });
  store.rememberSupplier(session, parsed.invoice.seller);
  return saved;
}

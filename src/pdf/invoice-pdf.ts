import { BRAND } from "../brand.js";
import { srgbProfile } from "./srgb-profile.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import PDFDocument from "pdfkit";
import { AFRelationship, PDFDocument as PdfLibDocument, PDFName, PDFString } from "pdf-lib";
import { fullNote, documentKind, germanDate as germanDateText, germanMoney as germanMoneyText, invoiceTotals, lineCategory, lineNet, taxBreakdown, type Invoice } from "../engine/invoice.js";
import { convertInvoiceXml } from "../engine/xml.js";

const FONT = path.join(process.cwd(), "assets", "fonts", "SourceSans3-Regular.ttf");

export type InvoiceDocument = {
  logo?: string;
  footer?: string;
  registerCourt?: string;
  registerNumber?: string;
  managingDirectors?: string;
  taxNumber?: string;
};

// The words on the PDF, in German and in English. The invoice chooses with its "language" field.
const WORDS = {
  de: {
    invoice: "Rechnung", credit: "Gutschrift", correction: "Korrektur", partial: "Abschlagsrechnung",
    number: "Nummer", date: "Datum", due: "Fällig", period: "Leistungszeitraum", to: "bis", delivery: "Leistungsdatum",
    billTo: "RECHNUNG AN", reference: "Referenz", forInvoice: "Zu Rechnung", order: "Bestellung", contract: "Vertrag", project: "Projekt",
    pos: "Pos.", item: "Leistung", quantity: "Menge", price: "Preis", vat: "USt", net: "Netto",
    lineTotal: "Summe Positionen", tax: "Steuer", gross: "Brutto", partials: "Erhaltene Abschlagszahlungen", of: "vom",
    paid: "Bereits gezahlt", payable: "Noch zu zahlen", attachments: "Anlagen",
    transfer: (iban: string, bic?: string) => `Bitte überweisen Sie den Betrag auf IBAN ${iban}${bic ? `, BIC ${bic}` : ""}.`,
    vatId: "USt-IdNr.", taxNumber: "Steuernummer",
    skonto: (percent: string, days: number) => `${percent} % Skonto bei Zahlung innerhalb von ${days} Tagen.`,
    units: { C62: "Stück", HUR: "Stunde", DAY: "Tag" } as Record<string, string>,
  },
  en: {
    invoice: "Invoice", credit: "Credit note", correction: "Corrected invoice", partial: "Partial invoice",
    number: "Number", date: "Date", due: "Due", period: "Service period", to: "to", delivery: "Delivery date",
    billTo: "BILL TO", reference: "Reference", forInvoice: "For invoice", order: "Order", contract: "Contract", project: "Project",
    pos: "No.", item: "Description", quantity: "Qty", price: "Price", vat: "VAT", net: "Net",
    lineTotal: "Line total", tax: "VAT", gross: "Total", partials: "Partial payments received", of: "of",
    paid: "Already paid", payable: "Amount due", attachments: "Attachments",
    transfer: (iban: string, bic?: string) => `Please transfer the amount to IBAN ${iban}${bic ? `, BIC ${bic}` : ""}.`,
    vatId: "VAT ID", taxNumber: "Tax number",
    skonto: (percent: string, days: number) => `${percent}% discount for payment within ${days} days.`,
    units: { C62: "pcs", HUR: "hours", DAY: "days" } as Record<string, string>,
  },
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function unitLabel(unit: string, language: "de" | "en" = "de"): string {
  if (WORDS[language].units[unit]) return WORDS[language].units[unit]!;
  const labels: Record<string, string> = {
    C62: "Stück",
    HUR: "Stunde",
    DAY: "Tag",
    KGM: "kg",
    MTR: "m",
    LTR: "l",
    MTK: "m²",
    MTQ: "m³",
  };
  return labels[unit] || unit;
}

export async function writeInvoicePdf(invoice: Invoice, xml: string, documentInfo: InvoiceDocument = {}): Promise<Buffer> {
  const visual = await renderVisualPdf(invoice, documentInfo);
  const pdf = await PdfLibDocument.load(visual);
  pdf.setTitle(`Invoice ${invoice.number}`);
  pdf.setAuthor(invoice.seller.name);
  pdf.setSubject("EN 16931 invoice");
  pdf.setCreator(BRAND.name);
  pdf.setProducer(BRAND.name);
  const profile = invoice.profile ?? "en16931";
  // A ZUGFeRD PDF carries the CII form of the invoice. A UBL invoice is converted for the PDF only.
  let embedded = xml;
  if (!xml.includes("CrossIndustryInvoice")) {
    try {
      embedded = convertInvoiceXml(xml, "cii", profile);
    } catch {
      embedded = xml;
    }
  }
  const fileName = profile === "xrechnung" ? "xrechnung.xml" : "factur-x.xml";
  await pdf.attach(Buffer.from(embedded, "utf8"), fileName, {
    mimeType: "text/xml",
    description: "Invoice XML",
    creationDate: new Date(),
    modificationDate: new Date(),
    afRelationship: AFRelationship.Alternative,
  });
  addXmp(pdf, invoice, profile, fileName);
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

export function extractXmlFromPdf(pdf: Buffer): string | undefined {
  const raw = pdf.toString("latin1");
  const direct = findInvoiceXml(raw);
  if (direct) return direct;

  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const budget: InflateBudget = { left: PDF_INFLATE_TOTAL_MAX };
  let match: RegExpExecArray | null;
  while (budget.left > 0 && (match = streamPattern.exec(raw))) {
    const bytes = Buffer.from(match[1] ?? "", "latin1");
    const inflated = tryInflate(bytes, budget);
    if (!inflated) continue;
    const found = findInvoiceXml(inflated.toString("utf8")) ?? findInvoiceXml(inflated.toString("latin1"));
    if (found) return found;
  }
  return undefined;
}

export function extractPdfText(pdf: Buffer): string {
  const xml = extractXmlFromPdf(pdf);
  if (xml) return xml;
  const raw = pdf.toString("latin1");
  const chunks: string[] = [];
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const budget: InflateBudget = { left: PDF_INFLATE_TOTAL_MAX };
  let match: RegExpExecArray | null;
  while (budget.left > 0 && (match = streamPattern.exec(raw))) {
    const inflated = tryInflate(Buffer.from(match[1] ?? "", "latin1"), budget);
    const text = (inflated ?? Buffer.from(match[1] ?? "", "latin1")).toString("latin1");
    const pieces = [...text.matchAll(/\((?:\\.|[^\\)])*\)/g)].map((item) =>
      item[0].slice(1, -1).replace(/\\([()\\])/g, "$1"),
    );
    if (pieces.length) chunks.push(pieces.join(" "));
  }
  return chunks.join("\n").trim();
}

function addXmp(pdf: PdfLibDocument, invoice: Invoice, profile: string, fileName: string) {
  const now = new Date().toISOString();
  const conformance = profile === "minimum" ? "MINIMUM" : profile === "basicwl" ? "BASIC WL" : profile === "basic" ? "BASIC" : profile === "extended" ? "EXTENDED" : profile === "xrechnung" ? "XRECHNUNG" : "EN 16931";
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
      <pdfaid:part>3</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Invoice ${escapeXml(invoice.number)}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>${escapeXml(invoice.seller.name)}</rdf:li></rdf:Seq></dc:creator>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
      <pdf:Producer>${BRAND.name}</pdf:Producer>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
      <xmp:CreatorTool>${BRAND.name}</xmp:CreatorTool>
      <xmp:CreateDate>${now}</xmp:CreateDate>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
      <pdfaExtension:schemas>
        <rdf:Bag>
          <rdf:li rdf:parseType="Resource">
            <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
            <pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
            <pdfaSchema:prefix>fx</pdfaSchema:prefix>
            <pdfaSchema:property>
              <rdf:Seq>
${[["DocumentFileName", "The name of the embedded XML document"], ["DocumentType", "The type of the hybrid document in capital letters, e.g. INVOICE or ORDER"], ["Version", "The actual version of the standard applying to the embedded XML document"], ["ConformanceLevel", "The conformance level of the embedded XML document"]]
  .map(([name, text]) => `                <rdf:li rdf:parseType="Resource">
                  <pdfaProperty:name>${name}</pdfaProperty:name>
                  <pdfaProperty:valueType>Text</pdfaProperty:valueType>
                  <pdfaProperty:category>external</pdfaProperty:category>
                  <pdfaProperty:description>${text}</pdfaProperty:description>
                </rdf:li>`)
  .join("\n")}
              </rdf:Seq>
            </pdfaSchema:property>
          </rdf:li>
        </rdf:Bag>
      </pdfaExtension:schemas>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
      <fx:DocumentType>INVOICE</fx:DocumentType>
      <fx:DocumentFileName>${fileName}</fx:DocumentFileName>
      <fx:Version>1.0</fx:Version>
      <fx:ConformanceLevel>${conformance}</fx:ConformanceLevel>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const stream = pdf.context.stream(xmp, {
    Type: "Metadata",
    Subtype: "XML",
  });
  const ref = pdf.context.register(stream);
  pdf.catalog.set(PDFName.of("Metadata"), ref);
  pdf.catalog.set(PDFName.of("MarkInfo"), pdf.context.obj({ Marked: true }));
  // PDF/A: say which RGB the colours mean.
  const profileStream = pdf.context.flateStream(srgbProfile(), { N: 3 });
  const intent = pdf.context.obj({
    Type: "OutputIntent",
    S: "GTS_PDFA1",
    OutputConditionIdentifier: PDFString.of("sRGB IEC61966-2.1"),
    Info: PDFString.of("sRGB IEC61966-2.1"),
    DestOutputProfile: pdf.context.register(profileStream),
  });
  pdf.catalog.set(PDFName.of("OutputIntents"), pdf.context.obj([pdf.context.register(intent)]));
  void PDFString;
}

function renderVisualPdf(invoice: Invoice, documentInfo: InvoiceDocument): Promise<Buffer> {
  const language: "de" | "en" = invoice.language === "en" ? "en" : "de";
  const w = WORDS[language];
  // 22.12.2026 and 1.234,56 in German, 22 Dec 2026 and 1,234.56 in English.
  const germanDate = (iso?: string) => {
    if (language === "de") return germanDateText(iso);
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
    return match ? `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}` : (iso ?? "");
  };
  const germanMoney = (value: number) => (language === "de" ? germanMoneyText(value) : value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const totals = invoiceTotals(invoice);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, pdfVersion: "1.7" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk as Buffer));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font(readFileSync(FONT));
    const logo = logoBuffer(documentInfo.logo);
    if (logo) {
      try { doc.image(logo, 50, 40, { fit: [120, 42] }); } catch { /* keep the text header if the image cannot be drawn */ }
    }
    const headerTop = logo ? 88 : 48;
    doc.fillColor("#16324f").fontSize(20).text(invoice.seller.name || w.invoice, 50, headerTop);
    doc.fillColor("#5c6b7a").fontSize(10).text(
      `${invoice.seller.street}, ${invoice.seller.postcode} ${invoice.seller.city}`,
      50,
      headerTop + 26,
    );
    const kind = documentKind(invoice);
    const title = kind === "credit" ? w.credit : kind === "correction" ? w.correction : kind === "partial" ? w.partial : w.invoice;
    doc.fillColor("#16324f").fontSize(18).text(title, 360, headerTop, { width: 185, align: "right" });
    doc.fillColor("#1d1d1d").fontSize(10);
    doc.text(`${w.number}  ${invoice.number}`, 360, headerTop + 28, { width: 185, align: "right" });
    doc.text(`${w.date}  ${germanDate(invoice.issueDate)}`, 360, headerTop + 42, { width: 185, align: "right" });
    let headY = headerTop + 56;
    if (invoice.dueDate) { doc.text(`${w.due}  ${germanDate(invoice.dueDate)}`, 360, headY, { width: 185, align: "right" }); headY += 14; }
    if (invoice.periodStart || invoice.periodEnd) {
      doc.text(`${w.period}  ${germanDate(invoice.periodStart) || "…"} ${w.to} ${germanDate(invoice.periodEnd) || "…"}`, 300, headY, { width: 245, align: "right" });
      headY += 14;
    } else if (invoice.deliveryDate) { doc.text(`${w.delivery}  ${germanDate(invoice.deliveryDate)}`, 360, headY, { width: 185, align: "right" }); headY += 14; }

    const buyerTop = headerTop + 92;
    doc.fillColor("#5c6b7a").fontSize(9).text(w.billTo, 50, buyerTop);
    doc.fillColor("#1d1d1d").fontSize(11).text(invoice.buyer.name, 50, buyerTop + 14);
    doc.fontSize(10).text(invoice.buyer.street, 50, buyerTop + 30);
    doc.text(`${invoice.buyer.postcode} ${invoice.buyer.city}, ${invoice.buyer.country}`, 50, buyerTop + 44);
    if (invoice.buyerReference) doc.text(`${w.reference}: ${invoice.buyerReference}`, 50, buyerTop + 60);
    if (invoice.precedingInvoiceNumber) doc.text(`${w.forInvoice}: ${invoice.precedingInvoiceNumber}`, 50, buyerTop + 74);
    const references = [
      invoice.orderReference ? `${w.order}: ${invoice.orderReference}` : "",
      invoice.contractReference ? `${w.contract}: ${invoice.contractReference}` : "",
      invoice.projectReference ? `${w.project}: ${invoice.projectReference}` : "",
    ].filter(Boolean).join("   ");
    if (references) doc.text(references, 50, buyerTop + 88, { width: 495 });

    const tableTop = (logo ? 276 : 236) + (references ? 14 : 0);
    doc.rect(50, tableTop, 495, 22).fill("#16324f");
    doc.fillColor("#ffffff").fontSize(9);
    doc.text(w.pos, 58, tableTop + 6);
    doc.text(w.item, 100, tableTop + 6);
    doc.text(w.quantity, 300, tableTop + 6, { width: 50, align: "right" });
    doc.text(w.price, 360, tableTop + 6, { width: 70, align: "right" });
    doc.text(w.vat, 435, tableTop + 6, { width: 40, align: "right" });
    doc.text(w.net, 480, tableTop + 6, { width: 58, align: "right" });

    let y = tableTop + 30;
    doc.fillColor("#1d1d1d").fontSize(10);
    for (const line of invoice.lines) {
      doc.text(line.id, 58, y);
      doc.text(line.name, 100, y, { width: 190 });
      doc.text(`${line.quantity} ${unitLabel(line.unit, language)}`, 300, y, { width: 50, align: "right" });
      doc.text(germanMoney(line.netPrice) + ((line.discountPercent ?? 0) > 0 ? `  -${String(line.discountPercent).replace(".", ",")} %` : ""), 350, y, { width: 80, align: "right" });
      doc.text(`${line.vatRate}% ${lineCategory(line)}`, 435, y, { width: 40, align: "right" });
      doc.text(germanMoney(lineNet(line)), 480, y, { width: 58, align: "right" });
      y += 22;
      if (y > 640) {
        doc.addPage();
        y = 50;
      }
    }

    y += 12;
    doc.moveTo(340, y).lineTo(545, y).strokeColor("#d5dde6").stroke();
    y += 10;
    const sumRow = (label: string, value: number) => {
      if (y > 730) { doc.addPage(); y = 50; }
      doc.text(label, 300, y, { width: 150 });
      doc.text(`${germanMoney(value)} ${invoice.currency}`, 450, y, { width: 88, align: "right" });
      y += 16;
    };
    if (invoice.adjustments?.length) {
      sumRow(w.lineTotal, totals.lineTotal);
      for (const adjustment of invoice.adjustments) {
        sumRow(`${adjustment.reason} (${adjustment.vatRate} %)`.slice(0, 34), adjustment.kind === "charge" ? adjustment.amount : -adjustment.amount);
      }
    }
    sumRow(w.net, totals.net);
    sumRow(w.tax, totals.vat);
    y += 2;
    doc.fillColor("#16324f").fontSize(12).text(w.gross, 300, y, { width: 150 });
    doc.text(`${germanMoney(totals.gross)} ${invoice.currency}`, 430, y, { width: 108, align: "right" });
    if (totals.prepaid) {
      y += 20;
      doc.fillColor("#1d1d1d").fontSize(10);
      if (invoice.partialPayments?.length) {
        // Each partial payment with the tax it contains.
        doc.fillColor("#5c6b7a").fontSize(8).text(w.partials, 50, y);
        doc.text(w.net, 300, y, { width: 70, align: "right" });
        doc.text(w.vat, 380, y, { width: 60, align: "right" });
        doc.text(w.gross, 450, y, { width: 88, align: "right" });
        y += 12;
        doc.fillColor("#1d1d1d").fontSize(9);
        for (const part of invoice.partialPayments) {
          if (y > 740) { doc.addPage(); y = 50; }
          doc.text(`${part.number} ${w.of} ${germanDate(part.date)}`, 50, y, { width: 240 });
          doc.text(germanMoney(part.net), 300, y, { width: 70, align: "right" });
          doc.text(germanMoney(part.vat), 380, y, { width: 60, align: "right" });
          doc.text(germanMoney(part.gross), 450, y, { width: 88, align: "right" });
          y += 13;
        }
        y += 4;
        doc.fontSize(10);
      }
      sumRow(w.paid, -totals.prepaid);
      y += 2;
      doc.fillColor("#16324f").fontSize(12).text(w.payable, 300, y, { width: 150 });
      doc.text(`${germanMoney(totals.payable)} ${invoice.currency}`, 430, y, { width: 108, align: "right" });
    }

    doc.fillColor("#1d1d1d").fontSize(10);
    // Below the sums: the reason for a tax exemption or reverse charge (it must be readable on the invoice),
    // the attached files and the note.
    const english: Record<string, string> = { AE: "Reverse charge: the recipient owes the VAT.", K: "Intra-Community supply, exempt from VAT.", G: "Export, exempt from VAT.", E: "Exempt from VAT.", O: "Not subject to VAT." };
    const reasons = [...new Set(taxBreakdown(invoice).filter((group) => group.exemptionReason).map((group) => (language === "en" && english[group.category] ? `${english[group.category]} (${group.exemptionReason})` : group.exemptionReason)))].join(" ");
    const files = invoice.attachments?.length ? `${w.attachments}: ${invoice.attachments.map((file) => file.name).join(", ")}` : "";
    y += 30;
    doc.fillColor("#1d1d1d").fontSize(9);
    for (const extra of [reasons, files, fullNote(invoice)]) {
      if (!extra) continue;
      if (y > 720) { doc.addPage(); y = 50; }
      doc.text(extra, 50, y, { width: 495 });
      y = doc.y + 6;
    }
    doc.fontSize(10);
    let foot = Math.max(y + 16, 640);
    if (foot > 700) {
      doc.addPage();
      foot = 50;
    }
    const skonto = (invoice.skonto ?? []).map((step) => w.skonto(language === "de" ? String(step.percent).replace(".", ",") : String(step.percent), step.days)).join(" ");
    const termsText = [invoice.paymentTerms, skonto].filter(Boolean).join(" ");
    if (termsText) doc.text(termsText, 50, foot, { width: 495, height: 14, ellipsis: true });
    if (invoice.iban) doc.text(w.transfer(invoice.iban, invoice.bic), 50, foot + 16, { width: 495 });
    if (invoice.seller.vatId) doc.text(`${w.vatId} ${invoice.seller.vatId}`, 50, foot + 32);
    if (documentInfo.taxNumber) doc.text(`${w.taxNumber} ${documentInfo.taxNumber}`, 50, foot + 46);
    if (invoice.seller.email) doc.text(invoice.seller.email, 280, foot + 32);
    const legal = [
      documentInfo.registerCourt && documentInfo.registerNumber ? `${documentInfo.registerCourt}, ${documentInfo.registerNumber}` : "",
      documentInfo.managingDirectors ? `Geschäftsführung: ${documentInfo.managingDirectors}` : "",
      documentInfo.footer || "",
    ].filter(Boolean).join(" · ");
    if (legal) doc.fillColor("#5c6b7a").fontSize(8).text(legal, 50, 780, { width: 495 });
    doc.end();
  });
}

function findInvoiceXml(text: string): string | undefined {
  const ciiStart = text.indexOf("<rsm:CrossIndustryInvoice");
  const ciiStartPlain = text.indexOf("<CrossIndustryInvoice");
  const ublStart = text.indexOf("<Invoice");
  const creditStart = text.indexOf("<CreditNote");
  const start = [ciiStart, ciiStartPlain, ublStart, creditStart].filter((value) => value >= 0).sort((a, b) => a - b)[0];
  if (start == null) return undefined;
  const slice = text.slice(start);
  const endTag = slice.startsWith("<rsm:CrossIndustryInvoice")
    ? "</rsm:CrossIndustryInvoice>"
    : slice.startsWith("<CrossIndustryInvoice")
      ? "</CrossIndustryInvoice>"
      : slice.startsWith("<CreditNote")
        ? "</CreditNote>"
        : "</Invoice>";
  const end = slice.indexOf(endTag);
  if (end < 0) return undefined;
  return slice.slice(0, end + endTag.length);
}

// A packed stream in a PDF can unpack to many times its size. One stream may grow to this many bytes,
// and all streams of one file together to the second number. What goes beyond is left unread.
export const PDF_INFLATE_STREAM_MAX = 16 * 1024 * 1024;
export const PDF_INFLATE_TOTAL_MAX = 48 * 1024 * 1024;

type InflateBudget = { left: number };

function tryInflate(bytes: Buffer, budget: InflateBudget): Buffer | undefined {
  const limit = Math.min(PDF_INFLATE_STREAM_MAX, budget.left);
  if (limit <= 0) return undefined;
  try {
    const inflated = inflateSync(bytes, { maxOutputLength: limit });
    budget.left -= inflated.length;
    return inflated;
  } catch (error) {
    // A stream that hit the limit has used that much of the budget. Other errors mean it was not packed at all.
    if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") budget.left -= limit;
    return undefined;
  }
}

function logoBuffer(logo?: string): Buffer | undefined {
  if (!logo?.startsWith("data:image/")) return undefined;
  const comma = logo.indexOf(",");
  if (comma < 0) return undefined;
  return Buffer.from(logo.slice(comma + 1), "base64");
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

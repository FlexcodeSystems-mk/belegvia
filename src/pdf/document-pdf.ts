import { readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { germanDate, germanMoney, invoiceTotals, lineNet, type Invoice } from "../engine/invoice.js";

const FONT = path.join(process.cwd(), "assets", "fonts", "SourceSans3-Regular.ttf");

// Papers around the invoice that are no invoices themselves: quote, order confirmation, delivery note.
export type PaperKind = "quote" | "order" | "delivery";

const TITLES: Record<PaperKind, { de: string; en: string; number: [string, string]; intro: [string, string] }> = {
  quote: { de: "Angebot", en: "Quote", number: ["Angebot Nr.", "Quote no."], intro: ["Vielen Dank für Ihre Anfrage. Wir bieten Ihnen an:", "Thank you for your enquiry. We offer:"] },
  order: { de: "Auftragsbestätigung", en: "Order confirmation", number: ["Auftrag Nr.", "Order no."], intro: ["Vielen Dank für Ihren Auftrag. Wir bestätigen:", "Thank you for your order. We confirm:"] },
  delivery: { de: "Lieferschein", en: "Delivery note", number: ["Lieferschein Nr.", "Delivery note no."], intro: ["Wir liefern Ihnen:", "We deliver:"] },
};

export function renderPaper(kind: PaperKind, invoice: Invoice, options: { number?: string; validUntil?: string; footer?: string } = {}): Promise<Buffer> {
  const en = invoice.language === "en";
  const title = TITLES[kind];
  const money = (value: number) => (en ? value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : germanMoney(value));
  const date = (iso?: string) => (iso ? (en ? iso : germanDate(iso)) : "");
  const prices = kind !== "delivery";
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `${en ? title.en : title.de} ${options.number ?? invoice.number ?? ""}` } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk as Buffer));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font(readFileSync(FONT));
    doc.fillColor("#16324f").fontSize(20).text(invoice.seller?.name ?? "", 50, 48);
    doc.fillColor("#5c6b7a").fontSize(10).text(`${invoice.seller?.street ?? ""}, ${invoice.seller?.postcode ?? ""} ${invoice.seller?.city ?? ""}`, 50, 74);
    doc.fillColor("#16324f").fontSize(18).text(en ? title.en : title.de, 330, 48, { width: 215, align: "right" });
    doc.fillColor("#1d1d1d").fontSize(10);
    doc.text(`${title.number[en ? 1 : 0]}  ${options.number ?? invoice.number ?? ""}`, 330, 76, { width: 215, align: "right" });
    doc.text(`${en ? "Date" : "Datum"}  ${date(kind === "delivery" ? invoice.deliveryDate || invoice.issueDate : invoice.issueDate)}`, 330, 90, { width: 215, align: "right" });
    if (kind === "quote" && options.validUntil) doc.text(`${en ? "Valid until" : "Gültig bis"}  ${date(options.validUntil)}`, 330, 104, { width: 215, align: "right" });
    if (kind === "delivery" && invoice.number) doc.text(`${en ? "For invoice" : "Zur Rechnung"}  ${invoice.number}`, 330, 104, { width: 215, align: "right" });

    doc.fillColor("#5c6b7a").fontSize(9).text(en ? "To" : "An", 50, 140);
    doc.fillColor("#1d1d1d").fontSize(11).text(invoice.buyer?.name ?? "", 50, 154);
    doc.fontSize(10).text(invoice.buyer?.street ?? "", 50, 170);
    doc.text(`${invoice.buyer?.postcode ?? ""} ${invoice.buyer?.city ?? ""}, ${invoice.buyer?.country ?? ""}`, 50, 184);
    if (invoice.orderReference) doc.text(`${en ? "Your order" : "Ihre Bestellung"}: ${invoice.orderReference}`, 50, 200);
    doc.text(title.intro[en ? 1 : 0], 50, 228);

    let y = 254;
    doc.rect(50, y, 495, 22).fill("#16324f");
    doc.fillColor("#ffffff").fontSize(9);
    doc.text(en ? "Pos." : "Pos.", 58, y + 6);
    doc.text(en ? "Description" : "Leistung", 90, y + 6);
    doc.text(en ? "Quantity" : "Menge", prices ? 320 : 440, y + 6, { width: 60, align: "right" });
    if (prices) {
      doc.text(en ? "Price" : "Preis", 390, y + 6, { width: 60, align: "right" });
      doc.text(en ? "Net" : "Netto", 465, y + 6, { width: 70, align: "right" });
    }
    y += 30;
    doc.fillColor("#1d1d1d").fontSize(10);
    invoice.lines.forEach((line, index) => {
      if (y > 720) {
        doc.addPage();
        y = 50;
      }
      doc.text(String(index + 1), 58, y);
      doc.text(line.name, 90, y, { width: prices ? 220 : 340 });
      const bottom = doc.y;
      doc.text(`${line.quantity} ${line.unit === "HUR" ? (en ? "h" : "Std.") : line.unit === "C62" ? (en ? "pcs" : "Stück") : line.unit}`, prices ? 300 : 420, y, { width: 80, align: "right" });
      if (prices) {
        doc.text(money(Number(line.netPrice) || 0), 390, y, { width: 60, align: "right" });
        doc.text(money(lineNet(line)), 465, y, { width: 70, align: "right" });
      }
      y = Math.max(bottom, y + 14) + 6;
    });
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#d8dee4").stroke();
    y += 10;
    if (prices) {
      const totals = invoiceTotals(invoice);
      const row = (label: string, value: number, strong = false) => {
        doc.fontSize(strong ? 12 : 10).fillColor(strong ? "#16324f" : "#1d1d1d");
        doc.text(label, 330, y, { width: 120, align: "right" });
        doc.text(`${money(value)} ${invoice.currency || "EUR"}`, 455, y, { width: 90, align: "right" });
        y += strong ? 20 : 15;
      };
      row(en ? "Net" : "Netto", totals.net);
      row(en ? "VAT" : "Umsatzsteuer", totals.vat);
      row(en ? "Total" : "Gesamt", totals.gross, true);
    } else {
      doc.fontSize(10).fillColor("#1d1d1d").text(en ? "Goods received in full and in good order:" : "Ware vollständig und einwandfrei erhalten:", 50, y + 30);
      doc.moveTo(50, y + 90).lineTo(260, y + 90).strokeColor("#1d1d1d").stroke();
      doc.fontSize(9).fillColor("#5c6b7a").text(en ? "Date, signature" : "Datum, Unterschrift", 50, y + 94);
      y += 110;
    }
    if (invoice.note) doc.fontSize(10).fillColor("#1d1d1d").text(invoice.note, 50, y + 12, { width: 495 });
    if (kind !== "delivery" && invoice.paymentTerms) doc.fontSize(10).fillColor("#1d1d1d").text(invoice.paymentTerms, 50, doc.y + 8, { width: 495 });
    if (options.footer) doc.fontSize(8).fillColor("#5c6b7a").text(options.footer, 50, 780, { width: 495, align: "center" });
    doc.end();
  });
}

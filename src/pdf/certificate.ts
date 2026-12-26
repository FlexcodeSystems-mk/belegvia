import { readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { BRAND } from "../brand.js";
import type { Assessment } from "../engine/assessment.js";

const FONT = path.join(process.cwd(), "assets", "fonts", "SourceSans3-Regular.ttf");

export type CertificateData = {
  company: string;
  direction: "incoming" | "outgoing";
  number: string;
  issueDate: string;
  seller: string;
  buyer: string;
  gross: string;
  fileSha256: string;
  fileName?: string;
  checkedAt: string;
  validator: string;
  rules: string;
  rulesRelease: string;
  scenario?: string;
  second?: { tool: string; version?: string; valid: boolean; checkedAt: string };
  compare?: { readable: boolean; checked: number; differing: number };
  assessment: Assessment;
  chain: { at: string; action: string; hash: string }[];
  language: "de" | "en";
};

const COLORS: Record<Assessment["verdict"], string> = { ok: "#1F7A46", warnings: "#1F7A46", rule: "#8A5A00", content: "#9B2C2C", format: "#9B2C2C" };

const WORDS = {
  de: {
    title: "Prüfnachweis", incoming: "Eingangsrechnung", outgoing: "Ausgangsrechnung", number: "Rechnungsnummer", date: "Rechnungsdatum", seller: "Rechnungssteller", buyer: "Empfänger",
    gross: "Rechnungsbetrag", file: "Geprüfte Datei", hash: "Prüfsumme (SHA-256)", checked: "Geprüft am", by: "Geprüft mit", scenario: "Prüfszenario",
    second: "Zweitprüfung", valid: "gültig", invalid: "ungültig", compare: "Abgleich PDF und Datensatz", compareOk: "Werte geprüft, keine Abweichung", compareDiff: "abweichende Werte", compareNone: "PDF-Seite nicht lesbar, kein Abgleich",
    result: "Ergebnis", classes: { format: "Formatfehler", rule: "Geschäftsregelfehler", content: "Inhaltsfehler" }, warning: "Hinweis", findings: "Feststellungen", none: "Keine Feststellungen.",
    fix: "Abhilfe", chain: "Einträge im Archiv", legal: "Die Einordnung der Fehler folgt den Fehlerarten der Finanzverwaltung (Formatfehler, Geschäftsregelfehler, Inhaltsfehler). Dieser Nachweis hält fest, was wann und womit geprüft wurde. Er ersetzt keine steuerliche Beratung.",
    counts: (f: number, c: number, r: number, w: number) => `Formatfehler ${f} · Inhaltsfehler ${c} · Geschäftsregelfehler ${r} · Hinweise ${w}`,
  },
  en: {
    title: "Check certificate", incoming: "Received invoice", outgoing: "Issued invoice", number: "Invoice number", date: "Invoice date", seller: "Seller", buyer: "Buyer",
    gross: "Invoice total", file: "Checked file", hash: "Checksum (SHA-256)", checked: "Checked on", by: "Checked with", scenario: "Test scenario",
    second: "Second check", valid: "valid", invalid: "invalid", compare: "PDF against data", compareOk: "values checked, no difference", compareDiff: "differing values", compareNone: "PDF page not readable, no comparison",
    result: "Result", classes: { format: "Format error", rule: "Business rule error", content: "Content error" }, warning: "Note", findings: "Findings", none: "No findings.",
    fix: "Repair", chain: "Archive entries", legal: "The sorting of the errors follows the error kinds of the German tax administration (format, business rule and content errors). This certificate records what was checked, when and with what. It is not tax advice.",
    counts: (f: number, c: number, r: number, w: number) => `Format errors ${f} · Content errors ${c} · Business rule errors ${r} · Notes ${w}`,
  },
};

function stamp(iso: string, language: "de" | "en"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = language === "de" ? `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}` : date.toISOString().slice(0, 10);
  return `${day} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}

export function renderCertificate(data: CertificateData): Promise<Buffer> {
  const w = WORDS[data.language];
  const a = data.assessment;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `${w.title} ${data.number}`, Creator: BRAND.name } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk as Buffer));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font(readFileSync(FONT));
    doc.fillColor("#0F6E6B").fontSize(10).text(BRAND.name.toUpperCase(), 50, 46, { characterSpacing: 1.2 });
    doc.fillColor("#102033").fontSize(22).text(w.title, 50, 62);
    doc.fillColor("#5C6B7A").fontSize(10).text(`${data.direction === "incoming" ? w.incoming : w.outgoing} · ${data.company}`, 50, 90);

    const color = COLORS[a.verdict];
    doc.roundedRect(50, 116, 495, 62, 8).fillAndStroke("#F5F3EE", color);
    doc.fillColor(color).fontSize(15).text(data.language === "de" ? a.de : a.en, 64, 126, { width: 467 });
    doc.fillColor("#1B2430").fontSize(9.5).text(data.language === "de" ? a.consequenceDe : a.consequenceEn, 64, 146, { width: 467 });

    let y = 196;
    const row = (label: string, value: string) => {
      if (!value) return;
      doc.fillColor("#5C6B7A").fontSize(9).text(label, 50, y, { width: 150 });
      doc.fillColor("#1B2430").fontSize(9.5).text(value, 205, y, { width: 340 });
      y = Math.max(doc.y, y + 13) + 3;
    };
    row(w.number, data.number);
    row(w.date, data.issueDate);
    row(w.seller, data.seller);
    row(w.buyer, data.buyer);
    row(w.gross, data.gross);
    row(w.file, data.fileName ?? "");
    row(w.hash, data.fileSha256);
    row(w.checked, stamp(data.checkedAt, data.language));
    row(w.by, `KoSIT Validator ${data.validator}, ${data.rules} (${data.rulesRelease})`);
    row(w.scenario, data.scenario ?? "");
    if (data.second) row(w.second, `${data.second.tool} ${data.second.version ?? ""}: ${data.second.valid ? w.valid : w.invalid}, ${stamp(data.second.checkedAt, data.language)}`);
    if (data.compare) row(w.compare, !data.compare.readable ? w.compareNone : data.compare.differing ? `${data.compare.differing} ${w.compareDiff}` : `${data.compare.checked} ${w.compareOk}`);
    row(w.result, w.counts(a.counts.format, a.counts.content, a.counts.rule, a.counts.warnings));

    y += 8;
    doc.fillColor("#102033").fontSize(12).text(w.findings, 50, y);
    y = doc.y + 6;
    if (!a.findings.length) {
      doc.fillColor("#1B2430").fontSize(9.5).text(w.none, 50, y);
      y = doc.y + 6;
    }
    for (const finding of a.findings.slice(0, 40)) {
      if (y > 730) {
        doc.addPage();
        y = 50;
      }
      const label = finding.severity === "warning" ? w.warning : w.classes[finding.errorClass];
      doc.fillColor(finding.severity === "warning" ? "#5C6B7A" : COLORS[finding.errorClass === "rule" ? "rule" : "content"]).fontSize(8.5)
        .text(`${label}${finding.mandatory ? ` · § 14 Abs. 4 ${finding.mandatory} UStG` : ""} · ${finding.id}`, 50, y, { width: 495 });
      doc.fillColor("#1B2430").fontSize(9.5).text(data.language === "de" ? finding.de : finding.en, 50, doc.y + 1, { width: 495 });
      const fix = data.language === "de" ? finding.fixDe : finding.fixEn;
      if (fix && finding.severity === "error") doc.fillColor("#5C6B7A").fontSize(9).text(`${w.fix}: ${fix}`, 50, doc.y + 1, { width: 495 });
      y = doc.y + 8;
    }

    if (y > 660) {
      doc.addPage();
      y = 50;
    }
    doc.fillColor("#102033").fontSize(12).text(w.chain, 50, y + 4);
    y = doc.y + 4;
    for (const entry of data.chain.slice(-12)) {
      doc.fillColor("#1B2430").fontSize(8.5).text(`${stamp(entry.at, data.language)}  ${entry.action}  ${entry.hash}`, 50, y, { width: 495 });
      y = doc.y + 2;
    }
    doc.fillColor("#5C6B7A").fontSize(8).text(w.legal, 50, Math.min(Math.max(y + 14, doc.y + 14), 770), { width: 495 });
    doc.end();
  });
}

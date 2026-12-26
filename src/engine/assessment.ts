import type { Finding } from "./rules.js";

// The three kinds of error the tax office tells apart (letters of the Federal Ministry of Finance of
// 15 October 2025 and later): the file is no e-invoice at all, the file breaks a technical rule,
// or a detail that VAT law requires is missing or wrong. This sorting is a help for the reader, not tax advice.
export type ErrorClass = "format" | "rule" | "content";
export type FindingSource = "own" | "official" | "second" | "compare";

export type AssessedFinding = Finding & {
  source: FindingSource;
  errorClass: ErrorClass;
  // The required detail under section 14 (4) of the VAT Act that the finding touches, for example "Nr. 2".
  mandatory?: string;
  // What the sender has to change, in plain words.
  fixDe?: string;
  fixEn?: string;
  // The field of the entry form that belongs to the finding.
  field?: string;
};

export type Verdict = "ok" | "warnings" | "rule" | "content" | "format";

export type Assessment = {
  verdict: Verdict;
  de: string;
  en: string;
  consequenceDe: string;
  consequenceEn: string;
  counts: { format: number; rule: number; content: number; warnings: number };
  findings: AssessedFinding[];
};

type Detail = { pattern: RegExp; mandatory?: string; field?: string; de: string; en: string };

// Rule numbers of EN 16931 and XRechnung with the detail they protect and the way to repair it.
const DETAILS: Detail[] = [
  { pattern: /^BR-0?2$/, mandatory: "Nr. 4", field: "number", de: "Eine fortlaufende Rechnungsnummer eintragen.", en: "Enter a consecutive invoice number." },
  { pattern: /^BR-0?3$/, mandatory: "Nr. 3", field: "issueDate", de: "Das Rechnungsdatum eintragen.", en: "Enter the invoice date." },
  { pattern: /^BR-0?(1|4)$/, de: "Rechnungsart und Kennung des Formats prüfen. Das erledigt in der Regel ein Update der Rechnungssoftware.", en: "Check the invoice type and the format identifier. An update of the invoicing software usually solves this." },
  { pattern: /^BR-0?5$/, field: "currency", de: "Die Währung als dreistelligen Code eintragen, zum Beispiel EUR.", en: "Enter the currency as a three-letter code, for example EUR." },
  { pattern: /^BR-0?(6|8|9)$|^BR-DE-(1|2|3|4|5|6|7)$|^BR-CO-26$/, mandatory: "Nr. 1", field: "seller", de: "Name und vollständige Anschrift des Rechnungsstellers ergänzen (Straße, Postleitzahl, Ort, Land) sowie eine Kontaktperson mit Telefon und E-Mail.", en: "Complete the seller's name and full address (street, postcode, city, country) and a contact with phone and email." },
  { pattern: /^BR-(0?7|10|11)$|^BR-DE-(8|9|10|11)$/, mandatory: "Nr. 1", field: "buyer", de: "Name und vollständige Anschrift des Rechnungsempfängers ergänzen.", en: "Complete the buyer's name and full address." },
  { pattern: /^BR-CO-0?(6|9)$|^BR-DE-16$|^BR-(S|AE|E|Z|G|IC|K)-0?[234]$|^BT-3[12]$/, mandatory: "Nr. 2", field: "seller.vatId", de: "Die Steuernummer oder die Umsatzsteuer-Identifikationsnummer des Rechnungsstellers eintragen, mit Länderkürzel.", en: "Enter the seller's tax number or VAT ID, with the country prefix." },
  { pattern: /^BR-(2[1-6])$|^BR-DE-(13|14)$/, mandatory: "Nr. 5", field: "lines", de: "Jede Position braucht Bezeichnung, Menge, Einheit und Nettopreis.", en: "Every line needs a name, a quantity, a unit and a net price." },
  { pattern: /^BR-16$/, mandatory: "Nr. 5", field: "lines", de: "Die Rechnung braucht mindestens eine Position.", en: "The invoice needs at least one line." },
  { pattern: /^BR-CO-0?3$|^BR-(IC)-1[12]$|^PERIOD-DATE$|^BR-(29|30)$/, mandatory: "Nr. 6", field: "deliveryDate", de: "Das Leistungsdatum oder den Leistungszeitraum eintragen. Das Ende darf nicht vor dem Beginn liegen.", en: "Enter the delivery date or the service period. The end must not be before the start." },
  { pattern: /^BR-(1[2-5])$|^BR-CO-1[0-36]$|^BR-(S|AE|E|Z|G|IC|K)-0?8$/, mandatory: "Nr. 7", field: "totals", de: "Die Summen neu berechnen lassen: Nettobeträge je Steuersatz, Summe der Positionen und Gesamtbetrag müssen zusammenpassen.", en: "Have the totals recalculated: net amounts per rate, the sum of the lines and the grand total must agree." },
  { pattern: /^BR-CO-1[4578]$|^BR-(4[5-8])$|^BR-(S|AE|E|Z|G|IC|K)-(0?[5679]|10)$|^BR-DE-14$/, mandatory: "Nr. 8", field: "vat", de: "Steuersatz und Steuerbetrag prüfen. Bei steuerfreien Umsätzen und bei Steuerschuld des Empfängers gehört der Grund der Befreiung in die Rechnung.", en: "Check the tax rate and the tax amount. Exempt sales and reverse charge need the reason for the exemption on the invoice." },
  { pattern: /^BR-(3[1-9]|4[0-4])$|^ALLOWANCE-TOO-HIGH$|^LINE-DISCOUNT$/, mandatory: "Nr. 7", field: "adjustments", de: "Jeder Zu- oder Abschlag braucht Betrag, Grund und Steuersatz. Im Voraus vereinbarte Minderungen müssen genannt sein.", en: "Every charge or discount needs an amount, a reason and a tax rate. Reductions agreed in advance must be stated." },
  { pattern: /^BR-DE-15$|^BT-10$/, field: "buyerReference", de: "Die Leitweg-ID oder die Referenz des Käufers eintragen. Der Empfänger nennt sie auf Anfrage.", en: "Enter the Leitweg-ID or the buyer reference. The recipient names it on request." },
  { pattern: /^BR-DE-(1|17|18)$|^BR-CO-25$|^SKONTO$/, field: "payment", de: "Zahlungsbedingungen prüfen: Fälligkeit oder Zahlungsziel eintragen, Skonto in der vorgeschriebenen Schreibweise.", en: "Check the payment terms: enter a due date or terms, and cash discount in the prescribed notation." },
  { pattern: /^BR-(49|50|51|61)$|^BR-DE-(19|20|23|24|25)$|^PAY-(IBAN|BIC)$|^BR-CO-27$/, field: "iban", de: "Die Bankverbindung prüfen: IBAN vollständig und mit richtiger Prüfziffer, BIC mit 8 oder 11 Zeichen.", en: "Check the bank details: a complete IBAN with a correct check digit, a BIC with 8 or 11 characters." },
  { pattern: /^BR-CL-|^BR-DE-(21|22)$|^ATTACHMENT-/, de: "Ein Code oder ein Anhang ist nicht zulässig (Einheit, Land, Währung, Dateityp oder Dateiname). Bitte einen Wert aus der amtlichen Codeliste verwenden.", en: "A code or an attachment is not allowed (unit, country, currency, file type or file name). Use a value from the official code list." },
  { pattern: /^PREPAID-TOO-HIGH$|^BR-CO-16$/, field: "prepaid", de: "Der bereits gezahlte Betrag darf den Rechnungsbetrag nicht übersteigen.", en: "The amount already paid must not be higher than the invoice total." },
];

const FORMAT_IDS = /^(OFFICIAL-XML|OFFICIAL-REPORT|DE-PROFILE|XML-|FORMAT-|cvc-|SAX|NO-SCENARIO|FX-SCH-|SECOND-XML)/i;

export function classify(finding: Finding, source: FindingSource): AssessedFinding {
  const id = finding.id.trim();
  if (FORMAT_IDS.test(id) || /not well-formed|wohlgeformt|schema|XSD/i.test(`${finding.en} ${finding.de}`) && !/^BR-/.test(id)) {
    return {
      ...finding,
      source,
      errorClass: "format",
      fixDe: "Die Datei entspricht nicht dem vorgeschriebenen Aufbau. Bitte die Rechnung aus einem Programm erzeugen, das XRechnung oder ZUGFeRD ab Version 2.0.1 (nicht MINIMUM oder BASIC WL) schreibt.",
      fixEn: "The file does not have the required structure. Create the invoice with software that writes XRechnung or ZUGFeRD from version 2.0.1 (not MINIMUM or BASIC WL).",
    };
  }
  // Own rules carry a suffix for the exact field (BR-06-STREET). The detail is found by the rule itself.
  const base = id.replace(/^(BR-(?:[A-Z]{1,3}-)?\d+)-[A-Z].*$/, "$1");
  const detail = DETAILS.find((item) => item.pattern.test(id)) ?? DETAILS.find((item) => item.pattern.test(base));
  if (source === "compare") {
    return { ...finding, source, errorClass: "content", fixDe: "PDF und Datensatz müssen dasselbe sagen. Maßgeblich ist der Datensatz. Bitte eine Rechnung senden, bei der beide übereinstimmen.", fixEn: "PDF and data must say the same. The data is what counts. Send an invoice where both agree." };
  }
  return {
    ...finding,
    source,
    errorClass: detail?.mandatory ? "content" : "rule",
    mandatory: detail?.mandatory,
    field: detail?.field,
    fixDe: detail?.de ?? "Die genannte Regel verletzt. Bitte die Rechnung im Rechnungsprogramm korrigieren und neu erzeugen.",
    fixEn: detail?.en ?? "The named rule is broken. Correct the invoice in the invoicing software and create it again.",
  };
}

const HEADLINES: Record<Verdict, [string, string, string, string]> = {
  ok: ["Alle Prüfungen bestanden.", "All checks passed.", "Die Datei ist eine E-Rechnung und zeigt keine Fehler.", "The file is an e-invoice and shows no errors."],
  warnings: ["Bestanden, mit Hinweisen.", "Passed, with notes.", "Die Datei ist eine E-Rechnung. Die Hinweise sollten geprüft werden, verhindern die Verarbeitung aber nicht.", "The file is an e-invoice. The notes should be looked at but do not stop processing."],
  rule: ["Technische Regel verletzt.", "A technical rule is broken.", "Die Datei bleibt eine E-Rechnung. Der Fehler betrifft keine Pflichtangabe nach § 14 Abs. 4 UStG. Der Absender sollte ihn dennoch beheben.", "The file remains an e-invoice. The error does not touch a detail required by section 14 (4) of the VAT Act. The sender should still repair it."],
  content: ["Pflichtangabe fehlt oder ist falsch.", "A required detail is missing or wrong.", "Es liegt keine ordnungsgemäße Rechnung vor. Für den Vorsteuerabzug sollte eine berichtigte E-Rechnung angefordert werden.", "This is not a proper invoice. For the input tax deduction a corrected e-invoice should be requested."],
  format: ["Keine gültige E-Rechnung.", "Not a valid e-invoice.", "Die Datei erfüllt das vorgeschriebene Format nicht und gilt als sonstige Rechnung. Bitte eine korrekte E-Rechnung anfordern.", "The file does not meet the required format and counts as another kind of invoice. Request a correct e-invoice."],
};

export function assess(groups: { source: FindingSource; findings: Finding[] }[]): Assessment {
  const seen = new Set<string>();
  const findings: AssessedFinding[] = [];
  for (const group of groups) {
    for (const finding of group.findings) {
      // The same rule reported by two checkers is shown once, from the first that named it.
      const key = `${finding.id}|${finding.severity}`;
      if (group.source !== "own" && /^BR-|^PEPPOL-/.test(finding.id) && seen.has(key)) continue;
      seen.add(key);
      findings.push(classify(finding, group.source));
    }
  }
  const errors = findings.filter((finding) => finding.severity === "error");
  const counts = {
    format: errors.filter((finding) => finding.errorClass === "format").length,
    rule: errors.filter((finding) => finding.errorClass === "rule").length,
    content: errors.filter((finding) => finding.errorClass === "content").length,
    warnings: findings.filter((finding) => finding.severity === "warning").length,
  };
  const verdict: Verdict = counts.format ? "format" : counts.content ? "content" : counts.rule ? "rule" : counts.warnings ? "warnings" : "ok";
  const order = { format: 0, content: 1, rule: 2 } as const;
  findings.sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error") || order[a.errorClass] - order[b.errorClass]);
  const [de, en, consequenceDe, consequenceEn] = HEADLINES[verdict];
  return { verdict, de, en, consequenceDe, consequenceEn, counts, findings };
}

// The repair notes for a letter to the sender: one line per different note, worst first.
export function repairNotes(assessment: Assessment, language: "de" | "en" = "de", limit = 12): string[] {
  const notes: string[] = [];
  for (const finding of assessment.findings) {
    if (finding.severity !== "error") continue;
    const fix = language === "de" ? finding.fixDe : finding.fixEn;
    const line = `${finding.id}${finding.mandatory ? ` (§ 14 Abs. 4 ${finding.mandatory} UStG)` : ""}: ${fix}`;
    if (fix && !notes.some((note) => note.endsWith(fix))) notes.push(line);
    if (notes.length >= limit) break;
  }
  return notes;
}

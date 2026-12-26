import { checkBic, checkIban, checkVatId } from "./checks.js";
import {
  documentKind,
  ATTACHMENT_MAX_COUNT,
  ATTACHMENT_TYPES,
  invoiceTotals,
  taxBreakdown,
  lineCategory,
  defaultExemptionReason,
  normalizeInvoice,
  lineNeedsExemption,
  lineNet,
  type Invoice,
} from "./invoice.js";

export type Finding = {
  id: string;
  severity: "error" | "warning";
  de: string;
  en: string;
};

export type RuleContext = {
  existingNumbers?: string[];
  knownIbans?: Record<string, string>;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const COUNTRY = /^[A-Z]{2}$/;

export function checkInvoice(input: Invoice, context: RuleContext = {}): Finding[] {
  const invoice = normalizeInvoice(input);
  const findings: Finding[] = [];

  // Rule numbers follow EN 16931: BR-02 number, BR-03 date, BR-05 currency, BR-06 to BR-11 the two parties.
  requireText(findings, "BR-02", invoice.number, "Die Rechnungsnummer fehlt.", "The invoice number is missing.");
  if (invoice.number && context.existingNumbers?.includes(invoice.number)) {
    findings.push({
      id: "DUP-01",
      severity: "error",
      de: "Diese Rechnungsnummer ist in dieser Firma schon vorhanden.",
      en: "This invoice number already exists in this company.",
    });
  }
  if (!ISO_DATE.test(invoice.issueDate) || Number.isNaN(Date.parse(invoice.issueDate))) {
    findings.push({
      id: "BR-03",
      severity: "error",
      de: "Das Rechnungsdatum fehlt oder ist ungültig.",
      en: "The invoice date is missing or invalid.",
    });
  }
  if (!CURRENCY.test(invoice.currency)) {
    findings.push({
      id: "BR-05",
      severity: "error",
      de: "Die Währung muss ein dreistelliger Code sein.",
      en: "The currency must be a three-letter code.",
    });
  }

  checkParty(findings, "seller", invoice.seller, "Verkäufer", "Seller");
  checkParty(findings, "buyer", invoice.buyer, "Käufer", "Buyer");

  if (!invoice.lines.length) {
    findings.push({
      id: "BR-16",
      severity: "error",
      de: "Die Rechnung braucht mindestens eine Position.",
      en: "The invoice needs at least one line.",
    });
  }

  invoice.lines.forEach((line, index) => {
    const label = line.id || String(index + 1);
    if (!line.id) {
      findings.push({
        id: "BR-21",
        severity: "error",
        de: `Position ${label}: die Positionsnummer fehlt.`,
        en: `Line ${label}: the line number is missing.`,
      });
    }
    if (!(line.quantity > 0)) {
      findings.push({
        id: "BR-22",
        severity: "error",
        de: `Position ${label}: die Menge muss größer als null sein.`,
        en: `Line ${label}: the quantity must be greater than zero.`,
      });
    }
    if (!line.unit) {
      findings.push({
        id: "BR-23",
        severity: "error",
        de: `Position ${label}: die Einheit fehlt.`,
        en: `Line ${label}: the unit is missing.`,
      });
    }
    if (!line.name.trim()) {
      findings.push({
        id: "BR-24",
        severity: "error",
        de: `Position ${label}: die Bezeichnung fehlt.`,
        en: `Line ${label}: the item name is missing.`,
      });
    }
    if (!(line.netPrice >= 0)) {
      findings.push({
        id: "BR-25",
        severity: "error",
        de: `Position ${label}: der Nettopreis ist ungültig.`,
        en: `Line ${label}: the net price is invalid.`,
      });
    }
    const category = lineCategory(line);
    if (category === "S" && ![7, 19].includes(line.vatRate)) {
      findings.push({
        id: "BR-S-08",
        severity: "warning",
        de: `Position ${label}: der Steuersatz ist nicht 7 oder 19.`,
        en: `Line ${label}: the VAT rate is not 7 or 19.`,
      });
    }
    if (category !== "S" && line.vatRate !== 0) {
      findings.push({
        id: "BR-Z-05",
        severity: "error",
        de: `Position ${label}: diese Steuerkategorie braucht den Satz 0.`,
        en: `Line ${label}: this tax category needs a zero rate.`,
      });
    }
    if (lineNeedsExemption(category) && !(line.exemptionReason || invoice.exemptionReason || defaultExemptionReason(category)).trim()) {
      findings.push({
        id: "BR-E-10",
        severity: "error",
        de: `Position ${label}: der Grund für die Steuerbefreiung fehlt.`,
        en: `Line ${label}: the tax exemption reason is missing.`,
      });
    }
    if ((line.discountPercent ?? 0) < 0 || (line.discountPercent ?? 0) > 100) {
      findings.push({
        id: "LINE-DISCOUNT",
        severity: "error",
        de: `Position ${label}: der Rabatt muss zwischen 0 und 100 liegen.`,
        en: `Line ${label}: the discount must be between 0 and 100.`,
      });
    }
    if (lineNet(line) < 0) {
      findings.push({
        id: "BR-26",
        severity: "error",
        de: `Position ${label}: der Nettobetrag ist ungültig.`,
        en: `Line ${label}: the line net amount is invalid.`,
      });
    }
  });

  if (invoice.periodStart && !ISO_DATE.test(invoice.periodStart) || invoice.periodEnd && !ISO_DATE.test(invoice.periodEnd)) {
    findings.push({
      id: "PERIOD-DATE",
      severity: "error",
      de: "Der Leistungszeitraum braucht gültige Daten.",
      en: "The service period needs valid dates.",
    });
  } else if (invoice.periodStart && invoice.periodEnd && invoice.periodEnd < invoice.periodStart) {
    findings.push({
      id: "BR-29",
      severity: "error",
      de: "Der Leistungszeitraum endet vor seinem Beginn.",
      en: "The service period ends before it starts.",
    });
  }
  for (const adjustment of input.adjustments ?? []) {
    const label = adjustment.kind === "allowance" ? "Rabatt" : "Zuschlag";
    if (!(Number(adjustment.amount) > 0)) {
      findings.push({
        id: adjustment.kind === "allowance" ? "BR-31" : "BR-36",
        severity: "error",
        de: `${label} auf die Rechnung: der Betrag muss größer als null sein.`,
        en: `Invoice ${adjustment.kind}: the amount must be greater than zero.`,
      });
    }
    if (!String(adjustment.reason ?? "").trim()) {
      findings.push({
        id: adjustment.kind === "allowance" ? "BR-33" : "BR-38",
        severity: "error",
        de: `${label} auf die Rechnung: der Grund fehlt.`,
        en: `Invoice ${adjustment.kind}: the reason is missing.`,
      });
    }
  }
  if (taxBreakdown(invoice).some((group) => group.basis < 0)) {
    findings.push({
      id: "ALLOWANCE-TOO-HIGH",
      severity: "error",
      de: "Ein Rabatt auf die Rechnung ist höher als die Positionen mit demselben Steuersatz.",
      en: "An invoice allowance is higher than the lines with the same tax rate.",
    });
  }
  const attachments = input.attachments ?? [];
  if (attachments.length > ATTACHMENT_MAX_COUNT) {
    findings.push({
      id: "ATTACHMENT-COUNT",
      severity: "error",
      de: `Höchstens ${ATTACHMENT_MAX_COUNT} Anlagen je Rechnung.`,
      en: `At most ${ATTACHMENT_MAX_COUNT} attachments per invoice.`,
    });
  }
  const names = new Set<string>();
  for (const attachment of attachments) {
    if (!ATTACHMENT_TYPES[attachment.mime]) {
      findings.push({
        id: "BR-CL-24",
        severity: "error",
        de: `Anlage ${attachment.name}: dieser Dateityp ist in einer E-Rechnung nicht erlaubt. Erlaubt sind PDF, PNG, JPEG, CSV, XLSX und ODS.`,
        en: `Attachment ${attachment.name}: this file type is not allowed in an e-invoice. Allowed are PDF, PNG, JPEG, CSV, XLSX and ODS.`,
      });
    }
    const key = attachment.name.toLowerCase();
    if (names.has(key)) {
      findings.push({
        id: "BR-DE-22",
        severity: "error",
        de: `Anlage ${attachment.name}: jeder Dateiname darf nur einmal vorkommen.`,
        en: `Attachment ${attachment.name}: each file name may appear only once.`,
      });
    }
    names.add(key);
  }
  if (attachments.length > 1 && invoice.profile !== "xrechnung") {
    findings.push({
      id: "ATTACHMENT-ONE",
      severity: "error",
      de: "Im ZUGFeRD-Format nimmt die amtliche Prüfung nur eine Anlage an. Fassen Sie die Dateien in einer PDF-Datei zusammen oder wählen Sie das Profil XRechnung.",
      en: "In the ZUGFeRD format the official check accepts one attachment only. Merge the files into one PDF or choose the XRechnung profile.",
    });
  }
  if (attachments.length && ["minimum", "basicwl", "basic"].includes(invoice.profile ?? "")) {
    findings.push({
      id: "ATTACHMENT-PROFILE",
      severity: "warning",
      de: "Dieses Profil kann keine Anlagen tragen. Sie fehlen in der XML-Datei. Wählen Sie EN 16931 oder XRechnung.",
      en: "This profile cannot carry attachments. They are missing in the XML file. Choose EN 16931 or XRechnung.",
    });
  }
  // The reduced profiles have no place for some details. They are left out of the XML, so the user is told.
  if (["minimum", "basicwl", "basic"].includes(invoice.profile ?? "")) {
    const dropped = [
      invoice.projectReference ? ["Projekt", "project"] : undefined,
      invoice.seller?.contactName || invoice.seller?.phone ? ["Ansprechperson und Telefon", "contact person and phone"] : undefined,
      invoice.bic ? ["BIC", "BIC"] : undefined,
      invoice.profile === "minimum" && invoice.note ? ["Hinweis", "note"] : undefined,
      invoice.profile === "minimum" && invoice.contractReference ? ["Vertrag", "contract"] : undefined,
    ].filter((item): item is string[] => Boolean(item));
    if (dropped.length) {
      findings.push({
        id: "PROFILE-DROPS",
        severity: "warning",
        de: `Dieses Profil kann diese Angaben nicht tragen, sie fehlen in der XML-Datei: ${dropped.map((item) => item[0]).join(", ")}. Mit EN 16931 oder XRechnung bleiben sie erhalten.`,
        en: `This profile cannot carry these details, they are missing in the XML file: ${dropped.map((item) => item[1]).join(", ")}. EN 16931 or XRechnung keeps them.`,
      });
    }
  }
  for (const item of input.skonto ?? []) {
    if (!(Number(item.days) > 0) || !(Number(item.percent) > 0) || Number(item.percent) >= 100) {
      findings.push({
        id: "SKONTO",
        severity: "error",
        de: "Skonto braucht eine Frist in Tagen und einen Satz zwischen 0 und 100.",
        en: "A cash discount needs a number of days and a rate between 0 and 100.",
      });
    }
  }

  const totals = invoiceTotals(invoice);
  if (totals.prepaid > totals.gross + 0.001) {
    findings.push({
      id: "PREPAID-TOO-HIGH",
      severity: "error",
      de: "Die bereits gezahlten Beträge sind höher als der Rechnungsbetrag.",
      en: "The amount already paid is higher than the invoice total.",
    });
  }
  if (totals.gross < 0) {
    findings.push({
      id: "BR-CO-15",
      severity: "error",
      de: "Der Rechnungsbetrag ist ungültig.",
      en: "The invoice total is invalid.",
    });
  }

  if (invoice.iban) {
    const iban = checkIban(invoice.iban);
    if (!iban.ok) {
      findings.push({
        id: "PAY-IBAN",
        severity: "error",
        de: `IBAN: ${iban.reason}`,
        en: `IBAN: ${iban.reason}`,
      });
    } else {
      const known = context.knownIbans?.[invoice.seller.name];
      if (known && known !== iban.iban) {
        findings.push({
          id: "PAY-IBAN-CHANGE",
          severity: "warning",
          de: "Die IBAN dieses Verkäufers hat sich gegenüber der letzten Rechnung geändert.",
          en: "This seller's IBAN differs from the last invoice.",
        });
      }
    }
  }
  if (invoice.bic) {
    const bic = checkBic(invoice.bic);
    if (!bic.ok) {
      findings.push({
        id: "PAY-BIC",
        severity: "error",
        de: `BIC: ${bic.reason}`,
        en: `BIC: ${bic.reason}`,
      });
    }
  }

  const kind = documentKind(invoice);
  if ((kind === "credit" || kind === "correction") && !invoice.precedingInvoiceNumber?.trim()) {
    findings.push({
      id: "BT-25",
      severity: "error",
      de: "Die Gutschrift oder Korrektur braucht die Nummer der ursprünglichen Rechnung.",
      en: "The credit note or correction needs the original invoice number.",
    });
  }

  if (invoice.profile === "xrechnung") checkXrechnung(findings, invoice);

  return findings;
}

const XRECHNUNG_TYPE_CODES = new Set(["326", "380", "381", "384", "389", "875", "876", "877"]);

function checkXrechnung(findings: Finding[], invoice: Invoice) {
  requireText(findings, "BR-DE-15", invoice.buyerReference ?? "", "Die Leitweg-ID oder Käuferreferenz fehlt.", "The buyer reference is missing.");
  requireText(findings, "BR-DE-2", invoice.seller.contactName ?? "", "Der Ansprechpartner des Verkäufers fehlt.", "The seller contact name is missing.");
  requireText(findings, "BR-DE-6", invoice.seller.phone ?? "", "Die Telefonnummer des Verkäufers fehlt.", "The seller phone number is missing.");
  requireText(findings, "BR-DE-7", invoice.seller.email ?? "", "Die E-Mail-Adresse des Verkäufers fehlt.", "The seller email is missing.");
  requireText(findings, "BT-49", invoice.buyer.email ?? "", "Die elektronische Adresse des Käufers fehlt.", "The buyer electronic address is missing.");
  requireText(findings, "BT-34", invoice.seller.email ?? "", "Die elektronische Adresse des Verkäufers fehlt.", "The seller electronic address is missing.");
  if (!invoice.seller.vatId && !invoice.seller.taxNumber) {
    findings.push({
      id: "BR-DE-16",
      severity: "error",
      de: "Der Verkäufer braucht eine USt-IdNr. oder eine Steuernummer.",
      en: "The seller needs a VAT ID or a tax number.",
    });
  }
  if (!invoice.iban) {
    findings.push({
      id: "BR-DE-1",
      severity: "error",
      de: "Die XRechnung braucht Zahlungsangaben mit IBAN.",
      en: "The XRechnung needs payment instructions with an IBAN.",
    });
  }
  const typeCode = invoice.typeCode ?? "380";
  if (!XRECHNUNG_TYPE_CODES.has(typeCode)) {
    findings.push({
      id: "BR-DE-17",
      severity: "error",
      de: "Dieser Rechnungstyp ist für die XRechnung nicht erlaubt.",
      en: "This invoice type is not allowed for XRechnung.",
    });
  }
  if (invoice.currency !== "EUR") {
    findings.push({
      id: "BR-DE-CURRENCY",
      severity: "warning",
      de: "Öffentliche Auftraggeber erwarten in der Regel Euro.",
      en: "Public buyers usually expect euro.",
    });
  }
}

export function hasErrors(findings: Finding[]): boolean {
  return findings.some((finding) => finding.severity === "error");
}

function checkParty(
  findings: Finding[],
  side: "seller" | "buyer",
  party: Invoice["seller"],
  deName: string,
  enName: string,
) {
  const prefix = side === "seller" ? "BR-08" : "BR-10";
  requireText(findings, side === "seller" ? "BR-06" : "BR-07", party.name, `${deName}: der Name fehlt.`, `${enName}: the name is missing.`);
  requireText(findings, `${prefix}-STREET`, party.street, `${deName}: die Straße fehlt.`, `${enName}: the street is missing.`);
  requireText(findings, `${prefix}-POST`, party.postcode, `${deName}: die Postleitzahl fehlt.`, `${enName}: the postcode is missing.`);
  requireText(findings, `${prefix}-CITY`, party.city, `${deName}: der Ort fehlt.`, `${enName}: the city is missing.`);
  if (!COUNTRY.test(party.country)) {
    findings.push({
      id: side === "seller" ? "BR-09" : "BR-11",
      severity: "error",
      de: `${deName}: das Land muss ein zweistelliger Code sein.`,
      en: `${enName}: the country must be a two-letter code.`,
    });
  }
  if (party.vatId) {
    const vat = checkVatId(party.vatId);
    if (!vat.ok) {
      findings.push({
        id: side === "seller" ? "BR-CO-09" : "BR-CO-10",
        severity: "error",
        de: `${deName}: ${vat.reason}`,
        en: `${enName}: ${vat.reason}`,
      });
    }
  } else if (side === "seller") {
    findings.push({
      id: "BR-DE-16",
      severity: "warning",
      de: "Die USt-IdNr. des Verkäufers fehlt.",
      en: "The seller VAT ID is missing.",
    });
  }
}

function requireText(findings: Finding[], id: string, value: string, de: string, en: string) {
  if (!value?.trim()) findings.push({ id, severity: "error", de, en });
}

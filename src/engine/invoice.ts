export type Party = {
  name: string;
  street: string;
  postcode: string;
  city: string;
  country: string;
  vatId?: string;
  taxNumber?: string;
  // Register number of the company (for example "HRB 12345"), field BT-30.
  legalId?: string;
  email?: string;
  phone?: string;
  contactName?: string;
};

export type VatCategory = "S" | "Z" | "E" | "AE" | "K" | "G" | "O";

export type InvoiceLine = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  netPrice: number;
  vatRate: number;
  vatCategory?: VatCategory;
  discountPercent?: number;
  exemptionReason?: string;
  // Trades: this line is labour (work, travel, machine time), not material. Used for the labour share on the invoice.
  labour?: boolean;
};

export type InvoiceProfile =
  | "minimum"
  | "basicwl"
  | "basic"
  | "en16931"
  | "extended"
  | "xrechnung";

// "partial" is a partial or down-payment invoice (Abschlagsrechnung, type 326).
export type DocumentKind = "invoice" | "credit" | "correction" | "partial";

// A charge (for example freight) or an allowance (a discount) on the whole invoice, outside the lines.
export type DocumentAdjustment = {
  kind: "charge" | "allowance";
  reason: string;
  amount: number;
  vatRate: number;
  vatCategory?: VatCategory;
};

// A file that travels inside the invoice, for example a time sheet. The content is either given
// as base64 ("data") or kept in the archive under its SHA-256 ("sha256").
export type InvoiceAttachment = {
  name: string;
  mime: string;
  description?: string;
  data?: string;
  sha256?: string;
  size?: number;
};

// The file types EN 16931 allows inside an invoice (BT-125).
export const ATTACHMENT_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "text/csv": "csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
};
export const ATTACHMENT_MAX_COUNT = 5;
export const ATTACHMENT_MAX_BYTES = 1_500_000;

// Where archived attachment files come from. A store registers itself here.
const attachmentSources: ((sha256: string) => Buffer | undefined)[] = [];
export function addAttachmentSource(source: (sha256: string) => Buffer | undefined) {
  attachmentSources.push(source);
  if (attachmentSources.length > 20) attachmentSources.shift();
}

// The content of an attachment as base64, from the invoice itself or from the archive.
export function attachmentData(attachment: InvoiceAttachment): string | undefined {
  if (attachment.data) return attachment.data;
  if (!attachment.sha256) return undefined;
  for (let index = attachmentSources.length - 1; index >= 0; index -= 1) {
    const found = attachmentSources[index]!(attachment.sha256);
    if (found) return found.toString("base64");
  }
  return undefined;
}

function cleanAttachments(input: unknown): InvoiceAttachment[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const list = input
    .filter((item) => item && (item.data || item.sha256))
    .map((item: Partial<InvoiceAttachment>) => ({
      name: String(item.name ?? "Anlage").replace(/[^\p{L}\p{N}. _-]+/gu, "_").slice(0, 120) || "Anlage",
      mime: String(item.mime ?? "").toLowerCase().split(";")[0]!.trim(),
      description: item.description ? String(item.description).slice(0, 200) : undefined,
      data: item.data ? String(item.data).replace(/\s+/g, "") : undefined,
      sha256: item.sha256 && /^[a-f0-9]{64}$/.test(item.sha256) ? item.sha256 : undefined,
      size: item.size == null ? undefined : Number(item.size) || undefined,
    }));
  return list.length ? list : undefined;
}

// What was received on one partial invoice, split into net and tax, for the final invoice.
export type PartialPayment = { number: string; date: string; net: number; vat: number; gross: number };

// Cash discount: pay within "days" and take "percent" off.
export type Skonto = { days: number; percent: number };

export type Invoice = {
  number: string;
  issueDate: string;
  dueDate?: string;
  deliveryDate?: string;
  currency: string;
  typeCode?: string;
  kind?: DocumentKind;
  profile?: InvoiceProfile;
  buyerReference?: string;
  paymentTerms?: string;
  note?: string;
  exemptionReason?: string;
  precedingInvoiceNumber?: string;
  precedingInvoiceDate?: string;
  // The period the invoice covers, for services and subscriptions.
  periodStart?: string;
  periodEnd?: string;
  // The buyer's order number, the contract and the project the invoice belongs to.
  orderReference?: string;
  contractReference?: string;
  projectReference?: string;
  adjustments?: DocumentAdjustment[];
  skonto?: Skonto[];
  // Already paid before this invoice, for example by partial invoices. Lowers the amount due.
  prepaidAmount?: number;
  // The partial invoices a final invoice settles. Shown on the PDF and named in the note.
  partialPayments?: PartialPayment[];
  attachments?: InvoiceAttachment[];
  // The language of the readable PDF. The XML data is the same in every language.
  language?: "de" | "en";
  seller: Party;
  buyer: Party;
  lines: InvoiceLine[];
  iban?: string;
  bic?: string;
  // Foreign currency: units of the invoice currency for one euro on the invoice date (as the ECB publishes it).
  // Only used to state totals in euro in the reports. The invoice itself stays in its own currency.
  exchangeRate?: number;
};

export type TaxBreakdown = {
  category: string;
  rate: number;
  basis: number;
  tax: number;
  exemptionReason?: string;
};

const ZERO_RATE = new Set<VatCategory>(["Z", "E", "AE", "K", "G", "O"]);

export function lineCategory(line: InvoiceLine): VatCategory {
  if (line.vatCategory) return line.vatCategory;
  return line.vatRate === 0 ? "Z" : "S";
}

export function lineNeedsExemption(category: string): boolean {
  return category !== "S" && category !== "Z";
}

export function defaultExemptionReason(category: string): string {
  if (category === "AE") return "Steuerschuldnerschaft des Leistungsempfängers";
  if (category === "K") return "Innergemeinschaftliche Lieferung";
  if (category === "E") return "Steuerbefreite Leistung";
  if (category === "G") return "Ausfuhrlieferung";
  if (category === "O") return "Nicht im Anwendungsbereich der Umsatzsteuer";
  return "";
}

export function exemptionCode(category: string): string | undefined {
  if (category === "AE") return "VATEX-EU-AE";
  if (category === "K") return "VATEX-EU-IC";
  if (category === "G") return "VATEX-EU-G";
  if (category === "O") return "VATEX-EU-O";
  return undefined;
}

export function documentTypeCode(invoice: Invoice): string {
  if (invoice.typeCode) return invoice.typeCode;
  if (invoice.kind === "credit") return "381";
  if (invoice.kind === "correction") return "384";
  if (invoice.kind === "partial") return "326";
  const profile = invoice.profile ?? "en16931";
  return profile === "minimum" || profile === "basicwl" ? "751" : "380";
}

export function documentKind(invoice: Invoice): DocumentKind {
  if (invoice.kind) return invoice.kind;
  if (invoice.typeCode === "381") return "credit";
  if (invoice.typeCode === "384") return "correction";
  if (invoice.typeCode === "326") return "partial";
  return "invoice";
}

export function normalizeInvoice(invoice: Invoice): Invoice {
  const kind = documentKind(invoice);
  return {
    ...invoice,
    kind,
    typeCode: documentTypeCode({ ...invoice, kind }),
    adjustments: cleanAdjustments(invoice.adjustments),
    skonto: cleanSkonto(invoice.skonto),
    attachments: cleanAttachments(invoice.attachments),
    prepaidAmount: invoice.prepaidAmount == null ? undefined : Math.max(roundMoney(finite(invoice.prepaidAmount)), 0) || undefined,
    exchangeRate: invoice.exchangeRate != null && finite(invoice.exchangeRate) > 0 ? finite(invoice.exchangeRate) : undefined,
    lines: (Array.isArray(invoice.lines) ? invoice.lines : []).map((line) => {
      const category = lineCategory(line);
      const reason = line.exemptionReason || invoice.exemptionReason || defaultExemptionReason(category);
      return {
        ...line,
        // Values from outside can arrive as text. Amounts are always stored as numbers.
        id: String(line.id ?? ""),
        name: String(line.name ?? ""),
        unit: String(line.unit || "C62"),
        quantity: finite(line.quantity),
        netPrice: finite(line.netPrice),
        discountPercent: line.discountPercent == null ? undefined : Math.min(Math.max(finite(line.discountPercent), 0), 100),
        labour: line.labour ? true : undefined,
        vatCategory: category,
        vatRate: category === "S" ? finite(line.vatRate) : 0,
        exemptionReason: lineNeedsExemption(category) ? reason : line.exemptionReason,
      };
    }),
  };
}

export function lineNet(line: InvoiceLine): number {
  const discount = Math.min(Math.max(line.discountPercent ?? 0, 0), 100);
  return roundMoney(line.quantity * line.netPrice * (1 - discount / 100));
}

// The unit price after discount keeps four decimals, so quantity times price still gives the line total.
export function discountedUnitPrice(line: InvoiceLine): number {
  const discount = Math.min(Math.max(line.discountPercent ?? 0, 0), 100);
  return Math.round((line.netPrice * (1 - discount / 100) + Number.EPSILON) * 10000) / 10000;
}

// Prices are written with two decimals, or up to four when they are needed.
export function priceText(value: number): string {
  const text = value.toFixed(4).replace(/0{1,2}$/, "");
  return text;
}

export function discountFromPrices(gross: number, allowance: number): number | undefined {
  if (!(gross > 0) || !(allowance > 0)) return undefined;
  return Math.round((allowance / gross) * 10000) / 100;
}

export function vatCategory(rate: number): string {
  return rate === 0 ? "Z" : "S";
}

export function adjustmentCategory(adjustment: DocumentAdjustment): VatCategory {
  if (adjustment.vatCategory) return adjustment.vatCategory;
  return adjustment.vatRate === 0 ? "Z" : "S";
}

function cleanAdjustments(input: unknown): DocumentAdjustment[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const list = input
    .map((item: Partial<DocumentAdjustment>) => {
      const category = adjustmentCategory({ kind: "charge", reason: "", amount: 0, vatRate: finite(item?.vatRate), vatCategory: item?.vatCategory });
      return {
        kind: item?.kind === "allowance" ? ("allowance" as const) : ("charge" as const),
        reason: String(item?.reason ?? "").trim() || (item?.kind === "allowance" ? "Rabatt" : "Zuschlag"),
        amount: roundMoney(finite(item?.amount)),
        vatRate: category === "S" ? finite(item?.vatRate) : 0,
        vatCategory: category,
      };
    })
    .filter((item) => item.amount > 0);
  return list.length ? list : undefined;
}

function cleanSkonto(input: unknown): Skonto[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const list = input
    .map((item: Partial<Skonto>) => ({ days: Math.round(finite(item?.days)), percent: Math.round(finite(item?.percent) * 100) / 100 }))
    .filter((item) => item.days > 0 && item.percent > 0 && item.percent < 100);
  return list.length ? list : undefined;
}

// The cash discount as a sentence, for the PDF and for formats without a fixed form.
export function skontoText(skonto: Skonto[] | undefined): string {
  return (skonto ?? [])
    .map((item) => `${String(item.percent).replace(".", ",")} % Skonto bei Zahlung innerhalb von ${item.days} Tagen.`)
    .join(" ");
}

// The cash discount in the fixed form that XRechnung expects (rule BR-DE-18), one entry per line.
export function skontoCode(skonto: Skonto[] | undefined): string {
  return (skonto ?? []).map((item) => `#SKONTO#TAGE=${item.days}#PROZENT=${item.percent.toFixed(2)}#`).join("\n");
}

export function readSkontoCode(text: string | undefined): { skonto?: Skonto[]; rest?: string } {
  if (!text) return {};
  const found: Skonto[] = [];
  const rest = text
    .replace(/#SKONTO#TAGE=(\d+)#PROZENT=(\d+(?:\.\d+)?)(?:#BASISBETRAG=-?\d+(?:\.\d+)?)?#/g, (_all, days: string, percent: string) => {
      found.push({ days: Number(days), percent: Number(percent) });
      return "";
    })
    // The plain sentence this tool writes for profiles without the coded form.
    .replace(/(\d+(?:,\d+)?) % Skonto bei Zahlung innerhalb von (\d+) Tagen\.?/g, (_all, percent: string, days: string) => {
      found.push({ days: Number(days), percent: Number(percent.replace(",", ".")) });
      return "";
    })
    .replace(/\n{2,}/g, "\n")
    .replace(/ {2,}/g, " ")
    .trim();
  return { skonto: found.length ? found : undefined, rest: rest || undefined };
}

export function taxBreakdown(invoice: Invoice): TaxBreakdown[] {
  const groups = new Map<string, TaxBreakdown>();
  for (const adjustment of invoice.adjustments ?? []) {
    const category = adjustmentCategory(adjustment);
    const key = `${category}:${adjustment.vatRate}`;
    const current = groups.get(key) ?? { category, rate: adjustment.vatRate, basis: 0, tax: 0 };
    current.basis = roundMoney(current.basis + (adjustment.kind === "charge" ? adjustment.amount : -adjustment.amount));
    const reason = invoice.exemptionReason || defaultExemptionReason(category);
    if (reason && lineNeedsExemption(category)) current.exemptionReason = reason;
    groups.set(key, current);
  }
  for (const line of invoice.lines) {
    const category = lineCategory(line);
    const key = `${category}:${line.vatRate}`;
    const current = groups.get(key) ?? { category, rate: line.vatRate, basis: 0, tax: 0 };
    current.basis = roundMoney(current.basis + lineNet(line));
    const reason = line.exemptionReason || invoice.exemptionReason || defaultExemptionReason(category);
    if (reason) current.exemptionReason = reason;
    groups.set(key, current);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    tax: ZERO_RATE.has(group.category as VatCategory) ? 0 : roundMoney(group.basis * (group.rate / 100)),
  }));
}

export type InvoiceTotals = {
  // Sum of the lines.
  lineTotal: number;
  allowances: number;
  charges: number;
  // Lines minus allowances plus charges: the amount the tax is worked out on.
  net: number;
  vat: number;
  gross: number;
  prepaid: number;
  // What is still to pay: gross minus what was paid before.
  payable: number;
};

export function invoiceTotals(invoice: Invoice): InvoiceTotals {
  const lineTotal = roundMoney(invoice.lines.reduce((sum, line) => sum + lineNet(line), 0));
  const adjustments = invoice.adjustments ?? [];
  const allowances = roundMoney(adjustments.filter((item) => item.kind === "allowance").reduce((sum, item) => sum + item.amount, 0));
  const charges = roundMoney(adjustments.filter((item) => item.kind === "charge").reduce((sum, item) => sum + item.amount, 0));
  const net = roundMoney(lineTotal - allowances + charges);
  const vat = roundMoney(taxBreakdown(invoice).reduce((sum, group) => sum + group.tax, 0));
  const gross = roundMoney(net + vat);
  const prepaid = roundMoney(Math.max(invoice.prepaidAmount ?? 0, 0));
  return { lineTotal, allowances, charges, net, vat, gross, prepaid, payable: roundMoney(gross - prepaid) };
}

// 2026-12-22 becomes 22.12.2026. Anything else is returned unchanged.
export function germanDate(iso: string | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return match ? `${match[3]}.${match[2]}.${match[1]}` : (iso ?? "");
}

export function germanMoney(value: number): string {
  const [whole, cents] = Math.abs(value).toFixed(2).split(".");
  return `${value < 0 ? "-" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${cents}`;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function finite(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

// Trades: the part of the invoice that is labour, as private customers need it for their tax return (section 35a EStG).
export function labourShare(invoice: Invoice): { net: number; vat: number; gross: number } | undefined {
  const lines = (invoice.lines ?? []).filter((line) => line.labour);
  if (!lines.length) return undefined;
  const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  let net = 0;
  let vat = 0;
  for (const line of lines) {
    const amount = lineNet(line);
    net += amount;
    vat += (amount * (Number(line.vatRate) || 0)) / 100;
  }
  return { net: round(net), vat: round(vat), gross: round(round(net) + round(vat)) };
}

export function labourNote(invoice: Invoice): string {
  const share = labourShare(invoice);
  if (!share) return "";
  const currency = invoice.currency || "EUR";
  if (invoice.language === "en") {
    return `Labour included in the invoice total: ${share.net.toFixed(2)} ${currency} net, ${share.vat.toFixed(2)} ${currency} VAT, ${share.gross.toFixed(2)} ${currency} gross (section 35a of the German Income Tax Act).`;
  }
  return `Im Rechnungsbetrag enthaltene Lohn- und Arbeitskosten: ${germanMoney(share.net)} ${currency} netto, ${germanMoney(share.vat)} ${currency} Umsatzsteuer, ${germanMoney(share.gross)} ${currency} brutto (§ 35a EStG).`;
}

// The free text of the invoice together with the labour sentence, as it goes into the file and onto the PDF.
export function fullNote(invoice: Invoice): string {
  const labour = labourNote(invoice);
  const note = String(invoice.note ?? "").trim();
  if (!labour || note.includes(labour)) return note;
  return note ? `${note}\n${labour}` : labour;
}

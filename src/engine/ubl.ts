import { create } from "xmlbuilder2";
import { XMLParser } from "fast-xml-parser";
import { fullNote,
  adjustmentCategory,
  attachmentData,
  readSkontoCode,
  discountFromPrices,
  priceText,
  discountedUnitPrice,
  documentTypeCode,
  exemptionCode,
  invoiceTotals,
  lineCategory,
  lineNeedsExemption,
  lineNet,
  taxBreakdown,
  type Invoice,
  type Party,
  type VatCategory,
} from "./invoice.js";
import { paymentTermsText } from "./cii.js";
import { guidelineFor, profileFromGuideline } from "./profiles.js";

const NS = {
  invoice: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  cac: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
};

export function writeUbl(invoice: Invoice): string {
  const totals = invoiceTotals(invoice);
  const profile = invoice.profile ?? "en16931";
  const credit = documentTypeCode(invoice) === "381";
  const doc = create({ version: "1.0", encoding: "UTF-8" }).ele(credit ? "CreditNote" : "Invoice", {
    xmlns: credit ? "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2" : NS.invoice,
    "xmlns:cac": NS.cac,
    "xmlns:cbc": NS.cbc,
  });

  doc.ele("cbc:CustomizationID").txt(guidelineFor(profile));
  if (profile === "xrechnung") {
    doc.ele("cbc:ProfileID").txt("urn:fdc:peppol.eu:2017:poacc:billing:01:1.0");
  }
  doc.ele("cbc:ID").txt(invoice.number);
  doc.ele("cbc:IssueDate").txt(invoice.issueDate);
  if (invoice.dueDate && !credit) doc.ele("cbc:DueDate").txt(invoice.dueDate);
  doc.ele(credit ? "cbc:CreditNoteTypeCode" : "cbc:InvoiceTypeCode").txt(documentTypeCode(invoice));
  if (fullNote(invoice)) doc.ele("cbc:Note").txt(fullNote(invoice));
  doc.ele("cbc:DocumentCurrencyCode").txt(invoice.currency);
  if (invoice.buyerReference) doc.ele("cbc:BuyerReference").txt(invoice.buyerReference);
  if (invoice.periodStart || invoice.periodEnd) {
    const period = doc.ele("cac:InvoicePeriod");
    if (invoice.periodStart) period.ele("cbc:StartDate").txt(invoice.periodStart);
    if (invoice.periodEnd) period.ele("cbc:EndDate").txt(invoice.periodEnd);
  }
  if (invoice.orderReference) doc.ele("cac:OrderReference").ele("cbc:ID").txt(invoice.orderReference);
  if (invoice.precedingInvoiceNumber) {
    const reference = doc.ele("cac:BillingReference").ele("cac:InvoiceDocumentReference");
    reference.ele("cbc:ID").txt(invoice.precedingInvoiceNumber);
    if (invoice.precedingInvoiceDate) reference.ele("cbc:IssueDate").txt(invoice.precedingInvoiceDate);
  }

  if (invoice.contractReference) doc.ele("cac:ContractDocumentReference").ele("cbc:ID").txt(invoice.contractReference);
  (invoice.attachments ?? []).forEach((attachment, index) => {
    const data = attachmentData(attachment);
    if (!data) return;
    const node = doc.ele("cac:AdditionalDocumentReference");
    node.ele("cbc:ID").txt(`Anlage-${index + 1}`);
    node.ele("cbc:DocumentDescription").txt(attachment.description || attachment.name);
    node.ele("cac:Attachment").ele("cbc:EmbeddedDocumentBinaryObject", { mimeCode: attachment.mime, filename: attachment.name }).txt(data);
  });
  // A credit note has no project element in UBL 2.1.
  if (invoice.projectReference && !credit) doc.ele("cac:ProjectReference").ele("cbc:ID").txt(invoice.projectReference);

  // An invoice that is outside the scope of VAT must not name VAT IDs (rule BR-O-02).
  const outOfScope = invoice.lines.length > 0 && invoice.lines.every((line) => lineCategory(line) === "O");
  writeParty(doc.ele("cac:AccountingSupplierParty").ele("cac:Party"), invoice.seller, true, outOfScope);
  writeParty(doc.ele("cac:AccountingCustomerParty").ele("cac:Party"), invoice.buyer, false, outOfScope);

  // A tax-free delivery to another EU country must name the country the goods go to (rule BR-IC-12).
  const euDelivery = invoice.lines.some((line) => lineCategory(line) === "K") && Boolean(invoice.buyer.country);
  if (invoice.deliveryDate || euDelivery) {
    const delivery = doc.ele("cac:Delivery");
    if (invoice.deliveryDate) delivery.ele("cbc:ActualDeliveryDate").txt(invoice.deliveryDate);
    if (euDelivery) {
      const shipTo = delivery.ele("cac:DeliveryLocation").ele("cac:Address");
      shipTo.ele("cbc:StreetName").txt(invoice.buyer.street);
      shipTo.ele("cbc:CityName").txt(invoice.buyer.city);
      shipTo.ele("cbc:PostalZone").txt(invoice.buyer.postcode);
      shipTo.ele("cac:Country").ele("cbc:IdentificationCode").txt(invoice.buyer.country);
    }
  }

  if (invoice.iban) {
    const means = doc.ele("cac:PaymentMeans");
    means.ele("cbc:PaymentMeansCode").txt("58");
    const account = means.ele("cac:PayeeFinancialAccount");
    account.ele("cbc:ID").txt(invoice.iban.replace(/\s+/g, ""));
    if (invoice.bic) {
      account.ele("cac:FinancialInstitutionBranch").ele("cbc:ID").txt(invoice.bic.replace(/\s+/g, ""));
    }
  }
  if (invoice.paymentTerms || invoice.skonto?.length || profile === "xrechnung") {
    doc.ele("cac:PaymentTerms").ele("cbc:Note").txt(paymentTermsText(invoice.paymentTerms ?? "Zahlbar ohne Abzug.", invoice, profile));
  }
  for (const adjustment of invoice.adjustments ?? []) {
    const node = doc.ele("cac:AllowanceCharge");
    node.ele("cbc:ChargeIndicator").txt(adjustment.kind === "charge" ? "true" : "false");
    node.ele("cbc:AllowanceChargeReason").txt(adjustment.reason);
    node.ele("cbc:Amount", { currencyID: invoice.currency }).txt(adjustment.amount.toFixed(2));
    const category = node.ele("cac:TaxCategory");
    category.ele("cbc:ID").txt(adjustmentCategory(adjustment));
    category.ele("cbc:Percent").txt(adjustment.vatRate.toFixed(2));
    category.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT");
  }

  const taxTotal = doc.ele("cac:TaxTotal");
  taxTotal.ele("cbc:TaxAmount", { currencyID: invoice.currency }).txt(totals.vat.toFixed(2));
  for (const group of taxBreakdown(invoice)) {
    const subtotal = taxTotal.ele("cac:TaxSubtotal");
    subtotal.ele("cbc:TaxableAmount", { currencyID: invoice.currency }).txt(group.basis.toFixed(2));
    subtotal.ele("cbc:TaxAmount", { currencyID: invoice.currency }).txt(group.tax.toFixed(2));
    const category = subtotal.ele("cac:TaxCategory");
    category.ele("cbc:ID").txt(group.category);
    category.ele("cbc:Percent").txt(group.rate.toFixed(2));
    if (lineNeedsExemption(group.category) && group.exemptionReason) {
      // The schema wants the code before the text.
      const code = exemptionCode(group.category);
      if (code) category.ele("cbc:TaxExemptionReasonCode").txt(code);
      category.ele("cbc:TaxExemptionReason").txt(group.exemptionReason);
    }
    category.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT");
  }

  const monetary = doc.ele("cac:LegalMonetaryTotal");
  monetary.ele("cbc:LineExtensionAmount", { currencyID: invoice.currency }).txt(totals.lineTotal.toFixed(2));
  monetary.ele("cbc:TaxExclusiveAmount", { currencyID: invoice.currency }).txt(totals.net.toFixed(2));
  monetary.ele("cbc:TaxInclusiveAmount", { currencyID: invoice.currency }).txt(totals.gross.toFixed(2));
  if (totals.allowances) monetary.ele("cbc:AllowanceTotalAmount", { currencyID: invoice.currency }).txt(totals.allowances.toFixed(2));
  if (totals.charges) monetary.ele("cbc:ChargeTotalAmount", { currencyID: invoice.currency }).txt(totals.charges.toFixed(2));
  if (totals.prepaid) monetary.ele("cbc:PrepaidAmount", { currencyID: invoice.currency }).txt(totals.prepaid.toFixed(2));
  monetary.ele("cbc:PayableAmount", { currencyID: invoice.currency }).txt(totals.payable.toFixed(2));

  for (const line of invoice.lines) {
    const item = doc.ele(credit ? "cac:CreditNoteLine" : "cac:InvoiceLine");
    item.ele("cbc:ID").txt(line.id);
    item.ele(credit ? "cbc:CreditedQuantity" : "cbc:InvoicedQuantity", { unitCode: line.unit }).txt(String(line.quantity));
    item.ele("cbc:LineExtensionAmount", { currencyID: invoice.currency }).txt(lineNet(line).toFixed(2));
    const product = item.ele("cac:Item");
    product.ele("cbc:Name").txt(line.name);
    const tax = product.ele("cac:ClassifiedTaxCategory");
    tax.ele("cbc:ID").txt(lineCategory(line));
    if (lineCategory(line) !== "O") tax.ele("cbc:Percent").txt(line.vatRate.toFixed(2));
    tax.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT");
    // The discount is part of the price: list price, discount per unit, and the price after discount.
    const price = item.ele("cac:Price");
    price.ele("cbc:PriceAmount", { currencyID: invoice.currency }).txt(priceText(discountedUnitPrice(line)));
    if ((line.discountPercent ?? 0) > 0) {
      const allowance = price.ele("cac:AllowanceCharge");
      allowance.ele("cbc:ChargeIndicator").txt("false");
      allowance.ele("cbc:Amount", { currencyID: invoice.currency }).txt(priceText(line.netPrice - discountedUnitPrice(line)));
      allowance.ele("cbc:BaseAmount", { currencyID: invoice.currency }).txt(priceText(line.netPrice));
    }
  }

  return doc.end({ prettyPrint: true });
}

export function readUbl(xml: string): Invoice {
  const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });
  const parsed = parser.parse(xml);
  const root = parsed.Invoice ?? parsed.CreditNote;
  if (!root) throw new Error("The file is not a UBL invoice.");
  const credit = Boolean(parsed.CreditNote);

  const payment = root.PaymentMeans;
  const account = payment?.PayeeFinancialAccount;
  const typeCode = text(credit ? root.CreditNoteTypeCode : root.InvoiceTypeCode) || (credit ? "381" : undefined);
  const reference = root.BillingReference?.InvoiceDocumentReference;
  const terms = readSkontoCode(root.PaymentTerms?.Note ? text(asArray(root.PaymentTerms)[0]?.Note ?? root.PaymentTerms.Note) : undefined);
  const documentAttachments = asArray(root.AdditionalDocumentReference)
    .filter((item: Record<string, any>) => item?.Attachment?.EmbeddedDocumentBinaryObject != null)
    .map((item: Record<string, any>) => {
      const object = item.Attachment.EmbeddedDocumentBinaryObject;
      return {
        name: String(object?.["@_filename"] ?? text(item.ID) ?? "Anlage"),
        mime: String(object?.["@_mimeCode"] ?? ""),
        description: item.DocumentDescription ? text(item.DocumentDescription) : undefined,
        data: String(typeof object === "object" ? object["#text"] ?? "" : object).replace(/\s+/g, ""),
      };
    })
    .filter((item) => item.data);
  const documentAdjustments = asArray(root.AllowanceCharge).map((item: Record<string, any>) => ({
    kind: text(item.ChargeIndicator) === "true" ? ("charge" as const) : ("allowance" as const),
    reason: text(item.AllowanceChargeReason) || text(item.AllowanceChargeReasonCode),
    amount: Number(text(item.Amount)),
    vatRate: Number(text(item.TaxCategory?.Percent) || 0),
    vatCategory: (text(item.TaxCategory?.ID) || undefined) as VatCategory | undefined,
  }));
  return {
    number: text(root.ID),
    issueDate: text(root.IssueDate),
    dueDate: root.DueDate ? text(root.DueDate) : undefined,
    deliveryDate: root.Delivery?.ActualDeliveryDate ? text(root.Delivery.ActualDeliveryDate) : undefined,
    currency: text(root.DocumentCurrencyCode),
    typeCode,
    kind: typeCode === "381" || credit ? "credit" : typeCode === "384" ? "correction" : typeCode === "326" ? "partial" : "invoice",
    periodStart: root.InvoicePeriod?.StartDate ? text(root.InvoicePeriod.StartDate) : undefined,
    periodEnd: root.InvoicePeriod?.EndDate ? text(root.InvoicePeriod.EndDate) : undefined,
    orderReference: root.OrderReference?.ID ? text(root.OrderReference.ID) : undefined,
    contractReference: root.ContractDocumentReference?.ID ? text(root.ContractDocumentReference.ID) : undefined,
    projectReference: root.ProjectReference?.ID ? text(root.ProjectReference.ID) : undefined,
    adjustments: documentAdjustments.length ? documentAdjustments : undefined,
    attachments: documentAttachments.length ? documentAttachments : undefined,
    skonto: terms.skonto,
    prepaidAmount: root.LegalMonetaryTotal?.PrepaidAmount ? Number(text(root.LegalMonetaryTotal.PrepaidAmount)) || undefined : undefined,
    profile: profileFromGuideline(text(root.CustomizationID)),
    buyerReference: root.BuyerReference ? text(root.BuyerReference) : undefined,
    paymentTerms: terms.rest,
    precedingInvoiceNumber: reference?.ID ? text(reference.ID) : undefined,
    precedingInvoiceDate: reference?.IssueDate ? text(reference.IssueDate) : undefined,
    seller: readParty(root.AccountingSupplierParty?.Party),
    buyer: readParty(root.AccountingCustomerParty?.Party),
    iban: account?.ID ? text(account.ID) : undefined,
    bic: account?.FinancialInstitutionBranch?.ID ? text(account.FinancialInstitutionBranch.ID) : undefined,
    lines: asArray(credit ? root.CreditNoteLine : root.InvoiceLine).map((line) => readUblLine(line, credit)),
  };
}

function readUblLine(line: Record<string, any>, credit: boolean) {
  const quantityNode = credit ? line.CreditedQuantity : line.InvoicedQuantity;
  const allowance = asArray(line.AllowanceCharge).find((item) => text(item.ChargeIndicator) === "false");
  const discount = allowance?.MultiplierFactorNumeric ? Number(text(allowance.MultiplierFactorNumeric)) * 100 : undefined;
  const priced = Number(text(line.Price?.PriceAmount));
  const priceAllowance = asArray(line.Price?.AllowanceCharge).find((item: Record<string, unknown>) => text(item.ChargeIndicator) === "false") as Record<string, unknown> | undefined;
  if (priceAllowance?.BaseAmount && priceAllowance?.Amount) {
    const category = text(line.Item?.ClassifiedTaxCategory?.ID) as VatCategory;
    const base = Number(text(priceAllowance.BaseAmount));
    return {
      id: text(line.ID),
      name: text(line.Item?.Name),
      quantity: Number(text(quantityNode)),
      unit: String(quantityNode?.["@_unitCode"] ?? "C62"),
      netPrice: base,
      vatRate: Number(text(line.Item?.ClassifiedTaxCategory?.Percent ?? 0)),
      vatCategory: category || undefined,
      discountPercent: discountFromPrices(base, Number(text(priceAllowance.Amount))),
    };
  }
  const category = text(line.Item?.ClassifiedTaxCategory?.ID) as VatCategory;
  return {
    id: text(line.ID),
    name: text(line.Item?.Name),
    quantity: Number(text(quantityNode)),
    unit: String(quantityNode?.["@_unitCode"] ?? "C62"),
    netPrice: discount ? roundPrice(priced / (1 - discount / 100)) : priced,
    vatRate: Number(text(line.Item?.ClassifiedTaxCategory?.Percent ?? 0)),
    vatCategory: category || undefined,
    discountPercent: discount,
  };
}

function roundPrice(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function writeParty(node: ReturnType<ReturnType<typeof create>["ele"]>, input: Party, seller: boolean, hideVat = false) {
  const party = hideVat ? { ...input, vatId: undefined } : input;
  if (party.email) node.ele("cbc:EndpointID", { schemeID: "EM" }).txt(party.email);
  // Without a VAT ID and a register number, the tax number serves as the seller's identifier (rule BR-CO-26).
  if (seller && !party.vatId && !party.legalId && party.taxNumber) node.ele("cac:PartyIdentification").ele("cbc:ID").txt(party.taxNumber);
  node.ele("cac:PartyName").ele("cbc:Name").txt(party.name);
  const address = node.ele("cac:PostalAddress");
  address.ele("cbc:StreetName").txt(party.street);
  address.ele("cbc:CityName").txt(party.city);
  address.ele("cbc:PostalZone").txt(party.postcode);
  address.ele("cac:Country").ele("cbc:IdentificationCode").txt(party.country);
  if (party.vatId) {
    const tax = node.ele("cac:PartyTaxScheme");
    tax.ele("cbc:CompanyID").txt(party.vatId);
    tax.ele("cac:TaxScheme").ele("cbc:ID").txt("VAT");
  }
  if (seller && party.taxNumber) {
    const local = node.ele("cac:PartyTaxScheme");
    local.ele("cbc:CompanyID").txt(party.taxNumber);
    local.ele("cac:TaxScheme").ele("cbc:ID").txt("FC");
  }
  const legalEntity = node.ele("cac:PartyLegalEntity");
  legalEntity.ele("cbc:RegistrationName").txt(party.name);
  if (seller && party.legalId) legalEntity.ele("cbc:CompanyID").txt(party.legalId);
  if (seller && (party.contactName || party.phone || party.email)) {
    const contact = node.ele("cac:Contact");
    if (party.contactName) contact.ele("cbc:Name").txt(party.contactName);
    if (party.phone) contact.ele("cbc:Telephone").txt(party.phone);
    if (party.email) contact.ele("cbc:ElectronicMail").txt(party.email);
  }
}

function readParty(node: Record<string, unknown> | undefined): Party {
  const party = node ?? {};
  const address = (party.PostalAddress ?? {}) as Record<string, unknown>;
  const country = (address.Country ?? {}) as Record<string, unknown>;
  const schemes = asArray(party.PartyTaxScheme as Record<string, any> | Record<string, any>[] | undefined);
  const tax = schemes.find((item) => text(item?.TaxScheme?.ID) !== "FC");
  const local = schemes.find((item) => text(item?.TaxScheme?.ID) === "FC");
  const nameNode = party.PartyName as Record<string, unknown> | undefined;
  const legal = party.PartyLegalEntity as Record<string, unknown> | undefined;
  const contact = party.Contact as Record<string, unknown> | undefined;
  return {
    name: text(legal?.RegistrationName ?? nameNode?.Name ?? party.Name),
    street: text(address.StreetName),
    postcode: text(address.PostalZone),
    city: text(address.CityName),
    country: text(country.IdentificationCode),
    vatId: tax?.CompanyID ? text(tax.CompanyID) : undefined,
    taxNumber: local?.CompanyID ? text(local.CompanyID) : undefined,
    legalId: legal?.CompanyID ? text(legal.CompanyID) : undefined,
    contactName: contact?.Name ? text(contact.Name) : undefined,
    phone: contact?.Telephone ? text(contact.Telephone) : undefined,
    email: contact?.ElectronicMail ? text(contact.ElectronicMail) : party.EndpointID ? text(party.EndpointID) : undefined,
  };
}

function text(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "object" && value !== null && "#text" in value) {
    return String((value as { "#text": unknown })["#text"]);
  }
  return String(value);
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

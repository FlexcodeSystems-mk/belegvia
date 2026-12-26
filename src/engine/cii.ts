import { create } from "xmlbuilder2";
import { XMLParser } from "fast-xml-parser";
import { fullNote,
  adjustmentCategory,
  attachmentData,
  type InvoiceAttachment,
  readSkontoCode,
  skontoCode,
  skontoText,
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
import { guidelineFor, profileFromGuideline, profileHasLines } from "./profiles.js";

const NS = {
  rsm: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
  ram: "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
  udt: "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100",
};

export function writeCii(invoice: Invoice): string {
  const totals = invoiceTotals(invoice);
  const profile = invoice.profile ?? "en16931";
  // How much a profile may carry: 0 MINIMUM, 1 BASIC WL, 2 BASIC, 3 EN 16931 and above.
  // The reduced profiles have their own schemas, and an element outside them makes the file invalid.
  const rank = profile === "minimum" ? 0 : profile === "basicwl" ? 1 : profile === "basic" ? 2 : 3;
  const doc = create({ version: "1.0", encoding: "UTF-8" }).ele("rsm:CrossIndustryInvoice", {
    "xmlns:rsm": NS.rsm,
    "xmlns:ram": NS.ram,
    "xmlns:udt": NS.udt,
    "xmlns:qdt": "urn:un:unece:uncefact:data:standard:QualifiedDataType:100",
  });

  const context = doc.ele("rsm:ExchangedDocumentContext");
  if (profile === "xrechnung") {
    context
      .ele("ram:BusinessProcessSpecifiedDocumentContextParameter")
      .ele("ram:ID")
      .txt("urn:fdc:peppol.eu:2017:poacc:billing:01:1.0");
  }
  context.ele("ram:GuidelineSpecifiedDocumentContextParameter").ele("ram:ID").txt(guidelineFor(profile));

  const exchanged = doc.ele("rsm:ExchangedDocument");
  exchanged.ele("ram:ID").txt(invoice.number);
  exchanged.ele("ram:TypeCode").txt(documentTypeCode(invoice));
  exchanged.ele("ram:IssueDateTime").ele("udt:DateTimeString", { format: "102" }).txt(invoice.issueDate.replaceAll("-", ""));
  if (fullNote(invoice) && rank >= 1) {
    const note = exchanged.ele("ram:IncludedNote");
    note.ele("ram:Content").txt(fullNote(invoice));
  }

  const transaction = doc.ele("rsm:SupplyChainTradeTransaction");
  if (profileHasLines(profile)) {
    for (const line of invoice.lines) {
      const item = transaction.ele("ram:IncludedSupplyChainTradeLineItem");
      item.ele("ram:AssociatedDocumentLineDocument").ele("ram:LineID").txt(line.id);
      item.ele("ram:SpecifiedTradeProduct").ele("ram:Name").txt(line.name);
      const agreement = item.ele("ram:SpecifiedLineTradeAgreement");
      if ((line.discountPercent ?? 0) > 0) {
        const gross = agreement.ele("ram:GrossPriceProductTradePrice");
        gross.ele("ram:ChargeAmount").txt(priceText(line.netPrice));
        const allowance = gross.ele("ram:AppliedTradeAllowanceCharge");
        allowance.ele("ram:ChargeIndicator").ele("udt:Indicator").txt("false");
        // EN 16931 allows only the amount here, not the percentage.
        allowance.ele("ram:ActualAmount").txt(priceText(line.netPrice - discountedUnitPrice(line)));
      }
      agreement.ele("ram:NetPriceProductTradePrice").ele("ram:ChargeAmount").txt(priceText(discountedUnitPrice(line)));
      const delivery = item.ele("ram:SpecifiedLineTradeDelivery");
      delivery.ele("ram:BilledQuantity", { unitCode: line.unit }).txt(String(line.quantity));
      const settlement = item.ele("ram:SpecifiedLineTradeSettlement");
      const tax = settlement.ele("ram:ApplicableTradeTax");
      tax.ele("ram:TypeCode").txt("VAT");
      tax.ele("ram:CategoryCode").txt(lineCategory(line));
      if (lineCategory(line) !== "O") tax.ele("ram:RateApplicablePercent").txt(line.vatRate.toFixed(2));
      settlement
        .ele("ram:SpecifiedTradeSettlementLineMonetarySummation")
        .ele("ram:LineTotalAmount")
        .txt(lineNet(line).toFixed(2));
    }
  }

  const agreement = transaction.ele("ram:ApplicableHeaderTradeAgreement");
  if (invoice.buyerReference) agreement.ele("ram:BuyerReference").txt(invoice.buyerReference);
  // An invoice that is outside the scope of VAT must not name VAT IDs (rule BR-O-02).
  const outOfScope = invoice.lines.length > 0 && invoice.lines.every((line) => lineCategory(line) === "O");
  writeParty(agreement.ele("ram:SellerTradeParty"), invoice.seller, true, outOfScope, rank);
  writeParty(agreement.ele("ram:BuyerTradeParty"), invoice.buyer, false, outOfScope, rank);
  if (invoice.orderReference) agreement.ele("ram:BuyerOrderReferencedDocument").ele("ram:IssuerAssignedID").txt(invoice.orderReference);
  if (invoice.contractReference && rank >= 1) agreement.ele("ram:ContractReferencedDocument").ele("ram:IssuerAssignedID").txt(invoice.contractReference);
  // The reduced profiles have no place for attached files.
  if (rank >= 3) {
    (invoice.attachments ?? []).forEach((attachment, index) => {
      const data = attachmentData(attachment);
      if (!data) return;
      const node = agreement.ele("ram:AdditionalReferencedDocument");
      node.ele("ram:IssuerAssignedID").txt(`Anlage-${index + 1}`);
      node.ele("ram:TypeCode").txt("916");
      node.ele("ram:Name").txt(attachment.description || attachment.name);
      node.ele("ram:AttachmentBinaryObject", { mimeCode: attachment.mime, filename: attachment.name }).txt(data);
    });
  }
  if (invoice.projectReference && rank >= 3) {
    const project = agreement.ele("ram:SpecifiedProcuringProject");
    project.ele("ram:ID").txt(invoice.projectReference);
    project.ele("ram:Name").txt("Project reference");
  }

  const delivery = transaction.ele("ram:ApplicableHeaderTradeDelivery");
  // A tax-free delivery to another EU country must name the country the goods go to (rule BR-IC-12).
  if (rank >= 1 && invoice.lines.some((line) => lineCategory(line) === "K") && invoice.buyer.country) {
    const shipTo = delivery.ele("ram:ShipToTradeParty").ele("ram:PostalTradeAddress");
    shipTo.ele("ram:PostcodeCode").txt(invoice.buyer.postcode);
    shipTo.ele("ram:LineOne").txt(invoice.buyer.street);
    shipTo.ele("ram:CityName").txt(invoice.buyer.city);
    shipTo.ele("ram:CountryID").txt(invoice.buyer.country);
  }
  if (invoice.deliveryDate && rank >= 1) {
    delivery
      .ele("ram:ActualDeliverySupplyChainEvent")
      .ele("ram:OccurrenceDateTime")
      .ele("udt:DateTimeString", { format: "102" })
      .txt(invoice.deliveryDate.replaceAll("-", ""));
  }

  const settlement = transaction.ele("ram:ApplicableHeaderTradeSettlement");
  settlement.ele("ram:InvoiceCurrencyCode").txt(invoice.currency);
  if (invoice.iban && rank >= 1) {
    const payment = settlement.ele("ram:SpecifiedTradeSettlementPaymentMeans");
    payment.ele("ram:TypeCode").txt("58");
    payment.ele("ram:PayeePartyCreditorFinancialAccount").ele("ram:IBANID").txt(invoice.iban.replace(/\s+/g, ""));
    if (invoice.bic && rank >= 3) {
      payment.ele("ram:PayeeSpecifiedCreditorFinancialInstitution").ele("ram:BICID").txt(invoice.bic.replace(/\s+/g, ""));
    }
  }
  for (const group of rank >= 1 ? taxBreakdown(invoice) : []) {
    const tax = settlement.ele("ram:ApplicableTradeTax");
    tax.ele("ram:CalculatedAmount").txt(group.tax.toFixed(2));
    tax.ele("ram:TypeCode").txt("VAT");
    // The schema fixes this order: reason, basis, category, reason code, rate.
    const exempt = lineNeedsExemption(group.category) && Boolean(group.exemptionReason);
    if (exempt) tax.ele("ram:ExemptionReason").txt(group.exemptionReason!);
    tax.ele("ram:BasisAmount").txt(group.basis.toFixed(2));
    tax.ele("ram:CategoryCode").txt(group.category);
    const code = exempt ? exemptionCode(group.category) : undefined;
    if (code) tax.ele("ram:ExemptionReasonCode").txt(code);
    tax.ele("ram:RateApplicablePercent").txt(group.rate.toFixed(2));
  }
  if ((invoice.periodStart || invoice.periodEnd) && rank >= 1) {
    const period = settlement.ele("ram:BillingSpecifiedPeriod");
    if (invoice.periodStart) period.ele("ram:StartDateTime").ele("udt:DateTimeString", { format: "102" }).txt(invoice.periodStart.replaceAll("-", ""));
    if (invoice.periodEnd) period.ele("ram:EndDateTime").ele("udt:DateTimeString", { format: "102" }).txt(invoice.periodEnd.replaceAll("-", ""));
  }
  for (const adjustment of rank >= 1 ? (invoice.adjustments ?? []) : []) {
    const node = settlement.ele("ram:SpecifiedTradeAllowanceCharge");
    node.ele("ram:ChargeIndicator").ele("udt:Indicator").txt(adjustment.kind === "charge" ? "true" : "false");
    node.ele("ram:ActualAmount").txt(adjustment.amount.toFixed(2));
    node.ele("ram:Reason").txt(adjustment.reason);
    const tax = node.ele("ram:CategoryTradeTax");
    tax.ele("ram:TypeCode").txt("VAT");
    tax.ele("ram:CategoryCode").txt(adjustmentCategory(adjustment));
    tax.ele("ram:RateApplicablePercent").txt(adjustment.vatRate.toFixed(2));
  }
  if (rank >= 1 && (invoice.paymentTerms || invoice.dueDate || invoice.skonto?.length || profile === "xrechnung")) {
    const terms = settlement.ele("ram:SpecifiedTradePaymentTerms");
    const base = invoice.paymentTerms ?? (invoice.dueDate ? `Zahlbar bis ${invoice.dueDate}.` : "Zahlbar ohne Abzug.");
    terms.ele("ram:Description").txt(paymentTermsText(base, invoice, profile));
    if (invoice.dueDate) {
      terms.ele("ram:DueDateDateTime").ele("udt:DateTimeString", { format: "102" }).txt(invoice.dueDate.replaceAll("-", ""));
    }
  }
  const summation = settlement.ele("ram:SpecifiedTradeSettlementHeaderMonetarySummation");
  if (rank >= 1) {
    summation.ele("ram:LineTotalAmount").txt(totals.lineTotal.toFixed(2));
    if (totals.charges) summation.ele("ram:ChargeTotalAmount").txt(totals.charges.toFixed(2));
    if (totals.allowances) summation.ele("ram:AllowanceTotalAmount").txt(totals.allowances.toFixed(2));
  }
  summation.ele("ram:TaxBasisTotalAmount").txt(totals.net.toFixed(2));
  summation.ele("ram:TaxTotalAmount", { currencyID: invoice.currency }).txt(totals.vat.toFixed(2));
  summation.ele("ram:GrandTotalAmount").txt(totals.gross.toFixed(2));
  if (totals.prepaid && rank >= 1) summation.ele("ram:TotalPrepaidAmount").txt(totals.prepaid.toFixed(2));
  summation.ele("ram:DuePayableAmount").txt(totals.payable.toFixed(2));
  // The schema wants the reference to the earlier invoice here, after the totals.
  if (invoice.precedingInvoiceNumber && rank >= 1) {
    const referenced = settlement.ele("ram:InvoiceReferencedDocument");
    referenced.ele("ram:IssuerAssignedID").txt(invoice.precedingInvoiceNumber);
    if (invoice.precedingInvoiceDate) {
      referenced.ele("ram:FormattedIssueDateTime").ele("qdt:DateTimeString", { format: "102" }).txt(invoice.precedingInvoiceDate.replaceAll("-", ""));
    }
  }

  return doc.end({ prettyPrint: true });
}

// XRechnung wants the cash discount in a fixed coded form. Other profiles get a plain sentence.
export function paymentTermsText(base: string, invoice: Invoice, profile: string): string {
  if (!invoice.skonto?.length) return base;
  return profile === "xrechnung" ? `${base}\n${skontoCode(invoice.skonto)}\n` : `${base} ${skontoText(invoice.skonto)}`;
}

function readCiiAttachments(agreement: Record<string, any>): InvoiceAttachment[] | undefined {
  const list = asArray(agreement.AdditionalReferencedDocument)
    .filter((item: Record<string, any>) => item?.AttachmentBinaryObject != null)
    .map((item: Record<string, any>) => {
      const object = item.AttachmentBinaryObject;
      return {
        name: String(object?.["@_filename"] ?? text(item.IssuerAssignedID) ?? "Anlage"),
        mime: String(object?.["@_mimeCode"] ?? ""),
        description: item.Name ? text(item.Name) : undefined,
        data: String(typeof object === "object" ? object["#text"] ?? "" : object).replace(/\s+/g, ""),
      };
    })
    .filter((item) => item.data);
  return list.length ? list : undefined;
}

export function readCii(xml: string): Invoice {
  const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
  });
  const parsed = parser.parse(xml);
  const root = parsed.CrossIndustryInvoice;
  if (!root) throw new Error("The file is not a Cross Industry Invoice.");

  const exchanged = root.ExchangedDocument;
  const transaction = root.SupplyChainTradeTransaction;
  const agreement = transaction.ApplicableHeaderTradeAgreement;
  const settlement = transaction.ApplicableHeaderTradeSettlement;
  const rawLines = asArray(transaction.IncludedSupplyChainTradeLineItem);
  const guideline = text(root.ExchangedDocumentContext?.GuidelineSpecifiedDocumentContextParameter?.ID);
  const referencedRaw = settlement.InvoiceReferencedDocument ?? agreement.InvoiceReferencedDocument;
  const referenced = Array.isArray(referencedRaw) ? referencedRaw[0] : referencedRaw;
  const typeCode = text(exchanged.TypeCode);
  const terms = readSkontoCode(settlement.SpecifiedTradePaymentTerms?.Description ? text(asArray(settlement.SpecifiedTradePaymentTerms)[0]?.Description ?? settlement.SpecifiedTradePaymentTerms.Description) : undefined);
  const period = settlement.BillingSpecifiedPeriod;
  const summation = settlement.SpecifiedTradeSettlementHeaderMonetarySummation ?? {};
  const adjustments = asArray(settlement.SpecifiedTradeAllowanceCharge).map((item: Record<string, any>) => ({
    kind: text(item.ChargeIndicator?.Indicator) === "true" ? ("charge" as const) : ("allowance" as const),
    reason: text(item.Reason) || text(item.ReasonCode),
    amount: Number(text(item.ActualAmount)),
    vatRate: Number(text(item.CategoryTradeTax?.RateApplicablePercent) || 0),
    vatCategory: (text(item.CategoryTradeTax?.CategoryCode) || undefined) as VatCategory | undefined,
  }));

  return {
    number: text(exchanged.ID),
    issueDate: fromCiiDate(text(exchanged.IssueDateTime?.DateTimeString)),
    dueDate: settlement.SpecifiedTradePaymentTerms?.DueDateDateTime?.DateTimeString
      ? fromCiiDate(text(settlement.SpecifiedTradePaymentTerms.DueDateDateTime.DateTimeString))
      : undefined,
    deliveryDate: transaction.ApplicableHeaderTradeDelivery?.ActualDeliverySupplyChainEvent?.OccurrenceDateTime?.DateTimeString
      ? fromCiiDate(text(transaction.ApplicableHeaderTradeDelivery.ActualDeliverySupplyChainEvent.OccurrenceDateTime.DateTimeString))
      : undefined,
    currency: text(settlement.InvoiceCurrencyCode),
    typeCode: text(exchanged.TypeCode) || undefined,
    kind: typeCode === "381" ? "credit" : typeCode === "384" ? "correction" : typeCode === "326" ? "partial" : "invoice",
    periodStart: period?.StartDateTime?.DateTimeString ? fromCiiDate(text(period.StartDateTime.DateTimeString)) : undefined,
    periodEnd: period?.EndDateTime?.DateTimeString ? fromCiiDate(text(period.EndDateTime.DateTimeString)) : undefined,
    orderReference: agreement.BuyerOrderReferencedDocument?.IssuerAssignedID ? text(agreement.BuyerOrderReferencedDocument.IssuerAssignedID) : undefined,
    contractReference: agreement.ContractReferencedDocument?.IssuerAssignedID ? text(agreement.ContractReferencedDocument.IssuerAssignedID) : undefined,
    projectReference: agreement.SpecifiedProcuringProject?.ID ? text(agreement.SpecifiedProcuringProject.ID) : undefined,
    adjustments: adjustments.length ? adjustments : undefined,
    attachments: readCiiAttachments(agreement),
    skonto: terms.skonto,
    prepaidAmount: summation.TotalPrepaidAmount ? Number(text(summation.TotalPrepaidAmount)) || undefined : undefined,
    profile: profileFromGuideline(guideline),
    buyerReference: agreement.BuyerReference ? text(agreement.BuyerReference) : undefined,
    precedingInvoiceNumber: referenced?.IssuerAssignedID ? text(referenced.IssuerAssignedID) : undefined,
    precedingInvoiceDate: referenced?.FormattedIssueDateTime?.DateTimeString
      ? fromCiiDate(text(referenced.FormattedIssueDateTime.DateTimeString))
      : undefined,
    paymentTerms: terms.rest,
    seller: readParty(agreement.SellerTradeParty),
    buyer: readParty(agreement.BuyerTradeParty),
    iban: settlement.SpecifiedTradeSettlementPaymentMeans?.PayeePartyCreditorFinancialAccount?.IBANID
      ? text(settlement.SpecifiedTradeSettlementPaymentMeans.PayeePartyCreditorFinancialAccount.IBANID)
      : undefined,
    bic: settlement.SpecifiedTradeSettlementPaymentMeans?.PayeeSpecifiedCreditorFinancialInstitution?.BICID
      ? text(settlement.SpecifiedTradeSettlementPaymentMeans.PayeeSpecifiedCreditorFinancialInstitution.BICID)
      : undefined,
    lines: rawLines.map((line) => readCiiLine(line)),
  };
}

function readCiiLine(line: Record<string, any>) {
  const agreement = line.SpecifiedLineTradeAgreement ?? {};
  const gross = agreement.GrossPriceProductTradePrice;
  const allowance = Array.isArray(gross?.AppliedTradeAllowanceCharge) ? gross.AppliedTradeAllowanceCharge[0] : gross?.AppliedTradeAllowanceCharge;
  const discount = allowance?.CalculationPercent
    ? text(allowance.CalculationPercent)
    : allowance?.ActualAmount
      ? discountFromPrices(Number(text(gross?.ChargeAmount)), Number(text(allowance.ActualAmount)))
      : undefined;
  const category = text(line.SpecifiedLineTradeSettlement?.ApplicableTradeTax?.CategoryCode) as VatCategory;
  return {
    id: text(line.AssociatedDocumentLineDocument?.LineID),
    name: text(line.SpecifiedTradeProduct?.Name),
    quantity: Number(text(line.SpecifiedLineTradeDelivery?.BilledQuantity)),
    unit: String(line.SpecifiedLineTradeDelivery?.BilledQuantity?.["@_unitCode"] ?? "C62"),
    netPrice: Number(text(gross?.ChargeAmount ?? agreement.NetPriceProductTradePrice?.ChargeAmount)),
    vatRate: Number(text(line.SpecifiedLineTradeSettlement?.ApplicableTradeTax?.RateApplicablePercent) || 0),
    vatCategory: category || undefined,
    discountPercent: discount ? Number(discount) : undefined,
  };
}

function writeParty(node: ReturnType<ReturnType<typeof create>["ele"]>, input: Party, seller: boolean, hideVat = false, rank = 3) {
  const party = hideVat ? { ...input, vatId: undefined } : input;
  if (rank === 0) {
    // MINIMUM: the name, the register number, the seller's country and tax numbers. Nothing else fits.
    node.ele("ram:Name").txt(party.name);
    if (seller && party.legalId) node.ele("ram:SpecifiedLegalOrganization").ele("ram:ID").txt(party.legalId);
    if (!seller) return;
    node.ele("ram:PostalTradeAddress").ele("ram:CountryID").txt(party.country);
    if (party.vatId) node.ele("ram:SpecifiedTaxRegistration").ele("ram:ID", { schemeID: "VA" }).txt(party.vatId);
    if (party.taxNumber) node.ele("ram:SpecifiedTaxRegistration").ele("ram:ID", { schemeID: "FC" }).txt(party.taxNumber);
    return;
  }
  // Without a VAT ID and a register number, the tax number serves as the seller's identifier (rule BR-CO-26).
  if (seller && !party.vatId && !party.legalId && party.taxNumber) node.ele("ram:ID").txt(party.taxNumber);
  node.ele("ram:Name").txt(party.name);
  if (seller && party.legalId) node.ele("ram:SpecifiedLegalOrganization").ele("ram:ID").txt(party.legalId);
  if (rank >= 3 && seller && (party.contactName || party.phone || party.email)) {
    const contact = node.ele("ram:DefinedTradeContact");
    if (party.contactName) contact.ele("ram:PersonName").txt(party.contactName);
    if (party.phone) contact.ele("ram:TelephoneUniversalCommunication").ele("ram:CompleteNumber").txt(party.phone);
    if (party.email) contact.ele("ram:EmailURIUniversalCommunication").ele("ram:URIID").txt(party.email);
  }
  const address = node.ele("ram:PostalTradeAddress");
  address.ele("ram:PostcodeCode").txt(party.postcode);
  address.ele("ram:LineOne").txt(party.street);
  address.ele("ram:CityName").txt(party.city);
  address.ele("ram:CountryID").txt(party.country);
  if (party.email) {
    node.ele("ram:URIUniversalCommunication").ele("ram:URIID", { schemeID: "EM" }).txt(party.email);
  }
  if (party.vatId) {
    node.ele("ram:SpecifiedTaxRegistration").ele("ram:ID", { schemeID: "VA" }).txt(party.vatId);
  }
  if (seller && party.taxNumber) {
    node.ele("ram:SpecifiedTaxRegistration").ele("ram:ID", { schemeID: "FC" }).txt(party.taxNumber);
  }
}

function readParty(node: Record<string, unknown>): Party {
  const address = (node.PostalTradeAddress ?? {}) as Record<string, unknown>;
  const registrations = (Array.isArray(node.SpecifiedTaxRegistration) ? node.SpecifiedTaxRegistration : node.SpecifiedTaxRegistration ? [node.SpecifiedTaxRegistration] : []) as Record<string, any>[];
  const scheme = (id: string) => registrations.find((item) => item?.ID?.["@_schemeID"] === id)?.ID;
  const legal = node.SpecifiedLegalOrganization as Record<string, unknown> | undefined;
  const contact = node.DefinedTradeContact as Record<string, unknown> | undefined;
  const phone = contact?.TelephoneUniversalCommunication as Record<string, unknown> | undefined;
  const email = contact?.EmailURIUniversalCommunication as Record<string, unknown> | undefined;
  const uri = node.URIUniversalCommunication as Record<string, unknown> | undefined;
  return {
    name: text(node.Name),
    street: text(address.LineOne),
    postcode: text(address.PostcodeCode),
    city: text(address.CityName),
    country: text(address.CountryID),
    vatId: scheme("VA") ? text(scheme("VA")) : undefined,
    taxNumber: scheme("FC") ? text(scheme("FC")) : undefined,
    legalId: legal?.ID ? text(legal.ID) : undefined,
    contactName: contact?.PersonName ? text(contact.PersonName) : undefined,
    phone: phone?.CompleteNumber ? text(phone.CompleteNumber) : undefined,
    email: email?.URIID ? text(email.URIID) : uri?.URIID ? text(uri.URIID) : undefined,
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

function fromCiiDate(value: string): string {
  if (/^\d{8}$/.test(value)) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  return value;
}

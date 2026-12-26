import type { Invoice } from "./invoice.js";

export type ReadinessItem = {
  id: string;
  label: string;
  done: boolean;
};

export function invoiceReadiness(invoice: Invoice, taxNumber?: string): ReadinessItem[] {
  const seller = invoice.seller ?? { name: "", street: "", postcode: "", city: "", country: "" };
  const buyer = invoice.buyer ?? { name: "", street: "", postcode: "", city: "", country: "" };
  const lines = invoice.lines ?? [];
  return [
    { id: "number", label: "Rechnungsnummer", done: Boolean(invoice.number?.trim()) },
    { id: "date", label: "Rechnungsdatum", done: Boolean(invoice.issueDate) },
    { id: "seller", label: "Verkäufer mit Anschrift", done: Boolean(seller.name && seller.street && seller.postcode && seller.city && seller.country) },
    { id: "tax", label: "USt-IdNr. oder Steuernummer", done: Boolean(seller.vatId || taxNumber) },
    { id: "buyer", label: "Käufer mit Anschrift", done: Boolean(buyer.name && buyer.street && buyer.postcode && buyer.city && buyer.country) },
    { id: "lines", label: "Mindestens eine Position", done: lines.some((line) => line.name?.trim() && line.quantity > 0) },
    { id: "reference", label: "Käuferreferenz für XRechnung", done: invoice.profile !== "xrechnung" || Boolean(invoice.buyerReference?.trim()) },
  ];
}

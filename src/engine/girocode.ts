import QRCode from "qrcode";
import { checkBic, checkIban } from "./checks.js";
import { invoiceTotals, type Invoice } from "./invoice.js";

export function giroCodePayload(invoice: Invoice): string {
  if (!invoice.iban) throw new Error("The invoice has no IBAN.");
  const iban = checkIban(invoice.iban);
  if (!iban.ok) throw new Error(iban.reason);
  const bic = invoice.bic ? checkBic(invoice.bic) : { ok: true, bic: "" };
  if (!bic.ok) throw new Error(bic.reason);
  const amount = invoiceTotals(invoice).payable.toFixed(2);
  return [
    "BCD",
    "002",
    "1",
    "SCT",
    bic.bic,
    invoice.seller.name.slice(0, 70),
    iban.iban,
    `${invoice.currency}${amount}`,
    "",
    "",
    invoice.number.slice(0, 140),
  ].join("\n");
}

export async function giroCodePng(invoice: Invoice): Promise<Buffer> {
  return QRCode.toBuffer(giroCodePayload(invoice), { type: "png", margin: 1, width: 256 });
}

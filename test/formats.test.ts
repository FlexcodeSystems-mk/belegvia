import assert from "node:assert/strict";
import test from "node:test";
import { writeCii, readCii } from "../src/engine/cii.js";
import type { Invoice } from "../src/engine/invoice.js";
import { checkInvoice, hasErrors } from "../src/engine/rules.js";
import { writeUbl, readUbl } from "../src/engine/ubl.js";
import { lookupVatId } from "../src/engine/vat.js";

const xrechnung: Invoice = {
  number: "RE-1001",
  issueDate: "2026-12-19",
  dueDate: "2027-01-18",
  deliveryDate: "2026-12-19",
  currency: "EUR",
  typeCode: "380",
  profile: "xrechnung",
  buyerReference: "04011000-12345-03",
  paymentTerms: "Zahlbar ohne Abzug.",
  seller: {
    name: "Beispiel GmbH",
    street: "Spangerstrasse 38",
    postcode: "40599",
    city: "Duesseldorf",
    country: "DE",
    vatId: "DE123456789",
    contactName: "Buchhaltung",
    phone: "+49 211 000000",
    email: "rechnung@beispiel.example",
  },
  buyer: {
    name: "Kunde AG",
    street: "Markt 1",
    postcode: "40213",
    city: "Duesseldorf",
    country: "DE",
    email: "einkauf@kunde.example",
  },
  iban: "DE89370400440532013000",
  bic: "COBADEFFXXX",
  lines: [{ id: "1", name: "Beratung", quantity: 2, unit: "HUR", netPrice: 100, vatRate: 19 }],
};

test("writes and reads an XRechnung in UBL and CII", () => {
  const ubl = writeUbl(xrechnung);
  assert.match(ubl, /xrechnung_3\.0/);
  assert.match(ubl, /04011000-12345-03/);
  assert.equal(readUbl(ubl).buyerReference, xrechnung.buyerReference);
  assert.equal(readUbl(ubl).seller.email, xrechnung.seller.email);

  const cii = writeCii(xrechnung);
  assert.match(cii, /xrechnung_3\.0/);
  assert.equal(readCii(cii).profile, "xrechnung");
  assert.equal(readCii(cii).seller.phone, xrechnung.seller.phone);
});

test("rejects an XRechnung without a buyer reference", () => {
  assert.equal(hasErrors(checkInvoice(xrechnung)), false);
  assert.equal(hasErrors(checkInvoice({ ...xrechnung, buyerReference: "" })), true);
});

test("rejects a badly formed VAT ID before any live lookup", async () => {
  const result = await lookupVatId("DE123");
  assert.equal(result.ok, false);
  assert.equal(result.source, "format");
});

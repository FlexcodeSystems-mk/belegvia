import assert from "node:assert/strict";
import test from "node:test";
import { readCii, writeCii } from "../src/engine/cii.js";
import { invoiceTotals, type Invoice } from "../src/engine/invoice.js";

const sample: Invoice = {
  number: "RE-1001",
  issueDate: "2026-12-19",
  currency: "EUR",
  seller: {
    name: "Beispiel GmbH",
    street: "Spangerstrasse 38",
    postcode: "40599",
    city: "Duesseldorf",
    country: "DE",
    vatId: "DE123456789",
  },
  buyer: {
    name: "Kunde AG",
    street: "Markt 1",
    postcode: "40213",
    city: "Duesseldorf",
    country: "DE",
  },
  iban: "DE89370400440532013000",
  bic: "COBADEFFXXX",
  lines: [
    {
      id: "1",
      name: "Beratung",
      quantity: 2,
      unit: "HUR",
      netPrice: 100,
      vatRate: 19,
    },
  ],
};

test("writes a CII invoice and reads the same business fields back", () => {
  const xml = writeCii(sample);
  assert.match(xml, /CrossIndustryInvoice/);
  assert.match(xml, /urn:cen.eu:en16931:2017/);
  const read = readCii(xml);
  assert.equal(read.number, sample.number);
  assert.equal(read.issueDate, sample.issueDate);
  assert.equal(read.seller.vatId, sample.seller.vatId);
  assert.equal(read.buyer.name, sample.buyer.name);
  assert.equal(read.lines[0]?.name, "Beratung");
  assert.equal(read.iban, sample.iban);
  const sum = invoiceTotals(read);
  assert.deepEqual([sum.net, sum.vat, sum.gross, sum.payable], [200, 38, 238, 238]);
});

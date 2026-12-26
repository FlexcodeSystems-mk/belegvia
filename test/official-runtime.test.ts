import assert from "node:assert/strict";
import test from "node:test";
import { writeCii } from "../src/engine/cii.js";
import type { Invoice } from "../src/engine/invoice.js";
import { validateOfficialXml } from "../src/validation/official.js";
import { buildApp } from "../src/server/app.js";
import { TenantStore } from "../src/tenant/store.js";
import { readyCompany } from "./ready-company.js";

const sample: Invoice = {
  number: "RE-3001",
  issueDate: "2026-12-21",
  currency: "EUR",
  seller: { name: "Beispiel GmbH", street: "Spangerstrasse 38", postcode: "40599", city: "Duesseldorf", country: "DE", vatId: "DE123456789" },
  buyer: { name: "Kunde AG", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE" },
  iban: "DE89370400440532013000",
  lines: [{ id: "1", name: "Beratung", quantity: 1, unit: "C62", netPrice: 100, vatRate: 19 }],
};

test("runs the official validator on a stored invoice and blocks a rejected approval", async () => {
  const accepted = await validateOfficialXml(writeCii(sample));
  assert.equal(accepted.accepted, true);

  const rejected = await validateOfficialXml(writeCii({ ...sample, number: "" }));
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.findings.some((finding) => finding.id === "BR-02"), true);

  const app = await buildApp(new TenantStore());
  const created = await app.inject({
    method: "POST",
    url: "/tenants",
    payload: { name: "Firma A", email: "official@example.com", password: "secret-a" },
  });
  const headers = { authorization: `Bearer ${created.json().token}` };
  await readyCompany(app, headers);
  const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: sample });
  assert.equal(saved.json().official.accepted, true);

  const bad = await app.inject({
    method: "POST",
    url: "/invoices",
    headers,
    payload: { ...sample, number: "" },
  });
  assert.equal(bad.json().official.accepted, false);
  const approve = await app.inject({
    method: "POST",
    url: `/invoices/${bad.json().id}/approve`,
    headers,
  });
  assert.equal(approve.statusCode, 400);
  await app.close();
});

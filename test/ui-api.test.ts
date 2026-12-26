import assert from "node:assert/strict";
import test from "node:test";
import { buildApp } from "../src/server/app.js";
import { TenantStore } from "../src/tenant/store.js";
import { readyCompany } from "./ready-company.js";

test("keeps the app internal and sends the old product page to sign-in", async () => {
  const app = await buildApp(new TenantStore());
  const health = await app.inject({ method: "GET", url: "/health" });
  assert.equal(health.headers["x-robots-tag"], "noindex, nofollow");

  const robots = await app.inject({ method: "GET", url: "/robots.txt" });
  assert.equal(robots.statusCode, 200);
  assert.match(robots.body, /Disallow: \//);

  const site = await app.inject({ method: "GET", url: "/site.html" });
  assert.equal(site.statusCode, 200);
  assert.match(site.body, /url=\//);
  assert.doesNotMatch(site.body, /E-Rechnung für Firmen/);
  await app.close();
});

test("stores company profile, customers and editable drafts", async () => {
  const app = await buildApp(new TenantStore());
  const created = await app.inject({
    method: "POST",
    url: "/tenants",
    payload: { name: "Firma A", email: "owner@example.com", password: "secret-a" },
  });
  const token = created.json().token as string;
  const headers = { authorization: `Bearer ${token}` };

  const profile = await app.inject({
    method: "POST",
    url: "/company/profile",
    headers,
    payload: { street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789" },
  });
  assert.equal(profile.json().city, "Duesseldorf");
  await readyCompany(app, headers);

  const customer = await app.inject({
    method: "POST",
    url: "/customers",
    headers,
    payload: { name: "Kunde AG", street: "Hafen 2", postcode: "20457", city: "Hamburg", country: "DE", email: "kunde@example.com" },
  });
  assert.equal(customer.statusCode, 200);

  const next = await app.inject({ method: "GET", url: "/invoices/next-number", headers });
  assert.match(next.json().number, /^RE-\d{4}-0001$/);

  const invoice = {
    number: next.json().number,
    issueDate: "2026-12-20",
    currency: "EUR",
    seller: { name: "Firma A", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789" },
    buyer: { name: "Kunde AG", street: "Hafen 2", postcode: "20457", city: "Hamburg", country: "DE" },
    lines: [{ id: "1", name: "Beratung", quantity: 1, unit: "C62", netPrice: 100, vatRate: 19 }],
  };
  const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice });
  assert.equal(saved.statusCode, 200);

  const duplicate = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice });
  assert.equal(duplicate.statusCode, 400);

  const updated = await app.inject({
    method: "POST",
    url: `/invoices/${saved.json().id}`,
    headers,
    payload: { ...invoice, lines: [{ id: "1", name: "Wartung", quantity: 2, unit: "HUR", netPrice: 80, vatRate: 19 }] },
  });
  assert.equal(updated.json().invoice.lines[0].name, "Wartung");

  const users = await app.inject({
    method: "POST",
    url: "/users",
    headers,
    payload: { email: "lesen@example.com", role: "viewer", password: "secret-view" },
  });
  assert.equal(users.json().length, 2);
  await app.close();
});

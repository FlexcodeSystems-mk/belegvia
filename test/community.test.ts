import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { invoiceTotals, type Invoice } from "../src/engine/invoice.js";
import { readInvoiceXml } from "../src/engine/xml.js";
import { extractXmlFromPdf } from "../src/pdf/invoice-pdf.js";
import { buildApp } from "../src/server/app.js";
import { loadExtension } from "../src/server/extension.js";
import { TenantStore } from "../src/tenant/store.js";
import { readyCompany } from "./ready-company.js";

// The free edition on its own: what it must do, where its limits are, and that no paid route answers.

function invoice(number: string, extra: Partial<Invoice> = {}): Invoice {
  return {
    number,
    issueDate: "2026-12-22",
    dueDate: "2027-01-05",
    deliveryDate: "2026-12-20",
    currency: "EUR",
    profile: "en16931",
    seller: { name: "Firma A", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789", email: "a@firma-a.example", phone: "0211123456", contactName: "Max" },
    buyer: { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", email: "k@kunde.example" },
    lines: [{ id: "1", name: "Beratung", quantity: 1, unit: "C62", netPrice: 100, vatRate: 19 }],
    iban: "DE89370400440532013000",
    bic: "COBADEFFXXX",
    paymentTerms: "14 Tage",
    buyerReference: "04011000-12345-03",
    ...extra,
  };
}

async function start(store = new TenantStore()) {
  const app = await buildApp(store);
  const created = await app.inject({ method: "POST", url: "/tenants", payload: { name: "Firma A", email: "a@firma-a.example", password: "secret-a" } });
  assert.equal(created.statusCode, 200, created.body);
  const headers = { authorization: `Bearer ${created.json().token}` };
  await readyCompany(app, headers);
  return { app, headers, store };
}

function upload(name: string, type: string, content: Buffer) {
  const boundary = "XBOUNDARY";
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
      content,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

test("the free edition reports itself and serves one company with three users", async () => {
  const { app, headers } = await start();
  const edition = await app.inject({ method: "GET", url: "/edition" });
  assert.deepEqual(edition.json(), { name: "community", features: [] });
  assert.equal((await app.inject({ method: "GET", url: "/health" })).json().product, "community");

  const second = await app.inject({ method: "POST", url: "/tenants", payload: { name: "Firma B", email: "b@firma-b.example", password: "secret-b" } });
  assert.equal(second.statusCode, 400);
  assert.equal((await app.inject({ method: "GET", url: "/signup-status" })).json().open, false);

  for (const name of ["zwei", "drei"]) {
    const added = await app.inject({ method: "POST", url: "/users", headers, payload: { email: `${name}@firma-a.example`, role: "creator", password: "secret-u" } });
    assert.equal(added.statusCode, 200, added.body);
  }
  const fourth = await app.inject({ method: "POST", url: "/users", headers, payload: { email: "vier@firma-a.example", role: "viewer", password: "secret-u" } });
  assert.equal(fourth.statusCode, 400);
  const usage = (await app.inject({ method: "GET", url: "/billing", headers })).json();
  assert.deepEqual([usage.plan, usage.users, usage.seatLimit, usage.invoiceLimit], ["community", 3, 3, null]);
  await app.close();
});

test("the free edition has no add-on on board and answers no paid route", async () => {
  const { app, headers } = await start();
  const paid: [string, string][] = [
    ["GET", "/deals"], ["GET", "/activities"], ["GET", "/recurring"], ["GET", "/reminders"], ["GET", "/custom-fields"],
    ["GET", "/saved-views"], ["GET", "/api-keys"], ["GET", "/webhooks"], ["GET", "/mailbox"], ["GET", "/export/datev"],
    ["GET", "/company/datev"], ["GET", "/peppol/status"], ["GET", "/billing/checkout-status"], ["POST", "/sepa"],
    ["POST", "/bank/camt"], ["POST", "/receive/imap"], ["POST", "/receive/peppol"], ["POST", "/portal-token"],
    ["POST", "/mcp"], ["POST", "/billing/checkout"], ["POST", "/billing/stripe-webhook"], ["POST", "/company/branding"],
    ["POST", "/company/approval-limit"], ["POST", "/admin/tenants/x/plan"], ["GET", "/portal.html"],
  ];
  for (const [method, url] of paid) {
    const response = await app.inject({ method: method as "GET", url, headers, payload: method === "POST" ? {} : undefined });
    assert.equal(response.statusCode, 404, `${method} ${url} answered ${response.statusCode}`);
  }
  const key = await app.inject({ method: "GET", url: "/invoices", headers: { "x-api-key": "ek_anything" } });
  assert.equal(key.statusCode, 401);
  await app.close();
});

test("the free edition creates, checks, approves and delivers an e-invoice in both formats", async () => {
  const { app, headers } = await start();
  for (const profile of ["en16931", "xrechnung"] as const) {
    const created = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice(`RE-${profile}`, { profile }) });
    assert.equal(created.statusCode, 200, created.body);
    assert.equal(created.json().official.accepted, true, JSON.stringify(created.json().official.findings));
    const id = created.json().id;
    const approved = await app.inject({ method: "POST", url: `/invoices/${id}/approve`, headers, payload: {} });
    assert.equal(approved.json().status, "approved");
    const pdf = (await app.inject({ method: "GET", url: `/invoices/${id}/pdf`, headers })).rawPayload;
    assert.match(extractXmlFromPdf(pdf) ?? "", /CrossIndustryInvoice/);
    const sent = await app.inject({ method: "POST", url: `/invoices/${id}/send`, headers, payload: {} });
    assert.equal(sent.json().invoice.status, "sent");
    const credit = await app.inject({ method: "POST", url: `/invoices/${id}/follow-up`, headers, payload: { kind: "credit" } });
    assert.equal(credit.json().official.accepted, true, JSON.stringify(credit.json().official.findings));
    const paid = await app.inject({ method: "POST", url: `/invoices/${id}/paid`, headers, payload: {} });
    assert.equal(paid.json().status, "paid");
  }
  const open = await app.inject({ method: "GET", url: "/payments/open", headers });
  assert.equal(open.statusCode, 200);
  const dashboard = (await app.inject({ method: "GET", url: "/dashboard", headers })).json();
  assert.equal(dashboard.monthRevenue >= 0, true);
  assert.deepEqual(dashboard.pipeline, []);
  const csv = await app.inject({ method: "GET", url: "/export/csv", headers });
  assert.match(csv.body, /RE-en16931/);
  assert.equal((await app.inject({ method: "GET", url: "/archive/verify", headers })).json().ok, true);
  assert.equal((await app.inject({ method: "GET", url: "/audit", headers })).statusCode, 200);
  await app.close();
});

test("the free edition has no end date and no invoice limit", async () => {
  const { app, headers } = await start();
  const company = (await app.inject({ method: "GET", url: "/company", headers })).json();
  assert.equal(company.plan, undefined);
  assert.equal(company.trialEndsAt, undefined);
  const usage = (await app.inject({ method: "GET", url: "/billing", headers })).json();
  assert.equal(usage.trialEndsAt, undefined);
  assert.equal(usage.invoiceLimit, null);
  await app.close();
});

test("the free edition receives XML and PDF by upload and keeps the original", async () => {
  const { app, headers } = await start();
  const own = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice("RE-1") });
  const xml = (await app.inject({ method: "GET", url: `/invoices/${own.json().id}/xml`, headers })).body.replaceAll("RE-1", "LIEFERANT-1");
  const part = upload("rechnung.xml", "application/xml", Buffer.from(xml));
  const received = await app.inject({ method: "POST", url: "/receive/upload", headers: { ...headers, ...part.headers }, payload: part.payload });
  assert.equal(received.statusCode, 200, received.body);
  assert.equal(received.json().direction, "incoming");

  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Length 44>>stream\nBT (Rechnung 4711 Betrag 119 EUR) Tj ET\nendstream endobj\n%%EOF\n");
  const pdfPart = upload("rechnung.pdf", "application/pdf", pdf);
  const pending = await app.inject({ method: "POST", url: "/receive/upload", headers: { ...headers, ...pdfPart.headers }, payload: pdfPart.payload });
  assert.equal(pending.statusCode, 200, pending.body);
  const stored = pending.json().pending;
  assert.equal(stored.status, "needs_confirmation");
  const original = await app.inject({ method: "GET", url: `/invoices/${stored.id}/original`, headers });
  assert.ok(original.rawPayload.equals(pdf));
  await app.close();
});

test("the free edition keeps quotes, contacts, products and the second factor", async () => {
  const { app, headers } = await start();
  const customer = await app.inject({ method: "POST", url: "/customers", headers, payload: { name: "Kunde AG", city: "Berlin" } });
  assert.equal(customer.statusCode, 200);
  const product = await app.inject({ method: "POST", url: "/products", headers, payload: { name: "Beratung", netPrice: 100, vatRate: 19, unit: "HUR" } });
  assert.equal(product.statusCode, 200, product.body);
  const quote = await app.inject({ method: "POST", url: "/quotes", headers, payload: invoice("AN-1") });
  assert.equal(quote.statusCode, 200, quote.body);
  const accepted = await app.inject({ method: "POST", url: `/quotes/${quote.json().id}/accept`, headers, payload: {} });
  assert.equal(accepted.statusCode, 200, accepted.body);
  const totp = await app.inject({ method: "POST", url: "/security/totp/start", headers, payload: {} });
  assert.equal(totp.statusCode, 200);
  const backup = await app.inject({ method: "GET", url: "/backup", headers });
  assert.equal(backup.statusCode, 200);
  assert.equal(backup.json().invoices.length, 1);
  await app.close();
});

test("the free edition guards its data: damaged file, parallel numbers, wrong passwords", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "community-"));
  const { app, headers } = await start(new TenantStore(dir));
  const results = await Promise.all([1, 2, 3].map(() => app.inject({ method: "POST", url: "/invoices", headers, payload: invoice("RE-7") })));
  assert.deepEqual(results.map((item) => item.statusCode).sort(), [200, 400, 400]);
  assert.ok(existsSync(path.join(dir, "blobs")));
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await app.inject({ method: "POST", url: "/login", payload: { email: "a@firma-a.example", password: `falsch-${attempt}` } });
  }
  assert.equal((await app.inject({ method: "POST", url: "/login", payload: { email: "a@firma-a.example", password: "secret-a" } })).statusCode, 429);
  await app.close();

  const file = path.join(dir, "state.json");
  const good = readFileSync(file, "utf8");
  writeFileSync(file, good.slice(0, -30));
  assert.throws(() => new TenantStore(dir), /damaged/);
  writeFileSync(file, good);
  assert.equal(new TenantStore(dir).tenantCount(), 1);
});

test("data written by the hosted edition loads in the free edition unchanged", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "community-move-"));
  const store = new TenantStore(dir);
  const session = store.createTenant("Firma A", "a@firma-a.example", "secret-a");
  const snapshot = store.exportSnapshot() as unknown as Record<string, unknown[]>;
  (snapshot.tenants[0] as Record<string, unknown>).plan = "standard";
  (snapshot.tenants[0] as Record<string, unknown>).webhooks = [{ id: "w1", url: "https://example.org/hook", secret: "s" }];
  snapshot.deals = [{ id: "d1", tenantId: session.tenantId, customerId: "c1", title: "Auftrag", amount: 500, stage: "new", createdAt: "2026-12-01" }];
  snapshot.recurring = [{ id: "r1", tenantId: session.tenantId }];
  const reopened = new TenantStore();
  reopened.importSnapshot(snapshot);
  const again = reopened.exportSnapshot() as unknown as Record<string, unknown[]>;
  assert.deepEqual(again.deals, snapshot.deals);
  assert.deepEqual(again.recurring, snapshot.recurring);
  assert.equal((again.tenants[0] as Record<string, unknown>).plan, "standard");
  assert.deepEqual((again.tenants[0] as Record<string, unknown>).webhooks, (snapshot.tenants[0] as Record<string, unknown>).webhooks);
  assert.equal(reopened.usage({ ...session, role: "owner" }).plan, "community");
});

test("the add-on loader finds the hosted package only where it exists", async () => {
  const present = existsSync(new URL("../enterprise/src/index.ts", import.meta.url));
  const extension = await loadExtension();
  assert.equal(Boolean(extension), present);
});

test("charges, allowances, service period, Skonto and references pass the official check and survive both formats", async () => {
  const { app, headers } = await start();
  const body = invoice("RE-2026-0101", {
    lines: [
      { id: "1", name: "Beratung", quantity: 2, unit: "HUR", netPrice: 100, vatRate: 19 },
      { id: "2", name: "Handbuch", quantity: 3, unit: "C62", netPrice: 9.99, vatRate: 7 },
    ],
    adjustments: [
      { kind: "charge", reason: "Fracht", amount: 12.5, vatRate: 19 },
      { kind: "allowance", reason: "Treuerabatt", amount: 5, vatRate: 7 },
    ],
    deliveryDate: undefined,
    periodStart: "2026-12-01",
    periodEnd: "2026-12-31",
    skonto: [{ days: 10, percent: 2 }],
    orderReference: "PO-4711",
    contractReference: "V-2026-08",
    projectReference: "PRJ-12",
  });
  const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: body });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().official.accepted, true, JSON.stringify(saved.json().findings));
  assert.deepEqual(saved.json().findings.filter((finding: { severity: string }) => finding.severity === "error"), []);

  // 200 + 29.97 lines, + 12.50 freight, - 5.00 allowance. Tax: 212.50 at 19 % and 24.97 at 7 %.
  const sums = invoiceTotals(saved.json().invoice);
  assert.deepEqual([sums.lineTotal, sums.charges, sums.allowances, sums.net, sums.vat, sums.gross], [229.97, 12.5, 5, 237.47, 42.13, 279.6]);

  const id = saved.json().id;
  const xrechnung = await app.inject({ method: "GET", url: `/invoices/${id}/xml?format=ubl&profile=xrechnung`, headers });
  assert.match(xrechnung.body, /#SKONTO#TAGE=10#PROZENT=2\.00#/);
  assert.match(xrechnung.body, /<cbc:StartDate>2026-12-01<\/cbc:StartDate>/);
  const back = readInvoiceXml(xrechnung.body).invoice;
  assert.deepEqual(back.skonto, [{ days: 10, percent: 2 }]);
  assert.equal(back.orderReference, "PO-4711");
  assert.equal(back.adjustments?.length, 2);
  assert.equal(invoiceTotals(back).gross, 279.6);

  const pdf = await app.inject({ method: "GET", url: `/invoices/${id}/pdf`, headers });
  assert.equal(pdf.statusCode, 200);
  assert.match(extractXmlFromPdf(pdf.rawPayload) ?? "", /Treuerabatt/);

  const wrong = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice("RE-2026-0102", { periodStart: "2026-12-31", periodEnd: "2026-12-01", adjustments: [{ kind: "allowance", reason: "Zu viel", amount: 5000, vatRate: 19 }] }) });
  const ids = wrong.json().findings.map((finding: { id: string }) => finding.id);
  assert.ok(ids.includes("BR-29") && ids.includes("ALLOWANCE-TOO-HIGH"), ids.join(","));
});

test("a final invoice deducts what was paid on the partial invoices", async () => {
  const { app, headers } = await start();
  const number = await app.inject({ method: "GET", url: "/invoices/next-number?kind=partial", headers });
  assert.match(number.json().number, /^AR-\d{4}-0001$/);
  const partial = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice(number.json().number, { kind: "partial", lines: [{ id: "1", name: "Abschlag Dachsanierung", quantity: 1, unit: "C62", netPrice: 1000, vatRate: 19 }] }) });
  assert.equal(partial.json().invoice.typeCode, "326");
  assert.equal(partial.json().official.accepted, true, JSON.stringify(partial.json().findings));
  const partialId = partial.json().id;

  const early = await app.inject({ method: "POST", url: "/invoices/final", headers, payload: { partialIds: [partialId] } });
  assert.equal(early.statusCode, 400, "a draft partial invoice cannot go into a final invoice");

  await app.inject({ method: "POST", url: `/invoices/${partialId}/approve`, headers, payload: {} });
  await app.inject({ method: "POST", url: `/invoices/${partialId}/paid`, headers, payload: { amount: 1190 } });

  const final = await app.inject({ method: "POST", url: "/invoices/final", headers, payload: { partialIds: [partialId] } });
  assert.equal(final.statusCode, 200, final.body);
  assert.equal(final.json().invoice.prepaidAmount, 1190);
  assert.match(final.json().invoice.note, /AR-\d{4}-0001 vom .*netto 1\.000,00, USt 190,00, brutto 1\.190,00/);
  assert.deepEqual(final.json().invoice.partialPayments.map((part: { net: number; vat: number; gross: number }) => [part.net, part.vat, part.gross]), [[1000, 190, 1190]]);

  // The user fills in the whole job; the amount due is the total minus the partial payment.
  const done = { ...final.json().invoice, lines: [{ id: "1", name: "Dachsanierung komplett", quantity: 1, unit: "C62", netPrice: 3000, vatRate: 19 }] };
  const saved = await app.inject({ method: "POST", url: `/invoices/${final.json().id}`, headers, payload: done });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().official.accepted, true, JSON.stringify(saved.json().findings));
  const sums = invoiceTotals(saved.json().invoice);
  assert.deepEqual([sums.gross, sums.prepaid, sums.payable], [3570, 1190, 2380]);
  assert.match(saved.json().xml, /<ram:TotalPrepaidAmount>1190\.00<\/ram:TotalPrepaidAmount>\s*<ram:DuePayableAmount>2380\.00/);

  await app.inject({ method: "POST", url: `/invoices/${final.json().id}/approve`, headers, payload: {} });
  const open = await app.inject({ method: "GET", url: "/payments/open", headers });
  assert.equal(open.json().find((item: { id: string }) => item.id === final.json().id).openAmount, 2380);

  const tooMuch = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice("RE-2026-0200", { prepaidAmount: 500 }) });
  assert.ok(tooMuch.json().findings.some((finding: { id: string }) => finding.id === "PREPAID-TOO-HIGH"));
});

test("a received invoice can be rejected with a reply for the supplier", async () => {
  const { app, headers } = await start();
  const own = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice("RE-1") });
  const xml = (await app.inject({ method: "GET", url: `/invoices/${own.json().id}/xml`, headers })).body.replaceAll("RE-1", "LIEFERANT-7");
  const part = upload("rechnung.xml", "application/xml", Buffer.from(xml));
  const received = await app.inject({ method: "POST", url: "/receive/upload", headers: { ...headers, ...part.headers }, payload: part.payload });
  assert.equal(received.statusCode, 200, received.body);
  const id = received.json().id;

  const preview = await app.inject({ method: "POST", url: `/invoices/${id}/reject/preview`, headers, payload: { reason: "Bestellnummer fehlt" } });
  assert.match(preview.json().text, /Rechnung LIEFERANT-7 vom 22\.12\.2026/);
  assert.match(preview.json().text, /Grund: Bestellnummer fehlt/);
  assert.equal(preview.json().to, "a@firma-a.example");

  const empty = await app.inject({ method: "POST", url: `/invoices/${id}/reject`, headers, payload: { reason: "  " } });
  assert.equal(empty.statusCode, 400);
  const outgoing = await app.inject({ method: "POST", url: `/invoices/${own.json().id}/reject`, headers, payload: { reason: "x" } });
  assert.equal(outgoing.statusCode, 400);

  // No mail server is set up in the test, so the reply is not sent and the user is told.
  const rejected = await app.inject({ method: "POST", url: `/invoices/${id}/reject`, headers, payload: { reason: "Bestellnummer fehlt", notify: true } });
  assert.equal(rejected.statusCode, 200, rejected.body);
  assert.equal(rejected.json().invoice.status, "rejected");
  assert.equal(rejected.json().mail.sent.ok, false);
  assert.equal(rejected.json().invoice.rejection.mailedTo, undefined);

  const open = await app.inject({ method: "GET", url: "/payments/open", headers });
  assert.equal(open.json().some((item: { id: string }) => item.id === id), false);
  const approve = await app.inject({ method: "POST", url: `/invoices/${id}/approve`, headers, payload: {} });
  assert.equal(approve.statusCode, 400, "a rejected invoice cannot be approved");

  // The supplier sends the corrected invoice under the same number. It must come in.
  const again = await app.inject({ method: "POST", url: "/receive/upload", headers: { ...headers, ...part.headers }, payload: part.payload });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().status, "received");
});

test("retention is never below eight years and pages carry a script policy", async () => {
  const { app, headers } = await start();
  const low = await app.inject({ method: "POST", url: "/company/retention", headers, payload: { years: 3 } });
  assert.equal(low.json().retentionYears, 8);
  const high = await app.inject({ method: "POST", url: "/company/retention", headers, payload: { years: 10 } });
  assert.equal(high.json().retentionYears, 10);
  const page = await app.inject({ method: "GET", url: "/health" });
  assert.match(String(page.headers["content-security-policy"]), /script-src 'self'/);
});

test("sign-up asks for a confirmed address when the server requires it", async () => {
  process.env.REQUIRE_EMAIL_CONFIRMATION = "1";
  const smtp = process.env.SMTP_HOST;
  delete process.env.SMTP_HOST;
  try {
    const store = new TenantStore();
    const app = await buildApp(store);
    // Without a mail service the link cannot arrive, so nobody is held up, and nobody is promised a mail.
    const first = await buildApp(new TenantStore());
    const early = await first.inject({ method: "POST", url: "/tenants", payload: { name: "Früh GmbH", email: "frueh@firma.example", password: "secret-a" } });
    assert.equal(early.json().emailPending, false);
    const earlyHeaders = { authorization: `Bearer ${early.json().token}` };
    assert.equal((await first.inject({ method: "POST", url: "/users/invite", headers: earlyHeaders, payload: { email: "c@firma.example", role: "viewer" } })).statusCode, 200);
    const reset = await first.inject({ method: "POST", url: "/password/reset-request", payload: { email: "frueh@firma.example" } });
    assert.match(reset.json().error, /cannot send mail/);
    // Port 9 refuses at once: mail counts as set up, and the rule applies, also to the company from before.
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = "9";
    assert.equal((await first.inject({ method: "GET", url: "/session", headers: earlyHeaders })).json().emailPending, true);
    const created = await app.inject({ method: "POST", url: "/tenants", payload: { name: "Neu GmbH", email: "neu@firma.example", password: "secret-a" } });
    assert.equal(created.json().emailPending, true);
    const headers = { authorization: `Bearer ${created.json().token}` };
    assert.equal((await app.inject({ method: "GET", url: "/session", headers })).json().emailPending, true);

    // Until the link is used: no invitations and no mail to others.
    const invite = await app.inject({ method: "POST", url: "/users/invite", headers, payload: { email: "b@firma.example", role: "viewer" } });
    assert.equal(invite.statusCode, 400);
    assert.match(invite.json().message ?? invite.body, /confirm your email/);

    const wrong = await app.inject({ method: "POST", url: "/email/confirm", payload: { token: "nope" } });
    assert.equal(wrong.statusCode, 400);
    const me = (await app.inject({ method: "GET", url: "/session", headers })).json();
    const link = store.requestEmailConfirmation(me.userId);
    assert.ok(link?.token);
    // A confirmation link is not a password link.
    const misuse = await app.inject({ method: "POST", url: "/password/reset", payload: { token: link!.token, password: "another-secret" } });
    assert.equal(misuse.statusCode, 400);
    const ok = await app.inject({ method: "POST", url: "/email/confirm", payload: { token: link!.token } });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal((await app.inject({ method: "GET", url: "/session", headers })).json().emailPending, false);
    const again = await app.inject({ method: "POST", url: "/email/confirm", payload: { token: link!.token } });
    assert.equal(again.statusCode, 400, "the link works once");
    const inviteNow = await app.inject({ method: "POST", url: "/users/invite", headers, payload: { email: "b@firma.example", role: "viewer" } });
    assert.equal(inviteNow.statusCode, 200, inviteNow.body);
  } finally {
    delete process.env.REQUIRE_EMAIL_CONFIRMATION;
    delete process.env.SMTP_PORT;
    if (smtp == null) delete process.env.SMTP_HOST;
    else process.env.SMTP_HOST = smtp;
  }
});

test("files attached to an invoice travel inside the XML and come back out", async () => {
  const { app, headers } = await start();
  const sheet = Buffer.from("Datum;Stunden\n2026-12-01;8\n2026-12-02;6,5\n");
  const body = invoice("RE-2026-0300", { attachments: [{ name: "Stundenzettel.csv", mime: "text/csv", description: "Stundenzettel Dezember", data: sheet.toString("base64") }] });
  const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: body });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().official.accepted, true, JSON.stringify(saved.json().findings));
  const kept = saved.json().invoice.attachments[0];
  assert.equal(kept.data, undefined, "the stored invoice names the file, the content lives in the archive");
  assert.equal(kept.size, sheet.length);
  assert.match(saved.json().xml, /filename="Stundenzettel\.csv"/);

  const file = await app.inject({ method: "GET", url: `/invoices/${saved.json().id}/attachments/0`, headers });
  assert.equal(file.rawPayload.toString(), sheet.toString());

  // Changing the draft keeps the file, and the XRechnung form carries it too.
  const changed = await app.inject({ method: "POST", url: `/invoices/${saved.json().id}`, headers, payload: { ...saved.json().invoice, note: "Mit Anlage" } });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.match(changed.json().xml, /filename="Stundenzettel\.csv"/);
  const ubl = await app.inject({ method: "GET", url: `/invoices/${saved.json().id}/xml?format=ubl&profile=xrechnung`, headers });
  assert.match(ubl.body, /EmbeddedDocumentBinaryObject/);
  const back = readInvoiceXml(ubl.body).invoice;
  assert.equal(Buffer.from(back.attachments![0]!.data!, "base64").toString(), sheet.toString());

  const bad = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice("RE-2026-0301", { attachments: [{ name: "tool.exe", mime: "application/x-msdownload", data: "TVo=" }] }) });
  assert.ok(bad.json().findings.some((finding: { id: string }) => finding.id === "BR-CL-24"));
  const big = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice("RE-2026-0302", { attachments: [{ name: "gross.pdf", mime: "application/pdf", data: Buffer.alloc(1_600_000, 65).toString("base64") }] }) });
  assert.equal(big.statusCode, 400);
});

test("contacts and products come in from CSV files of other tools", async () => {
  const { app, headers } = await start();
  const contacts = "\uFEFFFirma;Straße;PLZ;Ort;Land;E-Mail;USt-IdNr.;Kontaktart;Notiz\r\n\"Müller & Söhne GmbH\";\"Hauptstr. 5\";50667;Köln;Deutschland;info@mueller.example;DE 811 111 111;Kunde;x\r\nHolz Lang;Am Wald 2;80331;München;DE;;;Lieferant;\r\n;Ohne Name 1;;;;;;;\r\nFalsch AG;Weg 1;10115;Berlin;DE;keine-mail;;;\r\n";
  const preview = await app.inject({ method: "POST", url: "/import/contacts", headers, payload: { csv: contacts, dryRun: true } });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.deepEqual([preview.json().rows, preview.json().created, preview.json().skipped.length], [4, 2, 2]);
  assert.deepEqual(preview.json().unused, ["Notiz"]);
  assert.equal((await app.inject({ method: "GET", url: "/customers", headers })).json().length, 0, "a dry run stores nothing");

  await app.inject({ method: "POST", url: "/import/contacts", headers, payload: { csv: contacts } });
  const list = (await app.inject({ method: "GET", url: "/customers", headers })).json();
  const mueller = list.find((item: { name: string }) => item.name === "Müller & Söhne GmbH");
  assert.deepEqual([mueller.street, mueller.postcode, mueller.city, mueller.country, mueller.vatId, mueller.kind], ["Hauptstr. 5", "50667", "Köln", "DE", "DE811111111", "customer"]);
  assert.equal(list.find((item: { name: string }) => item.name === "Holz Lang").kind, "supplier");

  // The same file again updates and does not double.
  const second = await app.inject({ method: "POST", url: "/import/contacts", headers, payload: { csv: contacts } });
  assert.deepEqual([second.json().created, second.json().updated], [0, 2]);
  assert.equal((await app.inject({ method: "GET", url: "/customers", headers })).json().length, 2);

  const products = "Artikelnummer,Bezeichnung,Verkaufspreis,Steuersatz,Einheit\nA-1,\"Beratung, vor Ort\",\"1.250,50\",19%,Std.\nA-2,Handbuch,9.99,0.07,Stück\nA-3,Kaputt,abc,19,Stk\n";
  const imported = await app.inject({ method: "POST", url: "/import/products", headers, payload: { csv: products } });
  assert.deepEqual([imported.json().created, imported.json().skipped.length], [2, 1], imported.body);
  const items = (await app.inject({ method: "GET", url: "/products", headers })).json();
  const consulting = items.find((item: { sku: string }) => item.sku === "A-1");
  assert.deepEqual([consulting.name, consulting.netPrice, consulting.vatRate, consulting.unit], ["Beratung, vor Ort", 1250.5, 19, "HUR"]);
  assert.equal(items.find((item: { sku: string }) => item.sku === "A-2").vatRate, 7);
});

test("the start page explains the 2027 duty and the settings name the installed rules", async () => {
  const { app, headers } = await start();
  const board = await app.inject({ method: "GET", url: "/dashboard", headers });
  const notice = board.json().notices.find((item: { id: string }) => item.id === "einvoice-2027");
  assert.match(notice.de, /800\.000 Euro/);
  const status = await app.inject({ method: "GET", url: "/validator/status", headers });
  assert.deepEqual([status.json().ready, status.json().rules], [true, "XRechnung 3.0.2"]);
  assert.equal(status.json().latest, undefined, "the publisher is only asked on request");
});

test("the API description lists every route the server has", async () => {
  const app = await buildApp(new TenantStore());
  await app.ready();
  const routes = (app as unknown as { routeList: { method: string; url: string }[] }).routeList;
  const described = JSON.parse(readFileSync("docs/openapi.json", "utf8")).paths as Record<string, Record<string, unknown>>;
  const missing = routes
    .filter((route) => route.url !== "/*" && route.url !== "/" && !/\.(html|js|css|svg|png)$/.test(route.url))
    .filter((route) => !described[route.url.replace(/:(\w+)/g, "{$1}")]?.[route.method.toLowerCase()])
    .map((route) => `${route.method} ${route.url}`);
  assert.deepEqual(missing, [], "run npm run openapi");
});

test("security.txt appears only when a contact is set", async () => {
  const app = await buildApp(new TenantStore());
  assert.equal((await app.inject({ method: "GET", url: "/.well-known/security.txt" })).statusCode, 404);
  process.env.SECURITY_CONTACT = "security@example.org";
  try {
    const answer = await app.inject({ method: "GET", url: "/.well-known/security.txt" });
    assert.match(answer.body, /^Contact: mailto:security@example\.org\nExpires: \d{4}-\d{2}-\d{2}T/);
  } finally {
    delete process.env.SECURITY_CONTACT;
  }
});

test("the go-live check names what blocks a live server", async () => {
  const { corePreflight } = await import("../src/server/preflight.js");
  const level = (items: { id: string; level: string }[], id: string) => items.find((item) => item.id === id)?.level;
  const bare = corePreflight({ NODE_ENV: "production" });
  assert.equal(level(bare, "address"), "blocker");
  assert.equal(level(bare, "mail"), "warning");
  const plain = corePreflight({ NODE_ENV: "production", PUBLIC_APP_URL: "http://rechnung.example.de", REQUIRE_EMAIL_CONFIRMATION: "1" });
  assert.equal(level(plain, "address"), "blocker", "a live server needs https");
  assert.equal(level(plain, "confirmation"), "blocker", "confirmation without mail locks everyone out");
  const good = corePreflight({ NODE_ENV: "production", PUBLIC_APP_URL: "https://rechnung.example.de", REQUIRE_EMAIL_CONFIRMATION: "1", SMTP_HOST: "smtp.example.de", TRUST_PROXY: "1", SECURITY_CONTACT: "s@example.de", DATABASE_URL: "postgres://x" });
  assert.deepEqual(good.filter((item) => item.level === "blocker"), []);
  assert.equal(level(good, "validator"), "ok");
});

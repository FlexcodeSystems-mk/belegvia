import assert from "node:assert/strict";
import test from "node:test";
import { ecbRate } from "../src/connectors/ecb.js";
import type { Invoice } from "../src/engine/invoice.js";
import { writeInvoiceXml } from "../src/engine/xml.js";
import { pdfPageText } from "../src/receive/compare.js";
import { buildApp } from "../src/server/app.js";
import { TenantStore } from "../src/tenant/store.js";
import { readyCompany } from "./ready-company.js";

// The flows around the invoice: notes, inbox, several at once, reports, number gaps, papers, hours, prices, orders.

function invoice(number: string, extra: Partial<Invoice> = {}): Invoice {
  return {
    number, issueDate: "2026-12-22", dueDate: "2027-01-05", deliveryDate: "2026-12-20", currency: "EUR", profile: "en16931",
    seller: { name: "Firma A", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789", email: "a@firma-a.example", phone: "0211123456", contactName: "Max" },
    buyer: { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", email: "k@kunde.example" },
    lines: [{ id: "1", name: "Beratung", quantity: 10, unit: "HUR", netPrice: 100, vatRate: 19 }],
    iban: "DE89370400440532013000", bic: "COBADEFFXXX", paymentTerms: "14 Tage", buyerReference: "04011000-12345-03", ...extra,
  };
}

async function start() {
  const store = new TenantStore();
  const app = await buildApp(store);
  const created = await app.inject({ method: "POST", url: "/tenants", payload: { name: "Firma A", email: "a@firma-a.example", password: "secret-a" } });
  const headers = { authorization: `Bearer ${created.json().token}` };
  await readyCompany(app, headers);
  const call = async (method: "GET" | "POST" | "DELETE", url: string, payload?: unknown) => {
    const response = await app.inject({ method, url, headers, payload: payload as never });
    return { status: response.statusCode, body: response.headers["content-type"]?.toString().includes("json") ? response.json() : response.body, raw: response.rawPayload };
  };
  return { app, headers, store, call };
}

function upload(xml: string) {
  const boundary = "XBOUNDARY";
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="r.xml"\r\nContent-Type: application/xml\r\n\r\n`), Buffer.from(xml), Buffer.from(`\r\n--${boundary}--\r\n`)]),
  };
}

test("notes stay with the document, show in the history and are never part of the invoice", async () => {
  const { call } = await start();
  const saved = (await call("POST", "/invoices", invoice("RE-8001"))).body;
  assert.equal((await call("POST", `/invoices/${saved.id}/notes`, { text: "  Kunde ruft Freitag zurück.  " })).status, 200);
  assert.equal((await call("POST", `/invoices/${saved.id}/notes`, { text: "   " })).status, 400);
  const timeline = (await call("GET", `/invoices/${saved.id}/timeline`)).body;
  const note = timeline.events.find((event: { action: string }) => event.action === "note");
  assert.equal(note.text, "Kunde ruft Freitag zurück.");
  assert.equal(note.user, "a@firma-a.example");
  assert.doesNotMatch((await call("GET", `/invoices/${saved.id}/xml`)).body, /ruft Freitag/);
});

test("the inbox counts what waits for which step, and several invoices are approved at once", async () => {
  const { app, headers, call } = await start();
  const send = async (number: string, breakIt = false) => {
    let xml = writeInvoiceXml(invoice(number, { seller: { ...invoice("x").seller, name: "Lieferant GmbH" }, buyer: { ...invoice("x").buyer, name: "Firma A" } }), "cii");
    if (breakIt) xml = xml.replace(/<ram:SpecifiedTaxRegistration>[\s\S]*?<\/ram:SpecifiedTaxRegistration>/g, "");
    const form = upload(xml);
    const response = await app.inject({ method: "POST", url: "/receive/upload", payload: form.payload, headers: { ...form.headers, ...headers } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().id as string;
  };
  const good1 = await send("ER-1");
  const good2 = await send("ER-2");
  const bad = await send("ER-3", true);
  let inbox = (await call("GET", "/inbox")).body;
  assert.deepEqual(inbox.counts, { confirm: 0, check: 1, approve: 2, pay: 0, rejected: 0 });
  assert.equal(inbox.groups.check[0].number, "ER-3");

  const bulk = (await call("POST", "/invoices/bulk/approve", { ids: [good1, good2, bad, "nope"] })).body;
  assert.deepEqual(bulk.done.sort(), [good1, good2].sort());
  assert.deepEqual(bulk.failed.map((item: { number: string }) => item.number).sort(), ["", "ER-3"]);
  inbox = (await call("GET", "/inbox")).body;
  assert.deepEqual(inbox.counts, { confirm: 0, check: 1, approve: 0, pay: 2, rejected: 0 });
  assert.equal(inbox.toPay, 2380);
  assert.equal((await call("POST", "/invoices/bulk/approve", { ids: [] })).status, 400);
});

test("the sales report states months, customers, products and tax in euro, and number gaps are found", async () => {
  const { call } = await start();
  const book = async (data: Invoice) => {
    const saved = (await call("POST", "/invoices", data)).body;
    assert.ok(saved.id, JSON.stringify(saved));
    assert.equal((await call("POST", `/invoices/${saved.id}/approve`, {})).status, 200);
    return saved.id as string;
  };
  await book(invoice("RE-2026-0001", { issueDate: "2026-03-10" }));
  await book(invoice("RE-2026-0002", { issueDate: "2026-03-20", buyer: { ...invoice("x").buyer, name: "Zweite GmbH" }, lines: [{ id: "1", name: "Wartung", quantity: 2, unit: "C62", netPrice: 250, vatRate: 7 }] }));
  // 1,100 US dollars at 1.10 dollars per euro are 1,000 euros.
  await book(invoice("RE-2026-0005", { issueDate: "2026-11-02", currency: "USD", exchangeRate: 1.1, lines: [{ id: "1", name: "Beratung", quantity: 11, unit: "HUR", netPrice: 100, vatRate: 19 }] }));
  await call("POST", "/invoices", invoice("RE-2026-0006", { issueDate: "2026-11-03" }));

  const report = (await call("GET", "/reports/sales?year=2026")).body;
  assert.equal(report.total.count, 3, "drafts do not count");
  assert.equal(report.total.net, 2500);
  assert.equal(report.months[2].net, 1500);
  assert.equal(report.months[10].net, 1000);
  assert.deepEqual(report.customers.map((row: { name: string; net: number }) => `${row.name}:${row.net}`), ["Kunde AG:2000", "Zweite GmbH:500"]);
  assert.deepEqual(report.products.map((row: { name: string; net: number }) => `${row.name}:${row.net}`), ["Beratung:2000", "Wartung:500"]);
  assert.deepEqual(report.taxes.map((row: { rate: number; net: number; vat: number }) => `${row.rate}:${row.net}:${row.vat}`), ["19:2000:380", "7:500:35"]);
  assert.equal(report.withoutRate, 0);
  const csv = await call("GET", "/reports/sales?year=2026&format=csv");
  assert.match(csv.body, /"2026-03";"2";"1500,00"/);
  assert.equal((await call("GET", "/reports/sales?year=2025")).body.total.count, 0);

  const gaps = (await call("GET", "/reports/number-gaps")).body;
  assert.deepEqual(gaps, [{ series: "RE-2026-", missing: ["RE-2026-0003", "RE-2026-0004"] }]);
  const notices = (await call("GET", "/dashboard")).body.notices as { id: string; de: string }[];
  assert.match(notices.find((item) => item.id === "number-gap")!.de, /RE-2026-0003, RE-2026-0004/);

  // A foreign-currency invoice without a rate is flagged.
  const noRate = (await call("POST", "/invoices", invoice("RE-2026-0007", { currency: "USD" }))).body;
  assert.ok(noRate.findings.some((finding: { id: string }) => finding.id === "FX-RATE"));
});

test("the ECB rate is read from the bank's table and a failure asks for a rate by hand", async () => {
  const real = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    return new Response("KEY,FREQ,CURRENCY,TIME_PERIOD,OBS_VALUE\nEXR.D.CHF.EUR.SP00.A,D,CHF,2026-12-21,0.9412\nEXR.D.CHF.EUR.SP00.A,D,CHF,2026-12-22,0.9431\n", { status: 200 });
  }) as never;
  try {
    assert.deepEqual(await ecbRate("CHF", "2026-12-24"), { currency: "CHF", rate: 0.9431, date: "2026-12-22", source: "ECB" });
    assert.match(urls[0]!, /D\.CHF\.EUR\.SP00\.A\?startPeriod=2026-12-14&endPeriod=2026-12-24/);
    await ecbRate("CHF", "2026-12-24");
    assert.equal(urls.length, 1, "the second question is answered from memory");
    assert.deepEqual(await ecbRate("EUR", "2026-12-24"), { currency: "EUR", rate: 1, date: "2026-12-24", source: "fixed" });
    await assert.rejects(() => ecbRate("dollar", "2026-12-24"), /three-letter/);
    globalThis.fetch = (async () => new Response("", { status: 503 })) as never;
    await assert.rejects(() => ecbRate("GBP", "2026-12-24"), /enter it by hand/);
  } finally {
    globalThis.fetch = real;
  }
});

test("quote, order confirmation and delivery note come as PDFs with the right content", async () => {
  const { call } = await start();
  const quote = (await call("POST", "/quotes", { ...invoice("AN-1"), validUntil: "2027-01-31" })).body;
  assert.ok(quote.id, JSON.stringify(quote));
  const asQuote = await call("GET", `/quotes/${quote.id}/pdf`);
  assert.equal(asQuote.status, 200);
  const quoteText = await pdfPageText(asQuote.raw);
  assert.match(quoteText, /Angebot/);
  assert.match(quoteText, /Gültig bis\s+31\.01\.2027/);
  assert.match(quoteText, /1\.190,00 EUR/);
  assert.match(await pdfPageText((await call("GET", `/quotes/${quote.id}/pdf?as=order`)).raw), /Auftragsbestätigung/);

  const saved = (await call("POST", "/invoices", invoice("RE-8100"))).body;
  const note = await call("GET", `/invoices/${saved.id}/delivery-note`);
  const noteText = await pdfPageText(note.raw);
  assert.match(noteText, /Lieferschein/);
  assert.match(noteText, /Zur Rechnung\s+RE-8100/);
  assert.match(noteText, /Beratung/);
  assert.doesNotMatch(noteText, /1\.190,00|100,00/, "a delivery note shows no prices");
  assert.match(noteText, /Datum, Unterschrift/);
});

test("hours are recorded and become one draft invoice with labour lines", async () => {
  const { call } = await start();
  const customer = (await call("POST", "/customers", { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", email: "k@kunde.example", paymentDays: 10 })).body;
  assert.equal((await call("POST", "/time-entries", { date: "2026-12-01", customerId: customer.id, description: "Montage Heizung", hours: 3.5, rate: 68 })).status, 200);
  const second = (await call("POST", "/time-entries", { date: "2026-12-03", customerId: customer.id, description: "Wartung", hours: 2, rate: 68 })).body;
  assert.equal((await call("POST", "/time-entries", { date: "2026-12-03", customerId: customer.id, description: "x", hours: 30, rate: 68 })).status, 400);
  assert.equal((await call("POST", "/time-entries", { date: "2026-12-03", customerId: "nobody", description: "x", hours: 1, rate: 68 })).status, 404);
  assert.equal((await call("GET", "/time-entries")).body.length, 2);

  const made = await call("POST", "/time-entries/invoice", { customerId: customer.id });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const draft = made.body;
  assert.equal(draft.status, "draft");
  assert.equal(draft.invoice.lines.length, 2);
  assert.equal(draft.invoice.lines[0].name, "01.12.2026: Montage Heizung");
  assert.equal(draft.invoice.lines[0].labour, true);
  assert.equal(draft.invoice.periodStart, "2026-12-01");
  assert.equal(draft.invoice.periodEnd, "2026-12-03");
  assert.equal(draft.official.accepted, true, JSON.stringify(draft.findings));
  assert.match(draft.xml, /Lohn- und Arbeitskosten: 374,00 EUR netto/);
  assert.equal(draft.origin.kind, "time");
  // Invoiced hours are locked and are not invoiced twice.
  assert.ok((await call("GET", "/time-entries")).body.every((entry: { invoiceId?: string }) => entry.invoiceId === draft.id));
  assert.equal((await call("DELETE", `/time-entries/${second.id}`)).status, 400);
  assert.equal((await call("POST", "/time-entries/invoice", { customerId: customer.id })).status, 400);
});

test("a price list gives a customer a fixed price or a discount, and the customer keeps a preferred format", async () => {
  const { call } = await start();
  const product = (await call("POST", "/products", { name: "Wartung", netPrice: 200, vatRate: 19, unit: "C62" })).body;
  const other = (await call("POST", "/products", { name: "Anfahrt", netPrice: 50, vatRate: 19, unit: "C62" })).body;
  const list = (await call("POST", "/price-lists", { name: "Stammkunden", discountPercent: 10, prices: { [product.id]: 170, unknown: 1 } })).body;
  assert.deepEqual(list.prices, { [product.id]: 170 });
  const customer = (await call("POST", "/customers", { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", priceListId: list.id, profile: "xrechnung" })).body;
  assert.equal(customer.priceListId, list.id);
  assert.equal(customer.profile, "xrechnung");
  assert.equal((await call("POST", "/customers", { name: "Andere GmbH", street: "a", postcode: "1", city: "b", priceListId: "made-up", profile: "word" })).body.priceListId, undefined);
  assert.deepEqual((await call("GET", `/price?customerId=${customer.id}&productId=${product.id}`)).body, { netPrice: 170, discountPercent: 0, list: "Stammkunden" });
  assert.deepEqual((await call("GET", `/price?customerId=${customer.id}&productId=${other.id}`)).body, { netPrice: 50, discountPercent: 10, list: "Stammkunden" });
  assert.deepEqual((await call("GET", `/price?productId=${product.id}`)).body, { netPrice: 200, discountPercent: 0 });
  assert.equal((await call("DELETE", `/price-lists/${list.id}`)).status, 200);
  assert.equal((await call("GET", "/customers")).body.find((item: { id: string }) => item.id === customer.id).priceListId, undefined);
  assert.equal((await call("GET", "/company")).body.priceLists, undefined, "lists do not travel with the company record");
});

test("a bill is compared with its purchase order: matched, more than ordered, or unknown order", async () => {
  const { app, headers, call } = await start();
  const order = (await call("POST", "/purchase-orders", { number: "PO-4711", supplier: "Lieferant GmbH", date: "2026-12-01", lines: [{ name: "Beratung", quantity: 10, netPrice: 100 }] })).body;
  assert.equal(order.net, 1000);
  assert.equal((await call("POST", "/purchase-orders", { number: "po 4711", supplier: "X", lines: [{ name: "a", quantity: 1, netPrice: 1 }] })).status, 400, "the same number twice");
  const receive = async (number: string, reference: string, netPrice = 100) => {
    const form = upload(writeInvoiceXml(invoice(number, { orderReference: reference, seller: { ...invoice("x").seller, name: "Lieferant GmbH" }, buyer: { ...invoice("x").buyer, name: "Firma A" }, lines: [{ id: "1", name: "Beratung", quantity: 10, unit: "HUR", netPrice, vatRate: 19 }] }), "cii"));
    const response = await app.inject({ method: "POST", url: "/receive/upload", payload: form.payload, headers: { ...form.headers, ...headers } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  };
  const fits = await receive("ER-10", "po-4711");
  assert.ok(!fits.findings.some((finding: { id: string }) => finding.id.startsWith("PO-")));
  assert.equal((await call("GET", `/invoices/${fits.id}/timeline`)).body.order.state, "matched");
  let orders = (await call("GET", "/purchase-orders")).body;
  assert.equal(orders[0].state, "billed");
  assert.equal(orders[0].bills[0].number, "ER-10");

  const tooMuch = await receive("ER-11", "PO-4711", 20);
  const warning = tooMuch.findings.find((finding: { id: string }) => finding.id === "PO-AMOUNT");
  assert.match(warning.de, /200,00 Euro netto mehr berechnet als bestellt/);
  assert.equal(warning.severity, "warning");
  orders = (await call("GET", "/purchase-orders")).body;
  assert.equal(orders[0].state, "over");
  assert.equal(orders[0].open, -200);

  const unknown = await receive("ER-12", "PO-9999");
  assert.ok(unknown.findings.some((finding: { id: string }) => finding.id === "PO-UNKNOWN"));
});

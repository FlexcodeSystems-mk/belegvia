import assert from "node:assert/strict";
import test from "node:test";
import { detectSource, readContactRows, readProductRows } from "../src/connectors/master-csv.js";
import { assess, classify, repairNotes } from "../src/engine/assessment.js";
import { fullNote, labourShare, type Invoice } from "../src/engine/invoice.js";
import { writeInvoiceXml } from "../src/engine/xml.js";
import { extractXmlFromPdf, writeInvoicePdf } from "../src/pdf/invoice-pdf.js";
import { compareTextWithInvoice, comparePdfWithInvoice, pdfPageText } from "../src/receive/compare.js";
import { buildApp } from "../src/server/app.js";
import { TenantStore } from "../src/tenant/store.js";
import { readSecondReport, secondValidatorReady } from "../src/validation/second.js";
import { readyCompany } from "./ready-company.js";

// Checking as the main promise: error kinds, repair notes, PDF against data, second opinion, certificate, public check.

function invoice(number: string, extra: Partial<Invoice> = {}): Invoice {
  return {
    number,
    issueDate: "2026-12-22",
    dueDate: "2027-01-05",
    deliveryDate: "2026-12-20",
    currency: "EUR",
    profile: "en16931",
    seller: { name: "Lieferant GmbH", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789", email: "a@lieferant.example", phone: "0211123456", contactName: "Max" },
    buyer: { name: "Firma A", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", email: "k@firma-a.example" },
    lines: [{ id: "1", name: "Beratung", quantity: 10, unit: "HUR", netPrice: 100, vatRate: 19 }],
    iban: "DE89370400440532013000",
    bic: "COBADEFFXXX",
    paymentTerms: "14 Tage",
    buyerReference: "04011000-12345-03",
    ...extra,
  };
}

async function start() {
  const store = new TenantStore();
  const app = await buildApp(store);
  const created = await app.inject({ method: "POST", url: "/tenants", payload: { name: "Firma A", email: "a@firma-a.example", password: "secret-a" } });
  const headers = { authorization: `Bearer ${created.json().token}` };
  await readyCompany(app, headers);
  return { app, headers, store };
}

function upload(name: string, type: string, content: Buffer) {
  const boundary = "XBOUNDARY";
  return {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--\r\n`)]),
  };
}

test("findings are sorted into format, content and business rule errors, worst first", () => {
  const f = (id: string, severity: "error" | "warning" = "error") => ({ id, severity, de: id, en: id });
  assert.equal(classify(f("BR-02"), "official").errorClass, "content");
  assert.equal(classify(f("BR-02"), "official").mandatory, "Nr. 4");
  assert.equal(classify(f("BR-CO-15"), "official").errorClass, "content");
  assert.equal(classify(f("BR-S-08"), "official").mandatory, "Nr. 7");
  assert.equal(classify(f("BR-DE-15"), "official").errorClass, "rule", "the buyer reference is no detail required by VAT law");
  assert.equal(classify(f("BR-CL-23"), "official").errorClass, "rule");
  assert.equal(classify(f("DE-PROFILE"), "official").errorClass, "format");
  assert.equal(classify(f("cvc-complex-type.2.4.a"), "official").errorClass, "format");
  assert.equal(classify(f("PDF-XML-IBAN"), "compare").errorClass, "content");

  assert.equal(assess([{ source: "own", findings: [] }]).verdict, "ok");
  assert.equal(assess([{ source: "own", findings: [f("SKONTO", "warning")] }]).verdict, "warnings");
  assert.equal(assess([{ source: "official", findings: [f("BR-DE-15")] }]).verdict, "rule");
  assert.equal(assess([{ source: "official", findings: [f("BR-DE-15"), f("BR-03")] }]).verdict, "content");
  const worst = assess([{ source: "official", findings: [f("BR-DE-15"), f("BR-03"), f("DE-PROFILE")] }]);
  assert.equal(worst.verdict, "format");
  assert.deepEqual(worst.findings.map((item) => item.errorClass), ["format", "content", "rule"]);
  assert.match(worst.consequenceDe, /sonstige Rechnung/);

  // The same rule from two checkers is listed once. Repair notes do not repeat themselves.
  const twice = assess([{ source: "official", findings: [f("BR-06"), f("BR-08")] }, { source: "second", findings: [f("BR-06")] }]);
  assert.equal(twice.findings.length, 2);
  assert.equal(repairNotes(twice).length, 1);
  assert.match(repairNotes(twice)[0]!, /§ 14 Abs. 4 Nr. 1 UStG/);
});

test("the visible PDF is compared with the data, and a different bank account is an error", async () => {
  const data = invoice("RE-7001");
  const xml = writeInvoiceXml(data, "cii");
  const pdf = await writeInvoicePdf(data, xml);
  const text = await pdfPageText(pdf);
  assert.match(text, /RE-7001/);
  const same = await comparePdfWithInvoice(pdf, data);
  assert.equal(same.readable, true);
  assert.deepEqual(same.checked.filter((item) => !item.found), [], JSON.stringify(same.checked));
  assert.ok(same.checked.length >= 5);

  // The data names another account and another total than the page shows.
  const changed = await comparePdfWithInvoice(pdf, { ...data, iban: "DE02120300000000202051", lines: [{ ...data.lines[0]!, netPrice: 110 }] });
  const ids = changed.findings.map((finding) => `${finding.id}:${finding.severity}`);
  assert.ok(ids.includes("PDF-XML-IBAN:error"), ids.join());
  assert.ok(ids.includes("PDF-XML-GROSS:error"), ids.join());

  // Thousands separators in both styles, and a scan without words.
  const big = invoice("RE-7002", { lines: [{ id: "1", name: "Anlage", quantity: 1, unit: "C62", netPrice: 12500, vatRate: 19 }] });
  for (const shown of ["14.875,00", "14,875.00", "14 875,00", "14875,00"]) {
    const result = compareTextWithInvoice(`Rechnung RE-7002 vom 22.12.2026 Gesamt ${shown} EUR USt 2.375,00 IBAN DE89 3704 0044 0532 0130 00 USt-IdNr. DE123456789 Lieferant GmbH`, big);
    assert.deepEqual(result.findings, [], shown);
  }
  assert.equal(compareTextWithInvoice("", big).readable, false);
});

test("a received ZUGFeRD file gets its comparison, assessment, timeline and certificate", async () => {
  const { app, headers } = await start();
  const data = invoice("RE-7003");
  const pdf = await writeInvoicePdf(data, writeInvoiceXml(data, "cii"));
  const received = await app.inject({ method: "POST", url: "/receive/upload", ...upload("rechnung.pdf", "application/pdf", pdf), headers: { ...upload("x", "y", Buffer.alloc(0)).headers, ...headers } });
  assert.equal(received.statusCode, 200, received.body);
  assert.equal(received.json().compare.readable, true);
  const id = received.json().pending.id;
  const confirmed = await app.inject({ method: "POST", url: `/invoices/${id}/confirm`, headers, payload: data });
  assert.ok(extractXmlFromPdf(pdf));
  assert.equal(confirmed.statusCode, 200, confirmed.body);

  const assessment = (await app.inject({ method: "GET", url: `/invoices/${id}/assessment`, headers })).json();
  assert.ok(["ok", "warnings"].includes(assessment.verdict), JSON.stringify(assessment.findings));
  assert.equal(assessment.compare.checked.every((item: { found: boolean }) => item.found), true);

  const timeline = (await app.inject({ method: "GET", url: `/invoices/${id}/timeline`, headers })).json();
  assert.deepEqual(timeline.steps.map((step: { id: string }) => step.id), ["received", "approved", "paid"]);
  assert.equal(timeline.next.id, "approve");
  assert.ok(timeline.events.every((event: { proof: string }) => /^[a-f0-9]{16}$/.test(event.proof)));
  assert.ok(timeline.events.some((event: { action: string }) => event.action === "original"));

  const certificate = await app.inject({ method: "GET", url: `/invoices/${id}/certificate`, headers });
  assert.equal(certificate.statusCode, 200);
  assert.equal(certificate.headers["content-type"], "application/pdf");
  const page = await pdfPageText(certificate.rawPayload);
  assert.match(page, /Prüfnachweis/);
  assert.match(page, /RE-7003/);
  assert.match(page, /KoSIT Validator/);
  assert.match(page, /[a-f0-9]{64}/);
  const english = await pdfPageText((await app.inject({ method: "GET", url: `/invoices/${id}/certificate?lang=en`, headers })).rawPayload);
  assert.match(english, /Check certificate/);

  // Another company cannot read any of it.
  const other = await app.inject({ method: "GET", url: `/invoices/${id}/certificate`, headers: { authorization: "Bearer wrong" } });
  assert.notEqual(other.statusCode, 200);
});

test("a faulty received invoice is classed, and the rejection letter says how to repair it", async () => {
  const { app, headers } = await start();
  const broken = writeInvoiceXml(invoice("RE-7004"), "cii").replace(/<ram:SpecifiedTaxRegistration>[\s\S]*?<\/ram:SpecifiedTaxRegistration>/g, "");
  const received = await app.inject({ method: "POST", url: "/receive/upload", ...upload("rechnung.xml", "application/xml", Buffer.from(broken)), headers: { ...upload("x", "y", Buffer.alloc(0)).headers, ...headers } });
  assert.equal(received.statusCode, 200, received.body);
  const id = received.json().id;
  const assessment = (await app.inject({ method: "GET", url: `/invoices/${id}/assessment`, headers })).json();
  assert.equal(assessment.verdict, "content", JSON.stringify(assessment.findings.map((item: { id: string }) => item.id)));
  assert.ok(assessment.findings.some((item: { mandatory?: string }) => item.mandatory === "Nr. 2"));
  assert.equal((await app.inject({ method: "GET", url: `/invoices/${id}/timeline`, headers })).json().next.id, "reject");

  const preview = (await app.inject({ method: "POST", url: `/invoices/${id}/reject/preview`, headers, payload: { reason: "Steuernummer fehlt" } })).json();
  assert.match(preview.text, /So lassen sich die Fehler beheben/);
  assert.match(preview.text, /Steuernummer oder die Umsatzsteuer-Identifikationsnummer/);
  assert.match(preview.text, /Einordnung: Pflichtangabe fehlt/);
});

test("the second checker's report is read, and the route says so when it is not installed", async () => {
  const report = `<validation><xml><info><validator version="2.27.0"/><rules><fired>202</fired><failed>2</failed></rules></info><messages>
    <error type="4" location="/x">[BR-07]-An Invoice shall contain the Buyer name (BT-44). ([ID BR-07] from /xslt/a.xslt)</error>
    <error type="24" location="/x">[BR-07]-An Invoice shall contain the Buyer name (BT-44). ([ID BR-07] from /xslt/b.xslt)</error>
    <warning type="1">Something small ([ID FX-1] from /x)</warning></messages><summary status="invalid"/></xml><summary status="invalid"/></validation>`;
  const read = readSecondReport(report);
  assert.equal(read.valid, false);
  assert.equal(read.version, "2.27.0");
  assert.equal(read.rulesFired, 202);
  assert.deepEqual(read.findings.map((finding) => `${finding.id}:${finding.severity}`), ["BR-07:error", "FX-1:warning"]);
  assert.equal(readSecondReport(`<validation><summary status="valid"/></validation>`).valid, true);
  assert.throws(() => readSecondReport("nothing"));

  const { app, headers } = await start();
  const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: { ...invoice("RE-7005"), seller: { ...invoice("x").seller, name: "Firma A" }, buyer: { ...invoice("x").buyer, name: "Kunde AG" } } });
  assert.equal(saved.statusCode, 200, saved.body);
  const id = saved.json().id;
  const before = process.env.SECOND_VALIDATOR_JAR;
  process.env.SECOND_VALIDATOR_JAR = "/nonexistent/checker.jar";
  try {
    const missing = await app.inject({ method: "POST", url: `/invoices/${id}/second-opinion`, headers });
    assert.equal(missing.statusCode, 400);
    assert.match(missing.json().error, /not installed/);
  } finally {
    if (before === undefined) delete process.env.SECOND_VALIDATOR_JAR;
    else process.env.SECOND_VALIDATOR_JAR = before;
  }
  if (secondValidatorReady()) {
    const real = await app.inject({ method: "POST", url: `/invoices/${id}/second-opinion`, headers });
    assert.equal(real.statusCode, 200, real.body);
    assert.equal(real.json().tool, "Mustang");
    assert.equal(real.json().valid, true, JSON.stringify(real.json().findings));
    assert.equal((await app.inject({ method: "GET", url: `/invoices/${id}/assessment`, headers })).json().second.valid, true);
  }
});

test("the public check answers without an account, stores nothing and can be switched off", async () => {
  const { app, headers, store } = await start();
  const good = Buffer.from(writeInvoiceXml(invoice("RE-7006"), "cii"));
  const form = upload("r.xml", "application/xml", good);
  delete process.env.PUBLIC_CHECKER;
  const off = await app.inject({ method: "POST", url: "/public/check", ...form });
  assert.equal(off.statusCode, 400);
  process.env.PUBLIC_CHECKER = "1";
  try {
    assert.equal((await app.inject({ method: "GET", url: "/public/check/status" })).json().enabled, true);
    const before = store.listInvoices({ tenantId: store.exportSnapshot().tenants[0]!.id, userId: "", role: "owner" } as never).length;
    const ok = await app.inject({ method: "POST", url: "/public/check", ...form });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.ok(["ok", "warnings"].includes(ok.json().verdict), JSON.stringify(ok.json().findings));
    assert.equal(ok.json().summary.number, "RE-7006");
    assert.equal(ok.json().summary.iban, undefined, "bank details are not echoed");
    assert.equal(store.listInvoices({ tenantId: store.exportSnapshot().tenants[0]!.id, userId: "", role: "owner" } as never).length, before);

    const minimum = await app.inject({ method: "POST", url: "/public/check", ...upload("m.xml", "application/xml", Buffer.from(writeInvoiceXml(invoice("RE-7007", { profile: "minimum" }), "cii"))) });
    assert.equal(minimum.json().verdict, "format");
    const junk = await app.inject({ method: "POST", url: "/public/check", ...upload("j.xml", "application/xml", Buffer.from("<html><body>no invoice</body></html>")) });
    assert.equal(junk.json().verdict, "format");
    const plainPdf = await app.inject({ method: "POST", url: "/public/check", ...upload("p.pdf", "application/pdf", Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF")) });
    assert.equal(plainPdf.json().verdict, "format");
    assert.match(plainPdf.json().findings[0].de, /einfaches PDF/);
    void headers;
  } finally {
    delete process.env.PUBLIC_CHECKER;
  }
});

test("trades: labour lines give the labour share on the invoice, in the data and on the page", async () => {
  const data = invoice("RE-7008", {
    note: "Vielen Dank für den Auftrag.",
    lines: [
      { id: "1", name: "Montage", quantity: 5, unit: "HUR", netPrice: 60, vatRate: 19, labour: true },
      { id: "2", name: "Anfahrt", quantity: 1, unit: "C62", netPrice: 40, vatRate: 19, labour: true },
      { id: "3", name: "Material", quantity: 1, unit: "C62", netPrice: 500, vatRate: 19 },
    ],
  });
  assert.deepEqual(labourShare(data), { net: 340, vat: 64.6, gross: 404.6 });
  assert.match(fullNote(data), /^Vielen Dank für den Auftrag\.\nIm Rechnungsbetrag enthaltene Lohn- und Arbeitskosten: 340,00 EUR netto, 64,60 EUR Umsatzsteuer, 404,60 EUR brutto \(§ 35a EStG\)\.$/);
  assert.equal(labourShare(invoice("x")), undefined);
  assert.equal(fullNote(invoice("x")), "");
  for (const syntax of ["cii", "ubl"] as const) assert.match(writeInvoiceXml(data, syntax), /Lohn- und Arbeitskosten: 340,00 EUR netto/);
  const { app, headers } = await start();
  const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: { ...data, seller: { ...data.seller, name: "Firma A" }, buyer: { ...data.buyer, name: "Kunde AG" } } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().official.accepted, true, JSON.stringify(saved.json().findings));
  assert.equal(saved.json().invoice.lines[0].labour, true);
  const pdf = await app.inject({ method: "GET", url: `/invoices/${saved.json().id}/pdf`, headers });
  assert.match(await pdfPageText(pdf.rawPayload), /Lohn- und Arbeitskosten: 340,00 EUR netto/);
});

test("the import names the tool a file came from and reads its columns", () => {
  assert.equal(detectSource(["id", "name", "street", "zip", "city", "country_id", "vat", "email"]), "odoo");
  assert.equal(detectSource(["Kundennummer", "Organisation", "Nachname", "Kategorie", "Straße", "PLZ", "Ort", "Land"]), "sevdesk");
  assert.equal(detectSource(["Firmenname", "Kunden-Nr.", "Strasse", "PLZ", "Ort", "USt-IdNr."]), "lexware");
  assert.equal(detectSource(["Spalte A", "Spalte B"]), undefined);
  const odoo = readContactRows("name;street;zip;city;country_id;vat;email\nKunde AG;Weg 2;10115;Berlin;Deutschland;DE123456789;k@kunde.example\n");
  assert.equal(odoo.report.source, "odoo");
  assert.deepEqual(odoo.report.unused, []);
  assert.equal(odoo.rows[0]!.country, "DE");
  assert.equal(odoo.rows[0]!.vatId, "DE123456789");
  const products = readProductRows("name,default_code,list_price,taxes_id,uom_id\nBeratung,B-1,120.50,19% USt,Stunden\n");
  assert.equal(products.report.source, "odoo");
  assert.equal(products.rows[0]!.netPrice, 120.5);
  assert.equal(products.rows[0]!.vatRate, 19);
  assert.equal(products.rows[0]!.unit, "HUR");
});

test("an EU reverse charge invoice with the customer's VAT ID passes the official check, and the record page links a credit note", async () => {
  const { app, headers } = await start();
  const eu = {
    ...invoice("RE-7010"),
    exemptionReason: "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, Art. 196 MwStSystRL)",
    seller: { ...invoice("x").seller, name: "Firma A" },
    buyer: { name: "Klant BV", street: "Gracht 1", postcode: "1011", city: "Amsterdam", country: "NL", vatId: "NL123456789B01", email: "k@klant.example" },
    lines: [{ id: "1", name: "Beratung", quantity: 1, unit: "HUR", netPrice: 100, vatRate: 0, vatCategory: "AE" as const }],
  };
  const light = await app.inject({ method: "POST", url: "/invoices/check", headers, payload: { invoice: eu, official: true } });
  assert.equal(light.statusCode, 200, light.body);
  assert.ok(["ok", "warnings"].includes(light.json().verdict), JSON.stringify(light.json().findings));
  const missing = await app.inject({ method: "POST", url: "/invoices/check", headers, payload: { invoice: { ...eu, number: "" } } });
  assert.equal(missing.json().verdict, "content");
  assert.equal(missing.json().findings[0].field, "number");
  assert.equal((await app.inject({ method: "GET", url: "/invoices", headers })).json().length, 0, "the check saves nothing");

  const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: eu });
  assert.equal(saved.json().official.accepted, true, JSON.stringify(saved.json().findings));
  const id = saved.json().id;
  let timeline = (await app.inject({ method: "GET", url: `/invoices/${id}/timeline`, headers })).json();
  assert.equal(timeline.next.id, "approve");
  assert.deepEqual(timeline.steps.map((step: { id: string; current: boolean }) => `${step.id}:${step.current}`), ["draft:true", "approved:false", "sent:false", "paid:false"]);
  await app.inject({ method: "POST", url: `/invoices/${id}/approve`, headers, payload: {} });
  assert.equal((await app.inject({ method: "GET", url: `/invoices/${id}/timeline`, headers })).json().next.id, "send");
  await app.inject({ method: "POST", url: `/invoices/${id}/send`, headers, payload: {} });
  const credit = await app.inject({ method: "POST", url: `/invoices/${id}/follow-up`, headers, payload: { kind: "credit" } });
  assert.equal(credit.statusCode, 200, credit.body);
  timeline = (await app.inject({ method: "GET", url: `/invoices/${id}/timeline`, headers })).json();
  assert.equal(timeline.next.id, "payment");
  assert.equal(timeline.related.length, 1);
  assert.equal(timeline.related[0].relation, "follow-up");
  const back = (await app.inject({ method: "GET", url: `/invoices/${timeline.related[0].id}/timeline`, headers })).json();
  assert.deepEqual(back.related.map((item: { relation: string; number: string }) => `${item.relation}:${item.number}`), ["original:RE-7010"]);
});

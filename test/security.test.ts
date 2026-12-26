import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { deflateSync } from "node:zlib";
import type { Invoice } from "../src/engine/invoice.js";
import { writeInvoiceXml } from "../src/engine/xml.js";
import { PDF_INFLATE_STREAM_MAX, PDF_INFLATE_TOTAL_MAX, extractPdfText, extractXmlFromPdf } from "../src/pdf/invoice-pdf.js";
import { buildApp } from "../src/server/app.js";
import type { Extension } from "../src/server/extension.js";
import { SessionStore } from "../src/tenant/sessions.js";
import { TenantStore } from "../src/tenant/store.js";
import { readyCompany } from "./ready-company.js";

// Findings of the security review: files of another company, oversized PDFs, sessions after a new password,
// the login limit, the first company of a self-hosted server and file names in download headers.

function invoice(number: string, extra: Partial<Invoice> = {}): Invoice {
  return {
    number,
    issueDate: "2026-12-22",
    dueDate: "2027-01-05",
    currency: "EUR",
    seller: { name: "Firma A", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789" },
    buyer: { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE" },
    lines: [{ id: "1", name: "Beratung", quantity: 1, unit: "C62", netPrice: 100, vatRate: 19 }],
    iban: "DE89370400440532013000",
    ...extra,
  };
}

// A store that serves more than one company, as the hosted edition does.
class ManyCompanies extends TenantStore {
  protected override companyLimit = Number.POSITIVE_INFINITY;
  override signupOpen() {
    return true;
  }
}

async function twoCompanies() {
  const store = new ManyCompanies();
  const sessions = new SessionStore();
  const app = await buildApp(store, sessions);
  const enter = async (name: string, email: string) => {
    const created = await app.inject({ method: "POST", url: "/tenants", payload: { name, email, password: "secret-password" } });
    assert.equal(created.statusCode, 200, created.body);
    const headers = { authorization: `Bearer ${created.json().token}` };
    await readyCompany(app, headers);
    return headers;
  };
  return { app, store, sessions, a: await enter("Firma A", "a@firma-a.example"), b: await enter("Firma B", "b@firma-b.example") };
}

test("a company cannot attach or download another company's file by its hash", async () => {
  const { app, a, b } = await twoCompanies();
  const secret = Buffer.from("Vertrag der Firma A, nur fuer Firma A");
  const sha256 = createHash("sha256").update(secret).digest("hex");
  const own = await app.inject({ method: "POST", url: "/invoices", headers: a, payload: invoice("RE-A-1", { attachments: [{ name: "vertrag.txt", mime: "text/plain", data: secret.toString("base64") }] }) });
  assert.equal(own.statusCode, 200, own.body);
  assert.equal(own.json().invoice.attachments[0].sha256, sha256);

  const byHash = { attachments: [{ name: "fremd.txt", mime: "text/plain", sha256 }] };
  const stolen = await app.inject({ method: "POST", url: "/invoices", headers: b, payload: invoice("RE-B-1", byHash) });
  assert.equal(stolen.statusCode, 400, stolen.body);
  assert.match(stolen.body, /has no content/);
  const preview = await app.inject({ method: "POST", url: "/invoices/preview", headers: b, payload: invoice("RE-B-2", byHash) });
  assert.equal(preview.statusCode, 400);
  const quote = await app.inject({ method: "POST", url: "/quotes", headers: b, payload: invoice("", byHash) });
  assert.equal(quote.statusCode, 400);
  const draft = await app.inject({ method: "POST", url: "/invoices", headers: b, payload: invoice("RE-B-3") });
  const changed = await app.inject({ method: "POST", url: `/invoices/${draft.json().id}`, headers: b, payload: invoice("RE-B-3", byHash) });
  assert.equal(changed.statusCode, 400);
  for (const item of (await app.inject({ method: "GET", url: "/invoices", headers: b })).json()) {
    assert.equal((item.invoice.attachments ?? []).length, 0);
  }

  // The owner of the file may name it by hash again, for example when a draft is saved a second time.
  const again = await app.inject({ method: "POST", url: `/invoices/${own.json().id}`, headers: a, payload: invoice("RE-A-1", { attachments: [{ name: "vertrag.txt", mime: "text/plain", sha256 }] }) });
  assert.equal(again.statusCode, 200, again.body);
  const file = await app.inject({ method: "GET", url: `/invoices/${own.json().id}/attachments/0`, headers: a });
  assert.equal(file.rawPayload.toString("utf8"), secret.toString("utf8"));
  await app.close();
});

test("a PDF that unpacks to far more than its size is not unpacked without limit", () => {
  const xml = writeInvoiceXml(invoice("RE-BOMB-1"), "cii");
  const stream = (content: Buffer) => Buffer.concat([Buffer.from("1 0 obj\n<< /Filter /FlateDecode >>\nstream\n", "latin1"), deflateSync(content), Buffer.from("\nendstream\nendobj\n", "latin1")]);
  const pdf = (...streams: Buffer[]) => Buffer.concat([Buffer.from("%PDF-1.7\n", "latin1"), ...streams, Buffer.from("%%EOF\n", "latin1")]);

  // An ordinary embedded invoice is still found.
  assert.ok(extractXmlFromPdf(pdf(stream(Buffer.from(xml, "utf8"))))?.includes("RE-BOMB-1"));

  // One stream that grows past the limit for a single stream is skipped, also when an invoice hides behind the filling.
  const huge = Buffer.concat([Buffer.alloc(PDF_INFLATE_STREAM_MAX + 1024), Buffer.from(xml, "utf8")]);
  const one = pdf(stream(huge));
  assert.ok(one.length < 1_000_000, "the test file itself stays small");
  assert.equal(extractXmlFromPdf(one), undefined);

  // Many streams that each stay below that limit stop at the limit for the whole file.
  const filling = stream(Buffer.alloc(PDF_INFLATE_STREAM_MAX - 1024));
  const many = pdf(...Array.from({ length: Math.ceil(PDF_INFLATE_TOTAL_MAX / PDF_INFLATE_STREAM_MAX) + 2 }, () => filling), stream(Buffer.from(xml, "utf8")));
  assert.equal(extractXmlFromPdf(many), undefined);
  assert.equal(extractPdfText(many).includes("RE-BOMB-1"), false);
});

test("a new password signs out every session of that user", async () => {
  const { app, store, a } = await twoCompanies();
  const second = await app.inject({ method: "POST", url: "/login", payload: { email: "a@firma-a.example", password: "secret-password" } });
  const other = { authorization: `Bearer ${second.json().token}` };
  assert.equal((await app.inject({ method: "GET", url: "/session", headers: other })).statusCode, 200);
  const reset = store.requestPasswordReset("a@firma-a.example") as { token: string };
  const done = await app.inject({ method: "POST", url: "/password/reset", payload: { token: reset.token, password: "a-new-password" } });
  assert.equal(done.statusCode, 200, done.body);
  assert.deepEqual(done.json(), { ok: true });
  assert.equal((await app.inject({ method: "GET", url: "/session", headers: a })).statusCode, 401);
  assert.equal((await app.inject({ method: "GET", url: "/session", headers: other })).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: "/login", payload: { email: "a@firma-a.example", password: "a-new-password" } })).statusCode, 200);
  await app.close();
});

test("wrong passwords from one address do not lock the owner out at another address", async () => {
  const { app } = await twoCompanies();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const wrong = await app.inject({ method: "POST", url: "/login", remoteAddress: "203.0.113.7", payload: { email: "a@firma-a.example", password: "wrong-guess" } });
    assert.equal(wrong.statusCode, attempt < 5 ? 400 : 429);
  }
  // The stranger is blocked, also with another account and also with the right password.
  const stranger = await app.inject({ method: "POST", url: "/login", remoteAddress: "203.0.113.7", payload: { email: "a@firma-a.example", password: "secret-password" } });
  assert.equal(stranger.statusCode, 429);
  // The owner signs in from their own address.
  const owner = await app.inject({ method: "POST", url: "/login", remoteAddress: "198.51.100.20", payload: { email: "a@firma-a.example", password: "secret-password" } });
  assert.equal(owner.statusCode, 200, owner.body);
  await app.close();
});

test("guessing one account from many addresses is still stopped", async () => {
  const { app } = await twoCompanies();
  let blocked = 0;
  for (let attempt = 0; attempt < 140; attempt += 1) {
    const wrong = await app.inject({ method: "POST", url: "/login", remoteAddress: `203.0.113.${attempt}`, payload: { email: "a@firma-a.example", password: `guess-${attempt}` } });
    if (wrong.statusCode === 429) blocked += 1;
  }
  assert.ok(blocked > 0, "a spread-out attack on one account runs into a limit");
  await app.close();
});

test("with SETUP_TOKEN the first company of a self-hosted server needs that token", async () => {
  const before = process.env.SETUP_TOKEN;
  process.env.SETUP_TOKEN = "a-long-setup-token-123";
  try {
    const app = await buildApp(new TenantStore());
    assert.equal((await app.inject({ method: "GET", url: "/signup-status" })).json().setupToken, true);
    const payload = { name: "Firma A", email: "a@firma-a.example", password: "secret-password" };
    const without = await app.inject({ method: "POST", url: "/tenants", payload });
    assert.equal(without.statusCode, 401, without.body);
    const wrong = await app.inject({ method: "POST", url: "/tenants", payload: { ...payload, setupToken: "a-long-setup-token-124" } });
    assert.equal(wrong.statusCode, 401);
    assert.equal((await app.inject({ method: "GET", url: "/signup-status" })).json().open, true);
    const right = await app.inject({ method: "POST", url: "/tenants", payload: { ...payload, setupToken: "a-long-setup-token-123" } });
    assert.equal(right.statusCode, 200, right.body);
    assert.equal((await app.inject({ method: "GET", url: "/signup-status" })).json().setupToken, false);
    await app.close();

    // Without the variable nothing changes.
    delete process.env.SETUP_TOKEN;
    const open = await buildApp(new TenantStore());
    assert.equal((await open.inject({ method: "POST", url: "/tenants", payload })).statusCode, 200);
    await open.close();

    // The hosted edition keeps its open sign-up: the token is for the self-hosted server only.
    process.env.SETUP_TOKEN = "a-long-setup-token-123";
    const cloud: Extension = { name: "enterprise", features: [], createStore: () => new ManyCompanies(), register: () => undefined };
    const hosted = await buildApp(new ManyCompanies(), new SessionStore(), cloud);
    assert.equal((await hosted.inject({ method: "POST", url: "/tenants", payload })).statusCode, 200);
    assert.equal((await hosted.inject({ method: "GET", url: "/signup-status" })).json().setupToken, false);
    await hosted.close();
  } finally {
    if (before == null) delete process.env.SETUP_TOKEN;
    else process.env.SETUP_TOKEN = before;
  }
});

test("download headers carry a cleaned file name", async () => {
  const { app, a } = await twoCompanies();
  const saved = await app.inject({ method: "POST", url: "/invoices", headers: a, payload: invoice('RE "2026"/1; x=y') });
  assert.equal(saved.statusCode, 200, saved.body);
  const id = saved.json().id;
  for (const url of [`/invoices/${id}/pdf`, `/invoices/${id}/xml`, `/invoices/${id}/xml?profile=xrechnung&format=ubl`, `/invoices/${id}/girocode?format=png`]) {
    const file = await app.inject({ method: "GET", url, headers: a });
    assert.equal(file.statusCode, 200, `${url} ${file.body.slice(0, 200)}`);
    assert.match(String(file.headers["content-disposition"]), /^attachment; filename="[A-Za-z0-9._-]+"$/, url);
  }
  await app.close();
});

test("routes ask for the sign-in before they look at the request", async () => {
  const { app } = await twoCompanies();
  const cases: [string, string, unknown][] = [
    ["POST", "/import/contacts", {}],
    ["POST", "/import/products", {}],
    ["POST", "/invoices/check", {}],
    ["POST", "/invoices/bulk/approve", {}],
    ["POST", "/users/invite", {}],
    ["POST", "/users", {}],
    ["POST", "/company/bank", {}],
    ["POST", "/import/csv", {}],
    ["DELETE", "/invoices/some-id", undefined],
  ];
  for (const [method, url, payload] of cases) {
    const denied = await app.inject({ method: method as "POST", url, payload: payload as object });
    assert.equal(denied.statusCode, 401, `${method} ${url} ${denied.body}`);
  }
  await app.close();
});

test("module switches keep only the known switches", async () => {
  const { app, a } = await twoCompanies();
  const saved = await app.inject({ method: "POST", url: "/company/modules", headers: a, payload: { quotes: false, plan: "standard", junk: "x".repeat(1000) } });
  assert.deepEqual(saved.json(), { quotes: false, recurring: true, reminders: true, peppol: true });
  await app.close();
});

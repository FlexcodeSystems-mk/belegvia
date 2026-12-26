import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import test from "node:test";
import { buildApp } from "../src/server/app.js";
import { TenantStore } from "../src/tenant/store.js";

async function company(app: Awaited<ReturnType<typeof buildApp>>, email: string) {
  const created = await app.inject({ method: "POST", url: "/tenants", payload: { name: "Nord Studio GmbH", email, password: "secret-abc" } });
  const headers = { authorization: `Bearer ${created.json().token}` };
  const call = async (url: string, payload?: object) => app.inject({ method: payload ? "POST" : "GET", url, headers, payload });
  await call("/company/profile", { street: "Markt 1", postcode: "40213", city: "Köln", country: "DE", vatId: "DE123456789", email: "office@nord.example", phone: "0211123456", contactName: "Mara Lenz" });
  await call("/company/bank", { iban: "DE89370400440532013000" });
  return call;
}
const invoice = (number: string, email = "einkauf@kunde.example") => ({
  number, issueDate: "2026-12-01", dueDate: "2026-12-15", currency: "EUR", kind: "invoice", profile: "en16931", iban: "DE89370400440532013000",
  seller: { name: "Nord Studio GmbH", street: "Markt 1", postcode: "40213", city: "Köln", country: "DE", vatId: "DE123456789", email: "office@nord.example", phone: "0211123456", contactName: "Mara Lenz" },
  buyer: { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", email },
  lines: [{ id: "1", name: "Beratung", quantity: 2, unit: "HUR", netPrice: 100, vatRate: 19, vatCategory: "S" }],
});

test("a changed draft shows old and new values, and a pinned note stays marked", async () => {
  const app = await buildApp(new TenantStore());
  const call = await company(app, "a@nord.example");
  const other = await company(app, "b@nord.example");
  const id = (await call("/invoices", invoice("R-1"))).json().id;
  await call(`/invoices/${id}`, { ...invoice("R-1"), dueDate: "2026-12-31", lines: [{ ...invoice("R-1").lines[0], quantity: 3 }] });
  await call(`/invoices/${id}/notes`, { text: "Zahlt am Monatsende" });
  let events = (await call(`/invoices/${id}/timeline`)).json().events;
  const fields = events.find((event: { fields?: unknown }) => event.fields).fields;
  assert.deepEqual(fields.map((field: { field: string }) => field.field), ["dueDate", "gross", "lines"]);
  assert.deepEqual(fields[1], { field: "gross", from: "238.00", to: "357.00" });
  const at = events.find((event: { action: string }) => event.action === "note").at;
  // Another company can neither pin nor write here.
  assert.notEqual((await other(`/invoices/${id}/notes/pin`, { at, pinned: true })).statusCode, 200);
  assert.notEqual((await other(`/invoices/${id}/messages`, { text: "x" })).statusCode, 200);
  assert.equal((await call(`/invoices/${id}/notes/pin`, { at, pinned: true })).statusCode, 200);
  events = (await call(`/invoices/${id}/timeline`)).json().events;
  assert.equal(events.find((event: { action: string }) => event.action === "note").pinned, true);
  assert.notEqual((await call(`/invoices/${id}/notes/pin`, { at: "2020-01-01", pinned: true })).statusCode, 200);
  await app.close();
});

test("a message goes to the address on the invoice only, and into the archive", async () => {
  const mails: { to: string[]; body: string }[] = [];
  // The smallest mail server that takes a message.
  const server = createServer((socket) => {
    let to: string[] = [];
    let body: string | undefined;
    let rest = "";
    socket.write("220 test\r\n");
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      rest += chunk;
      for (let end = rest.indexOf("\r\n"); end >= 0; end = rest.indexOf("\r\n")) {
        const line = rest.slice(0, end);
        rest = rest.slice(end + 2);
        if (body !== undefined) {
          if (line !== ".") { body += `${line}\n`; continue; }
          mails.push({ to, body });
          to = [];
          body = undefined;
          socket.write("250 ok\r\n");
        } else if (/^DATA/i.test(line)) {
          body = "";
          socket.write("354 go\r\n");
        } else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
        else {
          const rcpt = /^RCPT TO:<([^>]*)>/i.exec(line);
          if (rcpt) to.push(rcpt[1]);
          socket.write("250 ok\r\n");
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const app = await buildApp(new TenantStore());
  const call = await company(app, "c@nord.example");
  const id = (await call("/invoices", invoice("R-2"))).json().id;
  const bare = (await call("/invoices", invoice("R-3", ""))).json().id;
  const send = (target: string, extra = {}) => call(`/invoices/${target}/messages`, { subject: "Frage\r\nBcc: x@y.example", text: "Wann kommt die Zahlung?", ...extra });
  try {
    assert.match((await send(id)).body, /Approve the invoice/);
    assert.equal((await call(`/invoices/${id}/approve`, {})).statusCode, 200);
    // Without a mail service nothing is recorded as sent.
    assert.match((await send(id)).body, /no mail service/);
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = String(port);
    mails.length = 0;
    assert.equal((await send(id, { to: "opfer@fremd.example" })).statusCode, 200);
    assert.deepEqual(mails.map((mail) => mail.to), [["einkauf@kunde.example"]]);
    assert.match(mails[0].body, /Reply-To: office@nord\.example/);
    assert.doesNotMatch(mails[0].body, /^Bcc:/m);
    const events = (await call(`/invoices/${id}/timeline`)).json().events.filter((event: { action: string }) => event.action === "message");
    assert.equal(events.length, 1);
    assert.equal(events[0].text, "Wann kommt die Zahlung?");
    assert.ok(events[0].proof);
    assert.match((await send(id, { text: "  " })).body, /needs text/);
    await call(`/invoices/${bare}/approve`, {});
    assert.match((await send(bare)).body, /no email address|Approve/);
    for (let index = 0; index < 49; index += 1) await send(id);
    assert.match((await send(id)).body, /daily limit/);
  } finally {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

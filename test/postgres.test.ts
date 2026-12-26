import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import type { Invoice } from "../src/engine/invoice.js";
import { connectPostgres } from "../src/tenant/postgres.js";
import { SessionStore } from "../src/tenant/sessions.js";
import { TenantStore } from "../src/tenant/store.js";
import { buildApp } from "../src/server/app.js";
import { readyCompany } from "./ready-company.js";

// Runs only when a test database is given: TEST_DATABASE_URL=postgres://... npm test
const url = process.env.TEST_DATABASE_URL;

function invoice(number: string): Invoice {
  return {
    number,
    issueDate: "2026-12-22",
    dueDate: "2027-01-05",
    currency: "EUR",
    seller: { name: "Firma A", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789" },
    buyer: { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE" },
    lines: [{ id: "1", name: "Beratung", quantity: 1, unit: "C62", netPrice: 100, vatRate: 19 }],
    iban: "DE89370400440532013000",
  };
}

test("the database keeps one row per record and writes only what changed", { skip: !url }, async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query("drop table if exists records; drop table if exists app_state; drop table if exists archive_blobs");

  const store = new TenantStore();
  const sessions = new SessionStore();
  const db = (await connectPostgres(store, sessions, url))!;
  assert.ok(db, "the test database must answer");
  const app = await buildApp(store, sessions);
  const created = await app.inject({ method: "POST", url: "/tenants", payload: { name: "Firma A", email: "a@firma-a.example", password: "secret-a" } });
  const headers = { authorization: `Bearer ${created.json().token}` };
  await readyCompany(app, headers);
  const ids: string[] = [];
  for (let index = 1; index <= 30; index += 1) {
    const saved = await app.inject({ method: "POST", url: "/invoices", headers, payload: invoice(`RE-2026-${String(index).padStart(4, "0")}`) });
    assert.equal(saved.statusCode, 200, saved.body);
    ids.push(saved.json().id);
  }
  await app.inject({ method: "POST", url: "/customers", headers, payload: { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE" } });
  await db.save();
  const count = async (kind: string) => Number((await admin.query("select count(*) from records where kind = $1", [kind])).rows[0].count);
  assert.equal(await count("invoices"), 30);
  assert.equal(await count("tenants"), 1);
  assert.equal(await count("customers"), 1);
  assert.ok((await count("chain")) >= 30, "each archive entry is a row");

  // One invoice changes: one invoice row is written, plus the new archive entries. The other 29 stay untouched.
  const before = (await admin.query("select id, updated_at from records where kind = 'invoices'")).rows;
  const writtenBefore = db.stats.rowsWritten;
  await new Promise((resolve) => setTimeout(resolve, 20));
  const approved = await app.inject({ method: "POST", url: `/invoices/${ids[4]}/approve`, headers, payload: {} });
  assert.equal(approved.statusCode, 200, approved.body);
  await db.save();
  const after = (await admin.query("select id, updated_at from records where kind = 'invoices'")).rows;
  const moved = after.filter((row) => String(row.updated_at) !== String(before.find((old) => old.id === row.id)?.updated_at));
  assert.deepEqual(moved.map((row) => row.id), [ids[4]]);
  assert.ok(db.stats.rowsWritten - writtenBefore <= 6, `wrote ${db.stats.rowsWritten - writtenBefore} rows for one change`);

  // A save with no change writes nothing.
  const idle = db.stats.rowsWritten;
  await db.save();
  assert.equal(db.stats.rowsWritten, idle);

  // A deleted record leaves the table.
  const customers = (await app.inject({ method: "GET", url: "/customers", headers })).json();
  await app.inject({ method: "DELETE", url: `/customers/${customers[0].id}`, headers });
  await db.save();
  assert.equal(await count("customers"), 0);
  await db.close();

  // A fresh start reads everything back: same invoices, same archive log, session still valid.
  const store2 = new TenantStore();
  const sessions2 = new SessionStore();
  const db2 = (await connectPostgres(store2, sessions2, url))!;
  const app2 = await buildApp(store2, sessions2);
  const list = await app2.inject({ method: "GET", url: "/invoices", headers });
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.json().length, 30);
  assert.equal(list.json().find((item: { id: string }) => item.id === ids[4]).status, "approved");
  const archive = await app2.inject({ method: "GET", url: "/archive/verify", headers });
  assert.equal(archive.json().ok ?? archive.json().valid, true, archive.body);
  // Nothing changed since the load, so the first save after a restart writes no rows.
  assert.equal(db2.stats.rowsWritten, 0);
  await db2.close();
  await admin.end();
});

test("data from the old single document moves into rows on the first start", { skip: !url }, async () => {
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query("drop table if exists records; drop table if exists app_state; drop table if exists archive_blobs");
  await admin.query("create table app_state (id text primary key, body jsonb not null, updated_at timestamptz not null default now())");

  const old = new TenantStore();
  const session = old.createTenant("Alt GmbH", "alt@firma.example", "secret-a");
  old.saveCustomer(session, { name: "Bestandskunde", street: "Weg 1", postcode: "10115", city: "Berlin", country: "DE" });
  await admin.query("insert into app_state (id, body) values ('main', $1::jsonb)", [JSON.stringify({ store: old.exportSnapshot(), sessions: [] })]);

  const store = new TenantStore();
  const db = (await connectPostgres(store, new SessionStore(), url))!;
  assert.equal(store.listCustomers(session)[0]?.name, "Bestandskunde");
  assert.equal(Number((await admin.query("select count(*) from records where kind = 'customers'")).rows[0].count), 1);
  assert.equal(Number((await admin.query("select count(*) from app_state")).rows[0].count), 1, "the old document stays as a backup");
  await db.close();
  await admin.end();
});

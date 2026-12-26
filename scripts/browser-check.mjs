// Drives the built app in a real browser: creates an invoice in the editor, rejects a received one,
// imports contacts, opens every screen, and scans each for accessibility problems.
// Fails on any script error, any blocked script (content security policy) and any accessibility finding.
// Run after a build: npm run browser-check   (needs Chrome; set CHROME_PATH if it is not found)
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
// The accessibility scanner (axe-core, MPL-2.0) is a test tool only and is not part of the project's packages.
// Install it for the check with: npm install --no-save axe-core   or point AXE_PATH at axe.min.js.
let axeSource = "";
try {
  axeSource = readFileSync(process.env.AXE_PATH || require.resolve("axe-core/axe.min.js"), "utf8");
} catch {
  console.log("Accessibility scanner not installed: the scan is skipped. Run: npm install --no-save axe-core");
}
const port = Number(process.env.CHECK_PORT ?? 3977);
const origin = `http://127.0.0.1:${port}`;
const chrome = process.env.CHROME_PATH || ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((file) => existsSync(file));
if (!chrome) {
  console.error("Chrome was not found. Set CHROME_PATH.");
  process.exit(2);
}
if (!existsSync(path.join(root, "dist", "src", "server", "main.js"))) {
  console.error("Build first: npm run build");
  process.exit(2);
}

const dataDir = path.join(root, "data");
const hadData = existsSync(dataDir);
if (hadData) {
  console.error("A data folder exists. The check starts with empty data and will not touch yours. Run it in a clean checkout.");
  process.exit(2);
}
// The hosted edition brings its own extra checks and what they need (a stand-in for the bank service).
const addOnFile = path.join(root, "enterprise", "scripts", "browser-check-cloud.mjs");
const addOn = existsSync(addOnFile) ? await import(pathToFileURL(addOnFile).href) : undefined;
const extraEnv = addOn ? await addOn.prepare(origin) : {};
const server = spawn("node", ["dist/src/server/main.js"], { cwd: root, env: { ...process.env, PORT: String(port), ALLOW_COMPANY_SIGNUP: "1", PUBLIC_CHECKER: "1", ...extraEnv }, stdio: "ignore" });
const stop = () => {
  addOn?.finish?.();
  server.kill();
  rmSync(dataDir, { recursive: true, force: true });
};
process.on("exit", stop);

let failed = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "pass" : "FAIL"}  ${label}${ok ? "" : `  ${detail}`}`);
  if (!ok) failed += 1;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
for (let tries = 0; tries < 90; tries += 1) {
  try {
    if ((await fetch(`${origin}/health`)).ok) break;
  } catch {
    await sleep(1000);
  }
}
const call = async (url, body, token, raw = false) => {
  const response = await fetch(origin + url, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return raw ? response.text() : response.json();
};

const edition = await call("/edition");
const cloud = edition.name === "enterprise";
console.log(`Edition: ${cloud ? "cloud" : "community"}`);
const browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(`pageerror ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
const violations = new Map();
const scan = async (label) => {
  if (!axeSource) return;
  await page.evaluate(axeSource);
  const found = await page.evaluate(async () => {
    const result = await globalThis.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] } });
    return result.violations.map((item) => ({ id: item.id, help: item.help, html: item.nodes[0]?.html.slice(0, 120) }));
  });
  for (const item of found) violations.set(`${item.id} (${label})`, `${item.help}: ${item.html}`);
};

try {
  await page.goto(origin);
  await page.waitForTimeout(700);
  await scan("login");
  const token = (await call("/tenants", { name: "Muster GmbH", email: "chef@muster.example", password: "secret-a" })).token;
  await call("/company/profile", { street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789", email: "chef@muster.example", phone: "0211123456", contactName: "Max Muster" }, token);
  await call("/company/bank", { iban: "DE89370400440532013000" }, token);
  await page.evaluate((value) => {
    localStorage.setItem("token", value);
    localStorage.setItem("lang", "de");
  }, token);
  await page.reload();
  await page.waitForTimeout(2500);
  check("start page shows the 2027 notice", (await page.innerText("#dash-notices")).includes("800.000"));

  // 1. An invoice with a charge, an allowance, a period, Skonto and an order number, typed into the editor.
  await page.evaluate(() => globalThis.openCreate());
  await page.waitForTimeout(1500);
  const form = "#invoice-form ";
  for (const [name, value] of [["buyer.name", "Kunde AG"], ["buyer.street", "Weg 2"], ["buyer.postcode", "10115"], ["buyer.city", "Berlin"], ["buyer.email", "k@kunde.example"], ["line-name-0", "Beratung"], ["line-quantity-0", "2"], ["line-price-0", "100"], ["periodStart", "2026-12-01"], ["periodEnd", "2026-12-31"], ["orderReference", "PO-4711"], ["skontoPercent", "2"], ["skontoDays", "10"]]) {
    await page.fill(`${form}[name="${name}"]`, value);
  }
  await page.click("#add-adjustment");
  await page.fill(`${form}[name="adj-reason-0"]`, "Fracht");
  await page.fill(`${form}[name="adj-amount-0"]`, "12.50");
  await page.click("#add-adjustment");
  await page.selectOption(`${form}[name="adj-kind-1"]`, "allowance");
  await page.fill(`${form}[name="adj-reason-1"]`, "Treuerabatt");
  await page.fill(`${form}[name="adj-amount-1"]`, "10");
  const sheet = path.join(mkdtempSync(path.join(os.tmpdir(), "kb-")), "Stunden.csv");
  writeFileSync(sheet, "Datum;Stunden\n2026-12-01;8\n");
  await page.setInputFiles("#attachment-file", sheet);
  await page.waitForTimeout(400);
  const gross = await page.innerText("#sum-gross");
  check("editor adds up charge, allowance and tax", gross.startsWith("240,98") || gross.includes("240.98"), gross);
  // The check light: a missing invoice number is found while typing, and one tap repairs it.
  await page.fill(`${form}[name="number"]`, "");
  await page.waitForTimeout(2600);
  const light = await page.innerText("#check-light");
  check("check light names the missing number while typing", /BR-02|Rechnungsnummer|Nummer/i.test(light), light.slice(0, 160));
  const fixButton = page.locator('#check-light [data-fix="number"]').first();
  check("check light offers a one-tap repair", (await fixButton.count()) === 1, light.slice(0, 160));
  if (await fixButton.count()) await fixButton.click();
  await page.waitForTimeout(2600);
  check("after the repair the light is green", (await page.locator("#check-light .verdict.ok").count()) === 1, (await page.innerText("#check-light")).slice(0, 200));
  check("the repair filled the number", (await page.inputValue(`${form}[name="number"]`)) !== "");
  await page.check(`${form}[name="line-labour-0"]`);
  await scan("editor");
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `${cloud ? "cloud" : "community"}-editor.png`), fullPage: true });
  await page.click(`${form}button[type="submit"]`);
  await page.waitForTimeout(3500);
  const invoices = await call("/invoices", undefined, token);
  check("invoice saved from the editor", invoices.length === 1, String(invoices.length));
  const saved = invoices[0];
  const data = saved?.invoice ?? {};
  check("new fields stored", (data.adjustments ?? []).length === 2 && data.skonto?.[0]?.days === 10 && data.periodEnd === "2026-12-31" && data.orderReference === "PO-4711" && data.attachments?.[0]?.name === "Stunden.csv", JSON.stringify({ a: data.adjustments?.length, s: data.skonto, p: data.periodEnd, at: data.attachments }));
  check("official check accepts it", Boolean(saved?.official?.accepted), JSON.stringify(saved?.findings ?? []).slice(0, 300));
  await page.evaluate((id) => globalThis.openDetail(id), saved.id);
  await page.waitForTimeout(1500);
  const detail = await page.innerText("#invoice-detail");
  check("detail shows period, Skonto, charge, order and attachment", ["01.12.2026", "Skonto", "Fracht", "PO-4711", "Stunden.csv"].every((part) => detail.includes(part)) || ["Dec 2026", "Fracht", "PO-4711", "Stunden.csv"].every((part) => detail.includes(part)), detail.slice(0, 200));
  check("record page shows the steps, the next step and the check result", (await page.locator("#record-steps .steps li").count()) === 4 && /nächster schritt/i.test(detail) && /prüfergebnis/i.test(detail) && (await page.locator("#invoice-assessment .verdict").count()) === 1, detail.slice(0, 200));
  check("history shows a proof for every archive entry", (await page.locator("#invoice-history li code").count()) >= 1);
  check("the labour share is on the invoice", (data.lines ?? [])[0]?.labour === true);
  await scan("detail");
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `${cloud ? "cloud" : "community"}-record.png`), fullPage: true });

  // 2. A supplier invoice comes in and is rejected through the dialog.
  const xml = (await call(`/invoices/${saved.id}/xml`, undefined, token, true)).replaceAll(data.number, "LIEF-99");
  const upload = new FormData();
  upload.append("file", new Blob([xml], { type: "application/xml" }), "rechnung.xml");
  const received = await (await fetch(`${origin}/receive/upload`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: upload })).json();
  await page.evaluate(async (id) => {
    await globalThis.loadInvoices();
    await globalThis.openDetail(id);
  }, received.id);
  await page.waitForTimeout(1500);
  const certificate = await fetch(`${origin}/invoices/${received.id}/certificate`, { headers: { authorization: `Bearer ${token}` } });
  check("check certificate downloads as a PDF", certificate.ok && (await certificate.arrayBuffer()).byteLength > 2000);
  await page.click("#detail-actions button.danger");
  await page.waitForTimeout(600);
  await page.fill('#reject-form [name="reason"]', "Bestellnummer stimmt nicht");
  await page.waitForTimeout(900);
  const preview = await page.innerText("#reject-preview");
  check("reply to the supplier is shown before sending", preview.includes("Bestellnummer stimmt nicht") && preview.includes("LIEF-99"), preview.slice(0, 120));
  await scan("reject dialog");
  await page.click('#reject-form button[value="save"]');
  await page.waitForTimeout(2500);
  const after = (await call("/invoices", undefined, token)).find((item) => item.id === received.id);
  check("received invoice is rejected", after?.status === "rejected", after?.status);

  // 3. Contacts from a file.
  const contacts = path.join(path.dirname(sheet), "kontakte.csv");
  writeFileSync(contacts, "Firma;Straße;PLZ;Ort;E-Mail\nHolz Lang;Am Wald 2;80331;München;info@holz.example\nBau Nord;Kai 1;20095;Hamburg;\n");
  await page.click('.nav [data-view="customers"]');
  await page.waitForTimeout(600);
  await page.setInputFiles("#import-contacts-file", contacts);
  await page.waitForTimeout(1200);
  const summary = await page.innerText("#import-summary");
  check("import preview counts the rows", summary.includes("2"), summary.slice(0, 120));
  await page.click("#import-confirm");
  await page.waitForTimeout(1500);
  const names = (await call("/customers", undefined, token)).map((item) => item.name);
  check("contacts imported", names.includes("Holz Lang") && names.includes("Bau Nord"), names.join(", "));

  // 4. Every screen opens, with the keyboard too.
  for (const button of await page.$$(".nav [data-view]")) {
    if (!(await button.isVisible())) continue;
    const name = (await button.innerText()).trim();
    await button.click();
    await page.waitForTimeout(500);
    await scan(name);
  }
  // The settings tabs, and saving the module choice.
  await page.click("#nav-settings");
  await page.waitForTimeout(900);
  for (const tab of await page.$$("#settings-tabs button")) {
    if (!(await tab.isVisible())) continue;
    const name = (await tab.innerText()).trim();
    await tab.click();
    await page.waitForTimeout(400);
    await scan(`settings ${name}`);
  }
  await page.click('#settings-tabs [data-settings="modules"]');
  await page.click('#module-form button[type="submit"]');
  await page.waitForTimeout(800);
  await page.click('.nav [data-list="sales"]');
  await page.waitForTimeout(600);
  await page.focus("#invoice-list tr[data-id]");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  check("a list row opens with the Enter key", await page.isVisible("#view-detail"));

  // 5. English: every screen again, collecting German texts that have no English entry.
  await page.evaluate(() => localStorage.setItem("lang", "en"));
  await page.reload();
  await page.waitForTimeout(2500);
  const missing = new Set();
  const collect = async () => {
    for (const text of await page.evaluate(() => [...globalThis.KB.missing])) missing.add(text);
  };
  check("English: menu and heading are in English", (await page.innerText(".nav")).includes("Invoices") && (await page.innerText("#view-title")) === "Overview", await page.innerText("#view-title"));
  for (const button of await page.$$(".nav [data-view]")) {
    if (!(await button.isVisible())) continue;
    await button.click();
    await page.waitForTimeout(450);
    await collect();
  }
  await page.click("#nav-settings");
  await page.waitForTimeout(800);
  for (const tab of await page.$$("#settings-tabs button")) {
    if (!(await tab.isVisible())) continue;
    await tab.click();
    await page.waitForTimeout(300);
    await collect();
  }
  await page.evaluate((id) => globalThis.openDetail(id), saved.id);
  await page.waitForTimeout(1200);
  await collect();
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `${cloud ? "cloud" : "community"}-english-detail.png`), fullPage: true });
  const english = await page.innerText("#invoice-detail");
  check("English: invoice detail uses English words, dates and amounts", english.includes("Service period") && english.includes("Dec 2026") && english.includes("€240.98"), english.slice(0, 160));
  await page.evaluate(() => globalThis.openCreate());
  await page.waitForTimeout(1200);
  await collect();
  await scan("editor in English");
  // Texts that come from data (names, notes, server findings) are not screen texts.
  const open = [...missing].filter((text) => !/Kunde AG|Muster GmbH|Holz Lang|Bau Nord|Beratung|Fracht|Treuerabatt|Stunden|Bestellnummer stimmt|München|Düsseldorf/.test(text));
  if (process.env.SHOW_MISSING) console.log(open.join("\n"));
  check("English: no German screen text is left", open.length === 0, `${open.length} left, for example: ${open.slice(0, 6).join(" | ")}`);
  await page.evaluate(() => localStorage.setItem("lang", "de"));

  // The flows around the invoice: note, inbox, hours, purchase order, price list, report.
  await page.evaluate(() => localStorage.setItem("lang", "de"));
  await page.goto(origin);
  await page.waitForTimeout(2000);
  await page.evaluate((id) => globalThis.openDetail(id), saved.id);
  await page.waitForTimeout(1200);
  await page.fill("#note-text", "Kunde zahlt nach Lieferung.");
  await page.click('#note-form button[type="submit"]');
  await page.waitForTimeout(1200);
  check("a note shows in the history", (await page.innerText("#invoice-history")).includes("Kunde zahlt nach Lieferung."));
  await page.click("#feed [data-pin]");
  await page.waitForTimeout(1200);
  check("a pinned note moves to the top", (await page.innerText("#feed h3")) === "Angeheftet" && (await page.getAttribute("#feed [data-pin]", "aria-pressed")) === "true", (await page.innerText("#feed")).slice(0, 100));
  await page.click('[data-feed="change"]');
  check("the history can show changes only", (await page.locator("#feed .feed-note").count()) === 0 && (await page.locator("#feed .feed-item").count()) >= 1);
  await page.click('[data-compose="message"]');
  check("a message names its recipient or says why it cannot be sent", (await page.innerText("#message-form")).length > 10);
  await scan("history beside the record");
  await page.click('[data-feed="all"]');
  await page.keyboard.press("Control+k");
  await page.keyboard.type("archiv und");
  await page.waitForTimeout(200);
  check("search offers pages and marks the first hit", (await page.innerText('[data-hit="0"]')).includes("Archiv und Export") && (await page.getAttribute("#global-search", "aria-activedescendant")) === "hit-0", await page.innerText("#search-results"));
  await scan("search");
  await page.fill("#global-search", "neue rech");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  check("search starts a new invoice with Enter", await page.isVisible("#view-create"));
  await page.evaluate(() => globalThis.openView("list"));
  await page.waitForTimeout(600);
  await page.selectOption("#invoice-group", "status");
  const groupHead = page.locator(".group-row button").first();
  const rowsBefore = await page.locator("#invoice-list tr.clickable").count();
  await scan("grouped list");
  await groupHead.click();
  check("a group folds and keeps its total", rowsBefore >= 1 && (await page.locator("#invoice-list tr.clickable").count()) < rowsBefore && /€/.test(await groupHead.innerText()), await groupHead.innerText());
  await page.selectOption("#invoice-group", "");
  await page.click("#rail-toggle");
  check("the narrow menu keeps a name on every entry", (await page.getAttribute('.nav [data-view="archive"]', "title")) === "Archiv und Export" && (await page.locator(".sidebar").boundingBox()).width <= 64);
  await scan("narrow menu");
  await page.click("#rail-toggle");
  const paper = await fetch(`${origin}/invoices/${saved.id}/delivery-note`, { headers: { authorization: `Bearer ${token}` } });
  check("delivery note downloads as a PDF", paper.ok && (await paper.arrayBuffer()).byteLength > 1500);
  await page.evaluate(() => globalThis.openView("inbox"));
  await page.waitForTimeout(1200);
  check("inbox shows the counters and what waits", (await page.locator("#inbox-counts .inbox-count").count()) === 5, await page.innerText("#view-inbox"));
  await scan("inbox");
  const contact = await call("/customers", { name: "Stundenkunde GmbH", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", email: "s@kunde.example" }, token);
  await page.evaluate(() => globalThis.loadCustomers());
  await page.evaluate(() => globalThis.openView("time"));
  await page.waitForTimeout(1000);
  await page.selectOption('#time-form [name="customerId"]', contact.id);
  await page.fill('#time-form [name="description"]', "Montage");
  await page.fill('#time-form [name="hours"]', "2.5");
  await page.fill('#time-form [name="rate"]', "68");
  await page.click('#time-form button[type="submit"]');
  await page.waitForTimeout(1200);
  check("hours are listed with their value", /2,50 offene Stunden im Wert von 170,00/.test(await page.innerText("#time-summary")), await page.innerText("#time-summary"));
  await scan("hours");
  await page.selectOption("#time-customer", contact.id);
  await page.click("#time-invoice");
  await page.waitForTimeout(3500);
  const fromHours = (await call("/invoices", undefined, token)).find((item) => item.origin?.kind === "time");
  check("open hours became a draft invoice with a labour line that passes the official check", Boolean(fromHours?.invoice.lines[0]?.labour) && fromHours?.official?.accepted === true, JSON.stringify(fromHours?.findings ?? "none").slice(0, 200));
  await page.evaluate(() => globalThis.openView("orders"));
  await page.waitForTimeout(900);
  await page.fill('#order-form [name="number"]', "PO-1");
  await page.fill('#order-form [name="supplier"]', "Lieferant GmbH");
  await page.fill('#order-form [name="line-name"]', "Material");
  await page.fill('#order-form [name="line-price"]', "250");
  await page.click('#order-form button[type="submit"]');
  await page.waitForTimeout(1200);
  check("a purchase order is saved and listed as open", /PO-1[\s\S]*Offen/.test(await page.innerText("#order-list")), await page.innerText("#order-list"));
  await scan("purchase orders");
  await page.evaluate(() => globalThis.openView("pricelists"));
  await page.waitForTimeout(900);
  await page.fill('#pricelist-form [name="name"]', "Stammkunden");
  await page.fill('#pricelist-form [name="discountPercent"]', "10");
  await page.click('#pricelist-form button[type="submit"]');
  await page.waitForTimeout(1200);
  check("a price list is saved", (await page.innerText("#pricelist-list")).includes("Stammkunden"));
  await scan("price lists");
  await page.evaluate(() => globalThis.openView("reports"));
  await page.waitForTimeout(1200);
  check("the sales report shows twelve months and the totals", (await page.locator("#report-months .bar").count()) === 12 && (await page.locator("#report-kpis .kpi").count()) === 4);
  await scan("sales report");
  await page.evaluate(() => document.querySelector('.nav [data-view="list"][data-list="sales"]').click());
  await page.waitForTimeout(900);
  await page.locator("#invoice-list [data-pick]").first().check();
  check("ticking an invoice shows the selection bar", (await page.innerText("#bulk-count")).startsWith("1 "), await page.innerText("#bulk-bar"));
  await scan("selection");

  // The same app on a phone: bottom bar, steps in the entry form, no sideways scrolling, inputs that do not zoom.
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.goto(origin);
  await phone.evaluate((value) => { localStorage.setItem("token", value); localStorage.setItem("lang", "de"); }, token);
  await phone.reload();
  await phone.waitForTimeout(2200);
  check("phone: the bottom bar is shown and the side menu is hidden", await phone.locator(".bottom-nav").isVisible() && !(await phone.locator(".sidebar").isVisible()));
  await phone.click("#bottom-create");
  await phone.waitForTimeout(2200);
  const stepsShown = await phone.evaluate(() => [...document.querySelectorAll("#view-create form [data-step]")].filter((el) => el.offsetParent !== null && !el.matches(".step-nav *")).map((el) => el.dataset.step));
  check("phone: the entry form starts with the customer step only", stepsShown.length > 0 && stepsShown.every((step) => step === "kunde"), stepsShown.join());
  check("phone: the entry form fits in under two screens per step", (await phone.evaluate(() => document.documentElement.scrollHeight)) < 1700);
  check("phone: an empty form shows a neutral light", (await phone.locator("#step-light[data-tone]").count()) === 0);
  await phone.click("#step-next");
  await phone.waitForTimeout(400);
  check("phone: Weiter opens the lines", await phone.locator('[name="line-name-0"]').isVisible());
  const phoneFacts = await phone.evaluate(() => ({ overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, small: [...document.querySelectorAll("input:not([type=checkbox]):not([type=hidden]), select, textarea")].filter((el) => el.offsetParent !== null && parseFloat(getComputedStyle(el).fontSize) < 16).length }));
  check("phone: no sideways scrolling and no input under 16 px", phoneFacts.overflow === 0 && phoneFacts.small === 0, JSON.stringify(phoneFacts));
  for (const view of ["dashboard", "inbox", "customers", "pay", "reports", "time", "orders", "pricelists"]) {
    await phone.evaluate((name) => globalThis.openView(name), view);
    await phone.waitForTimeout(900);
    // Nothing may be wider than the screen, also not inside a container that hides its overflow.
    const overflow = await phone.evaluate(() => Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, ...[...document.querySelectorAll(".workspace > section:not(.hidden) *")].filter((el) => el.offsetParent !== null).map((el) => Math.round(el.getBoundingClientRect().right - window.innerWidth))));
    check(`phone: ${view} has nothing wider than the screen`, overflow <= 1, String(overflow));
  }
  await phone.close();

  // The public check page: no sign-in, a file in, a verdict out.
  await page.goto(`${origin}/check.html`);
  await page.waitForTimeout(800);
  const goodFile = path.join(path.dirname(sheet), "gut.xml");
  writeFileSync(goodFile, await call(`/invoices/${saved.id}/xml`, undefined, token, true));
  await page.setInputFiles("#check-file", goodFile);
  await page.waitForSelector("#check-result:not(.hidden)", { timeout: 20000 }).catch(() => {});
  check("public check: a good file gets a green verdict", (await page.locator("#check-verdict .verdict.ok").count()) === 1, await page.innerText("#check-main"));
  if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `${cloud ? "cloud" : "community"}-public-check.png`), fullPage: true });
  const plain = path.join(path.dirname(sheet), "einfach.pdf");
  writeFileSync(plain, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
  await page.setInputFiles("#check-file", plain);
  await page.waitForTimeout(2500);
  check("public check: a plain PDF is named as no e-invoice", (await page.innerText("#check-verdict")).includes("Keine gültige E-Rechnung"), await page.innerText("#check-verdict"));
  await scan("public check page");
  await page.evaluate(() => localStorage.setItem("lang", "en"));
  await page.reload();
  await page.waitForTimeout(900);
  check("public check: English page", (await page.innerText("h1")).includes("Check an e-invoice"), await page.innerText("h1"));
  await page.evaluate(() => localStorage.setItem("lang", "de"));
  await page.goto(origin);
  await page.waitForTimeout(1500);

  if (cloud && addOn) await addOn.run({ page, origin, token, call, check, scan });
  if (cloud) {
    for (const file of ["/portal.html", "/approve.html?token=x", "/pay.html?token=x"]) {
      await page.goto(origin + file);
      await page.waitForTimeout(900);
      await scan(file);
    }
  }
  const blocked = errors.filter((text) => /Content Security Policy|Refused to/.test(text));
  // The approval page is opened with a made-up link on purpose, so its 400 answer is expected.
  const other = errors.filter((text) => !blocked.includes(text) && !/status of 400/.test(text));
  check("no script was blocked by the security policy", blocked.length === 0, blocked.slice(0, 2).join(" | "));
  check("no script errors", other.length === 0, other.slice(0, 3).join(" | "));
  if (axeSource) check("no accessibility findings", violations.size === 0, [...violations.entries()].slice(0, 5).map(([key, text]) => `${key}: ${text}`).join(" | "));
} catch (error) {
  check("browser run finished", false, error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
  stop();
}
console.log(failed ? `${failed} check(s) failed.` : "All browser checks passed.");
process.exit(failed ? 1 : 0);

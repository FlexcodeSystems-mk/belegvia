// More views of the app: inbox, hours, purchase orders, price lists, sales report. Plus the phone bar and table labels.
// Loaded after app.js and uses its helpers (api, state, money, dateDe, escapeHtml, openView, openDetail, setStatus).

const byId = (id) => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);
const num = (value, digits = 2) => new Intl.NumberFormat(state.lang === "en" ? "en-GB" : "de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value || 0);

// ---- Tables turn into cards on phones: every cell needs the name of its column.
function labelTable(table) {
  const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
  // Columns of amounts line up on the right, so figures can be compared at a glance.
  const numeric = heads.map((head) => /^(betrag|brutto|netto|summe|preis|offen|umsatz|ust|steuer|stunden|bezahlt|amount|gross|net|total|price|open|revenue|vat|tax|hours|paid)\b/i.test(head));
  for (const row of table.querySelectorAll("tbody tr")) {
    [...row.children].forEach((cell, index) => {
      if (!cell.dataset.label && heads[index] && cell.colSpan === 1) cell.dataset.label = heads[index];
      if (numeric[index] && cell.colSpan === 1) cell.classList.add("num");
    });
  }
  [...table.querySelectorAll("thead th")].forEach((th, index) => th.classList.toggle("num", Boolean(numeric[index])));
}
const tableWatcher = new MutationObserver((changes) => {
  const tables = new Set();
  for (const change of changes) { const table = change.target.closest?.("table"); if (table) tables.add(table); }
  for (const table of tables) labelTable(table);
});
for (const table of document.querySelectorAll(".workspace table")) {
  labelTable(table);
  const body = table.querySelector("tbody");
  if (body) tableWatcher.observe(body, { childList: true });
}

// ---- Phone bar
for (const button of document.querySelectorAll("[data-bottom]")) {
  button.addEventListener("click", () => {
    if (button.dataset.bottom === "list") { state.listMode = "sales"; }
    openView(button.dataset.bottom);
  });
}
byId("bottom-create").addEventListener("click", () => byId("quick-create").click());
byId("bottom-more").addEventListener("click", () => byId("app").classList.toggle("menu-open"));
async function refreshInboxCount() {
  try {
    const inbox = await api("/inbox");
    const waiting = inbox.counts.confirm + inbox.counts.check + inbox.counts.approve;
    const badge = byId("bottom-inbox-count");
    badge.textContent = waiting;
    setNavCount("inbox", waiting);
    badge.classList.toggle("hidden", !waiting);
    return inbox;
  } catch { return undefined; }
}

// ---- Inbox: the receiving side at a glance
const inboxGroups = [
  ["confirm", "Felder bestätigen", "Einfache PDF und Fotos: die Angaben prüft eine Person."],
  ["check", "Fehler klären", "Die Prüfung hat Fehler gefunden. Zurückweisen oder beim Lieferanten klären."],
  ["approve", "Freigeben", "Geprüft und ohne Fehler."],
  ["pay", "Bezahlen", "Freigegeben und noch offen."],
  ["rejected", "Zurückgewiesen", "Es wird eine berichtigte Rechnung erwartet."],
];
moreViews.inbox = async () => {
  const inbox = await refreshInboxCount();
  if (!inbox) return;
  byId("inbox-counts").innerHTML = inboxGroups.slice(0, 4).map(([key, label]) => `<a class="inbox-count ${inbox.counts[key] ? "has" : ""}" href="#inbox-${key}"><strong>${inbox.counts[key]}</strong><span>${label}</span></a>`).join("")
    + `<div class="inbox-count plain"><strong>${money(inbox.toPay)}</strong><span>Offen zu zahlen${inbox.overdue ? `, ${inbox.overdue} überfällig` : ""}</span></div>`;
  byId("inbox-groups").innerHTML = inboxGroups.map(([key, label, hint]) => {
    const rows = inbox.groups[key];
    if (!rows.length) return "";
    return `<div class="panel" id="inbox-${key}"><h2>${label} <span class="badge">${rows.length}</span></h2><p class="muted">${hint}</p><ul class="inbox-list">${rows.map((row) => `<li><button type="button" class="inbox-row" data-open="${escapeAttr(row.id)}"><span><strong>${escapeHtml(row.supplier || "Unbekannter Lieferant")}</strong><small>${escapeHtml(row.number || "ohne Nummer")}${row.dueDate ? ` · fällig ${escapeHtml(dateDe(row.dueDate))}` : ""}</small></span><b>${money(row.gross)}</b></button></li>`).join("")}</ul></div>`;
  }).join("") || `<div class="panel"><p class="empty">Nichts zu tun. Neue Rechnungen erscheinen hier.</p></div>`;
  byId("inbox-approve-all").classList.toggle("hidden", !inbox.counts.approve || !["owner", "approver"].includes(state.role));
  byId("inbox-approve-all").dataset.ids = inbox.groups.approve.map((row) => row.id).join(",");
  for (const button of document.querySelectorAll("#inbox-groups [data-open]")) button.addEventListener("click", () => openDetail(button.dataset.open));
};
byId("inbox-upload").addEventListener("click", () => openView("receive"));
byId("inbox-approve-all").addEventListener("click", async () => {
  const ids = byId("inbox-approve-all").dataset.ids.split(",").filter(Boolean);
  const result = await api("/invoices/bulk/approve", { method: "POST", body: { ids } });
  await loadInvoices();
  await moreViews.inbox();
  setStatus(`${result.done.length} freigegeben.${result.failed.length ? ` ${result.failed.length} nicht freigegeben.` : ""}`);
});

// ---- Hours
function customerOptions(selected, first) {
  return (first ? `<option value="">${first}</option>` : "") + state.customers.filter((customer) => customer.kind !== "supplier").map((customer) => `<option value="${escapeAttr(customer.id)}" ${customer.id === selected ? "selected" : ""}>${escapeHtml(customer.name)}</option>`).join("");
}
moreViews.time = async () => {
  const form = byId("time-form");
  const filter = byId("time-customer");
  const keep = filter.value;
  filter.innerHTML = customerOptions(keep, "Alle");
  if (!form.customerId.options.length || form.customerId.options.length !== state.customers.length) form.customerId.innerHTML = customerOptions(form.customerId.value);
  if (!form.date.value) form.date.value = today();
  const entries = (await api("/time-entries")).filter((entry) => !filter.value || entry.customerId === filter.value);
  const open = entries.filter((entry) => !entry.invoiceId);
  byId("time-summary").textContent = entries.length ? `${num(open.reduce((sum, entry) => sum + entry.hours, 0))} offene Stunden im Wert von ${money(open.reduce((sum, entry) => sum + entry.hours * entry.rate, 0))} netto.` : "";
  byId("time-list").innerHTML = entries.length
    ? entries.map((entry) => `<tr><td>${escapeHtml(dateDe(entry.date))}</td><td>${escapeHtml(entry.customerName)}</td><td>${escapeHtml(entry.description)}</td><td>${num(entry.hours)}</td><td>${money(entry.rate)}</td>
        <td>${entry.invoiceId ? `<button type="button" class="ghost small" data-open="${escapeAttr(entry.invoiceId)}">Abgerechnet</button>` : `<span class="badge">Offen</span>`}</td>
        <td>${entry.invoiceId ? "" : `<button type="button" class="ghost small" data-time-delete="${escapeAttr(entry.id)}">Löschen</button>`}</td></tr>`).join("")
    : `<tr><td colspan="7" class="empty">Noch keine Zeiten erfasst.</td></tr>`;
  for (const button of document.querySelectorAll("#time-list [data-open]")) button.addEventListener("click", () => openDetail(button.dataset.open));
  for (const button of document.querySelectorAll("#time-list [data-time-delete]")) button.addEventListener("click", async () => { await api(`/time-entries/${button.dataset.timeDelete}`, { method: "DELETE" }); await moreViews.time(); });
};
byId("time-customer").addEventListener("change", () => moreViews.time());
byId("time-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  await api("/time-entries", { method: "POST", body: { date: form.date.value, customerId: form.customerId.value, description: form.description.value, hours: Number(form.hours.value), rate: Number(form.rate.value) } });
  form.description.value = "";
  form.hours.value = "";
  setStatus("Zeit gespeichert.");
  await moreViews.time();
});
byId("time-invoice").addEventListener("click", async () => {
  const customerId = byId("time-customer").value || byId("time-form").customerId.value;
  if (!customerId) return setStatus("Bitte zuerst einen Kunden wählen.");
  const invoice = await api("/time-entries/invoice", { method: "POST", body: { customerId } });
  await loadInvoices();
  await openDetail(invoice.id);
  setStatus("Rechnungsentwurf aus den offenen Stunden angelegt. Bitte prüfen und freigeben.");
});

// ---- Purchase orders
const orderState = { open: "Offen", partly: "Teilweise berechnet", billed: "Berechnet", over: "Mehr berechnet als bestellt" };
function orderLineHtml(line = {}) {
  return `<div class="order-line"><label>Leistung <input name="line-name" value="${escapeAttr(line.name || "")}" required /></label><label>Menge <input name="line-quantity" type="number" step="0.01" min="0" inputmode="decimal" value="${escapeAttr(line.quantity ?? 1)}" required /></label><label>Preis netto <input name="line-price" type="number" step="0.01" min="0" inputmode="decimal" value="${escapeAttr(line.netPrice ?? 0)}" required /></label><button type="button" class="ghost small" data-remove-line aria-label="Position entfernen">Entfernen</button></div>`;
}
function readOrderLines(form) {
  return [...form.querySelectorAll(".order-line")].map((row) => ({ name: row.querySelector('[name="line-name"]').value, quantity: Number(row.querySelector('[name="line-quantity"]').value), netPrice: Number(row.querySelector('[name="line-price"]').value) }));
}
function orderTotal() {
  byId("order-total").textContent = money(readOrderLines(byId("order-form")).reduce((sum, line) => sum + line.quantity * line.netPrice, 0));
}
function resetOrderForm(order) {
  const form = byId("order-form");
  form.id.value = order?.id || "";
  form.number.value = order?.number || "";
  form.date.value = order?.date || today();
  form.supplier.value = order?.supplier || "";
  byId("order-lines").innerHTML = (order?.lines?.length ? order.lines : [{}]).map(orderLineHtml).join("");
  orderTotal();
}
let ordersCache = [];
moreViews.orders = async () => {
  ordersCache = await api("/purchase-orders");
  byId("order-suppliers").innerHTML = state.customers.filter((customer) => customer.kind !== "customer").map((customer) => `<option value="${escapeAttr(customer.name)}"></option>`).join("");
  byId("order-list").innerHTML = ordersCache.length
    ? ordersCache.map((order) => `<tr><td><button type="button" class="ghost small" data-order="${escapeAttr(order.id)}">${escapeHtml(order.number)}</button></td><td>${escapeHtml(order.supplier)}</td><td>${escapeHtml(dateDe(order.date))}</td><td>${money(order.net)}</td><td>${money(order.billed)}</td>
        <td><span class="badge order-${order.state}">${orderState[order.state]}</span>${order.bills.map((bill) => ` <button type="button" class="ghost small" data-open="${escapeAttr(bill.id)}">${escapeHtml(bill.number)}</button>`).join("")}</td>
        <td><button type="button" class="ghost small" data-order-delete="${escapeAttr(order.id)}">Löschen</button></td></tr>`).join("")
    : `<tr><td colspan="7" class="empty">Noch keine Bestellungen.</td></tr>`;
  for (const button of document.querySelectorAll("#order-list [data-order]")) button.addEventListener("click", () => resetOrderForm(ordersCache.find((order) => order.id === button.dataset.order)));
  for (const button of document.querySelectorAll("#order-list [data-open]")) button.addEventListener("click", () => openDetail(button.dataset.open));
  for (const button of document.querySelectorAll("#order-list [data-order-delete]")) button.addEventListener("click", async () => { await api(`/purchase-orders/${button.dataset.orderDelete}`, { method: "DELETE" }); await moreViews.orders(); });
  if (!byId("order-lines").children.length) resetOrderForm();
};
byId("order-add-line").addEventListener("click", () => { byId("order-lines").insertAdjacentHTML("beforeend", orderLineHtml()); });
byId("order-lines").addEventListener("click", (event) => { const button = event.target.closest("[data-remove-line]"); if (button && byId("order-lines").children.length > 1) { button.closest(".order-line").remove(); orderTotal(); } });
byId("order-lines").addEventListener("input", orderTotal);
byId("order-reset").addEventListener("click", () => resetOrderForm());
byId("order-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  await api("/purchase-orders", { method: "POST", body: { id: form.id.value || undefined, number: form.number.value, date: form.date.value, supplier: form.supplier.value, lines: readOrderLines(form) } });
  resetOrderForm();
  setStatus("Bestellung gespeichert.");
  await moreViews.orders();
});

// ---- Price lists
let priceListsCache = [];
function resetPriceListForm(list) {
  const form = byId("pricelist-form");
  form.id.value = list?.id || "";
  form.name.value = list?.name || "";
  form.discountPercent.value = list?.discountPercent ?? 0;
  byId("pricelist-prices").innerHTML = state.products.length
    ? state.products.map((product) => `<label class="price-row"><span>${escapeHtml(product.name)} <small class="muted">normal ${money(product.netPrice)}</small></span><input type="number" step="0.01" min="0" inputmode="decimal" data-price-for="${escapeAttr(product.id)}" value="${escapeAttr(list?.prices?.[product.id] ?? "")}" placeholder="wie normal" /></label>`).join("")
    : `<p class="muted">Legen Sie zuerst Produkte an, um feste Preise zu vergeben.</p>`;
}
async function loadPriceListOptions() {
  priceListsCache = await api("/price-lists");
  const select = byId("customer-form").priceListId;
  const keep = select.value;
  select.innerHTML = `<option value="">Keine</option>` + priceListsCache.map((list) => `<option value="${escapeAttr(list.id)}">${escapeHtml(list.name)}</option>`).join("");
  select.value = keep;
}
moreViews.pricelists = async () => {
  await loadPriceListOptions();
  byId("pricelist-list").innerHTML = priceListsCache.length
    ? priceListsCache.map((list) => `<tr><td><button type="button" class="ghost small" data-list="${escapeAttr(list.id)}">${escapeHtml(list.name)}</button></td><td>${num(list.discountPercent, 1)} %</td><td>${Object.keys(list.prices).length}</td><td>${state.customers.filter((customer) => customer.priceListId === list.id).length}</td><td><button type="button" class="ghost small" data-list-delete="${escapeAttr(list.id)}">Löschen</button></td></tr>`).join("")
    : `<tr><td colspan="5" class="empty">Noch keine Preislisten.</td></tr>`;
  for (const button of document.querySelectorAll("#pricelist-list [data-list]")) button.addEventListener("click", () => resetPriceListForm(priceListsCache.find((list) => list.id === button.dataset.list)));
  for (const button of document.querySelectorAll("#pricelist-list [data-list-delete]")) button.addEventListener("click", async () => { await api(`/price-lists/${button.dataset.listDelete}`, { method: "DELETE" }); await loadCustomers(); await moreViews.pricelists(); });
  if (!byId("pricelist-prices").children.length) resetPriceListForm();
};
moreViews.customers = loadPriceListOptions;
byId("pricelist-reset").addEventListener("click", () => resetPriceListForm());
byId("pricelist-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const prices = {};
  for (const input of form.querySelectorAll("[data-price-for]")) if (input.value !== "") prices[input.dataset.priceFor] = Number(input.value);
  await api("/price-lists", { method: "POST", body: { id: form.id.value || undefined, name: form.name.value, discountPercent: Number(form.discountPercent.value || 0), prices } });
  resetPriceListForm();
  setStatus("Preisliste gespeichert.");
  await moreViews.pricelists();
});

// ---- Sales report
const taxName = { S: "Umsatzsteuer", AE: "Steuerschuld des Empfängers", K: "EU-Lieferung", G: "Ausfuhr", E: "Steuerfrei", Z: "Nullsatz", O: "Nicht steuerbar" };
const monthNames = () => Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat(state.lang === "en" ? "en-GB" : "de-DE", { month: "short" }).format(new Date(2026, index, 1)).replace(".", ""));
moreViews.reports = async () => {
  const select = byId("report-year");
  if (!select.options.length) {
    const year = new Date().getFullYear();
    select.innerHTML = [year, year - 1, year - 2, year - 3].map((value) => `<option value="${value}">${value}</option>`).join("");
  }
  const [report, gaps] = await Promise.all([api(`/reports/sales?year=${select.value}`), api("/reports/number-gaps")]);
  byId("report-notices").innerHTML = (gaps.length ? `<p class="status error">In den Rechnungsnummern fehlt etwas: ${gaps.map((gap) => escapeHtml(gap.missing.slice(0, 6).join(", ")) + (gap.missing.length > 6 ? " und weitere" : "")).join("; ")}. Bitte prüfen und den Grund festhalten.</p>` : "")
    + (report.withoutRate ? `<p class="status">${report.withoutRate} Rechnung(en) in fremder Währung haben keinen Wechselkurs und zählen eins zu eins als Euro.</p>` : "");
  byId("report-kpis").innerHTML = [["Netto", money(report.total.net)], ["Umsatzsteuer", money(report.total.vat)], ["Brutto", money(report.total.gross)], ["Rechnungen", report.total.count]].map(([label, value]) => `<div class="kpi"><span>${label}</span><strong>${value}</strong></div>`).join("");
  const monthName = monthNames();
  const top = Math.max(1, ...report.months.map((row) => Math.abs(row.net)));
  byId("report-months").setAttribute("aria-label", `${state.lang === "en" ? "Turnover per month" : "Umsatz je Monat"} ${report.year}: ${report.months.map((row, index) => `${monthName[index]} ${num(row.net)}`).join(", ")}`);
  byId("report-months").innerHTML = report.months.map((row, index) => `<div class="bar" title="${monthName[index]}: ${money(row.net)}"><i style="height:${Math.max(Math.round((Math.abs(row.net) / top) * 100), row.net ? 2 : 0)}%"></i><b>${row.net ? num(row.net / 1000, 1) : ""}</b><span>${monthName[index]}</span></div>`).join("") + `<p class="bars-unit muted">Zahlen in Tausend Euro</p>`;
  const rows = (list, cells, columns, empty) => (list.length ? list.map((row) => `<tr>${cells(row).map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("") : `<tr><td colspan="${columns}" class="empty">${empty}</td></tr>`);
  byId("report-customers").innerHTML = rows(report.customers, (row) => [escapeHtml(row.name), row.count, money(row.net)], 3, "Kein Umsatz in diesem Jahr.");
  byId("report-products").innerHTML = rows(report.products, (row) => [escapeHtml(row.name), num(row.quantity), money(row.net)], 3, "Kein Umsatz in diesem Jahr.");
  byId("report-taxes").innerHTML = rows(report.taxes, (row) => [taxName[row.category] || row.category, `${num(row.rate, 0)} %`, money(row.net), money(row.vat)], 4, "Kein Umsatz in diesem Jahr.");
};
byId("report-year").addEventListener("change", () => moreViews.reports());
byId("report-csv").addEventListener("click", () => download(`/reports/sales?year=${byId("report-year").value}&format=csv`));

// ---- Filters fold away on phones
const filterPanel = document.querySelector("#view-list > .toolbar");
if (filterPanel && !filterPanel.closest("details")) {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "ghost phone-only filter-toggle";
  toggle.textContent = "Suchen und filtern";
  toggle.setAttribute("aria-expanded", "false");
  filterPanel.classList.add("phone-fold");
  filterPanel.before(toggle);
  toggle.addEventListener("click", () => { const open = filterPanel.classList.toggle("open"); toggle.setAttribute("aria-expanded", String(open)); });
}

// ---- Home screen: register the small offline helper once the app is in use
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => {});
document.addEventListener("visibilitychange", () => { if (!document.hidden && localStorage.getItem("token")) refreshInboxCount(); });
setTimeout(() => { if (localStorage.getItem("token")) refreshInboxCount(); }, 2500);

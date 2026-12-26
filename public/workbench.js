// How the app is worked with: the history beside a record, paging through records, linked records as buttons,
// grouped lists, the menu on the left and the search that also runs commands.
// Loaded before app.js. Only functions here use its helpers (api, state, money, escapeHtml, openView ...),
// so nothing below may call them while this file loads.

function localDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function clockTime(iso) {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

// ---- Paging: the arrows follow the list the record was opened from.
function pagerNeighbours(id) {
  const known = new Set(state.invoices.map((item) => item.id));
  let order = (state.recordOrder || []).filter((entry) => known.has(entry));
  if (!order.includes(id)) {
    const item = state.invoices.find((entry) => entry.id === id);
    order = state.invoices.filter((entry) => entry.direction === item?.direction).map((entry) => entry.id);
  }
  const at = order.indexOf(id);
  return { at, count: order.length, before: order[at - 1], after: order[at + 1] };
}
function renderPager(item) {
  state.detailId = item.id;
  const { at, count, before, after } = pagerNeighbours(item.id);
  const root = document.getElementById("record-pager");
  root.innerHTML = at < 0 ? "" : `<span class="muted">${at + 1} / ${count}</span>
    <button class="icon-btn" type="button" data-page="before" data-icon="left" aria-label="Vorheriger Beleg" title="Vorheriger Beleg (Alt P)" ${before ? "" : "disabled"}></button>
    <button class="icon-btn" type="button" data-page="after" data-icon="right" aria-label="Nächster Beleg" title="Nächster Beleg (Alt N)" ${after ? "" : "disabled"}></button>`;
  for (const button of root.querySelectorAll("[data-page]")) button.addEventListener("click", () => openDetail(button.dataset.page === "before" ? before : after));
}

// ---- What hangs together with this record, as buttons that lead there.
function renderStats(item, record) {
  const root = document.getElementById("invoice-related");
  const partner = partyName(item);
  const same = state.invoices.filter((entry) => entry.direction === item.direction && partyName(entry) === partner);
  const stat = (icon, value, label, action) => `<button type="button" class="stat" data-icon="${icon}" ${action}><b>${value}</b><span>${label}</span></button>`;
  const parts = [stat("users", same.length, item.direction === "incoming" ? "Belege dieses Lieferanten" : "Belege dieses Kunden", "data-partner")];
  if (item.status !== "draft" && item.invoice.kind !== "credit") {
    parts.push(`<div class="stat" data-icon="banknote"><b>${money(item.status === "paid" ? gross(item.invoice) : item.paidAmount || 0)}</b><span>${`bezahlt von ${money(gross(item.invoice))}`}</span></div>`);
  }
  for (const entry of record.related) parts.push(stat("file", escapeHtml(entry.number || "-"), relationLabel[entry.relation] || entry.relation, `data-related="${escapeAttr(entry.id)}"`));
  if (record.origin) parts.push(`<div class="stat" data-icon="file"><b data-keep-language>${escapeHtml(record.origin.label || "-")}</b><span>${record.origin.kind === "time" ? "Aus Zeiteinträgen" : "Aus Angebot"}</span></div>`);
  root.innerHTML = parts.join("");
  for (const button of root.querySelectorAll("[data-related]")) button.addEventListener("click", () => openDetail(button.dataset.related));
  root.querySelector("[data-partner]").addEventListener("click", async () => {
    state.listMode = item.invoice.kind === "credit" ? "credits" : item.direction === "incoming" ? "incoming" : "sales";
    document.getElementById("invoice-filter").value = "";
    document.getElementById("invoice-search").value = partner;
    await openView("list");
  });
}

// ---- The history beside a record: write to the partner, keep notes, plan steps, and see every change.
const fieldLabel = { number: "Nummer", issueDate: "Datum", dueDate: "Fällig", buyer: "Kunde", lines: "Positionen", gross: "Zahlbetrag" };
const feedFilters = [["all", "Alle"], ["message", "Nachrichten"], ["note", "Notizen"], ["change", "Änderungen"]];
let feedFilter = "all";

function feedKind(entry) {
  return entry.action === "note" ? "note" : entry.action === "message" ? "message" : "change";
}
function fieldValue(field, value) {
  if (!value) return "leer";
  if (field === "gross") return money(Number(value));
  if (field === "issueDate" || field === "dueDate") return dateDe(value);
  return value;
}
function eventLabel(action) {
  if (action.startsWith("payment:")) return `Zahlung ${money(Number(action.split(":")[2]))} gebucht`;
  return actionLabel[action] || action;
}
function feedItemHtml(entry) {
  const kind = feedKind(entry);
  const name = entry.user ? entry.user.split("@")[0] : "";
  const meta = `<small>${name ? `<span data-keep-language title="${escapeAttr(entry.user)}">${escapeHtml(name)}</span>` : ""}<time datetime="${escapeAttr(entry.at)}">${clockTime(entry.at)}</time>${entry.proof ? `<code title="Anfang der Prüfsumme dieses Eintrags in der Archivkette">${escapeHtml(entry.proof)}</code>` : ""}</small>`;
  if (kind === "change") {
    const fields = (entry.fields || []).map((change) => `<li><span>${fieldLabel[change.field]}</span> <s data-keep-language>${escapeHtml(tr(fieldValue(change.field, change.from)))}</s> <b data-keep-language>${escapeHtml(tr(fieldValue(change.field, change.to)))}</b></li>`).join("");
    return `<li class="feed-item"><span class="feed-icon" aria-hidden="true"></span><div><p>${escapeHtml(eventLabel(entry.action))}</p>${fields ? `<ul class="feed-fields">${fields}</ul>` : ""}${meta}</div></li>`;
  }
  const pin = kind === "note" && state.role !== "viewer"
    ? `<button type="button" class="pin-btn" data-icon="pin" data-pin="${escapeAttr(entry.at)}" aria-pressed="${Boolean(entry.pinned)}" aria-label="${entry.pinned ? "Notiz lösen" : "Notiz anheften"}" title="${entry.pinned ? "Notiz lösen" : "Notiz anheften"}"></button>` : "";
  return `<li class="feed-item feed-${kind}"><span class="avatar" aria-hidden="true" data-keep-language>${escapeHtml((name || "?").slice(0, 2).toUpperCase())}</span><div>
    <div class="feed-body">${pin}${kind === "message" ? `<p class="feed-to"><span>Nachricht an</span> <span data-keep-language>${escapeHtml(entry.to || "")}</span></p><p><strong data-keep-language>${escapeHtml(entry.subject || "")}</strong></p>` : ""}<p class="feed-text note-text" data-keep-language>${escapeHtml(entry.text || "")}</p></div>${meta}</div></li>`;
}

function renderChatter(item, record) {
  const root = document.getElementById("invoice-history");
  const write = state.role !== "viewer";
  const extra = cloud.chatterActivities?.(item);
  const partner = item.direction === "incoming" ? item.invoice.seller : item.invoice.buyer;
  const to = partner?.email || "";
  const blocked = item.direction === "outgoing" && item.status === "draft" ? "Nachrichten gehen erst nach der Freigabe." : to ? "" : "Auf der Rechnung steht keine E-Mail-Adresse.";
  const canPlan = Boolean(write && cloud.activityForm?.(item, () => {}));
  const filters = extra && canPlan ? [...feedFilters.slice(0, 3), ["activity", "Aktivitäten"], feedFilters[3]] : feedFilters;
  if (!filters.some(([key]) => key === feedFilter)) feedFilter = "all";
  root.innerHTML = `
    <h2 class="sr-only">Verlauf mit Nachweis</h2>
    ${write ? `<div class="chatter-tabs" role="group" aria-label="Neuer Eintrag">
      <button type="button" data-compose="note" data-icon="note">Notiz</button>
      <button type="button" data-compose="message" data-icon="send">Nachricht</button>
      ${canPlan ? `<button type="button" data-compose="activity" data-icon="clock">Aktivität</button>` : ""}
    </div><div id="composer"></div>` : ""}
    <div id="feed-planned">${extra?.planned ?? ""}</div>
    <div class="feed-filter" role="group" aria-label="Verlauf filtern">${filters.map(([key, label]) => `<button type="button" data-feed="${key}" aria-pressed="${key === feedFilter}">${label}</button>`).join("")}</div>
    <div id="feed"></div>`;
  const reload = async (message) => {
    await loadInvoices();
    await openDetail(item.id);
    if (message) setStatus(message);
  };
  if (extra?.planned) cloud.bindPlanned(document.getElementById("feed-planned"), () => reload());

  const drawFeed = () => {
    for (const button of root.querySelectorAll("[data-feed]")) button.setAttribute("aria-pressed", String(button.dataset.feed === feedFilter));
    const rows = [
      ...record.events.map((entry) => ({ at: entry.at, kind: feedKind(entry), pinned: entry.pinned, html: feedItemHtml(entry) })),
      ...(extra?.done ?? []).map((entry) => ({ ...entry, kind: "activity" })),
    ].filter((entry) => feedFilter === "all" || entry.kind === feedFilter).sort((a, b) => b.at.localeCompare(a.at));
    const today = localDay(new Date());
    const yesterday = localDay(new Date(Date.now() - 86400000));
    const pinned = rows.filter((entry) => entry.pinned);
    let html = pinned.length ? `<h3>Angeheftet</h3><ol class="feed">${pinned.map((entry) => entry.html).join("")}</ol>` : "";
    let day = "";
    for (const entry of rows.filter((row) => !row.pinned)) {
      const next = localDay(new Date(entry.at));
      if (next !== day) {
        html += `${day ? "</ol>" : ""}<h3>${next === today ? "Heute" : next === yesterday ? "Gestern" : dateDe(next)}</h3><ol class="feed">`;
        day = next;
      }
      html += entry.html;
    }
    document.getElementById("feed").innerHTML = html ? `${html}${day ? "</ol>" : ""}` : `<p class="muted">Hier ist noch nichts.</p>`;
    for (const button of root.querySelectorAll("[data-pin]")) button.addEventListener("click", async () => {
      await api(`/invoices/${item.id}/notes/pin`, { method: "POST", body: { at: button.dataset.pin, pinned: button.getAttribute("aria-pressed") !== "true" } });
      await reload();
    });
  };
  for (const button of root.querySelectorAll("[data-feed]")) button.addEventListener("click", () => { feedFilter = button.dataset.feed; drawFeed(); });
  drawFeed();
  if (!write) return;

  const compose = (kind) => {
    for (const button of root.querySelectorAll("[data-compose]")) button.setAttribute("aria-pressed", String(button.dataset.compose === kind));
    const box = document.getElementById("composer");
    box.innerHTML = "";
    if (kind === "activity") return box.append(cloud.activityForm(item, () => reload()));
    const form = document.createElement("form");
    form.className = `composer composer-${kind}`;
    form.id = `${kind}-form`;
    if (kind === "note") {
      form.innerHTML = `<label class="sr-only" for="note-text">Interne Notiz</label><textarea id="note-text" name="text" maxlength="2000" rows="2" required placeholder="Notiz für das Team"></textarea>
        <div class="composer-foot"><span class="muted">Nur intern, wird nie versendet.</span><button class="primary small" type="submit">Notiz speichern</button></div>`;
    } else if (blocked) {
      form.innerHTML = `<p class="muted">${blocked}</p>`;
    } else {
      form.innerHTML = `<p class="feed-to"><span>An</span> <strong data-keep-language>${escapeHtml(to)}</strong></p>
        <label>Betreff <input name="subject" maxlength="200" required value="${escapeAttr(`${tr("Rechnung")} ${item.invoice.number || ""}`.trim())}" /></label>
        <label class="sr-only" for="message-text">Nachricht</label><textarea id="message-text" name="text" maxlength="5000" rows="5" required placeholder="Nachricht schreiben"></textarea>
        <div class="composer-foot"><span class="muted">Geht per E-Mail raus und wird archiviert.</span><button class="primary small" data-icon="send" type="submit">Nachricht senden</button></div>`;
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        if (kind === "note") await api(`/invoices/${item.id}/notes`, { method: "POST", body: { text: form.text.value } });
        else await api(`/invoices/${item.id}/messages`, { method: "POST", body: { subject: form.subject.value, text: form.text.value } });
        await reload(kind === "note" ? "Notiz gespeichert." : "Nachricht gesendet.");
      } catch {
        // The reason is on the screen already. The text stays, so nothing has to be typed twice.
        submit.disabled = false;
      }
    });
    form.addEventListener("keydown", (event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); form.requestSubmit(); } });
    box.append(form);
  };
  for (const button of root.querySelectorAll("[data-compose]")) button.addEventListener("click", () => {
    compose(button.dataset.compose);
    document.querySelector("#composer textarea, #composer input[name=text]")?.focus();
  });
  compose("note");
}

// ---- Lists in groups, each with its count and total. A click on the heading folds the group.
const closedGroups = new Set();
function groupedRows(rows, columns, rowOf) {
  const by = document.getElementById("invoice-group").value;
  if (!by) return rows.map(rowOf).join("");
  const keyOf = (item) => by === "party" ? partyName(item) || "-" : by === "status" ? statusLabel[item.status] || item.status : String(item.invoice.issueDate || "").slice(0, 7);
  const groups = new Map();
  for (const item of rows) groups.set(keyOf(item), [...(groups.get(keyOf(item)) || []), item]);
  return [...groups].map(([key, items]) => {
    const id = `${by}|${key}`;
    const open = !closedGroups.has(id);
    const label = by === "month" && key ? `${key.slice(5)}/${key.slice(0, 4)}` : key || "Ohne Datum";
    return `<tr class="group-row"><td colspan="${columns}"><button type="button" data-group-key="${escapeAttr(id)}" aria-expanded="${open}"><span ${by === "party" ? "data-keep-language" : ""}>${escapeHtml(label)}</span> <span class="col-count">${items.length}</span><b>${money(items.reduce((sum, item) => sum + gross(item.invoice), 0))}</b></button></td></tr>${open ? items.map(rowOf).join("") : ""}`;
  }).join("");
}
function bindGroups() {
  for (const button of document.querySelectorAll("[data-group-key]")) button.addEventListener("click", () => {
    const key = button.dataset.groupKey;
    if (!closedGroups.delete(key)) closedGroups.add(key);
    renderInvoiceTable();
    document.querySelector(`[data-group-key="${CSS.escape(key)}"]`)?.focus();
  });
}

// ---- Menu on the left: counts on the entries, and a narrow form with icons only.
function setNavCount(view, count) {
  for (const button of document.querySelectorAll(`.nav [data-view="${view}"]`)) {
    let mark = button.querySelector(".nav-count");
    if (!mark) {
      mark = document.createElement("b");
      mark.className = "nav-count";
      button.append(mark);
    }
    mark.textContent = count || "";
    mark.classList.toggle("hidden", !count);
  }
}
function navLabel(button) {
  return button.firstChild?.nodeValue?.trim() || "";
}
function setRail(on) {
  document.getElementById("app").classList.toggle("rail", on);
  document.getElementById("rail-toggle").setAttribute("aria-pressed", String(on));
  for (const button of document.querySelectorAll(".sidebar button[data-view], #logout, #open-search")) {
    if (on) button.title = navLabel(button);
    else button.removeAttribute("title");
  }
}
document.getElementById("rail-toggle").addEventListener("click", () => {
  const on = !document.getElementById("app").classList.contains("rail");
  setRail(on);
  try { localStorage.setItem("rail", on ? "1" : ""); } catch { /* lasts for this page only */ }
});
try { if (localStorage.getItem("rail")) setRail(true); } catch { /* the wide menu */ }

// ---- New records from anywhere
async function startNew(view) {
  await openView(view);
  if (view === "customers" || view === "products") {
    const form = document.getElementById(view === "customers" ? "customer-form" : "product-form");
    form.reset();
    form.id.value = "";
    form.name.focus();
  } else if (view === "quotes") document.getElementById("new-quote")?.click();
}
for (const button of document.querySelectorAll("[data-new]")) button.addEventListener("click", () => {
  button.closest("details").open = false;
  startNew(button.dataset.new);
});

// ---- Search that also opens pages and starts work. Arrow keys choose, Enter opens.
let searchHits = [];
let searchAt = 0;
function openSearch() {
  const dialog = document.getElementById("search-dialog");
  if (dialog.open) return;
  document.getElementById("global-search").value = "";
  renderSearch();
  dialog.showModal();
  document.getElementById("global-search").focus();
}
function findHits(query) {
  const fits = (label) => !query || label.toLowerCase().includes(query);
  const write = state.role === "owner" || state.role === "creator";
  const actions = write ? [["Neue Rechnung", () => openCreate()], ...(state.modules.quotes === false ? [] : [["Neues Angebot", () => startNew("quotes")]]), ["Neuer Kontakt", () => startNew("customers")], ["Neues Produkt", () => startNew("products")], ["Rechnung hochladen", () => openView("receive")]] : [];
  const pages = [...document.querySelectorAll(".sidebar button[data-view]")].filter((button) => !button.closest(".feature-off") && !button.classList.contains("hidden"));
  const out = [];
  const add = (group, icon, label, run, own) => out.push({ group, icon, label, run, own });
  if (query) {
    for (const item of state.invoices) {
      const label = `${item.invoice.number || tr("Ohne Nummer")} · ${partyName(item)} · ${money(gross(item.invoice))}`;
      if (fits(label)) add("Belege", "file", label, () => openDetail(item.id), true);
      if (out.length >= 7) break;
    }
    for (const customer of state.customers.filter((entry) => fits(entry.name)).slice(0, 5)) add("Kontakte", "users", customer.name, async () => { await openView("customers"); document.querySelector(`[data-customer="${customer.id}"]`)?.click(); }, true);
    for (const product of state.products.filter((entry) => fits(entry.name)).slice(0, 4)) add("Produkte", "package", product.name, () => openView("products"), true);
  }
  for (const [label, run] of actions) if (fits(tr(label))) add("Aktionen", "plus", label, run);
  for (const button of pages) if (fits(navLabel(button))) add("Seiten", "right", navLabel(button), () => button.click());
  return out;
}
function renderSearch() {
  const input = document.getElementById("global-search");
  searchHits = findHits(input.value.trim().toLowerCase());
  searchAt = 0;
  let group = "";
  document.getElementById("search-results").innerHTML = searchHits.map((hit, index) => {
    const head = hit.group !== group ? `<p class="search-group" role="presentation">${(group = hit.group)}</p>` : "";
    return `${head}<div class="search-hit" role="option" id="hit-${index}" data-hit="${index}" data-icon="${hit.icon}" aria-selected="${index === 0}"><span ${hit.own ? "data-keep-language" : ""}>${escapeHtml(hit.label)}</span></div>`;
  }).join("") || `<p class="muted">Kein Treffer.</p>`;
  if (searchHits.length) input.setAttribute("aria-activedescendant", "hit-0");
  else input.removeAttribute("aria-activedescendant");
}
async function runHit(index) {
  const hit = searchHits[index];
  if (!hit) return;
  document.getElementById("search-dialog").close();
  await hit.run();
}
document.getElementById("search-results").addEventListener("click", (event) => {
  const row = event.target.closest("[data-hit]");
  if (row) runHit(Number(row.dataset.hit));
});
document.getElementById("global-search").addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); return void runHit(searchAt); }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  if (!searchHits.length) return;
  searchAt = (searchAt + (event.key === "ArrowDown" ? 1 : -1) + searchHits.length) % searchHits.length;
  for (const row of document.querySelectorAll("[data-hit]")) row.setAttribute("aria-selected", String(Number(row.dataset.hit) === searchAt));
  document.getElementById("global-search").setAttribute("aria-activedescendant", `hit-${searchAt}`);
  document.getElementById(`hit-${searchAt}`).scrollIntoView({ block: "nearest" });
});

// ---- Keys: Alt C new invoice, Alt P and Alt N page through records, / searches the open list.
document.addEventListener("keydown", (event) => {
  if (!document.getElementById("app").classList.contains("open") || document.querySelector("dialog[open]")) return;
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.getModifierState("AltGraph")) {
    if (event.code === "KeyC" && !document.getElementById("create-group").classList.contains("hidden")) { event.preventDefault(); openCreate(); }
    if ((event.code === "KeyP" || event.code === "KeyN") && state.view === "detail") {
      event.preventDefault();
      const { before, after } = pagerNeighbours(state.detailId);
      const next = event.code === "KeyP" ? before : after;
      if (next) openDetail(next);
    }
    return;
  }
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.target.closest?.("input, textarea, select, [contenteditable]")) return;
  const field = document.querySelector(`#view-${state.view} input[id$="-search"]`);
  if (field) { event.preventDefault(); field.focus(); }
});

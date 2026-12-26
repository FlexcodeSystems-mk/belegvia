const state = {
  token: localStorage.getItem("token") || "",
  view: "dashboard",
  invoices: [],
  customers: [],
  products: [],
  company: null,
  editingId: "",
  role: "",
  setup: null,
  quoteMode: false,
  invoiceFilter: "",
  customFields: [],
  modules: { quotes: true, recurring: true, reminders: true, peppol: true },
  edition: { name: "enterprise", features: [] },
  savedViews: [],
  listMode: "sales",
  listColumns: ["date", "due", "party", "direction", "status", "gross"],
  deals: [],
  activities: [],
  selectedCustomerId: "",
  // "de" or "en". The words are swapped by i18n.js; numbers, dates and server texts are chosen here.
  lang: window.KB?.lang === "en" ? "en" : "de",
};
const tr = (text) => (window.KB ? window.KB.t(text) : text);

// The paid screens of the hosted edition add their functions here. In the free edition it stays empty,
// so every call through it is written as cloud.name?.().
const cloud = {};

const titles = {
  dashboard: ["Übersicht", "Umsatz, offene Beträge, Pipeline und die nächsten Schritte."],
  setup: ["Einrichtung", "Firmendaten, bevor die erste Rechnung hinausgeht."],
  list: ["Rechnungen", "Suchen, filtern und eine Ansicht speichern."],
  detail: ["Rechnung", "Prüfen, freigeben, senden oder herunterladen."],
  create: ["Neue Rechnung", "Entwurf speichern und danach freigeben."],
  quotes: ["Angebote", "Angebote speichern und in eine Rechnung übernehmen."],
  recurring: ["Wiederkehrend", "Regelmäßige Rechnungen als Entwurf erzeugen."],
  reminders: ["Mahnungen", "Überfällige Ausgangsrechnungen mahnen."],
  customers: ["Kontakte", "Kunden, Interessenten und Lieferanten."],
  pipeline: ["Pipeline", "Chancen vom ersten Kontakt bis zum Abschluss."],
  tasks: ["Aufgaben", "Offene Wiedervorlagen und Termine."],
  products: ["Produkte", "Leistungen und Preise für neue Rechnungspositionen."],
  receive: ["Hochladen", "XML, PDF, Foto und E-Mail einlesen. Felder bestätigt eine Person."],
  inbox: ["Eingang", "Was auf Prüfung, Freigabe und Zahlung wartet."],
  time: ["Zeiten", "Stunden erfassen und später abrechnen."],
  orders: ["Bestellungen", "Bestellungen erfassen und mit Rechnungen vergleichen."],
  pricelists: ["Preislisten", "Feste Preise und Rabatte für Kundengruppen."],
  reports: ["Umsatz", "Umsatz nach Monat, Kunde, Leistung und Steuer."],
  pay: ["Zahlungen", "Firmenkonto, SEPA und Kontoauszüge."],
  archive: ["Archiv", "Hash-Kette prüfen und Buchungsdaten exportieren."],
  settings: ["Einstellungen", "Firma, Benutzer, Tarif und Schnittstellen."],
  fields: ["Felder", "Eigene Angaben für Rechnungen, Kontakte und Produkte."],
};

const statusLabel = {
  draft: "Entwurf",
  needs_confirmation: "Prüfung",
  approved: "Freigegeben",
  sent: "Gesendet",
  received: "Empfangen",
  partial: "Teilbezahlt",
  paid: "Bezahlt",
  rejected: "Zurückgewiesen",
};

// 2026-12-22 is shown as 22.12.2026.
function dateDe(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (match && state.lang === "en") return `${Number(match[3])} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(match[2]) - 1]} ${match[1]}`;
  return match ? `${match[3]}.${match[2]}.${match[1]}` : (iso || "");
}

const actionLabel = {
  saved: "Gespeichert",
  approved: "Freigegeben",
  sent: "Gesendet",
  received: "Empfangen",
  paid: "Bezahlt",
  payment: "Zahlung gebucht",
  confirmed: "Geprüft",
  reminded: "Gemahnt",
  original: "Originaldatei abgelegt",
  rejected: "Zurückgewiesen",
  "second-check": "Zweitprüfung",
  "approval-requested": "Freigabe angefordert",
  note: "Notiz",
};
const stepLabel = { draft: "Entwurf", approved: "Freigegeben", sent: "Gesendet", paid: "Bezahlt", received: "Empfangen" };
const classLabel = { format: "Formatfehler", content: "Inhaltsfehler", rule: "Geschäftsregelfehler" };
const relationLabel = { original: "Ursprungsrechnung", "follow-up": "Folgebeleg", partial: "Abschlagsrechnung", final: "Schlussrechnung" };
const kindLabel = { invoice: "Rechnung", credit: "Gutschrift", correction: "Korrektur", partial: "Abschlagsrechnung" };

// The result of all checks as one box: verdict, consequence, then each finding with its kind and the way to repair it.
// On a phone the main action comes first and full width, the downloads fold under one button.
function groupActionsForPhone(actions) {
  if (!window.matchMedia("(max-width: 720px)").matches || actions.querySelector(".more-actions")) return;
  const secondary = [...actions.querySelectorAll("button.ghost")];
  if (secondary.length < 4) return;
  const box = document.createElement("details");
  box.className = "more-actions";
  box.innerHTML = `<summary>Mehr: Dateien und weitere Schritte</summary><div class="top-actions"></div>`;
  for (const button of secondary) box.lastElementChild.append(button);
  actions.append(box);
  actions.classList.add("phone-actions");
}

function assessmentHtml(result, options = {}) {
  const en = state.lang === "en";
  const tone = result.verdict === "ok" || result.verdict === "warnings" ? "ok" : result.verdict === "rule" ? "warn" : "bad";
  const findings = result.findings || [];
  const row = (finding) => `<li class="finding ${finding.severity === "warning" ? "note" : finding.errorClass}">
      <span class="finding-kind">${finding.severity === "warning" ? "Hinweis" : classLabel[finding.errorClass]}${finding.mandatory ? ` · § 14 Abs. 4 ${escapeHtml(finding.mandatory)} UStG` : ""} · ${escapeHtml(finding.id)}</span>
      <span class="finding-text">${escapeHtml(en ? finding.en : finding.de)}</span>
      ${finding.severity === "error" && finding.fixDe ? `<span class="finding-fix">Abhilfe: ${escapeHtml(en ? finding.fixEn : finding.fixDe)}</span>` : ""}
      ${options.actions ? options.actions(finding) : ""}
    </li>`;
  return `<div class="verdict ${tone}" role="status">
      <span class="verdict-light" aria-hidden="true"></span>
      <div><strong>${escapeHtml(en ? result.en : result.de)}</strong><p>${escapeHtml(en ? result.consequenceEn : result.consequenceDe)}</p></div>
    </div>
    ${findings.length ? `<ul class="finding-list">${findings.map(row).join("")}</ul>` : ""}`;
}

fetch("/public/check/status").then((response) => response.json()).then((status) => {
  if (status.enabled) document.getElementById("public-check-link")?.classList.remove("hidden");
}).catch(() => {});

fetch("/legal/en16931").then((response) => response.json()).then((body) => {
  document.getElementById("notice").textContent = body.notice;
  document.getElementById("settings-notice").textContent = body.notice;
});

document.getElementById("tab-login").addEventListener("click", () => showAuth("login"));
document.getElementById("tab-register").addEventListener("click", () => showAuth("register"));

document.getElementById("register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await enter("/tenants", Object.fromEntries(new FormData(event.target)));
});

document.getElementById("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  if (!data.totp) delete data.totp;
  await enter("/login", data);
});

document.getElementById("show-reset").addEventListener("click", () => {
  document.getElementById("login-form").classList.add("hidden");
  document.getElementById("reset-form").classList.remove("hidden");
});

document.getElementById("reset-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await api("/password/reset-request", { method: "POST", body: Object.fromEntries(new FormData(event.target)), auth: false });
  setStatus("Wenn die E-Mail bekannt ist, wurde ein Link zum Zurücksetzen gesendet.");
});

document.getElementById("invite-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await enter("/invites/accept", Object.fromEntries(new FormData(event.target)));
});

document.getElementById("logout").addEventListener("click", async () => {
  try { await api("/logout", { method: "POST", body: {} }); } catch {}
  localStorage.removeItem("token");
  location.reload();
});

document.getElementById("menu-btn").addEventListener("click", () => {
  document.getElementById("app").classList.toggle("menu-open");
});

document.getElementById("quick-create").addEventListener("click", () => openCreate());
document.getElementById("open-setup-settings").addEventListener("click", () => openView("settings"));
document.getElementById("new-quote").addEventListener("click", () => openCreate(null, true));
document.getElementById("revoke-sessions").addEventListener("click", async () => {
  await api("/sessions/revoke-others", { method: "POST", body: {} });
  setStatus("Andere Sitzungen wurden beendet.");
  await loadSessions();
});
for (const button of document.querySelectorAll("#settings-tabs button")) {
  button.addEventListener("click", () => showSettingsTab(button.dataset.settings));
}
document.getElementById("logo-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = event.target.logo.files[0];
  if (!file) return setStatus("Bitte ein Logo wählen.", true);
  const logo = await readFile(file);
  await api("/company/logo", { method: "POST", body: { logo } });
  setStatus("Logo gespeichert.");
});
const dropzone = document.getElementById("dropzone");
dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropzone.classList.add("drag");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag"));
dropzone.addEventListener("drop", async (event) => {
  event.preventDefault();
  dropzone.classList.remove("drag");
  const file = event.dataTransfer.files[0];
  if (!file) return;
  const body = new FormData();
  body.append("file", file);
  const result = await api("/receive/upload", { method: "POST", body, raw: true });
  await loadInvoices();
  cloud.renderReceiveInbox?.();
  if (result.pending) openConfirm(result.pending, result.read?.note);
  else setStatus("Rechnung empfangen.");
});

for (const button of document.querySelectorAll("[data-view]")) {
  button.addEventListener("click", async () => {
    if (button.dataset.list && button.dataset.list !== state.listMode) {
      state.listMode = button.dataset.list;
      state.invoiceFilter = "";
      const filter = document.getElementById("invoice-filter");
      const search = document.getElementById("invoice-search");
      if (filter) filter.value = "";
      if (search) search.value = "";
    } else if (button.dataset.list) {
      state.listMode = button.dataset.list;
    }
    if (button.dataset.view === "create") await openCreate();
    else await openView(button.dataset.view);
  });
}
for (const button of document.querySelectorAll(".nav-group")) {
  button.addEventListener("click", () => {
    document.querySelector(`[data-group-panel="${button.dataset.group}"]`)?.classList.toggle("collapsed");
  });
}
document.getElementById("open-search").addEventListener("click", openSearch);
document.getElementById("global-search").addEventListener("input", renderSearch);
document.getElementById("toggle-columns").addEventListener("click", () => {
  document.getElementById("column-picks").classList.toggle("hidden");
});
document.getElementById("invoice-sort").addEventListener("change", renderInvoiceTable);
for (const box of document.querySelectorAll("[data-column]")) {
  box.addEventListener("change", () => {
    state.listColumns = [...document.querySelectorAll("[data-column]:checked")].map((item) => item.dataset.column);
    renderInvoiceTable();
  });
}
document.getElementById("module-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  state.modules = await api("/company/modules", {
    method: "POST",
    body: {
      quotes: form.quotes.checked,
      recurring: form.recurring?.checked ?? false,
      reminders: form.reminders?.checked ?? false,
      peppol: form.peppol?.checked ?? false,
    },
  });
  applyModules();
  setStatus("Module gespeichert.");
});
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    openSearch();
  }
});

document.getElementById("invoice-search").addEventListener("input", renderInvoiceTable);
document.getElementById("contact-search").addEventListener("input", renderCustomers);
document.getElementById("product-search").addEventListener("input", renderProducts);
document.getElementById("invoice-filter").addEventListener("change", () => {
  state.invoiceFilter = "";
  cloud.renderViewTabs?.();
  renderInvoiceTable();
});

document.getElementById("quote-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  await api("/quotes", { method: "POST", body: partyFromCompany(data.buyerName, data.lineName, data.netPrice) });
  event.target.reset();
  setStatus("Angebot gespeichert.");
  await loadQuotes();
});

document.getElementById("invite-user-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const invite = await api("/users/invite", { method: "POST", body: Object.fromEntries(new FormData(event.target)) });
  document.getElementById("invite-result").textContent = `${location.origin}/?invite=${invite.token}`;
});

document.getElementById("start-totp").addEventListener("click", async () => {
  const started = await api("/security/totp/start", { method: "POST", body: {} });
  document.getElementById("totp-result").textContent = started.uri;
});

document.getElementById("totp-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await api("/security/totp/confirm", { method: "POST", body: Object.fromEntries(new FormData(event.target)) });
  setStatus("Zweiter Faktor ist aktiv.");
});

document.getElementById("retention-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const years = Number(new FormData(event.target).get("years") || 10);
  await api("/company/retention", { method: "POST", body: { years } });
  setStatus("Aufbewahrung gespeichert.");
});

document.getElementById("download-backup").addEventListener("click", async () => {
  const backup = await api("/backup");
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "firmensicherung.json";
  link.click();
});

document.getElementById("customer-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  if (!data.id) delete data.id;
  data.custom = cloud.customValues?.(event.target, "contact");
  if (data.creditLimit === "") delete data.creditLimit;
  if (data.paymentDays === "") delete data.paymentDays;
  if (data.profile === "") delete data.profile;
  if (data.priceListId === "") delete data.priceListId;
  await api("/customers", { method: "POST", body: data });
  event.target.reset();
  event.target.country.value = "DE";
  setStatus("Kontakt gespeichert.");
  await loadCustomers();
});

document.getElementById("delete-contact").addEventListener("click", async () => {
  const id = document.getElementById("customer-form").id.value;
  if (!id) return setStatus("Bitte zuerst einen Kontakt wählen.", true);
  if (!confirm(tr("Diesen Kontakt entfernen?"))) return;
  await api(`/customers/${id}`, { method: "DELETE" });
  document.getElementById("customer-form").reset();
  document.getElementById("customer-form").country.value = "DE";
  setStatus("Kontakt entfernt.");
  await loadCustomers();
});

document.getElementById("delete-product").addEventListener("click", async () => {
  const id = document.getElementById("product-form").id.value;
  if (!id) return setStatus("Bitte zuerst ein Produkt wählen.", true);
  if (!confirm(tr("Dieses Produkt entfernen?"))) return;
  await api(`/products/${id}`, { method: "DELETE" });
  document.getElementById("product-form").reset();
  document.getElementById("product-form").unit.value = "C62";
  document.getElementById("product-form").vatCategory.value = "S";
  document.getElementById("product-form").vatRate.value = "19";
  setStatus("Produkt entfernt.");
  await loadProducts();
});

document.getElementById("product-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  if (!data.id) delete data.id;
  data.netPrice = Number(data.netPrice || 0);
  data.vatRate = Number(data.vatRate || 0);
  data.custom = cloud.customValues?.(event.target, "product");
  await api("/products", { method: "POST", body: data });
  event.target.reset();
  event.target.unit.value = "C62";
  event.target.vatRate.value = "19";
  setStatus("Produkt gespeichert.");
  await loadProducts();
});

document.getElementById("upload-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = new FormData();
  body.append("file", event.target.file.files[0]);
  await afterReceive(await api("/receive/upload", { method: "POST", body, raw: true }));
});

document.getElementById("camera-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const body = new FormData();
  body.append("file", file);
  setStatus("Foto wird hochgeladen.");
  await afterReceive(await api("/receive/upload", { method: "POST", body, raw: true }));
  event.target.value = "";
});

document.getElementById("email-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await afterReceive(await api("/receive/email", { method: "POST", body: { raw: event.target.raw.value } }));
});

document.getElementById("bank-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await api("/company/bank", { method: "POST", body: Object.fromEntries(new FormData(event.target)) });
  setStatus("Bankdaten gespeichert.");
  await loadCompany();
});

document.getElementById("verify-archive").addEventListener("click", async () => {
  document.getElementById("archive-result").textContent = JSON.stringify(await api("/archive/verify"), null, 2);
});
document.getElementById("export-archive").addEventListener("click", async () => {
  document.getElementById("archive-result").textContent = JSON.stringify(await api("/archive/export"), null, 2);
});
document.getElementById("csv-export").addEventListener("click", () => download("/export/csv"));

// Import of contacts and products from a CSV file: first a preview, then the user confirms.
for (const kind of ["contacts", "products"]) {
  const input = document.getElementById(`import-${kind}-file`);
  document.getElementById(`import-${kind}`).addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    const csv = await file.text();
    const preview = await api(`/import/${kind}`, { method: "POST", body: { csv, dryRun: true } });
    const label = kind === "contacts" ? "Kontakte" : "Produkte";
    document.getElementById("import-title").textContent = `${label} importieren`;
    document.getElementById("import-summary").innerHTML = `
      <p><strong>${preview.rows}</strong> Zeilen gelesen: <strong>${preview.created}</strong> neu, <strong>${preview.updated}</strong> werden aktualisiert, <strong>${preview.skipped.length}</strong> übersprungen.</p>
      ${preview.source ? `<p class="muted">Die Datei sieht nach einem Export aus <strong>${{ odoo: "Odoo", sevdesk: "sevdesk", lexware: "Lexware", datev: "DATEV" }[preview.source]}</strong> aus.</p>` : ""}
      <p class="muted">Erkannte Spalten: ${Object.values(preview.columns).map(escapeHtml).join(", ") || "keine"}.${preview.unused.length ? ` Nicht verwendet: ${preview.unused.map(escapeHtml).join(", ")}.` : ""}</p>
      ${preview.skipped.length ? `<ul class="muted">${preview.skipped.slice(0, 8).map((item) => `<li>Zeile ${item.line}: ${escapeHtml(item.reason)}</li>`).join("")}${preview.skipped.length > 8 ? `<li>und ${preview.skipped.length - 8} weitere</li>` : ""}</ul>` : ""}`;
    document.getElementById("import-confirm").disabled = preview.created + preview.updated === 0;
    const dialog = document.getElementById("import-dialog");
    dialog.showModal();
    const go = await new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "save"), { once: true }));
    if (!go) return;
    const done = await api(`/import/${kind}`, { method: "POST", body: { csv } });
    if (kind === "contacts") { await loadCustomers(); renderCustomers(); } else { await loadProducts(); renderProducts(); }
    setStatus(`${label}: ${done.created} neu, ${done.updated} aktualisiert.`);
  });
}

document.getElementById("validator-check").addEventListener("click", async () => {
  const status = await api("/validator/status?check=1");
  document.getElementById("validator-result").textContent = status.latest == null
    ? "Der Herausgeber war nicht erreichbar. Bitte später noch einmal versuchen."
    : status.updateAvailable
      ? `Es gibt neuere Regeln vom ${dateDe(status.latest)}. Bitte die Version in validator-versions.json anheben und die Prüfsoftware neu einrichten.`
      : "Die eingerichteten Regeln sind aktuell.";
});

document.getElementById("csv-import").addEventListener("submit", async (event) => {
  event.preventDefault();
  const result = await api("/import/csv", { method: "POST", body: { csv: event.target.csv.value } });
  document.getElementById("export-result").textContent = `${result.length} Rechnungen übernommen.`;
  await loadInvoices();
});

document.getElementById("profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  const iban = data.iban;
  const bic = data.bic;
  delete data.iban;
  delete data.bic;
  await api("/company/profile", { method: "POST", body: data });
  if (iban) await api("/company/bank", { method: "POST", body: { iban, bic } });
  setStatus("Firmendaten gespeichert.");
  await loadCompany();
});

document.getElementById("check-vat").addEventListener("click", async () => {
  const result = await api("/checks/vat", { method: "POST", body: { value: document.getElementById("profile-form").vatId.value } });
  document.getElementById("vat-result").textContent = result.source === "vies" && result.ok
    ? `${result.vatId} ist gültig${result.name ? ` (${result.name})` : ""}.`
    : germanError(result.reason || "Die USt-IdNr. konnte nicht bestätigt werden.");
});

document.getElementById("user-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await api("/users", { method: "POST", body: Object.fromEntries(new FormData(event.target)) });
  event.target.reset();
  setStatus("Benutzer angelegt.");
  await loadUsers();
});

// A link from the password mail opens the app with ?reset=<code>.
(async () => {
  const resetToken = new URLSearchParams(location.search).get("reset");
  if (!resetToken) return;
  history.replaceState(null, "", location.pathname);
  const password = window.prompt("Neues Passwort (mindestens 8 Zeichen)");
  if (!password) return;
  try {
    await api("/password/reset", { method: "POST", body: { token: resetToken, password }, auth: false });
    setStatus("Passwort geändert. Bitte anmelden.");
  } catch (error) {
    setStatus(germanError(error.message || "Der Link ist ungültig oder abgelaufen."));
  }
})();

// A link from the confirmation mail opens the app with ?confirm=<code>.
const confirmToken = new URLSearchParams(location.search).get("confirm");
if (confirmToken) {
  history.replaceState(null, "", location.pathname);
  fetch("/email/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: confirmToken }) })
    .then((response) => {
      state.confirmMessage = response.ok ? "E-Mail-Adresse bestätigt. Vielen Dank." : "Der Bestätigungslink ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an.";
      state.confirmFailed = !response.ok;
      if (!state.token) setLoginNote(state.confirmMessage);
      else if (response.ok) { state.emailPending = false; renderNoticeBar(); setStatus(state.confirmMessage); }
    });
}

function setLoginNote(text) {
  const form = document.getElementById("login-form");
  let note = document.getElementById("login-note");
  if (!note) {
    note = document.createElement("p");
    note.id = "login-note";
    note.className = "status";
    note.setAttribute("role", "status");
    form.prepend(note);
  }
  note.textContent = text;
}

// Shown until the address from the sign-up is confirmed.
function renderNoticeBar() {
  const bar = document.getElementById("notice-bar");
  bar.innerHTML = "";
  if (!state.emailPending) return;
  const box = document.createElement("div");
  box.className = "notice-box warning";
  const text = document.createElement("span");
  text.textContent = "Bitte bestätigen Sie Ihre E-Mail-Adresse über den Link in unserer Mail. Bis dahin können Sie keine Rechnungen versenden und niemanden einladen.";
  box.append(text);
  addButton(box, "Mail noch einmal senden", "ghost", async () => {
    const result = await api("/email/confirm/resend", { method: "POST", body: {} });
    setStatus(result.mailed ? "Die Mail ist unterwegs." : "Die Mail konnte nicht gesendet werden. Bitte später noch einmal versuchen.", !result.mailed);
  });
  bar.append(box);
}

const inviteToken = new URLSearchParams(location.search).get("invite");
if (inviteToken) {
  document.getElementById("login-form").classList.add("hidden");
  document.getElementById("invite-form").classList.remove("hidden");
  document.getElementById("invite-form").token.value = inviteToken;
}
// The website sends visitors here with ?signup=1 (and the address they typed as &email=).
const entry = new URLSearchParams(location.search);
fetch("/signup-status").then((response) => response.json()).then((status) => {
  if (!status.open) {
    document.getElementById("tab-register").classList.add("hidden");
    return;
  }
  if (status.setupToken) {
    // A self-hosted server with SETUP_TOKEN: the first company needs the code the operator set.
    document.getElementById("setup-token-field").classList.remove("hidden");
    document.getElementById("register-form").setupToken.required = true;
  }
  if (status.trialDays) document.getElementById("trial-note").textContent = `${status.trialDays} Tage kostenlos testen. Keine Zahlungsdaten nötig.`;
  if ((entry.has("signup") || location.hash === "#signup") && !state.token) {
    showAuth("register");
    const email = entry.get("email");
    if (email && /^[^\s@]+@[^\s@]+$/.test(email)) document.getElementById("register-form").email.value = email.slice(0, 200);
    const form = document.getElementById("register-form");
    form.closest(".auth-card")?.scrollIntoView({ block: "start" });
    form.name.focus({ preventScroll: true });
  }
});
setupInstallBanner();
for (const select of document.querySelectorAll(".lang-select")) {
  select.value = state.lang;
  select.addEventListener("change", () => window.KB?.setLanguage(select.value));
}
if (state.token) startApp();

// The offer to install the app: one tap where the browser supports it, a short hint on iPhone and iPad.
function setupInstallBanner() {
  const banner = document.getElementById("install-banner");
  if (!banner) return;
  const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const dismissed = Number(localStorage.getItem("install-dismissed") || 0) > Date.now() - 14 * 24 * 60 * 60 * 1000;
  if (standalone || dismissed) return;
  const yes = document.getElementById("install-yes");
  const hide = () => banner.classList.add("hidden");
  document.getElementById("install-no").addEventListener("click", () => {
    localStorage.setItem("install-dismissed", String(Date.now()));
    hide();
  });
  let deferred = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event;
    banner.classList.remove("hidden");
  });
  yes.addEventListener("click", async () => {
    if (!deferred) return hide();
    deferred.prompt();
    await deferred.userChoice.catch(() => undefined);
    deferred = null;
    hide();
  });
  window.addEventListener("appinstalled", hide);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios && /safari/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent)) {
    document.getElementById("install-text").textContent = "Als App nutzen: unten auf Teilen tippen, dann \u201EZum Home-Bildschirm\u201C.";
    yes.classList.add("hidden");
    banner.classList.remove("hidden");
  }
}

function showAuth(which) {
  document.getElementById("login-form").classList.toggle("hidden", which !== "login");
  document.getElementById("register-form").classList.toggle("hidden", which !== "register");
  document.getElementById("tab-login").classList.toggle("active", which === "login");
  document.getElementById("tab-register").classList.toggle("active", which === "register");
  document.getElementById("show-reset").closest("p")?.classList.toggle("hidden", which === "register");
}

async function enter(url, data) {
  let result;
  try {
    result = await api(url, { method: "POST", body: data, auth: false });
  } catch (error) {
    // The address already has an account: take the visitor to the sign-in form with it filled in.
    if (url === "/tenants" && error.message === "This email is already in use.") {
      showAuth("login");
      const form = document.getElementById("login-form");
      form.email.value = data.email;
      form.password.focus();
    }
    throw error;
  }
  state.token = result.token;
  state.role = result.role;
  localStorage.setItem("token", result.token);
  await startApp();
}

// Paid features that the server does not have are hidden, and reading them gives an empty answer.
const paidDefaults = {
  "/custom-fields": [], "/saved-views": [], "/deals": [], "/activities": [], "/recurring": [], "/reminders": [],
  "/mailbox": [], "/api-keys": [], "/webhooks": [],
  "/dunning-policy": { steps: [] },
  "/billing/checkout-status": { provider: "none", ready: false, renews: false },
  "/peppol/status": { ready: false },
};

function hasFeature(name) {
  return state.edition.name === "enterprise" && state.edition.features.includes(name);
}

function applyEdition() {
  for (const element of document.querySelectorAll("[data-feature]")) {
    element.classList.toggle("feature-off", !hasFeature(element.dataset.feature));
  }
}

async function startApp() {
  document.getElementById("auth").style.display = "none";
  document.getElementById("app").classList.add("open");
  state.edition = await api("/edition", { auth: false });
  applyEdition();
  await loadCompany();
  await loadInvoices();
  await loadCustomers();
  await loadProducts();
  state.modules = await api("/company/modules");
  state.validator = await api("/validator/status").catch(() => ({}));
  applyModules();
  await openView(state.setup && !state.setup.ready ? "setup" : "dashboard");
}

async function openView(name) {
  state.view = name;
  setStatus("");
  document.getElementById("app").classList.remove("menu-open");
  for (const section of document.querySelectorAll(".workspace > section")) section.classList.add("hidden");
  document.getElementById(`view-${name}`).classList.remove("hidden");
  for (const button of document.querySelectorAll("[data-view]")) {
    const listMatch = !button.dataset.list || button.dataset.list === state.listMode;
    button.classList.toggle("active", button.dataset.view === name && listMatch);
  }
  const [title, subtitle] = listTitle(name);
  document.getElementById("view-crumb").textContent = crumbFor(name);
  document.getElementById("view-title").textContent = title;
  document.getElementById("view-subtitle").textContent = subtitle;
  if (name === "dashboard") await renderDashboard();
  if (name === "setup") await renderSetup();
  if (name === "list") {
    cloud.renderViewTabs?.();
    renderInvoiceTable();
  }
  if (name === "customers") renderCustomers();
  if (name === "pipeline") cloud.renderPipeline?.();
  if (name === "tasks") cloud.renderTasks?.();
  if (name === "products") renderProducts();
  if (name === "receive") {
    await cloud.loadMailbox?.();
    await showReceiveStatus();
    cloud.renderReceiveInbox?.();
  }
  if (name === "settings") {
    await loadSettings();
    await loadSessions();
  }
  if (name === "archive") await loadArchivePage();
  if (name === "pay") {
    fillBankForm();
    await loadOpenItems();
    await cloud.loadBankLive?.();
  }
  if (name === "quotes") await loadQuotes();
  if (name === "recurring") await cloud.loadRecurring?.();
  if (name === "reminders") await cloud.loadReminders?.();
  if (name === "fields") cloud.renderFields?.();
  if (moreViews[name]) await moreViews[name]();
  for (const button of document.querySelectorAll("[data-bottom]")) button.classList.toggle("active", button.dataset.bottom === name);
  window.scrollTo(0, 0);
  applyRole();
}

// Views that live in more.js register their loader here.
const moreViews = {};

async function loadCompany() {
  const session = await api("/session");
  state.role = session.role;
  state.company = session.company;
  state.setup = session.setup;
  state.emailPending = Boolean(session.emailPending) && !(state.confirmMessage && !state.confirmFailed);
  renderNoticeBar();
  document.getElementById("product-name").textContent = session.company.branding?.productName || "Belegvia";
  document.getElementById("company-name").textContent = session.company.name;
  if (session.company.branding?.color) {
    document.documentElement.style.setProperty("--accent", session.company.branding.color);
  }
}

async function loadInvoices() {
  state.invoices = await api("/invoices");
}

async function loadCustomers() {
  state.customers = await api("/customers");
  renderCustomers();
}

async function loadProducts() {
  state.products = await api("/products");
  renderProducts();
}

function openAmountOf(item) {
  return Math.max(0, gross(item.invoice) - (item.paidAmount || 0));
}

function isOpenMoney(item) {
  return ["approved", "sent", "received", "partial"].includes(item.status) && openAmountOf(item) > 0.009;
}

function daysOverdue(item) {
  if (!item.invoice.dueDate || !isOpenMoney(item)) return 0;
  const due = new Date(`${item.invoice.dueDate}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((today - due) / 86400000));
}

async function renderDashboard() {
  const today = new Date().toISOString().slice(0, 10);
  const week = addDays(today, 7);
  const receivables = state.invoices.filter((item) => item.direction === "outgoing" && isOpenMoney(item));
  const payables = state.invoices.filter((item) => item.direction === "incoming" && isOpenMoney(item));
  const overdue = receivables.filter((item) => daysOverdue(item) > 0);
  const dueSoon = receivables.filter((item) => item.invoice.dueDate && item.invoice.dueDate >= today && item.invoice.dueDate <= week);
  const drafts = state.invoices.filter((item) => item.status === "draft").length;
  const summary = await api("/dashboard");
  document.getElementById("dash-notices").innerHTML = (summary.notices || [])
    .map((notice) => `<div class="notice-box ${notice.level === "warning" ? "warning" : ""}" role="note"><span>${escapeHtml(state.lang === "en" ? notice.en : notice.de)}</span></div>`)
    .join("");
  document.getElementById("kpi-row").innerHTML = [
    ["Forderungen", money(receivables.reduce((sum, item) => sum + openAmountOf(item), 0)), "receivable"],
    ["Umsatz diesen Monat", money(summary.monthRevenue), ""],
    ["Überfällig", money(overdue.reduce((sum, item) => sum + openAmountOf(item), 0)), "overdue"],
    hasFeature("crm") ? ["Offene Pipeline", money(summary.pipelineAmount), "pipeline"] : ["Entwürfe", String(drafts), ""],
  ].map(([label, value, filter]) => `<button class="kpi" data-dash="${filter}" type="button"><span>${label}</span><strong>${value}</strong></button>`).join("");
  const peak = Math.max(1, ...summary.months.map((item) => item.amount));
  document.getElementById("dash-months").innerHTML = summary.months.map((item) => `
    <div class="month-bar">
      <strong>${money(item.amount)}</strong>
      <i style="height:${Math.max(4, Math.round((item.amount / peak) * 96))}px"></i>
      <span>${item.month.slice(5)}</span>
    </div>`).join("");
  document.getElementById("dash-customers").innerHTML = summary.openCustomers.length
    ? summary.openCustomers.map((item) => `<p>${escapeHtml(item.name)} · ${money(item.amount)}</p>`).join("")
    : `<p class="muted">Keine offenen Forderungen.</p>`;
  for (const button of document.querySelectorAll("[data-dash]")) {
    button.addEventListener("click", async () => {
      if (button.dataset.dash === "pipeline") return openView("pipeline");
      if (!button.dataset.dash) return;
      state.invoiceFilter = button.dataset.dash;
      await openView("list");
    });
  }

  const recent = [...state.invoices].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  document.getElementById("dashboard-recent").innerHTML = recent.length
    ? recent.map(rowHtml).join("")
    : `<tr><td colspan="4" class="empty">Noch keine Rechnungen.</td></tr>`;
  bindRows(document.getElementById("dashboard-recent"));

  const review = state.invoices.filter((item) => item.status === "needs_confirmation").length;
  const approved = state.invoices.filter((item) => item.status === "approved").length;
  const setupNote = state.setup && !state.setup.ready
    ? `<button class="ghost todo-link" data-go="setup" type="button">Firmeneinrichtung abschließen</button>`
    : "";
  document.getElementById("dashboard-todo").innerHTML = `
    ${setupNote}
    <button class="ghost todo-link" data-go="draft" type="button">${drafts} Entwürfe warten auf Freigabe.</button>
    <button class="ghost todo-link" data-go="review" type="button">${review} Eingänge warten auf Prüfung.</button>
    <button class="ghost todo-link" data-go="approved" type="button">${approved} Rechnungen sind freigegeben und können gesendet werden.</button>
  `;
  for (const button of document.querySelectorAll("[data-go]")) {
    button.addEventListener("click", async () => {
      if (button.dataset.go === "setup") return openView("setup");
      state.invoiceFilter = button.dataset.go;
      await openView("list");
    });
  }
}

function renderInvoiceTable() {
  const query = document.getElementById("invoice-search").value.trim().toLowerCase();
  const filter = state.invoiceFilter || document.getElementById("invoice-filter").value;
  const sort = document.getElementById("invoice-sort").value;
  if (state.invoiceFilter) {
    document.getElementById("invoice-filter").value = ["overdue"].includes(state.invoiceFilter) ? "overdue" : "";
  }
  const today = new Date().toISOString().slice(0, 10);
  const week = addDays(today, 7);
  const rows = state.invoices.filter((item) => {
    const hay = `${item.invoice.number} ${item.invoice.buyer?.name || ""} ${item.invoice.seller?.name || ""}`.toLowerCase();
    if (query && !hay.includes(query)) return false;
    if (state.listMode === "sales" && (item.direction !== "outgoing" || item.invoice.kind === "credit")) return false;
    if (state.listMode === "credits" && item.invoice.kind !== "credit") return false;
    if (state.listMode === "incoming" && item.direction !== "incoming") return false;
    if (filter === "receivable") return item.direction === "outgoing" && isOpenMoney(item);
    if (filter === "payable") return item.direction === "incoming" && isOpenMoney(item);
    if (filter === "overdue") return item.direction === "outgoing" && daysOverdue(item) > 0;
    if (filter === "open") return isOpenMoney(item);
    if (filter === "week") return item.direction === "outgoing" && isOpenMoney(item) && item.invoice.dueDate >= today && item.invoice.dueDate <= week;
    if (filter === "draft") return item.status === "draft";
    if (filter === "review") return item.status === "needs_confirmation";
    if (filter === "approved") return item.status === "approved";
    return !filter || item.status === filter;
  });
  state.invoiceFilter = "";
  rows.sort((a, b) => {
    if (sort === "due") return String(a.invoice.dueDate || "").localeCompare(String(b.invoice.dueDate || ""));
    if (sort === "gross") return gross(b.invoice) - gross(a.invoice);
    return String(b.invoice.issueDate || "").localeCompare(String(a.invoice.issueDate || ""));
  });
  const columns = state.listColumns;
  const labels = { date: "Datum", due: "Fällig", party: "Kunde", direction: "Richtung", status: "Status", gross: "Brutto" };
  document.getElementById("invoice-head").innerHTML = `<th class="pick-cell"><input type="checkbox" id="pick-all" aria-label="Alle auswählen" /></th><th>Nummer</th>${columns.map((column) => `<th>${labels[column]}</th>`).join("")}`;
  document.getElementById("invoice-list").innerHTML = rows.length
    ? rows.map((item) => `
      <tr class="clickable" data-id="${item.id}">
        <td class="pick-cell"><input type="checkbox" data-pick="${item.id}" aria-label="${escapeAttr(item.invoice.number || "Rechnung")} auswählen" /></td>
        <td data-label="Nummer">${escapeHtml(item.invoice.number || "Ohne Nummer")}</td>
        ${columns.includes("date") ? `<td data-label="Datum">${escapeHtml(dateDe(item.invoice.issueDate))}</td>` : ""}
        ${columns.includes("due") ? `<td data-label="Fällig">${escapeHtml(dateDe(item.invoice.dueDate) || "-")}</td>` : ""}
        ${columns.includes("party") ? `<td data-label="Kunde">${escapeHtml(partyName(item))}</td>` : ""}
        ${columns.includes("direction") ? `<td data-label="Richtung">${item.direction === "incoming" ? "Eingang" : "Ausgang"}</td>` : ""}
        ${columns.includes("status") ? `<td data-label="Status">${badge(item)}</td>` : ""}
        ${columns.includes("gross") ? `<td data-label="Brutto">${money(gross(item.invoice))}</td>` : ""}
      </tr>`).join("")
    : `<tr><td colspan="7" class="empty">${state.listMode === "credits" ? "Keine Gutschrift passt zu dieser Suche." : state.listMode === "incoming" ? "Keine Eingangsrechnung passt zu dieser Suche." : "Keine Rechnung passt zu dieser Suche."} ${state.listMode === "sales" ? `<button class="ghost" type="button" data-empty-create>Neue Rechnung</button>` : ""}</td></tr>`;
  document.querySelector("[data-empty-create]")?.addEventListener("click", () => openCreate());
  bindRows(document.getElementById("invoice-list"));
  bindPicks();
}

// Several invoices at once: tick them, then approve all in one step.
function bindPicks() {
  const boxes = () => [...document.querySelectorAll("#invoice-list [data-pick]")];
  const bar = document.getElementById("bulk-bar");
  const refresh = () => {
    const picked = boxes().filter((box) => box.checked);
    bar.classList.toggle("hidden", !picked.length);
    document.getElementById("bulk-count").textContent = `${picked.length} ausgewählt`;
  };
  for (const box of boxes()) {
    box.addEventListener("click", (event) => event.stopPropagation());
    box.closest("td").addEventListener("click", (event) => event.stopPropagation());
    box.addEventListener("change", refresh);
  }
  document.getElementById("pick-all")?.addEventListener("change", (event) => { for (const box of boxes()) box.checked = event.target.checked; refresh(); });
  refresh();
}
document.getElementById("bulk-approve").addEventListener("click", async () => {
  const ids = [...document.querySelectorAll("#invoice-list [data-pick]:checked")].map((box) => box.dataset.pick);
  const result = await api("/invoices/bulk/approve", { method: "POST", body: { ids } });
  await loadInvoices();
  renderInvoiceTable();
  setStatus(`${result.done.length} freigegeben.${result.failed.length ? ` Nicht freigegeben: ${result.failed.map((item) => `${item.number || "ohne Nummer"} (${germanError(item.reason)})`).join("; ")}.` : ""}`);
});
document.getElementById("bulk-export").addEventListener("click", () => {
  const picked = new Set([...document.querySelectorAll("#invoice-list [data-pick]:checked")].map((box) => box.dataset.pick));
  const rows = state.invoices.filter((item) => picked.has(item.id)).map((item) => [item.invoice.number, item.invoice.issueDate, item.invoice.dueDate, partyName(item), statusLabel[item.status] || item.status, gross(item.invoice).toFixed(2).replace(".", ",")]);
  const csv = "\uFEFF" + [["Nummer", "Datum", "Fällig", "Partner", "Status", "Brutto"], ...rows].map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "Auswahl.csv";
  link.click();
  URL.revokeObjectURL(link.href);
});

function rowHtml(item) {
  return `<tr class="clickable" data-id="${item.id}">
    <td data-label="Nummer">${escapeHtml(item.invoice.number || "Ohne Nummer")}</td>
    <td data-label="Kunde">${escapeHtml(partyName(item))}</td>
    <td data-label="Status">${badge(item)}</td>
    <td data-label="Betrag">${money(gross(item.invoice))}</td>
  </tr>`;
}

// A table row that opens something on click also opens with Enter or the space bar.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const row = event.target;
  if (!(row instanceof HTMLTableRowElement) || !row.matches("tr[data-id], tr.clickable")) return;
  event.preventDefault();
  row.click();
});

function bindRows(root) {
  for (const row of root.querySelectorAll("tr[data-id]")) {
    row.tabIndex = 0;
    row.addEventListener("click", () => openDetail(row.dataset.id));
  }
}

async function openDetail(id) {
  const item = state.invoices.find((entry) => entry.id === id) || await api(`/invoices/${id}`);
  await openView("detail");
  const errors = (item.findings || []).filter((finding) => finding.severity === "error");
  const warnings = (item.findings || []).filter((finding) => finding.severity === "warning");
  document.getElementById("invoice-detail").innerHTML = `
    <div class="panel">
      <div class="topbar">
        <div>
          <h2>${escapeHtml(item.invoice.number || "Ohne Nummer")}</h2>
          <p class="muted">${escapeHtml(partyName(item))} · ${item.direction === "incoming" ? "Eingang" : "Ausgang"}</p>
        </div>
        <div>${badge(item)}</div>
      </div>
      <div id="record-steps"></div>
      <div class="grid-3 detail-facts">
        <div><span class="muted">Datum</span><strong>${escapeHtml(dateDe(item.invoice.issueDate))}</strong></div>
        <div><span class="muted">Fällig</span><strong>${escapeHtml(dateDe(item.invoice.dueDate) || "-")}</strong></div>
        <div><span class="muted">Brutto</span><strong>${money(gross(item.invoice))}</strong></div>
        ${item.invoice.periodStart || item.invoice.periodEnd ? `<div><span class="muted">Leistungszeitraum</span><strong>${escapeHtml(dateDe(item.invoice.periodStart) || "…")} bis ${escapeHtml(dateDe(item.invoice.periodEnd) || "…")}</strong></div>` : ""}
        ${item.invoice.prepaidAmount ? `<div><span class="muted">Bereits gezahlt</span><strong>${money(item.invoice.prepaidAmount)}</strong></div><div><span class="muted">Noch zu zahlen</span><strong>${money(totalsOf(item.invoice).payable)}</strong></div>` : ""}
        ${(item.invoice.skonto || []).length ? `<div><span class="muted">Skonto</span><strong>${item.invoice.skonto.map((step) => `${String(step.percent).replace(".", ",")} % in ${step.days} Tagen`).join(", ")}</strong></div>` : ""}
      </div>
      ${(item.invoice.adjustments || []).length ? `<p class="muted">${item.invoice.adjustments.map((entry) => `${entry.kind === "charge" ? "Zuschlag" : "Rabatt"} ${escapeHtml(entry.reason)}: ${money(entry.amount)}`).join(" · ")}</p>` : ""}
      ${[item.invoice.orderReference ? `Bestellung ${escapeHtml(item.invoice.orderReference)}` : "", item.invoice.contractReference ? `Vertrag ${escapeHtml(item.invoice.contractReference)}` : "", item.invoice.projectReference ? `Projekt ${escapeHtml(item.invoice.projectReference)}` : ""].filter(Boolean).map((text) => `<span class="badge">${text}</span>`).join(" ")}
      ${(item.invoice.partialPayments || []).length ? `<div class="table-wrap"><table><caption class="muted">Erhaltene Abschlagszahlungen</caption><thead><tr><th scope="col">Abschlagsrechnung</th><th scope="col">Netto</th><th scope="col">USt</th><th scope="col">Brutto</th></tr></thead><tbody>${item.invoice.partialPayments.map((part) => `<tr><td>${escapeHtml(part.number)} vom ${escapeHtml(dateDe(part.date))}</td><td>${money(part.net)}</td><td>${money(part.vat)}</td><td>${money(part.gross)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${(item.invoice.attachments || []).length ? `<p class="attachment-list"><span class="muted">Anlagen:</span> ${item.invoice.attachments.map((file, index) => `<button type="button" class="ghost small" data-attachment="${index}">${escapeHtml(file.name)}${file.size ? ` (${Math.max(1, Math.round(file.size / 1024))} KB)` : ""}</button>`).join(" ")}</p>` : ""}
      ${item.invoice.note ? `<p class="muted">Hinweis: ${escapeHtml(item.invoice.note)}</p>` : ""}
      ${(item.pay?.attempts || []).some((attempt) => attempt.state === "accepted") && item.status !== "paid" ? `<p class="muted">Der Kunde hat über den Zahlungslink eine Überweisung bestätigt. Das Geld ist noch nicht als eingegangen gemeldet.</p>` : ""}
      ${item.rejection ? `<p class="status error">Zurückgewiesen am ${escapeHtml(dateDe(item.rejection.at))}: ${escapeHtml(item.rejection.reason)}${item.rejection.mailedTo ? ` (Antwort an ${escapeHtml(item.rejection.mailedTo)} gesendet)` : ""}</p>` : ""}
      <p class="muted">${item.official ? (item.official.accepted ? `Amtliche Prüfung angenommen${item.official.scenario ? ` · ${escapeHtml(item.official.scenario)}` : ""}.` : "Amtliche Prüfung abgelehnt.") : "Amtliche Prüfung noch nicht gelaufen."}</p>
      <div id="invoice-readiness" class="check-list muted">E-Rechnung wird geprüft.</div>
      <div id="invoice-custom" class="muted"></div>
      <div id="invoice-assessment">
        ${errors.length ? `<p class="status error">${errors.map((finding) => escapeHtml(state.lang === "en" ? finding.en : finding.de)).join("<br>")}</p>` : ""}
        ${warnings.length ? `<p class="muted">${warnings.map((finding) => escapeHtml(state.lang === "en" ? finding.en : finding.de)).join("<br>")}</p>` : ""}
      </div>
      <div id="invoice-related"></div>
      <div class="top-actions detail-actions" id="detail-actions"></div>
      <div id="invoice-history" class="timeline muted"></div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Pos.</th><th>Leistung</th><th>Menge</th><th>Preis</th><th>USt</th></tr></thead>
        <tbody>
          ${(item.invoice.lines || []).map((line) => `<tr>
            <td>${escapeHtml(line.id)}</td><td>${escapeHtml(line.name)}</td>
            <td>${line.quantity} ${escapeHtml(unitName(line.unit))}</td><td>${money(line.netPrice)}${line.discountPercent ? ` · ${line.discountPercent}% Rabatt` : ""}</td><td>${line.vatRate}% ${escapeHtml(line.vatCategory || "")}</td>
          </tr>`).join("")}
        </tbody>
      </table>
    </div>
  `;
  const actions = document.getElementById("detail-actions");
  addFile(actions, "XML", () => download(`/invoices/${item.id}/xml`));
  addFile(actions, "XRechnung", () => download(`/invoices/${item.id}/xml?format=ubl&profile=xrechnung`));
  addFile(actions, "PDF", () => download(`/invoices/${item.id}/pdf`));
  if (item.invoice.iban) addFile(actions, "GiroCode", () => download(`/invoices/${item.id}/girocode?format=png`));
  if (item.mail?.status) document.getElementById("invoice-detail").insertAdjacentHTML("beforeend", `<p class="muted">Versand: ${escapeHtml(item.mail.provider)} · ${escapeHtml(item.mail.status)}</p>`);
  const readiness = await api(`/invoices/${item.id}/readiness`);
  const allDone = readiness.items.every((entry) => entry.done);
  document.getElementById("invoice-readiness").innerHTML = `<details class="fold" ${allDone ? "" : "open"}><summary><h2>Vollständigkeit</h2><span class="${allDone ? "fold-ok" : "fold-bad"}">${allDone ? `Alle ${readiness.items.length} Angaben vorhanden` : `${readiness.items.filter((entry) => !entry.done).length} Angabe(n) fehlen`}</span></summary><ul>${readiness.items.map((entry) => `<li class="${entry.done ? "done" : "missing"}"><span>${entry.done ? "Vollständig" : "Fehlt"}</span>${escapeHtml(entry.label)}</li>`).join("")}</ul></details>`;
  const customFields = state.customFields.filter((field) => field.object === "invoice");
  document.getElementById("invoice-custom").innerHTML = customFields.length
    ? customFields.map((field) => `<div>${escapeHtml(field.label)}: ${escapeHtml(item.custom?.[field.name] || "-")}</div>`).join("")
    : "";
  const record = await api(`/invoices/${item.id}/timeline`);
  const eventText = (action) => {
    if (action.startsWith("payment:")) return `Zahlung ${money(Number(action.split(":")[2]))} gebucht`;
    return actionLabel[action] || action;
  };
  document.getElementById("record-steps").innerHTML = `
    <ol class="steps" aria-label="Stand des Belegs">${record.steps.map((step) => `<li class="${step.done ? "done" : ""} ${step.current ? "current" : ""}"${step.current ? ' aria-current="step"' : ""}>${stepLabel[step.id] || step.id}</li>`).join("")}</ol>
    ${record.next.id !== "done" ? `<p class="next-step"><span>Nächster Schritt</span><strong>${escapeHtml(state.lang === "en" ? record.next.en : record.next.de)}</strong></p>` : ""}`;
  document.getElementById("invoice-history").innerHTML = record.events.length
    ? `<h2>Verlauf mit Nachweis</h2><ol>${record.events.map((entry) => `<li><time>${escapeHtml(dateDe(entry.at))} ${escapeHtml(entry.at.slice(11, 16))}</time><span>${escapeHtml(eventText(entry.action))}${entry.text ? `<q class="note-text">${escapeHtml(entry.text)}</q>` : ""}</span><em>${escapeHtml(entry.user)}</em>${entry.proof ? `<code title="Anfang der Prüfsumme dieses Eintrags in der Archivkette">${escapeHtml(entry.proof)}</code>` : ""}</li>`).join("")}</ol>`
    : "";
  if (state.role !== "viewer") {
    document.getElementById("invoice-history").insertAdjacentHTML("beforeend", `<form id="note-form" class="note-form"><label for="note-text">Interne Notiz <span class="muted">(wird nie versendet)</span></label><div class="note-row"><input id="note-text" name="text" maxlength="2000" autocomplete="off" required /><button class="ghost" type="submit">Notiz speichern</button></div></form>`);
    document.getElementById("note-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await api(`/invoices/${item.id}/notes`, { method: "POST", body: { text: event.target.text.value } });
      await refreshDetail(item.id, "Notiz gespeichert.");
    });
  }
  const related = [...(record.origin ? [{ origin: true, kind: record.origin.kind, label: record.origin.label }] : []), ...record.related];
  document.getElementById("invoice-related").innerHTML = related.length
    ? `<p class="related"><span class="muted">Gehört zusammen:</span> ${related.map((entry) => entry.origin ? `<span class="badge">${entry.kind === "time" ? `Aus ${escapeHtml(entry.label || "")} Zeiteinträgen` : `Aus Angebot ${escapeHtml(entry.label || "")}`}</span>` : `<button type="button" class="ghost small" data-related="${escapeAttr(entry.id)}">${relationLabel[entry.relation] || entry.relation} ${escapeHtml(entry.number)}</button>`).join(" ")}</p>`
    : "";
  for (const button of document.querySelectorAll("#invoice-related [data-related]")) button.addEventListener("click", () => openDetail(button.dataset.related));
  if (item.xml && item.xml.includes("<")) {
    const assessment = await api(`/invoices/${item.id}/assessment`);
    const compare = assessment.compare;
    const second = assessment.second;
    document.getElementById("invoice-assessment").innerHTML = `<h2 class="section-title">Prüfergebnis</h2>${assessmentHtml(assessment)}
      <ul class="check-facts">
        <li>Amtliche Prüfung (KoSIT): ${item.official ? (item.official.accepted ? "bestanden" : "nicht bestanden") : "nicht gelaufen"}</li>
        ${compare ? `<li>PDF gegen Datensatz: ${!compare.readable ? "PDF-Seite nicht lesbar, kein Abgleich" : compare.checked.every((entry) => entry.found) ? `${compare.checked.length} Werte geprüft, keine Abweichung` : `${compare.checked.filter((entry) => !entry.found).length} abweichende Werte`}</li>` : ""}
        ${second ? `<li>Zweitprüfung (${escapeHtml(second.tool)} ${escapeHtml(second.version || "")}): ${second.valid ? "gültig" : "ungültig"}</li>` : ""}
        ${record.order ? `<li>Bestellung ${escapeHtml(record.order.number)}: ${record.order.state === "matched" ? "passt zur Bestellung" : record.order.state === "differs" ? `${money(record.order.difference)} netto mehr berechnet als bestellt` : "nicht erfasst"}</li>` : ""}
      </ul>`;
    addFile(actions, "Prüfnachweis", () => download(`/invoices/${item.id}/certificate${state.lang === "en" ? "?lang=en" : ""}`));
    if (item.direction === "outgoing") addFile(actions, "Lieferschein", () => download(`/invoices/${item.id}/delivery-note`));
    if (state.validator?.second && state.role !== "viewer") addButton(actions, "Zweitprüfung", "ghost", async () => {
      setStatus("Zweitprüfung läuft, das dauert einige Sekunden.");
      const result = await api(`/invoices/${item.id}/second-opinion`, { method: "POST", body: {} });
      await refreshDetail(item.id, result.valid ? "Zweitprüfung: gültig." : `Zweitprüfung: ${result.findings.length} Feststellung(en).`);
    });
  }
  groupActionsForPhone(actions);
  for (const button of document.querySelectorAll("#invoice-detail [data-attachment]")) {
    button.addEventListener("click", () => download(`/invoices/${item.id}/attachments/${button.dataset.attachment}`));
  }
  if (canWrite() && item.status === "draft") addButton(actions, "Bearbeiten", "ghost", () => openCreate(item));
  if (canApprove() && (item.status === "draft" || item.status === "received")) addButton(actions, "Freigeben", "primary", async () => {
    await api(`/invoices/${item.id}/approve`, { method: "POST", body: {} });
    await refreshDetail(item.id, "Rechnung freigegeben.");
  });
  if (canWrite() && item.status === "approved") addButton(actions, "Senden", "primary", async () => {
    const to = item.invoice.buyer?.email || "";
    const result = await api(`/invoices/${item.id}/send`, { method: "POST", body: { to } });
    const message = result.mail?.sent
      ? "Rechnung über Standardversand gesendet."
      : "Rechnung als gesendet markiert. Standardversand ist nicht eingerichtet, die Datei kann heruntergeladen werden.";
    await refreshDetail(item.id, message);
  });
  if (hasFeature("peppol") && canWrite() && item.status === "approved") addButton(actions, "Peppol", "ghost", async () => {
    await api(`/invoices/${item.id}/peppol`, { method: "POST", body: {} });
    await refreshDetail(item.id, "Peppol-Versand ausgelöst.");
  });
  if (canWrite() && item.direction === "outgoing" && item.status !== "draft") {
    addButton(actions, "Gutschrift", "ghost", async () => {
      await api(`/invoices/${item.id}/follow-up`, { method: "POST", body: { kind: "credit" } });
      await loadInvoices();
      await openView("list");
      setStatus("Gutschrift angelegt.");
    });
    addButton(actions, "Korrektur", "ghost", async () => {
      await api(`/invoices/${item.id}/follow-up`, { method: "POST", body: { kind: "correction" } });
      await loadInvoices();
      await openView("list");
      setStatus("Korrektur angelegt.");
    });
  }
  if (canApprove() && ["approved", "sent", "received", "partial"].includes(item.status)) addButton(actions, "Zahlung buchen", "ghost", async () => {
    const amount = await askPayment(openAmountOf(item));
    if (!amount) return;
    await api(`/invoices/${item.id}/paid`, { method: "POST", body: { amount } });
    await refreshDetail(item.id, "Zahlung gebucht.");
  });
  addButton(actions, "PDF ansehen", "ghost", async () => {
    const response = await fetch(`/invoices/${item.id}/pdf?inline=1`, { headers: { authorization: `Bearer ${state.token}` } });
    const blob = await response.blob();
    window.open(URL.createObjectURL(blob), "_blank");
  });
  if (item.status === "needs_confirmation") addButton(actions, "Prüfen", "primary", () => openConfirm(item));
  if (canApprove() && item.direction === "incoming" && ["received", "needs_confirmation"].includes(item.status)) {
    addButton(actions, "Zurückweisen", "danger", async () => {
      const answer = await askReject(item);
      if (!answer) return;
      const result = await api(`/invoices/${item.id}/reject`, { method: "POST", body: answer });
      const sent = result.mail?.sent;
      await refreshDetail(item.id, !answer.notify ? "Rechnung zurückgewiesen." : sent?.ok ? "Rechnung zurückgewiesen, Antwort gesendet." : "Rechnung zurückgewiesen. Die Antwort wurde nicht gesendet, der Text steht zum Kopieren bereit.");
    });
  }
  if (canWrite() && item.direction === "outgoing" && item.invoice.kind === "partial" && item.status !== "draft") {
    addButton(actions, "Schlussrechnung", "ghost", async () => {
      const partials = state.invoices.filter((other) => other.direction === "outgoing" && other.invoice.kind === "partial" && other.status !== "draft" && other.invoice.buyer?.name === item.invoice.buyer?.name);
      const created = await api("/invoices/final", { method: "POST", body: { partialIds: partials.map((other) => other.id) } });
      await loadInvoices();
      await openCreate(created);
      setStatus(`Schlussrechnung angelegt. ${partials.length} Abschlagsrechnung(en) abgezogen, bitte die Leistung eintragen.`);
    });
  }
}

// Asks for the reason, shows the reply to the supplier, and lets the user decide whether it is mailed.
async function askReject(item) {
  const dialog = document.getElementById("reject-dialog");
  const form = document.getElementById("reject-form");
  form.reason.value = "";
  form.notify.checked = false;
  const preview = document.getElementById("reject-preview");
  const draw = async () => {
    const mail = await api(`/invoices/${item.id}/reject/preview`, { method: "POST", body: { reason: form.reason.value } });
    preview.textContent = mail.text;
    document.getElementById("reject-to").textContent = mail.to ? `Antwort an ${mail.to} senden` : "Antwort senden (die Rechnung nennt keine E-Mail-Adresse)";
    form.notify.disabled = !mail.to;
  };
  form.reason.oninput = () => { clearTimeout(form._timer); form._timer = setTimeout(draw, 300); };
  await draw();
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "save" && form.reason.value.trim() ? { reason: form.reason.value.trim(), notify: form.notify.checked } : null);
    }, { once: true });
  });
}

async function refreshDetail(id, message) {
  await loadInvoices();
  await openDetail(id);
  setStatus(message);
}

async function openCreate(existing, quoteMode = false) {
  state.editingId = existing?.id || "";
  state.quoteMode = Boolean(quoteMode);
  if (!quoteMode && state.setup && !state.setup.ready) {
    await openView("setup");
    setStatus("Bitte zuerst Anschrift, Steuerangabe und IBAN speichern.", true);
    return;
  }
  await openView("create");
  document.getElementById("view-title").textContent = quoteMode ? "Angebot" : existing ? "Rechnung bearbeiten" : "Neue Rechnung";
  const invoice = existing?.invoice ? { ...existing.invoice, custom: existing.custom || {} } : await blankInvoice();
  renderEditor(document.getElementById("invoice-form"), invoice, async (saved) => {
    if (state.quoteMode) {
      await api("/quotes", { method: "POST", body: { ...saved, validUntil: saved.validUntil } });
      await openView("quotes");
      setStatus("Angebot gespeichert.");
      return;
    }
    if (state.editingId) await api(`/invoices/${state.editingId}`, { method: "POST", body: saved });
    else await api("/invoices", { method: "POST", body: saved });
    await loadInvoices();
    await openView("list");
    setStatus("Rechnung gespeichert.");
  });
}

async function blankInvoice() {
  const next = await api(state.quoteMode ? "/invoices/next-number?kind=quote" : "/invoices/next-number");
  const company = state.company || {};
  const profile = company.profile || {};
  const today = new Date().toISOString().slice(0, 10);
  return {
    number: next.number,
    issueDate: today,
    dueDate: addDays(today, 14),
    deliveryDate: today,
    currency: "EUR",
    profile: "en16931",
    paymentTerms: "Zahlbar innerhalb von 14 Tagen ohne Abzug.",
    seller: {
      name: company.name || "",
      street: profile.street || "",
      postcode: profile.postcode || "",
      city: profile.city || "",
      country: profile.country || "DE",
      vatId: profile.vatId || "",
      taxNumber: profile.taxNumber || "",
      contactName: profile.contactName || "",
      phone: profile.phone || "",
      email: profile.email || "",
    },
    buyer: { name: "", street: "", postcode: "", city: "", country: "DE", email: "" },
    iban: company.iban || "",
    bic: company.bic || "",
    lines: [{ id: "1", name: "", quantity: 1, unit: "C62", netPrice: 0, vatRate: 19 }],
    validUntil: addDays(today, 30),
  };
}

function renderEditor(form, invoice, onSubmit) {
  form.innerHTML = `
    <div class="editor">
      <div>
        <div class="panel">
          <h2>${state.quoteMode ? "Angebot" : "Rechnung"}</h2>
          <div class="grid-3">
            ${field("number", "Nummer", invoice.number)}
            ${field("issueDate", "Datum", invoice.issueDate, "date")}
            ${field("dueDate", "Fällig", invoice.dueDate || "", "date")}
            ${field("deliveryDate", "Lieferdatum", invoice.deliveryDate || "", "date")}
            ${field("periodStart", "Leistung von", invoice.periodStart || "", "date")}
            ${field("periodEnd", "Leistung bis", invoice.periodEnd || "", "date")}
            ${selectField("profile", "Profil", invoice.profile || "en16931", [
              ["en16931", "EN 16931"], ["xrechnung", "XRechnung"], ["basic", "ZUGFeRD Basic"],
              ["extended", "ZUGFeRD Extended"], ["minimum", "Minimum"], ["basicwl", "Basic WL"],
            ])}
            ${field("currency", "Währung", invoice.currency || "EUR")}
            ${field("buyerReference", "Käuferreferenz", invoice.buyerReference || "")}
            ${selectField("kind", "Belegart", invoice.kind || "invoice", [["invoice", "Rechnung"], ["partial", "Abschlagsrechnung"], ["credit", "Gutschrift"], ["correction", "Korrektur"]])}
            ${selectField("language", "Sprache der PDF", invoice.language || "de", [["de", "Deutsch"], ["en", "Englisch"]])}
            ${field("precedingInvoiceNumber", "Ursprungsrechnung", invoice.precedingInvoiceNumber || "")}
            ${state.quoteMode ? field("validUntil", "Gültig bis", invoice.validUntil || "", "date") : ""}
            ${field("orderReference", "Bestellnummer des Kunden", invoice.orderReference || "")}
            ${field("contractReference", "Vertrag", invoice.contractReference || "")}
            ${field("projectReference", "Projekt", invoice.projectReference || "")}
          </div>
          <label>Zahlungsbedingungen <input name="paymentTerms" value="${escapeAttr(invoice.paymentTerms || "")}" /></label>
          <label>Hinweis auf der Rechnung <input name="note" value="${escapeAttr(invoice.note || "")}" /></label>
          <label class="fx-field">Wechselkurs: Einheiten der Währung je Euro <span class="note-row"><input name="exchangeRate" type="number" step="0.0001" min="0" inputmode="decimal" value="${escapeAttr(invoice.exchangeRate || "")}" /><button class="ghost" type="button" id="fetch-rate">EZB-Kurs holen</button></span></label>
          <label>Grund der Steuerbefreiung (nur bei steuerfreien Umsätzen oder Steuerschuld des Empfängers) <input name="exemptionReason" value="${escapeAttr(invoice.exemptionReason || "")}" /></label>
          <div class="grid-2 presets">
            <label>Steuerfall anwenden
              <select id="preset-tax">
                <option value="">Bitte wählen</option>
                <option value="domestic">Inland mit Umsatzsteuer</option>
                <option value="construction">Bauleistung, Steuerschuld des Empfängers (§ 13b)</option>
                <option value="eu-service">EU-Dienstleistung, Steuerschuld des Empfängers</option>
                <option value="eu-goods">EU-Lieferung, steuerfrei</option>
                <option value="export">Ausfuhr in ein Drittland, steuerfrei</option>
              </select>
            </label>
            <label>Zahlungsziel anwenden
              <select id="preset-terms">
                <option value="">Bitte wählen</option>
                <option value="0">Sofort fällig</option>
                <option value="7">7 Tage</option>
                <option value="14">14 Tage</option>
                <option value="30">30 Tage</option>
                <option value="14s">14 Tage, 2 % Skonto bei Zahlung in 7 Tagen</option>
                <option value="30s">30 Tage, 2 % Skonto bei Zahlung in 10 Tagen</option>
              </select>
            </label>
          </div>
          <p class="muted">Der Steuerfall setzt Steuerart, Steuersatz und Befreiungsgrund aller Positionen. Bitte prüfen, ob er zu Ihrem Geschäft passt.</p>
          <div class="grid-3">
            ${field("skontoPercent", "Skonto %", invoice.skonto?.[0]?.percent ?? "", "number")}
            ${field("skontoDays", "Skonto innerhalb Tagen", invoice.skonto?.[0]?.days ?? "", "number")}
            ${field("prepaidAmount", "Bereits gezahlt", invoice.prepaidAmount ?? "", "number")}
          </div>
          <div id="invoice-custom-fields">${cloud.customFieldInputs?.("invoice", invoice.custom || {}) ?? ""}</div>
        </div>
        <div class="grid-2">
          <div class="panel"><h2>Verkäufer</h2>${partyFields("seller", invoice.seller || {})}</div>
          <div class="panel">
            <h2>Kunde</h2>
            <label>Kontakt wählen
              <select id="customer-pick"><option value="">Neu oder aus Stammdaten</option>
                ${state.customers.filter((customer) => customer.kind !== "supplier").map((customer) => `<option value="${customer.id}">${escapeHtml(customer.name)}</option>`).join("")}
              </select>
            </label>
            ${partyFields("buyer", invoice.buyer || {})}
            ${field("buyer.vatId", "USt-IdNr. des Kunden (Pflicht bei EU-Geschäften ohne Umsatzsteuer)", invoice.buyer?.vatId || "")}
            ${field("buyer.email", "E-Mail", invoice.buyer?.email || "", "email")}
          </div>
        </div>
        <div class="panel">
          <div class="line-actions"><h2>Positionen</h2><button class="ghost" id="add-line" type="button">Position hinzufügen</button></div>
          <div id="line-body" class="line-list"></div>
        </div>
        <div class="panel">
          <div class="line-actions"><h2>Zu- und Abschläge auf die Rechnung</h2><button class="ghost" id="add-adjustment" type="button">Hinzufügen</button></div>
          <p class="muted">Zum Beispiel Fracht als Zuschlag oder ein Rabatt auf die ganze Rechnung.</p>
          <div id="adjustment-body" class="line-list"></div>
        </div>
        <div class="panel">
          <h2>Anlagen</h2>
          <p class="muted">Zum Beispiel ein Stundenzettel. Die Datei reist in der E-Rechnung mit. Erlaubt: PDF, PNG, JPEG, CSV, XLSX, ODS, je bis 1,5 MB. Im ZUGFeRD-Format eine Datei, mit XRechnung bis zu fünf.</p>
          <label>Datei hinzufügen <input type="file" id="attachment-file" multiple accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx,.ods" /></label>
          <ul id="attachment-list" class="attachment-edit"></ul>
        </div>
        <div class="panel">
          <h2>Zahlung</h2>
          <div class="grid-2">
            ${field("iban", "IBAN", invoice.iban || "")}
            ${field("bic", "BIC", invoice.bic || "")}
          </div>
        </div>
      </div>
      <aside class="panel totals">
        <h2>Summe</h2>
        <div id="sum-lines-row" class="hidden"><span>Positionen</span><strong id="sum-lines">0,00 €</strong></div>
        <div id="sum-adjust-row" class="hidden"><span>Zu- und Abschläge</span><strong id="sum-adjust">0,00 €</strong></div>
        <div><span>Netto</span><strong id="sum-net">0,00 €</strong></div>
        <div><span>Steuer</span><strong id="sum-vat">0,00 €</strong></div>
        <div class="gross"><span>Brutto</span><strong id="sum-gross">0,00 €</strong></div>
        <div id="sum-payable-row" class="hidden"><span>Noch zu zahlen</span><strong id="sum-payable">0,00 €</strong></div>
        <button class="ghost" id="preview-pdf" type="button">PDF-Vorschau</button>
        <button class="primary" type="submit">Speichern</button>
        <p class="muted" id="autosave-note"></p>
        ${state.quoteMode ? "" : `<div id="check-light" class="check-light" aria-live="polite"><div class="verdict idle"><span class="verdict-light" aria-hidden="true"></span><div><strong>Prüfung</strong><p>Startet beim Tippen.</p></div></div></div>`}
      </aside>
      <iframe class="preview-frame hidden" id="pdf-preview" title="PDF-Vorschau"></iframe>
    </div>
  `;
  const body = form.querySelector("#line-body");
  const drawLines = (lines) => {
    body.innerHTML = lines.map((line, index) => `
      <div class="line-card">
        <div class="grid-2">
          <label>Produkt<select data-product-line="${index}"><option value="">Frei</option>${state.products.map((product) => `<option value="${product.id}">${escapeHtml(product.name)}</option>`).join("")}</select></label>
          <label>Leistung<input name="line-name-${index}" value="${escapeAttr(line.name)}" /></label>
        </div>
        <div class="line-fields">
          <label>Menge<input name="line-quantity-${index}" type="number" step="0.01" value="${line.quantity}" /></label>
          <label>Einheit<select name="line-unit-${index}">${unitOptions(line.unit || "C62")}</select></label>
          <label>Preis<input name="line-price-${index}" type="number" step="0.01" value="${line.netPrice}" /></label>
          <label>USt<input name="line-vat-${index}" type="number" step="0.01" value="${line.vatRate}" /></label>
          <label>Rabatt %<input name="line-discount-${index}" type="number" step="0.01" value="${line.discountPercent || 0}" /></label>
          <label class="check-inline"><input type="checkbox" name="line-labour-${index}" ${line.labour ? "checked" : ""} /> Lohn (§ 35a)</label>
          <label>Steuerart<select name="line-category-${index}">${[["S", "Normal"], ["Z", "Null"], ["E", "Befreit"], ["AE", "Reverse Charge"], ["K", "Innergemeinschaftlich"], ["G", "Ausfuhr"], ["O", "Nicht steuerbar"]].map(([id, text]) => `<option value="${id}" ${id === (line.vatCategory || (line.vatRate === 0 ? "Z" : "S")) ? "selected" : ""}>${text}</option>`).join("")}</select></label>
          <button class="danger row-remove" type="button" data-index="${index}">Entfernen</button>
        </div>
      </div>`).join("");
    updateTotals(form);
  };
  // Files and values the form has no field for travel with the form.
  form._carry = { partialPayments: invoice.partialPayments };
  form._attachments = (invoice.attachments || []).map((file) => ({ ...file }));
  const attachmentList = form.querySelector("#attachment-list");
  const drawAttachments = () => {
    attachmentList.innerHTML = form._attachments.length
      ? form._attachments.map((file, index) => `<li><span>${escapeHtml(file.name)}</span> <button type="button" class="danger small" data-remove-attachment="${index}" aria-label="${escapeAttr(file.name)} entfernen">Entfernen</button></li>`).join("")
      : `<li class="muted">Keine Anlagen.</li>`;
  };
  drawAttachments();
  attachmentList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-attachment]");
    if (!button) return;
    form._attachments.splice(Number(button.dataset.removeAttachment), 1);
    drawAttachments();
  });
  form.querySelector("#attachment-file").addEventListener("change", async (event) => {
    const types = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", csv: "text/csv", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ods: "application/vnd.oasis.opendocument.spreadsheet" };
    for (const file of event.target.files) {
      const mime = types[file.name.split(".").pop().toLowerCase()];
      if (!mime) { setStatus(`${file.name}: dieser Dateityp ist in einer E-Rechnung nicht erlaubt.`, true); continue; }
      if (file.size > 1500000) { setStatus(`${file.name} ist größer als 1,5 MB.`, true); continue; }
      if (form._attachments.length >= 5) { setStatus("Höchstens fünf Anlagen je Rechnung.", true); break; }
      const url = await readFile(file);
      form._attachments.push({ name: file.name, mime, data: String(url).split(",")[1] });
    }
    event.target.value = "";
    drawAttachments();
  });
  const adjustmentBody = form.querySelector("#adjustment-body");
  const drawAdjustments = (list) => {
    adjustmentBody.innerHTML = list.map((entry, index) => `
      <div class="line-card"><div class="line-fields">
        <label>Art<select name="adj-kind-${index}"><option value="charge" ${entry.kind !== "allowance" ? "selected" : ""}>Zuschlag</option><option value="allowance" ${entry.kind === "allowance" ? "selected" : ""}>Rabatt</option></select></label>
        <label>Grund<input name="adj-reason-${index}" value="${escapeAttr(entry.reason || "")}" placeholder="Fracht" /></label>
        <label>Betrag netto<input name="adj-amount-${index}" type="number" step="0.01" min="0" value="${entry.amount ?? 0}" /></label>
        <label>USt<input name="adj-vat-${index}" type="number" step="0.01" value="${entry.vatRate ?? 19}" /></label>
        <button class="danger row-remove" type="button" data-adjustment="${index}">Entfernen</button>
      </div></div>`).join("");
    updateTotals(form);
  };
  drawAdjustments(invoice.adjustments || []);
  form.querySelector("#add-adjustment").addEventListener("click", () => {
    drawAdjustments([...readAdjustments(form, true), { kind: "charge", reason: "", amount: 0, vatRate: 19 }]);
  });
  adjustmentBody.addEventListener("click", (event) => {
    const button = event.target.closest("[data-adjustment]");
    if (!button) return;
    drawAdjustments(readAdjustments(form, true).filter((_, index) => index !== Number(button.dataset.adjustment)));
  });
  let lines = (invoice.lines?.length ? invoice.lines : [{ name: "", quantity: 1, unit: "C62", netPrice: 0, vatRate: 19 }])
    .map((line, index) => ({ ...line, id: line.id || String(index + 1) }));
  drawLines(lines);
  form.querySelector("#add-line").addEventListener("click", () => {
    lines = readLines(form);
    lines.push({ id: String(lines.length + 1), name: "", quantity: 1, unit: "C62", netPrice: 0, vatRate: 19 });
    drawLines(lines);
  });
  body.addEventListener("click", (event) => {
    const button = event.target.closest("[data-index]");
    if (!button) return;
    lines = readLines(form).filter((_, index) => index !== Number(button.dataset.index));
    if (!lines.length) lines = [{ id: "1", name: "", quantity: 1, unit: "C62", netPrice: 0, vatRate: 19 }];
    drawLines(lines);
  });
  form.addEventListener("input", () => {
    updateTotals(form);
    scheduleAutosave(form);
    scheduleCheck(form);
  });
  form.addEventListener("change", () => scheduleCheck(form));
  form.querySelector("#preset-tax")?.addEventListener("change", (event) => {
    const preset = taxPresets[event.target.value];
    if (!preset) return;
    lines = readLines(form).map((line) => ({ ...line, vatCategory: preset.category, vatRate: preset.category === "S" ? (line.vatRate || 19) : 0 }));
    drawLines(lines);
    form.exemptionReason.value = preset.reason;
    setStatus(preset.note);
    event.target.value = "";
    scheduleCheck(form);
  });
  form.querySelector("#preset-terms")?.addEventListener("change", (event) => {
    const value = event.target.value;
    if (!value) return;
    const days = parseInt(value, 10);
    const skonto = value.endsWith("s") ? (days === 14 ? [7, 2] : [10, 2]) : undefined;
    if (form.issueDate.value) form.dueDate.value = addDays(form.issueDate.value, days);
    form.paymentTerms.value = days === 0 ? "Sofort fällig ohne Abzug" : `Zahlbar innerhalb von ${days} Tagen ohne Abzug`;
    form.skontoDays.value = skonto ? skonto[0] : "";
    form.skontoPercent.value = skonto ? skonto[1] : "";
    event.target.value = "";
    updateTotals(form);
    scheduleCheck(form);
  });
  form.querySelector("#check-light")?.addEventListener("click", async (event) => {
    const jump = event.target.closest("[data-jump]");
    const fix = event.target.closest("[data-fix]");
    if (jump) {
      const input = form[editorField[jump.dataset.jump]] || form.querySelector(`[name="${editorField[jump.dataset.jump]}"]`);
      if (input) { input.focus(); input.scrollIntoView({ block: "center", behavior: "smooth" }); }
    }
    if (fix) {
      await quickFix[fix.dataset.fix]?.(form);
      updateTotals(form);
      scheduleCheck(form, 50);
    }
  });
  form.querySelector("#fetch-rate")?.addEventListener("click", async () => {
    const currency = (form.currency.value || "EUR").toUpperCase();
    if (currency === "EUR") return setStatus("Bei Rechnungen in Euro ist kein Wechselkurs nötig.");
    const rate = await api(`/rates/${encodeURIComponent(currency)}?date=${encodeURIComponent(form.issueDate.value || "")}`);
    form.exchangeRate.value = rate.rate;
    setStatus(`EZB-Kurs vom ${dateDe(rate.date)}: 1 Euro = ${rate.rate} ${currency}.`);
    scheduleAutosave(form);
  });
  const syncRateField = () => form.querySelector(".fx-field")?.classList.toggle("hidden", (form.currency.value || "EUR").toUpperCase() === "EUR");
  form.currency.addEventListener("input", syncRateField);
  syncRateField();
  setupEditorSteps(form);
  // A new, empty form stays neutral until something is typed. An existing invoice is checked at once.
  if (state.editingId) scheduleCheck(form, 400);
  form.querySelector("#preview-pdf")?.addEventListener("click", async () => {
    const response = await fetch("/invoices/preview", {
      method: "POST",
      headers: { authorization: `Bearer ${state.token}`, "content-type": "application/json" },
      body: JSON.stringify(invoiceFromEditor(form)),
    });
    if (!response.ok) return setStatus("Die Vorschau konnte nicht erzeugt werden.", true);
    const frame = form.querySelector("#pdf-preview");
    frame.src = URL.createObjectURL(await response.blob());
    frame.classList.remove("hidden");
  });
  form.kind?.addEventListener("change", async () => {
    if (state.editingId) return;
    const next = await api(`/invoices/next-number?kind=${encodeURIComponent(form.kind.value)}`);
    form.number.value = next.number;
  });
  form.querySelector("#customer-pick").addEventListener("change", (event) => {
    const customer = state.customers.find((item) => item.id === event.target.value);
    if (!customer) return;
    form["buyer.name"].value = customer.name;
    form["buyer.street"].value = customer.street;
    form["buyer.postcode"].value = customer.postcode;
    form["buyer.city"].value = customer.city;
    form["buyer.country"].value = customer.country;
    form["buyer.email"].value = customer.invoiceEmail || customer.email || "";
    form["buyer.vatId"].value = customer.vatId || "";
    state.pickedCustomerId = customer.id;
    if (customer.profile && form.profile && [...form.profile.options].some((option) => option.value === customer.profile)) form.profile.value = customer.profile;
    if (customer.buyerReference && form.buyerReference && !form.buyerReference.value) form.buyerReference.value = customer.buyerReference;
    form.buyerReference.value = customer.buyerReference || form.buyerReference.value;
    if (customer.paymentTerms) form.paymentTerms.value = customer.paymentTerms;
    if (customer.paymentDays != null && form.issueDate.value) form.dueDate.value = addDays(form.issueDate.value, Number(customer.paymentDays));
  });
  body.addEventListener("change", (event) => {
    const select = event.target.closest("[data-product-line]");
    if (!select) return;
    const product = state.products.find((item) => item.id === select.value);
    if (!product) return;
    const index = select.dataset.productLine;
    form[`line-name-${index}`].value = product.name;
    form[`line-unit-${index}`].value = product.unit || "C62";
    form[`line-price-${index}`].value = product.netPrice;
    form[`line-vat-${index}`].value = product.vatRate;
    // The customer's price list decides the price: a fixed price, or the list's discount.
    const customerId = form.querySelector('[name="customerPick"], #customer-pick')?.value || state.pickedCustomerId || "";
    if (customerId) {
      api(`/price?customerId=${encodeURIComponent(customerId)}&productId=${encodeURIComponent(product.id)}`).then((price) => {
        if (!price.list) return;
        form[`line-price-${index}`].value = price.netPrice;
        form[`line-discount-${index}`].value = price.discountPercent || 0;
        updateTotals(form);
        setStatus(`Preisliste ${price.list} angewendet.`);
      }).catch(() => {});
    }
    if (product.description) form[`line-name-${index}`].value = product.description;
    if (product.vatCategory) form[`line-category-${index}`].value = product.vatCategory;
    updateTotals(form);
  });
  form.onsubmit = async (event) => {
    event.preventDefault();
    await onSubmit(invoiceFromEditor(form));
  };
}

// Which entry field belongs to a finding, and the repairs that need no thinking.
const editorField = {
  number: "number", issueDate: "issueDate", currency: "currency", seller: "seller.name", "seller.vatId": "seller.vatId", buyer: "buyer.name",
  lines: "line-name-0", deliveryDate: "deliveryDate", totals: "line-price-0", vat: "line-category-0", adjustments: "adj-reason-0",
  buyerReference: "buyerReference", payment: "dueDate", iban: "iban", prepaid: "prepaidAmount",
};
const quickFix = {
  payment: (form) => {
    if (!form.dueDate.value && form.issueDate.value) form.dueDate.value = addDays(form.issueDate.value, 14);
    if (!form.paymentTerms.value) form.paymentTerms.value = "Zahlbar innerhalb von 14 Tagen ohne Abzug";
  },
  deliveryDate: (form) => { if (!form.deliveryDate.value && !form.periodStart.value) form.deliveryDate.value = form.issueDate.value; },
  currency: (form) => { form.currency.value = "EUR"; },
  number: async (form) => { form.number.value = (await api(`/invoices/next-number?kind=${encodeURIComponent(form.kind?.value || "invoice")}`)).number; },
};
const taxPresets = {
  domestic: { category: "S", reason: "", note: "Alle Positionen stehen auf Umsatzsteuer im Inland." },
  construction: { category: "AE", reason: "Steuerschuldnerschaft des Leistungsempfängers (§ 13b Abs. 2 Nr. 4 UStG, Bauleistung)", note: "Alle Positionen stehen auf Steuerschuld des Empfängers. Die Rechnung weist keine Umsatzsteuer aus." },
  "eu-service": { category: "AE", reason: "Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, Art. 196 MwStSystRL)", note: "Alle Positionen stehen auf Steuerschuld des Empfängers. Die Umsatzsteuer-ID des Kunden muss auf der Rechnung stehen." },
  "eu-goods": { category: "K", reason: "Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1 Buchst. b UStG)", note: "Alle Positionen stehen auf steuerfreie EU-Lieferung. Die Umsatzsteuer-ID des Kunden muss auf der Rechnung stehen." },
  export: { category: "G", reason: "Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1 Buchst. a UStG)", note: "Alle Positionen stehen auf steuerfreie Ausfuhr." },
};
const quickFixLabel = { payment: "14 Tage Zahlungsziel eintragen", deliveryDate: "Rechnungsdatum als Leistungsdatum", currency: "EUR eintragen", number: "Nächste Nummer vergeben" };

// Phones: the long form becomes steps, with the customer first and a bar that keeps total and Save in reach.
const editorSteps = [["kunde", "Kunde"], ["positionen", "Positionen"], ["angaben", "Angaben"], ["zahlung", "Zahlung"], ["pruefen", "Prüfen"]];
function setupEditorSteps(form) {
  const stepOf = (title) => (/^Kunde/.test(title) ? "kunde" : /^(Positionen|Zu- und Abschläge)/.test(title) ? "positionen" : /^Zahlung/.test(title) ? "zahlung" : /^Summe|^Brutto/.test(title) ? "pruefen" : "angaben");
  for (const panel of [...form.querySelectorAll(".panel")].filter((item) => !item.parentElement.closest(".panel"))) {
    const title = panel.querySelector("h2")?.textContent.trim() || (panel.matches("aside") ? "Summe" : "");
    panel.dataset.step = panel.matches("aside") ? "pruefen" : stepOf(title);
    if (/^Verkäufer/.test(title)) {
      // The seller is your own company. It is filled from the settings and only shown on request.
      panel.classList.add("folded");
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "ghost small fold-toggle";
      toggle.textContent = "Anzeigen";
      toggle.addEventListener("click", () => { const open = panel.classList.toggle("folded"); toggle.textContent = open ? "Anzeigen" : "Ausblenden"; });
      panel.querySelector("h2").after(toggle);
      panel.querySelector("h2").insertAdjacentHTML("beforeend", ` <span class="muted fold-hint">${escapeHtml(form["seller.name"]?.value || "")}, aus den Firmendaten</span>`);
    }
  }
  const nav = document.createElement("div");
  nav.className = "step-nav";
  nav.setAttribute("role", "tablist");
  nav.innerHTML = editorSteps.map(([id, label], index) => `<button type="button" role="tab" data-step-to="${id}"><b>${index + 1}</b>${label}</button>`).join("");
  form.prepend(nav);
  const bar = document.createElement("div");
  bar.className = "step-bar";
  bar.innerHTML = `<span class="step-total"><span class="verdict-light" id="step-light" aria-hidden="true"></span><span>Brutto <strong id="step-gross">0,00 €</strong></span></span><button type="button" class="ghost" id="step-next">Weiter</button><button type="submit" class="primary">Speichern</button>`;
  form.append(bar);
  const go = (id) => {
    form.dataset.step = id;
    for (const button of nav.querySelectorAll("button")) button.setAttribute("aria-selected", String(button.dataset.stepTo === id));
    bar.querySelector("#step-next").classList.toggle("hidden", id === "pruefen");
    if (window.matchMedia("(max-width: 720px)").matches) window.scrollTo(0, 0);
  };
  nav.addEventListener("click", (event) => { const button = event.target.closest("[data-step-to]"); if (button) go(button.dataset.stepTo); });
  bar.querySelector("#step-next").addEventListener("click", () => { const index = editorSteps.findIndex(([id]) => id === form.dataset.step); go(editorSteps[Math.min(index + 1, editorSteps.length - 1)][0]); });
  go("kunde");
}

let checkTimer;
let checkRun = 0;
function scheduleCheck(form, delay = 900) {
  const box = form.querySelector("#check-light");
  if (!box) return;
  clearTimeout(checkTimer);
  checkTimer = setTimeout(async () => {
    const run = ++checkRun;
    try {
      const result = await api("/invoices/check", { method: "POST", body: { invoice: invoiceFromEditor(form), id: state.editingId || undefined, official: true } });
      if (run !== checkRun || !form.isConnected) return;
      const dot = form.querySelector("#step-light");
      if (dot) dot.dataset.tone = result.verdict === "ok" || result.verdict === "warnings" ? "ok" : result.verdict === "rule" ? "warn" : "bad";
      box.innerHTML = assessmentHtml(result, {
        actions: (finding) => {
          const buttons = [];
          if (finding.field && editorField[finding.field]) buttons.push(`<button type="button" class="ghost small" data-jump="${escapeAttr(finding.field)}">Zum Feld</button>`);
          if (finding.severity === "error" && quickFix[finding.field]) buttons.push(`<button type="button" class="small" data-fix="${escapeAttr(finding.field)}">${quickFixLabel[finding.field]}</button>`);
          return buttons.length ? `<span class="finding-actions">${buttons.join(" ")}</span>` : "";
        },
      });
    } catch {
      // A failed check must never get in the way of typing.
    }
  }, delay);
}

function partyFields(side, party) {
  return `
    ${field(`${side}.name`, "Name", party.name || "")}
    ${field(`${side}.street`, "Straße", party.street || "")}
    <div class="grid-2">
      ${field(`${side}.postcode`, "PLZ", party.postcode || "")}
      ${field(`${side}.city`, "Ort", party.city || "")}
    </div>
    ${field(`${side}.country`, "Land", party.country || "DE")}
    ${side === "seller" ? field("seller.vatId", "USt-IdNr.", party.vatId || "") : ""}
    ${side === "seller" ? field("seller.contactName", "Kontakt", party.contactName || "") : ""}
    ${side === "seller" ? field("seller.phone", "Telefon", party.phone || "") : ""}
    ${side === "seller" ? field("seller.email", "E-Mail", party.email || "", "email") : ""}
  `;
}

function field(name, label, value, type = "text") {
  return `<label>${label}<input name="${name}" type="${type}"${type === "number" ? ' step="0.01" min="0"' : ""} value="${escapeAttr(value)}" /></label>`;
}

function selectField(name, label, value, options) {
  return `<label>${label}<select name="${name}">${options.map(([id, text]) => `<option value="${id}" ${id === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
}

function readLines(form) {
  const lines = [];
  let index = 0;
  while (form[`line-name-${index}`]) {
    lines.push({
      id: String(index + 1),
      name: form[`line-name-${index}`].value,
      quantity: Number(form[`line-quantity-${index}`].value || 0),
      unit: form[`line-unit-${index}`].value || "C62",
      netPrice: Number(form[`line-price-${index}`].value || 0),
      vatRate: Number(form[`line-vat-${index}`].value || 0),
      discountPercent: Number(form[`line-discount-${index}`].value || 0),
      labour: form[`line-labour-${index}`]?.checked || undefined,
      vatCategory: form[`line-category-${index}`].value,
    });
    index += 1;
  }
  return lines;
}

// The charges and allowances from the editor. Empty rows are left out unless the editor redraws them.
function readAdjustments(form, keepEmpty = false) {
  const list = [];
  let index = 0;
  while (form[`adj-kind-${index}`]) {
    const vatRate = Number(form[`adj-vat-${index}`].value || 0);
    list.push({
      kind: form[`adj-kind-${index}`].value,
      reason: form[`adj-reason-${index}`].value,
      amount: Number(form[`adj-amount-${index}`].value || 0),
      vatRate,
      vatCategory: vatRate === 0 ? (readLines(form)[0]?.vatCategory !== "S" ? readLines(form)[0]?.vatCategory : "Z") : "S",
    });
    index += 1;
  }
  return keepEmpty ? list : list.filter((entry) => entry.amount > 0);
}

function invoiceFromEditor(form) {
  const skontoPercent = Number(form.skontoPercent?.value || 0);
  const skontoDays = Number(form.skontoDays?.value || 0);
  const adjustments = readAdjustments(form);
  return {
    note: form.note?.value || undefined,
    exemptionReason: form.exemptionReason?.value || undefined,
    exchangeRate: Number(form.exchangeRate?.value) > 0 ? Number(form.exchangeRate.value) : undefined,
    language: form.language?.value === "en" ? "en" : undefined,
    partialPayments: form._carry?.partialPayments,
    attachments: form._attachments?.length ? form._attachments : undefined,
    periodStart: form.periodStart?.value || undefined,
    periodEnd: form.periodEnd?.value || undefined,
    orderReference: form.orderReference?.value || undefined,
    contractReference: form.contractReference?.value || undefined,
    projectReference: form.projectReference?.value || undefined,
    skonto: skontoPercent > 0 && skontoDays > 0 ? [{ days: skontoDays, percent: skontoPercent }] : undefined,
    prepaidAmount: Number(form.prepaidAmount?.value || 0) || undefined,
    adjustments: adjustments.length ? adjustments : undefined,
    number: form.number.value,
    issueDate: form.issueDate.value,
    dueDate: form.dueDate.value || undefined,
    deliveryDate: form.deliveryDate.value || undefined,
    currency: form.currency.value || "EUR",
    profile: form.profile.value,
    buyerReference: form.buyerReference.value || undefined,
    kind: form.kind.value,
    precedingInvoiceNumber: form.precedingInvoiceNumber.value || undefined,
    paymentTerms: form.paymentTerms.value || undefined,
    validUntil: form.validUntil?.value || undefined,
    custom: cloud.customValues?.(form, "invoice"),
    seller: {
      name: form["seller.name"].value,
      street: form["seller.street"].value,
      postcode: form["seller.postcode"].value,
      city: form["seller.city"].value,
      country: form["seller.country"].value || "DE",
      vatId: form["seller.vatId"].value || undefined,
      contactName: form["seller.contactName"].value || undefined,
      phone: form["seller.phone"].value || undefined,
      email: form["seller.email"].value || undefined,
    },
    buyer: {
      vatId: form["buyer.vatId"]?.value.replace(/\s+/g, "").toUpperCase() || undefined,
      name: form["buyer.name"].value,
      street: form["buyer.street"].value,
      postcode: form["buyer.postcode"].value,
      city: form["buyer.city"].value,
      country: form["buyer.country"].value || "DE",
      email: form["buyer.email"].value || undefined,
    },
    iban: form.iban.value || undefined,
    bic: form.bic.value || undefined,
    lines: readLines(form),
  };
}

// The same sums as the server: lines, then charges and allowances, tax per rate rounded to cents.
function totalsOf(invoice) {
  const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
  const groups = new Map();
  const add = (category, rate, amount) => {
    const key = `${category}:${rate}`;
    const group = groups.get(key) || { category, rate, basis: 0 };
    group.basis = round(group.basis + amount);
    groups.set(key, group);
  };
  let lineTotal = 0;
  for (const line of invoice.lines || []) {
    const net = round(lineNetValue(line));
    lineTotal = round(lineTotal + net);
    add(line.vatCategory || (Number(line.vatRate) === 0 ? "Z" : "S"), Number(line.vatRate) || 0, net);
  }
  let adjust = 0;
  for (const entry of invoice.adjustments || []) {
    const signed = entry.kind === "allowance" ? -round(Number(entry.amount) || 0) : round(Number(entry.amount) || 0);
    adjust = round(adjust + signed);
    add(entry.vatCategory || (Number(entry.vatRate) === 0 ? "Z" : "S"), Number(entry.vatRate) || 0, signed);
  }
  const net = round(lineTotal + adjust);
  const vat = round([...groups.values()].reduce((sum, group) => sum + (group.category === "S" ? round(group.basis * group.rate / 100) : 0), 0));
  const grossValue = round(net + vat);
  const prepaid = round(Math.max(Number(invoice.prepaidAmount) || 0, 0));
  return { lineTotal, adjust, net, vat, gross: grossValue, prepaid, payable: round(grossValue - prepaid) };
}

function updateTotals(form) {
  const sums = totalsOf({ lines: readLines(form), adjustments: readAdjustments(form), prepaidAmount: Number(form.prepaidAmount?.value || 0) });
  form.querySelector("#sum-lines-row").classList.toggle("hidden", !sums.adjust);
  form.querySelector("#sum-adjust-row").classList.toggle("hidden", !sums.adjust);
  form.querySelector("#sum-lines").textContent = money(sums.lineTotal);
  form.querySelector("#sum-adjust").textContent = money(sums.adjust);
  form.querySelector("#sum-net").textContent = money(sums.net);
  form.querySelector("#sum-vat").textContent = money(sums.vat);
  form.querySelector("#sum-gross").textContent = money(sums.gross);
  const stepGross = form.querySelector("#step-gross");
  if (stepGross) stepGross.textContent = money(sums.gross);
  form.querySelector("#sum-payable-row").classList.toggle("hidden", !sums.prepaid);
  form.querySelector("#sum-payable").textContent = money(sums.payable);
}

function renderCustomers() {
  const root = document.getElementById("customer-list");
  const kindLabel = { customer: "Kunde", supplier: "Lieferant", both: "Kunde und Lieferant" };
  const query = document.getElementById("contact-search").value.trim().toLowerCase();
  const rows = state.customers.filter((customer) => {
    const hay = `${customer.name} ${customer.city} ${customer.email || ""} ${customer.vatId || ""}`.toLowerCase();
    return !query || hay.includes(query);
  });
  root.innerHTML = rows.length
    ? rows.map((customer) => `<tr class="clickable" tabindex="0" data-customer="${customer.id}">
        <td>${escapeHtml(customer.name)}</td><td>${escapeHtml(kindLabel[customer.kind] || "Kunde")}</td><td>${escapeHtml(customer.postcode)} ${escapeHtml(customer.city)}</td><td>${escapeHtml(customer.email || "")}</td>
      </tr>`).join("")
    : `<tr><td colspan="4" class="empty">${state.customers.length ? "Kein Kontakt passt zu dieser Suche." : "Noch keine Kontakte."}</td></tr>`;
  for (const row of root.querySelectorAll("[data-customer]")) {
    row.addEventListener("click", () => {
      const customer = state.customers.find((item) => item.id === row.dataset.customer);
      const form = document.getElementById("customer-form");
      state.selectedCustomerId = customer.id;
      for (const key of ["id", "name", "kind", "stage", "street", "postcode", "city", "country", "email", "invoiceEmail", "phone", "vatId", "buyerReference", "peppolId", "paymentTerms", "paymentDays", "creditLimit", "profile", "priceListId"]) {
        form[key].value = customer[key] || (key === "kind" || key === "stage" ? "customer" : "");
      }
      cloud.renderContactPortal?.(customer.id);
      cloud.renderContactCrm?.(customer.id);
      document.getElementById("contact-custom").innerHTML = cloud.customFieldInputs?.("contact", customer.custom || {}) ?? "";
      const linked = state.invoices.filter((item) => item.invoice.buyer?.name === customer.name || item.invoice.seller?.name === customer.name);
      document.getElementById("contact-invoices").innerHTML = linked.length
        ? `<p>Verknüpfte Rechnungen</p>${linked.map((item) => `<button class="ghost todo-link" data-linked="${item.id}" type="button">${escapeHtml(item.invoice.number || "Ohne Nummer")} · ${money(gross(item.invoice))}</button>`).join("")}`
        : "<p>Noch keine Rechnung zu diesem Kontakt.</p>";
      for (const button of document.querySelectorAll("[data-linked]")) {
        button.addEventListener("click", () => openDetail(button.dataset.linked));
      }
    });
  }
}

function renderProducts() {
  const root = document.getElementById("product-list");
  const query = document.getElementById("product-search").value.trim().toLowerCase();
  const rows = state.products.filter((product) => {
    const hay = `${product.name} ${product.sku || ""} ${product.unit}`.toLowerCase();
    return !query || hay.includes(query);
  });
  root.innerHTML = rows.length
    ? rows.map((product) => `<tr class="clickable" tabindex="0" data-product="${product.id}">
        <td>${escapeHtml(product.name)}</td><td>${escapeHtml(unitName(product.unit))}</td><td>${money(product.netPrice)}</td><td>${product.vatRate}%</td>
      </tr>`).join("")
    : `<tr><td colspan="4" class="empty">${state.products.length ? "Kein Produkt passt zu dieser Suche." : "Noch keine Produkte."}</td></tr>`;
  for (const row of root.querySelectorAll("[data-product]")) {
    row.addEventListener("click", () => {
      const product = state.products.find((item) => item.id === row.dataset.product);
      const form = document.getElementById("product-form");
      for (const key of ["id", "name", "sku", "description", "unit", "netPrice", "vatRate", "vatCategory"]) {
        form[key].value = product[key] ?? "";
      }
      document.getElementById("product-custom").innerHTML = cloud.customFieldInputs?.("product", product.custom || {}) ?? "";
    });
  }
}

async function showReceiveStatus() {
  const status = await api("/mail/status");
  const parts = ["Upload", "eingefügte E-Mail"];
  if (status.receiving.smtp) parts.push("SMTP-Postfach");
  if (status.receiving.resend) parts.push("Resend-Empfang");
  if (status.receiving.imap) parts.push("Firmenpostfach");
  if (status.receiving.peppol) parts.push("Peppol");
  document.getElementById("receive-status").textContent = `Empfang über ${parts.join(", ")}.`;
}

async function afterReceive(result) {
  if (result.pending) {
    openConfirm({ id: result.pending.id, invoice: result.read?.invoice || await blankInvoice() }, result.read?.note);
    return;
  }
  await loadInvoices();
  await openView("list");
  setStatus("Rechnung empfangen.");
}

function openConfirm(item, note) {
  openView("receive");
  document.getElementById("confirm-box").classList.remove("hidden");
  document.getElementById("confirm-note").textContent = note || "Bitte die Felder prüfen und bestätigen.";
  renderEditor(document.getElementById("confirm-form"), item.invoice || {}, async (confirmed) => {
    await api(`/invoices/${item.id}/confirm`, { method: "POST", body: confirmed });
    document.getElementById("confirm-box").classList.add("hidden");
    await loadInvoices();
    await openView("list");
    setStatus("Felder bestätigt.");
  });
}

async function loadSettings() {
  await loadCompany();
  api("/validator/status").then((status) => {
    document.getElementById("validator-info").textContent = `KoSIT-Validator ${status.validator} mit den Regeln ${status.rules}, Ausgabe ${dateDe(status.rulesRelease)}.${status.ready ? "" : " Die Prüfsoftware ist nicht eingerichtet."}`;
  }).catch(() => {});
  const profile = state.company.profile || {};
  const form = document.getElementById("profile-form");
  for (const key of ["street", "postcode", "city", "country", "vatId", "taxNumber", "contactName", "phone", "email", "peppolId"]) {
    form[key].value = profile[key] || (key === "country" ? "DE" : "");
  }
  form.iban.value = state.company.iban || "";
  form.bic.value = state.company.bic || "";
  for (const key of ["registerCourt", "registerNumber", "managingDirectors", "footer"]) {
    if (form[key]) form[key].value = profile[key] || "";
  }
  await loadUsers();
  const mail = await api("/mail/status");
  const sending = mail.sending;
  document.getElementById("sending-status").textContent = sending.provider === "resend"
    ? (sending.ready ? "Standardversand nutzt Resend." : "Standardversand ist auf Resend gestellt, die Absenderadresse fehlt noch.")
    : sending.provider === "smtp"
      ? "Standardversand nutzt den eigenen SMTP-Server, weil Resend nicht eingerichtet ist."
      : "Standardversand ist noch nicht eingerichtet. Rechnungen können heruntergeladen werden.";
}

async function loadUsers() {
  const users = await api("/users");
  document.getElementById("user-list").innerHTML = users.map((user) => `<div>${escapeHtml(user.email)} · ${escapeHtml(user.role)}</div>`).join("");
  await cloud.loadAdviser?.();
}

function fillBankForm() {
  const form = document.getElementById("bank-form");
  form.iban.value = state.company?.iban || "";
  form.bic.value = state.company?.bic || "";
}

function badge(item) {
  const errors = (item.findings || []).some((finding) => finding.severity === "error");
  return `<span class="badge ${item.status}">${statusLabel[item.status] || item.status}</span>${errors ? ` <span class="badge error">Fehler</span>` : ""}`;
}

function partyName(item) {
  return item.direction === "incoming" ? item.invoice.seller?.name || "" : item.invoice.buyer?.name || "";
}

function lineNetValue(line) {
  const discount = Math.min(Math.max(Number(line.discountPercent || 0), 0), 100);
  return line.quantity * line.netPrice * (1 - discount / 100);
}

function gross(invoice) {
  return totalsOf(invoice).gross;
}

function canWrite() {
  return state.role === "owner" || state.role === "creator" || state.role === "approver";
}

function canApprove() {
  return state.role === "owner" || state.role === "approver";
}

function applyRole() {
  const write = state.role === "owner" || state.role === "creator";
  const owner = state.role === "owner";
  const onCreate = state.view === "create" || state.view === "dashboard" || state.view === "list";
  document.getElementById("quick-create").classList.toggle("hidden", !write || !onCreate);
  for (const button of document.querySelectorAll('[data-view="quotes"], [data-view="recurring"]')) {
    button.classList.toggle("hidden", !write || state.modules[button.dataset.module] === false);
  }
  document.getElementById("nav-settings")?.classList.toggle("hidden", !owner && state.role !== "approver");
  document.getElementById("nav-setup")?.classList.toggle("hidden", Boolean(state.setup?.ready));
  applyModules();
  for (const control of document.querySelectorAll("#customer-form button, #product-form button, #upload-form button, #new-quote")) {
    control.classList.toggle("hidden", !write && control.id !== "delete-contact");
  }
}

function money(value) {
  return new Intl.NumberFormat(state.lang === "en" ? "en-GB" : "de-DE", { style: "currency", currency: "EUR" }).format(value || 0);
}

function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

// Files to download sit together in one small menu, so the steps that change the record stand out.
function addFile(parent, label, onClick) {
  let menu = parent.querySelector(":scope > details.menu");
  if (!menu) {
    menu = document.createElement("details");
    menu.className = "menu";
    menu.innerHTML = `<summary>Herunterladen</summary><div class="menu-list"></div>`;
    parent.append(menu);
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "menu-item";
  button.textContent = label;
  button.addEventListener("click", async () => {
    menu.open = false;
    try { await onClick(); } catch {}
  });
  menu.lastElementChild.append(button);
}
document.addEventListener("click", (event) => {
  for (const menu of document.querySelectorAll("details.menu[open]")) if (!menu.contains(event.target)) menu.open = false;
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  for (const menu of document.querySelectorAll("details.menu[open]")) { menu.open = false; menu.querySelector("summary").focus(); }
});

function addButton(parent, label, kind, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = kind;
  button.textContent = label;
  button.addEventListener("click", async () => {
    try { await onClick(); } catch {}
  });
  parent.append(button);
}

async function download(url) {
  const response = await fetch(url, { headers: { authorization: `Bearer ${state.token}` } });
  if (!response.ok) throw new Error(await response.text());
  const blob = await response.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  const disposition = response.headers.get("content-disposition") || "";
  const named = disposition.match(/filename="([^"]+)"/);
  link.download = named?.[1] || "download";
  link.click();
}

async function api(url, options = {}) {
  const path = url.split("?")[0];
  if (!options.method && state.edition.name !== "enterprise" && path in paidDefaults) {
    return structuredClone(paidDefaults[path]);
  }
  const headers = {};
  if (options.auth !== false && state.token) headers.authorization = `Bearer ${state.token}`;
  let body = options.body;
  if (body && !options.raw) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(body);
  }
  const response = await fetch(url, { method: options.method || "GET", headers, body });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    // A wrong password is an answer to show. Only a lost session goes back to the sign-in page.
    if (response.status === 401 && options.auth !== false) {
      localStorage.removeItem("token");
      location.reload();
    }
    setStatus(germanError(data.error || text), true);
    throw new Error(data.error || text);
  }
  return data;
}

async function loadOpenItems() {
  const items = await api("/payments/open");
  const today = new Date().toISOString().slice(0, 10);
  document.getElementById("open-items").innerHTML = items.length
    ? items.map((item) => {
      const overdue = item.dueDate && item.dueDate < today ? Math.max(0, Math.round((new Date(`${today}T00:00:00`) - new Date(`${item.dueDate}T00:00:00`)) / 86400000)) : 0;
      return `<tr>
        <td>${escapeHtml(item.number || "Ohne Nummer")}</td>
        <td>${escapeHtml(item.party)}</td>
        <td>${escapeHtml(dateDe(item.dueDate) || "-")}</td>
        <td>${overdue ? `${overdue} Tage` : "-"}</td>
        <td>${money(item.openAmount)}</td>
        <td>${canApprove() ? `<button class="ghost" data-pay="${item.id}" data-open="${item.openAmount}" type="button">Zahlung buchen</button>` : ""}</td>
      </tr>`;
    }).join("")
    : `<tr><td colspan="6" class="empty">Keine offenen Posten.</td></tr>`;
  for (const button of document.querySelectorAll("[data-pay]")) {
    button.addEventListener("click", async () => {
      const amount = await askPayment(Number(button.dataset.open));
      if (!amount) return;
      await api(`/invoices/${button.dataset.pay}/paid`, { method: "POST", body: { amount } });
      await loadInvoices();
      await loadOpenItems();
      setStatus("Zahlung gebucht.");
    });
  }
}

async function loadQuotes() {
  const quotes = await api("/quotes");
  document.getElementById("quote-list").innerHTML = quotes.length
    ? quotes.map((quote) => `<tr>
        <td>${escapeHtml(quote.number)}</td>
        <td>${escapeHtml(quote.invoice.buyer?.name || "")}</td>
        <td>${escapeHtml(quote.validUntil || "-")}</td>
        <td>${quote.status === "accepted" ? "Übernommen" : quote.status === "sent" ? "Gesendet" : "Entwurf"}</td>
        <td>${money(gross(quote.invoice))}</td>
        <td>
          <button class="ghost" data-quote-pdf="${quote.id}" type="button">Angebot als PDF</button>
          <button class="ghost" data-quote-order="${quote.id}" type="button">Auftragsbestätigung</button>
          ${quote.status === "accepted" ? "" : `<button class="ghost" data-quote-send="${quote.id}" type="button">Als gesendet markieren</button>`}
          ${quote.status === "accepted" ? "" : `<button class="ghost" data-quote="${quote.id}" type="button">Als Rechnung übernehmen</button>`}
        </td>
      </tr>`).join("")
    : `<tr><td colspan="6" class="empty">Noch keine Angebote. <button class="ghost" id="empty-quote" type="button">Angebot anlegen</button></td></tr>`;
  document.getElementById("empty-quote")?.addEventListener("click", () => openCreate(null, true));
  for (const button of document.querySelectorAll("[data-quote-pdf]")) button.addEventListener("click", () => download(`/quotes/${button.dataset.quotePdf}/pdf`));
  for (const button of document.querySelectorAll("[data-quote-order]")) button.addEventListener("click", () => download(`/quotes/${button.dataset.quoteOrder}/pdf?as=order`));
  for (const button of document.querySelectorAll("[data-quote]")) {
    button.addEventListener("click", async () => {
      await api(`/quotes/${button.dataset.quote}/accept`, { method: "POST", body: {} });
      await loadInvoices();
      await loadQuotes();
      setStatus("Angebot als Rechnung übernommen.");
    });
  }
  for (const button of document.querySelectorAll("[data-quote-send]")) {
    button.addEventListener("click", async () => {
      await api(`/quotes/${button.dataset.quoteSend}/send`, { method: "POST", body: {} });
      await loadQuotes();
      setStatus("Angebot als gesendet markiert.");
    });
  }
}

function partyFromCompany(buyerName, lineName, netPrice) {
  const company = state.company || {};
  const profile = company.profile || {};
  const today = new Date().toISOString().slice(0, 10);
  return {
    number: "",
    issueDate: today,
    currency: "EUR",
    seller: {
      name: company.name || "",
      street: profile.street || "",
      postcode: profile.postcode || "",
      city: profile.city || "",
      country: profile.country || "DE",
      vatId: profile.vatId || "",
    },
    buyer: { name: buyerName, street: "Unbekannt", postcode: "00000", city: "Unbekannt", country: "DE" },
    lines: [{ id: "1", name: lineName, quantity: 1, unit: "C62", netPrice: Number(netPrice || 0), vatRate: 19 }],
  };
}

function setStatus(message, isError = false) {
  // Before sign-in the application is hidden, and so is its message line. The sign-in card has its own.
  const node = document.getElementById(document.getElementById("auth").style.display === "none" ? "status" : "auth-status");
  node.textContent = message;
  node.className = isError ? "status error" : "status";
  // Start the fade again for every new message.
  node.style.animation = "none";
  void node.offsetWidth;
  node.style.animation = "";
}

function germanError(message) {
  // The server answers in English.
  if (state.lang === "en") return message;
  const wait = /^Too many attempts\. Try again in (\d+) minutes\.$/.exec(message || "");
  if (wait) return `Zu viele Versuche. Bitte in ${wait[1]} Minuten erneut versuchen.`;
  const map = {
    "This email is already in use.": "Für diese E-Mail-Adresse gibt es schon ein Konto. Bitte melden Sie sich an.",
    "This server cannot send mail at the moment. Please ask the operator for a new password link.": "Der Server kann gerade keine Mails senden. Bitte fordern Sie beim Betreiber einen neuen Passwort-Link an.",
    "Email or password is wrong.": "E-Mail oder Passwort ist falsch.",
    "Save the company IBAN first.": "Bitte zuerst die Firmen-IBAN speichern.",
    "The VAT ID was not confirmed by the live VAT service.": "Die USt-IdNr. wurde vom Live-Dienst nicht bestätigt.",
    "The live VAT service did not answer. Only the format was checked.": "Der Live-Dienst hat nicht geantwortet. Nur das Format wurde geprüft.",
    "The live VAT service could not be reached. Only the format was checked.": "Der Live-Dienst war nicht erreichbar. Nur das Format wurde geprüft.",
    "VAT ID format is wrong for this country.": "Das Format der USt-IdNr. passt nicht zu diesem Land.",
    "This invoice number already exists in this company.": "Diese Rechnungsnummer ist in dieser Firma schon vorhanden.",
    "At least one payment is required.": "Es gibt keine empfangene Rechnung für eine Überweisung.",
    "The invoice still has errors.": "Die Rechnung hat noch Fehler.",
    "Sign in required.": "Bitte anmelden.",
    "The password needs at least 8 characters.": "Das Passwort braucht mindestens 8 Zeichen.",
    "The email address is invalid.": "Die E-Mail-Adresse ist ungültig.",
    "The company email is invalid.": "Die Firmen-E-Mail ist ungültig.",
    "This invoice was already approved.": "Diese Rechnung ist schon freigegeben.",
    "Only an outgoing invoice can be sent.": "Nur eine Ausgangsrechnung kann gesendet werden.",
    "The buyer Peppol ID is missing. Save it on the contact first.": "Die Peppol-ID des Kunden fehlt. Bitte zuerst beim Kontakt speichern.",
    "This Peppol ID is already used by another company.": "Diese Peppol-ID wird schon von einer anderen Firma verwendet.",
    "Only the standard plan can be bought.": "Nur der Tarif Standard kann gebucht werden.",
    "Original file not found.": "Die Originaldatei wurde nicht gefunden.",
    "Product name is required.": "Bitte einen Produktnamen eingeben.",
    "Customer name is required.": "Bitte einen Kontaktnamen eingeben.",
    "This email was already imported.": "Diese E-Mail wurde schon übernommen.",
    "Contact not found.": "Kontakt nicht gefunden.",
    "Product not found.": "Produkt nicht gefunden.",
    "The invoice email was not sent.": "Die Rechnung wurde nicht per E-Mail gesendet.",
    "RESEND_FROM is missing. The invoice was not sent.": "Die Absenderadresse für Standardversand fehlt.",
    "Resend rejected the invoice email.": "Resend hat die Rechnungs-E-Mail abgelehnt.",
    "This role cannot do that.": "Diese Rolle darf das nicht.",
    "Second factor required.": "Bitte den Code des zweiten Faktors eingeben.",
    "Company sign-up is closed. Ask the company owner for an invitation.": "Neue Firmen können sich hier nicht anmelden. Bitte den Inhaber um eine Einladung.",
    "Peppol sending is not configured.": "Peppol-Versand ist nicht eingerichtet.",
    "The company mailbox login is not configured.": "Der Postfachabruf ist nicht eingerichtet.",
    "Card payment is not configured.": "Die Kartenzahlung ist nicht eingerichtet.",
    "The official validator rejected this invoice.": "Die amtliche Prüfung hat diese Rechnung abgelehnt.",
    "The payment is higher than the open amount.": "Die Zahlung ist höher als der offene Betrag.",
    "This quote was already accepted.": "Dieses Angebot wurde schon übernommen.",
    "Save the company address, tax number and IBAN before creating an invoice.": "Bitte zuerst Firmenanschrift, Steuerangabe und IBAN speichern.",
    "The invoice limit for this plan is reached.": "Das Rechnungslimit dieses Tarifs ist erreicht.",
    "The user limit for this plan is reached.": "Das Benutzerlimit dieses Tarifs ist erreicht.",
    "The trial period has ended.": "Die Testzeit ist abgelaufen.",
    "The logo must be a PNG or JPEG image.": "Das Logo muss eine PNG- oder JPEG-Datei sein.",
    "The logo file is too large.": "Die Logodatei ist zu groß.",
    "This invoice is above the approval limit and needs the owner.": "Diese Rechnung liegt über der Freigabegrenze und braucht den Inhaber.",
    "This customer is over the credit limit. The owner must approve the invoice.": "Dieser Kunde liegt über dem Kreditlimit. Die Freigabe braucht den Inhaber.",
    "A field label is required.": "Bitte eine Bezeichnung für das Feld eingeben.",
    "This field name already exists.": "Dieser Feldname ist schon vorhanden.",
    "Choose invoice, contact or product.": "Bitte Rechnung, Kontakt oder Produkt wählen.",
  };
  return map[message] || message;
}

function unitName(unit) {
  return { C62: "Stück", HUR: "Stunde", DAY: "Tag", KGM: "kg", MTR: "m", LTR: "l" }[unit] || unit;
}

function unitOptions(selected) {
  return [["C62", "Stück"], ["HUR", "Stunde"], ["DAY", "Tag"], ["KGM", "Kilogramm"], ["MTR", "Meter"], ["LTR", "Liter"]]
    .map(([id, label]) => `<option value="${id}" ${id === selected ? "selected" : ""}>${label}</option>`)
    .join("");
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function showSettingsTab(name) {
  for (const button of document.querySelectorAll("#settings-tabs button")) {
    button.classList.toggle("active", button.dataset.settings === name);
  }
  for (const panel of document.querySelectorAll("[data-settings-panel]")) {
    panel.classList.toggle("hidden", panel.dataset.settingsPanel !== name);
  }
}

async function renderSetup() {
  state.setup = await api("/setup");
  document.getElementById("setup-steps").innerHTML = state.setup.steps.map((step) => `
    <p>${step.done ? "Erledigt" : "Offen"} · ${escapeHtml(step.label)}</p>
  `).join("");
}

async function loadSessions() {
  const sessions = await api("/sessions");
  document.getElementById("session-list").innerHTML = sessions.map((item) => `
    <p>${escapeHtml(item.issuedAt ? item.issuedAt.replace("T", " ").slice(0, 16) : "Sitzung")} ${item.current ? "· diese Sitzung" : ""}</p>
  `).join("") || "Keine Sitzung.";
}

async function loadArchivePage() {
  cloud.loadCheckReport?.().catch(() => {});
  const procedure = await api("/archive/procedure");
  document.getElementById("archive-procedure").textContent = procedure.text;
  if (state.role === "owner" || state.role === "approver") {
    const audit = await api("/audit");
    document.getElementById("audit-list").innerHTML = audit.length
      ? audit.slice().reverse().slice(0, 40).map((item) => `<tr><td>${escapeHtml(item.at.replace("T", " ").slice(0, 16))}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.user)}</td></tr>`).join("")
      : `<tr><td colspan="3" class="empty">Noch keine Archivschritte.</td></tr>`;
  }
}

function askPayment(suggested) {
  const dialog = document.getElementById("payment-dialog");
  const form = document.getElementById("payment-form");
  form.amount.value = String(suggested || "");
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "save" ? Number(form.amount.value) : 0);
    }, { once: true });
  });
}

let autosaveTimer = 0;
function scheduleAutosave(form) {
  if (state.quoteMode || !state.editingId) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(async () => {
    try {
      await api(`/invoices/${state.editingId}`, { method: "POST", body: invoiceFromEditor(form) });
      const note = form.querySelector("#autosave-note");
      if (note) note.textContent = "Entwurf automatisch gespeichert.";
    } catch {}
  }, 1200);
}

function listTitle(name) {
  if (name !== "list") return titles[name] || titles.dashboard;
  if (state.listMode === "credits") return ["Gutschriften", "Gutschriften suchen und öffnen."];
  if (state.listMode === "incoming") return ["Eingangsrechnungen", "Empfangene Rechnungen und ihr Zahlungsstand."];
  return titles.list;
}

function crumbFor(name) {
  if (name === "list" && state.listMode === "credits") return "Verkauf / Gutschriften";
  if (name === "list" && state.listMode === "incoming") return "Einkauf / Eingangsrechnungen";
  if (name === "list") return "Verkauf / Rechnungen";
  if (["quotes", "recurring", "reminders", "create", "detail", "time"].includes(name)) return `Verkauf / ${(titles[name] || titles.list)[0]}`;
  if (["receive", "pay", "inbox", "orders"].includes(name)) return `Einkauf / ${titles[name][0]}`;
  if (["customers", "products", "pricelists"].includes(name)) return `Stammdaten / ${titles[name][0]}`;
  if (["pipeline", "tasks"].includes(name)) return `Vertrieb / ${titles[name][0]}`;
  if (name === "archive") return "Auswertung / Archiv";
  if (name === "reports") return "Auswertung / Umsatz";
  if (name === "settings") return "Einstellungen";
  if (name === "fields") return "Einstellungen / Felder";
  return titles[name]?.[0] || "Übersicht";
}

function applyModules() {
  for (const button of document.querySelectorAll("[data-module]")) {
    const write = state.role === "owner" || state.role === "creator";
    const allowed = button.dataset.view === "reminders" || write;
    button.classList.toggle("hidden", state.modules[button.dataset.module] === false || !allowed);
  }
  const form = document.getElementById("module-form");
  if (!form) return;
  for (const key of ["quotes", "recurring", "reminders", "peppol"]) {
    if (form[key]) form[key].checked = state.modules[key] !== false;
  }
}

function openSearch() {
  const dialog = document.getElementById("search-dialog");
  document.getElementById("global-search").value = "";
  renderSearch();
  dialog.showModal();
  document.getElementById("global-search").focus();
}

function renderSearch() {
  const query = document.getElementById("global-search").value.trim().toLowerCase();
  const pages = [
    ["Übersicht", "dashboard"],
    ["Rechnungen", "list"],
    ["Kontakte", "customers"],
    ...(hasFeature("crm") ? [["Pipeline", "pipeline"], ["Aufgaben", "tasks"]] : []),
    ["Produkte", "products"],
    ["Einstellungen", "settings"],
  ];
  const hits = [];
  for (const [label, view] of pages) {
    if (!query || label.toLowerCase().includes(query)) hits.push({ label, view });
  }
  for (const item of state.invoices) {
    const label = `${item.invoice.number || "Ohne Nummer"} · ${partyName(item)}`;
    if (query && label.toLowerCase().includes(query)) hits.push({ label, id: item.id });
  }
  for (const customer of state.customers) {
    if (query && customer.name.toLowerCase().includes(query)) hits.push({ label: `Kontakt · ${customer.name}`, view: "customers" });
  }
  for (const product of state.products) {
    if (query && product.name.toLowerCase().includes(query)) hits.push({ label: `Produkt · ${product.name}`, view: "products" });
  }
  document.getElementById("search-results").innerHTML = hits.slice(0, 12).map((hit, index) => `<button class="ghost" type="button" data-hit="${index}">${escapeHtml(hit.label)}</button>`).join("") || `<p class="muted">Kein Treffer.</p>`;
  const shown = hits.slice(0, 12);
  for (const button of document.querySelectorAll("[data-hit]")) {
    button.addEventListener("click", async () => {
      const hit = shown[Number(button.dataset.hit)];
      document.getElementById("search-dialog").close();
      if (hit.id) await openDetail(hit.id);
      else await openView(hit.view);
    });
  }
}

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('"', "&quot;");
}


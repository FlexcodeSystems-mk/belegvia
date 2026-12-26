// The public check: one file in, one verdict out. Nothing is stored and no account is needed.
const classLabel = { format: "Formatfehler", content: "Inhaltsfehler", rule: "Geschäftsregelfehler" };
const english = () => localStorage.getItem("lang") === "en";
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const form = document.getElementById("check-form");
const input = document.getElementById("check-file");
const statusLine = document.getElementById("check-status");
const result = document.getElementById("check-result");

function dateText(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return match ? (english() ? `${match[1]}-${match[2]}-${match[3]}` : `${match[3]}.${match[2]}.${match[1]}`) : "";
}

function show(data) {
  const en = english();
  const tone = data.verdict === "ok" || data.verdict === "warnings" ? "ok" : data.verdict === "rule" ? "warn" : "bad";
  const summary = data.summary;
  document.getElementById("check-summary").innerHTML = summary
    ? `<div><span class="muted">Rechnung</span><strong>${esc(summary.number || "-")}</strong></div>
       <div><span class="muted">Datum</span><strong>${esc(dateText(summary.issueDate) || "-")}</strong></div>
       <div><span class="muted">Betrag</span><strong>${esc(new Intl.NumberFormat(en ? "en-GB" : "de-DE", { style: "currency", currency: summary.currency || "EUR" }).format(summary.gross || 0))}</strong></div>
       <div><span class="muted">Rechnungssteller</span><strong>${esc(summary.seller || "-")}</strong></div>
       <div><span class="muted">Empfänger</span><strong>${esc(summary.buyer || "-")}</strong></div>
       <div><span class="muted">Format</span><strong>${esc(data.kind === "pdf" ? "ZUGFeRD (PDF)" : data.format === "ubl" ? "XML (UBL)" : "XML (CII)")}</strong></div>`
    : "";
  document.getElementById("check-verdict").innerHTML = `<div class="verdict ${tone}"><span class="verdict-light" aria-hidden="true"></span>
      <div><strong>${esc(en ? data.en : data.de)}</strong><p>${esc(en ? data.consequenceEn : data.consequenceDe)}</p></div></div>
    ${data.findings.length ? `<ul class="finding-list">${data.findings.map((finding) => `<li class="finding ${finding.severity === "warning" ? "note" : finding.errorClass}">
      <span class="finding-kind">${finding.severity === "warning" ? "Hinweis" : classLabel[finding.errorClass]}${finding.mandatory ? ` · § 14 Abs. 4 ${esc(finding.mandatory)} UStG` : ""} · ${esc(finding.id)}</span>
      <span class="finding-text">${esc(en ? finding.en : finding.de)}</span>
      ${finding.severity === "error" && finding.fixDe ? `<span class="finding-fix">Abhilfe: ${esc(en ? finding.fixEn : finding.fixDe)}</span>` : ""}</li>`).join("")}</ul>` : ""}`;
  const compare = data.compare;
  document.getElementById("check-facts").innerHTML = `
    <li>Geprüft mit KoSIT-Validator ${esc(data.versions.validator)}, ${esc(data.versions.rules)}${data.scenario ? `, ${esc(data.scenario)}` : ""}</li>
    ${compare ? `<li>PDF gegen Datensatz: ${!compare.readable ? "PDF-Seite nicht lesbar, kein Abgleich" : compare.checked.every((item) => item.found) ? `${compare.checked.length} Werte geprüft, keine Abweichung` : `${compare.checked.filter((item) => !item.found).length} abweichende Werte`}</li>` : ""}`;
  result.classList.remove("hidden");
  result.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

async function check(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { statusLine.textContent = "Die Datei ist größer als 5 MB."; return; }
  statusLine.textContent = `${file.name} wird geprüft.`;
  result.classList.add("hidden");
  const body = new FormData();
  body.append("file", file);
  try {
    const response = await fetch("/public/check", { method: "POST", body });
    const data = await response.json();
    if (!response.ok) { statusLine.textContent = window.checkErrors?.[data.error] || data.error || "Die Prüfung ist fehlgeschlagen."; return; }
    statusLine.textContent = `${file.name} wurde geprüft und nicht gespeichert.`;
    show(data);
  } catch {
    statusLine.textContent = "Die Prüfung ist gerade nicht erreichbar.";
  }
  input.value = "";
}

window.checkErrors = {
  "The public check is switched off on this server.": "Die öffentliche Prüfung ist auf diesem Server ausgeschaltet.",
  "Too many checks from this address. Please try again in an hour.": "Zu viele Prüfungen von dieser Adresse. Bitte in einer Stunde erneut versuchen.",
  "Many checks are running right now. Please try again in a moment.": "Gerade laufen viele Prüfungen. Bitte gleich noch einmal versuchen.",
  "The file is larger than 5 MB.": "Die Datei ist größer als 5 MB.",
  "A file is required.": "Bitte eine Datei wählen.",
};
input.addEventListener("change", () => check(input.files[0]));
for (const name of ["dragenter", "dragover"]) form.addEventListener(name, (event) => { event.preventDefault(); form.classList.add("over"); });
for (const name of ["dragleave", "drop"]) form.addEventListener(name, (event) => { event.preventDefault(); form.classList.remove("over"); });
form.addEventListener("drop", (event) => check(event.dataTransfer.files[0]));
fetch("/public/check/status").then((response) => response.json()).then((status) => {
  document.getElementById("check-versions").textContent = `Geprüft wird mit dem KoSIT-Validator ${status.versions.validator} und den Regeln ${status.versions.rules}.`;
  if (!status.enabled) statusLine.textContent = "Die öffentliche Prüfung ist auf diesem Server ausgeschaltet.";
}).catch(() => {});

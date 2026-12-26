// Reads contact and product lists exported from other tools (Lexware, sevDesk, Odoo, Excel).
// Column names are matched by meaning, so the files need no preparation.

export type ImportReport = {
  rows: number;
  created: number;
  updated: number;
  skipped: { line: number; reason: string }[];
  // Which column of the file went into which field, and which columns were not used.
  columns: Record<string, string>;
  unused: string[];
  // The tool the file most likely came from, read from its column names.
  source?: "odoo" | "sevdesk" | "lexware" | "datev";
};

export type ContactRow = {
  name: string;
  street: string;
  postcode: string;
  city: string;
  country: string;
  email?: string;
  phone?: string;
  vatId?: string;
  buyerReference?: string;
  kind?: "customer" | "supplier" | "both";
};

export type ProductRow = {
  name: string;
  unit: string;
  netPrice: number;
  vatRate: number;
  sku?: string;
  description?: string;
};

// Splits CSV text into rows. Handles quotes, line breaks inside quotes, and ; , or tab as separator.
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const count = (mark: string) => firstLine.split(mark).length - 1;
  const separator = count(";") >= count(",") && count(";") >= count("\t") && count(";") > 0 ? ";" : count("\t") > count(",") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index]!;
    if (quoted) {
      if (char === '"' && clean[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && clean[index + 1] === "\n") index += 1;
      row.push(cell);
      cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

const simple = (value: string) => value.toLowerCase().replace(/ß/g, "ss").replace(/[^a-z0-9äöü]+/g, "");

const CONTACT_COLUMNS: Record<string, string[]> = {
  name: ["name", "firma", "firmenname", "company", "companyname", "kunde", "kundenname", "organisation", "organization", "displayname", "completename", "anzeigename", "vollständigername", "bezeichnung", "organisationsname", "firmenbezeichnung", "kontoname", "partnername"],
  firstName: ["vorname", "firstname"],
  lastName: ["nachname", "lastname", "familienname"],
  street: ["street", "strasse", "straße", "rechnungsadressestrasse", "strassepostfach", "adresse", "address", "street1", "anschrift", "strasseundhausnummer", "strassehausnummer"],
  postcode: ["zip", "plz", "postleitzahl", "postcode", "postalcode", "zipcode"],
  city: ["city", "ort", "stadt", "wohnort"],
  country: ["country", "land", "countryid", "landisocode", "nationalitätskennzeichen", "ländercode", "countrycode", "landeskennzeichen"],
  email: ["email", "emailadresse", "mail", "emailaddress"],
  phone: ["phone", "telefon", "tel", "telefonnummer", "telefon1", "mobile", "mobil"],
  vatId: ["vat", "vatid", "steueridnummer", "ustidnummer", "eusteuernummer", "euustid", "ustidnr", "ustid", "umsatzsteuerid", "taxid", "vatnumber", "umsatzsteueridentifikationsnummer", "ustidentnr", "umsatzsteueridnr"],
  buyerReference: ["leitwegid", "leitweg", "buyerreference", "käuferreferenz"],
  kind: ["type", "typ", "art", "kategorie", "category", "kontaktart", "companytype", "adressattyp"],
};

const PRODUCT_COLUMNS: Record<string, string[]> = {
  name: ["name", "bezeichnung", "artikel", "artikelname", "artikelbezeichnung", "produkt", "produktname", "product", "productname", "titel"],
  sku: ["sku", "artikelnummer", "artnr", "artikelnr", "nummer", "internalreference", "defaultcode", "internereferenz", "produktnummer", "artikelnummerintern"],
  netPrice: ["price", "preis", "netto", "nettopreis", "verkaufspreis", "vknetto", "salesprice", "listprice", "einzelpreis", "preisnetto", "verkaufspreisnetto", "lstprice", "nettoverkaufspreis", "vkpreisnetto"],
  vatRate: ["vat", "ust", "mwst", "steuersatz", "umsatzsteuer", "tax", "ustsatz", "mwstsatz", "umsatzsteuersatz", "taxesid", "kundensteuern", "steuer", "umsatzsteuerprozent"],
  unit: ["unit", "einheit", "mengeneinheit", "uom", "unitofmeasure", "uomid", "masseinheit", "maßeinheit"],
  description: ["description", "beschreibung", "langtext", "notiz"],
};

const COUNTRIES: Record<string, string> = {
  deutschland: "DE", germany: "DE", österreich: "AT", austria: "AT", schweiz: "CH", switzerland: "CH",
  frankreich: "FR", france: "FR", niederlande: "NL", netherlands: "NL", belgien: "BE", belgium: "BE",
  italien: "IT", italy: "IT", spanien: "ES", spain: "ES", polen: "PL", poland: "PL", luxemburg: "LU", luxembourg: "LU",
  dänemark: "DK", denmark: "DK", tschechien: "CZ", "vereinigtes königreich": "GB", "united kingdom": "GB", usa: "US",
};

const UNITS: Record<string, string> = {
  stück: "C62", stueck: "C62", stk: "C62", st: "C62", piece: "C62", pcs: "C62", units: "C62", unit: "C62", einheit: "C62", einheiten: "C62",
  stunde: "HUR", stunden: "HUR", std: "HUR", h: "HUR", hour: "HUR", hours: "HUR",
  tag: "DAY", tage: "DAY", day: "DAY", days: "DAY", monat: "MON", monate: "MON", month: "MON",
  kg: "KGM", kilogramm: "KGM", g: "GRM", m: "MTR", meter: "MTR", km: "KMT", l: "LTR", liter: "LTR",
  pauschal: "LS", pauschale: "LS", m2: "MTK", qm: "MTK", "m²": "MTK",
};

// 1.234,56 and 1,234.56 and 1234.56 all become 1234.56.
export function readNumber(value: string): number {
  const text = String(value ?? "").replace(/[^0-9,.\-]/g, "");
  if (!text) return NaN;
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma > dot) return Number(text.replace(/\./g, "").replace(",", "."));
  return Number(text.replace(/,/g, ""));
}

function mapColumns(header: string[], wanted: Record<string, string[]>) {
  const index: Record<string, number> = {};
  const columns: Record<string, string> = {};
  const used = new Set<number>();
  for (const [field, names] of Object.entries(wanted)) {
    const position = header.findIndex((title, at) => !used.has(at) && names.includes(simple(title)));
    if (position >= 0) {
      index[field] = position;
      columns[field] = header[position]!.trim();
      used.add(position);
    }
  }
  const unused = header.filter((title, at) => !used.has(at) && title.trim()).map((title) => title.trim());
  return { index, columns, unused };
}

// Column names that only one tool writes. Read from sample layouts, not from a guarantee of the vendors:
// the report always lists which column went where, so a wrong guess is visible before anything is saved.
export function detectSource(header: string[]): ImportReport["source"] {
  const names = new Set(header.map((title) => simple(title)));
  const has = (...wanted: string[]) => wanted.filter((name) => names.has(name)).length;
  if (has("street", "zip", "city", "vat", "countryid") >= 4) return "odoo";
  if (has("countryid", "defaultcode", "listprice", "lstprice", "uomid", "taxesid", "companytype", "externalid", "id") >= 2 || [...names].some((name) => name.includes("/"))) return "odoo";
  if (has("adressattyp", "kontoname", "nationalitätskennzeichen", "euustid", "konto") >= 2) return "datev";
  if (has("organisation", "kundennummer", "kategorie", "landisocode", "nachname") >= 3) return "sevdesk";
  if (has("firmenname", "kundennr", "strasse", "ustidnr", "artikelnummer", "einzelpreis") >= 2) return "lexware";
  return undefined;
}

function start(csv: string, wanted: Record<string, string[]>) {
  const table = parseCsv(String(csv ?? ""));
  if (table.length < 2) throw new Error("The file needs a header line and at least one row.");
  if (table.length > 5001) throw new Error("At most 5,000 rows per import.");
  const mapped = mapColumns(table[0]!, wanted);
  const report: ImportReport = { rows: table.length - 1, created: 0, updated: 0, skipped: [], columns: mapped.columns, unused: mapped.unused, source: detectSource(table[0]!) };
  const value = (row: string[], field: string) => (mapped.index[field] == null ? "" : (row[mapped.index[field]!] ?? "").trim());
  return { table, report, value, index: mapped.index };
}

export function readContactRows(csv: string): { rows: ContactRow[]; report: ImportReport } {
  const { table, report, value, index } = start(csv, CONTACT_COLUMNS);
  if (index.name == null && index.lastName == null) throw new Error("No column with the name was found. Expected for example Name, Firma or Company.");
  const rows: ContactRow[] = [];
  table.slice(1).forEach((row, at) => {
    const name = value(row, "name") || [value(row, "firstName"), value(row, "lastName")].filter(Boolean).join(" ");
    if (!name) {
      report.skipped.push({ line: at + 2, reason: "Name fehlt" });
      return;
    }
    const email = value(row, "email").toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      report.skipped.push({ line: at + 2, reason: `E-Mail-Adresse ungültig: ${email.slice(0, 60)}` });
      return;
    }
    const country = value(row, "country");
    const kindText = value(row, "kind").toLowerCase();
    rows.push({
      name: name.slice(0, 200),
      street: value(row, "street"),
      postcode: value(row, "postcode"),
      city: value(row, "city"),
      country: /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : (COUNTRIES[country.toLowerCase()] ?? "DE"),
      email: email || undefined,
      phone: value(row, "phone") || undefined,
      vatId: value(row, "vatId").replace(/\s+/g, "").toUpperCase() || undefined,
      buyerReference: value(row, "buyerReference") || undefined,
      kind: !kindText ? undefined : /lieferant|supplier|vendor|kreditor/.test(kindText) ? "supplier" : "customer",
    });
  });
  return { rows, report };
}

export function readProductRows(csv: string): { rows: ProductRow[]; report: ImportReport } {
  const { table, report, value, index } = start(csv, PRODUCT_COLUMNS);
  if (index.name == null) throw new Error("No column with the product name was found. Expected for example Name, Bezeichnung or Artikel.");
  const rows: ProductRow[] = [];
  table.slice(1).forEach((row, at) => {
    const name = value(row, "name");
    if (!name) {
      report.skipped.push({ line: at + 2, reason: "Name fehlt" });
      return;
    }
    const price = value(row, "netPrice") ? readNumber(value(row, "netPrice")) : 0;
    if (!Number.isFinite(price) || price < 0) {
      report.skipped.push({ line: at + 2, reason: `Preis nicht lesbar: ${value(row, "netPrice").slice(0, 30)}` });
      return;
    }
    const rateText = value(row, "vatRate");
    let rate = rateText ? readNumber(rateText) : 19;
    // 0.19 means 19 percent.
    if (Number.isFinite(rate) && rate > 0 && rate < 1) rate = Math.round(rate * 10000) / 100;
    if (!Number.isFinite(rate) || rate < 0 || rate > 30) {
      report.skipped.push({ line: at + 2, reason: `Steuersatz nicht lesbar: ${rateText.slice(0, 30)}` });
      return;
    }
    const unit = value(row, "unit");
    rows.push({
      name: name.slice(0, 200),
      unit: /^[A-Z0-9]{2,3}$/.test(unit) ? unit : (UNITS[unit.toLowerCase().replace(/\.$/, "")] ?? "C62"),
      netPrice: Math.round(price * 10000) / 10000,
      vatRate: rate,
      sku: value(row, "sku") || undefined,
      description: value(row, "description") || undefined,
    });
  });
  return { rows, report };
}

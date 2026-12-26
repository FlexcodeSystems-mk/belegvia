// Checks what the official KoSIT validator does not: that the PDF is valid PDF/A-3 with a correct
// ZUGFeRD/Factur-X part, and that the reduced profiles (MINIMUM, BASIC WL, BASIC) match their own schemas.
// It uses the open-source Mustang validator, which includes veraPDF. Run: npm run format-check
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cache = process.env.OFFICIAL_VALIDATOR_DIR || path.join(root, ".pipeline");
const version = "2.27.0";
const sha1 = "c2c880c6dc509062366e8e461684dd8a6b24a14b";
const jar = path.join(cache, `Mustang-CLI-${version}.jar`);
const url = `https://repo1.maven.org/maven2/org/mustangproject/Mustang-CLI/${version}/Mustang-CLI-${version}.jar`;

mkdirSync(cache, { recursive: true });
if (!existsSync(jar)) {
  console.log(`Downloading Mustang ${version} ...`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: ${response.status}`);
  writeFileSync(jar, Buffer.from(await response.arrayBuffer()));
}
if (createHash("sha1").update(readFileSync(jar)).digest("hex") !== sha1) {
  rmSync(jar);
  throw new Error("The downloaded validator does not match its checksum. It was removed. Run again.");
}

const { writeInvoicePdf } = await import("../src/pdf/invoice-pdf.ts");
const { writeInvoiceXml } = await import("../src/engine/xml.ts");
const { normalizeInvoice } = await import("../src/engine/invoice.ts");

const base = (extra) =>
  normalizeInvoice({
    number: "RE-2026-0042", issueDate: "2026-12-23", dueDate: "2027-01-06", deliveryDate: "2026-12-20", currency: "EUR",
    seller: { name: "Muster GmbH", street: "Markt 1", postcode: "40213", city: "Duesseldorf", country: "DE", vatId: "DE123456789", email: "a@muster.example", phone: "0211123456", contactName: "Max Muster" },
    buyer: { name: "Kunde AG", street: "Weg 2", postcode: "10115", city: "Berlin", country: "DE", email: "k@kunde.example", vatId: "DE987654321" },
    lines: [
      { id: "1", name: "Beratung", quantity: 2, unit: "HUR", netPrice: 100, vatRate: 19, discountPercent: 10 },
      { id: "2", name: "Handbuch", quantity: 3, unit: "C62", netPrice: 9.99, vatRate: 7 },
    ],
    iban: "DE89370400440532013000", bic: "COBADEFFXXX", paymentTerms: "Zahlbar in 14 Tagen.", buyerReference: "04011000-12345-03",
    ...extra,
  });
const full = {
  adjustments: [{ kind: "charge", reason: "Fracht", amount: 12.5, vatRate: 19 }, { kind: "allowance", reason: "Rabatt", amount: 5, vatRate: 7 }],
  periodStart: "2026-12-01", periodEnd: "2026-12-31", orderReference: "PO-1", contractReference: "V-1", projectReference: "P-1",
  note: "Hinweis", skonto: [{ days: 10, percent: 2 }], prepaidAmount: 50,
  attachments: [{ name: "a.csv", mime: "text/csv", data: "YTtiCjE7Mgo=" }],
};
const credit = { kind: "credit", typeCode: "381", precedingInvoiceNumber: "RE-0", precedingInvoiceDate: "2026-12-01" };

const work = path.join(cache, "format-check");
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const files = [];
for (const profile of ["minimum", "basicwl", "basic", "en16931", "extended"]) {
  for (const [name, extra] of [["plain", {}], ["full", full], ["credit", credit]]) {
    const invoice = base({ ...extra, profile });
    const file = path.join(work, `${profile}-${name}.xml`);
    writeFileSync(file, writeInvoiceXml(invoice, "cii"));
    files.push(file);
  }
}
for (const [name, extra, format] of [["en16931", { profile: "en16931", ...full }, "cii"], ["extended", { profile: "extended", ...full }, "cii"], ["basic", { profile: "basic" }, "cii"], ["xrechnung", { profile: "xrechnung" }, "ubl"], ["english", { profile: "en16931", language: "en" }, "cii"]]) {
  const invoice = base(extra);
  const file = path.join(work, `${name}.pdf`);
  writeFileSync(file, await writeInvoicePdf(invoice, writeInvoiceXml(invoice, format), {}));
  files.push(file);
}

let failed = 0;
for (const file of files) {
  const run = spawnSync("java", ["-Xmx700m", "-jar", jar, "--no-notices", "--action", "validate", "--source", file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const report = run.stdout || "";
  const valid = report.includes("<summary") && !report.includes('status="invalid"');
  if (!valid) {
    failed += 1;
    const errors = [...report.matchAll(/<error[^>]*>([^<]*)/g)].map((match) => match[1]).slice(0, 3);
    console.log(`INVALID ${path.basename(file)}: ${errors.join(" | ") || (run.stderr || "no report").slice(0, 300)}`);
  } else console.log(`valid   ${path.basename(file)}`);
}
console.log(failed ? `${failed} of ${files.length} files are invalid.` : `All ${files.length} files are valid.`);
process.exit(failed ? 1 : 0);

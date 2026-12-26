import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { writeCii } from "../src/engine/cii.ts";
import { writeUbl } from "../src/engine/ubl.ts";

const invoice = {
  number: "RE-1001",
  issueDate: "2026-12-19",
  dueDate: "2027-01-18",
  deliveryDate: "2026-12-19",
  currency: "EUR",
  typeCode: "380",
  profile: "xrechnung",
  buyerReference: "04011000-12345-03",
  paymentTerms: "Zahlbar ohne Abzug.",
  seller: {
    name: "Beispiel GmbH",
    street: "Spangerstrasse 38",
    postcode: "40599",
    city: "Duesseldorf",
    country: "DE",
    vatId: "DE123456789",
    contactName: "Buchhaltung",
    phone: "+49 211 000000",
    email: "rechnung@beispiel.example",
  },
  buyer: {
    name: "Kunde AG",
    street: "Markt 1",
    postcode: "40213",
    city: "Duesseldorf",
    country: "DE",
    email: "einkauf@kunde.example",
  },
  iban: "DE89370400440532013000",
  bic: "COBADEFFXXX",
  lines: [{ id: "1", name: "Beratung", quantity: 2, unit: "HUR", netPrice: 100, vatRate: 19 }],
};

const cache = path.join(process.cwd(), ".pipeline");
mkdirSync(cache, { recursive: true });
writeFileSync(path.join(cache, "ours-ubl.xml"), writeUbl(invoice));
writeFileSync(path.join(cache, "ours-cii.xml"), writeCii(invoice));

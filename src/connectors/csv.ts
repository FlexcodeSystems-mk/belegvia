import type { Invoice } from "../engine/invoice.js";

const HEADER = [
  "number",
  "issueDate",
  "currency",
  "sellerName",
  "buyerName",
  "lineName",
  "quantity",
  "netPrice",
  "vatRate",
  "iban",
];

export function writeInvoiceCsv(invoices: Invoice[]): string {
  const rows = invoices.flatMap((invoice) =>
    invoice.lines.map((line) =>
      [
        invoice.number,
        invoice.issueDate,
        invoice.currency,
        invoice.seller.name,
        invoice.buyer.name,
        line.name,
        String(line.quantity),
        String(line.netPrice),
        String(line.vatRate),
        invoice.iban ?? "",
      ].map(csv).join(","),
    ),
  );
  return [HEADER.join(","), ...rows].join("\n");
}

export function readInvoiceCsv(text: string): Invoice[] {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  const header = split(lines[0] ?? "");
  if (header[0] !== "number") throw new Error("The CSV header is not the invoice export header.");
  const grouped = new Map<string, Invoice>();
  for (const line of lines.slice(1)) {
    const cells = split(line);
    const number = cells[0] ?? "";
    const current = grouped.get(number) ?? {
      number,
      issueDate: cells[1] ?? "",
      currency: cells[2] || "EUR",
      seller: { name: cells[3] ?? "", street: "", postcode: "", city: "", country: "DE" },
      buyer: { name: cells[4] ?? "", street: "", postcode: "", city: "", country: "DE" },
      iban: cells[9] || undefined,
      lines: [],
    };
    current.lines.push({
      id: String(current.lines.length + 1),
      name: cells[5] ?? "",
      quantity: Number(cells[6] ?? 1),
      unit: "C62",
      netPrice: Number(cells[7] ?? 0),
      vatRate: Number(cells[8] ?? 19),
    });
    grouped.set(number, current);
  }
  return [...grouped.values()];
}

function csv(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function split(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}
